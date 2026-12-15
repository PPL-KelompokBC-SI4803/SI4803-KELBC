const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessPO } = require('../services/scopeService');
const { getWarehouseCapacitySummary } = require('../services/capacityService');
const { generateNextCode } = require('../services/codeGenerator');
const {
  BOX_CAPACITY_BY_CATEGORY,
  parseStrictPositiveInt,
  isValidCalendarDate,
  isValidIndonesianPhone,
  assertBoxCapacityNotExceeded,
  getLocalTodayIso,
  assertBoxHealthyForPacking,
  getActiveBoxItems,
  validateVaccinesCompatibility,
  recalculateBoxSafeRange,
  parseArrivalTempPayload
} = require('../services/boxService');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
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

function parseDemandSummaryJson(rawJson) {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Abaikan JSON ringkasan kebutuhan yang rusak agar pembacaan PO tetap berjalan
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

function parseOptionalFulfillmentDate(rawVal) {
  if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
    return { error: null, date: null };
  }
  const rawTargetDate = String(rawVal).trim();
  if (!isValidCalendarDate(rawTargetDate)) {
    return {
      error: 'Target tanggal pemenuhan tidak valid (gunakan format YYYY-MM-DD).',
      date: null
    };
  }
  if (rawTargetDate < getLocalTodayIso()) {
    return {
      error: 'Target tanggal pemenuhan tidak boleh sebelum hari ini.',
      date: null
    };
  }
  return { error: null, date: rawTargetDate };
}

function validateAndMergePOItems(items, manufacturerId, manufacturerName) {
  const mergedItems = new Map();
  const findVaccineStmt = db.prepare('SELECT id, name, manufacturer_id, is_active FROM vaccines WHERE id = ?');

  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        error: {
          status: 400,
          code: 'ERR_BAD_REQUEST',
          message: 'Format item pesanan vaksin tidak valid.'
        },
        mergedItems: null
      };
    }
    const vaccineId = parseStrictPositiveInt(item.vaccine_id);
    const requestedDoses = parseStrictPositiveInt(item.requested_doses);
    if (!Number.isInteger(vaccineId) || !Number.isInteger(requestedDoses)) {
      return {
        error: {
          status: 400,
          code: 'ERR_BAD_REQUEST',
          message: 'Setiap jenis vaksin harus memiliki jumlah dosis bulat lebih dari 0.'
        },
        mergedItems: null
      };
    }
    const vax = findVaccineStmt.get(vaccineId);
    if (!vax) {
      return {
        error: {
          status: 404,
          code: 'ERR_NOT_FOUND',
          message: `Jenis vaksin #${vaccineId} tidak ditemukan.`
        },
        mergedItems: null
      };
    }
    if (!vax.is_active) {
      return {
        error: {
          status: 422,
          code: 'ERR_DOMAIN_VALIDATION',
          message: `${vax.name} sedang tidak aktif.`
        },
        mergedItems: null
      };
    }
    if (vax.manufacturer_id !== manufacturerId) {
      return {
        error: {
          status: 422,
          code: 'ERR_DOMAIN_VALIDATION',
          message: `${vax.name} tidak diproduksi oleh ${manufacturerName}. Pilih produsen yang sesuai.`
        },
        mergedItems: null
      };
    }
    mergedItems.set(vaccineId, (mergedItems.get(vaccineId) || 0) + requestedDoses);
  }

  return { error: null, mergedItems };
}

function createPurchaseOrder(req, res) {
  const body = req.body || {};
  const manufacturerId = parseStrictPositiveInt(body.manufacturer_id);
  const targetWarehouseId = parseStrictPositiveInt(body.target_warehouse_id);
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 500) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Catatan pengadaan maksimal 500 karakter.');
  }

  const { error: dateError, date: targetFulfillmentDate } = parseOptionalFulfillmentDate(
    body.target_fulfillment_date
  );
  if (dateError) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', dateError);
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
  if (!mfg.is_active) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Produsen vaksin sedang tidak aktif.');
  }
  const wh = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(targetWarehouseId);
  if (!wh) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Gudang tujuan tidak ditemukan.');
  }
  if (!wh.is_active) {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Gudang tujuan sedang tidak aktif.');
  }

  const { error: itemsError, mergedItems } = validateAndMergePOItems(
    body.items,
    manufacturerId,
    mfg.name
  );
  if (itemsError) {
    return sendError(res, itemsError.status, itemsError.code, itemsError.message);
  }

  let totalRequestedDoses = 0;
  for (const d of mergedItems.values()) {
    totalRequestedDoses += d;
  }
  const warehouseCapacity = getWarehouseCapacitySummary(wh.id);
  if (warehouseCapacity && totalRequestedDoses > warehouseCapacity.remaining_capacity_doses) {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      `Total pesanan (${totalRequestedDoses.toLocaleString('id-ID')} dosis) melebihi sisa kapasitas ruang pendingin ${wh.name} (${warehouseCapacity.remaining_capacity_doses.toLocaleString('id-ID')} dosis).`
    );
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

