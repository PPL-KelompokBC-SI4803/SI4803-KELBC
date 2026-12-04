const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessBatch } = require('../services/scopeService');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const sseHub = require('../services/sseHub');

function getBatches(req, res) {
  const user = req.user;
  const { status, vaccine_id, warehouse_id, search, include_transit } = req.query || {};

  if (user.role === 'gudang' && warehouse_id && Number(warehouse_id) !== user.warehouse_id) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak dapat melihat stok gudang wilayah lain.'
    );
  }

  let sql = `
    SELECT
      b.*,
      v.sku_code, v.name AS vaccine_name, v.doses_per_vial, v.min_temp_c, v.max_temp_c,
      m.name AS manufacturer_name, m.code AS manufacturer_code,
      w.name AS warehouse_name, w.code AS warehouse_code,
      reg.region_name
    FROM batches b
    JOIN vaccines v ON b.vaccine_id = v.id
    JOIN manufacturers m ON b.manufacturer_id = m.id
    JOIN warehouses w ON b.warehouse_id = w.id
    JOIN regions reg ON b.region_id = reg.id
    WHERE 1 = 1
  `;
  const params = [];

  if (user.role === 'gudang') {
    sql += ' AND b.warehouse_id = ?';
    params.push(user.warehouse_id);
  } else if (warehouse_id) {
    sql += ' AND b.warehouse_id = ?';
    params.push(Number(warehouse_id));
  }

  if (include_transit !== 'true') {
    sql += " AND b.status != 'dalam_pengiriman_pabrik'";
  }

  if (status) {
    sql += ' AND b.status = ?';
    params.push(String(status).trim());
  }

  if (vaccine_id) {
    sql += ' AND b.vaccine_id = ?';
    params.push(Number(vaccine_id));
  }

  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    sql += ' AND (LOWER(b.batch_code) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(b.storage_location) LIKE ?)';
    params.push(q, q, q);
  }

  sql += ' ORDER BY b.expiry_date ASC, b.id ASC';

  const batches = db.prepare(sql).all(...params);
  const totalAvailableDoses = batches
    .filter((b) => b.status === 'tersedia')
    .reduce((sum, b) => sum + b.available_quantity, 0);

  return sendSuccess(res, 200, 'Daftar batch vaksin berhasil dimuat.', batches, {
    total_batches: batches.length,
    total_available_doses: totalAvailableDoses
  });
}

function getBatchById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID batch tidak valid.');
  }

  const batch = db
    .prepare(`
      SELECT
        b.*,
        v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c,
        m.name AS manufacturer_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        reg.region_name
      FROM batches b
      JOIN vaccines v ON b.vaccine_id = v.id
      JOIN manufacturers m ON b.manufacturer_id = m.id
      JOIN warehouses w ON b.warehouse_id = w.id
      JOIN regions reg ON b.region_id = reg.id
      WHERE b.id = ?
    `)
    .get(id);

  if (!batch) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Batch vaksin tidak ditemukan.');
  }

  if (!canAccessBatch(req.user, batch)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses ke batch milik gudang wilayah lain.'
    );
  }

  return sendSuccess(res, 200, 'Rincian batch vaksin berhasil dimuat.', batch);
}

