const { sendError } = require('../services/errors');

const SIMULATOR_API_KEY = process.env.SIMULATOR_API_KEY || 'vaxchain-sim-dev-key-2026';

function simulatorAuth(req, res, next) {
  const providedKey = req.headers['x-simulator-key'];
  if (!providedKey || providedKey !== SIMULATOR_API_KEY) {
    return sendError(
      res,
      401,
      'ERR_UNAUTHORIZED',
      'Kunci akses simulator tidak valid atau tidak disertakan.'
    );
  }
  next();
}

module.exports = {
  simulatorAuth,
  SIMULATOR_API_KEY
};