function rejectPurchaseOrderTx(po, reason) {
  let createdNotifs = [];
  db.transaction(() => {
    db.prepare(`
      UPDATE purchase_orders
      SET status = 'ditolak', rejection_reason = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(reason, po.id);

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    createdNotifs = createNotificationsForUsers(dinkesIds, {
      region_id: po.target_region_id,
      category: 'persetujuan_pesanan',
      severity: 'peringatan',
      title: `Pesanan Pabrik ${po.po_number} Ditolak`,
      message: `${po.manufacturer_name} menolak pesanan ${po.po_number}. Alasan: ${reason}`,
      reference_type: 'purchase_order',
      reference_id: po.id
    });
  })();
  return createdNotifs;
}

function acceptPurchaseOrderTx(po, readyDate) {
  let createdNotifs = [];
  db.transaction(() => {
    db.prepare(`
      UPDATE purchase_orders
      SET status = 'diproses_pabrik', estimated_ready_date = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(readyDate, po.id);

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    createdNotifs = createNotificationsForUsers(dinkesIds, {
      region_id: po.target_region_id,
      category: 'persetujuan_pesanan',
      severity: 'sukses',
      title: `Pesanan Pabrik ${po.po_number} Diterima`,
      message: `${po.manufacturer_name} menerima pesanan dan menjadwalkan siap kirim pada ${readyDate}.`,
      reference_type: 'purchase_order',
      reference_id: po.id
    });
  })();
  return createdNotifs;
}

function parsePOValidationPayload(body) {
  const safeBody = body || {};
  const decision = typeof safeBody.decision === 'string' ? safeBody.decision.trim().toLowerCase() : '';
  if (!['accept', 'reject'].includes(decision)) {
    return { error: 'Pilihan validasi tidak valid.', data: null };
  }

  if (decision === 'reject') {
    const reason = typeof safeBody.rejection_reason === 'string' ? safeBody.rejection_reason.trim() : '';
    if (!reason) {
      return { error: 'Alasan penolakan wajib diisi.', data: null };
    }
    return { error: null, data: { decision, reason, readyDate: null } };
  }

  const readyDate = typeof safeBody.estimated_ready_date === 'string' ? safeBody.estimated_ready_date.trim() : '';
  if (!isValidCalendarDate(readyDate)) {
    return { error: 'Tanggal perkiraan siap kirim wajib diisi dengan format kalender yang valid (YYYY-MM-DD).', data: null };
  }
  if (readyDate < getLocalTodayIso()) {
    return { error: 'Tanggal perkiraan siap kirim tidak boleh sebelum hari ini.', data: null };
  }
  return { error: null, data: { decision, reason: null, readyDate } };
}

function validatePurchaseOrder(req, res) {
  const user = req.user;
  const id = parseStrictPositiveInt(req.params.id);
  if (!Number.isInteger(id)) {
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
  if (po.manufacturer_id !== user.manufacturer_id) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses untuk memvalidasi pesanan pabrik lain.');
  }
  if (po.status !== 'menunggu_konfirmasi') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Pesanan ini sudah dikonfirmasi sebelumnya.');
  }

  const { error: payloadError, data: parsed } = parsePOValidationPayload(req.body);
  if (payloadError) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', payloadError);
  }

  const createdNotifs = parsed.decision === 'reject'
    ? rejectPurchaseOrderTx(po, parsed.reason)
    : acceptPurchaseOrderTx(po, parsed.readyDate);

  const row = db
    .prepare(`${PO_BASE_SELECT} WHERE po.id = ?`)
    .get(id);
  const [updatedPO] = hydratePOs([row]);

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
    parsed.decision === 'accept'
      ? `Pesanan ${po.po_number} diterima dan masuk tahap persiapan pengiriman.`
      : `Pesanan ${po.po_number} ditolak.`,
    updatedPO
  );
}

