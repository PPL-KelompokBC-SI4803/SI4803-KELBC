const express = require('express');
const router = express.Router();
const telemetryController = require('../controllers/telemetryController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/temperature-logs', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.getTemperatureLogs));
router.get('/alarms', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.getAlarms));
router.patch('/alarms/:id/acknowledge', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(telemetryController.acknowledgeAlarm));
router.post('/alarms/:id/quarantine', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas'), asyncHandler(telemetryController.quarantineAlarm));

module.exports = router;
