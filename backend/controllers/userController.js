const { db } = require('../config/database');
const { sendSuccess, sendError } = require('../services/errors');
const { parseStrictPositiveInt } = require('../services/boxService');
const sseHub = require('../services/sseHub');

function getUsers(req, res) {
  const { status, region_id: rawRegionId } = req.query || {};
  const allowedStatuses = ['pending', 'approved', 'rejected', 'inactive'];
  const whereClauses = [];
  const params = [];

  if (status !== undefined && status !== '') {
    const normalizedStatus = String(status).trim();
    if (!allowedStatuses.includes(normalizedStatus)) {
      return sendError(res, 400, 'ERR_BAD_REQUEST', 'Filter status akun tidak valid.');
    }
    whereClauses.push('u.status = ?');
    params.push(normalizedStatus);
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

function parseOptionalInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return parseStrictPositiveInt(value);
}

function lookupPlacementEntity(entityId, sql, missingIdMessage, notFoundMessage, res) {
  if (!Number.isInteger(entityId) || entityId <= 0) {
    sendError(res, 422, 'ERR_DOMAIN_VALIDATION', missingIdMessage);
    return null;
  }
  const row = db.prepare(sql).get(entityId);
  if (!row) {
    sendError(res, 422, 'ERR_DOMAIN_VALIDATION', notFoundMessage);
    return null;
  }
  return row;
}

function resolveGudangPlacement(regionId, warehouseId, res) {
  const wh = lookupPlacementEntity(
    warehouseId,
    'SELECT id, region_id, is_active FROM warehouses WHERE id = ?',
    'Gudang Farmasi penempatan wajib dipilih untuk akun Petugas Gudang.',
    'Gudang Farmasi yang dipilih tidak ditemukan.',
    res
  );
  if (!wh) return null;
  if (!wh.is_active) {
    sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Gudang Farmasi yang dipilih sedang nonaktif.');
    return null;
  }
  if (wh.region_id !== regionId) {
    sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Wilayah tugas tidak sesuai dengan lokasi Gudang Farmasi yang dipilih.'
    );
    return null;
  }
  return { regionId: wh.region_id, warehouseId, facilityId: null, manufacturerId: null };
}

function resolvePuskesmasPlacement(regionId, facilityId, res) {
  const fac = lookupPlacementEntity(
    facilityId,
    'SELECT id, region_id FROM facilities WHERE id = ?',
    'Puskesmas penempatan wajib dipilih untuk akun Petugas Puskesmas.',
    'Puskesmas yang dipilih tidak ditemukan.',
    res
  );
  if (!fac) return null;
  if (fac.region_id !== regionId) {
    sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Wilayah tugas tidak sesuai dengan lokasi Puskesmas yang dipilih.'
    );
    return null;
  }
  return { regionId: fac.region_id, warehouseId: null, facilityId, manufacturerId: null };
}

function resolveProdusenPlacement(regionId, manufacturerId, res) {
  const mfg = lookupPlacementEntity(
    manufacturerId,
    'SELECT id, is_active FROM manufacturers WHERE id = ?',
    'Perusahaan Produsen Vaksin wajib dipilih untuk akun Produsen.',
    'Produsen yang dipilih tidak ditemukan.',
    res
  );
  if (!mfg) return null;
  if (!mfg.is_active) {
    sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Produsen vaksin yang dipilih sedang nonaktif.');
    return null;
  }
  return { regionId, warehouseId: null, facilityId: null, manufacturerId };
}

function resolveRolePlacement(role, regionId, ids, res) {
  const { warehouseId, facilityId, manufacturerId } = ids;

  if (role === 'gudang') return resolveGudangPlacement(regionId, warehouseId, res);
  if (role === 'puskesmas') return resolvePuskesmasPlacement(regionId, facilityId, res);
  if (role === 'produsen') return resolveProdusenPlacement(regionId, manufacturerId, res);
  if (role === 'dinkes') {
    return { regionId, warehouseId: null, facilityId: null, manufacturerId: null };
  }

  return { regionId, warehouseId, facilityId, manufacturerId };
}

function resolveApprovedUserScope(target, body, res) {
  const regionId = parseOptionalInt(body.region_id, target.region_id);
  const warehouseId = parseOptionalInt(body.warehouse_id, target.warehouse_id);
  const facilityId = parseOptionalInt(body.facility_id, target.facility_id);
  const manufacturerId = parseOptionalInt(body.manufacturer_id, target.manufacturer_id);

  if (!Number.isInteger(regionId) || regionId <= 0) {
    sendError(
      res,
      422,
      'ERR_DOMAIN_VALIDATION',
      'Wilayah tugas wajib ditentukan sebelum menyetujui akun.'
    );
    return null;
  }
  const regionExists = db.prepare('SELECT id FROM regions WHERE id = ?').get(regionId);
  if (!regionExists) {
    sendError(res, 422, 'ERR_DOMAIN_VALIDATION', 'Wilayah yang dipilih tidak ditemukan.');
    return null;
  }

  return resolveRolePlacement(
    target.role,
    regionId,
    { warehouseId, facilityId, manufacturerId },
    res
  );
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

  if (nextStatus === 'approved') {
    const scope = resolveApprovedUserScope(target, body, res);
    if (!scope) return;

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
    `).run(scope.regionId, scope.warehouseId, scope.facilityId, scope.manufacturerId, req.user.id, targetId);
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
