const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessBox, canAccessAlarm, canAccessShipment } = require('../services/scopeService');
const { getActiveBoxItems, getBoxWithMetaByIdOrCode, hydrateBoxes } = require('../services/boxService');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const sseHub = require('../services/sseHub');

function getTemperatureLogs(req, res) {
  const user = req.user;
  const { box_id, breach_only, limit } = req.query || {};
  const maxLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);

  if (box_id !== undefined && box_id !== '') {
    const parsedBoxId = Number(box_id);
    if (!Number.isInteger(parsedBoxId) || parsedBoxId <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID kotak pendingin tidak valid.');
    }
    const box = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(parsedBoxId);
    if (!box) {
      return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
    }
    const activeShip = box.active_shipment_id
      ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
      : null;
    if (!canAccessBox(user, box, activeShip)) {
      return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses melihat riwayat suhu kotak ini.');
    }
  }

  const allBoxes = db.prepare('SELECT * FROM cold_boxes').all();
  const shipStmt = db.prepare('SELECT * FROM shipments WHERE id = ?');
  const accessibleIds = new Set(
    allBoxes
      .filter((b) => {
        const activeShip = b.active_shipment_id ? shipStmt.get(b.active_shipment_id) : null;
        return canAccessBox(user, b, activeShip);
      })
      .map((b) => b.id)
  );

  if (accessibleIds.size === 0) {
    return sendSuccess(res, 200, 'Riwayat suhu berhasil dimuat.', []);
  }

  let sql = `
    SELECT tl.*, cb.box_code, cb.label AS box_label
    FROM temperature_logs tl
    JOIN cold_boxes cb ON tl.box_id = cb.id
    WHERE 1 = 1
  `;
  const params = [];

  if (box_id) {
    sql += ' AND tl.box_id = ?';
    params.push(Number(box_id));
  } else {
    const placeholders = Array.from(accessibleIds).map(() => '?').join(',');
    sql += ` AND tl.box_id IN (${placeholders})`;
    params.push(...Array.from(accessibleIds));
  }

  if (breach_only === 'true') {
    sql += ' AND tl.is_breach = 1';
  }

  sql += ' ORDER BY tl.id DESC LIMIT ?';
  params.push(maxLimit);

  const logs = db.prepare(sql).all(...params);
  return sendSuccess(res, 200, 'Riwayat suhu kotak berhasil dimuat.', logs, { total: logs.length });
}

