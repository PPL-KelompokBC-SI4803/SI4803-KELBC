import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatTemp } from '../copy.js';
import { syncAlarmSound, setAudioMutedLocally, unlockAudio } from '../audio.js';
import { openModal, closeModal } from './modal.js';
import { showToast } from './toast.js';

let refreshAppCallback = null;

export function setAlarmRefreshCallback(cb) {
  refreshAppCallback = cb;
}

export async function loadAlarmsAndSyncBanner() {
  if (!state.token || !state.user) return;
  try {
    const res = await apiRequest('/alarms');
    state.alarms = res.data || [];
    renderAlarmBanner();
  } catch (_) {
    // Ignore transient polling failure
  }
}

export function renderAlarmBanner() {
  const banner = document.getElementById('emergencyAlarmBanner');
  if (!banner) return;

  const activeAlarms = (state.alarms || []).filter((a) => a.status === 'aktif');
  const openAlarms = (state.alarms || []).filter((a) => a.status === 'aktif' || a.status === 'diketahui');

  syncAlarmSound(activeAlarms);

  if (openAlarms.length === 0) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  const primary = activeAlarms[0] || openAlarms[0];
  const vaccines = primary.contained_vaccines || [];
  const vaccinesText = vaccines.length > 0
    ? vaccines.map((v) => `${v.vaccine_name} (${v.quantity_doses} dosis)`).join(', ')
    : 'Kotak belum berisi vaksin';
  const locText = primary.facility_name || primary.warehouse_name || primary.manufacturer_name || primary.region_name || '';
  const canQuarantine = ['dinkes', 'gudang', 'puskesmas'].includes(state.user?.role);

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div>
      <div class="emergency-banner-title">
        PERINGATAN SUHU BERBAHAYA — Segera Periksa Kotak Pendingin!
      </div>
      <div class="emergency-banner-body">
        Kotak <strong>${escapeHtml(primary.box_code)}</strong> (${escapeHtml(locText)}) tercatat
        <strong>${formatTemp(primary.extreme_temp_c)}</strong>.
        Batas aman adalah ${formatTemp(primary.threshold_min_c)} s.d. ${formatTemp(primary.threshold_max_c)}.
        Isi kotak: ${escapeHtml(vaccinesText)}.
        ${openAlarms.length > 1 ? `(${openAlarms.length} kotak bermasalah aktif)` : ''}
      </div>
    </div>
    <div class="emergency-banner-actions">
      ${primary.status === 'aktif'
        ? `<button type="button" id="bannerAckBtn" class="btn btn-secondary">Tandai Sudah Diketahui</button>`
        : `<span class="badge badge-warn">Sudah Diketahui (${escapeHtml(primary.acknowledged_by_name || 'Petugas')})</span>`
      }
      ${canQuarantine
        ? `<button type="button" id="bannerQuarantineBtn" class="btn btn-warn">Karantina Isi Kotak</button>`
        : ''
      }
      <button type="button" id="bannerMuteBtn" class="btn btn-secondary">
        ${state.audioMutedLocally ? 'Aktifkan Suara Lagi' : 'Matikan Suara Sementara'}
      </button>
    </div>
  `;

  const ackBtn = document.getElementById('bannerAckBtn');
  if (ackBtn) {
    ackBtn.addEventListener('click', () => handleAcknowledgeAlarm(primary.id));
  }
  const quarBtn = document.getElementById('bannerQuarantineBtn');
  if (quarBtn) {
    quarBtn.addEventListener('click', () => openQuarantineModal(primary));
  }
  const muteBtn = document.getElementById('bannerMuteBtn');
  if (muteBtn) {
    muteBtn.addEventListener('click', async () => {
      setAudioMutedLocally(!state.audioMutedLocally);
      await unlockAudio();
      syncAlarmSound(activeAlarms);
      renderAlarmBanner();
    });
  }
}

export async function handleAcknowledgeAlarm(alarmId) {
  try {
    const res = await apiRequest(`/alarms/${alarmId}/acknowledge`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Sudah diketahui petugas untuk pemeriksaan lanjut.' })
    });
    showToast('Peringatan Diketahui', res.message, 'info');
    await loadAlarmsAndSyncBanner();
    if (refreshAppCallback) refreshAppCallback();
  } catch (err) {
    showToast('Gagal Menandai Peringatan', err.message, 'bahaya');
  }
}

export function openQuarantineModal(alarm) {
  openModal({
    title: `Karantina Isi Kotak ${alarm.box_code}`,
    bodyHtml: `
      <div class="inline-alert danger">
        Vaksin di dalam kotak ini terpapar suhu di luar batas aman (${formatTemp(alarm.extreme_temp_c)}).
        Jika dikarantina, seluruh vaksin di kotak ini tidak bisa dikirimkan sampai pemeriksaan selesai. Lanjutkan karantina?
      </div>
      <div class="form-group">
        <label for="quarCause" class="form-label">Penyebab Kejadian</label>
        <select id="quarCause" class="form-control">
          <option value="Pintu kotak atau lemari pendingin kurang rapat">Pintu kotak atau lemari pendingin kurang rapat</option>
          <option value="Kerusakan unit pendingin kotak">Kerusakan unit pendingin kotak</option>
          <option value="Gangguan listrik atau baterai pendingin habis">Gangguan listrik atau baterai pendingin habis</option>
          <option value="Paparan panas selama perjalanan">Paparan panas selama perjalanan</option>
        </select>
      </div>
      <div class="form-group">
        <label for="quarDuration" class="form-label">Perkiraan Lama Paparan</label>
        <input type="text" id="quarDuration" class="form-control" value="Segera terdeteksi sistem" required />
      </div>
      <div class="form-group">
        <label for="quarNotes" class="form-label">Catatan Pemeriksaan Lapangan</label>
        <textarea id="quarNotes" class="form-control" placeholder="Tuliskan tindakan pengamanan awal di lapangan..."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="quarCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="quarSubmitBtn" class="btn btn-danger">Ya, Karantina Isi Kotak</button>
    `,
    onMount: () => {
      document.getElementById('quarCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('quarSubmitBtn')?.addEventListener('click', async () => {
        const cause = document.getElementById('quarCause').value;
        const duration = document.getElementById('quarDuration').value.trim();
        const notes = document.getElementById('quarNotes').value.trim();
        const btn = document.getElementById('quarSubmitBtn');
        btn.disabled = true;
        btn.textContent = 'Memproses Karantina...';
        try {
          const res = await apiRequest(`/alarms/${alarm.id}/quarantine`, {
            method: 'POST',
            body: JSON.stringify({
              cause,
              exposure_duration_text: duration || 'Segera terdeteksi sistem',
              resolution_notes: notes
            })
          });
          closeModal();
          showToast('Karantina Berhasil', res.message, 'peringatan');
          await loadAlarmsAndSyncBanner();
          if (refreshAppCallback) refreshAppCallback();
        } catch (err) {
          showToast('Gagal Mengkarantina', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Ya, Karantina Isi Kotak';
        }
      });
    }
  });
}
