const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessPO } = require('../services/scopeService');
const { getWarehouseCapacitySummary } = require('../services/capacityService');
const { generateNextCode } = require('../services/codeGenerator');
const {
  getActiveBoxItems,
  validateVaccinesCompatibility,
  recalculateBoxSafeRange
} = require('../services/boxService');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const { resolveUniqueFleet } = require('../services/fleetService');
const { evaluateCoolingHoldSchedule, saveShipmentRouteStops } = require('../services/routeScheduleService');
const sseHub = require('../services/sseHub');

const PO_BASE_SELECT = `
  SELECT
    po.*,
    m.name AS manufacturer_name, m.code AS manufacturer_code,
    m.contact_email AS manufacturer_email, m.city AS manufacturer_city,
    w.name AS target_warehouse_name, w.code AS target_warehouse_code,
    w.address AS target_warehouse_address,
    reg.region_name AS target_region_name,
    u.name AS created_by_name
  FROM purchase_orders po
  JOIN manufacturers m ON po.manufacturer_id = m.id
  JOIN warehouses w ON po.target_warehouse_id = w.id
  JOIN regions reg ON po.target_region_id = reg.id
  JOIN users u ON po.created_by_user_id = u.id
`;

function isValidCalendarDate(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function parseDemandSummaryJson(rawJson) {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function computeWarehouseDemandSummary({ warehouseId = null, manufacturerId = null } = {}) {
  let sql = `
    SELECT
      r.warehouse_id,
      w.name AS warehouse_name,
      r.order_number,
      r.urgency,
      f.id AS facility_id,
      f.name AS facility_name,
      ri.vaccine_id,
      v.name AS vaccine_name,
      v.sku_code,
      v.manufacturer_id,
      v.min_temp_c,
      v.max_temp_c,
      COALESCE(ri.approved_doses, ri.requested_doses) AS doses
    FROM requisitions r
    JOIN requisition_items ri ON ri.requisition_id = r.id
    JOIN facilities f ON r.facility_id = f.id
    JOIN warehouses w ON r.warehouse_id = w.id
    JOIN vaccines v ON ri.vaccine_id = v.id
    WHERE r.status IN ('menunggu_persetujuan', 'disetujui_dinkes')
  `;
  const params = [];

  if (warehouseId !== null && warehouseId !== undefined) {
    sql += ' AND r.warehouse_id = ?';
    params.push(Number(warehouseId));
  }
  if (manufacturerId !== null && manufacturerId !== undefined) {
    sql += ' AND v.manufacturer_id = ?';
    params.push(Number(manufacturerId));
  }

  sql += ' ORDER BY v.id ASC, r.id ASC';
  const rows = db.prepare(sql).all(...params);

  const stockStmt = db.prepare(`
    SELECT COALESCE(SUM(available_quantity), 0) AS total
    FROM batches
    WHERE warehouse_id = ? AND vaccine_id = ? AND status = 'tersedia' AND available_quantity > 0
  `);
  const inTransitPoStmt = db.prepare(`
    SELECT COALESCE(SUM(poi.requested_doses), 0) AS total
    FROM purchase_orders po
    JOIN purchase_order_items poi ON poi.po_id = po.id
    WHERE po.target_warehouse_id = ?
      AND poi.vaccine_id = ?
      AND po.status IN ('menunggu_konfirmasi', 'diproses_pabrik', 'siap_kirim', 'dalam_perjalanan')
  `);

  const grouped = new Map();
  const uniqueOrders = new Set();

  for (const row of rows) {
    uniqueOrders.add(row.order_number);
    const key = `${row.warehouse_id}:${row.vaccine_id}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        warehouse_id: row.warehouse_id,
        warehouse_name: row.warehouse_name,
        vaccine_id: row.vaccine_id,
        vaccine_name: row.vaccine_name,
        sku_code: row.sku_code,
        manufacturer_id: row.manufacturer_id,
        min_temp_c: row.min_temp_c,
        max_temp_c: row.max_temp_c,
        total_requested_doses: 0,
        order_numbers: new Set(),
        facilities: []
      });
    }
    const entry = grouped.get(key);
    const doses = Number(row.doses || 0);
    entry.total_requested_doses += doses;
    entry.order_numbers.add(row.order_number);
    entry.facilities.push({
      facility_id: row.facility_id,
      facility_name: row.facility_name,
      order_number: row.order_number,
      urgency: row.urgency,
      doses
    });
  }

  const items = Array.from(grouped.values()).map((entry) => {
    const warehouseAvailableDoses = Number(stockStmt.get(entry.warehouse_id, entry.vaccine_id)?.total || 0);
    const inTransitPoDoses = Number(inTransitPoStmt.get(entry.warehouse_id, entry.vaccine_id)?.total || 0);
    const shortfallDoses = Math.max(
      0,
      entry.total_requested_doses - warehouseAvailableDoses - inTransitPoDoses
    );
    return {
      warehouse_id: entry.warehouse_id,
      warehouse_name: entry.warehouse_name,
      vaccine_id: entry.vaccine_id,
      vaccine_name: entry.vaccine_name,
      sku_code: entry.sku_code,
      manufacturer_id: entry.manufacturer_id,
      min_temp_c: entry.min_temp_c,
      max_temp_c: entry.max_temp_c,
      total_requested_doses: entry.total_requested_doses,
      warehouse_available_doses: warehouseAvailableDoses,
      in_transit_po_doses: inTransitPoDoses,
      shortfall_doses: shortfallDoses,
      suggested_order_doses: shortfallDoses,
      order_count: entry.order_numbers.size,
      facilities: entry.facilities
    };
  });

  return {
    items,
    total_requested_doses: items.reduce((s, i) => s + i.total_requested_doses, 0),
    total_shortfall_doses: items.reduce((s, i) => s + i.shortfall_doses, 0),
    order_count: uniqueOrders.size
  };
}

function hydratePOs(rows) {
  if (!rows || rows.length === 0) return [];
  const getItemsStmt = db.prepare(`
    SELECT
      poi.*,
      v.sku_code, v.name AS vaccine_name, v.doses_per_vial, v.min_temp_c, v.max_temp_c
    FROM purchase_order_items poi
    JOIN vaccines v ON poi.vaccine_id = v.id
    WHERE poi.po_id = ?
    ORDER BY poi.id ASC
  `);
  const getShipmentStmt = db.prepare(`
    SELECT s.*, b.bast_number, b.signed_at AS bast_signed_at, b.condition_status AS bast_condition
    FROM shipments s
    LEFT JOIN bast_records b ON b.shipment_id = s.id
    WHERE s.po_id = ?
    ORDER BY s.id DESC
    LIMIT 1
  `);
  const getShipmentBoxesStmt = db.prepare(`
    SELECT cb.id, cb.box_code, cb.label, cb.current_temp_c, cb.min_safe_temp_c, cb.max_safe_temp_c, cb.health_status
    FROM shipment_boxes sb
    JOIN cold_boxes cb ON sb.box_id = cb.id
    WHERE sb.shipment_id = ?
  `);
  const getShipmentBoxItemsStmt = db.prepare(`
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

  const capacityCache = new Map();
  return rows.map((row) => {
    const items = getItemsStmt.all(row.id);
    const shipment = getShipmentStmt.get(row.id) || null;
    const boxes = shipment
      ? getShipmentBoxesStmt.all(shipment.id).map((b) => ({
          ...b,
          items: getShipmentBoxItemsStmt.all(b.id, row.id)
        }))
      : [];
    const totalRequestedDoses = items.reduce((s, i) => s + i.requested_doses, 0);
    if (!capacityCache.has(row.target_warehouse_id)) {
      capacityCache.set(row.target_warehouse_id, getWarehouseCapacitySummary(row.target_warehouse_id));
    }
    const targetWarehouseCapacity = capacityCache.get(row.target_warehouse_id) || null;
    const demandSummary = parseDemandSummaryJson(row.demand_summary_json);
    const itemSummaryText = items
      .map((i) => `${i.vaccine_name} (${Number(i.requested_doses || 0).toLocaleString('id-ID')} dosis)`)
      .join(', ');
    const targetDateNote = row.target_fulfillment_date
      ? ` Target pemenuhan tiba di gudang: ${row.target_fulfillment_date}.`
      : '';
    const officialNotice = {
      recipient_email: row.manufacturer_email || null,
      subject: `Surat Pesanan Resmi ${row.po_number} - Dinas Kesehatan Provinsi Jawa Timur`,
      target_fulfillment_date: row.target_fulfillment_date || null,
      summary_text: `Mohon konfirmasi kesiapan dan pengiriman ${row.po_number} ke ${row.target_warehouse_name} (${totalRequestedDoses.toLocaleString('id-ID')} dosis: ${itemSummaryText}).${targetDateNote}`
    };
    return {
      ...row,
      items,
      total_requested_doses: totalRequestedDoses,
      target_warehouse_capacity: targetWarehouseCapacity,
      demand_summary: demandSummary,
      official_notice: officialNotice,
      shipment: shipment ? { ...shipment, boxes } : null
    };
  });
}

function getDemandSummary(req, res) {
  const { warehouse_id: rawWarehouseId, manufacturer_id: rawManufacturerId } = req.query || {};
  let warehouseId = null;
  let manufacturerId = null;

  if (rawWarehouseId !== undefined && rawWarehouseId !== '' && String(rawWarehouseId) !== 'all') {
    const trimmedWh = String(rawWarehouseId).trim();
    if (!/^\d+$/.test(trimmedWh) || Number(trimmedWh) <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID gudang tidak valid.');
    }
    warehouseId = Number(trimmedWh);
  }

  if (rawManufacturerId !== undefined && rawManufacturerId !== '' && String(rawManufacturerId) !== 'all') {
    const trimmedMfg = String(rawManufacturerId).trim();
    if (!/^\d+$/.test(trimmedMfg) || Number(trimmedMfg) <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID produsen tidak valid.');
    }
    manufacturerId = Number(trimmedMfg);
  }

  const summary = computeWarehouseDemandSummary({ warehouseId, manufacturerId });
  return sendSuccess(
    res,
    200,
    'Rekap kebutuhan vaksin Puskesmas berhasil dimuat.',
    {
      warehouse_id: warehouseId,
      manufacturer_id: manufacturerId,
      ...summary
    },
    { total: summary.items.length }
  );
}

function getPurchaseOrders(req, res) {
  const user = req.user;
  const { status } = req.query || {};

  let sql = `${PO_BASE_SELECT} WHERE 1 = 1`;
  const params = [];

  if (user.role === 'produsen') {
    sql += ' AND po.manufacturer_id = ?';
    params.push(user.manufacturer_id);
  } else if (user.role === 'gudang') {
    sql += ' AND po.target_warehouse_id = ?';
    params.push(user.warehouse_id);
  }

  if (status) {
    sql += ' AND po.status = ?';
    params.push(String(status).trim());
  }

  sql += ' ORDER BY po.id DESC';
  const rows = db.prepare(sql).all(...params);
  const hydrated = hydratePOs(rows);

  return sendSuccess(res, 200, 'Daftar pesanan ke pabrik berhasil dimuat.', hydrated, {
    total: hydrated.length
  });
}

function getPurchaseOrderById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pesanan pabrik tidak valid.');
  }

  const row = db
    .prepare(`${PO_BASE_SELECT} WHERE po.id = ?`)
    .get(id);

  if (!row) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan ke pabrik tidak ditemukan.');
  }

  if (!canAccessPO(req.user, row)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk melihat pesanan milik produsen atau gudang lain.'
    );
  }

  const [hydrated] = hydratePOs([row]);
  return sendSuccess(res, 200, 'Rincian pesanan pabrik berhasil dimuat.', hydrated);
}

