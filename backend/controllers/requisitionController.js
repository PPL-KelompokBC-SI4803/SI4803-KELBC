const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessRequisition } = require('../services/scopeService');
const { generateNextCode } = require('../services/codeGenerator');
const {
  FACILITY_ORDER_LIMITS,
  parseStrictPositiveInt,
  isValidCalendarDate,
  isValidIndonesianPhone,
  assertBoxCapacityNotExceeded,
  getActiveBoxItems,
  validateVaccinesCompatibility,
  recalculateBoxSafeRange,
  getLocalTodayIso,
  isBatchExpired,
  assertBoxHealthyForPacking
} = require('../services/boxService');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const sseHub = require('../services/sseHub');

function hydrateRequisitions(rows) {
  if (!rows || rows.length === 0) return [];
  const getItemsStmt = db.prepare(`
    SELECT
      ri.*,
      v.sku_code, v.name AS vaccine_name, v.doses_per_vial, v.min_temp_c, v.max_temp_c
    FROM requisition_items ri
    JOIN vaccines v ON ri.vaccine_id = v.id
    WHERE ri.requisition_id = ?
    ORDER BY ri.id ASC
  `);
  const getShipmentStmt = db.prepare(`
    SELECT s.*, b.bast_number, b.signed_at AS bast_signed_at, b.condition_status AS bast_condition,
           b.arrival_temp_c AS bast_arrival_temp_c
    FROM shipments s
    LEFT JOIN bast_records b ON b.shipment_id = s.id
    WHERE s.requisition_id = ?
    ORDER BY s.id DESC
    LIMIT 1
  `);
  const getShipmentBoxesStmt = db.prepare(`
    SELECT cb.id, cb.box_code, cb.label, cb.current_temp_c, cb.min_safe_temp_c, cb.max_safe_temp_c, cb.health_status
    FROM shipment_boxes sb
    JOIN cold_boxes cb ON sb.box_id = cb.id
    WHERE sb.shipment_id = ?
  `);
  const getBoxBastTempStmt = db.prepare(`
    SELECT temperature_c
    FROM temperature_logs
    WHERE shipment_id = ? AND box_id = ? AND source = 'penerimaan'
    ORDER BY id DESC
    LIMIT 1
  `);

  return rows.map((row) => {
    const items = getItemsStmt.all(row.id);
    const shipment = getShipmentStmt.get(row.id) || null;
    const boxes = shipment
      ? getShipmentBoxesStmt.all(shipment.id).map((b) => {
          let arrivalTemp = null;
          if (shipment.bast_number) {
            const tempLog = getBoxBastTempStmt.get(shipment.id, b.id);
            arrivalTemp = tempLog ? tempLog.temperature_c : shipment.bast_arrival_temp_c;
          }
          return {
            ...b,
            arrival_temp_c: arrivalTemp
          };
        })
      : [];
    const totalRequestedDoses = items.reduce((s, i) => s + i.requested_doses, 0);
    return {
      ...row,
      items,
      total_requested_doses: totalRequestedDoses,
      shipment: shipment ? { ...shipment, boxes } : null
    };
  });
}

function parseOptionalStrictInt(rawVal, fallbackVal) {
  if (rawVal === undefined) return fallbackVal;
  if (
    rawVal === null ||
    typeof rawVal === 'boolean' ||
    (typeof rawVal !== 'number' && typeof rawVal !== 'string') ||
    String(rawVal).trim() === ''
  ) {
    return NaN;
  }
  const parsed = Number(rawVal);
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function getRequisitions(req, res) {
  const user = req.user;
  const { status, region_id } = req.query || {};

  let sql = `
    SELECT
      r.*,
      f.name AS facility_name, f.code AS facility_code,
      reg.region_name,
      w.name AS warehouse_name, w.code AS warehouse_code,
      u.name AS requested_by_name,
      rev.name AS reviewed_by_name
    FROM requisitions r
    JOIN facilities f ON r.facility_id = f.id
    JOIN regions reg ON r.region_id = reg.id
    JOIN warehouses w ON r.warehouse_id = w.id
    JOIN users u ON r.requested_by_user_id = u.id
    LEFT JOIN users rev ON r.reviewed_by_user_id = rev.id
    WHERE 1 = 1
  `;
  const params = [];

  if (user.role === 'puskesmas') {
    sql += ' AND r.facility_id = ?';
    params.push(user.facility_id);
  } else if (user.role === 'gudang') {
    sql += " AND r.warehouse_id = ? AND r.status NOT IN ('menunggu_persetujuan', 'ditolak')";
    params.push(user.warehouse_id);
  }

  if (status) {
    sql += ' AND r.status = ?';
    params.push(String(status).trim());
  }
  if (region_id && user.role === 'dinkes') {
    sql += ' AND r.region_id = ?';
    params.push(Number(region_id));
  }

  sql += ' ORDER BY r.id DESC';
  const rows = db.prepare(sql).all(...params);
  const hydrated = hydrateRequisitions(rows);

  return sendSuccess(res, 200, 'Daftar pesanan vaksin berhasil dimuat.', hydrated, {
    total: hydrated.length
  });
}

function getRequisitionById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pesanan tidak valid.');
  }

  const row = db
    .prepare(`
      SELECT
        r.*,
        f.name AS facility_name, f.code AS facility_code,
        reg.region_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        u.name AS requested_by_name,
        rev.name AS reviewed_by_name
      FROM requisitions r
      JOIN facilities f ON r.facility_id = f.id
      JOIN regions reg ON r.region_id = reg.id
      JOIN warehouses w ON r.warehouse_id = w.id
      JOIN users u ON r.requested_by_user_id = u.id
      LEFT JOIN users rev ON r.reviewed_by_user_id = rev.id
      WHERE r.id = ?
    `)
    .get(id);

  if (!row) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan vaksin tidak ditemukan.');
  }

  if (!canAccessRequisition(req.user, row)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk melihat pesanan milik Puskesmas atau wilayah lain.'
    );
  }

  const [hydrated] = hydrateRequisitions([row]);
  return sendSuccess(res, 200, 'Rincian pesanan vaksin berhasil dimuat.', hydrated);
}

function parseOptionalStrictString(rawVal, fallbackVal) {
  if (rawVal === undefined) return fallbackVal;
  return typeof rawVal === 'string' ? rawVal.trim() : '';
}

function resolveFacilityForRequisition(user, body) {
  if (
    user.role === 'puskesmas' &&
    body.facility_id !== undefined &&
    body.facility_id !== null &&
    body.facility_id !== '' &&
    Number(body.facility_id) !== user.facility_id
  ) {
    return { error: [403, 'ERR_FORBIDDEN_SCOPE', 'Anda hanya dapat membuat pesanan untuk Puskesmas Anda sendiri.'] };
  }

  const facilityId = user.role === 'puskesmas' ? user.facility_id : parseOptionalStrictInt(body.facility_id, NaN);
  if (!Number.isInteger(facilityId) || facilityId <= 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Puskesmas pemesan wajib ditentukan.'] };
  }

  const facility = db.prepare('SELECT * FROM facilities WHERE id = ?').get(facilityId);
  if (!facility) {
    return { error: [404, 'ERR_NOT_FOUND', 'Data Puskesmas tidak ditemukan.'] };
  }

  if (user.role === 'puskesmas' && facility.id !== user.facility_id) {
    return { error: [403, 'ERR_FORBIDDEN_SCOPE', 'Anda hanya dapat membuat pesanan untuk Puskesmas Anda sendiri.'] };
  }

  return { facility };
}

