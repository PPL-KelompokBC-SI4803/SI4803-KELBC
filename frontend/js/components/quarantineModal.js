import { apiRequest } from '../api.js';
import { escapeHtml, formatTemp, formatDoses } from '../copy.js';
import { openModal, closeModal } from './modal.js';
import { showToast } from './toast.js';
import { loadAlarmsAndSyncBanner } from './alarmBanner.js';

export function openReleaseBoxQuarantineModal(box, refreshFn) {
  const displayItems = (box.items && box.items.length > 0) ? box.items : (box.all_items || []);
  const itemsHtml = displayItems.length > 0
    ? displayItems
        .map((i) => `<li><strong>${escapeHtml(i.vaccine_name)}</strong> (${formatDoses(i.quantity_doses)}, Batch ${escapeHtml(i.batch_code)})</li>`)
        .join('')
    : '<li>Kotak tidak memiliki sisa vaksin di dalamnya.</li>';

  const tempInRange =
    Number(box.current_temp_c) >= Number(box.min_safe_temp_c) &&
    Number(box.current_temp_c) <= Number(box.max_safe_temp_c);

  openModal({
    title: `Selesaikan Karantina Kotak ${box.box_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Kotak: <strong>${escapeHtml(box.box_code)}</strong> — ${escapeHtml(box.label)}<br/>
        Suhu Terkini: <strong>${formatTemp(box.current_temp_c)}</strong> • Batas Aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}
      </div>

      <div>
        <div class="form-label" style="margin-bottom:6px;">Vaksin yang Terdampak di Dalam Kotak</div>
        <ul style="padding-left:20px;font-size:14px;">${itemsHtml}</ul>
      </div>

      <div class="form-group">
        <label for="relBoxAction" class="form-label">Pilih Tindakan Penyelesaian</label>
        <select id="relBoxAction" class="form-control">
          <option value="dispose_items" ${!tempInRange ? 'selected' : ''}>Musnahkan Isi Terpapar &amp; Bersihkan Kotak</option>
          <option value="restore_items" ${tempInRange ? 'selected' : ''}>Pulihkan Isi Kotak ke Kondisi Normal</option>
        </select>
      </div>

      <div id="relBoxTempWarn" class="inline-alert danger ${tempInRange ? 'hidden' : ''}">
        Suhu kotak saat ini (${formatTemp(box.current_temp_c)}) masih di luar batas aman (${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}).
        Untuk memulihkan isi kotak, kembalikan suhu kotak ke rentang aman terlebih dahulu atau pilih musnahkan isi terpapar.
      </div>

      <div class="form-group">
        <label for="relBoxNotes" class="form-label">Catatan Pemeriksaan &amp; Tindak Lanjut</label>
        <textarea id="relBoxNotes" class="form-control" placeholder="Contoh: Isi terpapar telah dimusnahkan sesuai berita acara pemeriksaan dan kotak dibersihkan."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="relBoxCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="relBoxSubmitBtn" class="btn btn-primary">Simpan Keputusan</button>
    `,
    onMount: () => {
      const actionSel = document.getElementById('relBoxAction');
      const warnBox = document.getElementById('relBoxTempWarn');
      const updateWarn = () => {
        if (!warnBox || !actionSel) return;
        if (actionSel.value === 'restore_items' && !tempInRange) {
          warnBox.classList.remove('hidden');
        } else {
          warnBox.classList.add('hidden');
        }
      };
      updateWarn();
      actionSel?.addEventListener('change', updateWarn);

      document.getElementById('relBoxCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('relBoxSubmitBtn')?.addEventListener('click', async () => {
        const action = actionSel.value;
        const notes = document.getElementById('relBoxNotes').value.trim();
        const btn = document.getElementById('relBoxSubmitBtn');
        btn.disabled = true;
        btn.textContent = 'Memproses...';
        try {
          const res = await apiRequest(`/cold-boxes/${box.id}/release-quarantine`, {
            method: 'POST',
            body: JSON.stringify({ action, notes })
          });
          closeModal();
          showToast('Karantina Kotak Selesai', res.message, 'sukses');
          await loadAlarmsAndSyncBanner();
          if (refreshFn) refreshFn();
        } catch (err) {
          showToast('Gagal Menyelesaikan Karantina', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Simpan Keputusan';
        }
      });
    }
  });
}

