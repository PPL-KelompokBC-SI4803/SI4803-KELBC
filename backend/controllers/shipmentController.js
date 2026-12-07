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

function parseLocalDateTime(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (hour > 23 || minute > 59 || second > 59) return null;
  const dt = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day ||
    dt.getHours() !== hour ||
    dt.getMinutes() !== minute
  ) {
    return null;
  }
  return dt;
}

function formatLocalDateTime(dt) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mi = String(dt.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function computeRetentionSummary(travelMinutes, coolingHours) {
  const travel = Number(travelMinutes);
  const cooling = Number(coolingHours);
  if (!Number.isFinite(travel) || travel <= 0 || !Number.isFinite(cooling) || cooling <= 0) {
    return null;
  }
  const coolingCapacityMinutes = Math.round(cooling * 60);
  const marginMinutes = coolingCapacityMinutes - Math.round(travel);
  let status = 'aman';
  if (marginMinutes < 0) {
    status = 'melebihi_batas';
  } else if (marginMinutes <= 120) {
    status = 'waspada';
  }
  return {
    cooling_capacity_minutes: coolingCapacityMinutes,
    travel_duration_minutes: Math.round(travel),
    margin_minutes: marginMinutes,
    status
  };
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
  const getRouteStopsStmt = db.prepare(`
    SELECT rs.*, f.code AS facility_code
    FROM shipment_route_stops rs
    LEFT JOIN facilities f ON rs.facility_id = f.id
    WHERE rs.shipment_id = ?
    ORDER BY rs.stop_order ASC, rs.id ASC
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
    const routeStops = getRouteStopsStmt.all(s.id).map((rs) => ({
      ...rs,
      stop_label: rs.stop_name || rs.stop_label
    }));
    const retentionSummary = computeRetentionSummary(s.travel_duration_minutes, s.cooling_durability_hours);
    let scheduleInfo = {
      coolingHoldHours: Number(s.cooling_hold_hours || s.cooling_durability_hours || 48),
      estimatedTransitHours: 6,
      exceedsHoldLimit: false
    };
    try {
      scheduleInfo = evaluateCoolingHoldSchedule({
        scheduledDepartureAt: s.scheduled_departure_at || s.departure_at || s.dispatched_at,
        etaDate: s.eta_date,
        coolingHoldHours: s.cooling_hold_hours || s.cooling_durability_hours || 48,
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
      boxes,
      bast,
      route_stops: routeStops,
      retention_summary: retentionSummary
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
    sql += " AND s.shipment_type = 'gudang_ke_puskesmas' AND (s.facility_id = ? OR EXISTS (SELECT 1 FROM shipment_route_stops rs WHERE rs.shipment_id = s.id AND rs.facility_id = ?))";
    params.push(user.facility_id, user.facility_id);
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
  if (nextStatus === 'dalam_perjalanan' && shipment.shipment_type === 'gudang_ke_puskesmas') {
    const packedCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM shipment_boxes WHERE shipment_id = ?')
      .get(id).cnt;
    if (packedCount === 0) {
      return sendError(
        res,
        422,
        'ERR_DOMAIN_VALIDATION',
        'Pengiriman belum memiliki kotak vaksin yang dikemas. Petugas gudang harus menyiapkan dan mengemas kotak terlebih dahulu.'
      );
    }
  }

  let createdNotifs = [];
  db.transaction(() => {
    db.prepare(`
      UPDATE shipments
      SET status = ?,
          dispatched_at = CASE WHEN ? = 'dalam_perjalanan' THEN COALESCE(dispatched_at, CURRENT_TIMESTAMP) ELSE dispatched_at END,
          arrived_at = CASE WHEN ? = 'tiba' THEN CURRENT_TIMESTAMP ELSE arrived_at END
      WHERE id = ?
    `).run(nextStatus, nextStatus, nextStatus, id);

    db.prepare(`
      UPDATE shipment_route_stops
      SET status = ?
      WHERE shipment_id = ?
    `).run(nextStatus === 'tiba' ? 'tiba' : 'dalam_perjalanan', id);

    if (nextStatus === 'dalam_perjalanan' && shipment.shipment_type === 'gudang_ke_puskesmas' && shipment.requisition_id) {
      db.prepare("UPDATE requisitions SET status = 'dalam_perjalanan', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('disetujui_dinkes', 'sedang_dikemas')")
        .run(shipment.requisition_id);
    }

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

    db.prepare(`
      UPDATE shipment_route_stops
      SET status = ?
      WHERE shipment_id = ?
    `).run(isQuarantined ? 'terkarantina' : 'selesai', shipment.id);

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
        requisition_id: shipment.requisition_id || null,
        stop_name: shipment.facility_name || shipment.warehouse_name,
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

function parseAndValidateSchedulePayload(body, existingShipment = null) {
  const payload = body && typeof body === 'object' ? body : {};

  let reqRow = null;
  const rawReqId = payload.requisition_id;
  const reqId =
    rawReqId !== undefined && rawReqId !== null && rawReqId !== ''
      ? Number(rawReqId)
      : existingShipment?.requisition_id || null;

  if (rawReqId !== undefined && rawReqId !== null && rawReqId !== '' && (!Number.isInteger(reqId) || reqId <= 0)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'ID pesanan Puskesmas tidak valid.');
  }

  if (reqId && !existingShipment) {
    reqRow = db
      .prepare(`
        SELECT r.*, f.name AS facility_name, f.address AS facility_address, w.name AS warehouse_name
        FROM requisitions r
        JOIN facilities f ON r.facility_id = f.id
        JOIN warehouses w ON r.warehouse_id = w.id
        WHERE r.id = ?
      `)
      .get(reqId);
    if (!reqRow) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Pesanan Puskesmas tidak ditemukan.');
    }
    if (reqRow.status !== 'disetujui_dinkes') {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Pesanan ${reqRow.order_number} harus berstatus Disetujui Dinas sebelum dijadwalkan.`
      );
    }
    const existingActiveForReq = db
      .prepare("SELECT id, shipment_code FROM shipments WHERE requisition_id = ? AND status IN ('siap_kirim', 'dalam_perjalanan', 'tiba')")
      .get(reqId);
    if (existingActiveForReq) {
      throw new AppError(
        409,
        'ERR_CONFLICT',
        `Pesanan ${reqRow.order_number} sudah memiliki jadwal pengiriman aktif (${existingActiveForReq.shipment_code}).`
      );
    }
  }

  const rawWarehouseId = payload.warehouse_id;
  const warehouseId = existingShipment
    ? existingShipment.warehouse_id
    : rawWarehouseId !== undefined && rawWarehouseId !== null && rawWarehouseId !== ''
      ? Number(rawWarehouseId)
      : reqRow
        ? reqRow.warehouse_id
        : NaN;

  if (!Number.isInteger(warehouseId) || warehouseId <= 0) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Gudang asal pengirim wajib dipilih.');
  }
  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ? AND is_active = 1').get(warehouseId);
  if (!warehouse) {
    throw new AppError(404, 'ERR_NOT_FOUND', 'Gudang asal tidak ditemukan.');
  }
  if (reqRow && reqRow.warehouse_id !== warehouse.id) {
    throw new AppError(400, 'ERR_BAD_REQUEST', `Gudang pengirim harus sesuai dengan pesanan ${reqRow.order_number} (${reqRow.warehouse_name}).`);
  }

  let fleet = null;
  if (payload.fleet_vehicle_id !== undefined && payload.fleet_vehicle_id !== null && payload.fleet_vehicle_id !== '') {
    const fleetId = Number(payload.fleet_vehicle_id);
    if (!Number.isInteger(fleetId) || fleetId <= 0) {
      throw new AppError(400, 'ERR_BAD_REQUEST', 'Pilihan armada kendaraan tidak valid.');
    }
    fleet = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND is_active = 1').get(fleetId);
    if (!fleet) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Armada kendaraan pendingin tidak ditemukan.');
    }
  }

  const fleetName =
    (typeof payload.fleet_name === 'string' && payload.fleet_name.trim()) ||
    fleet?.name ||
    existingShipment?.fleet_name ||
    '';
  const courierName =
    (typeof payload.courier_name === 'string' && payload.courier_name.trim()) ||
    fleet?.default_driver_name ||
    existingShipment?.courier_name ||
    '';
  const vehiclePlate =
    (typeof payload.vehicle_plate === 'string' && payload.vehicle_plate.trim().toUpperCase()) ||
    fleet?.vehicle_plate ||
    existingShipment?.vehicle_plate ||
    '';
  const driverPhone =
    (typeof payload.driver_phone === 'string' && payload.driver_phone.trim()) ||
    fleet?.default_driver_phone ||
    existingShipment?.driver_phone ||
    '';

  if (!fleetName) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Nama armada kendaraan pendingin wajib dipilih atau diisi.');
  }
  if (!courierName) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Nama pengemudi armada wajib diisi.');
  }
  if (!vehiclePlate) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Pelat nomor kendaraan armada wajib diisi.');
  }
  const phoneDigits = driverPhone.replace(/\D/g, '');
  if (!driverPhone || !/^[0-9+\-\s]+$/.test(driverPhone) || phoneDigits.length < 8 || phoneDigits.length > 15) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Nomor telepon pengemudi wajib diisi dengan format yang valid (8-15 digit).');
  }

  const departureDt = parseLocalDateTime(String(payload.departure_at || ''));
  if (!departureDt) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Tanggal dan jam keberangkatan wajib diisi dengan format yang valid.');
  }
  const departureAt = formatLocalDateTime(departureDt);

  const coolingType =
    (typeof payload.cooling_type === 'string' && payload.cooling_type.trim()) ||
    fleet?.cooling_type ||
    existingShipment?.cooling_type ||
    'Kotak Gel Pendingin (12 Jam)';

  const rawCoolingHours = payload.cooling_durability_hours ?? fleet?.cooling_durability_hours;
  const coolingHours =
    rawCoolingHours !== undefined && rawCoolingHours !== null && rawCoolingHours !== '' && typeof rawCoolingHours !== 'boolean'
      ? Number(rawCoolingHours)
      : NaN;
  if (!Number.isFinite(coolingHours) || coolingHours <= 0 || coolingHours > 168) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Batas ketahanan pendingin harus berupa angka antara 1 hingga 168 jam.');
  }

  const rawStops = Array.isArray(payload.route_stops) ? payload.route_stops : null;
  const normalizedStops = [];
  if (rawStops && rawStops.length > 0) {
    for (let i = 0; i < rawStops.length; i++) {
      const st = rawStops[i] || {};
      const facId =
        st.facility_id !== undefined && st.facility_id !== null && st.facility_id !== ''
          ? Number(st.facility_id)
          : null;
      let facRow = null;
      if (facId !== null) {
        if (!Number.isInteger(facId) || facId <= 0) {
          throw new AppError(400, 'ERR_BAD_REQUEST', `ID Puskesmas pada titik pemberhentian ke-${i + 1} tidak valid.`);
        }
        facRow = db.prepare('SELECT * FROM facilities WHERE id = ?').get(facId);
        if (!facRow) {
          throw new AppError(404, 'ERR_NOT_FOUND', `Puskesmas #${facId} pada titik pemberhentian ke-${i + 1} tidak ditemukan.`);
        }
      }
      const stopName = (typeof st.stop_name === 'string' && st.stop_name.trim()) || facRow?.name || '';
      if (!stopName) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Nama tujuan pada titik pemberhentian ke-${i + 1} wajib diisi.`);
      }
      const stopAddress = (typeof st.stop_address === 'string' && st.stop_address.trim()) || facRow?.address || '';
      const distKm = st.distance_km !== undefined && st.distance_km !== null && st.distance_km !== '' ? Number(st.distance_km) : 0;
      if (!Number.isFinite(distKm) || distKm < 0) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Jarak rute pada titik ke-${i + 1} tidak valid.`);
      }
      const segMinutes =
        st.segment_minutes !== undefined && st.segment_minutes !== null && st.segment_minutes !== ''
          ? Number(st.segment_minutes)
          : null;
      if (segMinutes !== null && (!Number.isFinite(segMinutes) || segMinutes < 0)) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Estimasi waktu tempuh pada titik ke-${i + 1} tidak valid.`);
      }
      const stopReqId =
        st.requisition_id !== undefined && st.requisition_id !== null && st.requisition_id !== ''
          ? Number(st.requisition_id)
          : i === 0 && reqRow
            ? reqRow.id
            : null;

      normalizedStops.push({
        stop_order: i + 1,
        facility_id: facRow ? facRow.id : null,
        requisition_id: Number.isInteger(stopReqId) && stopReqId > 0 ? stopReqId : null,
        stop_name: stopName,
        stop_address: stopAddress,
        distance_km: Number(distKm.toFixed(1)),
        segment_minutes: segMinutes !== null ? Math.round(segMinutes) : null
      });
    }
  } else if (reqRow) {
    const defaultDist = Number(payload.route_distance_km || 25);
    normalizedStops.push({
      stop_order: 1,
      facility_id: reqRow.facility_id,
      requisition_id: reqRow.id,
      stop_name: reqRow.facility_name,
      stop_address: reqRow.facility_address || '',
      distance_km: Number.isFinite(defaultDist) && defaultDist >= 0 ? Number(defaultDist.toFixed(1)) : 25,
      segment_minutes: null
    });
  } else if (existingShipment && existingShipment.facility_id) {
    const existingFac = db.prepare('SELECT * FROM facilities WHERE id = ?').get(existingShipment.facility_id);
    normalizedStops.push({
      stop_order: 1,
      facility_id: existingShipment.facility_id,
      requisition_id: existingShipment.requisition_id || null,
      stop_name: existingFac?.name || 'Puskesmas Tujuan',
      stop_address: existingFac?.address || '',
      distance_km: Number(payload.route_distance_km || existingShipment.route_distance_km || 25),
      segment_minutes: null
    });
  } else {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Minimal satu titik tujuan rute pengiriman wajib dipilih.');
  }

  const sumStopMinutes = normalizedStops.reduce((acc, s) => acc + (s.segment_minutes || 0), 0);
  const rawTravelMinutes = payload.travel_duration_minutes;
  let travelDurationMinutes =
    rawTravelMinutes !== undefined && rawTravelMinutes !== null && rawTravelMinutes !== '' && typeof rawTravelMinutes !== 'boolean'
      ? Number(rawTravelMinutes)
      : sumStopMinutes > 0
        ? sumStopMinutes
        : NaN;

  if (!Number.isFinite(travelDurationMinutes) || travelDurationMinutes <= 0 || travelDurationMinutes > 10080) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Estimasi waktu tempuh perjalanan wajib lebih dari 0 menit.');
  }
  travelDurationMinutes = Math.round(travelDurationMinutes);

  const retentionSummary = computeRetentionSummary(travelDurationMinutes, coolingHours);
  if (retentionSummary.margin_minutes < 0) {
    throw new AppError(
      422,
      'ERR_COOLING_CAPACITY_EXCEEDED',
      `Estimasi waktu tempuh (${travelDurationMinutes} menit) melebihi batas ketahanan pendingin (${coolingHours} jam / ${retentionSummary.cooling_capacity_minutes} menit). Gunakan armada berkapasitas pendingin lebih lama atau sesuaikan rute.`
    );
  }

  const hasAllStopSegs = normalizedStops.every((s) => s.segment_minutes !== null && s.segment_minutes > 0);
  let cumulativeMinutes = 0;
  for (let i = 0; i < normalizedStops.length; i++) {
    const s = normalizedStops[i];
    if (hasAllStopSegs && sumStopMinutes === travelDurationMinutes) {
      cumulativeMinutes += s.segment_minutes;
    } else if (hasAllStopSegs && sumStopMinutes > 0) {
      cumulativeMinutes =
        i === normalizedStops.length - 1
          ? travelDurationMinutes
          : Math.round(((i === 0 ? s.segment_minutes : normalizedStops.slice(0, i + 1).reduce((a, x) => a + x.segment_minutes, 0)) / sumStopMinutes) * travelDurationMinutes);
    } else {
      cumulativeMinutes =
        i === normalizedStops.length - 1
          ? travelDurationMinutes
          : Math.round(((i + 1) / normalizedStops.length) * travelDurationMinutes);
    }
    s.eta_minutes_from_start = cumulativeMinutes;
    s.estimated_arrival_at = formatLocalDateTime(new Date(departureDt.getTime() + cumulativeMinutes * 60000));
  }

  const rawTotalDist = payload.route_distance_km;
  const stopsDistSum = normalizedStops.reduce((acc, s) => acc + (s.distance_km || 0), 0);
  const routeDistanceKm =
    rawTotalDist !== undefined && rawTotalDist !== null && rawTotalDist !== '' && Number.isFinite(Number(rawTotalDist)) && Number(rawTotalDist) >= 0
      ? Number(Number(rawTotalDist).toFixed(1))
      : Number(stopsDistSum.toFixed(1));

  const targetArrivalAt = formatLocalDateTime(new Date(departureDt.getTime() + travelDurationMinutes * 60000));
  const etaDate = targetArrivalAt.slice(0, 10);
  const primaryFacilityId = normalizedStops[0]?.facility_id || reqRow?.facility_id || existingShipment?.facility_id || null;
  const scheduleNotes = typeof payload.schedule_notes === 'string' ? payload.schedule_notes.trim() : '';

  return {
    reqRow,
    warehouse,
    fleet,
    fleetName,
    courierName,
    vehiclePlate,
    driverPhone,
    departureAt,
    targetArrivalAt,
    etaDate,
    travelDurationMinutes,
    routeDistanceKm,
    coolingType,
    coolingHours,
    primaryFacilityId,
    scheduleNotes,
    normalizedStops
  };
}

function scheduleShipment(req, res) {
  const user = req.user;
  const parsed = parseAndValidateSchedulePayload(req.body);

  let createdShipment;
  let createdNotifs = [];

  db.transaction(() => {
    const shipmentCode = generateNextCode('KRM');
    const deliveryNoteNumber =
      (typeof req.body?.delivery_note_number === 'string' && req.body.delivery_note_number.trim().toUpperCase()) ||
      generateNextCode('SJ');

    const dupSj = db
      .prepare('SELECT id FROM shipments WHERE UPPER(delivery_note_number) = ?')
      .get(deliveryNoteNumber);
    if (dupSj) {
      throw new AppError(409, 'ERR_CONFLICT', `Nomor Surat Jalan '${deliveryNoteNumber}' sudah digunakan.`);
    }

    const info = db
      .prepare(`
        INSERT INTO shipments (
          shipment_code, delivery_note_number, shipment_type,
          po_id, requisition_id, region_id, manufacturer_id, warehouse_id, facility_id,
          fleet_vehicle_id, fleet_name, courier_name, vehicle_plate, driver_phone,
          status, departure_at, eta_date, target_arrival_at,
          travel_duration_minutes, route_distance_km, cooling_type, cooling_durability_hours, schedule_notes,
          created_by_user_id
        ) VALUES (?, ?, 'gudang_ke_puskesmas', NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'siap_kirim', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        shipmentCode,
        deliveryNoteNumber,
        parsed.reqRow ? parsed.reqRow.id : null,
        parsed.warehouse.region_id,
        parsed.warehouse.id,
        parsed.primaryFacilityId,
        parsed.fleet ? parsed.fleet.id : null,
        parsed.fleetName,
        parsed.courierName,
        parsed.vehiclePlate,
        parsed.driverPhone,
        parsed.departureAt,
        parsed.etaDate,
        parsed.targetArrivalAt,
        parsed.travelDurationMinutes,
        parsed.routeDistanceKm,
        parsed.coolingType,
        parsed.coolingHours,
        parsed.scheduleNotes || null,
        user.id
      );

    const shipmentId = info.lastInsertRowid;
    const insertStop = db.prepare(`
      INSERT INTO shipment_route_stops (
        shipment_id, stop_order, facility_id, requisition_id, stop_name, stop_address,
        distance_km, eta_minutes_from_start, estimated_arrival_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'terjadwal')
    `);
    for (const s of parsed.normalizedStops) {
      insertStop.run(
        shipmentId,
        s.stop_order,
        s.facility_id,
        s.requisition_id,
        s.stop_name,
        s.stop_address || null,
        s.distance_km,
        s.eta_minutes_from_start,
        s.estimated_arrival_at
      );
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
      .get(shipmentId);
    [createdShipment] = hydrateShipments([row]);

    const gudangIds = getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: parsed.warehouse.id });
    const stopFacilityIds = [...new Set(parsed.normalizedStops.map((s) => s.facility_id).filter(Boolean))];
    const pkmIds = stopFacilityIds.flatMap((fId) =>
      getApprovedUserIdsByFilter({ roles: ['puskesmas'], facilityId: fId })
    );
    const stopsText = parsed.normalizedStops.map((s) => s.stop_name).join(' -> ');

    createdNotifs = createNotificationsForUsers([...new Set([...gudangIds, ...pkmIds])], {
      region_id: parsed.warehouse.region_id,
      category: 'pengiriman',
      severity: 'info',
      title: `Jadwal Pengiriman & Armada Disusun (${shipmentCode})`,
      message: `${parsed.fleetName} (${parsed.vehiclePlate}) ditugaskan untuk rute ${parsed.warehouse.name} -> ${stopsText}. Berangkat ${parsed.departureAt}.`,
      reference_type: 'shipment',
      reference_id: shipmentId
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => canAccessShipment(u, createdShipment),
    { type: 'shipment_scheduled', shipment: createdShipment }
  );

  return sendSuccess(
    res,
    201,
    `Jadwal pengiriman ${createdShipment.shipment_code} dengan armada ${createdShipment.fleet_name} berhasil disimpan.`,
    createdShipment
  );
}

