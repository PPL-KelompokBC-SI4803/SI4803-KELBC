const { db } = require('../config/database');
const { sendSuccess, sendError } = require('../services/errors');
const {
  computeSafeRange,
  getActiveBoxItems,
  getQuarantinedBoxItems,
  hydrateBoxes,
  getBoxWithMetaByIdOrCode
} = require('../services/boxService');
const { canAccessBox, getNotificationRecipientsForBox } = require('../services/scopeService');
const { createNotificationsForUsers, emitCreatedNotifications } = require('../services/notificationService');
const sseHub = require('../services/sseHub');

function getSimulatorBoxes(req, res) {
  const { category, region_id } = req.query || {};

  let sql = `
    SELECT
      cb.*,
      reg.region_name,
      w.name AS warehouse_name, w.code AS warehouse_code,
      f.name AS facility_name, f.code AS facility_code,
      m.name AS manufacturer_name, m.code AS manufacturer_code
    FROM cold_boxes cb
    LEFT JOIN regions reg ON cb.region_id = reg.id
    LEFT JOIN warehouses w ON cb.warehouse_id = w.id
    LEFT JOIN facilities f ON cb.facility_id = f.id
    LEFT JOIN manufacturers m ON cb.manufacturer_id = m.id
    WHERE 1 = 1
  `;
  const params = [];

  if (category) {
    sql += ' AND cb.box_category = ?';
    params.push(String(category).trim());
  }
  if (region_id) {
    sql += ' AND cb.region_id = ?';
    params.push(Number(region_id));
  }

  sql += " ORDER BY CASE WHEN cb.health_status IN ('bahaya', 'terkarantina') THEN 0 ELSE 1 END, cb.id ASC";

  const raw = db.prepare(sql).all(...params);
  const hydrated = hydrateBoxes(raw);
  return sendSuccess(res, 200, 'Daftar kotak pendingin untuk simulasi berhasil dimuat.', hydrated, {
    total: hydrated.length
  });
}

function resolveBoxSafeRange(boxMeta, activeItems) {
  if (activeItems.length > 0) {
    return computeSafeRange(activeItems);
  }
  if (boxMeta.health_status === 'terkarantina') {
    const quarantinedItems = getQuarantinedBoxItems(boxMeta.id);
    if (quarantinedItems.length > 0) {
      return computeSafeRange(quarantinedItems);
    }
    return {
      min_safe_temp_c: Number(boxMeta.min_safe_temp_c),
      max_safe_temp_c: Number(boxMeta.max_safe_temp_c)
    };
  }
  return computeSafeRange([]);
}

function computeBreachAndHealth(temp, minSafeTemp, maxSafeTemp, currentHealthStatus) {
  const isHot = temp > maxSafeTemp;
  const isCold = temp < minSafeTemp;
  const isBreach = isHot || isCold;

  let breachType = 'normal';
  if (isHot) {
    breachType = 'terlalu_panas';
  } else if (isCold) {
    breachType = 'terlalu_dingin';
  }

  let nextHealthStatus = currentHealthStatus === 'terkarantina' ? 'terkarantina' : 'normal';
  if (isBreach && currentHealthStatus !== 'terkarantina') {
    nextHealthStatus = 'bahaya';
  }

  return { isHot, isCold, isBreach, breachType, nextHealthStatus };
}

function upsertActiveTemperatureAlarm(params) {
  const {
    boxMeta,
    updatedBox,
    activeItems,
    entities,
    temp,
    minSafeTemp,
    maxSafeTemp,
    breachType,
    isHot
  } = params;

  const existingActiveAlarm = db
    .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status = 'aktif' ORDER BY id DESC LIMIT 1")
    .get(boxMeta.id);

  const snapshotJson = JSON.stringify(
    activeItems.map((item) => ({
      batch_id: item.batch_id,
      batch_code: item.batch_code,
      vaccine_id: item.vaccine_id,
      vaccine_name: item.vaccine_name,
      quantity_doses: item.quantity_doses
    }))
  );

  if (existingActiveAlarm) {
    const nextExtreme = isHot
      ? Math.max(existingActiveAlarm.extreme_temp_c, temp)
      : Math.min(existingActiveAlarm.extreme_temp_c, temp);
    db.prepare(`
      UPDATE temperature_alarms
      SET extreme_temp_c = ?,
          breach_type = ?,
          contained_vaccines_json = ?,
          threshold_min_c = ?,
          threshold_max_c = ?
      WHERE id = ?
    `).run(nextExtreme, breachType, snapshotJson, minSafeTemp, maxSafeTemp, existingActiveAlarm.id);
    return db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(existingActiveAlarm.id);
  }

  const alarmInfo = db
    .prepare(`
      INSERT INTO temperature_alarms (
        box_id, shipment_id, region_id, warehouse_id, facility_id, manufacturer_id,
        breach_type, trigger_temp_c, extreme_temp_c, threshold_min_c, threshold_max_c,
        contained_vaccines_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aktif')
    `)
    .run(
      boxMeta.id,
      updatedBox.active_shipment_id,
      entities.regionId,
      entities.warehouseId,
      entities.facilityId,
      entities.manufacturerId,
      breachType,
      temp,
      temp,
      minSafeTemp,
      maxSafeTemp,
      snapshotJson
    );
  return db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(alarmInfo.lastInsertRowid);
}

