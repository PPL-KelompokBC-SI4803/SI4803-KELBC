const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../config/database');
const { JWT_SECRET, fetchActiveUserById } = require('../middlewares/authMiddleware');
const { sendSuccess, sendError } = require('../services/errors');
const {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
} = require('../services/notificationService');
const { parseStrictPositiveInt } = require('../services/boxService');

function login(req, res) {
  const body = req.body || {};
  const identifier = String(body.identifier || body.email || body.username || '').trim();
  const password = body.password;

  if (!identifier || typeof password !== 'string' || !password) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Email atau nama pengguna dan kata sandi wajib diisi.'
    );
  }

  const row = db
    .prepare(`
      SELECT u.id, u.password_hash, u.status
      FROM users u
      WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.username) = LOWER(?)
    `)
    .get(identifier, identifier);

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return sendError(
      res,
      401,
      'ERR_UNAUTHORIZED',
      'Email/nama pengguna atau kata sandi tidak sesuai.'
    );
  }

  if (row.status === 'pending') {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Akun Anda masih menunggu persetujuan dari Admin Dinas Kesehatan.',
      { status: 'pending' }
    );
  }

  if (row.status === 'rejected' || row.status === 'inactive') {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Akun Anda tidak aktif atau pendaftaran ditolak oleh Admin Dinas Kesehatan.',
      { status: row.status }
    );
  }

  const user = fetchActiveUserById(row.id);
  if (!user) {
    return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Data akun tidak ditemukan.');
  }

  const token = jwt.sign(
    {
      sub: String(user.id),
      id: user.id,
      role: user.role,
      region_id: user.region_id,
      warehouse_id: user.warehouse_id,
      facility_id: user.facility_id,
      manufacturer_id: user.manufacturer_id
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );

  return res.status(200).json({
    success: true,
    message: 'Berhasil masuk ke sistem.',
    token,
    user,
    data: { token, user }
  });
}

function isValidEmailFormat(email) {
  if (!email || /\s/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[0] || parts[1].length < 3) return false;
  return parts[1].slice(1, -1).includes('.');
}

function resolveRequestedFacilityNote(body) {
  if (typeof body.requested_facility_note === 'string') {
    return body.requested_facility_note.trim();
  }
  if (typeof body.facility === 'string') {
    return body.facility.trim();
  }
  return '';
}

function validateRegistrationFields(payload, res) {
  const { name, email, password, confirmPassword, role, regionId, requestedNote } = payload;

  if (!name || !email || !password || !confirmPassword || !role) {
    sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Mohon lengkapi nama lengkap, email, peran, wilayah, dan kata sandi.'
    );
    return false;
  }

  if (name.length > 120 || email.length > 120 || requestedNote.length > 200) {
    sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Panjang nama, email (maks. 120 karakter), atau catatan instansi (maks. 200 karakter) melebihi batas.'
    );
    return false;
  }

  if (!isValidEmailFormat(email)) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Format alamat email tidak valid.');
    return false;
  }

  if (!password.trim() || password.length < 6) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Kata sandi minimal harus terdiri dari 6 karakter dan tidak boleh hanya spasi.');
    return false;
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Kata sandi maksimal 72 karakter/byte.');
    return false;
  }

  if (password !== confirmPassword) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Konfirmasi kata sandi tidak cocok.');
    return false;
  }

  const allowedSelfRegisterRoles = ['gudang', 'puskesmas', 'produsen'];
  if (!allowedSelfRegisterRoles.includes(role)) {
    sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Pilihan peran tidak valid. Pilih antara Petugas Gudang, Petugas Puskesmas, atau Produsen Vaksin.'
    );
    return false;
  }

  if (!Number.isInteger(regionId) || regionId <= 0) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Wilayah kerja wajib dipilih.');
    return false;
  }

  return true;
}

