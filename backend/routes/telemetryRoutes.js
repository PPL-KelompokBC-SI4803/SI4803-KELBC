const express = require('express');
const router = express.Router();
const telemetryController = require('../controllers/telemetryController');
const simulatorController = require('../controllers/simulatorController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/temperature-logs', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.getTemperatureLogs));
router.get('/alarms', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.getAlarms));
router.patch('/alarms/:id/acknowledge', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.acknowledgeAlarm));
router.patch('/alarms/:id/mitigate', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(telemetryController.mitigateAlarm));
router.post('/alarms/:id/quarantine', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), asyncHandler(telemetryController.quarantineAlarm));
router.post('/alarms/simulate-excursion', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(simulatorController.simulateTemperatureExcursion));

module.exports = router;
