const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { asyncHandler } = require('../services/errors');

router.get('/', authMiddleware, asyncHandler(notificationController.getNotifications));
router.patch('/read-all', authMiddleware, asyncHandler(notificationController.markAllRead));
router.patch('/:id/read', authMiddleware, asyncHandler(notificationController.markNotificationRead));

module.exports = router;