function validateReplacementOrder(replacementForId, user) {
  if (!replacementForId) return null;
  const origOrder = db.prepare('SELECT id, facility_id FROM requisitions WHERE id = ?').get(replacementForId);
  if (!origOrder) {
    return [404, 'ERR_NOT_FOUND', 'Pesanan asal yang akan diganti tidak ditemukan.'];
  }
  if (user.role === 'puskesmas' && origOrder.facility_id !== user.facility_id) {
    return [403, 'ERR_FORBIDDEN_SCOPE', 'Tidak dapat mengajukan penggantian untuk pesanan Puskesmas lain.'];
  }
  return null;
}

function validateRequisitionMetadata(user, body, facility, todayIso) {
  const urgency = body.urgency === 'mendesak' ? 'mendesak' : 'biasa';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const requesterName = parseOptionalStrictString(body.requester_name, String(user.name || '').trim());
  const requesterPhone = parseOptionalStrictString(body.requester_phone, String(facility.phone || '').trim());
  const neededDate = parseOptionalStrictString(body.needed_date, todayIso);
  const requestedWarehouseId = parseOptionalStrictInt(
    body.warehouse_id,
    Number(facility.default_warehouse_id)
  );

  if (!requesterName) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Nama petugas pemohon wajib diisi.'] };
  }
  if (!requesterPhone) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Nomor kontak petugas wajib diisi.'] };
  }
  const rawReplacement = body.replacement_for_order_id;
  let replacementForId = null;
  if (rawReplacement !== undefined && rawReplacement !== null && rawReplacement !== '') {
    replacementForId = parseStrictPositiveInt(rawReplacement);
    if (!Number.isInteger(replacementForId)) {
      return { error: [400, 'ERR_BAD_REQUEST', 'ID pesanan asal penggantian tidak valid.'] };
    }
  }
  if (requesterName.length > 150 || notes.length > 500) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Nama pemohon (maks. 150 karakter) atau catatan (maks. 500 karakter) terlalu panjang.'] };
  }
  if (!isValidIndonesianPhone(requesterPhone)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Format nomor kontak petugas tidak valid.'] };
  }
  if (!isValidCalendarDate(neededDate)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Tanggal kebutuhan dosis wajib dipilih.'] };
  }
  if (neededDate < todayIso) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Tanggal kebutuhan tidak boleh sebelum hari ini.'] };
  }
  if (!Number.isInteger(requestedWarehouseId) || requestedWarehouseId <= 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Gudang penyuplai wajib dipilih.'] };
  }

  const targetWarehouse = db.prepare(
    'SELECT id, region_id, name FROM warehouses WHERE id = ? AND is_active = 1'
  ).get(requestedWarehouseId);
  if (!targetWarehouse || targetWarehouse.region_id !== facility.region_id) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Gudang penyuplai harus berada pada wilayah Puskesmas.'] };
  }

  const replacementErr = validateReplacementOrder(replacementForId, user);
  if (replacementErr) {
    return { error: replacementErr };
  }

  return { urgency, notes, requesterName, requesterPhone, neededDate, targetWarehouse, replacementForId };
}

function parseRequisitionItemLine(item, allowedReasons) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Setiap item pesanan vaksin harus berupa objek yang valid.'] };
  }
  const vaccineId = parseOptionalStrictInt(item.vaccine_id, NaN);
  const requestedDoses = parseOptionalStrictInt(item.requested_doses, NaN);
  const physicalStockDoses = parseOptionalStrictInt(item.physical_stock_doses, 0);
  const needReason = parseOptionalStrictString(item.need_reason, 'Imunisasi Rutin');

  if (!Number.isInteger(vaccineId) || vaccineId <= 0 || !Number.isInteger(requestedDoses) || requestedDoses <= 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Setiap jenis vaksin harus memiliki jumlah dosis bulat lebih dari 0.'] };
  }
  if (requestedDoses > FACILITY_ORDER_LIMITS.maxPerVaccineDoses) {
    return {
      error: [
        422,
        'ERR_DOMAIN_VALIDATION',
        `Jumlah pesanan per jenis vaksin maksimal ${FACILITY_ORDER_LIMITS.maxPerVaccineDoses.toLocaleString('id-ID')} dosis.`
      ]
    };
  }
  if (!Number.isInteger(physicalStockDoses) || physicalStockDoses < 0 || physicalStockDoses > FACILITY_ORDER_LIMITS.maxPhysicalStockDoses) {
    return {
      error: [
        400,
        'ERR_BAD_REQUEST',
        `Sisa stok fisik harus berupa bilangan bulat 0 s.d. ${FACILITY_ORDER_LIMITS.maxPhysicalStockDoses.toLocaleString('id-ID')} dosis.`
      ]
    };
  }
  if (!allowedReasons.includes(needReason)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Alasan kebutuhan vaksin wajib dipilih.'] };
  }
  const vax = db.prepare('SELECT id, name FROM vaccines WHERE id = ? AND is_active = 1').get(vaccineId);
  if (!vax) {
    return { error: [404, 'ERR_NOT_FOUND', `Jenis vaksin #${vaccineId} tidak ditemukan.`] };
  }

  return {
    vaccineId,
    vaxName: vax.name,
    requestedDoses,
    physicalStockDoses,
    needReason,
    hasExplicitPhysicalStock: item.physical_stock_doses !== undefined,
    hasExplicitNeedReason: item.need_reason !== undefined
  };
}

function hasRequisitionLineConflict(current, parsed) {
  const stockConflict =
    parsed.hasExplicitPhysicalStock &&
    current.hasExplicitPhysicalStock &&
    current.physical_stock_doses !== parsed.physicalStockDoses;
  const reasonConflict =
    parsed.hasExplicitNeedReason &&
    current.hasExplicitNeedReason &&
    current.need_reason !== parsed.needReason;
  return stockConflict || reasonConflict;
}

function mergeRequisitionLine(mergedItems, parsed) {
  const current = mergedItems.get(parsed.vaccineId);
  if (!current) {
    mergedItems.set(parsed.vaccineId, {
      requested_doses: parsed.requestedDoses,
      physical_stock_doses: parsed.physicalStockDoses,
      need_reason: parsed.needReason,
      hasExplicitPhysicalStock: parsed.hasExplicitPhysicalStock,
      hasExplicitNeedReason: parsed.hasExplicitNeedReason
    });
    return null;
  }

  if (hasRequisitionLineConflict(current, parsed)) {
    return [
      400,
      'ERR_BAD_REQUEST',
      `Data stok fisik atau alasan kebutuhan untuk vaksin ${parsed.vaxName} tidak konsisten antar baris.`
    ];
  }

  const nextVaxDoses = current.requested_doses + parsed.requestedDoses;
  if (nextVaxDoses > FACILITY_ORDER_LIMITS.maxPerVaccineDoses) {
    return [
      422,
      'ERR_DOMAIN_VALIDATION',
      `Total pesanan untuk ${parsed.vaxName} maksimal ${FACILITY_ORDER_LIMITS.maxPerVaccineDoses.toLocaleString('id-ID')} dosis.`
    ];
  }

  mergedItems.set(parsed.vaccineId, {
    requested_doses: nextVaxDoses,
    physical_stock_doses: parsed.hasExplicitPhysicalStock ? parsed.physicalStockDoses : current.physical_stock_doses,
    need_reason: parsed.hasExplicitNeedReason ? parsed.needReason : current.need_reason,
    hasExplicitPhysicalStock: current.hasExplicitPhysicalStock || parsed.hasExplicitPhysicalStock,
    hasExplicitNeedReason: current.hasExplicitNeedReason || parsed.hasExplicitNeedReason
  });
  return null;
}