function createInboundBatch(req, res) {
  const user = req.user;
  const body = req.body || {};

  const batchCode = typeof body.batch_code === 'string' ? body.batch_code.trim().toUpperCase() : '';
  const vaccineId = Number(body.vaccine_id);
  const hasRequestedWh =
    body.warehouse_id !== undefined && body.warehouse_id !== null && body.warehouse_id !== '';
  const requestedWarehouseId = hasRequestedWh && typeof body.warehouse_id !== 'boolean'
    ? Number(body.warehouse_id)
    : null;
  const quantity = Number(body.quantity);
  const expiryDate = typeof body.expiry_date === 'string' ? body.expiry_date.trim() : '';
  const rawArrivalTemp = body.arrival_temp_c;
  const hasArrivalTemp =
    rawArrivalTemp !== undefined &&
    rawArrivalTemp !== null &&
    rawArrivalTemp !== '' &&
    typeof rawArrivalTemp !== 'boolean';
  const arrivalTemp = hasArrivalTemp ? Number(rawArrivalTemp) : NaN;
  const storageLocation = typeof body.storage_location === 'string' ? body.storage_location.trim() : '';

  if (user.role === 'gudang' && hasRequestedWh) {
    if (!Number.isInteger(requestedWarehouseId) || requestedWarehouseId <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID gudang tidak valid.');
    }
    if (requestedWarehouseId !== user.warehouse_id) {
      return sendError(
        res,
        403,
        'ERR_FORBIDDEN_SCOPE',
        'Petugas Gudang hanya dapat mencatat vaksin masuk ke gudangnya sendiri.'
      );
    }
  }

  const targetWarehouseId = user.role === 'gudang' ? user.warehouse_id : requestedWarehouseId;

  if (!batchCode || !Number.isInteger(vaccineId) || !Number.isInteger(targetWarehouseId) || !expiryDate || !storageLocation) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Mohon lengkapi nomor batch, jenis vaksin, gudang, jumlah dosis, tanggal kedaluwarsa, suhu tiba, dan lokasi penyimpanan.'
    );
  }

  if (!Number.isInteger(quantity) || quantity <= 0) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Jumlah dosis harus berupa bilangan bulat lebih dari 0.'
    );
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || isNaN(Date.parse(expiryDate))) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Format tanggal kedaluwarsa tidak valid (gunakan format YYYY-MM-DD).'
    );
  }

  if (!Number.isFinite(arrivalTemp)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Suhu kedatangan harus berupa angka yang valid.'
    );
  }

  const vaccine = db.prepare('SELECT * FROM vaccines WHERE id = ?').get(vaccineId);
  if (!vaccine) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Jenis vaksin tidak ditemukan di katalog.');
  }

  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(targetWarehouseId);
  if (!warehouse) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Gudang tujuan tidak ditemukan.');
  }

  const manufacturerId = body.manufacturer_id ? Number(body.manufacturer_id) : vaccine.manufacturer_id;
  const manufacturer = db.prepare('SELECT id FROM manufacturers WHERE id = ?').get(manufacturerId);
  if (!manufacturer) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Produsen vaksin tidak ditemukan.');
  }

  if (arrivalTemp < vaccine.min_temp_c || arrivalTemp > vaccine.max_temp_c) {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      `Suhu tiba (${arrivalTemp}°C) di luar batas aman ${vaccine.name} (${vaccine.min_temp_c}°C s.d. ${vaccine.max_temp_c}°C). Batch tidak dapat dimasukkan ke stok siap pakai.`
    );
  }

  const duplicate = db
    .prepare('SELECT id FROM batches WHERE UPPER(batch_code) = ? AND warehouse_id = ?')
    .get(batchCode, warehouse.id);
  if (duplicate) {
    return sendError(
      res,
      409,
      'ERR_CONFLICT',
      `Nomor batch '${batchCode}' sudah terdaftar di ${warehouse.name}.`
    );
  }

  const info = db
    .prepare(`
      INSERT INTO batches (
        batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        source_po_id, initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?, 'tersedia')
    `)
    .run(
      batchCode,
      vaccine.id,
      manufacturer.id,
      warehouse.id,
      warehouse.region_id,
      quantity,
      quantity,
      expiryDate,
      arrivalTemp,
      storageLocation
    );

  const created = db
    .prepare(`
      SELECT
        b.*,
        v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c,
        m.name AS manufacturer_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        reg.region_name
      FROM batches b
      JOIN vaccines v ON b.vaccine_id = v.id
      JOIN manufacturers m ON b.manufacturer_id = m.id
      JOIN warehouses w ON b.warehouse_id = w.id
      JOIN regions reg ON b.region_id = reg.id
      WHERE b.id = ?
    `)
    .get(info.lastInsertRowid);

  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'gudang' && u.warehouse_id === warehouse.id),
    { type: 'batch_inbound_created', batch_id: created.id, warehouse_id: warehouse.id }
  );

  return sendSuccess(
    res,
    201,
    `Batch '${batchCode}' berhasil dicatat masuk ke ${warehouse.name}.`,
    created
  );
}

