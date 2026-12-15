const { db } = require('../config/database');
const { AppError, sendSuccess, sendError } = require('../services/errors');

const WASTAGE_REASONS = new Set([
  'vial_pecah',
  'sisa_vial_lewat_batas_waktu_vvm_berubah',
  'suhu_kulkas_puskesmas_drop'
]);

function getTodayInJakarta() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function getFacilityId(user) {
  if (!Number.isInteger(user.facility_id) || user.facility_id <= 0) return null;
  const facility = db.prepare('SELECT id FROM facilities WHERE id = ?').get(user.facility_id);
  return facility ? facility.id : null;
}

function getReceivedBatches(facilityId) {
  return db.prepare(`
    SELECT
      b.id AS batch_id,
      b.vaccine_id,
      b.batch_code,
      b.expiry_date,
      b.status,
      v.name AS vaccine_name,
      SUM(ra.allocated_doses) AS received_doses
    FROM shipments s
    JOIN bast_records br
      ON br.shipment_id = s.id
      AND br.facility_id = s.facility_id
      AND br.condition_status = 'baik_lengkap'
    JOIN requisitions r
      ON r.id = s.requisition_id
      AND r.facility_id = s.facility_id
    JOIN requisition_items ri ON ri.requisition_id = r.id
    JOIN requisition_allocations ra ON ra.requisition_item_id = ri.id
    JOIN batches b ON b.id = ra.batch_id
    JOIN vaccines v ON v.id = b.vaccine_id
    WHERE s.facility_id = ?
      AND s.shipment_type = 'gudang_ke_puskesmas'
      AND s.status = 'diterima_bast'
      AND EXISTS (
        SELECT 1
        FROM shipment_boxes sb
        WHERE sb.shipment_id = s.id AND sb.box_id = ra.box_id
      )
      AND EXISTS (
        SELECT 1
        FROM box_items bi
        WHERE bi.box_id = ra.box_id
          AND bi.batch_id = ra.batch_id
          AND bi.status = 'diterima'
      )
    GROUP BY b.id, b.vaccine_id, b.batch_code, b.expiry_date, b.status, v.name
    ORDER BY b.expiry_date ASC, b.id ASC
  `).all(facilityId);
}

function getFacilityAvailableBatches(facilityId) {
  const receivedBatches = getReceivedBatches(facilityId);
  const usageTotals = db.prepare(`
    SELECT
      batch_id,
      SUM(administered_doses + wasted_doses) AS used_doses
    FROM facility_usage_records
    WHERE facility_id = ?
    GROUP BY batch_id
  `).all(facilityId);
  const usedByBatch = new Map(usageTotals.map((row) => [row.batch_id, row.used_doses]));
  return receivedBatches.map((batch) => ({
    ...batch,
    available_doses: Math.max(0, batch.received_doses - (usedByBatch.get(batch.batch_id) || 0))
  }));
}

function getWastageRate(administeredDoses, wastedDoses) {
  const total = administeredDoses + wastedDoses;
  return total === 0 ? 0 : Number(((wastedDoses / total) * 100).toFixed(2));
}

function getUsageRecord(facilityId, batchId, immunizationDate) {
  return db.prepare(`
    SELECT
      u.*,
      b.batch_code,
      v.name AS vaccine_name
    FROM facility_usage_records u
    JOIN batches b ON b.id = u.batch_id
    JOIN vaccines v ON v.id = b.vaccine_id
    WHERE u.facility_id = ? AND u.batch_id = ? AND u.immunization_date = ?
  `).get(facilityId, batchId, immunizationDate);
}

function withWastageRate(record) {
  return {
    ...record,
    total_opened_doses: record.administered_doses + record.wasted_doses,
    wastage_rate: getWastageRate(record.administered_doses, record.wasted_doses)
  };
}

function getDailyFacilityUsage(req, res) {
  const facilityId = getFacilityId(req.user);
  if (!facilityId) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Akun Puskesmas belum terhubung ke fasilitas yang valid.');
  }

  const date = req.query.date === undefined ? getTodayInJakarta() : req.query.date;
  if (!isValidDate(date)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal imunisasi tidak valid (gunakan format YYYY-MM-DD).');
  }
  if (date > getTodayInJakarta()) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal imunisasi tidak boleh di masa depan.');
  }

  const records = db.prepare(`
    SELECT
      u.*,
      b.batch_code,
      v.name AS vaccine_name
    FROM facility_usage_records u
    JOIN batches b ON b.id = u.batch_id
    JOIN vaccines v ON v.id = b.vaccine_id
    WHERE u.facility_id = ? AND u.immunization_date = ?
    ORDER BY b.batch_code ASC
  `).all(facilityId, date).map(withWastageRate);
  const recordsByBatch = new Map(records.map((record) => [record.batch_id, record]));
  const batches = getFacilityAvailableBatches(facilityId)
    .map((batch) => ({
      ...batch,
      current_date_record: recordsByBatch.get(batch.batch_id) || null
    }))
    .filter((batch) => batch.available_doses > 0 || batch.current_date_record);

  return sendSuccess(res, 200, 'Rekap pemakaian harian berhasil dimuat.', {
    date,
    batches,
    records
  });
}

