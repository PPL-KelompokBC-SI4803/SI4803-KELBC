const express = require('express');
const router = express.Router();
const shipmentController = require('../controllers/shipmentController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(shipmentController.getShipments));
router.post('/schedule', authMiddleware, roleGuard('dinkes'), asyncHandler(shipmentController.scheduleShipment));
router.get('/:id', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(shipmentController.getShipmentById));
router.patch('/:id/schedule', authMiddleware, roleGuard('dinkes'), asyncHandler(shipmentController.updateShipmentSchedule));
router.patch('/:id/status', authMiddleware, roleGuard('dinkes', 'gudang', 'produsen'), asyncHandler(shipmentController.updateShipmentStatus));
router.patch('/:id/route-schedule', authMiddleware, roleGuard('dinkes', 'gudang', 'produsen'), asyncHandler(shipmentController.updateShipmentRouteSchedule));
router.post('/:id/bast', authMiddleware, roleGuard('puskesmas', 'gudang', 'dinkes'), asyncHandler(shipmentController.createBast));

module.exports = router;
