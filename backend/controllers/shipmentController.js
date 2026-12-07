const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessShipment } = require('../services/scopeService');
const { generateNextCode } = require('../services/codeGenerator');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const { resolveUniqueFleet } = require('../services/fleetService');
const {
  evaluateCoolingHoldSchedule,
  saveShipmentRouteStops,
  getShipmentRouteStops
} = require('../services/routeScheduleService');
const sseHub = require('../services/sseHub');

function isValidSignatureData(value) {
  if (
    typeof value !== 'string' ||
    value.length > 1_000_000 ||
    !value.startsWith('data:image/png;base64,')
  ) {
    return false;
  }
  const encodedImage = value.slice('data:image/png;base64,'.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedImage)) return false;
  const imageBytes = Buffer.from(encodedImage, 'base64');
  return imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
}

function hydrateShipments(rows) {
  if (!rows || rows.length === 0) return [];

  const getBoxesStmt = db.prepare(`
    SELECT cb.*
    FROM shipment_boxes sb
    JOIN cold_boxes cb ON sb.box_id = cb.id
    WHERE sb.shipment_id = ?
    ORDER BY cb.id ASC
  `);
  const getReqAllocItemsStmt = db.prepare(`
    SELECT
      ra.id, ra.box_id, ra.batch_id, b.vaccine_id, ra.allocated_doses AS quantity_doses,
      COALESCE(
        (SELECT bi.status FROM box_items bi WHERE bi.box_id = ra.box_id AND bi.batch_id = ra.batch_id ORDER BY bi.id DESC LIMIT 1),
        'di_dalam_kotak'
      ) AS status,
      b.batch_code, b.expiry_date,
      v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
    FROM requisition_allocations ra
    JOIN requisition_items ri ON ra.requisition_item_id = ri.id
    JOIN batches b ON ra.batch_id = b.id
    JOIN vaccines v ON b.vaccine_id = v.id
    WHERE ri.requisition_id = ? AND ra.box_id = ?
    ORDER BY ra.id ASC
  `);
  const getPoBoxItemsStmt = db.prepare(`
    SELECT
      bi.id, bi.box_id, bi.batch_id, bi.vaccine_id, bi.quantity_doses, bi.status,
      b.batch_code, b.expiry_date,
      v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
    FROM box_items bi
    JOIN batches b ON bi.batch_id = b.id
    JOIN vaccines v ON bi.vaccine_id = v.id
    WHERE bi.box_id = ? AND b.source_po_id = ?
    ORDER BY bi.id ASC
  `);
  const getActiveBoxItemsStmt = db.prepare(`
    SELECT
      bi.id, bi.box_id, bi.batch_id, bi.vaccine_id, bi.quantity_doses, bi.status,
      b.batch_code, b.expiry_date,
      v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
    FROM box_items bi
    JOIN batches b ON bi.batch_id = b.id
    JOIN vaccines v ON bi.vaccine_id = v.id
    WHERE bi.box_id = ? AND bi.status = 'di_dalam_kotak'
    ORDER BY bi.id ASC
  `);
  const getBastStmt = db.prepare('SELECT * FROM bast_records WHERE shipment_id = ?');
  const getBastBoxTempsStmt = db.prepare(`
    SELECT tl.box_id, cb.box_code, tl.temperature_c AS arrival_temp_c
    FROM temperature_logs tl
    JOIN cold_boxes cb ON tl.box_id = cb.id
    WHERE tl.shipment_id = ? AND tl.source = 'penerimaan'
    ORDER BY tl.id ASC
  `);

  return rows.map((s) => {
    const boxes = getBoxesStmt.all(s.id).map((b) => {
      let items = [];
      if (s.shipment_type === 'gudang_ke_puskesmas' && s.requisition_id) {
        items = getReqAllocItemsStmt.all(s.requisition_id, b.id);
      } else if (s.shipment_type === 'pabrik_ke_gudang' && s.po_id) {
        items = getPoBoxItemsStmt.all(b.id, s.po_id);
      }
      if (items.length === 0 && ['siap_kirim', 'dalam_perjalanan', 'tiba'].includes(s.status)) {
        items = getActiveBoxItemsStmt.all(b.id);
      }
      return {
        ...b,
        items
      };
    });
    const bastRow = getBastStmt.get(s.id) || null;
    let bast = bastRow;
    if (bastRow) {
      const seenTempBoxes = new Set();
      const boxTemps = [];
      for (const row of getBastBoxTempsStmt.all(s.id)) {
        if (!seenTempBoxes.has(row.box_id)) {
          seenTempBoxes.add(row.box_id);
          boxTemps.push(row);
        }
      }
      bast = { ...bastRow, box_temps: boxTemps };
    }
    let routeStops = getShipmentRouteStops(db, s.id);
    if (routeStops.length === 0) {
      routeStops = [
        {
          stop_order: 1,
          facility_id: s.facility_id || null,
          warehouse_id: s.facility_id ? null : s.warehouse_id || null,
          stop_label: s.facility_name || s.warehouse_name || 'Tujuan Pengiriman',
          estimated_arrival_at: s.eta_date,
          stop_status: s.status === 'diterima_bast' ? 'selesai' : s.status === 'tiba' ? 'tiba' : 'dalam_perjalanan',
          notes: null
        }
      ];
    }

    let scheduleInfo = {
      coolingHoldHours: Number(s.cooling_hold_hours || 48),
      estimatedTransitHours: 6,
      exceedsHoldLimit: false
    };
    try {
      scheduleInfo = evaluateCoolingHoldSchedule({
        scheduledDepartureAt: s.scheduled_departure_at || s.dispatched_at,
        etaDate: s.eta_date,
        coolingHoldHours: s.cooling_hold_hours || 48,
        enforceHoldLimit: false
      });
    } catch (_) {
      // Preserve safe fallback metadata for historical/seeded shipments
    }

    return {
      ...s,
      cooling_hold_hours: scheduleInfo.coolingHoldHours,
      estimated_transit_hours: scheduleInfo.estimatedTransitHours,
      exceeds_hold_limit: scheduleInfo.exceedsHoldLimit,
      route_stops: routeStops,
      boxes,
      bast
    };
  });
}