function createPurchaseOrder(req, res) {
  const body = req.body || {};
  const manufacturerId = Number(body.manufacturer_id);
  const targetWarehouseId = Number(body.target_warehouse_id);
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

  let targetFulfillmentDate = null;
  if (
    body.target_fulfillment_date !== undefined &&
    body.target_fulfillment_date !== null &&
    String(body.target_fulfillment_date).trim() !== ''
  ) {
    const rawTargetDate = String(body.target_fulfillment_date).trim();
    if (!isValidCalendarDate(rawTargetDate)) {
      return sendError(
        res,
        400,
        'ERR_BAD_REQUEST',
        'Target tanggal pemenuhan tidak valid (gunakan format YYYY-MM-DD).'
      );
    }
    targetFulfillmentDate = rawTargetDate;
  }

  if (!Number.isInteger(manufacturerId) || !Number.isInteger(targetWarehouseId)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Produsen vaksin dan gudang tujuan wajib dipilih.');
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Minimal satu jenis vaksin wajib ditambahkan ke pesanan pabrik.');
  }

  const mfg = db.prepare('SELECT * FROM manufacturers WHERE id = ?').get(manufacturerId);
  if (!mfg) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Produsen vaksin tidak ditemukan.');
  }
  const wh = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(targetWarehouseId);
  if (!wh) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Gudang tujuan tidak ditemukan.');
  }

  const mergedItems = new Map();
  for (const item of body.items) {
    const vaccineId = Number(item.vaccine_id);
    const requestedDoses = Number(item.requested_doses);
    if (!Number.isInteger(vaccineId) || !Number.isInteger(requestedDoses) || requestedDoses <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'Setiap jenis vaksin harus memiliki jumlah dosis bulat lebih dari 0.');
    }
    const vax = db.prepare('SELECT id, name, manufacturer_id FROM vaccines WHERE id = ?').get(vaccineId);
    if (!vax) {
      return sendError(res, 404, 'ERR_NOT_FOUND', `Jenis vaksin #${vaccineId} tidak ditemukan.`);
    }
    if (vax.manufacturer_id !== manufacturerId) {
      return sendError(
        res,
        422,
        'ERR_DOMAIN_VALIDATION',
        `${vax.name} tidak diproduksi oleh ${mfg.name}. Pilih produsen yang sesuai.`
      );
    }
    mergedItems.set(vaccineId, (mergedItems.get(vaccineId) || 0) + requestedDoses);
  }

  const demandResult = computeWarehouseDemandSummary({
    warehouseId: wh.id,
    manufacturerId: mfg.id
  });
  const demandSnapshot = demandResult.items.filter((item) => mergedItems.has(item.vaccine_id));
  const demandSummaryJson = demandSnapshot.length > 0 ? JSON.stringify(demandSnapshot) : null;

  let createdPO;
  let createdNotifs = [];

  db.transaction(() => {
    const poNumber = generateNextCode('PO');
    const info = db
      .prepare(`
        INSERT INTO purchase_orders (
          po_number, manufacturer_id, target_warehouse_id, target_region_id,
          created_by_user_id, status, target_fulfillment_date, demand_summary_json, notes
        ) VALUES (?, ?, ?, ?, ?, 'menunggu_konfirmasi', ?, ?, ?)
      `)
      .run(
        poNumber,
        mfg.id,
        wh.id,
        wh.region_id,
        req.user.id,
        targetFulfillmentDate,
        demandSummaryJson,
        notes || null
      );

    const poId = info.lastInsertRowid;
    const insertItem = db.prepare(`
      INSERT INTO purchase_order_items (po_id, vaccine_id, requested_doses, packed_doses)
      VALUES (?, ?, ?, 0)
    `);
    for (const [vaccineId, doses] of mergedItems.entries()) {
      insertItem.run(poId, vaccineId, doses);
    }

    const row = db
      .prepare(`${PO_BASE_SELECT} WHERE po.id = ?`)
      .get(poId);
    [createdPO] = hydratePOs([row]);

    const produsenIds = getApprovedUserIdsByFilter({
      roles: ['produsen'],
      manufacturerId: mfg.id
    });
    const targetDateSuffix = targetFulfillmentDate ? ` dengan target tiba ${targetFulfillmentDate}` : '';
    createdNotifs = createNotificationsForUsers(produsenIds, {
      region_id: wh.region_id,
      category: 'pesanan_baru',
      severity: 'info',
      title: `Pesanan Baru dari Dinas Kesehatan (${poNumber})`,
      message: `Admin Dinas Kesehatan mengajukan pesanan pengadaan untuk dikirim ke ${wh.name} (${createdPO.total_requested_doses} dosis)${targetDateSuffix}.`,
      reference_type: 'purchase_order',
      reference_id: poId
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'produsen' && u.manufacturer_id === manufacturerId),
    { type: 'po_created', purchase_order: createdPO }
  );

  return sendSuccess(
    res,
    201,
    `Pesanan pabrik ${createdPO.po_number} berhasil dikirim ke ${mfg.name}.`,
    createdPO
  );
}

function validatePurchaseOrder(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  const po = db
    .prepare(`
      SELECT po.*, m.name AS manufacturer_name, w.name AS target_warehouse_name
      FROM purchase_orders po
      JOIN manufacturers m ON po.manufacturer_id = m.id
      JOIN warehouses w ON po.target_warehouse_id = w.id
      WHERE po.id = ?
    `)
    .get(id);

  if (!po) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan pabrik tidak ditemukan.');
  }
  if (po.manufacturer_id !== user.manufacturer_id) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses untuk memvalidasi pesanan pabrik lain.');
  }
  if (po.status !== 'menunggu_konfirmasi') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Pesanan ini sudah dikonfirmasi sebelumnya.');
  }

  const body = req.body || {};
  const decision = typeof body.decision === 'string' ? body.decision.trim().toLowerCase() : '';
  if (!['accept', 'reject'].includes(decision)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Pilihan validasi tidak valid.');
  }

  let updatedPO;
  let createdNotifs = [];

  if (decision === 'reject') {
    const reason = typeof body.rejection_reason === 'string' ? body.rejection_reason.trim() : '';
    if (!reason) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'Alasan penolakan wajib diisi.');
    }

    db.transaction(() => {
      db.prepare(`
        UPDATE purchase_orders
        SET status = 'ditolak', rejection_reason = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(reason, id);

      const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
      createdNotifs = createNotificationsForUsers(dinkesIds, {
        region_id: po.target_region_id,
        category: 'persetujuan_pesanan',
        severity: 'peringatan',
        title: `Pesanan Pabrik ${po.po_number} Ditolak`,
        message: `${po.manufacturer_name} menolak pesanan ${po.po_number}. Alasan: ${reason}`,
        reference_type: 'purchase_order',
        reference_id: id
      });
    })();
  } else {
    const readyDate = typeof body.estimated_ready_date === 'string' ? body.estimated_ready_date.trim() : '';
    if (!readyDate || !/^\d{4}-\d{2}-\d{2}$/.test(readyDate)) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal perkiraan siap kirim wajib diisi (YYYY-MM-DD).');
    }

    db.transaction(() => {
      db.prepare(`
        UPDATE purchase_orders
        SET status = 'diproses_pabrik', estimated_ready_date = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(readyDate, id);

      const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
      createdNotifs = createNotificationsForUsers(dinkesIds, {
        region_id: po.target_region_id,
        category: 'persetujuan_pesanan',
        severity: 'sukses',
        title: `Pesanan Pabrik ${po.po_number} Diterima`,
        message: `${po.manufacturer_name} menerima pesanan dan menjadwalkan siap kirim pada ${readyDate}.`,
        reference_type: 'purchase_order',
        reference_id: id
      });
    })();
  }

  const row = db
    .prepare(`${PO_BASE_SELECT} WHERE po.id = ?`)
    .get(id);
  [updatedPO] = hydratePOs([row]);

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'produsen' && u.manufacturer_id === po.manufacturer_id) ||
      (u.role === 'gudang' && u.warehouse_id === po.target_warehouse_id),
    { type: 'po_updated', purchase_order: updatedPO }
  );

  return sendSuccess(
    res,
    200,
    decision === 'accept'
      ? `Pesanan ${po.po_number} diterima dan masuk tahap persiapan pengiriman.`
      : `Pesanan ${po.po_number} ditolak.`,
    updatedPO
  );
}

