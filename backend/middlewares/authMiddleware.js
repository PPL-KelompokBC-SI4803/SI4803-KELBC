const jwt = require('jsonwebtoken');
const { db } = require('../config/database');
const { getRuntimeSecret } = require('../config/runtimeSecrets');
const { sendError } = require('../services/errors');

const JWT_SECRET = getRuntimeSecret('JWT_SECRET', { sharedDev: true });

function fetchActiveUserById(userId) {
  return db
    .prepare(`
      SELECT
        u.id, u.username, u.email, u.role_id, u.region_id,
        u.warehouse_id, u.facility_id, u.manufacturer_id,
        u.name, u.role_title, u.avatar, u.status,
        r.role_name AS role,
        reg.region_name, reg.code AS region_code,
        w.name AS warehouse_name, w.code AS warehouse_code,
        f.name AS facility_name, f.code AS facility_code, f.default_warehouse_id,
        m.name AS manufacturer_name, m.code AS manufacturer_code
      FROM users u
      JOIN roles r ON u.role_id = r.id
      LEFT JOIN regions reg ON u.region_id = reg.id
      LEFT JOIN warehouses w ON u.warehouse_id = w.id
      LEFT JOIN facilities f ON u.facility_id = f.id
      LEFT JOIN manufacturers m ON u.manufacturer_id = m.id
      WHERE u.id = ?
    `)
    .get(userId);
}

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0] === 'Bearer' && parts[1]) {
      return parts[1].trim();
    }
  }
  if (req.query && typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

function authMiddleware(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Sesi masuk Anda tidak ditemukan. Silakan masuk kembali.');
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Sesi masuk Anda telah berakhir. Silakan masuk kembali.');
    }
    return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Sesi masuk tidak sah. Silakan masuk kembali.');
  }

  const userId = decoded.id || Number(decoded.sub);
  const freshUser = fetchActiveUserById(userId);
  if (!freshUser) {
    return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Akun tidak ditemukan. Silakan masuk kembali.');
  }

  if (freshUser.status !== 'approved') {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Akun Anda belum aktif atau dinonaktifkan oleh Admin Dinas Kesehatan.'
    );
  }

  req.user = freshUser;
  next();
}

module.exports = {
  authMiddleware,
  fetchActiveUserById,
  JWT_SECRET
};
