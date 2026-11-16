const { db } = require('../config/database');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middlewares/authMiddleware');

const ROLE_VIEWS_CONFIG = {
  dinkes: {
    defaultView: 'overview',
    allowedViews: ['overview', 'telemetry', 'fefo', 'stok', 'faskes', 'procurement', 'gps']
  },
  gudang: {
    defaultView: 'fefo',
    allowedViews: ['fefo', 'stok', 'telemetry', 'overview', 'gps']
  },
  puskesmas: {
    defaultView: 'faskes',
    allowedViews: ['faskes', 'stok', 'overview']
  },
  kurir: {
    defaultView: 'telemetry',
    allowedViews: ['telemetry', 'gps', 'overview']
  },
  produsen: {
    defaultView: 'procurement',
    allowedViews: ['procurement', 'overview']
  }
};

function login(req, res) {
  try {
    const body = req.body || {};
    const searchIdentifier = String(body.email || body.username || body.identifier || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!searchIdentifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email/username dan kata sandi wajib diisi.'
      });
    }

    // Lookup user in SQLite
    const userQuery = db.prepare(`
      SELECT 
        u.id, u.username, u.email, u.password_hash, u.role_id, u.region_id,
        u.name, u.role_title, u.facility, u.avatar, u.default_view,
        r.role_name, reg.region_name
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      LEFT JOIN regions reg ON u.region_id = reg.id
      WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.username) = LOWER(?)
    `);

    const user = userQuery.get(searchIdentifier, searchIdentifier);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Pengguna tidak ditemukan. Masukkan email atau username demo yang valid.'
      });
    }

    // Verify bcrypt password hash
    const isPasswordValid = bcrypt.compareSync(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Kata sandi salah. Verifikasi hash bcrypt gagal.'
      });
    }

    // Get permissions from role_permissions
    const permsQuery = db.prepare(`
      SELECT p.action, p.resource
      FROM role_permissions rp
      JOIN permissions p ON rp.permission_id = p.id
      WHERE rp.role_id = ?
    `);
    const permissions = permsQuery.all(user.role_id);
    const permissionStrings = permissions.map(p => `${p.action}:${p.resource}`);

    const roleConfig = ROLE_VIEWS_CONFIG[user.role_name] || {
      defaultView: user.default_view || 'overview',
      allowedViews: ['overview']
    };

    const defaultView = user.default_view || roleConfig.defaultView;
    const allowedViews = roleConfig.allowedViews;
    const resolvedRoleTitle = user.role_title || `${user.name || user.username} (${user.role_name})`;

    const now = Math.floor(Date.now() / 1000);
    const tokenPayload = {
      sub: String(user.id),
      id: user.id,
      name: user.name || user.username,
      email: user.email,
      username: user.username,
      role: user.role_name,
      roleTitle: resolvedRoleTitle,
      facility: user.facility,
      avatar: user.avatar,
      region: user.region_name,
      permissions: permissionStrings,
      defaultView: defaultView,
      allowedViews: allowedViews,
      iss: 'vaxchain-auth-service',
      aud: 'vaxchain-client-app'
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '24h' });

    return res.status(200).json({
      success: true,
      message: 'Login berhasil.',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        role: user.role_name,
        roleTitle: resolvedRoleTitle,
        facility: user.facility,
        avatar: user.avatar,
        region: user.region_name,
        defaultView,
        allowedViews,
        permissions: permissionStrings
      }
    });
  } catch (err) {
    console.error('[AuthController.login] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat memproses login.'
    });
  }
}

function me(req, res) {
  try {
    const userId = req.user.id || req.user.sub;
    const userQuery = db.prepare(`
      SELECT 
        u.id, u.username, u.email, u.name, u.role_title, u.facility, u.avatar, u.default_view,
        r.role_name, reg.region_name
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      LEFT JOIN regions reg ON u.region_id = reg.id
      WHERE u.id = ?
    `);

    const user = userQuery.get(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Data pengguna tidak ditemukan di database.'
      });
    }

    const resolvedRoleTitle = user.role_title || `${user.name} (${user.role_name})`;

    return res.status(200).json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
        role: user.role_name,
        roleTitle: resolvedRoleTitle,
        facility: user.facility,
        avatar: user.avatar,
        region: user.region_name,
        defaultView: user.default_view
      }
    });
  } catch (err) {
    console.error('[AuthController.me] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat profil pengguna.'
    });
  }
}

module.exports = {
  login,
  me
};