function normalizeTrimmedString(value, uppercase = false) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return uppercase ? trimmed.toUpperCase() : trimmed;
}

function parseOptionalDispatchBoxId(rawBoxId) {
  if (rawBoxId === undefined || rawBoxId === null || rawBoxId === '') {
    return { error: null, boxId: null };
  }
  const parsed = parseStrictPositiveInt(rawBoxId);
  if (!Number.isInteger(parsed)) {
    return { error: 'ID kotak pendingin utama tidak valid.', boxId: null };
  }
  return { error: null, boxId: parsed };
}

function parseOptionalEtaTime(rawValue) {
  const rawEtaTime = rawValue === undefined || rawValue === null ? '' : String(rawValue).trim();
  if (rawEtaTime === '') {
    return { error: null, etaTime: null };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rawEtaTime)) {
    return {
      error: 'Format perkiraan jam tiba tidak valid (gunakan format HH:MM, contoh 14:30).',
      etaTime: null
    };
  }
  return { error: null, etaTime: rawEtaTime };
}

function validateDispatchLogistics({ courierName, vehiclePlate, driverPhone, etaDate, items }) {
  if (!courierName || !vehiclePlate || !driverPhone || !isValidCalendarDate(etaDate)) {
    return 'Mohon lengkapi nama pengantar, pelat kendaraan, nomor telepon, dan tanggal perkiraan tiba yang valid (YYYY-MM-DD).';
  }
  if (courierName.length > 120 || vehiclePlate.length > 32 || !isValidIndonesianPhone(driverPhone, 7)) {
    return 'Format nama pengantar, pelat kendaraan, atau nomor telepon pengantar tidak valid.';
  }
  if (etaDate < getLocalTodayIso()) {
    return 'Tanggal perkiraan tiba tidak boleh sebelum hari ini.';
  }
  if (!Array.isArray(items) || items.length === 0) {
    return 'Daftar batch vaksin yang dikirim wajib diisi.';
  }
  return null;
}

function parseDispatchPayload(body) {
  const safeBody = body || {};
  const { error: boxErr, boxId: defaultBoxId } = parseOptionalDispatchBoxId(safeBody.box_id);
  if (boxErr) {
    return { error: boxErr, data: null };
  }

  const { error: etaTimeErr, etaTime } = parseOptionalEtaTime(safeBody.eta_time);
  if (etaTimeErr) {
    return { error: etaTimeErr, data: null };
  }

  const courierName = normalizeTrimmedString(safeBody.courier_name);
  const vehiclePlate = normalizeTrimmedString(safeBody.vehicle_plate, true);
  const driverPhone = normalizeTrimmedString(safeBody.driver_phone);
  const etaDate = normalizeTrimmedString(safeBody.eta_date);

  const logisticsError = validateDispatchLogistics({
    courierName,
    vehiclePlate,
    driverPhone,
    etaDate,
    items: safeBody.items
  });
  if (logisticsError) {
    return { error: logisticsError, data: null };
  }

  return {
    error: null,
    data: {
      defaults: {
        boxId: defaultBoxId,
        boxCode: normalizeTrimmedString(safeBody.box_code, true),
        boxLabel: normalizeTrimmedString(safeBody.box_label)
      },
      rawDeliveryNote: normalizeTrimmedString(safeBody.delivery_note_number, true),
      courierName,
      vehiclePlate,
      driverPhone,
      etaDate,
      etaTime,
      items: safeBody.items
    }
  };
}