function getShipments(req, res) {
  const user = req.user;
  const { status, shipment_type } = req.query || {};

  let sql = `
    SELECT
      s.*,
      reg.region_name,
      m.name AS manufacturer_name,
      w.name AS warehouse_name, w.code AS warehouse_code,
      f.name AS facility_name, f.code AS facility_code, f.address AS facility_address,
      r.order_number,
      po.po_number,
      u.name AS created_by_name
    FROM shipments s
    JOIN regions reg ON s.region_id = reg.id
    LEFT JOIN manufacturers m ON s.manufacturer_id = m.id
    JOIN warehouses w ON s.warehouse_id = w.id
    LEFT JOIN facilities f ON s.facility_id = f.id
    LEFT JOIN requisitions r ON s.requisition_id = r.id
    LEFT JOIN purchase_orders po ON s.po_id = po.id
    JOIN users u ON s.created_by_user_id = u.id
    WHERE 1 = 1
  `;
  const params = [];

  if (user.role === 'gudang') {
    sql += ' AND s.warehouse_id = ?';
    params.push(user.warehouse_id);
  } else if (user.role === 'puskesmas') {
    sql += " AND s.shipment_type = 'gudang_ke_puskesmas' AND s.facility_id = ?";
    params.push(user.facility_id);
  } else if (user.role === 'produsen') {
    sql += " AND s.shipment_type = 'pabrik_ke_gudang' AND s.manufacturer_id = ?";
    params.push(user.manufacturer_id);
  }

  if (status) {
    sql += ' AND s.status = ?';
    params.push(String(status).trim());
  }
  if (shipment_type) {
    sql += ' AND s.shipment_type = ?';
    params.push(String(shipment_type).trim());
  }

  sql += ' ORDER BY s.id DESC';
  const rows = db.prepare(sql).all(...params);
  const hydrated = hydrateShipments(rows);

  return sendSuccess(res, 200, 'Daftar pengiriman berhasil dimuat.', hydrated, {
    total: hydrated.length
  });
}

function getShipmentById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengiriman tidak valid.');
  }

  const row = db
    .prepare(`
      SELECT
        s.*,
        reg.region_name,
        m.name AS manufacturer_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        f.name AS facility_name, f.code AS facility_code, f.address AS facility_address,
        r.order_number,
        po.po_number,
        u.name AS created_by_name
      FROM shipments s
      JOIN regions reg ON s.region_id = reg.id
      LEFT JOIN manufacturers m ON s.manufacturer_id = m.id
      JOIN warehouses w ON s.warehouse_id = w.id
      LEFT JOIN facilities f ON s.facility_id = f.id
      LEFT JOIN requisitions r ON s.requisition_id = r.id
      LEFT JOIN purchase_orders po ON s.po_id = po.id
      JOIN users u ON s.created_by_user_id = u.id
      WHERE s.id = ?
    `)
    .get(id);

  if (!row) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data pengiriman tidak ditemukan.');
  }

  if (!canAccessShipment(req.user, row)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk melihat pengiriman milik instansi atau wilayah lain.'
    );
  }

  const [hydrated] = hydrateShipments([row]);
  return sendSuccess(res, 200, 'Rincian pengiriman berhasil dimuat.', hydrated);
}