function validateTotalRequisitionDoses(mergedItems, maxOrderDoses) {
  let totalDoses = 0;
  for (const entry of mergedItems.values()) {
    totalDoses += entry.requested_doses;
  }
  if (totalDoses > maxOrderDoses) {
    return [
      422,
      'ERR_DOMAIN_VALIDATION',
      `Total pesanan Puskesmas (${totalDoses.toLocaleString('id-ID')} dosis) melebihi batas maksimal ${maxOrderDoses.toLocaleString('id-ID')} dosis per pesanan.`
    ];
  }
  return null;
}

function mergeAndValidateReqItems(rawItems, maxOrderDoses = FACILITY_ORDER_LIMITS.defaultMaxOrderDoses) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Keranjang pesanan masih kosong. Pilih minimal satu jenis vaksin.'] };
  }

  const allowedReasons = ['Imunisasi Rutin', 'Crash Program', 'Stok Menipis'];
  const mergedItems = new Map();

  for (const item of rawItems) {
    const parsed = parseRequisitionItemLine(item, allowedReasons);
    if (parsed.error) return { error: parsed.error };

    const mergeError = mergeRequisitionLine(mergedItems, parsed);
    if (mergeError) return { error: mergeError };
  }

  const totalError = validateTotalRequisitionDoses(mergedItems, maxOrderDoses);
  if (totalError) return { error: totalError };

  return { mergedItems };
}

