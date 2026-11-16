const express = require('express');
const router = express.Router();
const outboundController = require('../controllers/outboundController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');

// PBI 4 (PPLBC-4): Pengeluaran Stok Berbasis FEFO & Multi-Batch
// Hak akses dibatasi hanya untuk staf gudang farmasi dan admin dinkes
router.post('/preview', authMiddleware, roleGuard('gudang', 'dinkes'), outboundController.calculateAllocation);
router.post('/allocate', authMiddleware, roleGuard('gudang', 'dinkes'), outboundController.createOutboundAllocation);
router.get('/history', authMiddleware, roleGuard('gudang', 'dinkes'), outboundController.getOutboundHistory);

module.exports = router;