function updateShipmentStatus(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengiriman tidak valid.');
  }

  const shipment = db
    .prepare(`
      SELECT s.*, w.name AS warehouse_name, f.name AS facility_name
      FROM shipments s
      JOIN warehouses w ON s.warehouse_id = w.id
      LEFT JOIN facilities f ON s.facility_id = f.id
      WHERE s.id = ?
    `)
    .get(id);

  if (!shipment) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data pengiriman tidak ditemukan.');
  }

  if (user.role === 'gudang') {
    if (shipment.shipment_type !== 'gudang_ke_puskesmas' || shipment.warehouse_id !== user.warehouse_id) {
      return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses mengubah status pengiriman ini.');
    }
  }
  if (user.role === 'produsen' && (shipment.shipment_type !== 'pabrik_ke_gudang' || shipment.manufacturer_id !== user.manufacturer_id)) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses mengubah pengiriman pabrik lain.');
  }

  const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
  if (!['dalam_perjalanan', 'terlambat', 'tiba'].includes(nextStatus)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Status pengiriman tidak valid.');
  }

  if (['diterima_bast', 'terkarantina'].includes(shipment.status)) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Pengiriman ini sudah selesai atau dikarantina.');
  }
  if (shipment.status === 'tiba' && ['dalam_perjalanan', 'terlambat'].includes(nextStatus)) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Status pengiriman yang sudah tiba tidak dapat dikembalikan.');
  }

  let createdNotifs = [];
  db.transaction(() => {
    db.prepare(`
      UPDATE shipments
      SET status = ?,
          arrived_at = CASE WHEN ? = 'tiba' THEN CURRENT_TIMESTAMP ELSE arrived_at END
      WHERE id = ?
    `).run(nextStatus, nextStatus, id);

    if (nextStatus === 'tiba' && shipment.shipment_type === 'gudang_ke_puskesmas' && shipment.requisition_id) {
      db.prepare("UPDATE requisitions SET status = 'tiba_di_puskesmas', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(shipment.requisition_id);

      const pkmIds = getApprovedUserIdsByFilter({ roles: ['puskesmas'], facilityId: shipment.facility_id });
      const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
      createdNotifs = createNotificationsForUsers([...pkmIds, ...dinkesIds], {
        region_id: shipment.region_id,
        category: 'pengiriman',
        severity: 'sukses',
        title: `Kiriman Vaksin Sudah Tiba (${shipment.shipment_code})`,
        message: `Kiriman dari ${shipment.warehouse_name} sudah tiba di ${shipment.facility_name}. Silakan periksa suhu dan konfirmasi Bukti Terima.`,
        reference_type: 'shipment',
        reference_id: shipment.id
      });
    } else if (nextStatus === 'tiba' && shipment.shipment_type === 'pabrik_ke_gudang') {
      const gudangIds = getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: shipment.warehouse_id });
      const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
      createdNotifs = createNotificationsForUsers([...gudangIds, ...dinkesIds], {
        region_id: shipment.region_id,
        category: 'pengiriman',
        severity: 'sukses',
        title: `Kiriman Pabrik Sudah Tiba (${shipment.shipment_code})`,
        message: `Kiriman vaksin dari pabrik sudah tiba di ${shipment.warehouse_name}. Silakan periksa suhu kedatangan.`,
        reference_type: 'shipment',
        reference_id: shipment.id
      });
    } else if (nextStatus === 'terlambat') {
      const targetIds =
        shipment.shipment_type === 'gudang_ke_puskesmas' && shipment.facility_id
          ? getApprovedUserIdsByFilter({ roles: ['puskesmas'], facilityId: shipment.facility_id })
          : getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: shipment.warehouse_id });
      const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
      const destLabel =
        shipment.shipment_type === 'gudang_ke_puskesmas' ? shipment.facility_name : shipment.warehouse_name;
      createdNotifs = createNotificationsForUsers([...targetIds, ...dinkesIds], {
        region_id: shipment.region_id,
        category: 'pengiriman',
        severity: 'peringatan',
        title: `Kiriman Vaksin Terlambat (${shipment.shipment_code})`,
        message: `Pengiriman menuju ${destLabel} mengalami keterlambatan di rute perjalanan. Pantau suhu kotak pendingin secara berkala.`,
        reference_type: 'shipment',
        reference_id: shipment.id
      });
    }
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => canAccessShipment(u, shipment),
    { type: 'shipment_status_updated', shipment_id: shipment.id, status: nextStatus }
  );

  const updated = db.prepare('SELECT * FROM shipments WHERE id = ?').get(id);
  return sendSuccess(res, 200, `Status pengiriman ${shipment.shipment_code} diperbarui.`, updated);
}

