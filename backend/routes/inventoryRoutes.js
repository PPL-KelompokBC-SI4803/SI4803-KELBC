const express = require('express');
const router = express.Router();
const inventoryController = require('../controllers/inventoryController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');

// Batches list for Gudang and Dinkes
router.get('/batches', authMiddleware, roleGuard('dinkes', 'gudang'), inventoryController.getFefoBatches);

// PBI 10: Form pelaporan insiden suhu & Lock Batch menjadi Terkarantina
// Dapat diakses oleh Petugas Puskesmas, Pengelola Gudang, dan Admin Dinkes
router.post('/quarantine', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), inventoryController.lockQuarantineBatch);

// PBI 10: Ambil riwayat insiden suhu cold chain
router.get('/incidents', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), inventoryController.getIncidents);

// PBI 10 Kriteria 3: Alokasi pengeluaran stok (dengan pemblokiran otomatis atas batch terkarantina)
router.post('/outbound', authMiddleware, roleGuard('dinkes', 'gudang'), inventoryController.allocateOutbound);

module.exports = router;
