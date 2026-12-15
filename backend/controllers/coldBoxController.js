const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');
const { canAccessBox } = require('../services/scopeService');
const {
  BOX_CAPACITY_BY_CATEGORY,
  parseStrictPositiveInt,
  assertBoxCapacityNotExceeded,
  computeSafeRange,
  getActiveBoxItems,
  getQuarantinedBoxItems,
  validateVaccinesCompatibility,
  recalculateBoxSafeRange,
  hydrateBoxes,
  getBoxWithMetaByIdOrCode,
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

const SENSOR_CATALOG = [
  { sensor_id: 'SENS-IOT-092', battery_pct: 94, signal_dbm: -58, calibration_status: 'Terkalibrasi' },
  { sensor_id: 'SENS-IOT-104', battery_pct: 81, signal_dbm: -67, calibration_status: 'Terkalibrasi' },
  { sensor_id: 'SENS-IOT-118', battery_pct: 72, signal_dbm: -74, calibration_status: 'Terkalibrasi' }
];

function getAvailableSensors(req, res) {
  const pairedSensors = new Set(
    db.prepare('SELECT sensor_id FROM cold_boxes WHERE sensor_id IS NOT NULL').all().map((row) => row.sensor_id)
  );
  const availableSensors = SENSOR_CATALOG
    .filter((sensor) => !pairedSensors.has(sensor.sensor_id))
    .map((sensor) => ({ ...sensor, status: 'Active' }));

  return sendSuccess(res, 200, 'Daftar sensor IoT aktif berhasil dimuat.', availableSensors);
}

function getColdBoxes(req, res) {
  const user = req.user;
  const { status, box_category } = req.query || {};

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

  if (status) {
    sql += ' AND cb.health_status = ?';
    params.push(String(status).trim());
  }
  if (box_category) {
    sql += ' AND cb.box_category = ?';
    params.push(String(box_category).trim());
  }

  sql += " ORDER BY CASE WHEN cb.health_status IN ('bahaya', 'terkarantina') THEN 0 ELSE 1 END, cb.id ASC";

  const rawBoxes = db.prepare(sql).all(...params);
  const shipmentStmt = db.prepare('SELECT * FROM shipments WHERE id = ?');

  const scoped = rawBoxes.filter((box) => {
    const activeShipment = box.active_shipment_id ? shipmentStmt.get(box.active_shipment_id) : null;
    return canAccessBox(user, box, activeShipment);
  });

  const hydrated = hydrateBoxes(scoped);
  return sendSuccess(res, 200, 'Daftar kotak pendingin berhasil dimuat.', hydrated, {
    total: hydrated.length
  });
}

function getColdBoxById(req, res) {
  const box = getBoxWithMetaByIdOrCode(req.params.id);
  if (!box) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }

  const activeShipment = box.active_shipment_id
    ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
    : null;

  if (!canAccessBox(req.user, box, activeShipment)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk melihat kotak pendingin milik wilayah atau instansi lain.'
    );
  }

  const [hydratedBox] = hydrateBoxes([box]);
  const temperatureLogs = db
    .prepare(`
      SELECT * FROM temperature_logs
      WHERE box_id = ?
      ORDER BY id DESC
      LIMIT 100
    `)
    .all(box.id);

  const alarms = db
    .prepare(`
      SELECT ta.*, u1.name AS acknowledged_by_name, u2.name AS resolved_by_name
      FROM temperature_alarms ta
      LEFT JOIN users u1 ON ta.acknowledged_by_user_id = u1.id
      LEFT JOIN users u2 ON ta.resolved_by_user_id = u2.id
      WHERE ta.box_id = ?
      ORDER BY ta.id DESC
    `)
    .all(box.id);

  return sendSuccess(res, 200, 'Rincian kotak pendingin berhasil dimuat.', {
    ...hydratedBox,
    temperature_logs: temperatureLogs,
    alarms
  });
}

