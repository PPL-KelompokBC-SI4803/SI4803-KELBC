const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'vaxchain_super_secret_jwt_signature_key_sprint1_2026';

function authMiddleware(req, res, next) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    return res.status(401).json({
      success: false,
      message: 'Akses ditolak: Header Authorization Bearer token diperlukan.'
    });
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({
      success: false,
      message: 'Akses ditolak: Format token tidak valid (harus "Bearer <token>").'
    });
  }

  const token = parts[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Sesi token JWT telah kedaluwarsa (Expired). Silakan login ulang.'
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Token otentikasi tidak valid atau tanda tangan kriptografis rusak.'
    });
  }
}

module.exports = {
  authMiddleware,
  JWT_SECRET
};
