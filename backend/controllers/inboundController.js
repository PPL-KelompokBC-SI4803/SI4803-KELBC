const { db } = require('../config/database');

function createBatch(req, res) {
  try {
    const body = req.body || {};
    const batchCode = typeof body.batchCode === 'string' ? body.batchCode.trim() : String(body.batchCode || '').trim();
    const vaccineName = typeof body.vaccineName === 'string' ? body.vaccineName.trim() : String(body.vaccineName || '').trim();
    const manufacturer = typeof body.manufacturer === 'string' ? body.manufacturer.trim() : String(body.manufacturer || '').trim();
    const chamber = typeof body.chamber === 'string' ? body.chamber.trim() : String(body.chamber || '').trim();
    const expiryDate = typeof body.expiryDate === 'string' ? body.expiryDate.trim() : String(body.expiryDate || '').trim();
    const arrivalTemp = body.arrivalTemp;
    const quantity = body.quantity;

    if (!batchCode || !vaccineName || !manufacturer || quantity === undefined || !expiryDate || arrivalTemp === undefined || !chamber) {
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

    // Expiry date format check (YYYY-MM-DD)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || isNaN(Date.parse(expiryDate))) {
      return res.status(400).json({
        success: false,
        message: 'Format tanggal kedaluwarsa tidak valid (gunakan format YYYY-MM-DD).'
      });
    }

    const checkExisting = db.prepare('SELECT id FROM batches WHERE UPPER(batch_code) = ?').get(batchCode.toUpperCase());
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
      batchCode.toUpperCase(),
      vaccineName,
      manufacturer,
      qtyNum,
      expiryDate,
      tempNum,
      chamber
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