function createRequisition(req, res) {
  const user = req.user;
  const body = req.body || {};

  const facilityRes = resolveFacilityForRequisition(user, body);
  if (facilityRes.error) {
    return sendError(res, ...facilityRes.error);
  }
  const { facility } = facilityRes;

  const todayIso = getLocalTodayIso();
  const metaRes = validateRequisitionMetadata(user, body, facility, todayIso);
  if (metaRes.error) {
    return sendError(res, ...metaRes.error);
  }
  const {
    urgency,
    notes,
    requesterName,
    requesterPhone,
    neededDate,
    targetWarehouse,
    replacementForId
  } = metaRes;

  const maxOrderDoses = Number(facility.max_order_doses || FACILITY_ORDER_LIMITS.defaultMaxOrderDoses);
  const itemsRes = mergeAndValidateReqItems(body.items, maxOrderDoses);
  if (itemsRes.error) {
    return sendError(res, ...itemsRes.error);
  }
  const { mergedItems } = itemsRes;

  let createdOrder;
  let createdNotifs = [];

  db.transaction(() => {
    const orderNumber = generateNextCode('ORD');
    const info = db
      .prepare(`
        INSERT INTO requisitions (
          order_number, facility_id, region_id, warehouse_id, requested_by_user_id,
          requester_name, requester_phone, needed_date,
          urgency, status, notes, replacement_for_order_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'menunggu_persetujuan', ?, ?)
      `)
      .run(
        orderNumber,
        facility.id,
        facility.region_id,
        targetWarehouse.id,
        user.id,
        requesterName,
        requesterPhone,
        neededDate,
        urgency,
        notes || null,
        replacementForId
      );

    const reqId = info.lastInsertRowid;
    const insertItem = db.prepare(`
      INSERT INTO requisition_items (
        requisition_id, vaccine_id, requested_doses, physical_stock_doses,
        need_reason, approved_doses, allocated_doses
      )
      VALUES (?, ?, ?, ?, ?, NULL, 0)
    `);
    for (const [vaccineId, line] of mergedItems.entries()) {
      insertItem.run(
        reqId,
        vaccineId,
        line.requested_doses,
        line.physical_stock_doses,
        line.need_reason
      );
    }

    const row = db
      .prepare(`
        SELECT r.*, f.name AS facility_name, f.code AS facility_code, reg.region_name,
               w.name AS warehouse_name, w.code AS warehouse_code, u.name AS requested_by_name
        FROM requisitions r
        JOIN facilities f ON r.facility_id = f.id
        JOIN regions reg ON r.region_id = reg.id
        JOIN warehouses w ON r.warehouse_id = w.id
        JOIN users u ON r.requested_by_user_id = u.id
        WHERE r.id = ?
      `)
      .get(reqId);
    [createdOrder] = hydrateRequisitions([row]);

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    createdNotifs = createNotificationsForUsers(dinkesIds, {
      region_id: facility.region_id,
      category: 'pesanan_baru',
      severity: urgency === 'mendesak' ? 'peringatan' : 'info',
      title: `Pesanan Baru ${orderNumber} (${facility.name})`,
      message: `${facility.name} mengajukan pesanan ${createdOrder.items.length} jenis vaksin (${createdOrder.total_requested_doses} dosis).`,
      reference_type: 'requisition',
      reference_id: reqId
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'puskesmas' && u.facility_id === facility.id),
    { type: 'requisition_created', requisition: createdOrder }
  );

  return sendSuccess(
    res,
    201,
    `Pesanan nomor ${createdOrder.order_number} berhasil dikirim ke Admin Dinas Kesehatan untuk diperiksa.`,
    createdOrder
  );
}

function getHydratedRequisitionRowById(id) {
  const row = db
    .prepare(`
      SELECT r.*, f.name AS facility_name, f.code AS facility_code, reg.region_name,
             w.name AS warehouse_name, w.code AS warehouse_code, u.name AS requested_by_name,
             rev.name AS reviewed_by_name
      FROM requisitions r
      JOIN facilities f ON r.facility_id = f.id
      JOIN regions reg ON r.region_id = reg.id
      JOIN warehouses w ON r.warehouse_id = w.id
      JOIN users u ON r.requested_by_user_id = u.id
      LEFT JOIN users rev ON r.reviewed_by_user_id = rev.id
      WHERE r.id = ?
    `)
    .get(id);
  const [hydrated] = hydrateRequisitions([row]);
  return hydrated;
}

function executeRejectRequisition(req, res, id, reqRow, reason) {
  let updatedOrder;
  let createdNotifs = [];
  db.transaction(() => {
    db.prepare(`
      UPDATE requisitions
      SET status = 'ditolak',
          reviewed_by_user_id = ?,
          reviewed_at = CURRENT_TIMESTAMP,
          rejection_reason = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(req.user.id, reason, id);

    updatedOrder = getHydratedRequisitionRowById(id);

    const puskesmasIds = getApprovedUserIdsByFilter({
      roles: ['puskesmas'],
      facilityId: reqRow.facility_id
    });
    createdNotifs = createNotificationsForUsers(puskesmasIds, {
      region_id: reqRow.region_id,
      category: 'persetujuan_pesanan',
      severity: 'peringatan',
      title: `Pesanan ${reqRow.order_number} Ditolak`,
      message: `Pesanan Anda ditolak oleh Dinas Kesehatan. Alasan: ${reason}`,
      reference_type: 'requisition',
      reference_id: id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'puskesmas' && u.facility_id === reqRow.facility_id),
    { type: 'requisition_updated', requisition: updatedOrder }
  );

  return sendSuccess(res, 200, `Pesanan ${reqRow.order_number} berhasil ditolak.`, updatedOrder);
}

function applySingleApprovalOverride(oi, itemMap, overrides) {
  if (!oi || typeof oi !== 'object' || Array.isArray(oi)) {
    return [400, 'ERR_BAD_REQUEST', 'Format item persetujuan tidak valid.'];
  }
  const itemId = parseStrictPositiveInt(oi.item_id);
  const approvedDoses = parseStrictPositiveInt(oi.approved_doses);
  if (!Number.isInteger(itemId) || !Number.isInteger(approvedDoses)) {
    return [400, 'ERR_BAD_REQUEST', 'Jumlah dosis yang disetujui harus berupa bilangan bulat lebih dari 0.'];
  }
  const targetItem = itemMap.get(itemId);
  if (!targetItem || overrides.has(itemId)) {
    return [400, 'ERR_BAD_REQUEST', `Item pesanan #${itemId} tidak valid atau duplikat.`];
  }
  if (approvedDoses > targetItem.requested_doses || approvedDoses > FACILITY_ORDER_LIMITS.maxPerVaccineDoses) {
    return [
      422,
      'ERR_DOMAIN_VALIDATION',
      `Jumlah disetujui tidak boleh melebihi jumlah diminta (${targetItem.requested_doses} dosis) atau batas ${FACILITY_ORDER_LIMITS.maxPerVaccineDoses.toLocaleString('id-ID')} dosis per vaksin.`
    ];
  }
  overrides.set(itemId, approvedDoses);
  return null;
}

function validateTotalApprovedDoses(existingItems, overrides, facilityMaxOrder) {
  let totalApproved = 0;
  for (const item of existingItems) {
    totalApproved += overrides.has(item.id) ? overrides.get(item.id) : item.requested_doses;
  }
  if (totalApproved > facilityMaxOrder) {
    return [
      422,
      'ERR_DOMAIN_VALIDATION',
      `Total dosis disetujui (${totalApproved.toLocaleString('id-ID')} dosis) melebihi batas pesanan Puskesmas (${facilityMaxOrder.toLocaleString('id-ID')} dosis).`
    ];
  }
  return null;
}

function parseApprovalOverrides(approvedItems, existingItems, facilityMaxOrder) {
  const itemMap = new Map(existingItems.map((it) => [it.id, it]));
  const overrides = new Map();

  if (approvedItems !== undefined && !Array.isArray(approvedItems)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Daftar penyesuaian dosis tidak valid.'], overrides: null };
  }
  for (const oi of approvedItems || []) {
    const itemError = applySingleApprovalOverride(oi, itemMap, overrides);
    if (itemError) {
      return { error: itemError, overrides: null };
    }
  }

  const totalError = validateTotalApprovedDoses(existingItems, overrides, facilityMaxOrder);
  if (totalError) {
    return { error: totalError, overrides: null };
  }
  return { error: null, overrides };
}

function executeApproveRequisition(req, res, id, reqRow, body) {
  const existingItems = db
    .prepare('SELECT * FROM requisition_items WHERE requisition_id = ?')
    .all(id);
  const facRow = db.prepare('SELECT max_order_doses FROM facilities WHERE id = ?').get(reqRow.facility_id);
  const facilityMaxOrder = Number(facRow?.max_order_doses || FACILITY_ORDER_LIMITS.defaultMaxOrderDoses);
  const { error: overrideErr, overrides } = parseApprovalOverrides(body.approved_items, existingItems, facilityMaxOrder);
  if (overrideErr) {
    return sendError(res, ...overrideErr);
  }

  let updatedOrder;
  let createdNotifs = [];

  db.transaction(() => {
    const updateItemStmt = db.prepare('UPDATE requisition_items SET approved_doses = ? WHERE id = ?');
    for (const item of existingItems) {
      const qty = overrides.has(item.id) ? overrides.get(item.id) : item.requested_doses;
      updateItemStmt.run(qty, item.id);
    }

    db.prepare(`
      UPDATE requisitions
      SET status = 'disetujui_dinkes',
          reviewed_by_user_id = ?,
          reviewed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(req.user.id, id);

    updatedOrder = getHydratedRequisitionRowById(id);

    const puskesmasIds = getApprovedUserIdsByFilter({
      roles: ['puskesmas'],
      facilityId: reqRow.facility_id
    });
    const gudangIds = getApprovedUserIdsByFilter({
      roles: ['gudang'],
      warehouseId: reqRow.warehouse_id
    });

    const pkmNotifs = createNotificationsForUsers(puskesmasIds, {
      region_id: reqRow.region_id,
      category: 'persetujuan_pesanan',
      severity: 'sukses',
      title: `Pesanan ${reqRow.order_number} Disetujui`,
      message: `Pesanan Anda telah disetujui Dinas Kesehatan dan sedang disiapkan oleh ${reqRow.warehouse_name}.`,
      reference_type: 'requisition',
      reference_id: id
    });
    const gdgNotifs = createNotificationsForUsers(gudangIds, {
      region_id: reqRow.region_id,
      category: 'persetujuan_pesanan',
      severity: 'info',
      title: `Pesanan Siap Dikemas: ${reqRow.order_number}`,
      message: `Pesanan dari ${reqRow.facility_name} telah disetujui Dinas Kesehatan. Silakan kemas ke kotak pendingin dan kirimkan.`,
      reference_type: 'requisition',
      reference_id: id
    });
    createdNotifs = [...pkmNotifs, ...gdgNotifs];
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'puskesmas' && u.facility_id === reqRow.facility_id) ||
      (u.role === 'gudang' && u.warehouse_id === reqRow.warehouse_id),
    { type: 'requisition_updated', requisition: updatedOrder }
  );

  return sendSuccess(
    res,
    200,
    `Pesanan ${reqRow.order_number} berhasil disetujui dan diteruskan ke ${reqRow.warehouse_name}.`,
    updatedOrder
  );
}

function reviewRequisition(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pesanan tidak valid.');
  }

  const reqRow = db
    .prepare(`
      SELECT r.*, f.name AS facility_name, w.name AS warehouse_name
      FROM requisitions r
      JOIN facilities f ON r.facility_id = f.id
      JOIN warehouses w ON r.warehouse_id = w.id
      WHERE r.id = ?
    `)
    .get(id);

  if (!reqRow) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan vaksin tidak ditemukan.');
  }

  if (reqRow.status !== 'menunggu_persetujuan') {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      `Pesanan ${reqRow.order_number} sudah diproses sebelumnya (status: ${reqRow.status}).`
    );
  }

  const body = req.body || {};
  const decision = typeof body.decision === 'string' ? body.decision.trim().toLowerCase() : '';
  if (!['approve', 'reject'].includes(decision)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Keputusan persetujuan tidak valid.');
  }

  if (decision === 'reject') {
    const reason = typeof body.rejection_reason === 'string' ? body.rejection_reason.trim() : '';
    if (!reason) {
      return sendError(
        res,
        400,
        'ERR_BAD_REQUEST',
        'Alasan penolakan wajib diisi saat menolak pesanan.'
      );
    }
    return executeRejectRequisition(req, res, id, reqRow, reason);
  }

  return executeApproveRequisition(req, res, id, reqRow, body);
}

function computeFefoPlanForRequisition(reqRow) {
  const items = db
    .prepare(`
      SELECT ri.*, v.name AS vaccine_name, v.sku_code, v.min_temp_c, v.max_temp_c
      FROM requisition_items ri
      JOIN vaccines v ON ri.vaccine_id = v.id
      WHERE ri.requisition_id = ?
      ORDER BY ri.id ASC
    `)
    .all(reqRow.id);

  const todayIso = getLocalTodayIso();
  const planItems = [];
  const shortages = [];

  for (const item of items) {
    const needed = item.approved_doses || item.requested_doses;
    const batches = db
      .prepare(`
        SELECT b.*
        FROM batches b
        WHERE b.warehouse_id = ? AND b.vaccine_id = ?
        ORDER BY b.expiry_date ASC, b.id ASC
      `)
      .all(reqRow.warehouse_id, item.vaccine_id);

    const quarantinedBatches = batches.filter((b) => b.status === 'terkarantina');
    const expiredBatches = batches.filter((b) => b.status !== 'terkarantina' && b.available_quantity > 0 && isBatchExpired(b, todayIso));
    const availableBatches = batches.filter(
      (b) => b.status === 'tersedia' && b.available_quantity > 0 && !isBatchExpired(b, todayIso)
    );

    let remaining = needed;
    const allocations = [];
    for (const batch of availableBatches) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.available_quantity);
      allocations.push({
        requisition_item_id: item.id,
        vaccine_id: item.vaccine_id,
        vaccine_name: item.vaccine_name,
        batch_id: batch.id,
        batch_code: batch.batch_code,
        expiry_date: batch.expiry_date,
        storage_location: batch.storage_location,
        available_before: batch.available_quantity,
        quantity_doses: take,
        min_temp_c: item.min_temp_c,
        max_temp_c: item.max_temp_c
      });
      remaining -= take;
    }

    if (remaining > 0) {
      shortages.push({
        vaccine_name: item.vaccine_name,
        needed,
        available: needed - remaining,
        shortage: remaining
      });
    }

    planItems.push({
      requisition_item_id: item.id,
      vaccine_id: item.vaccine_id,
      vaccine_name: item.vaccine_name,
      min_temp_c: item.min_temp_c,
      max_temp_c: item.max_temp_c,
      needed_doses: needed,
      allocations,
      quarantined_skipped: quarantinedBatches.map((qb) => ({
        batch_id: qb.id,
        batch_code: qb.batch_code,
        expiry_date: qb.expiry_date,
        quantity: qb.available_quantity
      })),
      expired_skipped: expiredBatches.map((eb) => ({
        batch_id: eb.id,
        batch_code: eb.batch_code,
        expiry_date: eb.expiry_date,
        quantity: eb.available_quantity
      }))
    });
  }

  return { planItems, shortages };
}

function fefoPreview(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pesanan tidak valid.');
  }
  const reqRow = db.prepare('SELECT * FROM requisitions WHERE id = ?').get(id);
  if (!reqRow) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pesanan vaksin tidak ditemukan.');
  }
  if (!canAccessRequisition(req.user, reqRow)) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses ke pesanan gudang wilayah lain.');
  }
  if (reqRow.status !== 'disetujui_dinkes') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Pesanan ini belum disetujui atau sudah selesai dikemas.');
  }

  const { planItems, shortages } = computeFefoPlanForRequisition(reqRow);
  if (shortages.length > 0) {
    const summary = shortages.map((s) => `${s.vaccine_name} (kurang ${s.shortage} dosis)`).join(', ');
    return sendError(
      res,
      422,
      'ERR_INSUFFICIENT_STOCK',
      `Stok vaksin siap pakai di gudang tidak mencukupi (batch terkarantina dikecualikan): ${summary}.`,
      { data: { plan_items: planItems, shortages } }
    );
  }

  const availableBoxes = db
    .prepare(`
      SELECT cb.*,
        (SELECT COUNT(*) FROM box_items bi WHERE bi.box_id = cb.id AND bi.status = 'di_dalam_kotak') AS active_item_count
      FROM cold_boxes cb
      WHERE cb.warehouse_id = ? AND cb.custody_type = 'warehouse'
        AND cb.box_category = 'transit_puskesmas'
        AND cb.active_shipment_id IS NULL
        AND cb.health_status = 'normal'
        AND NOT EXISTS (
          SELECT 1 FROM box_items bi
          WHERE bi.box_id = cb.id AND bi.status = 'di_dalam_kotak'
        )
      ORDER BY cb.id ASC
    `)
    .all(reqRow.warehouse_id);

  const scheduledShipment = db
    .prepare("SELECT * FROM shipments WHERE requisition_id = ? AND status = 'siap_kirim' ORDER BY id DESC LIMIT 1")
    .get(reqRow.id) || null;

  return sendSuccess(res, 200, 'Rencana pemilihan batch (kedaluwarsa terdekat didahulukan) berhasil dibuat.', {
    requisition_id: reqRow.id,
    order_number: reqRow.order_number,
    warehouse_id: reqRow.warehouse_id,
    plan_items: planItems,
    available_boxes: availableBoxes,
    scheduled_shipment: scheduledShipment
  });
}

function resolveUniqueDeliveryNote(rawNoteNo, existingScheduled) {
  const deliveryNoteNumber = rawNoteNo || existingScheduled?.delivery_note_number || generateNextCode('SJ');
  const dupSj = existingScheduled
    ? db
        .prepare('SELECT id FROM shipments WHERE UPPER(delivery_note_number) = ? AND id != ?')
        .get(deliveryNoteNumber, existingScheduled.id)
    : db
        .prepare('SELECT id FROM shipments WHERE UPPER(delivery_note_number) = ?')
        .get(deliveryNoteNumber);
  if (dupSj) {
    throw new AppError(409, 'ERR_CONFLICT', `Nomor Surat Jalan '${deliveryNoteNumber}' sudah digunakan.`);
  }
  return deliveryNoteNumber;
}

function validateDispatchBox(boxAlloc, seenBoxIds, reqRow) {
  if (!boxAlloc || typeof boxAlloc !== 'object' || typeof boxAlloc.box_id === 'boolean') {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Format alokasi kotak pendingin tidak valid.');
  }
  const boxId = Number(boxAlloc.box_id);
  if (!Number.isInteger(boxId) || boxId <= 0) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Kotak pendingin wajib dipilih untuk setiap paket.');
  }
  if (seenBoxIds.has(boxId)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Kotak pendingin yang sama tidak boleh dicantumkan dua kali.');
  }
  seenBoxIds.add(boxId);

  const box = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(boxId);
  if (!box) {
    throw new AppError(404, 'ERR_NOT_FOUND', `Kotak pendingin #${boxId} tidak ditemukan.`);
  }
  if (box.warehouse_id !== reqRow.warehouse_id) {
    throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', `Kotak ${box.box_code} bukan milik ${reqRow.warehouse_name}.`);
  }
  if (box.box_category !== 'transit_puskesmas') {
    throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Unit ${box.box_code} bukan kotak transit Puskesmas dan tidak dapat dikirim.`);
  }
  assertBoxHealthyForPacking(box);
  if (box.custody_type !== 'warehouse' || box.active_shipment_id !== null) {
    throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Kotak ${box.box_code} sedang digunakan pada pengiriman lain.`);
  }
  if (!Array.isArray(boxAlloc.items) || boxAlloc.items.length === 0) {
    throw new AppError(400, 'ERR_BAD_REQUEST', `Kotak ${box.box_code} belum diisi jenis vaksin apa pun.`);
  }

  const existingBoxItems = getActiveBoxItems(box.id);
  if (existingBoxItems.length > 0) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kotak ${box.box_code} masih berisi stok vaksin gudang lain yang belum dialokasikan. Gunakan kotak transit yang kosong.`
    );
  }
  return { box, existingBoxItems };
}

function fetchAndValidateDispatchBatch(batchId, reqRow, reqItem, todayIso) {
  const batch = db
    .prepare(`
      SELECT b.*, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
      FROM batches b
      JOIN vaccines v ON b.vaccine_id = v.id
      WHERE b.id = ?
    `)
    .get(batchId);

  if (!batch) {
    throw new AppError(404, 'ERR_NOT_FOUND', `Batch #${batchId} tidak ditemukan.`);
  }
  if (batch.warehouse_id !== reqRow.warehouse_id) {
    throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', `Batch ${batch.batch_code} bukan milik ${reqRow.warehouse_name}.`);
  }
  if (batch.status === 'terkarantina') {
    throw new AppError(
      422,
      'ERR_QUARANTINED_BATCH_BLOCKED',
      `Batch ${batch.batch_code} berstatus Terkarantina dan dilarang dikirimkan.`
    );
  }
  if (isBatchExpired(batch, todayIso)) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Batch ${batch.batch_code} sudah kedaluwarsa (${batch.expiry_date}) dan dilarang dikirimkan.`
    );
  }
  if (batch.status !== 'tersedia') {
    throw new AppError(422, 'ERR_DOMAIN_VALIDATION', `Batch ${batch.batch_code} tidak berstatus tersedia.`);
  }
  if (batch.vaccine_id !== reqItem.vaccine_id) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Batch ${batch.batch_code} (${batch.vaccine_name}) tidak sesuai dengan pesanan ${reqItem.vaccine_name}.`
    );
  }
  return batch;
}

function validateDispatchItemLine(line, reqRow, reqItemMap, todayIso) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Rincian alokasi item kotak tidak valid.');
  }
  const reqItemId = parseStrictPositiveInt(line.requisition_item_id);
  const batchId = parseStrictPositiveInt(line.batch_id);
  const qty = parseStrictPositiveInt(line.quantity_doses);

  if (!Number.isInteger(reqItemId) || !Number.isInteger(batchId) || !Number.isInteger(qty)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Rincian alokasi item kotak harus memiliki batch dan jumlah dosis bulat (> 0).');
  }

  const reqItem = reqItemMap.get(reqItemId);
  if (!reqItem) {
    throw new AppError(400, 'ERR_BAD_REQUEST', `Item pesanan #${reqItemId} tidak termasuk dalam pesanan ${reqRow.order_number}.`);
  }

  const batch = fetchAndValidateDispatchBatch(batchId, reqRow, reqItem, todayIso);
  return { reqItem, batch, qty };
}

