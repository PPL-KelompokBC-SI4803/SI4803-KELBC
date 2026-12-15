import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatTemp } from '../copy.js';
import { syncAlarmSound, setAudioMutedLocally, unlockAudio } from '../audio.js';
import { openModal, closeModal } from './modal.js';
import { showToast } from './toast.js';

let refreshAppCallback = null;
let excursionDisplayTimerId = null;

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

function formatShipmentBannerNote(primary) {
  if (!primary.shipment_code) return '';
  const courierNote = primary.courier_name ? ` bersama pengemudi ${escapeHtml(primary.courier_name)}` : '';
  return `Pengiriman ${escapeHtml(primary.shipment_code)}${courierNote}.`;
}

function buildAlarmBannerActionsHtml(primary, canMitigate, canQuarantine) {
  const mitigateBtnHtml =
    canMitigate && ['aktif', 'diketahui'].includes(primary.status)
      ? '<button type="button" id="bannerMitigateBtn" class="btn btn-secondary">Catat Tindakan Darurat</button>'
      : '';
  const ackHtml =
    primary.status === 'aktif'
      ? '<button type="button" id="bannerAckBtn" class="btn btn-secondary">Tandai Sudah Diketahui</button>'
      : `<span class="badge badge-warn">Sudah Diketahui (${escapeHtml(primary.acknowledged_by_name || 'Petugas')})</span>`;
  const quarantineBtnHtml = canQuarantine
    ? '<button type="button" id="bannerQuarantineBtn" class="btn btn-warn">Karantina Isi Kotak</button>'
    : '';
  const muteLabel = state.audioMutedLocally ? 'Aktifkan Suara Lagi' : 'Matikan Suara Sementara';

  return `
    ${mitigateBtnHtml}
    ${ackHtml}
    ${quarantineBtnHtml}
    <button type="button" id="bannerMuteBtn" class="btn btn-secondary">
      ${muteLabel}
    </button>
  `;
}

