const { db } = require('../config/database');
const { sendSuccess, sendError } = require('../services/errors');
const { canAccessBatch } = require('../services/scopeService');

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
  const requestedWarehouseId = body.warehouse_id !== undefined && body.warehouse_id !== null && body.warehouse_id !== ''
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

  if (user.role === 'gudang' && requestedWarehouseId && requestedWarehouseId !== user.warehouse_id) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Petugas Gudang hanya dapat mencatat vaksin masuk ke gudangnya sendiri.'
    );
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

  return sendSuccess(
    res,
    201,
    `Batch '${batchCode}' berhasil dicatat masuk ke ${warehouse.name}.`,
    created
  );
}

module.exports = {
  getBatches,
  getBatchById,
  createInboundBatch
};