function buildVerifiedBoxPacks(boxAllocations, reqRow, reqItemMap, todayIso) {
  const seenBoxIds = new Set();
  const totalAllocatedPerReqItem = new Map();
  const totalAllocatedPerBatch = new Map();
  const usedBatchIdsByVaccine = new Map();
  const verifiedBoxPacks = [];

  for (const boxAlloc of boxAllocations) {
    const { box, existingBoxItems } = validateDispatchBox(boxAlloc, seenBoxIds, reqRow);
    const packItems = [];

    for (const line of boxAlloc.items) {
      const packItem = validateDispatchItemLine(line, reqRow, reqItemMap, todayIso);
      const { reqItem, batch, qty } = packItem;

      totalAllocatedPerReqItem.set(reqItem.id, (totalAllocatedPerReqItem.get(reqItem.id) || 0) + qty);
      totalAllocatedPerBatch.set(batch.id, (totalAllocatedPerBatch.get(batch.id) || 0) + qty);

      if (!usedBatchIdsByVaccine.has(batch.vaccine_id)) {
        usedBatchIdsByVaccine.set(batch.vaccine_id, new Map());
      }
      const vMap = usedBatchIdsByVaccine.get(batch.vaccine_id);
      vMap.set(batch.id, (vMap.get(batch.id) || 0) + qty);

      packItems.push(packItem);
    }

    const boxIncomingDoses = packItems.reduce((sum, p) => sum + p.qty, 0);
    assertBoxCapacityNotExceeded(box, 0, boxIncomingDoses);

    const { min_safe_temp_c, max_safe_temp_c } = validateVaccinesCompatibility(
      existingBoxItems,
      packItems.map((p) => p.batch)
    );

    verifiedBoxPacks.push({
      box,
      packItems,
      min_safe_temp_c,
      max_safe_temp_c,
      existingItemsCount: existingBoxItems.length
    });
  }

  return { verifiedBoxPacks, totalAllocatedPerReqItem, totalAllocatedPerBatch, usedBatchIdsByVaccine };
}