function bindAlarmBannerEvents(primary, activeAlarms) {
  const mitigateBtn = document.getElementById('bannerMitigateBtn');
  if (mitigateBtn) {
    mitigateBtn.addEventListener('click', () => openMitigationDrawer(primary));
  }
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

export function renderAlarmBanner() {
  const banner = document.getElementById('emergencyAlarmBanner');
  if (!banner) return;

  const activeAlarms = (state.alarms || []).filter((a) => a.status === 'aktif');
  const openAlarms = (state.alarms || []).filter((a) => a.status === 'aktif' || a.status === 'diketahui');

  syncAlarmSound(activeAlarms);

  if (openAlarms.length === 0) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    if (excursionDisplayTimerId) {
      clearInterval(excursionDisplayTimerId);
      excursionDisplayTimerId = null;
    }
    return;
  }

  const primary = activeAlarms[0] || openAlarms[0];
  const vaccines = primary.contained_vaccines || [];
  const vaccinesText = vaccines.length > 0
    ? vaccines.map((v) => `${v.vaccine_name} — Batch ${v.batch_code || '-'} (${v.quantity_doses} dosis)`).join(', ')
    : 'Kotak belum berisi vaksin';
  const locText = primary.facility_name || primary.warehouse_name || primary.manufacturer_name || primary.region_name || '';
  const canQuarantine = ['dinkes', 'gudang', 'puskesmas'].includes(state.user?.role);
  const canMitigate = ['dinkes', 'gudang'].includes(state.user?.role);
  const shipmentNote = formatShipmentBannerNote(primary);
  const multiAlarmNote = openAlarms.length > 1 ? `(${openAlarms.length} kotak bermasalah aktif)` : '';

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div>
      <div class="emergency-banner-title">
        <span class="emergency-banner-indicator" aria-hidden="true"></span>
        PERINGATAN SUHU BERBAHAYA — Segera Periksa Kotak Pendingin!
      </div>
      <div class="emergency-banner-body">
        Sensor Suhu (ID <strong>${escapeHtml(primary.sensor_id || 'belum tersedia')}</strong>) pada kotak
        <strong>${escapeHtml(primary.box_code)}</strong> (${escapeHtml(locText)}) tercatat
        <strong>${formatTemp(primary.extreme_temp_c)}</strong>.
        Batas aman adalah ${formatTemp(primary.threshold_min_c)} s.d. ${formatTemp(primary.threshold_max_c)}.
        Batch terdampak: ${escapeHtml(vaccinesText)}.
        ${shipmentNote}
        ${multiAlarmNote}
        <div class="emergency-excursion-metrics">
          Durasi kejadian: <strong data-excursion-elapsed>${formatElapsed(primary.triggered_at)}</strong>
          <span aria-hidden="true">·</span>
          Akumulasi penyimpangan suhu: <strong data-excursion-deviation>${formatDeviation(primary)}</strong>
        </div>
      </div>
    </div>
    <div class="emergency-banner-actions">
      ${buildAlarmBannerActionsHtml(primary, canMitigate, canQuarantine)}
    </div>
  `;

  if (!excursionDisplayTimerId) {
    excursionDisplayTimerId = setInterval(updateExcursionDisplay, 1000);
  }
  updateExcursionDisplay();
  bindAlarmBannerEvents(primary, activeAlarms);
}

function updateExcursionDisplay() {
  const banner = document.getElementById('emergencyAlarmBanner');
  if (!banner || banner.classList.contains('hidden')) return;
  const primary = (state.alarms || []).find((a) => a.status === 'aktif') ||
    (state.alarms || []).find((a) => a.status === 'diketahui');
  if (!primary) return;
  const elapsed = banner.querySelector('[data-excursion-elapsed]');
  const deviation = banner.querySelector('[data-excursion-deviation]');
  if (elapsed) elapsed.textContent = formatElapsed(primary.triggered_at);
  if (deviation) deviation.textContent = formatDeviation(primary);
}

function formatElapsed(startedAt) {
  const normalized = String(startedAt || '').includes('T')
    ? String(startedAt)
    : `${String(startedAt || '').replace(' ', 'T')}Z`;
  const started = Date.parse(normalized);
  if (!Number.isFinite(started)) return 'Tidak diketahui';
  const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return `${hours} jam ${minutes} menit ${remainingSeconds} detik`;
}

function formatDeviation(alarm) {
  const base = Number(alarm.excursion_deviation_c_minutes || 0);
  const rate = Number(alarm.excursion_deviation_rate_c_per_minute || 0);
  const calculatedAt = Date.parse(alarm.excursion_calculated_at || '');
  const additionalMinutes = Number.isFinite(calculatedAt)
    ? Math.max(0, (Date.now() - calculatedAt) / 60000)
    : 0;
  return `${(base + rate * additionalMinutes).toFixed(2)} °C·menit`;
}

export function openMitigationDrawer(alarm) {
  openModal({
    title: `Tindakan Darurat untuk ${alarm.box_code}`,
    bodyHtml: `
      <div class="inline-alert danger">
        Suhu kotak tercatat ${formatTemp(alarm.extreme_temp_c)}. Catat tindakan penanganan yang dilakukan.
      </div>
      <div class="form-group">
        <label for="mitigationAction" class="form-label">Tindakan Penanganan</label>
        <select id="mitigationAction" class="form-control">
          <option value="Penggantian Ice-Pack">Ganti Bahan Pendingin</option>
          <option value="Redirect Rute Pengiriman">Alihkan Rute Pengiriman</option>
          <option value="Hubungi Pengemudi">Hubungi Pengemudi</option>
        </select>
      </div>
      <div class="form-group">
        <label for="mitigationNotes" class="form-label">Catatan Tindakan</label>
        <textarea id="mitigationNotes" class="form-control" maxlength="2000" placeholder="Tuliskan tindakan yang telah dilakukan."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="mitigationCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="mitigationSaveBtn" class="btn btn-danger">Simpan Tindakan</button>
    `,
    onMount: () => {
      document.getElementById('mitigationCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('mitigationSaveBtn')?.addEventListener('click', async () => {
        const action = document.getElementById('mitigationAction').value;
        const notes = document.getElementById('mitigationNotes').value.trim();
        const button = document.getElementById('mitigationSaveBtn');
        button.disabled = true;
        button.textContent = 'Menyimpan Tindakan...';
        try {
          const res = await apiRequest(`/alarms/${alarm.id}/mitigate`, {
            method: 'PATCH',
            body: JSON.stringify({ resolution_action: action, resolution_notes: notes })
          });
          closeModal();
          showToast('Tindakan Tercatat', res.message, 'sukses');
          await loadAlarmsAndSyncBanner();
          if (refreshAppCallback) refreshAppCallback();
        } catch (err) {
          showToast('Gagal Mencatat Tindakan', err.message, 'bahaya');
          button.disabled = false;
          button.textContent = 'Simpan Tindakan';
        }
      });
    }
  });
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