function getAlarms(req, res) {
  const user = req.user;
  const { status } = req.query || {};

  let sql = `
    SELECT
      ta.*,
      cb.box_code, cb.label AS box_label, cb.sensor_id, cb.current_temp_c, cb.custody_type, cb.health_status,
      reg.region_name,
      w.name AS warehouse_name,
      f.name AS facility_name,
      m.name AS manufacturer_name,
      ship.shipment_code,
      ship.courier_name,
      u1.name AS acknowledged_by_name,
      u2.name AS resolved_by_name
    FROM temperature_alarms ta
    JOIN cold_boxes cb ON ta.box_id = cb.id
    LEFT JOIN regions reg ON ta.region_id = reg.id
    LEFT JOIN warehouses w ON ta.warehouse_id = w.id
    LEFT JOIN facilities f ON ta.facility_id = f.id
    LEFT JOIN manufacturers m ON ta.manufacturer_id = m.id
    LEFT JOIN shipments ship ON ta.shipment_id = ship.id
    LEFT JOIN users u1 ON ta.acknowledged_by_user_id = u1.id
    LEFT JOIN users u2 ON ta.resolved_by_user_id = u2.id
    WHERE 1 = 1
  `;
  const params = [];

  if (user.role === 'gudang') {
    sql += ' AND ta.warehouse_id = ?';
    params.push(user.warehouse_id);
  } else if (user.role === 'puskesmas') {
    sql += ' AND ta.facility_id = ?';
    params.push(user.facility_id);
  } else if (user.role === 'produsen') {
    sql += ' AND ta.manufacturer_id = ?';
    params.push(user.manufacturer_id);
  }

  if (status) {
    sql += ' AND ta.status = ?';
    params.push(String(status).trim());
  }

  sql += `
    ORDER BY
      CASE WHEN ta.status = 'aktif' THEN 0 WHEN ta.status = 'diketahui' THEN 1 ELSE 2 END,
      ta.id DESC
  `;

  const rows = db.prepare(sql).all(...params).map((a) => {
    let vaccines = [];
    try {
      vaccines = JSON.parse(a.contained_vaccines_json || '[]');
    } catch (_) {
      vaccines = [];
    }
    const now = Date.now();
    const alarmStart = parseDatabaseDate(a.triggered_at);
    const alarmEnd = a.resolved_at ? parseDatabaseDate(a.resolved_at) : now;
    const logs = db.prepare(`
      SELECT temperature_c, min_safe_temp_c, max_safe_temp_c, recorded_at
      FROM temperature_logs
      WHERE box_id = ? AND recorded_at >= ?
      ORDER BY recorded_at ASC, id ASC
    `).all(a.box_id, a.triggered_at);
    let excursionDeviation = 0;
    let currentDeviationRate = 0;
    for (let index = 0; index < logs.length; index += 1) {
      const log = logs[index];
      const logTime = parseDatabaseDate(log.recorded_at);
      if (!Number.isFinite(logTime)) continue;
      const nextLogTime = index + 1 < logs.length
        ? parseDatabaseDate(logs[index + 1].recorded_at)
        : alarmEnd;
      const intervalStart = Math.max(alarmStart, logTime);
      const intervalEnd = Math.min(alarmEnd, Number.isFinite(nextLogTime) ? nextLogTime : alarmEnd);
      const deviation = getTemperatureDeviation(
        Number(log.temperature_c),
        Number(log.min_safe_temp_c),
        Number(log.max_safe_temp_c)
      );
      if (intervalEnd > intervalStart) {
        excursionDeviation += deviation * ((intervalEnd - intervalStart) / 60000);
      }
      if (index === logs.length - 1 && ['aktif', 'diketahui'].includes(a.status)) {
        currentDeviationRate = deviation;
      }
    }

    return {
      ...a,
      contained_vaccines: vaccines,
      excursion_elapsed_seconds: Math.max(0, Math.floor((alarmEnd - alarmStart) / 1000)),
      excursion_deviation_c_minutes: Number(excursionDeviation.toFixed(3)),
      excursion_deviation_rate_c_per_minute: currentDeviationRate,
      excursion_calculated_at: new Date(now).toISOString()
    };
  });

  return sendSuccess(res, 200, 'Daftar peringatan suhu berhasil dimuat.', rows, {
    total: rows.length,
    active_count: rows.filter((r) => r.status === 'aktif').length
  });
}

