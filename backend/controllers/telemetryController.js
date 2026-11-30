const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessBox, canAccessAlarm } = require('../services/scopeService');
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
      cb.box_code, cb.label AS box_label, cb.current_temp_c, cb.custody_type, cb.health_status,
      reg.region_name,
      w.name AS warehouse_name,
      f.name AS facility_name,
      m.name AS manufacturer_name,
      u1.name AS acknowledged_by_name,
      u2.name AS resolved_by_name
    FROM temperature_alarms ta
    JOIN cold_boxes cb ON ta.box_id = cb.id
    LEFT JOIN regions reg ON ta.region_id = reg.id
    LEFT JOIN warehouses w ON ta.warehouse_id = w.id
    LEFT JOIN facilities f ON ta.facility_id = f.id
    LEFT JOIN manufacturers m ON ta.manufacturer_id = m.id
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
    return { ...a, contained_vaccines: vaccines };
  });

  return sendSuccess(res, 200, 'Daftar peringatan suhu berhasil dimuat.', rows, {
    total: rows.length,
    active_count: rows.filter((r) => r.status === 'aktif').length
  });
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

  db.transaction(() => {
    const box = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(alarm.box_id);
    if (!box) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Kotak pendingin terkait tidak ditemukan.');
    }

    const activeItems = db
      .prepare("SELECT * FROM box_items WHERE box_id = ? AND status = 'di_dalam_kotak'")
      .all(box.id);

    db.prepare("UPDATE box_items SET status = 'terkarantina' WHERE box_id = ? AND status = 'di_dalam_kotak'")
      .run(box.id);

    db.prepare("UPDATE cold_boxes SET health_status = 'terkarantina' WHERE id = ?").run(box.id);

    const lockedBatchIds = [];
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
          db.prepare("UPDATE shipments SET status = 'terkarantina' WHERE id = ?").run(ship.id);
          if (ship.requisition_id) {
            db.prepare("UPDATE requisitions SET status = 'terkarantina_pengiriman', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
              .run(ship.requisition_id);
          }
          if (ship.po_id) {
            db.prepare("UPDATE batches SET status = 'terkarantina' WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'")
              .run(ship.po_id);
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

    result = {
      alarm: updatedAlarm,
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
    createdNotifs = createNotificationsForUsers([...dinkesIds, ...gudangIds, ...pkmIds], {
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
  acknowledgeAlarm,
  quarantineAlarm
};