function resolveDinkesBoxOwnership(body, boxCategory) {
  if (boxCategory === 'transit_pabrik') {
    const manufacturerId = Number(body.manufacturer_id);
    const mfg = db.prepare('SELECT id FROM manufacturers WHERE id = ?').get(manufacturerId);
    if (!mfg) {
      return { error: [400, 'ERR_BAD_REQUEST', 'Produsen pemilik kotak wajib dipilih.'] };
    }
    return { warehouseId: null, manufacturerId, regionId: 1, custodyType: 'manufacturer' };
  }
  const warehouseId = Number(body.warehouse_id);
  const wh = db.prepare('SELECT id, region_id FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) {
    return { error: [400, 'ERR_BAD_REQUEST', 'Gudang pemilik kotak wajib dipilih.'] };
  }
  return { warehouseId, manufacturerId: null, regionId: wh.region_id, custodyType: 'warehouse' };
}

function resolveBoxOwnership(user, body, boxCategory) {
  if (user.role === 'gudang') {
    if (body.warehouse_id && Number(body.warehouse_id) !== user.warehouse_id) {
      return { error: [403, 'ERR_FORBIDDEN_SCOPE', 'Anda hanya dapat membuat kotak untuk gudang Anda sendiri.'] };
    }
    if (boxCategory === 'transit_pabrik') {
      return { error: [403, 'ERR_FORBIDDEN_SCOPE', 'Petugas Gudang tidak dapat membuat kotak khusus pabrik.'] };
    }
    return { warehouseId: user.warehouse_id, manufacturerId: null, regionId: user.region_id, custodyType: 'warehouse' };
  }
  if (user.role === 'produsen') {
    if (body.manufacturer_id && Number(body.manufacturer_id) !== user.manufacturer_id) {
      return { error: [403, 'ERR_FORBIDDEN_SCOPE', 'Anda hanya dapat membuat kotak untuk pabrik Anda sendiri.'] };
    }
    return { warehouseId: null, manufacturerId: user.manufacturer_id, regionId: 1, custodyType: 'manufacturer' };
  }
  if (user.role === 'dinkes') {
    return resolveDinkesBoxOwnership(body, boxCategory);
  }
  return { warehouseId: null, manufacturerId: null, regionId: user.region_id || 1, custodyType: 'warehouse' };
}

function resolveBoxMaxCapacity(rawCapacity, boxCategory) {
  const limits = BOX_CAPACITY_BY_CATEGORY[boxCategory] || BOX_CAPACITY_BY_CATEGORY.transit_puskesmas;
  if (rawCapacity === undefined || rawCapacity === null || rawCapacity === '') {
    return { error: null, maxCapacity: limits.defaultDoses };
  }
  const parsed = parseStrictPositiveInt(rawCapacity);
  if (!Number.isInteger(parsed) || parsed > limits.maxDoses) {
    return {
      error: [
        400,
        'ERR_BAD_REQUEST',
        `Kapasitas maksimal kotak harus bilangan bulat antara 1 s.d. ${limits.maxDoses.toLocaleString('id-ID')} dosis.`
      ],
      maxCapacity: null
    };
  }
  return { error: null, maxCapacity: parsed };
}

function createColdBox(req, res) {
  const user = req.user;
  const body = req.body || {};

  const boxCode = typeof body.box_code === 'string' ? body.box_code.trim().toUpperCase() : '';
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const boxCategory = typeof body.box_category === 'string' ? body.box_category.trim() : 'transit_puskesmas';

  if (!boxCode || !label) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Kode kotak dan nama label wajib diisi.');
  }
  if (!/^[A-Z0-9-]{3,40}$/.test(boxCode) || label.length < 3 || label.length > 120) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Kode kotak (3–40 huruf/angka/tanda hubung) dan label (3–120 karakter) harus valid.'
    );
  }

  if (!['transit_pabrik', 'transit_puskesmas', 'penyimpanan_gudang'].includes(boxCategory)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Kategori kotak pendingin tidak valid.');
  }

  const { error: capError, maxCapacity } = resolveBoxMaxCapacity(body.max_capacity_doses, boxCategory);
  if (capError) {
    return sendError(res, ...capError);
  }

  const ownership = resolveBoxOwnership(user, body, boxCategory);
  if (ownership.error) {
    return sendError(res, ...ownership.error);
  }
  const { warehouseId, manufacturerId, regionId, custodyType } = ownership;

  const existing = db.prepare('SELECT id FROM cold_boxes WHERE UPPER(box_code) = ?').get(boxCode);
  if (existing) {
    return sendError(res, 409, 'ERR_CONFLICT', `Kode kotak '${boxCode}' sudah digunakan.`);
  }

  const info = db
    .prepare(`
      INSERT INTO cold_boxes (
        box_code, label, box_category, custody_type, region_id,
        warehouse_id, facility_id, manufacturer_id, active_shipment_id,
        current_temp_c, min_safe_temp_c, max_safe_temp_c, max_capacity_doses, health_status
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, 4.5, 2.0, 8.0, ?, 'normal')
    `)
    .run(boxCode, label, boxCategory, custodyType, regionId, warehouseId, manufacturerId, maxCapacity);

  const created = getBoxWithMetaByIdOrCode(info.lastInsertRowid);
  const [hydrated] = hydrateBoxes([created]);
  return sendSuccess(res, 201, `Kotak pendingin '${boxCode}' berhasil ditambahkan.`, hydrated);
}

