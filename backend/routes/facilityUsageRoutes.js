const express = require('express');
const router = express.Router();
const facilityUsageController = require('../controllers/facilityUsageController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('puskesmas'), asyncHandler(facilityUsageController.getDailyFacilityUsage));
router.post('/', authMiddleware, roleGuard('puskesmas'), asyncHandler(facilityUsageController.createOrUpdateFacilityUsage));

module.exports = router;
