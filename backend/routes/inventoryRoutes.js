const express = require('express');
const router = express.Router();
const inventoryController = require('../controllers/inventoryController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');

// Public or protected: can be accessed by authenticated users with gudang or dinkes role
router.get('/batches', authMiddleware, roleGuard('dinkes', 'gudang'), inventoryController.getFefoBatches);

module.exports = router;
