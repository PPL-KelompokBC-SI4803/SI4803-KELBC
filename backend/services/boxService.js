const { db } = require('../config/database');
const { AppError } = require('./errors');

const BOX_CAPACITY_BY_CATEGORY = {
  transit_puskesmas: { defaultDoses: 2000, maxDoses: 10000 },
  transit_pabrik: { defaultDoses: 10000, maxDoses: 50000 },
  penyimpanan_gudang: { defaultDoses: 50000, maxDoses: 200000 }
};

const FACILITY_ORDER_LIMITS = {
  maxPerVaccineDoses: 2000,
  defaultMaxOrderDoses: 5000,
  maxPhysicalStockDoses: 100000
};

function getDefaultBoxCapacity(boxCategory) {
  return BOX_CAPACITY_BY_CATEGORY[boxCategory]?.defaultDoses || 2000;
}

function parseStrictInt(rawVal) {
  if (
    rawVal === undefined ||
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

function parseStrictPositiveInt(rawVal) {
  const parsed = parseStrictInt(rawVal);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : NaN;
}

function parseStrictNonNegativeInt(rawVal) {
  const parsed = parseStrictInt(rawVal);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : NaN;
}

function isValidCalendarDate(dateString) {
  if (typeof dateString !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidIndonesianPhone(phone, minDigits = 8) {
  if (typeof phone !== 'string') return false;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  return /^[0-9+\-\s]+$/.test(trimmed) && digits.length >= minDigits && digits.length <= 15;
}

function assertBoxCapacityNotExceeded(box, existingDoses, incomingDoses) {
  const maxCapacity = Number(box?.max_capacity_doses || getDefaultBoxCapacity(box?.box_category));
  const nextTotal = Number(existingDoses || 0) + Number(incomingDoses || 0);
  if (nextTotal > maxCapacity) {
    const remaining = Math.max(0, maxCapacity - Number(existingDoses || 0));
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kapasitas kotak ${box.box_code} tidak mencukupi: maksimal ${maxCapacity.toLocaleString('id-ID')} dosis (sisa muatan ${remaining.toLocaleString('id-ID')} dosis, akan diisi ${Number(incomingDoses || 0).toLocaleString('id-ID')} dosis).`
    );
  }
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD, optionally shifted by offsetDays.
 */
function getLocalTodayIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Checks whether a batch is expired either by status or by expiry_date < todayIso.
 */
function isBatchExpired(batch, todayIso = getLocalTodayIso()) {
  if (!batch) return true;
  return batch.status === 'kedaluwarsa' || (typeof batch.expiry_date === 'string' && batch.expiry_date < todayIso);
}

/**
 * Ensures a cold box has no quarantine, temperature danger/warning state, or open alarm before packing.
 */
function assertBoxHealthyForPacking(box) {
  if (box.health_status === 'terkarantina') {
    throw new AppError(422, 'ERR_QUARANTINED_BATCH_BLOCKED', `Kotak ${box.box_code} sedang terkarantina dan tidak dapat dipakai.`);
  }
  if (box.health_status !== 'normal') {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kotak ${box.box_code} sedang berstatus ${box.health_status === 'bahaya' ? 'bahaya suhu' : 'peringatan suhu'} dan tidak dapat dipakai.`
    );
  }
  const openAlarm = db
    .prepare("SELECT id FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui') LIMIT 1")
    .get(box.id);
  if (openAlarm) {
    throw new AppError(
      422,
      'ERR_DOMAIN_VALIDATION',
      `Kotak ${box.box_code} masih memiliki peringatan suhu terbuka dan belum dapat diisi.`
    );
  }
}

function computeSafeRange(vaccinesList) {
  if (!vaccinesList || vaccinesList.length === 0) {
    return { min_safe_temp_c: 2.0, max_safe_temp_c: 8.0 };
  }
  const minSafe = Math.max(...vaccinesList.map((v) => Number(v.min_temp_c)));
  const maxSafe = Math.min(...vaccinesList.map((v) => Number(v.max_temp_c)));
  return {
    min_safe_temp_c: Number(minSafe.toFixed(2)),
    max_safe_temp_c: Number(maxSafe.toFixed(2))
  };
}

function getActiveBoxItems(boxId) {
  return db
    .prepare(`
      SELECT
        bi.id, bi.box_id, bi.batch_id, bi.vaccine_id, bi.quantity_doses,
        bi.status, bi.packed_by_user_id, bi.packed_at, bi.unpacked_at,
        b.batch_code, b.expiry_date, b.status AS batch_status,
        v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c, v.doses_per_vial
      FROM box_items bi
      JOIN batches b ON bi.batch_id = b.id
      JOIN vaccines v ON bi.vaccine_id = v.id
      WHERE bi.box_id = ? AND bi.status = 'di_dalam_kotak'
      ORDER BY b.expiry_date ASC, bi.id ASC
    `)
    .all(boxId);
}

function getQuarantinedBoxItems(boxId) {
  return db
    .prepare(`
      SELECT
        bi.id, bi.box_id, bi.batch_id, bi.vaccine_id, bi.quantity_doses,
        bi.status, bi.packed_by_user_id, bi.packed_at, bi.unpacked_at,
        b.batch_code, b.expiry_date, b.status AS batch_status,
        v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c, v.doses_per_vial
      FROM box_items bi
      JOIN batches b ON bi.batch_id = b.id
      JOIN vaccines v ON bi.vaccine_id = v.id
      WHERE bi.box_id = ? AND bi.status = 'terkarantina'
      ORDER BY b.expiry_date ASC, bi.id ASC
    `)
    .all(boxId);
}

function validateVaccinesCompatibility(existingItems, newVaccines) {
  const combined = [
    ...(existingItems || []).map((i) => ({
      name: i.vaccine_name || i.name,
      min_temp_c: i.min_temp_c,
      max_temp_c: i.max_temp_c
    })),
    ...(newVaccines || []).map((v) => ({
      name: v.vaccine_name || v.name,
      min_temp_c: v.min_temp_c,
      max_temp_c: v.max_temp_c
    }))
  ];

  const { min_safe_temp_c, max_safe_temp_c } = computeSafeRange(combined);
  if (min_safe_temp_c > max_safe_temp_c) {
    throw new AppError(
      422,
      'ERR_INCOMPATIBLE_VACCINE_TEMP',
      'Vaksin tidak bisa dimasukkan ke kotak yang sama karena kebutuhan suhu penyimpanannya berbeda.'
    );
  }
  return { min_safe_temp_c, max_safe_temp_c };
}

function recalculateBoxSafeRange(boxId) {
  const activeItems = getActiveBoxItems(boxId);
  const { min_safe_temp_c, max_safe_temp_c } = computeSafeRange(activeItems);
  db.prepare(`
    UPDATE cold_boxes
    SET min_safe_temp_c = ?, max_safe_temp_c = ?
    WHERE id = ?
  `).run(min_safe_temp_c, max_safe_temp_c, boxId);
  return { min_safe_temp_c, max_safe_temp_c, activeItems };
}

function buildRouteDisplay(box, shipment, warehouseName, facilityName, manufacturerName) {
  if (shipment) {
    if (shipment.shipment_type === 'gudang_ke_puskesmas') {
      return `Dalam Perjalanan: ${warehouseName || 'Gudang'} → ${facilityName || 'Puskesmas'}`;
    }
    if (shipment.shipment_type === 'pabrik_ke_gudang') {
      return `Dalam Perjalanan: ${manufacturerName || 'Pabrik'} → ${warehouseName || 'Gudang'}`;
    }
  }
  if (box.custody_type === 'warehouse') {
    return `Tersimpan di ${warehouseName || 'Gudang Farmasi'}`;
  }
  if (box.custody_type === 'facility') {
    return `Berada di ${facilityName || 'Puskesmas'}`;
  }
  if (box.custody_type === 'manufacturer') {
    return `Siap di ${manufacturerName || 'Pabrik Vaksin'}`;
  }
  return 'Dalam Pengiriman';
}

function hydrateBoxes(rawBoxes) {
  if (!rawBoxes || rawBoxes.length === 0) return [];

  const getItemsStmt = db.prepare(`
    SELECT
      bi.id, bi.box_id, bi.batch_id, bi.vaccine_id, bi.quantity_doses,
      bi.status, bi.packed_at,
      b.batch_code, b.expiry_date, b.status AS batch_status,
      v.sku_code, v.name AS vaccine_name, v.min_temp_c, v.max_temp_c, v.doses_per_vial
    FROM box_items bi
    JOIN batches b ON bi.batch_id = b.id
    JOIN vaccines v ON bi.vaccine_id = v.id
    WHERE bi.box_id = ? AND bi.status IN ('di_dalam_kotak', 'terkarantina')
    ORDER BY bi.status ASC, b.expiry_date ASC, bi.id ASC
  `);

  const getActiveAlarmStmt = db.prepare(`
    SELECT *
    FROM temperature_alarms
    WHERE box_id = ? AND status IN ('aktif', 'diketahui')
    ORDER BY id DESC
    LIMIT 1
  `);

  const getShipmentStmt = db.prepare(`
    SELECT s.*, r.order_number, p.po_number
    FROM shipments s
    LEFT JOIN requisitions r ON s.requisition_id = r.id
    LEFT JOIN purchase_orders p ON s.po_id = p.id
    WHERE s.id = ?
  `);

  return rawBoxes.map((box) => {
    const rawItems = getItemsStmt.all(box.id);
    const items = box.health_status === 'terkarantina'
      ? rawItems
      : rawItems.filter((i) => i.status === 'di_dalam_kotak');
    const activeItemsOnly = items.filter((i) => i.status === 'di_dalam_kotak');
    const activeAlarm = getActiveAlarmStmt.get(box.id) || null;
    const shipment = box.active_shipment_id ? getShipmentStmt.get(box.active_shipment_id) : null;

    const totalDoses = activeItemsOnly.reduce((sum, item) => sum + item.quantity_doses, 0);
    const maxCapacityDoses = Number(box.max_capacity_doses || getDefaultBoxCapacity(box.box_category));
    const remainingCapacityDoses = Math.max(0, maxCapacityDoses - totalDoses);
    const routeText = buildRouteDisplay(
      box,
      shipment,
      box.warehouse_name,
      box.facility_name,
      box.manufacturer_name
    );

    return {
      ...box,
      items: activeItemsOnly,
      all_items: items,
      total_doses: totalDoses,
      max_capacity_doses: maxCapacityDoses,
      remaining_capacity_doses: remainingCapacityDoses,
      vaccine_count: new Set(activeItemsOnly.map((i) => i.vaccine_id)).size,
      active_alarm: activeAlarm,
      active_shipment: shipment,
      route_label: routeText
    };
  });
}

function getBoxWithMetaByIdOrCode(boxIdOrCode) {
  const isNum = /^\d+$/.test(String(boxIdOrCode));
  const query = `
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
    WHERE ${isNum ? 'cb.id = ?' : 'UPPER(cb.box_code) = UPPER(?)'}
  `;
  return db.prepare(query).get(isNum ? Number(boxIdOrCode) : String(boxIdOrCode).trim());
}

function parseArrivalTempPayload(body = {}) {
  const rawArrivalTemp = body.arrival_temp_c;
  const hasArrivalTemp =
    rawArrivalTemp !== undefined &&
    rawArrivalTemp !== null &&
    rawArrivalTemp !== '' &&
    typeof rawArrivalTemp !== 'boolean';
  const arrivalTemp = hasArrivalTemp ? Number(rawArrivalTemp) : NaN;
  if (hasArrivalTemp && (!Number.isFinite(arrivalTemp) || arrivalTemp < -80 || arrivalTemp > 60)) {
    return {
      error: 'Nilai suhu kedatangan harus berupa angka valid antara -80.0°C hingga +60.0°C.'
    };
  }

  const boxTempMap = new Map();
  if (body.box_temps !== undefined) {
    if (!Array.isArray(body.box_temps) || body.box_temps.length === 0) {
      return {
        error: 'Daftar suhu kotak pendingin harus berisi minimal satu entri yang valid.'
      };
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
        return {
          error: 'Setiap kotak pendingin harus memiliki ID kotak dan nilai suhu kedatangan yang valid (-80°C s.d. +60°C).'
        };
      }
      boxTempMap.set(bId, numBt);
    }
  }

  return { error: null, arrivalTemp, boxTempMap };
}

module.exports = {
  BOX_CAPACITY_BY_CATEGORY,
  FACILITY_ORDER_LIMITS,
  getDefaultBoxCapacity,
  parseStrictPositiveInt,
  parseStrictNonNegativeInt,
  isValidCalendarDate,
  isValidIndonesianPhone,
  assertBoxCapacityNotExceeded,
  computeSafeRange,
  getActiveBoxItems,
  getQuarantinedBoxItems,
  validateVaccinesCompatibility,
  recalculateBoxSafeRange,
  hydrateBoxes,
  getBoxWithMetaByIdOrCode,
  buildRouteDisplay,
  getLocalTodayIso,
  isBatchExpired,
  assertBoxHealthyForPacking,
  parseArrivalTempPayload
};