function pairSensor(req, res) {
  const user = req.user;
  const box = getBoxWithMetaByIdOrCode(req.params.id);
  if (!box) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }

  const activeShipment = box.active_shipment_id
    ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
    : null;
  if (!canAccessBox(user, box, activeShipment)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk menghubungkan sensor ke kotak pendingin milik gudang lain.'
    );
  }
  if (user.role !== 'gudang' || box.custody_type !== 'warehouse' || box.active_shipment_id) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Sensor hanya dapat dihubungkan oleh pengelola gudang pada kotak yang berada di gudang.'
    );
  }

  const sensorId = typeof req.body?.sensor_id === 'string' ? req.body.sensor_id.trim().toUpperCase() : '';
  const sensor = SENSOR_CATALOG.find((item) => item.sensor_id === sensorId);
  if (!sensor) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID sensor tidak dikenal atau sensor tidak aktif.');
  }
  if (box.sensor_id) {
    return sendError(res, 409, 'ERR_CONFLICT', `Kotak ${box.box_code} sudah terhubung dengan sensor ${box.sensor_id}.`);
  }
  if (box.health_status !== 'normal') {
    return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Sensor hanya dapat dipasangkan pada kotak dengan kondisi normal.');
  }

  let pairedBox;
  let batchCodes;
  db.transaction(() => {
    const currentBox = db.prepare('SELECT * FROM cold_boxes WHERE id = ?').get(box.id);
    if (currentBox.sensor_id) {
      throw new AppError(409, 'ERR_CONFLICT', `Kotak ${box.box_code} sudah terhubung dengan sensor ${currentBox.sensor_id}.`);
    }

    const activeItems = getActiveBoxItems(box.id);
    if (activeItems.length === 0) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        'Kotak harus berisi minimal satu batch vaksin aktif sebelum sensor dapat dihubungkan.'
      );
    }

    const alreadyPaired = db.prepare('SELECT box_code FROM cold_boxes WHERE sensor_id = ? LIMIT 1').get(sensor.sensor_id);
    if (alreadyPaired) {
      throw new AppError(409, 'ERR_CONFLICT', `Sensor ${sensor.sensor_id} sudah digunakan oleh kotak ${alreadyPaired.box_code}.`);
    }

    const update = db.prepare(`
      UPDATE cold_boxes
      SET sensor_id = ?, sensor_status = 'Active Tracking', battery_pct = ?, signal_dbm = ?,
          paired_at = CURRENT_TIMESTAMP, last_temp_at = CURRENT_TIMESTAMP
      WHERE id = ? AND sensor_id IS NULL
    `).run(sensor.sensor_id, sensor.battery_pct, sensor.signal_dbm, box.id);
    if (update.changes !== 1) {
      throw new AppError(409, 'ERR_CONFLICT', `Kotak ${box.box_code} sudah terhubung dengan sensor lain.`);
    }

    const temperature = Number(currentBox.current_temp_c);
    const minSafe = Number(currentBox.min_safe_temp_c);
    const maxSafe = Number(currentBox.max_safe_temp_c);
    const isBreach = temperature < minSafe || temperature > maxSafe;
    const breachType = getBreachType(temperature, minSafe, maxSafe);
    batchCodes = [...new Set(activeItems.map((item) => item.batch_code))];
    db.prepare(`
      INSERT INTO temperature_logs (
        box_id, shipment_id, temperature_c, min_safe_temp_c, max_safe_temp_c,
        is_breach, breach_type, source, recorded_by, note
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, 'sensor', ?, ?)
    `).run(
      box.id,
      temperature,
      currentBox.min_safe_temp_c,
      currentBox.max_safe_temp_c,
      isBreach ? 1 : 0,
      breachType,
      user.name,
      `Baseline sensor ${sensor.sensor_id}; batch muatan: ${batchCodes.join(', ')}`
    );

    pairedBox = getBoxWithMetaByIdOrCode(box.id);
  })();

  const [hydratedBox] = hydrateBoxes([pairedBox]);
  sseHub.broadcastBoxEvent(
    'box_temp_updated',
    pairedBox,
    { box: hydratedBox, sensor_paired: true, batch_codes: batchCodes },
    activeShipment
  );
  return sendSuccess(
    res,
    200,
    `Sensor ${sensor.sensor_id} berhasil dikunci dan pemantauan suhu ${box.box_code} diaktifkan.`,
    hydratedBox
  );
}