function assertExactReqItemAllocations(reqItems, totalAllocatedPerReqItem) {
  for (const reqItem of reqItems) {
    const targetQty = reqItem.approved_doses || reqItem.requested_doses;
    const gotQty = totalAllocatedPerReqItem.get(reqItem.id) || 0;
    if (gotQty !== targetQty) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Jumlah ${reqItem.vaccine_name} yang dikemas (${gotQty} dosis) harus tepat sama dengan jumlah yang disetujui (${targetQty} dosis).`
      );
    }
  }
}

function assertBatchStockSufficient(totalAllocatedPerBatch) {
  const getBatchStmt = db.prepare('SELECT id, batch_code, available_quantity FROM batches WHERE id = ?');
  for (const [batchId, requestedQty] of totalAllocatedPerBatch.entries()) {
    const b = getBatchStmt.get(batchId);
    if (requestedQty > b.available_quantity) {
      throw new AppError(
        422,
        'ERR_INSUFFICIENT_STOCK',
        `Stok batch ${b.batch_code} tidak mencukupi (tersedia ${b.available_quantity} dosis, diminta ${requestedQty} dosis).`
      );
    }
  }
}

function assertVaccineFefoOrder(warehouseId, vaccineId, usedMap, todayIso) {
  const orderedBatches = db
    .prepare(`
      SELECT id, batch_code, expiry_date, available_quantity
      FROM batches
      WHERE warehouse_id = ? AND vaccine_id = ? AND status = 'tersedia' AND available_quantity > 0
      ORDER BY expiry_date ASC, id ASC
    `)
    .all(warehouseId, vaccineId)
    .filter((b) => !isBatchExpired(b, todayIso));

  let maxUsedExpiry = null;
  let maxUsedIdAtMaxExpiry = 0;
  for (const b of orderedBatches) {
    if (!usedMap.has(b.id)) continue;
    if (!maxUsedExpiry || b.expiry_date > maxUsedExpiry || (b.expiry_date === maxUsedExpiry && b.id > maxUsedIdAtMaxExpiry)) {
      maxUsedExpiry = b.expiry_date;
      maxUsedIdAtMaxExpiry = b.id;
    }
  }
  if (!maxUsedExpiry) return;

  for (const b of orderedBatches) {
    const isEarlier =
      b.expiry_date < maxUsedExpiry ||
      (b.expiry_date === maxUsedExpiry && b.id < maxUsedIdAtMaxExpiry);
    if (!isEarlier) continue;
    const usedFromEarlier = usedMap.get(b.id) || 0;
    if (b.available_quantity - usedFromEarlier > 0) {
      throw new AppError(
        422,
        'ERR_FEFO_VIOLATION',
        `Pelanggaran urutan kedaluwarsa: Batch ${b.batch_code} (kedaluwarsa ${b.expiry_date}) harus dihabiskan terlebih dahulu sebelum mengambil batch berikutnya.`
      );
    }
  }
}

function assertStrictFefoOrder(usedBatchIdsByVaccine, warehouseId, todayIso) {
  for (const [vaccineId, usedMap] of usedBatchIdsByVaccine.entries()) {
    assertVaccineFefoOrder(warehouseId, vaccineId, usedMap, todayIso);
  }
}

function upsertDispatchShipment(existingScheduled, reqRow, dispatchMeta, userId) {
  const { deliveryNoteNumber, courierName, vehiclePlate, driverPhone, etaDate } = dispatchMeta;
  if (existingScheduled) {
    db.prepare(`
      UPDATE shipments
      SET delivery_note_number = ?,
          courier_name = ?,
          vehicle_plate = ?,
          driver_phone = ?,
          status = 'dalam_perjalanan',
          dispatched_at = CURRENT_TIMESTAMP,
          eta_date = ?
      WHERE id = ?
    `).run(
      deliveryNoteNumber,
      courierName,
      vehiclePlate,
      driverPhone,
      etaDate,
      existingScheduled.id
    );
    db.prepare("UPDATE shipment_route_stops SET status = 'dalam_perjalanan' WHERE shipment_id = ?")
      .run(existingScheduled.id);
    return { shipmentId: existingScheduled.id, shipmentCode: existingScheduled.shipment_code };
  }

  const shipmentCode = generateNextCode('KRM');
  const shipInfo = db
    .prepare(`
      INSERT INTO shipments (
        shipment_code, delivery_note_number, shipment_type,
        po_id, requisition_id, region_id, manufacturer_id, warehouse_id, facility_id,
        courier_name, vehicle_plate, driver_phone, status, dispatched_at, eta_date, created_by_user_id
      ) VALUES (?, ?, 'gudang_ke_puskesmas', NULL, ?, ?, NULL, ?, ?, ?, ?, ?, 'dalam_perjalanan', CURRENT_TIMESTAMP, ?, ?)
    `)
    .run(
      shipmentCode,
      deliveryNoteNumber,
      reqRow.id,
      reqRow.region_id,
      reqRow.warehouse_id,
      reqRow.facility_id,
      courierName,
      vehiclePlate,
      driverPhone,
      etaDate,
      userId
    );
  const shipmentId = shipInfo.lastInsertRowid;

  const facRow = db.prepare('SELECT id, name, address FROM facilities WHERE id = ?').get(reqRow.facility_id);
  if (facRow) {
    db.prepare(`
      INSERT INTO shipment_route_stops (
        shipment_id, stop_order, facility_id, requisition_id, stop_name, stop_address,
        distance_km, eta_minutes_from_start, estimated_arrival_at, status
      ) VALUES (?, 1, ?, ?, ?, ?, 0, 0, NULL, 'dalam_perjalanan')
    `).run(shipmentId, facRow.id, reqRow.id, facRow.name, facRow.address || null);
  }
  return { shipmentId, shipmentCode };
}

function commitDispatchBoxPacks(verifiedBoxPacks, shipmentId, reqRow, userId) {
  const deductBatchStmt = db.prepare(`
    UPDATE batches
    SET available_quantity = available_quantity - ?,
        status = CASE WHEN (available_quantity - ?) <= 0 THEN 'habis' ELSE status END
    WHERE id = ? AND available_quantity >= ?
  `);
  const insertAllocStmt = db.prepare(`
    INSERT INTO requisition_allocations (requisition_item_id, batch_id, box_id, allocated_doses)
    VALUES (?, ?, ?, ?)
  `);
  const insertBoxItemStmt = db.prepare(`
    INSERT INTO box_items (box_id, batch_id, vaccine_id, quantity_doses, status, packed_by_user_id)
    VALUES (?, ?, ?, ?, 'di_dalam_kotak', ?)
  `);
  const insertShipBoxStmt = db.prepare('INSERT INTO shipment_boxes (shipment_id, box_id) VALUES (?, ?)');
  const updateBoxStmt = db.prepare(`
    UPDATE cold_boxes
    SET custody_type = 'in_transit',
        facility_id = ?,
        active_shipment_id = ?,
        current_temp_c = ?,
        min_safe_temp_c = ?,
        max_safe_temp_c = ?
    WHERE id = ?
  `);

  for (const vp of verifiedBoxPacks) {
    for (const item of vp.packItems) {
      const resUpd = deductBatchStmt.run(item.qty, item.qty, item.batch.id, item.qty);
      if (resUpd.changes === 0) {
        throw new AppError(422, 'ERR_INSUFFICIENT_STOCK', `Gagal memotong stok batch ${item.batch.batch_code}.`);
      }
      insertAllocStmt.run(item.reqItem.id, item.batch.id, vp.box.id, item.qty);
      insertBoxItemStmt.run(vp.box.id, item.batch.id, item.batch.vaccine_id, item.qty, userId);
    }
    insertShipBoxStmt.run(shipmentId, vp.box.id);
    const shouldInitTemp =
      vp.existingItemsCount === 0 &&
      vp.box.health_status === 'normal' &&
      (vp.box.current_temp_c < vp.min_safe_temp_c || vp.box.current_temp_c > vp.max_safe_temp_c);
    const nextBoxTemp = shouldInitTemp
      ? Number(((vp.min_safe_temp_c + vp.max_safe_temp_c) / 2).toFixed(1))
      : vp.box.current_temp_c;
    updateBoxStmt.run(reqRow.facility_id, shipmentId, nextBoxTemp, vp.min_safe_temp_c, vp.max_safe_temp_c, vp.box.id);
    recalculateBoxSafeRange(vp.box.id);
  }
}

function createDispatchNotifications(reqRow, shipmentCode, shipmentId, boxesLabel, courierName) {
  const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
  const puskesmasIds = getApprovedUserIdsByFilter({
    roles: ['puskesmas'],
    facilityId: reqRow.facility_id
  });
  return createNotificationsForUsers([...dinkesIds, ...puskesmasIds], {
    region_id: reqRow.region_id,
    category: 'pengiriman',
    severity: 'info',
    title: `Pengiriman Dikirim: ${shipmentCode} (${reqRow.order_number})`,
    message: `${reqRow.warehouse_name} telah mengirim kotak ${boxesLabel} menuju ${reqRow.facility_name} (Pengantar: ${courierName}).`,
    reference_type: 'shipment',
    reference_id: shipmentId
  });
}

function resolvePackableRequisition(user, rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'ID pesanan tidak valid.'], reqRow: null };
  }
  const reqRow = db
    .prepare(`
      SELECT r.*, f.name AS facility_name, w.name AS warehouse_name
      FROM requisitions r
      JOIN facilities f ON r.facility_id = f.id
      JOIN warehouses w ON r.warehouse_id = w.id
      WHERE r.id = ?
    `)
    .get(id);

  if (!reqRow) {
    return { error: [404, 'ERR_NOT_FOUND', 'Pesanan vaksin tidak ditemukan.'], reqRow: null };
  }
  if (user.role === 'gudang' && reqRow.warehouse_id !== user.warehouse_id) {
    return {
      error: [403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak memiliki akses untuk mengemas pesanan gudang wilayah lain.'],
      reqRow: null
    };
  }
  if (reqRow.status !== 'disetujui_dinkes') {
    return {
      error: [422, 'ERR_DOMAIN_VALIDATION', 'Hanya pesanan berstatus Disetujui Dinas yang dapat dikemas dan dikirim.'],
      reqRow: null
    };
  }
  return { error: null, reqRow };
}

function trimBodyField(body, key, uppercase = false) {
  if (typeof body[key] !== 'string') return '';
  const trimmed = body[key].trim();
  return uppercase ? trimmed.toUpperCase() : trimmed;
}

function hasScheduledEtaMatch(requisitionId, etaDate) {
  return Boolean(
    db.prepare("SELECT 1 FROM shipments WHERE requisition_id = ? AND status = 'siap_kirim' AND eta_date = ? LIMIT 1")
      .get(requisitionId, etaDate)
  );
}

function parseAndValidatePackDispatchInput(reqRow, rawBody, todayIso) {
  const body = rawBody ?? {};
  const courierName = trimBodyField(body, 'courier_name');
  const vehiclePlate = trimBodyField(body, 'vehicle_plate', true);
  const driverPhone = trimBodyField(body, 'driver_phone');
  const etaDate = trimBodyField(body, 'eta_date');
  const rawNoteNo = trimBodyField(body, 'delivery_note_number', true);

  if (!Array.isArray(body.box_allocations) || body.box_allocations.length === 0) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Daftar kotak pendingin dan isi vaksin wajib ditentukan.'], data: null };
  }
  if (!courierName || !vehiclePlate || !driverPhone || !isValidCalendarDate(etaDate)) {
    return {
      error: [
        400,
        'ERR_BAD_REQUEST',
        'Mohon lengkapi nama pengantar, pelat kendaraan, nomor telepon, dan tanggal perkiraan tiba yang valid (YYYY-MM-DD).'
      ],
      data: null
    };
  }
  if (courierName.length > 120 || vehiclePlate.length > 32 || !isValidIndonesianPhone(driverPhone, 7)) {
    return {
      error: [400, 'ERR_BAD_REQUEST', 'Format nama pengantar, pelat kendaraan, atau nomor telepon pengantar tidak valid.'],
      data: null
    };
  }
  if (etaDate < todayIso && !hasScheduledEtaMatch(reqRow.id, etaDate)) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Perkiraan tanggal tiba tidak boleh sebelum hari ini.'], data: null };
  }

  return {
    error: null,
    data: {
      boxAllocations: body.box_allocations,
      courierName,
      vehiclePlate,
      driverPhone,
      etaDate,
      rawNoteNo
    }
  };
}

function packAndDispatch(req, res) {
  const user = req.user;
  const { error: reqErr, reqRow } = resolvePackableRequisition(user, req.params.id);
  if (reqErr) {
    return sendError(res, ...reqErr);
  }

  const todayIso = getLocalTodayIso();
  const { error: inputErr, data: input } = parseAndValidatePackDispatchInput(reqRow, req.body, todayIso);
  if (inputErr) {
    return sendError(res, ...inputErr);
  }
  const { boxAllocations, courierName, vehiclePlate, driverPhone, etaDate, rawNoteNo } = input;

  let shipmentResult;
  let createdNotifs = [];

  db.transaction(() => {
    const existingScheduled = db
      .prepare("SELECT * FROM shipments WHERE requisition_id = ? AND status = 'siap_kirim' ORDER BY id DESC LIMIT 1")
      .get(reqRow.id);

    const deliveryNoteNumber = resolveUniqueDeliveryNote(rawNoteNo, existingScheduled);
    const reqItems = db
      .prepare(`
        SELECT ri.*, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c
        FROM requisition_items ri
        JOIN vaccines v ON ri.vaccine_id = v.id
        WHERE ri.requisition_id = ?
      `)
      .all(reqRow.id);
    const reqItemMap = new Map(reqItems.map((ri) => [ri.id, ri]));

    const {
      verifiedBoxPacks,
      totalAllocatedPerReqItem,
      totalAllocatedPerBatch,
      usedBatchIdsByVaccine
    } = buildVerifiedBoxPacks(boxAllocations, reqRow, reqItemMap, todayIso);

    assertExactReqItemAllocations(reqItems, totalAllocatedPerReqItem);
    assertBatchStockSufficient(totalAllocatedPerBatch);
    assertStrictFefoOrder(usedBatchIdsByVaccine, reqRow.warehouse_id, todayIso);

    const { shipmentId, shipmentCode } = upsertDispatchShipment(
      existingScheduled,
      reqRow,
      { deliveryNoteNumber, courierName, vehiclePlate, driverPhone, etaDate },
      user.id
    );
    commitDispatchBoxPacks(verifiedBoxPacks, shipmentId, reqRow, user.id);

    const updateReqItemStmt = db.prepare('UPDATE requisition_items SET allocated_doses = ? WHERE id = ?');
    for (const [reqItemId, qty] of totalAllocatedPerReqItem.entries()) {
      updateReqItemStmt.run(qty, reqItemId);
    }

    db.prepare(`
      UPDATE requisitions
      SET status = 'dalam_perjalanan', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(reqRow.id);

    shipmentResult = db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipmentId);
    const boxesLabel = verifiedBoxPacks.map((v) => v.box.box_code).join(', ');
    createdNotifs = createDispatchNotifications(reqRow, shipmentCode, shipmentId, boxesLabel, courierName);
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'gudang' && u.warehouse_id === reqRow.warehouse_id) ||
      (u.role === 'puskesmas' && u.facility_id === reqRow.facility_id),
    { type: 'shipment_dispatched', requisition_id: reqRow.id, shipment: shipmentResult }
  );

  return sendSuccess(
    res,
    201,
    `Pesanan ${reqRow.order_number} berhasil dikemas ke kotak pendingin dan dikirimkan (${shipmentResult.shipment_code}).`,
    shipmentResult
  );
}

module.exports = {
  getRequisitions,
  getRequisitionById,
  createRequisition,
  reviewRequisition,
  fefoPreview,
  packAndDispatch
};