function buildTemperatureAlertNotifications({
  recipients,
  entities,
  updatedBox,
  activeItems,
  temp,
  minSafeTemp,
  maxSafeTemp,
  isHot
}) {
  const vaccinesText = activeItems.length > 0
    ? activeItems.map((i) => `${i.vaccine_name} (${i.quantity_doses} dosis)`).join(', ')
    : 'Kotak belum berisi vaksin';
  const breachLabel = isHot ? 'Terlalu Panas' : 'Terlalu Dingin';

  return createNotificationsForUsers(
    recipients.map((r) => r.id),
    {
      region_id: entities.regionId,
      category: 'alarm_suhu',
      severity: 'bahaya',
      title: `Bahaya Suhu ${updatedBox.box_code}: ${temp.toFixed(1)}°C (${breachLabel})`,
      message: `Kotak ${updatedBox.box_code} tercatat ${temp.toFixed(1)}°C (batas aman ${minSafeTemp}°C s.d. ${maxSafeTemp}°C). Isi kotak: ${vaccinesText}.`,
      reference_type: 'cold_box',
      reference_id: updatedBox.id
    }
  );
}

function buildTemperatureRecordMessage(txOutput, temp, isLogBreach, isBoxQuarantined) {
  if (txOutput.alarm_triggered) {
    return `Peringatan suhu berbahaya (${temp.toFixed(1)}°C) dikirim untuk ${txOutput.box.box_code}.`;
  }
  if (isBoxQuarantined && isLogBreach) {
    return `Suhu di luar batas aman (${temp.toFixed(1)}°C) dicatat untuk kotak terkarantina ${txOutput.box.box_code} (peringatan baru tidak dipicu ulang).`;
  }
  if (isBoxQuarantined) {
    return `Suhu (${temp.toFixed(1)}°C) dicatat untuk kotak terkarantina ${txOutput.box.box_code}. Kotak tetap dikarantina hingga pemeriksaan selesai.`;
  }
  return `Suhu aman (${temp.toFixed(1)}°C) dicatat untuk ${txOutput.box.box_code}.`;
}

