const express = require('express');
const router = express.Router();
const simulatorController = require('../controllers/simulatorController');
const { simulatorAuth } = require('../middlewares/simulatorAuth');
const { asyncHandler } = require('../services/errors');

router.get('/boxes', simulatorAuth, asyncHandler(simulatorController.getSimulatorBoxes));
router.post('/boxes/:boxId/temperature', simulatorAuth, asyncHandler(simulatorController.recordBoxTemperature));

module.exports = router;