function createOrUpdateFacilityUsage(req, res) {
  const facilityId = getFacilityId(req.user);
  if (!facilityId) {
    return sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Akun Puskesmas belum terhubung ke fasilitas yang valid.');
  }

  const body = req.body || {};
  const date = body.immunization_date;
  const rawBatchId = body.batch_id;
  const rawAdministered = body.administered_doses;
  const rawWasted = body.wasted_doses;

  if (!isValidDate(date)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal imunisasi tidak valid (gunakan format YYYY-MM-DD).');
  }
  if (date > getTodayInJakarta()) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Tanggal imunisasi tidak boleh di masa depan.');
  }
  if (typeof rawBatchId === 'boolean' || rawBatchId === null || rawBatchId === '') {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Batch vaksin wajib dipilih.');
  }
  const batchId = Number(rawBatchId);
  if (!Number.isInteger(batchId) || batchId <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID batch vaksin tidak valid.');
  }

  const parseDoseCount = (value) => {
    if (value === undefined || value === null || value === '' || typeof value === 'boolean') return NaN;
    return Number(value);
  };
  const administeredDoses = parseDoseCount(rawAdministered);
  const wastedDoses = parseDoseCount(rawWasted);
  if (
    !Number.isInteger(administeredDoses) ||
    administeredDoses < 0 ||
    !Number.isInteger(wastedDoses) ||
    wastedDoses < 0
  ) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Jumlah dosis disuntikkan dan rusak harus bilangan bulat >= 0.');
  }
  if (administeredDoses + wastedDoses <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Total dosis dibuka harus lebih dari 0.');
  }

  const wastageReason = wastedDoses > 0 ? body.wastage_reason : null;
  if (wastedDoses > 0 && !WASTAGE_REASONS.has(wastageReason)) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'Alasan dosis rusak wajib dipilih dari daftar yang tersedia.');
  }

  const batchExists = db.prepare('SELECT id FROM batches WHERE id = ?').get(batchId);
  if (!batchExists) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Batch vaksin tidak ditemukan.');
  }

  let saved;
  try {
    saved = db.transaction(() => {
      const receivedBatch = getReceivedBatches(facilityId).find((batch) => batch.batch_id === batchId);
      if (!receivedBatch) {
        throw new AppError(403, 'ERR_FORBIDDEN_SCOPE', 'Batch ini tidak tercatat sebagai penerimaan fasilitas Anda.');
      }

      const existing = db.prepare(`
        SELECT id
        FROM facility_usage_records
        WHERE facility_id = ? AND batch_id = ? AND immunization_date = ?
      `).get(facilityId, batchId, date);
      const otherUsage = existing
        ? db.prepare(`
            SELECT COALESCE(SUM(administered_doses + wasted_doses), 0) AS used_doses
            FROM facility_usage_records
            WHERE facility_id = ? AND batch_id = ? AND id != ?
          `).get(facilityId, batchId, existing.id).used_doses
        : db.prepare(`
            SELECT COALESCE(SUM(administered_doses + wasted_doses), 0) AS used_doses
            FROM facility_usage_records
            WHERE facility_id = ? AND batch_id = ?
          `).get(facilityId, batchId).used_doses;
      const availableDoses = receivedBatch.received_doses - otherUsage;
      const totalOpenedDoses = administeredDoses + wastedDoses;
      if (totalOpenedDoses > availableDoses) {
        throw new AppError(
          422,
          'ERR_INSUFFICIENT_STOCK',
          `Jumlah dosis dibuka (${totalOpenedDoses}) melebihi saldo batch fasilitas (${availableDoses} dosis).`
        );
      }

      if (existing) {
        db.prepare(`
          UPDATE facility_usage_records
          SET administered_doses = ?,
              wasted_doses = ?,
              wastage_reason = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(administeredDoses, wastedDoses, wastageReason, existing.id);
      } else {
        db.prepare(`
          INSERT INTO facility_usage_records (
            facility_id, batch_id, immunization_date,
            administered_doses, wasted_doses, wastage_reason
          ) VALUES (?, ?, ?, ?, ?, ?)
        `).run(facilityId, batchId, date, administeredDoses, wastedDoses, wastageReason);
      }

      return {
        status: existing ? 200 : 201,
        record: getUsageRecord(facilityId, batchId, date)
      };
    })();
  } catch (err) {
    if (err instanceof AppError) {
      return sendError(res, err.status, err.error_code, err.message);
    }
    throw err;
  }

  return sendSuccess(
    res,
    saved.status,
    saved.status === 201 ? 'Pemakaian vaksin berhasil dicatat.' : 'Rekap pemakaian vaksin berhasil diperbarui.',
    withWastageRate(saved.record)
  );
}

module.exports = {
  getDailyFacilityUsage,
  createOrUpdateFacilityUsage,
  getFacilityAvailableBatches
};
