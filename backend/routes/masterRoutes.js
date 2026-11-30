const express = require('express');
const router = express.Router();
const masterController = require('../controllers/masterController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/master/catalog', authMiddleware, asyncHandler(masterController.getCatalog));
router.get('/overview', authMiddleware, roleGuard('dinkes'), asyncHandler(masterController.getOverview));

module.exports = router;