function resolveOrCreateManufacturerBox(targetBoxId, targetBoxCode, targetBoxLabel, manufacturerId, targetRegionId) {
  if (targetBoxId !== null && targetBoxId !== undefined) {
    const b = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(targetBoxId);
    if (!b) {
      throw new AppError(404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
    }
    if (b.manufacturer_id !== manufacturerId) {
      throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', 'Kotak pendingin ini bukan milik pabrik Anda.');
    }
    if (b.custody_type === 'in_transit' || b.active_shipment_id) {
      throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Kotak ${b.box_code} sedang digunakan pada pengiriman lain.`);
    }
    assertBoxHealthyForPacking(b);
    return { box: b, isNew: false };
  }
  if (targetBoxCode) {
    if (!/^[A-Z0-9-]{3,40}$/.test(targetBoxCode)) {
      throw new AppError(400, 'ERR_BAD_REQUEST', 'Kode kotak baru harus terdiri dari 3–40 karakter huruf, angka, atau tanda hubung.');
    }
    const existingByCode = db.prepare('SELECT * FROM cold_boxes WHERE UPPER(box_code) = ?').get(targetBoxCode);
    if (existingByCode) {
      throw new AppError(409, 'ERR_CONFLICT', `Kode kotak '${targetBoxCode}' sudah terdaftar.`);
    }
    const defaultCap = BOX_CAPACITY_BY_CATEGORY.transit_pabrik.defaultDoses;
    const boxInfo = db
      .prepare(`
        INSERT INTO cold_boxes (
          box_code, label, box_category, custody_type, region_id,
          warehouse_id, facility_id, manufacturer_id, active_shipment_id,
          current_temp_c, min_safe_temp_c, max_safe_temp_c, max_capacity_doses, health_status
        ) VALUES (?, ?, 'transit_pabrik', 'manufacturer', ?, NULL, NULL, ?, NULL, 4.2, 2.0, 8.0, ?, 'normal')
      `)
      .run(targetBoxCode, targetBoxLabel || `Kotak Transit ${targetBoxCode}`, targetRegionId, manufacturerId, defaultCap);
    return {
      box: db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(boxInfo.lastInsertRowid),
      isNew: true
    };
  }
  throw new AppError(400, 'ERR_BAD_REQUEST', 'Pilih kotak pendingin transit pabrik atau masukkan kode kotak baru.');
}

function resolveLineBoxInputs(line, defaults) {
  const hasLineBoxId = line.box_id !== undefined && line.box_id !== null && line.box_id !== '';
  const hasLineBoxCode = typeof line.box_code === 'string' && line.box_code.trim().length > 0;
  let lineBoxId = defaults.boxId;
  if (hasLineBoxId) {
    lineBoxId = parseStrictPositiveInt(line.box_id);
    if (!Number.isInteger(lineBoxId)) {
      throw new AppError(400, 'ERR_BAD_REQUEST', 'ID kotak pendingin pada baris item tidak valid.');
    }
  } else if (hasLineBoxCode) {
    lineBoxId = null;
  }

  let lineBoxCode = '';
  if (hasLineBoxCode) {
    lineBoxCode = line.box_code.trim().toUpperCase();
  } else if (!lineBoxId) {
    lineBoxCode = defaults.boxCode;
  }

  const lineBoxLabel = typeof line.box_label === 'string' && line.box_label.trim()
    ? line.box_label.trim()
    : defaults.boxLabel;

  return { lineBoxId, lineBoxCode, lineBoxLabel };
}

function validateDispatchLine(line, po, poItemByVaccine, seenPayloadBatchCodes) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Format baris pengiriman vaksin tidak valid.');
  }
  const vaccineId = parseStrictPositiveInt(line.vaccine_id);
  const batchCode = typeof line.batch_code === 'string' ? line.batch_code.trim().toUpperCase() : '';
  const expiryDate = typeof line.expiry_date === 'string' ? line.expiry_date.trim() : '';
  const qty = parseStrictPositiveInt(line.quantity_doses);

  if (!Number.isInteger(vaccineId) || !batchCode || !expiryDate || !Number.isInteger(qty)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Setiap item pengiriman harus menyertakan jenis vaksin, nomor batch, tanggal kedaluwarsa, dan jumlah dosis bulat (> 0).');
  }
  if (!isValidCalendarDate(expiryDate)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', `Format tanggal kedaluwarsa tidak valid pada batch ${batchCode}.`);
  }
  if (expiryDate <= getLocalTodayIso()) {
    throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Tanggal kedaluwarsa batch ${batchCode} (${expiryDate}) sudah lewat atau hari ini dan tidak layak dikirim.`);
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
  if (!vax.is_active) {
    throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Vaksin ${vax.name} sedang tidak aktif.`);
  }
  const dupBatch = db
    .prepare('SELECT id FROM batches WHERE UPPER(batch_code) = ? AND warehouse_id = ?')
    .get(batchCode, po.target_warehouse_id);
  if (dupBatch) {
    throw new AppError(409, 'ERR_CONFLICT', `Nomor batch '${batchCode}' sudah terdaftar di ${po.target_warehouse_name}.`);
  }

  return { vaccineId, batchCode, expiryDate, qty, poItem, vax };
}

function groupDispatchItemsByBox(items, po, defaults, manufacturerId) {
  const poItems = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(po.id);
  const poItemByVaccine = new Map(poItems.map((pi) => [pi.vaccine_id, pi]));

  const boxGroups = new Map();
  const createdBoxesByCode = new Map();
  const seenPayloadBatchCodes = new Set();
  const packedPerVaccine = new Map();

  for (const line of items) {
    const validated = validateDispatchLine(line, po, poItemByVaccine, seenPayloadBatchCodes);
    const { lineBoxId, lineBoxCode, lineBoxLabel } = resolveLineBoxInputs(line, defaults);

    let resolved;
    if (!lineBoxId && lineBoxCode && createdBoxesByCode.has(lineBoxCode)) {
      resolved = createdBoxesByCode.get(lineBoxCode);
    } else {
      resolved = resolveOrCreateManufacturerBox(
        lineBoxId,
        lineBoxCode,
        lineBoxLabel,
        manufacturerId,
        po.target_region_id
      );
      createdBoxesByCode.set(resolved.box.box_code, resolved);
    }

    if (!boxGroups.has(resolved.box.id)) {
      boxGroups.set(resolved.box.id, { box: resolved.box, isNew: resolved.isNew, vaccines: [], entries: [] });
    }
    const grp = boxGroups.get(resolved.box.id);
    grp.vaccines.push(validated.vax);
    grp.entries.push({
      vax: validated.vax,
      poItem: validated.poItem,
      batchCode: validated.batchCode,
      expiryDate: validated.expiryDate,
      qty: validated.qty
    });
    packedPerVaccine.set(validated.vaccineId, (packedPerVaccine.get(validated.vaccineId) || 0) + validated.qty);
  }

  return { boxGroups, packedPerVaccine, poItems };
}

function validateBoxGroupsAndCapacity(boxGroups, packedPerVaccine, poItems, po) {
  for (const poItem of poItems) {
    const packedQty = packedPerVaccine.get(poItem.vaccine_id) || 0;
    if (packedQty !== poItem.requested_doses) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Jumlah dosis dikirim untuk vaksin #${poItem.vaccine_id} (${packedQty.toLocaleString('id-ID')} dosis) harus tepat sama dengan jumlah pesanan (${poItem.requested_doses.toLocaleString('id-ID')} dosis).`
      );
    }
  }

  for (const grp of boxGroups.values()) {
    const existingItems = getActiveBoxItems(grp.box.id);
    const existingDoses = existingItems.reduce((sum, item) => sum + Number(item.quantity_doses || 0), 0);
    const incomingDoses = grp.entries.reduce((sum, entry) => sum + entry.qty, 0);
    assertBoxCapacityNotExceeded(grp.box, existingDoses, incomingDoses);

    const { min_safe_temp_c, max_safe_temp_c } = validateVaccinesCompatibility(existingItems, grp.vaccines);
    grp.min_safe_temp_c = min_safe_temp_c;
    grp.max_safe_temp_c = max_safe_temp_c;
    grp.existingItemsCount = existingItems.length;
  }

  const totalDispatchDoses = Array.from(packedPerVaccine.values()).reduce((sum, val) => sum + val, 0);
  const warehouseCapacity = getWarehouseCapacitySummary(po.target_warehouse_id);
  if (warehouseCapacity && totalDispatchDoses > warehouseCapacity.remaining_capacity_doses) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kapasitas ruang pendingin ${po.target_warehouse_name} tidak mencukupi: sisa kapasitas tersedia ${warehouseCapacity.remaining_capacity_doses.toLocaleString('id-ID')} dosis, sedangkan jumlah dikirim ${totalDispatchDoses.toLocaleString('id-ID')} dosis.`
    );
  }
  return totalDispatchDoses;
}

function computeInitialDispatchedBoxTemp(grp) {
  const outOfRange = grp.box.current_temp_c < grp.min_safe_temp_c || grp.box.current_temp_c > grp.max_safe_temp_c;
  const needsRangeInit = grp.isNew || (grp.existingItemsCount === 0 && grp.box.health_status === 'normal' && outOfRange);
  return needsRangeInit
    ? Number(((grp.min_safe_temp_c + grp.max_safe_temp_c) / 2).toFixed(1))
    : grp.box.current_temp_c;
}

function persistDispatchedBoxes(shipmentId, po, boxGroups, userId) {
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
  const insertShipmentBox = db.prepare('INSERT INTO shipment_boxes (shipment_id, box_id) VALUES (?, ?)');
  const updateBoxStmt = db.prepare(`
    UPDATE cold_boxes
    SET custody_type = 'in_transit',
        region_id = ?,
        warehouse_id = ?,
        active_shipment_id = ?,
        current_temp_c = ?,
        min_safe_temp_c = ?,
        max_safe_temp_c = ?
    WHERE id = ?
  `);

  const boxCodesList = [];
  for (const grp of boxGroups.values()) {
    const initialBoxTemp = computeInitialDispatchedBoxTemp(grp);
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
      insertBoxItem.run(grp.box.id, bInfo.lastInsertRowid, entry.vax.id, entry.qty, userId);
    }

    insertShipmentBox.run(shipmentId, grp.box.id);
    updateBoxStmt.run(
      po.target_region_id,
      po.target_warehouse_id,
      shipmentId,
      initialBoxTemp,
      grp.min_safe_temp_c,
      grp.max_safe_temp_c,
      grp.box.id
    );
    recalculateBoxSafeRange(grp.box.id);
    boxCodesList.push(grp.box.box_code);
  }
  return boxCodesList;
}

function dispatchPurchaseOrder(req, res) {
  const user = req.user;
  const id = parseStrictPositiveInt(req.params.id);
  if (!Number.isInteger(id)) {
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

  const { error: payloadError, data: parsed } = parseDispatchPayload(req.body);
  if (payloadError) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', payloadError);
  }

  let result;
  let createdNotifs = [];

  db.transaction(() => {
    const deliveryNoteNumber = parsed.rawDeliveryNote || generateNextCode('SJ');
    if (db.prepare('SELECT id FROM shipments WHERE UPPER(delivery_note_number) = ?').get(deliveryNoteNumber)) {
      throw new AppError(409, 'ERR_CONFLICT', `Nomor Surat Jalan '${deliveryNoteNumber}' sudah digunakan.`);
    }

    const { boxGroups, packedPerVaccine, poItems } = groupDispatchItemsByBox(
      parsed.items,
      po,
      parsed.defaults,
      user.manufacturer_id
    );
    const totalDispatchDoses = validateBoxGroupsAndCapacity(boxGroups, packedPerVaccine, poItems, po);

    const shipmentCode = generateNextCode('KRM');
    const shipInfo = db
      .prepare(`
        INSERT INTO shipments (
          shipment_code, delivery_note_number, shipment_type,
          po_id, requisition_id, region_id, manufacturer_id, warehouse_id, facility_id,
          courier_name, vehicle_plate, driver_phone, status, dispatched_at, eta_date, eta_time, created_by_user_id
        ) VALUES (?, ?, 'pabrik_ke_gudang', ?, NULL, ?, ?, ?, NULL, ?, ?, ?, 'dalam_perjalanan', CURRENT_TIMESTAMP, ?, ?, ?)
      `)
      .run(
        shipmentCode,
        deliveryNoteNumber,
        po.id,
        po.target_region_id,
        po.manufacturer_id,
        po.target_warehouse_id,
        parsed.courierName,
        parsed.vehiclePlate,
        parsed.driverPhone,
        parsed.etaDate,
        parsed.etaTime,
        user.id
      );
    const shipmentId = shipInfo.lastInsertRowid;

    const boxCodesList = persistDispatchedBoxes(shipmentId, po, boxGroups, user.id);

    const updatePoItemStmt = db.prepare(
      'UPDATE purchase_order_items SET packed_doses = ? WHERE po_id = ? AND vaccine_id = ?'
    );
    for (const [vaccineId, packedQty] of packedPerVaccine.entries()) {
      updatePoItemStmt.run(packedQty, po.id, vaccineId);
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
    const etaNotice = parsed.etaTime ? `${parsed.etaDate} pukul ${parsed.etaTime} WIB` : parsed.etaDate;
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

function classifyTempBreachType(temp, minSafe, maxSafe) {
  if (temp > maxSafe) return 'terlalu_panas';
  if (temp < minSafe) return 'terlalu_dingin';
  return 'normal';
}

function parseReceivePurchaseOrderPayload(body) {
  const safeBody = body || {};
  const { error: tempErr, arrivalTemp, boxTempMap } = parseArrivalTempPayload(safeBody);
  if (tempErr) {
    return { error: tempErr, data: null };
  }
  const storageLocation = typeof safeBody.storage_location === 'string' ? safeBody.storage_location.trim() : '';
  const hasCond = safeBody.condition_status !== undefined &&
    safeBody.condition_status !== null &&
    safeBody.condition_status !== '';
  const conditionStatus = hasCond ? String(safeBody.condition_status).trim() : 'baik_lengkap';
  const notes = typeof safeBody.notes === 'string' ? safeBody.notes.trim() : '';

  if (!['baik_lengkap', 'suhu_bermasalah', 'jumlah_kurang'].includes(conditionStatus)) {
    return { error: 'Pilihan kondisi barang tidak valid.', data: null };
  }
  if ((!Number.isFinite(arrivalTemp) && boxTempMap.size === 0) || !storageLocation) {
    return {
      error: 'Suhu kedatangan dan lokasi penyimpanan lemari pendingin wajib diisi.',
      data: null
    };
  }

  return {
    error: null,
    data: { arrivalTemp, boxTempMap, storageLocation, conditionStatus, notes }
  };
}

function preparePOReceiptValidation(po, arrivalTemp, boxTempMap, conditionStatus) {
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

  return {
    shipment,
    transitBatches,
    boxTempDetails,
    tempOutOfRange,
    summaryTemp,
    isQuarantined: tempOutOfRange || conditionStatus === 'suhu_bermasalah'
  };
}

function refreshAndCollectAlarms(openAlarms, updatedAlarms) {
  const getAlarmStmt = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?');
  for (const oa of openAlarms) {
    const refreshed = getAlarmStmt.get(oa.id);
    if (refreshed) updatedAlarms.push(refreshed);
  }
}

function reconcilePOReceivedBoxAlarms({
  box,
  boxTemp,
  boxQuarantined,
  shipment,
  po,
  user,
  notes,
  activeBoxItemsForSnapshot,
  transitBatches,
  updatedAlarms
}) {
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
      refreshAndCollectAlarms(openAlarms, updatedAlarms);
      return;
    }

    const snapshotItems = activeBoxItemsForSnapshot.length > 0
      ? activeBoxItemsForSnapshot
      : transitBatches.map((b) => ({
          batch_id: b.id,
          batch_code: b.batch_code,
          vaccine_name: b.vaccine_name,
          quantity_doses: b.initial_quantity
        }));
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
      JSON.stringify(snapshotItems),
      notes || 'Dikarantina saat pemeriksaan tiba di gudang',
      user.id
    );
    const inserted = db.prepare('SELECT * FROM temperature_alarms WHERE id = ?').get(alarmInfo.lastInsertRowid);
    if (inserted) updatedAlarms.push(inserted);
    return;
  }

  if (openAlarms.length > 0) {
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
    refreshAndCollectAlarms(openAlarms, updatedAlarms);
  }
}

function processPOReceivedBox(detail, ctx) {
  const { box, boxTemp, boxOut } = detail;
  const boxShouldAlarm = boxOut || !ctx.tempOutOfRange;
  const boxQuarantined = ctx.isQuarantined && boxShouldAlarm;

  const activeBoxItemsForSnapshot = db
    .prepare(`
      SELECT bi.batch_id, b.batch_code, v.name AS vaccine_name, bi.quantity_doses
      FROM box_items bi
      JOIN batches b ON bi.batch_id = b.id
      JOIN vaccines v ON bi.vaccine_id = v.id
      WHERE bi.box_id = ? AND bi.status = 'di_dalam_kotak'
    `)
    .all(box.id);

  const fallbackTempNote = boxQuarantined
    ? 'Suhu bermasalah saat penerimaan di gudang'
    : 'Diterima baik di gudang';
  db.prepare(`
    INSERT INTO temperature_logs (
      box_id, shipment_id, temperature_c, min_safe_temp_c, max_safe_temp_c,
      is_breach, breach_type, source, recorded_by, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'penerimaan', ?, ?)
  `).run(
    box.id,
    ctx.shipment.id,
    boxTemp,
    box.min_safe_temp_c,
    box.max_safe_temp_c,
    boxOut ? 1 : 0,
    classifyTempBreachType(boxTemp, box.min_safe_temp_c, box.max_safe_temp_c),
    ctx.user.name,
    ctx.notes || fallbackTempNote
  );

  const targetBatchStatus = boxQuarantined ? 'terkarantina' : 'tersedia';
  const targetBatchLoc = boxQuarantined ? `Area Karantina — ${ctx.storageLocation}` : ctx.storageLocation;
  db.prepare(`
    UPDATE batches
    SET status = ?,
        available_quantity = initial_quantity,
        arrival_temp_c = ?,
        storage_location = ?
    WHERE source_po_id = ? AND status = 'dalam_pengiriman_pabrik'
      AND id IN (SELECT batch_id FROM box_items WHERE box_id = ? AND status = 'di_dalam_kotak')
  `).run(targetBatchStatus, boxTemp, targetBatchLoc, ctx.po.id, box.id);

  const nextBoxItemStatus = boxQuarantined ? 'dikarantina_gudang' : 'diterima';
  db.prepare(`
    UPDATE box_items SET status = ?, unpacked_at = CURRENT_TIMESTAMP
    WHERE box_id = ? AND status = 'di_dalam_kotak'
  `).run(nextBoxItemStatus, box.id);

  reconcilePOReceivedBoxAlarms({
    box,
    boxTemp,
    boxQuarantined,
    shipment: ctx.shipment,
    po: ctx.po,
    user: ctx.user,
    notes: ctx.notes,
    activeBoxItemsForSnapshot,
    transitBatches: ctx.transitBatches,
    updatedAlarms: ctx.updatedAlarms
  });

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

function buildReceivePONotificationMessage(po, bastNumber, batchCount, isQuarantined, acceptedBatchCount, quarantinedBatchCount) {
  if (!isQuarantined) {
    return `${po.target_warehouse_name} telah menerima ${batchCount} batch vaksin dari ${po.manufacturer_name} (${bastNumber}).`;
  }
  if (acceptedBatchCount > 0) {
    return `${po.target_warehouse_name} mengkarantina ${quarantinedBatchCount} batch bermasalah dan menerima ${acceptedBatchCount} batch bersuhu aman dari kiriman ${po.po_number}.`;
  }
  return `${po.target_warehouse_name} mengkarantina kiriman ${po.po_number} karena suhu tiba bermasalah.`;
}

function formatReceivePOResponseMessage(poNumber, receiptResult) {
  const bastNo = receiptResult.bast.bast_number;
  if (!receiptResult.quarantined) {
    return `Kiriman ${poNumber} berhasil diterima ke stok gudang dan BAST ${bastNo} diterbitkan.`;
  }
  if (receiptResult.accepted_batch_count > 0) {
    return `Kiriman ${poNumber} dicatat bermasalah: ${receiptResult.quarantined_batch_count} batch dikarantina dan ${receiptResult.accepted_batch_count} batch bersuhu aman diterima ke stok (${bastNo}).`;
  }
  return `Kiriman ${poNumber} dicatat bermasalah dan seluruh batch otomatis dikarantina (${bastNo}).`;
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

  const { error: payloadError, data: parsed } = parseReceivePurchaseOrderPayload(req.body);
  if (payloadError) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', payloadError);
  }

  let receiptResult;
  let createdNotifs = [];
  const updatedAlarms = [];

  db.transaction(() => {
    const {
      shipment,
      transitBatches,
      boxTempDetails,
      tempOutOfRange,
      summaryTemp,
      isQuarantined
    } = preparePOReceiptValidation(po, parsed.arrivalTemp, parsed.boxTempMap, parsed.conditionStatus);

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
      parsed.conditionStatus,
      summaryTemp,
      parsed.notes || null
    );

    const boxCtx = {
      shipment,
      po,
      user,
      notes: parsed.notes,
      storageLocation: parsed.storageLocation,
      tempOutOfRange,
      isQuarantined,
      transitBatches,
      updatedAlarms
    };
    for (const detail of boxTempDetails) {
      processPOReceivedBox(detail, boxCtx);
    }

    const fallbackStatus = isQuarantined ? 'terkarantina' : 'tersedia';
    const fallbackLoc = isQuarantined ? `Area Karantina — ${parsed.storageLocation}` : parsed.storageLocation;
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
    const notifMessage = buildReceivePONotificationMessage(
      po,
      bastNumber,
      transitBatches.length,
      isQuarantined,
      acceptedBatchCount,
      quarantinedBatchCount
    );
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

  const responseMessage = formatReceivePOResponseMessage(po.po_number, receiptResult);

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