function createBast(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengiriman tidak valid.');
  }

  const shipment = db
    .prepare(`
      SELECT s.*, w.name AS warehouse_name, f.name AS facility_name, m.name AS manufacturer_name
      FROM shipments s
      JOIN warehouses w ON s.warehouse_id = w.id
      LEFT JOIN facilities f ON s.facility_id = f.id
      LEFT JOIN manufacturers m ON s.manufacturer_id = m.id
      WHERE s.id = ?
    `)
    .get(id);

  if (!shipment) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data pengiriman tidak ditemukan.');
  }

  if (user.role === 'puskesmas') {
    if (shipment.shipment_type !== 'gudang_ke_puskesmas' || shipment.facility_id !== user.facility_id) {
      return sendError(
        res,
        403,
        'ERR_FORBIDDEN_SCOPE',
        'Anda tidak memiliki akses untuk menandatangani Bukti Terima milik Puskesmas lain.'
      );
    }
  } else if (user.role === 'gudang') {
    if (shipment.shipment_type !== 'pabrik_ke_gudang' || shipment.warehouse_id !== user.warehouse_id) {
      return sendError(
        res,
        403,
        'ERR_FORBIDDEN_SCOPE',
        'Anda hanya dapat menerima kiriman pabrik untuk gudang Anda sendiri.'
      );
    }
  }

  if (shipment.status === 'diterima_bast') {
    return sendError(res, 409, 'ERR_CONFLICT', 'Bukti Serah Terima (BAST) untuk pengiriman ini sudah pernah diterbitkan.');
  }
  if (!['dalam_perjalanan', 'terlambat', 'tiba'].includes(shipment.status)) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Pengiriman ini tidak dapat diterima karena sudah dikarantina atau belum dikirim.');
  }

  const body = req.body || {};
  const receiverName = typeof body.receiver_name === 'string' ? body.receiver_name.trim() : user.name;
  const conditionStatus = typeof body.condition_status === 'string' ? body.condition_status.trim() : '';
  const rawArrivalTemp = body.arrival_temp_c;
  const hasArrivalTemp =
    rawArrivalTemp !== undefined &&
    rawArrivalTemp !== null &&
    rawArrivalTemp !== '' &&
    typeof rawArrivalTemp !== 'boolean';
  const arrivalTemp = hasArrivalTemp ? Number(rawArrivalTemp) : NaN;
  if (hasArrivalTemp && (!Number.isFinite(arrivalTemp) || arrivalTemp < -80 || arrivalTemp > 60)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Nilai suhu kedatangan harus berupa angka valid antara -80.0°C hingga +60.0°C.'
    );
  }
  const boxTempMap = new Map();
  if (body.box_temps !== undefined) {
    if (!Array.isArray(body.box_temps) || body.box_temps.length === 0) {
      return sendError(
        res,
        400,
        'ERR_BAD_REQUEST',
        'Daftar suhu kotak pendingin harus berisi minimal satu entri yang valid.'
      );
    }
    for (const bt of body.box_temps) {
      const bId = Number(bt?.box_id);
      const rawBt = bt?.arrival_temp_c;
      const numBt = Number(rawBt);
      const validBt =
        Number.isInteger(bId) &&
        bId > 0 &&
        !boxTempMap.has(bId) &&
        rawBt !== undefined &&
        rawBt !== null &&
        rawBt !== '' &&
        typeof rawBt !== 'boolean' &&
        Number.isFinite(numBt) &&
        numBt >= -80 &&
        numBt <= 60;
      if (!validBt) {
        return sendError(
          res,
          400,
          'ERR_BAD_REQUEST',
          'Setiap kotak pendingin harus memiliki ID kotak dan nilai suhu kedatangan yang valid (-80°C s.d. +60°C).'
        );
      }
      boxTempMap.set(bId, numBt);
    }
  }
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const storageLocation = typeof body.storage_location === 'string' && body.storage_location.trim()
    ? body.storage_location.trim()
    : 'Lemari Pendingin Utama';

  if (!receiverName || !['baik_lengkap', 'suhu_bermasalah', 'jumlah_kurang'].includes(conditionStatus) || (!Number.isFinite(arrivalTemp) && boxTempMap.size === 0)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Nama penerima, kondisi penerimaan, dan suhu kedatangan yang valid wajib diisi.'
    );
  }

  let bastOutput;
  let createdNotifs = [];
  const updatedAlarms = [];

  db.transaction(() => {
    const boxes = db
      .prepare(`
        SELECT cb.*
        FROM shipment_boxes sb
        JOIN cold_boxes cb ON sb.box_id = cb.id
        WHERE sb.shipment_id = ?
      `)
      .all(shipment.id);

    const validBoxIds = new Set(boxes.map((b) => b.id));
    for (const bId of boxTempMap.keys()) {
      if (!validBoxIds.has(bId)) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Kotak pendingin #${bId} bukan bagian dari pengiriman ini.`);
      }
    }

    const boxTempDetails = boxes.map((box) => {
      const boxTemp = boxTempMap.has(box.id) ? boxTempMap.get(box.id) : arrivalTemp;
      if (!Number.isFinite(boxTemp)) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Suhu kedatangan untuk kotak ${box.box_code} wajib diisi.`);
      }
      const boxOut = boxTemp < box.min_safe_temp_c || boxTemp > box.max_safe_temp_c;
      return { box, boxTemp, boxOut };
    });

    const outOfRangeBoxes = boxTempDetails.filter((d) => d.boxOut);
    const tempOutOfRange = outOfRangeBoxes.length > 0;
    const summaryTemp = Number.isFinite(arrivalTemp)
      ? arrivalTemp
      : (outOfRangeBoxes[0]?.boxTemp ?? boxTempDetails[0]?.boxTemp ?? 4.5);

    if (tempOutOfRange && conditionStatus === 'baik_lengkap') {
      const firstBad = outOfRangeBoxes[0];
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Suhu tiba kotak ${firstBad.box.box_code} (${firstBad.boxTemp}°C) di luar batas aman (${firstBad.box.min_safe_temp_c}°C s.d. ${firstBad.box.max_safe_temp_c}°C). Pilih kondisi 'Suhu Bermasalah' untuk mengkarantina kiriman ini.`
      );
    }

    const receiverSignatureData =
      body.recipient_signature_data ?? body.receiver_signature_data ?? null;
    const courierSignatureData = body.courier_signature_data ?? null;
    const hasSignatureData = receiverSignatureData !== null || courierSignatureData !== null;
    if (
      hasSignatureData &&
      (!isValidSignatureData(receiverSignatureData) || !isValidSignatureData(courierSignatureData))
    ) {
      throw new AppError(
        400,
        'ERR_BAD_REQUEST',
        'Tanda tangan digital petugas penerima dan kurir harus berupa gambar PNG yang valid.'
      );
    }

    const isQuarantined = tempOutOfRange || conditionStatus === 'suhu_bermasalah';
    const bastNumber = generateNextCode('BAST');

    db.prepare(`
      INSERT INTO bast_records (
        bast_number, shipment_id, requisition_id, po_id, region_id, warehouse_id, facility_id,
        received_by_user_id, receiver_name, condition_status, arrival_temp_c, notes,
        receiver_signature_data, courier_signature_data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      bastNumber,
      shipment.id,
      shipment.requisition_id,
      shipment.po_id,
      shipment.region_id,
      shipment.warehouse_id,
      shipment.facility_id,
      user.id,
      receiverName,
      conditionStatus,
      summaryTemp,
      notes || null,
      receiverSignatureData,
      courierSignatureData
    );

    for (const { box, boxTemp, boxOut } of boxTempDetails) {
      const activeBoxItems = db
        .prepare(`
          SELECT bi.*, b.batch_code, v.name AS vaccine_name
          FROM box_items bi
          JOIN batches b ON bi.batch_id = b.id
          JOIN vaccines v ON bi.vaccine_id = v.id
          WHERE bi.box_id = ? AND bi.status = 'di_dalam_kotak'
        `)
        .all(box.id);

      db.prepare(`
        INSERT INTO temperature_logs (
          box_id, shipment_id, temperature_c, min_safe_temp_c, max_safe_temp_c,
          is_breach, breach_type, source, recorded_by, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'penerimaan', ?, ?)
      `).run(
        box.id,
        shipment.id,
        boxTemp,
        box.min_safe_temp_c,
        box.max_safe_temp_c,
        boxOut ? 1 : 0,
        boxTemp > box.max_safe_temp_c
          ? 'terlalu_panas'
          : boxTemp < box.min_safe_temp_c
            ? 'terlalu_dingin'
            : 'normal',
        receiverName,
        notes || 'Pemeriksaan suhu saat serah terima'
      );

      const boxShouldAlarm = boxOut || !tempOutOfRange;
      const boxQuarantined = isQuarantined && boxShouldAlarm;

      if (boxQuarantined) {
        const nextBoxItemStatus = shipment.shipment_type === 'pabrik_ke_gudang' ? 'dikarantina_gudang' : 'terkarantina';
        db.prepare('UPDATE box_items SET status = ?, unpacked_at = CURRENT_TIMESTAMP WHERE box_id = ? AND status = \'di_dalam_kotak\'')
          .run(nextBoxItemStatus, box.id);

        const openAlarms = db
          .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui')")
          .all(box.id);

        if (openAlarms.length > 0) {
          db.prepare(`
            UPDATE temperature_alarms
            SET status = 'dikarantina',
                acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
                acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
                resolution_action = 'Karantina saat penerimaan BAST',
                resolution_notes = ?,
                resolved_by_user_id = ?,
                resolved_at = CURRENT_TIMESTAMP
            WHERE box_id = ? AND status IN ('aktif', 'diketahui')
          `).run(user.id, notes || 'Suhu bermasalah saat serah terima', user.id, box.id);
          for (const oa of openAlarms) {
            const refreshed = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(oa.id);
            if (refreshed) updatedAlarms.push(refreshed);
          }
        } else {
          const snapshot = JSON.stringify(
            activeBoxItems.map((i) => ({
              batch_id: i.batch_id,
              batch_code: i.batch_code,
              vaccine_name: i.vaccine_name,
              quantity_doses: i.quantity_doses
            }))
          );
          const alarmInfo = db.prepare(`
            INSERT INTO temperature_alarms (
              box_id, shipment_id, region_id, warehouse_id, facility_id, manufacturer_id,
              breach_type, trigger_temp_c, extreme_temp_c, threshold_min_c, threshold_max_c,
              contained_vaccines_json, status, resolution_action, resolution_notes, resolved_by_user_id, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dikarantina', 'Karantina saat penerimaan BAST', ?, ?, CURRENT_TIMESTAMP)
          `).run(
            box.id,
            shipment.id,
            shipment.region_id,
            shipment.warehouse_id,
            shipment.facility_id,
            shipment.manufacturer_id,
            boxTemp < box.min_safe_temp_c ? 'terlalu_dingin' : 'terlalu_panas',
            boxTemp,
            boxTemp,
            box.min_safe_temp_c,
            box.max_safe_temp_c,
            snapshot,
            notes || 'Suhu bermasalah saat serah terima',
            user.id
          );
          const inserted = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(alarmInfo.lastInsertRowid);
          if (inserted) updatedAlarms.push(inserted);
        }

        if (shipment.shipment_type === 'pabrik_ke_gudang') {
          db.prepare(`
            UPDATE cold_boxes
            SET custody_type = 'manufacturer',
                region_id = 1,
                warehouse_id = NULL,
                active_shipment_id = NULL,
                current_temp_c = 4.2,
                min_safe_temp_c = 2.0,
                max_safe_temp_c = 8.0,
                health_status = 'normal',
                last_temp_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(box.id);
        } else {
          db.prepare(`
            UPDATE cold_boxes
            SET health_status = 'terkarantina', current_temp_c = ?, last_temp_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(boxTemp, box.id);
        }
      } else {
        db.prepare("UPDATE box_items SET status = 'diterima', unpacked_at = CURRENT_TIMESTAMP WHERE box_id = ? AND status = 'di_dalam_kotak'")
          .run(box.id);

        const openAlarms = db
          .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui')")
          .all(box.id);
        if (openAlarms.length > 0) {
          db.prepare(`
            UPDATE temperature_alarms
            SET status = 'selesai_normal',
                acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
                acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
                resolution_action = 'Diterima aman saat serah terima',
                resolved_by_user_id = ?,
                resolved_at = CURRENT_TIMESTAMP
            WHERE box_id = ? AND status IN ('aktif', 'diketahui')
          `).run(user.id, user.id, box.id);
          for (const oa of openAlarms) {
            const refreshed = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(oa.id);
            if (refreshed) updatedAlarms.push(refreshed);
          }
        }

        if (shipment.shipment_type === 'pabrik_ke_gudang') {
          db.prepare(`
            UPDATE cold_boxes
            SET custody_type = 'manufacturer',
                region_id = 1,
                warehouse_id = NULL,
                active_shipment_id = NULL,
                current_temp_c = 4.2,
                min_safe_temp_c = 2.0,
                max_safe_temp_c = 8.0,
                health_status = 'normal',
                last_temp_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(box.id);
        } else {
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
          `).run(box.id);
        }
      }
    }

    if (shipment.shipment_type === 'pabrik_ke_gudang' && shipment.po_id) {
      for (const { box, boxTemp, boxOut } of boxTempDetails) {
        const boxQuarantined = isQuarantined && (boxOut || !tempOutOfRange);
        const targetBatchStatus = boxQuarantined ? 'terkarantina' : 'tersedia';
        const targetBatchLoc = boxQuarantined ? `Area Karantina — ${storageLocation}` : storageLocation;
        db.prepare(`
          UPDATE batches
          SET status = ?, available_quantity = initial_quantity,
              arrival_temp_c = ?, storage_location = ?
          WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
            AND id IN (SELECT batch_id FROM box_items WHERE box_id = ?)
        `).run(targetBatchStatus, boxTemp, targetBatchLoc, shipment.po_id, box.id);
      }
      const fallbackStatus = isQuarantined ? 'terkarantina' : 'tersedia';
      const fallbackLoc = isQuarantined ? `Area Karantina — ${storageLocation}` : storageLocation;
      db.prepare(`
        UPDATE batches
        SET status = ?, available_quantity = initial_quantity,
            arrival_temp_c = ?, storage_location = ?
        WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
      `).run(fallbackStatus, summaryTemp, fallbackLoc, shipment.po_id);
      db.prepare("UPDATE purchase_orders SET status = 'diterima_gudang', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(shipment.po_id);
    }

    db.prepare(`
      UPDATE shipments
      SET status = ?, arrived_at = COALESCE(arrived_at, CURRENT_TIMESTAMP)
      WHERE id = ?
    `).run(isQuarantined ? 'terkarantina' : 'diterima_bast', shipment.id);

    if (shipment.requisition_id) {
      db.prepare(`
        UPDATE requisitions
        SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(isQuarantined ? 'terkarantina_pengiriman' : 'selesai_bast', shipment.requisition_id);
    }

    const bastRow = db.prepare('SELECT * FROM bast_records WHERE bast_number = ?').get(bastNumber);
    const bast = bastRow
      ? {
          ...bastRow,
          box_temps: boxTempDetails.map((d) => ({
            box_id: d.box.id,
            box_code: d.box.box_code,
            arrival_temp_c: d.boxTemp
          }))
        }
      : null;
    bastOutput = {
      bast,
      quarantined: isQuarantined,
      shipment_id: shipment.id,
      requisition_id: shipment.requisition_id
    };

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    const gudangIds = getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: shipment.warehouse_id });
    const mfgIds = shipment.manufacturer_id
      ? getApprovedUserIdsByFilter({ roles: ['produsen'], manufacturerId: shipment.manufacturer_id })
      : [];

    createdNotifs = createNotificationsForUsers([...dinkesIds, ...gudangIds, ...mfgIds], {
      region_id: shipment.region_id,
      category: isQuarantined ? 'alarm_suhu' : 'pengiriman',
      severity: isQuarantined ? 'bahaya' : 'sukses',
      title: isQuarantined
        ? `Serah Terima Bermasalah (${bastNumber})`
        : `Serah Terima Selesai (${bastNumber})`,
      message: isQuarantined
        ? `${receiverName} melaporkan suhu bermasalah (${summaryTemp}°C) pada kiriman ${shipment.shipment_code}. Isi kotak telah dikarantina.`
        : `${receiverName} menandatangani Bukti Serah Terima ${bastNumber} untuk kiriman ${shipment.shipment_code}.`,
      reference_type: 'shipment',
      reference_id: shipment.id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  for (const al of updatedAlarms) {
    sseHub.broadcastAlarmEvent('alarm_updated', al, { type: al.status, alarm: al });
  }
  sseHub.broadcastOrderUpdate(
    (u) => canAccessShipment(u, shipment),
    { type: 'bast_signed', ...bastOutput }
  );

  return sendSuccess(
    res,
    201,
    bastOutput.quarantined
      ? `Serah terima dicatat dengan status karantina (${bastOutput.bast.bast_number}). Anda dapat segera mengajukan pengiriman pengganti.`
      : `Bukti Serah Terima ${bastOutput.bast.bast_number} berhasil dicatat dan siap dicetak.`,
    bastOutput
  );
}

function updateShipmentRouteSchedule(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengiriman tidak valid.');
  }

  const shipment = db
    .prepare(`
      SELECT s.*, w.name AS warehouse_name, f.name AS facility_name, m.name AS manufacturer_name
      FROM shipments s
      JOIN warehouses w ON s.warehouse_id = w.id
      LEFT JOIN facilities f ON s.facility_id = f.id
      LEFT JOIN manufacturers m ON s.manufacturer_id = m.id
      WHERE s.id = ?
    `)
    .get(id);

  if (!shipment) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data pengiriman tidak ditemukan.');
  }

  if (user.role === 'gudang') {
    if (shipment.shipment_type !== 'gudang_ke_puskesmas' || shipment.warehouse_id !== user.warehouse_id) {
      return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses mengatur jadwal pengiriman wilayah lain.');
    }
  } else if (user.role === 'produsen') {
    if (shipment.shipment_type !== 'pabrik_ke_gudang' || shipment.manufacturer_id !== user.manufacturer_id) {
      return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses mengatur jadwal pengiriman pabrik lain.');
    }
  }

  if (['diterima_bast', 'terkarantina'].includes(shipment.status)) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Jadwal rute pengiriman yang sudah selesai atau dikarantina tidak dapat diubah.');
  }

  const body = req.body || {};
  const courierName = typeof body.courier_name === 'string' && body.courier_name.trim()
    ? body.courier_name.trim()
    : shipment.courier_name;
  const vehiclePlate = typeof body.vehicle_plate === 'string' && body.vehicle_plate.trim()
    ? body.vehicle_plate.trim().toUpperCase()
    : shipment.vehicle_plate;
  const driverPhone = typeof body.driver_phone === 'string' && body.driver_phone.trim()
    ? body.driver_phone.trim()
    : shipment.driver_phone;
  const etaDate = typeof body.eta_date === 'string' && body.eta_date.trim()
    ? body.eta_date.trim()
    : shipment.eta_date;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(etaDate)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal perkiraan tiba harus berformat YYYY-MM-DD.');
  }

  const scheduleMeta = evaluateCoolingHoldSchedule({
    scheduledDepartureAt: body.scheduled_departure_at !== undefined ? body.scheduled_departure_at : shipment.scheduled_departure_at,
    etaDate,
    coolingHoldHours: body.cooling_hold_hours !== undefined ? body.cooling_hold_hours : shipment.cooling_hold_hours,
    enforceHoldLimit: body.enforce_hold_limit !== false
  });

  const routeName = typeof body.route_name === 'string' && body.route_name.trim()
    ? body.route_name.trim()
    : (shipment.route_name || `${shipment.warehouse_name} → ${shipment.facility_name || shipment.warehouse_name}`);

  db.transaction(() => {
    const uniqueFleet = resolveUniqueFleet(db, {
      courierName,
      vehiclePlate,
      driverPhone,
      type: shipment.shipment_type === 'pabrik_ke_gudang' ? 'produsen' : 'gudang',
      warehouseId: shipment.warehouse_id,
      manufacturerId: shipment.manufacturer_id || 1,
      excludeShipmentId: shipment.id
    });

    db.prepare(`
      UPDATE shipments
      SET courier_name = ?,
          vehicle_plate = ?,
          driver_phone = ?,
          eta_date = ?,
          scheduled_departure_at = ?,
          cooling_hold_hours = ?,
          route_name = ?
      WHERE id = ?
    `).run(
      uniqueFleet.courierName,
      uniqueFleet.vehiclePlate,
      uniqueFleet.driverPhone,
      etaDate,
      scheduleMeta.scheduledDepartureAt,
      scheduleMeta.coolingHoldHours,
      routeName,
      shipment.id
    );

    if (Array.isArray(body.route_stops)) {
      saveShipmentRouteStops(db, shipment.id, body.route_stops, {
        facility_id: shipment.facility_id || null,
        warehouse_id: shipment.facility_id ? null : shipment.warehouse_id,
        stop_label: shipment.facility_name || shipment.warehouse_name,
        estimated_arrival_at: etaDate
      });
    }
  })();

  const updatedRow = db
    .prepare(`
      SELECT
        s.*,
        reg.region_name,
        m.name AS manufacturer_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        f.name AS facility_name, f.code AS facility_code, f.address AS facility_address,
        r.order_number,
        po.po_number,
        u.name AS created_by_name
      FROM shipments s
      JOIN regions reg ON s.region_id = reg.id
      LEFT JOIN manufacturers m ON s.manufacturer_id = m.id
      JOIN warehouses w ON s.warehouse_id = w.id
      LEFT JOIN facilities f ON s.facility_id = f.id
      LEFT JOIN requisitions r ON s.requisition_id = r.id
      LEFT JOIN purchase_orders po ON s.po_id = po.id
      JOIN users u ON s.created_by_user_id = u.id
      WHERE s.id = ?
    `)
    .get(shipment.id);

  const [hydrated] = hydrateShipments([updatedRow]);
  sseHub.broadcastOrderUpdate(
    (u) => canAccessShipment(u, shipment),
    { type: 'shipment_route_updated', shipment: hydrated }
  );

  return sendSuccess(res, 200, `Jadwal rute dan armada ${shipment.shipment_code} berhasil diperbarui.`, hydrated);
}

module.exports = {
  getShipments,
  getShipmentById,
  updateShipmentStatus,
  updateShipmentRouteSchedule,
  createBast
};