function validateRegistrationReferences(email, role, regionId, res) {
  const regionRow = db.prepare('SELECT id, code, region_name FROM regions WHERE id = ?').get(regionId);
  if (!regionRow) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Wilayah yang dipilih tidak ditemukan.');
    return null;
  }
  if (regionRow.code === 'JTM-PROV' && role !== 'produsen') {
    sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Petugas Gudang dan Petugas Puskesmas wajib memilih wilayah Kota atau Kabupaten, bukan Provinsi.'
    );
    return null;
  }

  const existingEmail = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
    .get(email);
  if (existingEmail) {
    sendError(
      res,
      409,
      'ERR_CONFLICT',
      'Alamat email ini sudah terdaftar. Silakan masuk atau gunakan email lain.'
    );
    return null;
  }

  const roleRow = db.prepare('SELECT id, role_name FROM roles WHERE role_name = ?').get(role);
  if (!roleRow) {
    sendError(res, 400, 'ERR_BAD_REQUEST', 'Peran tidak ditemukan.');
    return null;
  }

  return { regionRow, roleRow };
}

function register(req, res) {
  const body = req.body || {};
  const payload = {
    name: typeof body.name === 'string' ? body.name.trim() : '',
    email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : '',
    password: typeof body.password === 'string' ? body.password : '',
    confirmPassword: typeof body.confirmPassword === 'string' ? body.confirmPassword : '',
    role: typeof body.role === 'string' ? body.role.trim().toLowerCase() : '',
    regionId: parseStrictPositiveInt(body.region_id),
    requestedNote: resolveRequestedFacilityNote(body)
  };

  if (!validateRegistrationFields(payload, res)) return;

  const refs = validateRegistrationReferences(payload.email, payload.role, payload.regionId, res);
  if (!refs) return;

  const { name, email, password, role, regionId, requestedNote } = payload;
  const { regionRow, roleRow } = refs;

  const baseUsername = email.split('@')[0].replace(/[^a-zA-Z0-9._]/g, '_') || 'pengguna';
  let username = baseUsername;
  if (db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username)) {
    username = `${baseUsername}_${Date.now().toString().slice(-4)}`;
  }

  const avatar =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'PG';

  const roleTitleMap = {
    gudang: 'Petugas Gudang Farmasi',
    puskesmas: 'Petugas Puskesmas',
    produsen: 'Produsen Vaksin'
  };
  const roleTitle = requestedNote
    ? `${roleTitleMap[role]} — ${requestedNote}`
    : `${roleTitleMap[role]} (${regionRow.region_name})`;

  const passwordHash = bcrypt.hashSync(password, 10);

  let createdUser;
  let createdNotifs = [];

  db.transaction(() => {
    const info = db
      .prepare(`
        INSERT INTO users (
          username, email, password_hash, role_id, region_id,
          warehouse_id, facility_id, manufacturer_id,
          name, role_title, requested_facility_note, avatar, status
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, 'pending')
      `)
      .run(username, email, passwordHash, roleRow.id, regionId, name, roleTitle, requestedNote || null, avatar);

    createdUser = db
      .prepare(`
        SELECT u.id, u.username, u.email, u.name, u.role_title, u.requested_facility_note,
               u.region_id, reg.region_name, r.role_name AS role, u.status, u.created_at
        FROM users u
        JOIN roles r ON u.role_id = r.id
        LEFT JOIN regions reg ON u.region_id = reg.id
        WHERE u.id = ?
      `)
      .get(info.lastInsertRowid);

    const dinkesIds = getApprovedUserIdsByFilter({ roles: ['dinkes'] });
    createdNotifs = createNotificationsForUsers(dinkesIds, {
      region_id: regionId,
      category: 'akun_baru',
      severity: 'info',
      title: `Pendaftaran Akun Baru: ${name}`,
      message: `${name} (${email}) mendaftar sebagai ${roleTitleMap[role]} di ${regionRow.region_name} dan menunggu persetujuan.`,
      reference_type: 'user',
      reference_id: createdUser.id
    });
  })();

  emitCreatedNotifications(createdNotifs);

  return res.status(201).json({
    success: true,
    message:
      'Pendaftaran akun berhasil dikirim. Akun Anda berstatus Menunggu Persetujuan Admin Dinas Kesehatan sebelum dapat digunakan untuk masuk.',
    data: createdUser,
    user: createdUser
  });
}

function me(req, res) {
  return res.status(200).json({
    success: true,
    message: 'Profil akun aktif berhasil dimuat.',
    data: req.user,
    user: req.user
  });
}

function publicRegions(req, res) {
  const regions = db.prepare('SELECT id, code, region_name FROM regions ORDER BY id ASC').all();
  return sendSuccess(res, 200, 'Daftar wilayah berhasil dimuat.', regions);
}

module.exports = {
  login,
  register,
  me,
  publicRegions
};
