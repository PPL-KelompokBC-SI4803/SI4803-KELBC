import { escapeHtml } from '../copy.js';

const ICON_MAP = {
  sukses: '✅',
  info: 'ℹ️',
  peringatan: '⚠️',
  bahaya: '🚨'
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
