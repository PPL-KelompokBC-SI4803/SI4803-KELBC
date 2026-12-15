const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middlewares/authMiddleware');
const sseHub = require('../services/sseHub');

router.get('/stream', authMiddleware, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });
  res.flushHeaders?.();
  sseHub.addClient(res, req.user);
  sseHub.sendSseEvent(res, 'connected', {
    user_id: req.user.id,
    role: req.user.role,
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
