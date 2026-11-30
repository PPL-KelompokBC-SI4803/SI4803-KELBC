const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authMiddleware } = require('../middlewares/authMiddleware');
const { asyncHandler } = require('../services/errors');

router.post('/login', asyncHandler(authController.login));
router.post('/register', asyncHandler(authController.register));
router.get('/regions', asyncHandler(authController.publicRegions));
router.get('/me', authMiddleware, asyncHandler(authController.me));

module.exports = router;