function getBreachType(temperature, minSafe, maxSafe) {
  if (temperature < minSafe) return 'terlalu_dingin';
  if (temperature > maxSafe) return 'terlalu_panas';
  return 'normal';
}

function parseAndValidatePackItem(rawItem, box, user, todayIso) {
  if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Format item pengemasan kotak pendingin tidak valid.');
  }
  const batchId = parseStrictPositiveInt(rawItem.batch_id);
  const qty = parseStrictPositiveInt(rawItem.quantity_doses);

  if (!Number.isInteger(batchId) || !Number.isInteger(qty)) {
    throw new AppError(400, 'ERR_BAD_REQUEST', 'Setiap item harus menyertakan batch dan jumlah dosis bulat (> 0).');
  }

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
  if (user.role === 'produsen' || !box.warehouse_id) {
    throw new AppError(
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Pengisian batch gudang hanya diperbolehkan untuk kotak pendingin milik gudang yang sesuai.'
    );
  }
  if (box.warehouse_id && batch.warehouse_id !== box.warehouse_id) {
    throw new AppError(
      403,
      'ERR_FORBIDDEN_SCOPE',
      `Batch ${batch.batch_code} tidak berasal dari gudang pemilik kotak ${box.box_code}.`
    );
  }
  if (user.role === 'gudang' && batch.warehouse_id !== user.warehouse_id) {
    throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak dapat mengambil stok dari gudang wilayah lain.');
  }
  if (batch.status === 'terkarantina') {
    throw new AppError(
      422,
      'ERR_QUARANTINED_BATCH_BLOCKED',
      `Batch ${batch.batch_code} sedang berstatus Terkarantina dan dilarang dimasukkan ke kotak pendingin.`
    );
  }
  if (isBatchExpired(batch, todayIso)) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Batch ${batch.batch_code} sudah kedaluwarsa (${batch.expiry_date}) dan tidak dapat dimasukkan ke kotak pendingin.`
    );
  }
  if (batch.status !== 'tersedia' || batch.available_quantity < qty) {
    throw new AppError(
      422,
      'ERR_INSUFFICIENT_STOCK',
      `Stok batch ${batch.batch_code} tidak mencukupi (tersedia: ${batch.available_quantity} dosis).`
    );
  }

  return { batch, qty };
}

function validatePackBatchTotals(stagedBatches) {
  const perBatchQty = new Map();
  for (const entry of stagedBatches) {
    perBatchQty.set(entry.batch.id, (perBatchQty.get(entry.batch.id) || 0) + entry.qty);
  }
  for (const entry of stagedBatches) {
    if (perBatchQty.get(entry.batch.id) > entry.batch.available_quantity) {
      throw new AppError(
        422,
        'ERR_INSUFFICIENT_STOCK',
        `Total dosis batch ${entry.batch.batch_code} melebihi stok tersedia (${entry.batch.available_quantity} dosis).`
      );
    }
  }
}

function applyPackDeductionsAndItems(boxId, userId, stagedBatches) {
  const deductStmt = db.prepare(`
    UPDATE batches
    SET available_quantity = available_quantity - ?,
        status = CASE WHEN (available_quantity - ?) <= 0 THEN 'habis' ELSE status END
    WHERE id = ? AND available_quantity >= ? AND status = 'tersedia'
  `);
  const insertBoxItemStmt = db.prepare(`
    INSERT INTO box_items (box_id, batch_id, vaccine_id, quantity_doses, status, packed_by_user_id)
    VALUES (?, ?, ?, ?, 'di_dalam_kotak', ?)
  `);

  for (const entry of stagedBatches) {
    const upd = deductStmt.run(entry.qty, entry.qty, entry.batch.id, entry.qty);
    if (upd.changes === 0) {
      throw new AppError(422, 'ERR_INSUFFICIENT_STOCK', `Stok batch ${entry.batch.batch_code} gagal dipotong.`);
    }
    insertBoxItemStmt.run(boxId, entry.batch.id, entry.batch.vaccine_id, entry.qty, userId);
  }
}

function syncPackedBoxTempIfNeeded(box, existingItemsCount, minSafe, maxSafe) {
  if (
    existingItemsCount === 0 &&
    box.health_status === 'normal' &&
    (box.current_temp_c < minSafe || box.current_temp_c > maxSafe)
  ) {
    const midTemp = Number(((minSafe + maxSafe) / 2).toFixed(1));
    db.prepare('UPDATE cold_boxes SET current_temp_c = ?, last_temp_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(midTemp, box.id);
  }
}

function packColdBox(req, res) {
  const user = req.user;
  const box = getBoxWithMetaByIdOrCode(req.params.id);
  if (!box) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }

  const activeShipment = box.active_shipment_id
    ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
    : null;

  if (!canAccessBox(user, box, activeShipment)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk mengisi kotak pendingin milik instansi lain.'
    );
  }

  if (user.role === 'produsen' || !box.warehouse_id) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Pengisian batch gudang hanya diperbolehkan untuk kotak pendingin milik gudang yang sesuai.'
    );
  }

  try {
    assertBoxHealthyForPacking(box);
  } catch (err) {
    return sendError(res, err.status || 422, err.error_code || 'ERR_DOMAIN_VALIDATION', err.message);
  }

  if (box.custody_type !== 'warehouse' || box.active_shipment_id) {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Kotak pendingin sedang dalam pengiriman atau tidak berada di gudang sehingga tidak dapat dikemas ulang.'
    );
  }

  const body = req.body || {};
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Daftar vaksin yang akan dimasukkan ke kotak pendingin tidak boleh kosong.'
    );
  }

  const todayIso = getLocalTodayIso();
  let updatedBox;
  db.transaction(() => {
    const existingItems = getActiveBoxItems(box.id);
    const stagedBatches = body.items.map((rawItem) => parseAndValidatePackItem(rawItem, box, user, todayIso));

    validatePackBatchTotals(stagedBatches);
    const existingDoses = existingItems.reduce((sum, item) => sum + Number(item.quantity_doses || 0), 0);
    const incomingDoses = stagedBatches.reduce((sum, entry) => sum + entry.qty, 0);
    assertBoxCapacityNotExceeded(box, existingDoses, incomingDoses);
    validateVaccinesCompatibility(
      existingItems,
      stagedBatches.map((s) => s.batch)
    );
    applyPackDeductionsAndItems(box.id, user.id, stagedBatches);

    const { min_safe_temp_c, max_safe_temp_c } = recalculateBoxSafeRange(box.id);
    syncPackedBoxTempIfNeeded(box, existingItems.length, min_safe_temp_c, max_safe_temp_c);
    updatedBox = getBoxWithMetaByIdOrCode(box.id);
  })();

  const [hydrated] = hydrateBoxes([updatedBox]);
  sseHub.broadcastOrderUpdate(
    (u) => u.role === 'dinkes' || (u.role === 'gudang' && u.warehouse_id === box.warehouse_id),
    { type: 'box_packed', box_id: box.id, warehouse_id: box.warehouse_id }
  );
  return sendSuccess(
    res,
    200,
    `Vaksin berhasil dimasukkan ke kotak pendingin ${hydrated.box_code}.`,
    hydrated
  );
}

function hasOtherQuarantinedBox(batchId, excludeBoxId) {
  return db
    .prepare(`
      SELECT 1 FROM box_items bi
      JOIN cold_boxes cb ON bi.box_id = cb.id
      WHERE bi.batch_id = ? AND bi.box_id != ? AND bi.status = 'terkarantina' AND cb.health_status = 'terkarantina'
      LIMIT 1
    `)
    .get(batchId, excludeBoxId);
}

function resetMfgBoxToNormal(boxId) {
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
  `).run(boxId);
}

