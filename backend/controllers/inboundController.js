const { db } = require('../config/database');

function createBatch(req, res) {
  try {
    const {
      batchCode,
      vaccineName,
      manufacturer,
      quantity,
      expiryDate,
      arrivalTemp,
      chamber
    } = req.body;

    if (!batchCode || !vaccineName || !manufacturer || !quantity || !expiryDate || arrivalTemp === undefined || !chamber) {
      return res.status(400).json({
        success: false,
        message: 'Semua kolom formulir penerimaan batch inbound (PBI 3) wajib diisi!'
      });
    }

    const tempNum = parseFloat(arrivalTemp);
    if (isNaN(tempNum)) {
      return res.status(400).json({
        success: false,
        message: 'Format suhu tiba tidak valid. Harus berupa angka desimal derajat Celsius.'
      });
    }

    // Critical Cold Chain Safety Threshold: +2.0°C to +8.0°C
    if (tempNum < 2.0 || tempNum > 8.0) {
      return res.status(400).json({
        success: false,
        message: `Penerimaan batch ditolak! Suhu tiba (${tempNum}°C) berada di luar ambang batas aman (+2.0°C s.d +8.0°C). Batch berisiko rusak dan harus segera dikarantina!`
      });
    }

    const qtyNum = parseInt(quantity, 10);
    if (isNaN(qtyNum) || qtyNum <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Jumlah dosis/vial harus berupa bilangan bulat positif lebih besar dari 0.'
      });
    }

    const checkExisting = db.prepare('SELECT id FROM batches WHERE batch_code = ?').get(batchCode.trim());
    if (checkExisting) {
      return res.status(409).json({
        success: false,
        message: `Nomor batch '${batchCode}' sudah terdaftar dalam sistem inventaris.`
      });
    }

    const insertStmt = db.prepare(`
      INSERT INTO batches (batch_code, vaccine_name, manufacturer, quantity, expiry_date, arrival_temp, chamber, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Tersedia')
    `);

    const result = insertStmt.run(
      batchCode.trim().toUpperCase(),
      vaccineName.trim(),
      manufacturer.trim(),
      qtyNum,
      expiryDate,
      tempNum,
      chamber.trim()
    );

    const createdBatch = db.prepare('SELECT * FROM batches WHERE id = ?').get(result.lastInsertRowid);

    return res.status(201).json({
      success: true,
      message: `Batch '${batchCode}' berhasil didaftarkan ke inventaris gudang dan dialokasikan ke ${chamber}.`,
      data: createdBatch
    });
  } catch (err) {
    console.error('[InboundController.createBatch] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memproses penerimaan batch ke database SQLite.'
    });
  }
}

module.exports = {
  createBatch
};
