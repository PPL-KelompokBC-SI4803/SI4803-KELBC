const express = require('express');
const router = express.Router();
const coldBoxController = require('../controllers/coldBoxController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/sensors/available', authMiddleware, roleGuard('gudang'), asyncHandler(coldBoxController.getAvailableSensors));
router.get('/', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(coldBoxController.getColdBoxes));
router.get('/:id', authMiddleware, roleGuard('dinkes', 'gudang', 'puskesmas', 'produsen'), asyncHandler(coldBoxController.getColdBoxById));
router.post('/', authMiddleware, roleGuard('dinkes', 'gudang', 'produsen'), asyncHandler(coldBoxController.createColdBox));
router.post('/:id/pair-sensor', authMiddleware, roleGuard('gudang'), asyncHandler(coldBoxController.pairSensor));
router.post('/:id/pack', authMiddleware, roleGuard('dinkes', 'gudang', 'produsen'), asyncHandler(coldBoxController.packColdBox));
router.post('/:id/release-quarantine', authMiddleware, roleGuard('dinkes', 'gudang'), asyncHandler(coldBoxController.releaseBoxQuarantine));

module.exports = router;
