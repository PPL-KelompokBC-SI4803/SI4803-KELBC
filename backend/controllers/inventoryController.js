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

module.exports = {
  getFefoBatches
};
