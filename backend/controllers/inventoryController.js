const { db } = require('../config/database');

function getFefoBatches(req, res) {
  try {
    const batches = db.prepare(`
      SELECT 
        id, batch_code, vaccine_name, manufacturer, quantity,
        expiry_date, arrival_temp, chamber, status, created_at
      FROM batches
      ORDER BY expiry_date ASC
    `).all();

    const totalStock = batches.reduce((sum, b) => sum + (b.quantity || 0), 0);
    const activeBatchesCount = batches.length;

    return res.status(200).json({
      success: true,
      data: batches,
      meta: {
        totalStock,
        totalBatches: activeBatchesCount
      }
    });
  } catch (err) {
    console.error('[InventoryController.getFefoBatches] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil data inventaris FEFO dari database.'
    });
  }
}

/**
 * PBI 10: Lock Batch & Quarantine Temperature Incident
 * Mengubah status batch menjadi "Terkarantina" dan menyimpan laporan insiden suhu
 */
function lockQuarantineBatch(req, res) {
  try {
    const body = req.body || {};
    const batchCode = String(body.batchCode || '').trim().toUpperCase();
    const cause = String(body.cause || '').trim();
    const extremeTemp = parseFloat(body.extremeTemp);
    const exposureDuration = String(body.exposureDuration || '').trim();
    const notes = String(body.notes || '').trim();
    const photoUrl = String(body.photoUrl || '').trim();
    const actionTaken = String(body.actionTaken || 'Karantina Sementara').trim();
    const sensorId = String(body.sensorId || '').trim();

    if (!batchCode) {
      return res.status(400).json({
        success: false,
        message: 'Nomor batch vaksin wajib ditentukan untuk tindakan karantina.'
      });
    }

    if (!cause) {
      return res.status(400).json({
        success: false,
        message: 'Penyebab insiden kerusakan suhu wajib dipilih.'
      });
    }

    if (isNaN(extremeTemp)) {
      return res.status(400).json({
        success: false,
        message: 'Suhu ekstrem tercatat wajib diisi dengan format angka valid.'
      });
    }

    // Critical Cold Chain Threshold: Safe range is +2.0°C to +8.0°C
    if (extremeTemp >= 2.0 && extremeTemp <= 8.0) {
      return res.status(400).json({
        success: false,
        message: `Suhu ekstrem tercatat (${extremeTemp}°C) masih dalam batas aman (+2.0°C s.d +8.0°C). Pelaporan insiden hanya untuk suhu < 2.0°C atau > 8.0°C.`
      });
    }

    if (!exposureDuration) {
      return res.status(400).json({
        success: false,
        message: 'Durasi paparan suhu ekstrem wajib diisi.'
      });
    }

    // Check if batch exists in database
    let batch = db.prepare('SELECT * FROM batches WHERE UPPER(batch_code) = ?').get(batchCode);
    let vaccineName = body.vaccineName || (batch ? batch.vaccine_name : 'Vaksin Terkarantina');

    if (batch) {
      vaccineName = batch.vaccine_name;
      db.prepare("UPDATE batches SET status = 'Terkarantina' WHERE id = ?").run(batch.id);
    } else {
      const insertNewBatch = db.prepare(`
        INSERT INTO batches (batch_code, vaccine_name, manufacturer, quantity, expiry_date, arrival_temp, chamber, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'Terkarantina')
      `);
      insertNewBatch.run(batchCode, vaccineName, body.manufacturer || 'PT Bio Farma', parseInt(body.quantity, 10) || 0, '2027-12-31', extremeTemp, 'Area Karantina');
    }

    const reporterName = (req.user && req.user.name) || 'Petugas Puskesmas / Gudang';
    const reporterRole = (req.user && req.user.role) || 'gudang';
    const reporterFacility = (req.user && req.user.facility) || 'Fasilitas Layanan Kesehatan / Gudang';

    const insertIncident = db.prepare(`
      INSERT INTO temperature_incidents (
        batch_code, vaccine_name, sensor_id, cause, extreme_temp,
        exposure_duration, notes, photo_url, action_taken,
        reported_by, reporter_role, facility, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Terkarantina')
    `);

    const result = insertIncident.run(
      batchCode,
      vaccineName,
      sensorId,
      cause,
      extremeTemp,
      exposureDuration,
      notes,
      photoUrl,
      actionTaken,
      reporterName,
      reporterRole,
      reporterFacility
    );

    const createdIncident = db.prepare('SELECT * FROM temperature_incidents WHERE id = ?').get(result.lastInsertRowid);
    const updatedBatch = db.prepare('SELECT * FROM batches WHERE UPPER(batch_code) = ?').get(batchCode);

    return res.status(200).json({
      success: true,
      message: `Batch '${batchCode}' berhasil dikunci dan berstatus TERKARANTINA. Seluruh transaksi pemakaian dan distribusi atas batch ini otomatis diblokir!`,
      data: {
        incident: createdIncident,
        batch: updatedBatch
      }
    });
  } catch (err) {
    console.error('[InventoryController.lockQuarantineBatch] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memproses karantina batch di database.'
    });
  }
}

/**
 * PBI 10: Ambil riwayat insiden suhu cold chain
 */
function getIncidents(req, res) {
  try {
    const incidents = db.prepare('SELECT * FROM temperature_incidents ORDER BY created_at DESC').all();
    return res.status(200).json({
      success: true,
      data: incidents
    });
  } catch (err) {
    console.error('[InventoryController.getIncidents] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil riwayat insiden suhu dari database.'
    });
  }
}

/**
 * PBI 10 Kriteria 3: Pemblokiran otomatis transaksi distribusi / pengeluaran atas batch terkarantina
 */
function allocateOutbound(req, res) {
  try {
    const body = req.body || {};
    const batchCode = String(body.batchCode || '').trim().toUpperCase();
    const qty = parseInt(body.quantity, 10);

    if (!batchCode || isNaN(qty) || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Kode batch dan jumlah dosis valid (> 0) wajib diisi.'
      });
    }

    const batch = db.prepare('SELECT * FROM batches WHERE UPPER(batch_code) = ?').get(batchCode);
    if (!batch) {
      return res.status(404).json({
        success: false,
        message: `Batch '${batchCode}' tidak ditemukan dalam database inventaris.`
      });
    }

    // Acceptance Criteria 3: Automatic blocking of all usage / distribution transactions for quarantined batches
    if (batch.status && batch.status.toLowerCase().includes('karantina')) {
      return res.status(400).json({
        success: false,
        message: `TRANSAKSI DITOLAK: Batch '${batchCode}' sedang dalam status TERKARANTINA (Quarantined) akibat insiden kerusakan suhu! Seluruh transaksi distribusi dan pemakaian diblokir demi keamanan pasien.`
      });
    }

    if (batch.quantity < qty) {
      return res.status(400).json({
        success: false,
        message: `Stok tidak mencukupi untuk batch ${batchCode}. Sisa stok: ${batch.quantity} vial, diminta: ${qty} vial.`
      });
    }

    db.prepare('UPDATE batches SET quantity = quantity - ? WHERE id = ?').run(qty, batch.id);
    const updated = db.prepare('SELECT * FROM batches WHERE id = ?').get(batch.id);

    return res.status(200).json({
      success: true,
      message: `Alokasi pengeluaran ${qty} vial dari batch ${batchCode} berhasil.`,
      data: updated
    });
  } catch (err) {
    console.error('[InventoryController.allocateOutbound] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memproses alokasi pengeluaran FEFO.'
    });
  }
}

module.exports = {
  getFefoBatches,
  lockQuarantineBatch,
  getIncidents,
  allocateOutbound
};