function resetWarehouseBoxToNormal(boxId) {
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
  `).run(boxId);
}

function assertBoxCanRestoreItems(box, targetItems, distinctBatchIds) {
  const safeRange =
    targetItems.length > 0
      ? computeSafeRange(targetItems)
      : { min_safe_temp_c: Number(box.min_safe_temp_c), max_safe_temp_c: Number(box.max_safe_temp_c) };

  if (box.current_temp_c < safeRange.min_safe_temp_c || box.current_temp_c > safeRange.max_safe_temp_c) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Suhu kotak ${box.box_code} saat ini (${box.current_temp_c}°C) masih di luar batas aman (${safeRange.min_safe_temp_c}°C s.d. ${safeRange.max_safe_temp_c}°C). Kembalikan suhu kotak ke rentang aman terlebih dahulu atau pilih musnahkan isi kotak.`
    );
  }

  for (const batchId of distinctBatchIds) {
    const b = db.prepare('SELECT id, batch_code, status FROM batches WHERE id = ?').get(batchId);
    if (b && ['rusak', 'kedaluwarsa', 'dikembalikan_pabrik'].includes(b.status)) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        `Batch ${b.batch_code} di dalam kotak ini sudah berstatus dimusnahkan/tidak layak pakai. Pilih tindakan musnahkan isi kotak.`
      );
    }
  }

  return safeRange;
}

