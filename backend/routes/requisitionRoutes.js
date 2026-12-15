const express = require('express');
const router = express.Router();
const requisitionController = require('../controllers/requisitionController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), asyncHandler(requisitionController.getRequisitions));
router.get('/:id', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), asyncHandler(requisitionController.getRequisitionById));
router.post('/', authMiddleware, roleGuard('puskesmas', 'dinkes'), asyncHandler(requisitionController.createRequisition));
router.patch('/:id/review', authMiddleware, roleGuard('dinkes'), asyncHandler(requisitionController.reviewRequisition));
router.post('/:id/fefo-preview', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(requisitionController.fefoPreview));
router.post('/:id/pack-and-dispatch', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(requisitionController.packAndDispatch));

module.exports = router;