export function openResolveBatchQuarantineModal(batch, refreshFn) {
  const defaultLoc =
    (batch.storage_location || '').replace(/^Area Karantina\s*[—-]\s*/i, '').trim() ||
    'Lemari Pendingin Utama';
  const cleanDefaultLoc =
    defaultLoc.toLowerCase().startsWith('area karantina') || defaultLoc.includes('Pengiriman Pabrik')
      ? 'Lemari Pendingin Utama'
      : defaultLoc;

  openModal({
    title: `Selesaikan Karantina Batch ${batch.batch_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Vaksin: <strong>${escapeHtml(batch.vaccine_name)}</strong> (${formatDoses(batch.available_quantity)})<br/>
        Suhu Kedatangan: <strong>${formatTemp(batch.arrival_temp_c)}</strong> • Batas Aman: ${formatTemp(batch.min_temp_c)} s.d. ${formatTemp(batch.max_temp_c)}<br/>
        Lokasi Saat Ini: ${escapeHtml(batch.storage_location)}
      </div>

      <div class="form-group">
        <label for="resBatchAction" class="form-label">Pilih Tindakan Penyelesaian</label>
        <select id="resBatchAction" class="form-control">
          <option value="dispose">Musnahkan Batch (Tidak Layak Pakai)</option>
          <option value="restore">Pulihkan ke Stok Siap Pakai</option>
        </select>
      </div>

      <div id="resBatchLocWrap" class="form-group hidden">
        <label for="resBatchLocation" class="form-label">Lokasi Lemari Pendingin Penyimpanan</label>
        <input type="text" id="resBatchLocation" class="form-control" value="${escapeHtml(cleanDefaultLoc)}" />
      </div>

      <div class="form-group">
        <label for="resBatchNotes" class="form-label">Catatan Pemeriksaan</label>
        <textarea id="resBatchNotes" class="form-control" placeholder="Tuliskan hasil pemeriksaan mutu vaksin..."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="resBatchCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="resBatchSubmitBtn" class="btn btn-primary">Simpan Keputusan</button>
    `,
    onMount: () => {
      const actionSel = document.getElementById('resBatchAction');
      const locWrap = document.getElementById('resBatchLocWrap');
      const syncLocVisibility = () => {
        if (!locWrap || !actionSel) return;
        if (actionSel.value === 'restore') locWrap.classList.remove('hidden');
        else locWrap.classList.add('hidden');
      };
      syncLocVisibility();
      actionSel?.addEventListener('change', syncLocVisibility);

      document.getElementById('resBatchCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('resBatchSubmitBtn')?.addEventListener('click', async () => {
        const action = actionSel.value;
        const storageLocation = document.getElementById('resBatchLocation')?.value.trim() || '';
        const notes = document.getElementById('resBatchNotes').value.trim();
        const btn = document.getElementById('resBatchSubmitBtn');
        btn.disabled = true;
        btn.textContent = 'Memproses...';
        try {
          const res = await apiRequest(`/batches/${batch.id}/resolve-quarantine`, {
            method: 'POST',
            body: JSON.stringify({
              action,
              storage_location: action === 'restore' ? storageLocation : undefined,
              notes
            })
          });
          closeModal();
          showToast('Karantina Batch Selesai', res.message, 'sukses');
          if (refreshFn) refreshFn();
        } catch (err) {
          showToast('Gagal Menyelesaikan Karantina', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Simpan Keputusan';
        }
      });
    }
  });
}
