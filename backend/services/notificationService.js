const { db } = require('../config/database');
const sseHub = require('./sseHub');

function createNotificationsForUsers(recipientUserIds, { region_id = null, category, severity, title, message, reference_type = null, reference_id = null }) {
  const uniqueIds = [...new Set((recipientUserIds || []).filter((id) => Number.isInteger(Number(id))).map(Number))];
  if (uniqueIds.length === 0) return [];

  const insertStmt = db.prepare(`
    INSERT INTO notifications (
      recipient_user_id, region_id, category, severity, title, message, reference_type, reference_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const fetchStmt = db.prepare('SELECT * FROM notifications WHERE id = ?');

  const created = [];
  for (const uid of uniqueIds) {
    const info = insertStmt.run(uid, region_id, category, severity, title, message, reference_type, reference_id);
    const notif = fetchStmt.get(info.lastInsertRowid);
    if (notif) {
      created.push(notif);
    }
  }
  return created;
}

function emitCreatedNotifications(notifications) {
  for (const n of notifications || []) {
    sseHub.pushNotificationToUser(n.recipient_user_id, n);
  }
}

function getApprovedUserIdsByFilter({ roles = [], warehouseId = null, facilityId = null, manufacturerId = null }) {
  const ids = new Set();

  if (roles.includes('dinkes')) {
    const rows = db
      .prepare(`
        SELECT u.id FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'dinkes'
      `)
      .all();
    rows.forEach((r) => ids.add(r.id));
  }

  if (roles.includes('gudang') && warehouseId != null) {
    const rows = db
      .prepare(`
        SELECT u.id FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'gudang' AND u.warehouse_id = ?
      `)
      .all(warehouseId);
    rows.forEach((r) => ids.add(r.id));
  }

  if (roles.includes('puskesmas') && facilityId != null) {
    const rows = db
      .prepare(`
        SELECT u.id FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'puskesmas' AND u.facility_id = ?
      `)
      .all(facilityId);
    rows.forEach((r) => ids.add(r.id));
  }

  if (roles.includes('produsen') && manufacturerId != null) {
    const rows = db
      .prepare(`
        SELECT u.id FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'produsen' AND u.manufacturer_id = ?
      `)
      .all(manufacturerId);
    rows.forEach((r) => ids.add(r.id));
  }

  return Array.from(ids);
}

module.exports = {
  createNotificationsForUsers,
  emitCreatedNotifications,
  getApprovedUserIdsByFilter
};