function restoreMfgTransitBox(boxId, distinctBatchIds) {
  db.prepare(`
    UPDATE box_items
    SET status = 'diterima', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP)
    WHERE box_id = ? AND status IN ('terkarantina', 'di_dalam_kotak')
  `).run(boxId);

  for (const batchId of distinctBatchIds) {
    const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId);
    if (b && ['terkarantina', 'dalam_pengiriman_pabrik'].includes(b.status)) {
      const nextQty = b.available_quantity > 0 ? b.available_quantity : b.initial_quantity;
      const cleanLoc =
        (b.storage_location || '').replace(/^Area Karantina\s*[—-]\s*/i, '').trim() ||
        'Area Penerimaan Gudang';
      const nextLoc = cleanLoc.includes('Pengiriman Pabrik') ? 'Area Penerimaan Gudang' : cleanLoc;
      db.prepare('UPDATE batches SET status = ?, available_quantity = ?, storage_location = ? WHERE id = ?').run(
        nextQty > 0 ? 'tersedia' : 'habis',
        nextQty,
        nextLoc,
        b.id
      );
    }
  }

  resetMfgBoxToNormal(boxId);
}

function restoreWarehouseTransitBox(boxId, targetItems) {
  db.prepare(`
    UPDATE box_items
    SET status = 'dikembalikan', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP)
    WHERE box_id = ? AND status IN ('terkarantina', 'di_dalam_kotak')
  `).run(boxId);

  for (const item of targetItems) {
    const otherQuar = hasOtherQuarantinedBox(item.batch_id, boxId);
    db.prepare(`
      UPDATE batches
      SET available_quantity = available_quantity + ?,
          status = CASE
            WHEN status = 'habis' THEN 'tersedia'
            WHEN status = 'terkarantina' AND ? = 0 THEN 'tersedia'
            ELSE status
          END
      WHERE id = ?
    `).run(item.quantity_doses, otherQuar ? 1 : 0, item.batch_id);
  }

  resetWarehouseBoxToNormal(boxId);
}

