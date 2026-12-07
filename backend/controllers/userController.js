const { db } = require('../config/database');
const { sendSuccess, sendError } = require('../services/errors');
const sseHub = require('../services/sseHub');

function getUsers(req, res) {
  const { status, region_id: rawRegionId } = req.query || {};
  const allowedStatuses = ['pending', 'approved', 'rejected', 'inactive'];
  const whereClauses = [];
  const params = [];

  if (status && allowedStatuses.includes(String(status))) {
    whereClauses.push('u.status = ?');
    params.push(String(status));
  }

  if (rawRegionId !== undefined && rawRegionId !== '' && String(rawRegionId) !== 'all') {
    const trimmedRegion = String(rawRegionId).trim();
    if (!/^\d+$/.test(trimmedRegion) || Number(trimmedRegion) <= 0) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID wilayah tidak valid.');
    }
    whereClauses.push('u.region_id = ?');
    params.push(Number(trimmedRegion));
  }

  let sql = `
    SELECT
      u.id, u.username, u.email, u.name, u.role_title, u.requested_facility_note,
      u.avatar, u.status, u.region_id, u.warehouse_id, u.facility_id, u.manufacturer_id,
      u.approved_by, u.approved_at, u.created_at,
      r.role_name AS role,
      reg.region_name, reg.code AS region_code,
      w.name AS warehouse_name, w.code AS warehouse_code,
      f.name AS facility_name, f.code AS facility_code,
      m.name AS manufacturer_name, m.code AS manufacturer_code
    FROM users u
    JOIN roles r ON u.role_id = r.id
    LEFT JOIN regions reg ON u.region_id = reg.id
    LEFT JOIN warehouses w ON u.warehouse_id = w.id
    LEFT JOIN facilities f ON u.facility_id = f.id
    LEFT JOIN manufacturers m ON u.manufacturer_id = m.id
  `;

  if (whereClauses.length > 0) {
    sql += ` WHERE ${whereClauses.join(' AND ')}`;
  }

  sql += `
    ORDER BY
      CASE WHEN u.status = 'pending' THEN 0 ELSE 1 END,
      u.id DESC
  `;

  const users = db.prepare(sql).all(...params);
  const pendingCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'pending'").get().cnt;

  return sendSuccess(res, 200, 'Daftar akun pengguna berhasil dimuat.', users, {
    total: users.length,
    pending_count: pendingCount
  });
}

