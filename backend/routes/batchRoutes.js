const express = require('express');
const router = express.Router();
const batchController = require('../controllers/batchController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(batchController.getBatches));
router.get('/:id', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(batchController.getBatchById));
router.post('/inbound', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(batchController.createInboundBatch));

module.exports = router;