function recordBoxTemperature(req, res) {
  const boxMeta = getBoxWithMetaByIdOrCode(req.params.boxId);
  if (!boxMeta) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }

  const body = req.body || {};
  const rawTemp = body.temperature_c;
  const hasTemp =
    rawTemp !== undefined &&
    rawTemp !== null &&
    rawTemp !== '' &&
    typeof rawTemp !== 'boolean';
  const temp = hasTemp ? Number(rawTemp) : NaN;
  if (!Number.isFinite(temp) || temp < -80 || temp > 60) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Nilai suhu harus berupa angka valid antara -80.0°C hingga +60.0°C.'
    );
  }
  const note = typeof body.note === 'string' ? body.note.trim() : '';

  let txOutput;
  let createdNotifs = [];

  db.transaction(() => {
    const activeItems = getActiveBoxItems(boxMeta.id);
    const { min_safe_temp_c, max_safe_temp_c } = resolveBoxSafeRange(boxMeta, activeItems);
    const { isHot, isBreach, breachType, nextHealthStatus } = computeBreachAndHealth(
      temp,
      min_safe_temp_c,
      max_safe_temp_c,
      boxMeta.health_status
    );

    const logInfo = db
      .prepare(`
        INSERT INTO temperature_logs (
          box_id, shipment_id, temperature_c, min_safe_temp_c, max_safe_temp_c,
          is_breach, breach_type, source, recorded_by, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'simulator', 'Simulator Suhu Kotak', ?)
      `)
      .run(
        boxMeta.id,
        boxMeta.active_shipment_id,
        temp,
        min_safe_temp_c,
        max_safe_temp_c,
        isBreach ? 1 : 0,
        breachType,
        note || null
      );

    db.prepare(`
      UPDATE cold_boxes
      SET current_temp_c = ?,
          min_safe_temp_c = ?,
          max_safe_temp_c = ?,
          health_status = ?,
          last_temp_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(temp, min_safe_temp_c, max_safe_temp_c, nextHealthStatus, boxMeta.id);

    const logRow = db.prepare('SELECT * FROM temperature_logs WHERE id = ?').get(logInfo.lastInsertRowid);
    const updatedBox = getBoxWithMetaByIdOrCode(boxMeta.id);
    const { entities, recipients } = getNotificationRecipientsForBox(updatedBox);

    const shouldTriggerAlarm = isBreach && boxMeta.health_status !== 'terkarantina';
    let alarmRow = null;
    if (shouldTriggerAlarm) {
      alarmRow = upsertActiveTemperatureAlarm({
        boxMeta,
        updatedBox,
        activeItems,
        entities,
        temp,
        minSafeTemp: min_safe_temp_c,
        maxSafeTemp: max_safe_temp_c,
        breachType,
        isHot
      });
      createdNotifs = buildTemperatureAlertNotifications({
        recipients,
        entities,
        updatedBox,
        activeItems,
        temp,
        minSafeTemp: min_safe_temp_c,
        maxSafeTemp: max_safe_temp_c,
        isHot
      });
    } else if (!isBreach && boxMeta.health_status !== 'terkarantina') {
      // Return any active/acknowledged unquarantined alarm to normal status without erasing history
      db.prepare(`
        UPDATE temperature_alarms
        SET status = 'selesai_normal',
            resolution_action = COALESCE(resolution_action, 'Suhu kembali aman'),
            resolved_at = COALESCE(resolved_at, CURRENT_TIMESTAMP)
        WHERE box_id = ? AND status IN ('aktif', 'diketahui')
      `).run(boxMeta.id);
    }

    const [hydratedBox] = hydrateBoxes([updatedBox]);
    txOutput = {
      box: hydratedBox,
      log: logRow,
      alarm_triggered: shouldTriggerAlarm,
      alarm: alarmRow,
      notified_user_ids: shouldTriggerAlarm ? createdNotifs.map((n) => n.recipient_user_id) : [],
      notified_recipients: shouldTriggerAlarm
        ? recipients.map((r) => ({ id: r.id, role: r.role, email: r.email }))
        : [],
      active_shipment: entities.shipment
    };
  })();

  const isLogBreach = txOutput.log.is_breach === 1;
  const isBoxQuarantined = txOutput.box.health_status === 'terkarantina';

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastBoxEvent(
    'box_temp_updated',
    txOutput.box,
    {
      box: txOutput.box,
      log: txOutput.log,
      alarm_triggered: txOutput.alarm_triggered,
      is_breach: isLogBreach,
      box_quarantined: isBoxQuarantined
    },
    txOutput.active_shipment
  );

  if (txOutput.alarm_triggered && txOutput.alarm) {
    sseHub.broadcastBoxEvent(
      'alarm_triggered',
      txOutput.box,
      {
        alarm: txOutput.alarm,
        box: txOutput.box
      },
      txOutput.active_shipment
    );
  }

  const responseMessage = buildTemperatureRecordMessage(txOutput, temp, isLogBreach, isBoxQuarantined);

  return sendSuccess(
    res,
    200,
    responseMessage,
    {
      box: txOutput.box,
      log: txOutput.log,
      alarm_triggered: txOutput.alarm_triggered,
      is_breach: isLogBreach,
      box_quarantined: isBoxQuarantined,
      alarm: txOutput.alarm,
      notified_user_ids: txOutput.notified_user_ids,
      notified_recipients: txOutput.notified_recipients
    }
  );
}

function simulateTemperatureExcursion(req, res) {
  const boxId = Number(req.body?.box_id);
  if (!Number.isInteger(boxId) || boxId <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID kotak pendingin tidak valid.');
  }
  const box = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(boxId);
  if (!box) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }
  const shipment = box.active_shipment_id
    ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
    : null;
  if (!canAccessBox(req.user, box, shipment)) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses menguji suhu kotak ini.');
  }

  const simulationRequest = Object.create(req);
  simulationRequest.params = { ...req.params, boxId: String(boxId) };
  simulationRequest.body = {
    temperature_c: 9.4,
    note: 'Uji suhu ekskursi dari halaman pemantauan'
  };
  return recordBoxTemperature(simulationRequest, res);
}

module.exports = {
  getSimulatorBoxes,
  recordBoxTemperature,
  simulateTemperatureExcursion
};
