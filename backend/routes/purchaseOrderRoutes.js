const express = require('express');
const router = express.Router();
const purchaseOrderController = require('../controllers/purchaseOrderController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('dinkes', 'produsen', 'gudang'), asyncHandler(purchaseOrderController.getPurchaseOrders));
router.get('/demand-summary', authMiddleware, roleGuard('dinkes'), asyncHandler(purchaseOrderController.getDemandSummary));
router.get('/:id', authMiddleware, roleGuard('dinkes', 'produsen', 'gudang'), asyncHandler(purchaseOrderController.getPurchaseOrderById));
router.post('/', authMiddleware, roleGuard('dinkes'), asyncHandler(purchaseOrderController.createPurchaseOrder));
router.patch('/:id/validate', authMiddleware, roleGuard('produsen'), asyncHandler(purchaseOrderController.validatePurchaseOrder));
router.post('/:id/dispatch', authMiddleware, roleGuard('produsen'), asyncHandler(purchaseOrderController.dispatchPurchaseOrder));
router.post('/:id/receive', authMiddleware, roleGuard('gudang', 'dinkes'), asyncHandler(purchaseOrderController.receivePurchaseOrder));

module.exports = router;
