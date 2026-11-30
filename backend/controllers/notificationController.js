const { db } = require('../config/database');
const { sendSuccess, sendError } = require('../services/errors');

function getNotifications(req, res) {
  const userId = req.user.id;
  const unreadOnly = req.query?.unread_only === 'true';

  let sql = `
    SELECT n.*, reg.region_name
    FROM notifications n
    LEFT JOIN regions reg ON n.region_id = reg.id
    WHERE n.recipient_user_id = ?
  `;
  const params = [userId];

  if (unreadOnly) {
    sql += ' AND n.is_read = 0';
  }
  sql += ' ORDER BY n.id DESC LIMIT 50';

  const list = db.prepare(sql).all(...params);
  const unreadCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_user_id = ? AND is_read = 0')
    .get(userId).cnt;

  return sendSuccess(res, 200, 'Daftar pemberitahuan berhasil dimuat.', list, {
    unread_count: unreadCount
  });
}

function markNotificationRead(req, res) {
  const id = Number(req.params.id);
  const notif = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
  if (!notif) {
    return sendError(res, 404, 'ERR_NOT_FOUND', 'Pemberitahuan tidak ditemukan.');
  }
  if (notif.recipient_user_id !== req.user.id) {
    return sendError(
      res,
      403,
      'ERR_FORBIDDEN_SCOPE',
      'Anda tidak dapat mengakses pemberitahuan milik pengguna lain.'
    );
  }

  db.prepare('UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = ?')
    .run(id);

  const updated = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
  return sendSuccess(res, 200, 'Pemberitahuan ditandai sudah dibaca.', updated);
}

function markAllRead(req, res) {
  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
    WHERE recipient_user_id = ? AND is_read = 0
  `).run(req.user.id);

  return sendSuccess(res, 200, 'Semua pemberitahuan telah ditandai sudah dibaca.', {
    unread_count: 0
  });
}

module.exports = {
  getNotifications,
  markNotificationRead,
  markAllRead
};
