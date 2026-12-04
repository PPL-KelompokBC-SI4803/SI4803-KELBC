import { escapeHtml } from '../copy.js';

const ICON_MAP = {
  sukses:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
  info:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  peringatan:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  bahaya:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>'
};

export function showToast(title, message, severity = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const validSeverity = ['sukses', 'info', 'peringatan', 'bahaya'].includes(severity) ? severity : 'info';
  const toast = document.createElement('div');
  toast.className = `toast ${validSeverity}`;
  toast.setAttribute('role', validSeverity === 'bahaya' ? 'alert' : 'status');

  toast.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${ICON_MAP[validSeverity]}</span>
    <div>
      <div class="toast-title">${escapeHtml(title)}</div>
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, validSeverity === 'bahaya' ? 7500 : 4500);
}
