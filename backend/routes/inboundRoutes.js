const express = require('express');
const router = express.Router();
const inboundController = require('../controllers/inboundController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');

// PBI 3: Reception of batch at warehouse, protected for gudang & dinkes
router.post('/batch', authMiddleware, roleGuard('dinkes', 'gudang'), inboundController.createBatch);

module.exports = router;