function parseDatabaseDate(value) {
  if (!value) return NaN;
  const normalized = String(value).includes('T')
    ? String(value)
    : `${String(value).replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function getTemperatureDeviation(temperature, minSafe, maxSafe) {
  if (!Number.isFinite(temperature) || !Number.isFinite(minSafe) || !Number.isFinite(maxSafe)) return 0;
  if (temperature > maxSafe) return temperature - maxSafe;
  if (temperature < minSafe) return minSafe - temperature;
  return 0;
}

function mitigateAlarm(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID peringatan suhu tidak valid.');
  }
  const alarm = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(id);
  if (!alarm) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data peringatan suhu tidak ditemukan.');
  }
  if (!canAccessAlarm(req.user, alarm)) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses terhadap peringatan suhu wilayah atau instansi lain.');
  }
  if (!['aktif', 'diketahui'].includes(alarm.status)) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Tindakan hanya dapat dicatat pada peringatan yang masih berlangsung.');
  }

  const allowedActions = [
    'Penggantian Ice-Pack',
    'Redirect Rute Pengiriman',
    'Hubungi Pengemudi'
  ];
  const action = typeof req.body?.resolution_action === 'string'
    ? req.body.resolution_action.trim()
    : '';
  const notes = typeof req.body?.resolution_notes === 'string'
    ? req.body.resolution_notes.trim()
    : '';
  if (!allowedActions.includes(action)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Pilih tindakan darurat yang tersedia.');
  }
  if (notes.length > 2000) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Catatan tindakan paling banyak 2.000 karakter.');
  }

  db.prepare(`
    UPDATE temperature_alarms
    SET resolution_action = ?, resolution_notes = ?
    WHERE id = ?
  `).run(action, notes || null, id);

  const updated = db.prepare(`
    SELECT ta.*, cb.box_code, cb.label AS box_label, cb.sensor_id
    FROM temperature_alarms ta
    JOIN cold_boxes cb ON ta.box_id = cb.id
    WHERE ta.id = ?
  `).get(id);
  sseHub.broadcastAlarmEvent('alarm_updated', updated, {
    type: 'mitigated',
    alarm: updated
  });

  return sendSuccess(res, 200, 'Tindakan darurat berhasil dicatat.', updated);
}

function acknowledgeAlarm(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID peringatan suhu tidak valid.');
  }
  const alarm = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(id);
  if (!alarm) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data peringatan suhu tidak ditemukan.');
  }
  if (!canAccessAlarm(req.user, alarm)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses terhadap peringatan suhu wilayah atau instansi lain.'
    );
  }
  if (alarm.status === 'dikarantina') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Peringatan ini sudah ditindaklanjuti dengan karantina.');
  }
  if (alarm.status === 'selesai_normal') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Peringatan ini sudah selesai karena suhu kotak kembali aman.');
  }

  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

  db.prepare(`
    UPDATE temperature_alarms
    SET status = 'diketahui',
        acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
        acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
        resolution_notes = CASE WHEN ? != '' THEN ? ELSE resolution_notes END
    WHERE id = ?
  `).run(req.user.id, note, note, id);

  const updated = db
    .prepare(`
      SELECT ta.*, cb.box_code, cb.label AS box_label, u1.name AS acknowledged_by_name
      FROM temperature_alarms ta
      JOIN cold_boxes cb ON ta.box_id = cb.id
      LEFT JOIN users u1 ON ta.acknowledged_by_user_id = u1.id
      WHERE ta.id = ?
    `)
    .get(id);

  sseHub.broadcastAlarmEvent('alarm_updated', updated, {
    type: 'acknowledged',
    alarm: updated
  });

  return sendSuccess(
    res,
    200,
    `Peringatan suhu kotak ${updated.box_code} telah ditandai sudah diketahui oleh ${req.user.name}.`,
    updated
  );
}

function quarantineAlarm(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID peringatan suhu tidak valid.');
  }
  const alarm = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(id);
  if (!alarm) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data peringatan suhu tidak ditemukan.');
  }
  if (!canAccessAlarm(user, alarm)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses mengkarantina kotak milik wilayah atau instansi lain.'
    );
  }
  if (alarm.status === 'dikarantina') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Isi kotak pada peringatan ini sudah berstatus terkarantina.');
  }
  if (alarm.status === 'selesai_normal') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Peringatan suhu ini sudah berakhir normal.');
  }

  const body = req.body || {};
  const cause = typeof body.cause === 'string' && body.cause.trim()
    ? body.cause.trim()
    : 'Paparan suhu di luar batas aman';
  const exposureDuration = typeof body.exposure_duration_text === 'string' && body.exposure_duration_text.trim()
    ? body.exposure_duration_text.trim()
    : 'Segera saat peringatan aktif';
  const resolutionNotes = typeof body.resolution_notes === 'string' ? body.resolution_notes.trim() : '';

  let result;
  let createdNotifs = [];
  const siblingUpdatedAlarms = [];
  const siblingBoxUpdates = [];

  db.transaction(() => {
    const box = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(alarm.box_id);
    if (!box) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Kotak pendingin terkait tidak ditemukan.');
    }

    const activeItems = db
      .prepare("SELECT * FROM box_items WHERE box_id = ? AND status = 'di_dalam_kotak'")
      .all(box.id);

    db.prepare("UPDATE box_items SET status = 'terkarantina', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP) WHERE box_id = ? AND status = 'di_dalam_kotak'")
      .run(box.id);

    db.prepare("UPDATE cold_boxes SET health_status = 'terkarantina' WHERE id = ?").run(box.id);

    const lockedBatchIds = [];
    let activeShipment = null;
    if (box.custody_type === 'warehouse') {
      const batchUpdateStmt = db.prepare("UPDATE batches SET status = 'terkarantina' WHERE id = ?");
      for (const item of activeItems) {
        batchUpdateStmt.run(item.batch_id);
        lockedBatchIds.push(item.batch_id);
      }
    } else if (box.custody_type === 'in_transit' || alarm.shipment_id || box.active_shipment_id) {
      const shipmentId = alarm.shipment_id || box.active_shipment_id;
      if (shipmentId) {
        const ship = db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipmentId);
        if (ship) {
          activeShipment = ship;
          db.prepare("UPDATE shipments SET status = 'terkarantina' WHERE id = ?").run(ship.id);
          if (ship.requisition_id) {
            db.prepare("UPDATE requisitions SET status = 'terkarantina_pengiriman', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
              .run(ship.requisition_id);
          }
          if (ship.po_id) {
            db.prepare("UPDATE purchase_orders SET status = 'terkarantina', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
              .run(ship.po_id);
            const poBatches = db
              .prepare(`
                SELECT id FROM batches
                WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
                  AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
              `)
              .all(ship.po_id, box.id);
            db.prepare(`
              UPDATE batches
              SET status = 'terkarantina',
                  storage_location = 'Area Karantina — Pengiriman Pabrik'
              WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
                AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
            `).run(ship.po_id, box.id);
            for (const pb of poBatches) lockedBatchIds.push(pb.id);
          }

          // Handle sibling cold boxes on the same multi-box shipment consistently
          const siblingBoxes = db
            .prepare(`
              SELECT cb.*
              FROM shipment_boxes sb
              JOIN cold_boxes cb ON sb.box_id = cb.id
              WHERE sb.shipment_id = ? AND cb.id != ?
            `)
            .all(ship.id, box.id);

          for (const sib of siblingBoxes) {
            const sibOpenAlarms = db
              .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui')")
              .all(sib.id);
            const sibHasIssue = sibOpenAlarms.length > 0 || sib.health_status === 'bahaya' || sib.health_status === 'terkarantina';
            const sibMetaBefore = getBoxWithMetaByIdOrCode(sib.id);

            if (sibHasIssue) {
              db.prepare("UPDATE box_items SET status = 'terkarantina', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP) WHERE box_id = ? AND status = 'di_dalam_kotak'")
                .run(sib.id);
              db.prepare("UPDATE cold_boxes SET health_status = 'terkarantina' WHERE id = ?").run(sib.id);
              if (ship.po_id) {
                const sibPoBatches = db
                  .prepare(`
                    SELECT id FROM batches
                    WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
                      AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
                  `)
                  .all(ship.po_id, sib.id);
                db.prepare(`
                  UPDATE batches
                  SET status = 'terkarantina',
                      storage_location = 'Area Karantina — Pengiriman Pabrik'
                  WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
                    AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
                `).run(ship.po_id, sib.id);
                for (const pb of sibPoBatches) lockedBatchIds.push(pb.id);
              }
              if (sibOpenAlarms.length > 0) {
                db.prepare(`
                  UPDATE temperature_alarms
                  SET status = 'dikarantina',
                      acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
                      acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
                      resolution_action = 'Karantina Isi Kotak',
                      resolution_notes = ?,
                      resolved_by_user_id = ?,
                      resolved_at = CURRENT_TIMESTAMP
                  WHERE box_id = ? AND status IN ('aktif', 'diketahui')
                `).run(user.id, `Dikarantina bersama pengiriman ${ship.shipment_code}`, user.id, sib.id);
                for (const oa of sibOpenAlarms) {
                  const ref = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(oa.id);
                  if (ref) siblingUpdatedAlarms.push(ref);
                }
              }
            } else {
              const sibActiveItems = getActiveBoxItems(sib.id);
              db.prepare("UPDATE box_items SET status = 'dikembalikan', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP) WHERE box_id = ? AND status = 'di_dalam_kotak'")
                .run(sib.id);

              if (ship.shipment_type === 'gudang_ke_puskesmas') {
                const restoreBatchStmt = db.prepare(`
                  UPDATE batches
                  SET available_quantity = available_quantity + ?,
                      status = CASE WHEN status = 'habis' THEN 'tersedia' ELSE status END
                  WHERE id = ?
                `);
                for (const item of sibActiveItems) {
                  restoreBatchStmt.run(item.quantity_doses, item.batch_id);
                }
                db.prepare(`
                  UPDATE cold_boxes
                  SET custody_type = 'warehouse',
                      facility_id = NULL,
                      active_shipment_id = NULL,
                      current_temp_c = 4.5,
                      min_safe_temp_c = 2.0,
                      max_safe_temp_c = 8.0,
                      health_status = 'normal',
                      last_temp_at = CURRENT_TIMESTAMP
                  WHERE id = ?
                `).run(sib.id);
              } else if (ship.shipment_type === 'pabrik_ke_gudang') {
                if (ship.po_id) {
                  db.prepare(`
                    UPDATE batches
                    SET status = 'dikembalikan_pabrik',
                        available_quantity = 0,
                        storage_location = 'Dikembalikan ke Pabrik'
                    WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
                      AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
                  `).run(ship.po_id, sib.id);
                }
                db.prepare(`
                  UPDATE cold_boxes
                  SET custody_type = 'manufacturer',
                      region_id = 1,
                      warehouse_id = NULL,
                      facility_id = NULL,
                      active_shipment_id = NULL,
                      current_temp_c = 4.2,
                      min_safe_temp_c = 2.0,
                      max_safe_temp_c = 8.0,
                      health_status = 'normal',
                      last_temp_at = CURRENT_TIMESTAMP
                  WHERE id = ?
                `).run(sib.id);
              }
            }

            const [sibHydrated] = hydrateBoxes([getBoxWithMetaByIdOrCode(sib.id)]);
            siblingBoxUpdates.push({ scopeBox: sibMetaBefore || sibHydrated, hydrated: sibHydrated });
          }
        }
      }
    }

    const fullResolutionText = `${cause} (Durasi: ${exposureDuration})${resolutionNotes ? ' — ' + resolutionNotes : ''}`;
    db.prepare(`
      UPDATE temperature_alarms
      SET status = 'dikarantina',
          acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
          acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
          resolution_action = 'Karantina Isi Kotak',
          resolution_notes = ?,
          resolved_by_user_id = ?,
          resolved_at = CURRENT_TIMESTAMP
      WHERE id = ? OR (box_id = ? AND status IN ('aktif', 'diketahui'))
    `).run(user.id, fullResolutionText, user.id, alarm.id, alarm.box_id);

    const updatedAlarm = db
      .prepare(`
        SELECT ta.*, cb.box_code, cb.label AS box_label
        FROM temperature_alarms ta
        JOIN cold_boxes cb ON ta.box_id = cb.id
        WHERE ta.id = ?
      `)
      .get(alarm.id);

    const [hydratedBox] = hydrateBoxes([getBoxWithMetaByIdOrCode(box.id)]);

    result = {
      alarm: updatedAlarm,
      hydratedBox,
      activeShipment,
      quarantined_items_count: activeItems.length,
      locked_batch_ids: [...new Set(lockedBatchIds)]
    };

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    const gudangIds = alarm.warehouse_id
      ? getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: alarm.warehouse_id })
      : [];
    const pkmIds = alarm.facility_id
      ? getApprovedUserIdsByFilter({ roles: ['puskesmas'], facilityId: alarm.facility_id })
      : [];
    const mfgIds = alarm.manufacturer_id
      ? getApprovedUserIdsByFilter({ roles: ['produsen'], manufacturerId: alarm.manufacturer_id })
      : [];
    createdNotifs = createNotificationsForUsers([...dinkesIds, ...gudangIds, ...pkmIds, ...mfgIds], {
      region_id: alarm.region_id,
      category: 'alarm_suhu',
      severity: 'peringatan',
      title: `Isi Kotak ${updatedAlarm.box_code} Dikarantina`,
      message: `${user.name} mengkarantina seluruh isi kotak ${updatedAlarm.box_code}. Penyebab: ${cause}.`,
      reference_type: 'cold_box',
      reference_id: alarm.box_id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastAlarmEvent('alarm_updated', result.alarm, {
    type: 'quarantined',
    alarm: result.alarm
  });
  for (const sibAl of siblingUpdatedAlarms) {
    sseHub.broadcastAlarmEvent('alarm_updated', sibAl, { type: 'quarantined', alarm: sibAl });
  }
  sseHub.broadcastBoxEvent(
    'box_temp_updated',
    result.hydratedBox,
    { box: result.hydratedBox, quarantined: true },
    result.activeShipment
  );
  for (const sibUpd of siblingBoxUpdates) {
    sseHub.broadcastBoxEvent(
      'box_temp_updated',
      sibUpd.scopeBox,
      { box: sibUpd.hydrated },
      result.activeShipment
    );
  }
  sseHub.broadcastOrderUpdate(
    (u) => {
      if (result.activeShipment) return canAccessShipment(u, result.activeShipment);
      return (
        u.role === 'dinkes' ||
        (u.role === 'gudang' && alarm.warehouse_id != null && u.warehouse_id === alarm.warehouse_id) ||
        (u.role === 'puskesmas' && alarm.facility_id != null && u.facility_id === alarm.facility_id) ||
        (u.role === 'produsen' && alarm.manufacturer_id != null && u.manufacturer_id === alarm.manufacturer_id)
      );
    },
    {
      type: 'quarantined',
      box_id: alarm.box_id,
      shipment_id: result.activeShipment?.id || null
    }
  );

  return sendSuccess(
    res,
    200,
    `Seluruh isi kotak ${result.alarm.box_code} berhasil dikarantina dan diblokir dari pengiriman.`,
    result
  );
}

module.exports = {
  getTemperatureLogs,
  getAlarms,
  mitigateAlarm,
  acknowledgeAlarm,
  quarantineAlarm
};