function resolveBatchQuarantine(req, res) {
  const user = req.user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID batch tidak valid.');
  }

  const batch = db
    .prepare(`
      SELECT
        b.*,
        v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c,
        m.name AS manufacturer_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        reg.region_name
      FROM batches b
      JOIN vaccines v ON b.vaccine_id = v.id
      JOIN manufacturers m ON b.manufacturer_id = m.id
      JOIN warehouses w ON b.warehouse_id = w.id
      JOIN regions reg ON b.region_id = reg.id
      WHERE b.id = ?
    `)
    .get(id);

  if (!batch) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Batch vaksin tidak ditemukan.');
  }

  if (!canAccessBatch(user, batch)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses menyelesaikan karantina batch milik gudang wilayah lain.'
    );
  }

  if (batch.status !== 'terkarantina') {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      `Batch ${batch.batch_code} tidak sedang dalam status terkarantina.`
    );
  }

  const body = req.body || {};
  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!['restore', 'dispose'].includes(action)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Tindakan penyelesaian karantina wajib dipilih (pulihkan stok atau musnahkan batch).'
    );
  }
  const storageLocation = typeof body.storage_location === 'string' ? body.storage_location.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

  let updatedBatch;
  let createdNotifs = [];

  db.transaction(() => {
    const linkedQuarBox = db
      .prepare(`
        SELECT cb.box_code
        FROM box_items bi
        JOIN cold_boxes cb ON bi.box_id = cb.id
        WHERE bi.batch_id = ? AND bi.status = 'terkarantina' AND cb.health_status = 'terkarantina'
        LIMIT 1
      `)
      .get(batch.id);
    if (linkedQuarBox) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Batch ${batch.batch_code} masih terikat pada kotak terkarantina ${linkedQuarBox.box_code}. Selesaikan karantina kotak tersebut terlebih dahulu.`
      );
    }

    if (action === 'restore') {

      const isTransitOrigin =
        batch.source_po_id &&
        batch.available_quantity === 0 &&
        (batch.storage_location || '').includes('Pengiriman Pabrik');
      const restoredQty = isTransitOrigin ? batch.initial_quantity : batch.available_quantity;
      const nextStatus = restoredQty > 0 ? 'tersedia' : 'habis';

      let nextLocation = storageLocation;
      if (!nextLocation) {
        const rawLoc = (batch.storage_location || '').trim();
        if (/^Area Karantina\s*[—-]\s*/i.test(rawLoc)) {
          const stripped = rawLoc.replace(/^Area Karantina\s*[—-]\s*/i, '').trim();
          nextLocation =
            stripped && !stripped.includes('Pengiriman Pabrik')
              ? stripped
              : 'Lemari Pendingin Utama';
        } else if (/^Area Karantina/i.test(rawLoc) || !rawLoc) {
          nextLocation = 'Lemari Pendingin Utama';
        } else {
          nextLocation = rawLoc;
        }
      }

      db.prepare('UPDATE batches SET status = ?, available_quantity = ?, storage_location = ? WHERE id = ?')
        .run(nextStatus, restoredQty, nextLocation, batch.id);
    } else {
      const disposedLocation =
        storageLocation || (notes ? `Dimusnahkan (${notes})` : 'Dimusnahkan (Bekas Karantina)');
      db.prepare("UPDATE batches SET status = 'rusak', available_quantity = 0, storage_location = ? WHERE id = ?")
        .run(disposedLocation, batch.id);
    }

    updatedBatch = db
      .prepare(`
        SELECT
          b.*,
          v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c,
          m.name AS manufacturer_name,
          w.name AS warehouse_name, w.code AS warehouse_code,
          reg.region_name
        FROM batches b
        JOIN vaccines v ON b.vaccine_id = v.id
        JOIN manufacturers m ON b.manufacturer_id = m.id
        JOIN warehouses w ON b.warehouse_id = w.id
        JOIN regions reg ON b.region_id = reg.id
        WHERE b.id = ?
      `)
      .get(batch.id);

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    const gudangIds = getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: batch.warehouse_id });
    createdNotifs = createNotificationsForUsers([...dinkesIds, ...gudangIds], {
      region_id: batch.region_id,
      category: 'alarm_suhu',
      severity: action === 'restore' ? 'sukses' : 'peringatan',
      title: `Karantina Batch ${batch.batch_code} Diselesaikan`,
      message: `${user.name} menyelesaikan karantina batch ${batch.batch_code} (${batch.vaccine_name}): ${action === 'restore' ? `dipulihkan ke stok siap pakai di ${updatedBatch.storage_location}` : 'dimusnahkan dari stok'}.`,
      reference_type: 'batch',
      reference_id: batch.id
    });
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'gudang' && u.warehouse_id === batch.warehouse_id),
    { type: 'batch_quarantine_resolved', batch: updatedBatch, action }
  );

  return sendSuccess(
    res,
    200,
    action === 'restore'
      ? `Batch ${batch.batch_code} berhasil dipulihkan ke stok siap pakai.`
      : `Batch ${batch.batch_code} telah dimusnahkan dan dikeluarkan dari stok aktif.`,
    updatedBatch
  );
}

module.exports = {
  getBatches,
  getBatchById,
  createInboundBatch,
  resolveBatchQuarantine
};
