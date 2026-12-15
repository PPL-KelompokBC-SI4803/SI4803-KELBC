import { escapeHtml } from '../copy.js';

export function openModal({ title, bodyHtml, footerHtml = '', onMount = null }) {
  const host = document.getElementById('modalHost');
  if (!host) return;

  host.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" id="modalCloseBtn" class="btn btn-secondary" aria-label="Tutup jendela">Tutup</button>
      </div>
      <div class="modal-body" id="modalBodyContainer">
        ${bodyHtml}
      </div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  host.setAttribute('open', '');
  host.classList.remove('hidden');

  const closeBtn = document.getElementById('modalCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeModal);
  }

  host.onclick = (ev) => {
    if (ev.target === host) closeModal();
  };

  if (typeof onMount === 'function') {
    onMount(host);
  }
}

export function closeModal() {
  const host = document.getElementById('modalHost');
  if (!host) return;
  host.classList.add('hidden');
  host.removeAttribute('open');
  host.innerHTML = '';
}
