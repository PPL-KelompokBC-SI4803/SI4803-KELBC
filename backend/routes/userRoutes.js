const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { roleGuard } = require('../middlewares/roleGuard');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, roleGuard('dinkes'), asyncHandler(userController.getUsers));
router.patch('/:id/approval', authMiddleware, roleGuard('dinkes'), asyncHandler(userController.approveUser));

module.exports = router;