function updateShipmentSchedule(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengiriman tidak valid.');
  }

  const existing = db.prepare('SELECT * FROM shipments WHERE id = ?').get(id);
  if (!existing) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Data pengiriman tidak ditemukan.');
  }
  if (existing.shipment_type !== 'gudang_ke_puskesmas') {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Penjadwalan armada rute logistik hanya berlaku untuk pengiriman gudang ke Puskesmas.'
    );
  }
  if (['diterima_bast', 'terkarantina'].includes(existing.status)) {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Jadwal pengiriman yang sudah selesai diterima atau dikarantina tidak dapat diubah.'
    );
  }

  const parsed = parseAndValidateSchedulePayload(req.body, existing);
  let updatedShipment;
  let createdNotifs = [];

  db.transaction(() => {
    db.prepare(`
      UPDATE shipments
      SET facility_id = ?,
          fleet_vehicle_id = ?,
          fleet_name = ?,
          courier_name = ?,
          vehicle_plate = ?,
          driver_phone = ?,
          departure_at = ?,
          eta_date = ?,
          target_arrival_at = ?,
          travel_duration_minutes = ?,
          route_distance_km = ?,
          cooling_type = ?,
          cooling_durability_hours = ?,
          schedule_notes = ?
      WHERE id = ?
    `).run(
      parsed.primaryFacilityId,
      parsed.fleet ? parsed.fleet.id : null,
      parsed.fleetName,
      parsed.courierName,
      parsed.vehiclePlate,
      parsed.driverPhone,
      parsed.departureAt,
      parsed.etaDate,
      parsed.targetArrivalAt,
      parsed.travelDurationMinutes,
      parsed.routeDistanceKm,
      parsed.coolingType,
      parsed.coolingHours,
      parsed.scheduleNotes || null,
      id
    );

    db.prepare('DELETE FROM shipment_route_stops WHERE shipment_id = ?').run(id);
    const stopStatus = existing.status === 'tiba' ? 'tiba' : existing.status === 'dalam_perjalanan' ? 'dalam_perjalanan' : 'terjadwal';
    const insertStop = db.prepare(`
      INSERT INTO shipment_route_stops (
        shipment_id, stop_order, facility_id, requisition_id, stop_name, stop_address,
        distance_km, eta_minutes_from_start, estimated_arrival_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of parsed.normalizedStops) {
      insertStop.run(
        id,
        s.stop_order,
        s.facility_id,
        s.requisition_id,
        s.stop_name,
        s.stop_address || null,
        s.distance_km,
        s.eta_minutes_from_start,
        s.estimated_arrival_at,
        stopStatus
      );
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
    [updatedShipment] = hydrateShipments([row]);

    const gudangIds = getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: parsed.warehouse.id });
    const stopFacilityIds = [...new Set(parsed.normalizedStops.map((s) => s.facility_id).filter(Boolean))];
    const pkmIds = stopFacilityIds.flatMap((fId) =>
      getApprovedUserIdsByFilter({ roles: ['puskesmas'], facilityId: fId })
    );
    createdNotifs = createNotificationsForUsers([...new Set([...gudangIds, ...pkmIds])], {
      region_id: parsed.warehouse.region_id,
      category: 'pengiriman',
      severity: 'info',
      title: `Pembaruan Jadwal Armada (${existing.shipment_code})`,
      message: `Jadwal armada ${parsed.fleetName} (${parsed.vehiclePlate}) diperbarui. Perkiraan tiba: ${parsed.targetArrivalAt}.`,
      reference_type: 'shipment',
      reference_id: id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => canAccessShipment(u, updatedShipment),
    { type: 'shipment_schedule_updated', shipment: updatedShipment }
  );

  return sendSuccess(
    res,
    200,
    `Jadwal & penugasan armada untuk ${updatedShipment.shipment_code} berhasil diperbarui.`,
    updatedShipment
  );
}

module.exports = {
  getShipments,
  getShipmentById,
  scheduleShipment,
  updateShipmentSchedule,
  updateShipmentStatus,
  updateShipmentRouteSchedule,
  createBast
};