function approveUser(req, res) {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return sendError(res, 400, 'ERR_BAD_REQUEST', 'ID pengguna tidak valid.');
  }

  const target = db
    .prepare(`
      SELECT u.*, r.role_name AS role
      FROM users u
      JOIN roles r ON u.role_id = r.id
      WHERE u.id = ?
    `)
    .get(targetId);

  if (!target) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Akun pengguna tidak ditemukan.');
  }

  const body = req.body || {};
  const nextStatus = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  if (!['approved', 'rejected', 'inactive'].includes(nextStatus)) {
    return sendError(
      res,
      400,
      'ERR_BAD_REQUEST',
      'Status persetujuan harus disetujui, ditolak, atau dinonaktifkan.'
    );
  }

  // Self-protection guard
  if (target.id === req.user.id && nextStatus !== 'approved') {
    return sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Anda tidak dapat menolak atau menonaktifkan akun Anda sendiri.'
    );
  }

  let regionId = body.region_id !== undefined && body.region_id !== null && body.region_id !== ''
    ? Number(body.region_id)
    : target.region_id;
  let warehouseId = body.warehouse_id !== undefined && body.warehouse_id !== null && body.warehouse_id !== ''
    ? Number(body.warehouse_id)
    : target.warehouse_id;
  let facilityId = body.facility_id !== undefined && body.facility_id !== null && body.facility_id !== ''
    ? Number(body.facility_id)
    : target.facility_id;
  let manufacturerId = body.manufacturer_id !== undefined && body.manufacturer_id !== null && body.manufacturer_id !== ''
    ? Number(body.manufacturer_id)
    : target.manufacturer_id;

  if (nextStatus === 'approved') {
    if (!Number.isInteger(regionId) || regionId <= 0) {
      return sendError(
        res,
        422,
        'ERR_DOMAIN_VALIDATION',
        'Wilayah tugas wajib ditentukan sebelum menyetujui akun.'
      );
    }
    const regionExists = db.prepare('SELECT id FROM regions WHERE id = ?').get(regionId);
    if (!regionExists) {
      return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Wilayah yang dipilih tidak ditemukan.');
    }

    if (target.role === 'gudang') {
      if (!Number.isInteger(warehouseId) || warehouseId <= 0) {
        return sendError(
          res,
          422,
          'ERR_DOMAIN_VALIDATION',
          'Gudang Farmasi penempatan wajib dipilih untuk akun Petugas Gudang.'
        );
      }
      const wh = db.prepare('SELECT id, region_id FROM warehouses WHERE id = ?').get(warehouseId);
      if (!wh) {
        return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Gudang Farmasi yang dipilih tidak ditemukan.');
      }
      regionId = wh.region_id;
      facilityId = null;
      manufacturerId = null;
    } else if (target.role === 'puskesmas') {
      if (!Number.isInteger(facilityId) || facilityId <= 0) {
        return sendError(
          res,
          422,
          'ERR_DOMAIN_VALIDATION',
          'Puskesmas penempatan wajib dipilih untuk akun Petugas Puskesmas.'
        );
      }
      const fac = db.prepare('SELECT id, region_id FROM facilities WHERE id = ?').get(facilityId);
      if (!fac) {
        return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Puskesmas yang dipilih tidak ditemukan.');
      }
      regionId = fac.region_id;
      warehouseId = null;
      manufacturerId = null;
    } else if (target.role === 'produsen') {
      if (!Number.isInteger(manufacturerId) || manufacturerId <= 0) {
        return sendError(
          res,
          422,
          'ERR_DOMAIN_VALIDATION',
          'Perusahaan Produsen Vaksin wajib dipilih untuk akun Produsen.'
        );
      }
      const mfg = db.prepare('SELECT id FROM manufacturers WHERE id = ?').get(manufacturerId);
      if (!mfg) {
        return sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Produsen yang dipilih tidak ditemukan.');
      }
      warehouseId = null;
      facilityId = null;
    } else if (target.role === 'dinkes') {
      warehouseId = null;
      facilityId = null;
      manufacturerId = null;
    }

    db.prepare(`
      UPDATE users
      SET status = 'approved',
          region_id = ?,
          warehouse_id = ?,
          facility_id = ?,
          manufacturer_id = ?,
          approved_by = ?,
          approved_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(regionId, warehouseId, facilityId, manufacturerId, req.user.id, targetId);
  } else {
    db.prepare(`
      UPDATE users
      SET status = ?,
          approved_by = ?,
          approved_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(nextStatus, req.user.id, targetId);
  }

  const updated = db
    .prepare(`
      SELECT
        u.id, u.username, u.email, u.name, u.role_title, u.requested_facility_note,
        u.avatar, u.status, u.region_id, u.warehouse_id, u.facility_id, u.manufacturer_id,
        u.approved_by, u.approved_at, u.created_at,
        r.role_name AS role,
        reg.region_name,
        w.name AS warehouse_name,
        f.name AS facility_name,
        m.name AS manufacturer_name
      FROM users u
      JOIN roles r ON u.role_id = r.id
      LEFT JOIN regions reg ON u.region_id = reg.id
      LEFT JOIN warehouses w ON u.warehouse_id = w.id
      LEFT JOIN facilities f ON u.facility_id = f.id
      LEFT JOIN manufacturers m ON u.manufacturer_id = m.id
      WHERE u.id = ?
    `)
    .get(targetId);

  sseHub.syncUserStream(targetId, updated);

  const labelMap = {
    approved: 'disetujui dan diaktifkan',
    rejected: 'ditolak',
    inactive: 'dinonaktifkan'
  };

  return sendSuccess(
    res,
    200,
    `Akun ${updated.name} (${updated.email}) berhasil ${labelMap[nextStatus]}.`,
    updated
  );
}

module.exports = {
  getUsers,
  approveUser
};