function dispatchPurchaseOrder(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  const po = db
    .prepare(`
      SELECT po.*, m.name AS manufacturer_name, w.name AS target_warehouse_name
      FROM purchase_orders po
      JOIN manufacturers m ON po.manufacturer_id = m.id
      JOIN warehouses w ON po.target_warehouse_id = w.id
      WHERE po.id = ?
    `)
    .get(id);

  if (!po) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan pabrik tidak ditemukan.');
  }
  if (po.manufacturer_id !== user.manufacturer_id) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses untuk mengirim pesanan pabrik lain.');
  }
  if (!['diproses_pabrik', 'siap_kirim'].includes(po.status)) {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Pesanan harus berstatus Diproses Pabrik (terima pesanan terlebih dahulu) sebelum dikirim.'
    );
  }

  const body = req.body || {};
  const defaultBoxId = body.box_id ? Number(body.box_id) : null;
  const defaultBoxCode = typeof body.box_code === 'string' ? body.box_code.trim().toUpperCase() : '';
  const defaultBoxLabel = typeof body.box_label === 'string' ? body.box_label.trim() : '';
  const rawDeliveryNote = typeof body.delivery_note_number === 'string' ? body.delivery_note_number.trim().toUpperCase() : '';
  const courierName = typeof body.courier_name === 'string' ? body.courier_name.trim() : '';
  const vehiclePlate = typeof body.vehicle_plate === 'string' ? body.vehicle_plate.trim().toUpperCase() : '';
  const driverPhone = typeof body.driver_phone === 'string' ? body.driver_phone.trim() : '';
  const etaDate = typeof body.eta_date === 'string' ? body.eta_date.trim() : '';
  const rawEtaTime = body.eta_time === undefined || body.eta_time === null ? '' : String(body.eta_time).trim();
  let etaTime = null;
  if (rawEtaTime !== '') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rawEtaTime)) {
      return sendError(
        res,
        400,
        'ERR_BAD_REQUEST',
        'Format perkiraan jam tiba tidak valid (gunakan format HH:MM, contoh 14:30).'
      );
    }
    etaTime = rawEtaTime;
  }
  const routeName = typeof body.route_name === 'string' ? body.route_name.trim() : '';

  if (!courierName || !vehiclePlate || !driverPhone || !etaDate || !/^\d{4}-\d{2}-\d{2}$/.test(etaDate)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Mohon lengkapi nama pengantar, pelat kendaraan, nomor telepon, dan tanggal perkiraan tiba (YYYY-MM-DD).'
    );
  }

  const scheduleMeta = evaluateCoolingHoldSchedule({
    scheduledDepartureAt: body.scheduled_departure_at,
    etaDate,
    coolingHoldHours: body.cooling_hold_hours,
    enforceHoldLimit: Boolean(body.enforce_hold_limit)
  });

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Daftar batch vaksin yang dikirim wajib diisi.');
  }

  let result;
  let createdNotifs = [];

  db.transaction(() => {
    const deliveryNoteNumber = rawDeliveryNote || generateNextCode('SJ');
    if (db.prepare('SELECT id FROM shipments WHERE UPPER(delivery_note_number) = ?').get(deliveryNoteNumber)) {
      throw new AppError(409, 'ERR_CONFLICT', `Nomor Surat Jalan '${deliveryNoteNumber}' sudah digunakan.`);
    }

    function resolveOrCreateManufacturerBox(targetBoxId, targetBoxCode, targetBoxLabel) {
      if (targetBoxId) {
        const b = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(targetBoxId);
        if (!b) {
          throw new AppError(404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
        }
        if (b.manufacturer_id !== user.manufacturer_id) {
          throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', 'Kotak pendingin ini bukan milik pabrik Anda.');
        }
        if (b.custody_type === 'in_transit' || b.active_shipment_id) {
          throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Kotak ${b.box_code} sedang digunakan pada pengiriman lain.`);
        }
        if (b.health_status === 'terkarantina') {
          throw new AppError(422, 'ERR_QUARANTINED_BATCH_BLOCKED', `Kotak ${b.box_code} berstatus terkarantina.`);
        }
        if (b.health_status === 'bahaya') {
          throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Kotak ${b.box_code} sedang berstatus bahaya suhu dan tidak dapat digunakan untuk pengiriman.`);
        }
        return { box: b, isNew: false };
      }
      if (targetBoxCode) {
        const existingByCode = db.prepare('SELECT * FROM cold_boxes WHERE UPPER(box_code) = ?').get(targetBoxCode);
        if (existingByCode) {
          throw new AppError(409, 'ERR_CONFLICT', `Kode kotak '${targetBoxCode}' sudah terdaftar.`);
        }
        const boxInfo = db
          .prepare(`
            INSERT INTO cold_boxes (
              box_code, label, box_category, custody_type, region_id,
              warehouse_id, facility_id, manufacturer_id, active_shipment_id,
              current_temp_c, min_safe_temp_c, max_safe_temp_c, health_status
            ) VALUES (?, ?, 'transit_pabrik', 'manufacturer', ?, NULL, NULL, ?, NULL, 4.2, 2.0, 8.0, 'normal')
          `)
          .run(targetBoxCode, targetBoxLabel || `Kotak Transit ${targetBoxCode}`, po.target_region_id, user.manufacturer_id);
        return {
          box: db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(boxInfo.lastInsertRowid),
          isNew: true
        };
      }
      throw new AppError(400, 'ERR_BAD_REQUEST', 'Pilih kotak pendingin transit pabrik atau masukkan kode kotak baru.');
    }

    const poItems = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(po.id);
    const poItemByVaccine = new Map(poItems.map((pi) => [pi.vaccine_id, pi]));

    const boxGroups = new Map(); // box.id -> { box, vaccines: [], entries: [] }
    const createdBoxesByCode = new Map();
    const seenPayloadBatchCodes = new Set();
    const packedPerVaccine = new Map();

    for (const line of body.items) {
      const vaccineId = Number(line.vaccine_id);
      const batchCode = typeof line.batch_code === 'string' ? line.batch_code.trim().toUpperCase() : '';
      const expiryDate = typeof line.expiry_date === 'string' ? line.expiry_date.trim() : '';
      const qty = Number(line.quantity_doses);

      if (!Number.isInteger(vaccineId) || !batchCode || !expiryDate || !Number.isInteger(qty) || qty <= 0) {
        throw new AppError(400, 'ERR_BAD_REQUEST', 'Setiap item pengiriman harus menyertakan jenis vaksin, nomor batch, tanggal kedaluwarsa, dan jumlah dosis (> 0).');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || isNaN(Date.parse(expiryDate))) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Format tanggal kedaluwarsa tidak valid pada batch ${batchCode}.`);
      }
      if (seenPayloadBatchCodes.has(batchCode)) {
        throw new AppError(409, 'ERR_CONFLICT', `Nomor batch '${batchCode}' tercantum lebih dari sekali dalam pengiriman ini.`);
      }
      seenPayloadBatchCodes.add(batchCode);

      const poItem = poItemByVaccine.get(vaccineId);
      if (!poItem) {
        throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Vaksin #${vaccineId} tidak tercantum dalam pesanan ${po.po_number}.`);
      }

      const vax = db.prepare('SELECT * FROM vaccines WHERE id = ?').get(vaccineId);
      if (!vax) {
        throw new AppError(404, 'ERR_NOT_FOUND', `Vaksin #${vaccineId} tidak ditemukan.`);
      }

      const dupBatch = db
        .prepare('SELECT id FROM batches WHERE UPPER(batch_code) = ? AND warehouse_id = ?')
        .get(batchCode, po.target_warehouse_id);
      if (dupBatch) {
        throw new AppError(409, 'ERR_CONFLICT', `Nomor batch '${batchCode}' sudah terdaftar di ${po.target_warehouse_name}.`);
      }

      const hasLineBoxId = Boolean(line.box_id);
      const hasLineBoxCode = typeof line.box_code === 'string' && line.box_code.trim().length > 0;
      const lineBoxId = hasLineBoxId ? Number(line.box_id) : (hasLineBoxCode ? null : defaultBoxId);
      const lineBoxCode = hasLineBoxCode
        ? line.box_code.trim().toUpperCase()
        : (!lineBoxId ? defaultBoxCode : '');
      const lineBoxLabel = typeof line.box_label === 'string' && line.box_label.trim()
        ? line.box_label.trim()
        : defaultBoxLabel;

      let targetBox;
      let isNewBox = false;
      if (!lineBoxId && lineBoxCode && createdBoxesByCode.has(lineBoxCode)) {
        const cached = createdBoxesByCode.get(lineBoxCode);
        targetBox = cached.box;
        isNewBox = cached.isNew;
      } else {
        const resolved = resolveOrCreateManufacturerBox(lineBoxId, lineBoxCode, lineBoxLabel);
        targetBox = resolved.box;
        isNewBox = resolved.isNew;
        createdBoxesByCode.set(targetBox.box_code, resolved);
      }

      if (!boxGroups.has(targetBox.id)) {
        boxGroups.set(targetBox.id, { box: targetBox, isNew: isNewBox, vaccines: [], entries: [] });
      }
      const grp = boxGroups.get(targetBox.id);
      grp.vaccines.push(vax);
      grp.entries.push({ vax, poItem, batchCode, expiryDate, qty });

      packedPerVaccine.set(vaccineId, (packedPerVaccine.get(vaccineId) || 0) + qty);
    }

    // Validate multi-vaccine safe temperature compatibility for every target box
    for (const grp of boxGroups.values()) {
      const existingItems = getActiveBoxItems(grp.box.id);
      const { min_safe_temp_c, max_safe_temp_c } = validateVaccinesCompatibility(existingItems, grp.vaccines);
      grp.min_safe_temp_c = min_safe_temp_c;
      grp.max_safe_temp_c = max_safe_temp_c;
      grp.existingItemsCount = existingItems.length;
    }

    // Enforce target warehouse cold-room capacity reservation
    const totalDispatchDoses = Array.from(packedPerVaccine.values()).reduce((sum, val) => sum + val, 0);
    const warehouseCapacity = getWarehouseCapacitySummary(po.target_warehouse_id);
    if (warehouseCapacity && totalDispatchDoses > warehouseCapacity.remaining_capacity_doses) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Kapasitas ruang pendingin ${po.target_warehouse_name} tidak mencukupi: sisa kapasitas tersedia ${warehouseCapacity.remaining_capacity_doses.toLocaleString('id-ID')} dosis, sedangkan jumlah dikirim ${totalDispatchDoses.toLocaleString('id-ID')} dosis.`
      );
    }

    // Create shipment with guaranteed unique courier & plate
    const uniqueFleet = resolveUniqueFleet(db, {
      courierName,
      vehiclePlate,
      driverPhone,
      type: 'produsen',
      warehouseId: po.target_warehouse_id,
      manufacturerId: po.manufacturer_id
    });

    const shipmentCode = generateNextCode('KRM');
    const defaultRouteName = routeName || `${po.manufacturer_name} → ${po.target_warehouse_name}`;
    const shipInfo = db
      .prepare(`
        INSERT INTO shipments (
          shipment_code, delivery_note_number, shipment_type,
          po_id, requisition_id, region_id, manufacturer_id, warehouse_id, facility_id,
          courier_name, vehicle_plate, driver_phone, status, dispatched_at, eta_date, eta_time,
          scheduled_departure_at, cooling_hold_hours, route_name, created_by_user_id
        ) VALUES (?, ?, 'pabrik_ke_gudang', ?, NULL, ?, ?, ?, NULL, ?, ?, ?, 'dalam_perjalanan', CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        shipmentCode,
        deliveryNoteNumber,
        po.id,
        po.target_region_id,
        po.manufacturer_id,
        po.target_warehouse_id,
        uniqueFleet.courierName,
        uniqueFleet.vehiclePlate,
        uniqueFleet.driverPhone,
        etaDate,
        etaTime,
        scheduleMeta.scheduledDepartureAt,
        scheduleMeta.coolingHoldHours,
        defaultRouteName,
        user.id
      );
    const shipmentId = shipInfo.lastInsertRowid;

    saveShipmentRouteStops(db, shipmentId, body.route_stops, {
      warehouse_id: po.target_warehouse_id,
      stop_label: po.target_warehouse_name,
      estimated_arrival_at: etaDate
    });

    const insertTransitBatch = db.prepare(`
      INSERT INTO batches (
        batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        source_po_id, initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'Dalam Pengiriman Pabrik', 'dalam_pengiriman_pabrik')
    `);
    const insertBoxItem = db.prepare(`
      INSERT INTO box_items (box_id, batch_id, vaccine_id, quantity_doses, status, packed_by_user_id)
      VALUES (?, ?, ?, ?, 'di_dalam_kotak', ?)
    `);

    const boxCodesList = [];
    for (const grp of boxGroups.values()) {
      const needsRangeInit =
        grp.isNew ||
        (grp.existingItemsCount === 0 &&
          grp.box.health_status === 'normal' &&
          (grp.box.current_temp_c < grp.min_safe_temp_c || grp.box.current_temp_c > grp.max_safe_temp_c));
      const initialBoxTemp = needsRangeInit
        ? Number(((grp.min_safe_temp_c + grp.max_safe_temp_c) / 2).toFixed(1))
        : grp.box.current_temp_c;
      for (const entry of grp.entries) {
        const bInfo = insertTransitBatch.run(
          entry.batchCode,
          entry.vax.id,
          po.manufacturer_id,
          po.target_warehouse_id,
          po.target_region_id,
          po.id,
          entry.qty,
          entry.expiryDate,
          initialBoxTemp
        );
        insertBoxItem.run(grp.box.id, bInfo.lastInsertRowid, entry.vax.id, entry.qty, user.id);
      }

      db.prepare('INSERT INTO shipment_boxes (shipment_id, box_id) VALUES (?, ?)').run(shipmentId, grp.box.id);
      db.prepare(`
        UPDATE cold_boxes
        SET custody_type = 'in_transit',
            region_id = ?,
            warehouse_id = ?,
            active_shipment_id = ?,
            current_temp_c = ?,
            min_safe_temp_c = ?,
            max_safe_temp_c = ?
        WHERE id = ?
      `).run(po.target_region_id, po.target_warehouse_id, shipmentId, initialBoxTemp, grp.min_safe_temp_c, grp.max_safe_temp_c, grp.box.id);
      recalculateBoxSafeRange(grp.box.id);
      boxCodesList.push(grp.box.box_code);
    }

    for (const [vaccineId, packedQty] of packedPerVaccine.entries()) {
      db.prepare('UPDATE purchase_order_items SET packed_doses = ? WHERE po_id = ? AND vaccine_id = ?').run(
        packedQty,
        po.id,
        vaccineId
      );
    }

    db.prepare(`
      UPDATE purchase_orders
      SET status = 'dalam_perjalanan', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(po.id);

    const shipment = db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipmentId);
    result = { shipment, box_code: boxCodesList.join(', '), box_codes: boxCodesList, po_id: po.id };

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    const gudangIds = getApprovedUserIdsByFilter({
      roles: ['gudang'],
      warehouseId: po.target_warehouse_id
    });
    const etaNotice = etaTime ? `${etaDate} pukul ${etaTime} WIB` : etaDate;
    createdNotifs = createNotificationsForUsers([...dinkesIds, ...gudangIds], {
      region_id: po.target_region_id,
      category: 'pengiriman',
      severity: 'info',
      title: `Pengiriman Pabrik Dikirim: ${shipmentCode} (${po.po_number})`,
      message: `${po.manufacturer_name} mengirim kotak ${result.box_code} dengan Surat Jalan ${deliveryNoteNumber} menuju ${po.target_warehouse_name} (perkiraan tiba ${etaNotice}; ${totalDispatchDoses.toLocaleString('id-ID')} dosis telah dipesan pada ruang pendingin gudang).`,
      reference_type: 'shipment',
      reference_id: shipmentId
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'produsen' && u.manufacturer_id === po.manufacturer_id) ||
      (u.role === 'gudang' && u.warehouse_id === po.target_warehouse_id),
    { type: 'po_dispatched', po_id: po.id, ...result }
  );

  return sendSuccess(
    res,
    201,
    `Barang untuk pesanan ${po.po_number} berhasil dikirim dengan Surat Jalan ${result.shipment.delivery_note_number}.`,
    result
  );
}

function receivePurchaseOrder(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pesanan pabrik tidak valid.');
  }

  const po = db
    .prepare(`
      SELECT po.*, m.name AS manufacturer_name, w.name AS target_warehouse_name
      FROM purchase_orders po
      JOIN manufacturers m ON po.manufacturer_id = m.id
      JOIN warehouses w ON po.target_warehouse_id = w.id
      WHERE po.id = ?
    `)
    .get(id);

  if (!po) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan pabrik tidak ditemukan.');
  }
  if (user.role === 'gudang' && po.target_warehouse_id !== user.warehouse_id) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda hanya dapat menerima kiriman yang ditujukan ke gudang Anda.');
  }
  if (po.status !== 'dalam_perjalanan') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Kiriman pesanan pabrik ini belum dikirim atau sudah diterima sebelumnya.');
  }

  const body = req.body || {};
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
  const storageLocation = typeof body.storage_location === 'string' ? body.storage_location.trim() : '';
  const hasCond = body.condition_status !== undefined && body.condition_status !== null && body.condition_status !== '';
  const conditionStatus = hasCond ? String(body.condition_status).trim() : 'baik_lengkap';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

  if (!['baik_lengkap', 'suhu_bermasalah', 'jumlah_kurang'].includes(conditionStatus)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Pilihan kondisi barang tidak valid.');
  }

  if ((!Number.isFinite(arrivalTemp) && boxTempMap.size === 0) || !storageLocation) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Suhu kedatangan dan lokasi penyimpanan lemari pendingin wajib diisi.'
    );
  }

  let receiptResult;
  let createdNotifs = [];
  const updatedAlarms = [];

  db.transaction(() => {
    const shipment = db
      .prepare("SELECT * FROM shipments WHERE po_id = ? AND shipment_type = 'pabrik_ke_gudang' ORDER BY id DESC LIMIT 1")
      .get(po.id);
    if (!shipment) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Data pengiriman pabrik tidak ditemukan.');
    }

    const shipmentBoxes = db
      .prepare(`
        SELECT cb.*
        FROM shipment_boxes sb
        JOIN cold_boxes cb ON sb.box_id = cb.id
        WHERE sb.shipment_id = ?
      `)
      .all(shipment.id);

    const validBoxIds = new Set(shipmentBoxes.map((b) => b.id));
    for (const bId of boxTempMap.keys()) {
      if (!validBoxIds.has(bId)) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Kotak pendingin #${bId} bukan bagian dari pengiriman ini.`);
      }
    }

    const transitBatches = db
      .prepare(`
        SELECT b.*, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
        FROM batches b
        JOIN vaccines v ON b.vaccine_id = v.id
        WHERE b.source_po_id = ? AND b.status = 'dalam_pengiriman_pabrik'
      `)
      .all(po.id);

    const boxTempDetails = shipmentBoxes.map((box) => {
      const boxTemp = boxTempMap.has(box.id) ? boxTempMap.get(box.id) : arrivalTemp;
      if (!Number.isFinite(boxTemp)) {
        throw new AppError(400, 'ERR_BAD_REQUEST', `Suhu kedatangan untuk kotak ${box.box_code} wajib diisi.`);
      }
      const boxOut = boxTemp < box.min_safe_temp_c || boxTemp > box.max_safe_temp_c;
      return { box, boxTemp, boxOut };
    });

    const outOfRangeBoxes = boxTempDetails.filter((d) => d.boxOut);
    let tempOutOfRange = outOfRangeBoxes.length > 0;
    const summaryTemp = Number.isFinite(arrivalTemp)
      ? arrivalTemp
      : (outOfRangeBoxes[0]?.boxTemp ?? boxTempDetails[0]?.boxTemp ?? 4.2);

    if (shipmentBoxes.length === 0) {
      const minSafe = transitBatches.length > 0 ? Math.max(...transitBatches.map((b) => b.min_temp_c)) : 2.0;
      const maxSafe = transitBatches.length > 0 ? Math.min(...transitBatches.map((b) => b.max_temp_c)) : 8.0;
      tempOutOfRange = summaryTemp < minSafe || summaryTemp > maxSafe;
      if (tempOutOfRange && conditionStatus !== 'suhu_bermasalah') {
        throw new AppError(
          422,
          'ERR_DOMAIN_VALIDATION',
          `Suhu kedatangan (${summaryTemp}°C) di luar batas aman (${minSafe}°C s.d. ${maxSafe}°C). Pilih kondisi 'Suhu Bermasalah' untuk mengkarantina kiriman ini.`
        );
      }
    } else if (tempOutOfRange && conditionStatus !== 'suhu_bermasalah') {
      const firstBad = outOfRangeBoxes[0];
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Suhu kedatangan kotak ${firstBad.box.box_code} (${firstBad.boxTemp}°C) di luar batas aman (${firstBad.box.min_safe_temp_c}°C s.d. ${firstBad.box.max_safe_temp_c}°C). Pilih kondisi 'Suhu Bermasalah' untuk mengkarantina kiriman ini.`
      );
    }

    const isQuarantined = tempOutOfRange || conditionStatus === 'suhu_bermasalah';
    const bastNumber = generateNextCode('BAST');

    db.prepare(`
      INSERT INTO bast_records (
        bast_number, shipment_id, requisition_id, po_id, region_id, warehouse_id, facility_id,
        received_by_user_id, receiver_name, condition_status, arrival_temp_c, notes
      ) VALUES (?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
    `).run(
      bastNumber,
      shipment.id,
      po.id,
      po.target_region_id,
      po.target_warehouse_id,
      user.id,
      user.name,
      conditionStatus,
      summaryTemp,
      notes || null
    );

    for (const { box, boxTemp, boxOut } of boxTempDetails) {
      const boxShouldAlarm = boxOut || !tempOutOfRange;
      const boxQuarantined = isQuarantined && boxShouldAlarm;

      const activeBoxItemsForSnapshot = db
        .prepare(`
          SELECT bi.batch_id, b.batch_code, v.name AS vaccine_name, bi.quantity_doses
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
        boxTemp > box.max_safe_temp_c ? 'terlalu_panas' : boxTemp < box.min_safe_temp_c ? 'terlalu_dingin' : 'normal',
        user.name,
        notes || (boxQuarantined ? 'Suhu bermasalah saat penerimaan di gudang' : 'Diterima baik di gudang')
      );

      const targetBatchStatus = boxQuarantined ? 'terkarantina' : 'tersedia';
      const targetBatchLoc = boxQuarantined ? `Area Karantina — ${storageLocation}` : storageLocation;
      db.prepare(`
        UPDATE batches
        SET status = ?,
            available_quantity = initial_quantity,
            arrival_temp_c = ?,
            storage_location = ?
        WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
          AND id IN (SELECT batch_id FROM box_items WHERE box_id = ? AND status = 'di_dalam_kotak')
      `).run(targetBatchStatus, boxTemp, targetBatchLoc, po.id, box.id);

      const nextBoxItemStatus = boxQuarantined ? 'dikarantina_gudang' : 'diterima';
      db.prepare(`
        UPDATE box_items SET status = ?, unpacked_at = CURRENT_TIMESTAMP
        WHERE box_id = ? AND status = 'di_dalam_kotak'
      `).run(nextBoxItemStatus, box.id);

      const openAlarms = db
        .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui')")
        .all(box.id);

      if (boxQuarantined) {
        if (openAlarms.length > 0) {
          db.prepare(`
            UPDATE temperature_alarms
            SET status = 'dikarantina',
                acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
                acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
                resolution_action = 'Karantina saat penerimaan gudang',
                resolution_notes = ?,
                resolved_by_user_id = ?,
                resolved_at = CURRENT_TIMESTAMP
            WHERE box_id = ? AND status IN ('aktif', 'diketahui')
          `).run(user.id, notes || 'Dikarantina saat pemeriksaan tiba di gudang', user.id, box.id);
          for (const oa of openAlarms) {
            const refreshed = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(oa.id);
            if (refreshed) updatedAlarms.push(refreshed);
          }
        } else {
          const snapshotItems = activeBoxItemsForSnapshot.length > 0
            ? activeBoxItemsForSnapshot
            : transitBatches.map((b) => ({
                batch_id: b.id,
                batch_code: b.batch_code,
                vaccine_name: b.vaccine_name,
                quantity_doses: b.initial_quantity
              }));
          const snapshot = JSON.stringify(snapshotItems);
          const alarmInfo = db.prepare(`
            INSERT INTO temperature_alarms (
              box_id, shipment_id, region_id, warehouse_id, facility_id, manufacturer_id,
              breach_type, trigger_temp_c, extreme_temp_c, threshold_min_c, threshold_max_c,
              contained_vaccines_json, status, resolution_action, resolution_notes, resolved_by_user_id, resolved_at
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'dikarantina', 'Karantina saat penerimaan gudang', ?, ?, CURRENT_TIMESTAMP)
          `).run(
            box.id,
            shipment.id,
            po.target_region_id,
            po.target_warehouse_id,
            po.manufacturer_id,
            boxTemp < box.min_safe_temp_c ? 'terlalu_dingin' : 'terlalu_panas',
            boxTemp,
            boxTemp,
            box.min_safe_temp_c,
            box.max_safe_temp_c,
            snapshot,
            notes || 'Dikarantina saat pemeriksaan tiba di gudang',
            user.id
          );
          const inserted = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(alarmInfo.lastInsertRowid);
          if (inserted) updatedAlarms.push(inserted);
        }
      } else if (openAlarms.length > 0) {
        db.prepare(`
          UPDATE temperature_alarms
          SET status = 'selesai_normal',
              acknowledged_by_user_id = COALESCE(acknowledged_by_user_id, ?),
              acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP),
              resolution_action = 'Diterima aman di gudang',
              resolved_by_user_id = ?,
              resolved_at = CURRENT_TIMESTAMP
          WHERE box_id = ? AND status IN ('aktif', 'diketahui')
        `).run(user.id, user.id, box.id);
        for (const oa of openAlarms) {
          const refreshed = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(oa.id);
          if (refreshed) updatedAlarms.push(refreshed);
        }
      }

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
    }

    const fallbackStatus = isQuarantined ? 'terkarantina' : 'tersedia';
    const fallbackLoc = isQuarantined ? `Area Karantina — ${storageLocation}` : storageLocation;
    db.prepare(`
      UPDATE batches
      SET status = ?,
          available_quantity = initial_quantity,
          arrival_temp_c = ?,
          storage_location = ?
      WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
    `).run(fallbackStatus, summaryTemp, fallbackLoc, po.id);

    db.prepare('UPDATE shipments SET status = ?, arrived_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(isQuarantined ? 'terkarantina' : 'diterima_bast', shipment.id);
    db.prepare("UPDATE purchase_orders SET status = 'diterima_gudang', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(po.id);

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

    const poBatchesAfter = db.prepare('SELECT status FROM batches WHERE source_po_id = ?').all(po.id);
    const quarantinedBatchCount = poBatchesAfter.filter((b) => b.status === 'terkarantina').length;
    const acceptedBatchCount = poBatchesAfter.filter((b) => b.status === 'tersedia').length;

    receiptResult = {
      bast,
      quarantined: isQuarantined,
      batch_count: transitBatches.length,
      quarantined_batch_count: quarantinedBatchCount,
      accepted_batch_count: acceptedBatchCount
    };

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    const produsenIds = getApprovedUserIdsByFilter({ roles: ['produsen'], manufacturerId: po.manufacturer_id });
    const notifMessage = isQuarantined
      ? (acceptedBatchCount > 0
          ? `${po.target_warehouse_name} mengkarantina ${quarantinedBatchCount} batch bermasalah dan menerima ${acceptedBatchCount} batch bersuhu aman dari kiriman ${po.po_number}.`
          : `${po.target_warehouse_name} mengkarantina kiriman ${po.po_number} karena suhu tiba bermasalah.`)
      : `${po.target_warehouse_name} telah menerima ${transitBatches.length} batch vaksin dari ${po.manufacturer_name} (${bastNumber}).`;
    createdNotifs = createNotificationsForUsers([...dinkesIds, ...produsenIds], {
      region_id: po.target_region_id,
      category: isQuarantined ? 'alarm_suhu' : 'pengiriman',
      severity: isQuarantined ? 'bahaya' : 'sukses',
      title: isQuarantined
        ? `Kiriman Pabrik Dikarantina (${po.po_number})`
        : `Kiriman Pabrik Diterima Gudang (${po.po_number})`,
      message: notifMessage,
      reference_type: 'purchase_order',
      reference_id: po.id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  for (const al of updatedAlarms) {
    sseHub.broadcastAlarmEvent('alarm_updated', al, { type: al.status, alarm: al });
  }
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'produsen' && u.manufacturer_id === po.manufacturer_id) ||
      (u.role === 'gudang' && u.warehouse_id === po.target_warehouse_id),
    { type: 'po_received', po_id: po.id, ...receiptResult }
  );

  const responseMessage = receiptResult.quarantined
    ? (receiptResult.accepted_batch_count > 0
        ? `Kiriman ${po.po_number} dicatat bermasalah: ${receiptResult.quarantined_batch_count} batch dikarantina dan ${receiptResult.accepted_batch_count} batch bersuhu aman diterima ke stok (${receiptResult.bast.bast_number}).`
        : `Kiriman ${po.po_number} dicatat bermasalah dan seluruh batch otomatis dikarantina (${receiptResult.bast.bast_number}).`)
    : `Kiriman ${po.po_number} berhasil diterima ke stok gudang dan BAST ${receiptResult.bast.bast_number} diterbitkan.`;

  return sendSuccess(
    res,
    201,
    responseMessage,
    receiptResult
  );
}

module.exports = {
  getPurchaseOrders,
  getDemandSummary,
  getPurchaseOrderById,
  createPurchaseOrder,
  validatePurchaseOrder,
  dispatchPurchaseOrder,
  receivePurchaseOrder
};