function restoreInStorageBox(boxId, distinctBatchIds, isMfgBox, safeRange) {
  db.prepare(`
    UPDATE box_items
    SET status = 'di_dalam_kotak', unpacked_at = NULL
    WHERE box_id = ? AND status = 'terkarantina'
  `).run(boxId);

  for (const batchId of distinctBatchIds) {
    if (hasOtherQuarantinedBox(batchId, boxId)) continue;
    const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId);
    if (b && b.status === 'terkarantina') {
      db.prepare(`
        UPDATE batches
        SET status = CASE WHEN available_quantity > 0 THEN 'tersedia' ELSE 'habis' END
        WHERE id = ?
      `).run(b.id);
    }
  }

  const nextCustody = isMfgBox ? 'manufacturer' : 'warehouse';
  db.prepare(`
    UPDATE cold_boxes
    SET custody_type = ?,
        facility_id = NULL,
        active_shipment_id = NULL,
        min_safe_temp_c = ?,
        max_safe_temp_c = ?,
        health_status = 'normal',
        last_temp_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(nextCustody, safeRange.min_safe_temp_c, safeRange.max_safe_temp_c, boxId);
  recalculateBoxSafeRange(boxId);
}

function disposeQuarantinedBoxItems(boxId, distinctBatchIds, isMfgBox) {
  db.prepare(`
    UPDATE box_items
    SET status = 'dimusnahkan', unpacked_at = COALESCE(unpacked_at, CURRENT_TIMESTAMP)
    WHERE box_id = ? AND status IN ('terkarantina', 'di_dalam_kotak')
  `).run(boxId);

  for (const batchId of distinctBatchIds) {
    const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId);
    if (!b || !['terkarantina', 'dalam_pengiriman_pabrik'].includes(b.status)) continue;
    const stillInBoxes = db
      .prepare("SELECT 1 FROM box_items WHERE batch_id = ? AND status IN ('di_dalam_kotak', 'terkarantina') LIMIT 1")
      .get(b.id);
    const isTransitOnlyBatch =
      b.available_quantity === 0 ||
      (b.storage_location || '').includes('Pengiriman Pabrik');
    if (!stillInBoxes && isTransitOnlyBatch) {
      db.prepare("UPDATE batches SET status = 'rusak', available_quantity = 0, storage_location = 'Dimusnahkan (Bekas Karantina)' WHERE id = ?")
        .run(b.id);
    }
  }

  if (isMfgBox) {
    resetMfgBoxToNormal(boxId);
  } else {
    resetWarehouseBoxToNormal(boxId);
  }
}

function createReleaseQuarantineNotifs(box, user, action) {
  const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
  const gudangIds = box.warehouse_id
    ? getApprovedUserIdsByFilter({ roles: ['gudang'], warehouseId: box.warehouse_id })
    : [];
  const mfgIds = box.manufacturer_id
    ? getApprovedUserIdsByFilter({ roles: ['produsen'], manufacturerId: box.manufacturer_id })
    : [];
  const actionSummary = action === 'restore_items'
    ? 'isi dipulihkan normal'
    : 'isi dimusnahkan dan kotak siap dipakai kembali';
  return createNotificationsForUsers([...dinkesIds, ...gudangIds, ...mfgIds], {
    region_id: box.region_id,
    category: 'alarm_suhu',
    severity: 'sukses',
    title: `Karantina Kotak ${box.box_code} Selesai`,
    message: `${user.name} menyelesaikan pemeriksaan karantina kotak ${box.box_code} (${actionSummary}).`,
    reference_type: 'cold_box',
    reference_id: box.id
  });
}

function formatReleaseQuarantineMessage(txResult, action) {
  if (txResult.returnedToWarehouseStock) {
    return `Karantina kotak ${txResult.box.box_code} berhasil dilepaskan; vaksin dikembalikan ke stok gudang dan kotak kembali siap pakai.`;
  }
  if (action === 'restore_items') {
    return `Karantina kotak ${txResult.box.box_code} berhasil dilepaskan dan isinya dipulihkan ke kondisi normal.`;
  }
  return `Karantina kotak ${txResult.box.box_code} selesai: isi terpapar dimusnahkan dan kotak kembali siap pakai.`;
}

function releaseBoxQuarantine(req, res) {
  const user = req.user;
  const box = getBoxWithMetaByIdOrCode(req.params.id);
  if (!box) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Kotak pendingin tidak ditemukan.');
  }

  const activeShipment = box.active_shipment_id
    ? db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id)
    : null;

  if (!canAccessBox(user, box, activeShipment)) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak memiliki akses untuk melepaskan karantina kotak pendingin milik instansi atau wilayah lain.'
    );
  }

  if (box.health_status !== 'terkarantina') {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kotak pendingin ${box.box_code} tidak sedang dalam status terkarantina.`
    );
  }

  const body = req.body || {};
  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!['dispose_items', 'restore_items'].includes(action)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Tindakan pelepasan karantina wajib dipilih (musnahkan isi atau pulihkan isi kotak).'
    );
  }
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

  let txResult;
  let createdNotifs = [];

  db.transaction(() => {
    const targetItems = [...getQuarantinedBoxItems(box.id), ...getActiveBoxItems(box.id)];
    const isMfgBox =
      box.custody_type === 'manufacturer' ||
      (!box.warehouse_id && Boolean(box.manufacturer_id)) ||
      activeShipment?.shipment_type === 'pabrik_ke_gudang';
    const isWarehouseTransit = !isMfgBox &&
      (activeShipment?.shipment_type === 'gudang_ke_puskesmas' || box.custody_type === 'in_transit');
    const distinctBatchIds = [...new Set(targetItems.map((i) => i.batch_id))];

    if (action === 'restore_items') {
      const safeRange = assertBoxCanRestoreItems(box, targetItems, distinctBatchIds);
      if (isMfgBox && activeShipment?.shipment_type === 'pabrik_ke_gudang') {
        restoreMfgTransitBox(box.id, distinctBatchIds);
      } else if (isWarehouseTransit) {
        restoreWarehouseTransitBox(box.id, targetItems);
      } else {
        restoreInStorageBox(box.id, distinctBatchIds, isMfgBox, safeRange);
      }
    } else {
      disposeQuarantinedBoxItems(box.id, distinctBatchIds, isMfgBox);
    }

    const actionText = action === 'restore_items'
      ? 'Karantina dilepaskan (isi kotak dipulihkan normal)'
      : 'Karantina dilepaskan (isi kotak dimusnahkan)';
    const noteSuffix = notes ? ' — ' + notes : '';
    const fullNote = `${actionText} oleh ${user.name}${noteSuffix}`;
    db.prepare(`
      UPDATE temperature_alarms
      SET resolution_notes = CASE
        WHEN resolution_notes IS NULL OR resolution_notes = '' THEN ?
        ELSE resolution_notes || ' | ' || ?
      END
      WHERE box_id = ? AND status = 'dikarantina'
    `).run(fullNote, fullNote, box.id);

    const [hydrated] = hydrateBoxes([getBoxWithMetaByIdOrCode(box.id)]);
    txResult = {
      box: hydrated,
      action,
      returnedToWarehouseStock: action === 'restore_items' && isWarehouseTransit
    };
    createdNotifs = createReleaseQuarantineNotifs(box, user, action);
  })();

  emitCreatedNotifications(createdNotifs);
  sseHub.broadcastBoxEvent(
    'box_temp_updated',
    box,
    { box: txResult.box, quarantine_released: true, action: txResult.action },
    activeShipment
  );
  sseHub.broadcastOrderUpdate(
    (u) =>
      u.role === 'dinkes' ||
      (u.role === 'gudang' && box.warehouse_id != null && u.warehouse_id === box.warehouse_id) ||
      (u.role === 'produsen' && box.manufacturer_id != null && u.manufacturer_id === box.manufacturer_id),
    { type: 'box_quarantine_released', box: txResult.box, action: txResult.action }
  );

  return sendSuccess(res, 200, formatReleaseQuarantineMessage(txResult, action), txResult.box);
}

module.exports = {
  getAvailableSensors,
  getColdBoxes,
  getColdBoxById,
  createColdBox,
  pairSensor,
  packColdBox,
  releaseBoxQuarantine
};
