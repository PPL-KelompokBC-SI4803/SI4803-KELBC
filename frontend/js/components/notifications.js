import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatDateTimeId } from '../copy.js';
import { showToast } from './toast.js';

let navigateCallback = null;

export function setNotificationNavigateCallback(cb) {
  navigateCallback = cb;
}

export async function loadNotifications() {
  if (!state.token || !state.user) return;
  try {
    const res = await apiRequest('/notifications');
    state.notifications = res.data || [];
    state.unreadCount = res.meta?.unread_count ?? state.notifications.filter((n) => !n.is_read).length;
    renderNotificationsUI();
  } catch (_) {
    // Ignore transient failure
  }
}

export function renderNotificationsUI() {
  const badge = document.getElementById('notifUnreadBadge');
  const listEl = document.getElementById('notifListContainer');
  if (!badge || !listEl) return;

  if (state.unreadCount > 0) {
    badge.textContent = String(state.unreadCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (!state.notifications || state.notifications.length === 0) {
    listEl.innerHTML = '<div class="empty-state">Belum ada pemberitahuan saat ini.</div>';
    return;
  }

  listEl.innerHTML = state.notifications
    .map(
      (n) => `
      <button
        type="button"
        class="notif-item ${n.is_read ? '' : 'unread'} ${n.severity === 'bahaya' ? 'danger' : ''}"
        data-notif-id="${n.id}"
        data-ref-type="${escapeHtml(n.reference_type || '')}"
        data-ref-id="${escapeHtml(n.reference_id || '')}"
      >
        <div class="notif-item-title">${escapeHtml(n.title)}</div>
        <div class="notif-item-msg">${escapeHtml(n.message)}</div>
        <div class="notif-item-time">${formatDateTimeId(n.created_at)}${n.is_read ? ' • Sudah dibaca' : ' • Baru'}</div>
      </button>
    `
    )
    .join('');

  listEl.querySelectorAll('.notif-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const notifId = Number(btn.dataset.notifId);
      const refType = btn.dataset.refType;
      const refId = Number(btn.dataset.refId);

      try {
        await apiRequest(`/notifications/${notifId}/read`, { method: 'PATCH' });
      } catch {
        // Tetap lanjutkan navigasi meski penandaan dibaca gagal sementara
      }

      await loadNotifications();
      document.getElementById('notifDropdown')?.classList.add('hidden');

      if (navigateCallback) {
        if (refType === 'cold_box') {
          state.selectedMonitorBoxId = refId || null;
          navigateCallback('temperature');
        } else if (refType === 'requisition') {
          if (state.user?.role === 'dinkes') navigateCallback('approvals');
          else if (state.user?.role === 'gudang') navigateCallback('inventory');
          else if (state.user?.role === 'puskesmas') navigateCallback('order');
        } else if (refType === 'purchase_order') {
          state.selectedPoId = refId || null;
          navigateCallback('procurement');
        } else if (refType === 'shipment') {
          navigateCallback('shipments');
        } else if (refType === 'user' && state.user?.role === 'dinkes') {
          navigateCallback('users');
        }
      }
    });
  });
}

export function bindNotificationControls() {
  const bellBtn = document.getElementById('notifBellBtn');
  const dropdown = document.getElementById('notifDropdown');
  const markAllBtn = document.getElementById('markAllNotifBtn');

  if (bellBtn && dropdown) {
    bellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('hidden');
    });

    document.addEventListener('click', (e) => {
      if (!dropdown.classList.contains('hidden') && !dropdown.contains(e.target) && e.target !== bellBtn) {
        dropdown.classList.add('hidden');
      }
    });
  }

  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      try {
        await apiRequest('/notifications/read-all', { method: 'PATCH' });
        await loadNotifications();
        showToast('Pemberitahuan', 'Semua pemberitahuan ditandai sudah dibaca.', 'sukses');
      } catch (err) {
        showToast('Gagal', err.message, 'bahaya');
      }
    });
  }
}
