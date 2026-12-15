import { apiRequest } from '../api.js';
import { escapeHtml, formatDateId, formatDoses } from '../copy.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';

const WASTAGE_REASONS = [
  { value: 'vial_pecah', label: 'Vial pecah' },
  { value: 'sisa_vial_lewat_batas_waktu_vvm_berubah', label: 'Sisa buka vial lewat batas waktu / VVM berubah' },
  { value: 'suhu_kulkas_puskesmas_drop', label: 'Suhu kulkas Puskesmas drop' }
];

function getTodayInJakarta() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function calculateWastageRate(administered, wasted) {
  const total = administered + wasted;
  return total === 0 ? 0 : (wasted / total) * 100;
}

function getReasonLabel(value) {
  return WASTAGE_REASONS.find((reason) => reason.value === value)?.label || '-';
}

function renderRecords(records) {
  if (records.length === 0) {
    return '<div class="empty-state">Belum ada catatan pemakaian untuk tanggal ini.</div>';
  }

  return `
    <div style="overflow-x:auto;">
      <table class="data-table">
        <thead>
          <tr>
            <th>Vaksin / Batch</th>
            <th>Disuntikkan</th>
            <th>Rusak</th>
            <th>Wastage Rate</th>
            <th>Alasan</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${records.map((record) => `
            <tr>
              <td>
                <strong>${escapeHtml(record.vaccine_name)}</strong>
                <div class="batch-code">${escapeHtml(record.batch_code)}</div>
              </td>
              <td>${formatDoses(record.administered_doses)}</td>
              <td>${formatDoses(record.wasted_doses)}</td>
              <td>${Number(record.wastage_rate).toFixed(2)}%</td>
              <td>${escapeHtml(getReasonLabel(record.wastage_reason))}</td>
              <td><button type="button" class="btn btn-secondary btn-sm-action" data-edit-batch="${record.batch_id}">Ubah</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

let facilityUsageRenderSeq = 0;

export async function renderFacilityUsageView(container, selectedDate = getTodayInJakarta()) {
  const seq = ++facilityUsageRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat batch dan rekap pemakaian...</div>';

  try {
    const response = await apiRequest(`/facility-usage?date=${encodeURIComponent(selectedDate)}`);
    if (seq !== facilityUsageRenderSeq || state.activeView !== 'facility-usage') return;
    const { date, batches, records } = response.data;
    const batchOptions = batches.map((batch) => {
      const currentRecord = batch.current_date_record;
      const editableDoses = batch.available_doses + (currentRecord?.total_opened_doses || 0);
      return `
        <option value="${batch.batch_id}" data-available="${batch.available_doses}" data-editable="${editableDoses}">
          ${escapeHtml(batch.vaccine_name)} — ${escapeHtml(batch.batch_code)} (saldo ${formatDoses(batch.available_doses)})
        </option>
      `;
    }).join('');

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Pemakaian &amp; Dosis Rusak</h2>
          <p class="section-subtitle">Catat dosis vaksin yang digunakan di ${escapeHtml(state.user?.facility_name || 'fasilitas Anda')}.</p>
        </div>
      </div>

      <section class="stat-card" aria-label="Formulir pemakaian harian">
        <h3 class="card-title">Pencatatan Pemakaian &amp; Dosis Rusak (Wastage)</h3>
        <form id="facilityUsageForm" novalidate>
          <div class="form-row-2">
            <div class="form-group">
              <label for="usageDate" class="form-label">Tanggal imunisasi</label>
              <input type="date" id="usageDate" class="form-control" value="${escapeHtml(date)}" max="${getTodayInJakarta()}" required />
            </div>
            <div class="form-group">
              <label for="usageBatch" class="form-label">Batch vaksin yang dibuka</label>
              <select id="usageBatch" class="form-control" required>
                <option value="">Pilih batch yang sudah diterima</option>
                ${batchOptions}
              </select>
            </div>
            <div class="form-group">
              <label for="administeredDoses" class="form-label">Jumlah dosis berhasil disuntikkan</label>
              <input type="number" id="administeredDoses" class="form-control" min="0" step="1" value="0" required />
            </div>
            <div class="form-group">
              <label for="wastedDoses" class="form-label">Jumlah dosis rusak / terbuang</label>
              <input type="number" id="wastedDoses" class="form-control" min="0" step="1" value="0" required />
            </div>
          </div>

          <div id="wastageReasonGroup" class="form-group hidden">
            <label for="wastageReason" class="form-label">Alasan dosis rusak</label>
            <select id="wastageReason" class="form-control">
              <option value="">Pilih alasan</option>
              ${WASTAGE_REASONS.map((reason) => `<option value="${reason.value}">${escapeHtml(reason.label)}</option>`).join('')}
            </select>
          </div>

          <div class="stats-grid">
            <div class="stat-card">
              <div class="stat-label">Total dosis dibuka</div>
              <div id="totalOpenedDoses" class="stat-value">0</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Wastage Rate</div>
              <div id="wastageRate" class="stat-value">0.00%</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Saldo batch setelah pencatatan</div>
              <div id="batchBalance" class="stat-value">Pilih batch</div>
            </div>
          </div>

          <div id="wastageWarning" class="inline-alert warning hidden" role="status">
            Wastage Rate melebihi 10%. Periksa kembali jumlah dosis yang dicatat.
          </div>
          <button type="submit" id="saveFacilityUsageBtn" class="btn btn-primary">Simpan Catatan</button>
        </form>
      </section>

      <section class="stat-card" style="margin-top:18px;" aria-label="Rekap pemakaian harian">
        <div class="section-header">
          <div>
            <h3 class="card-title">Rekap Harian</h3>
            <p class="section-subtitle">${escapeHtml(formatDateId(date))} · ${records.length} catatan</p>
          </div>
        </div>
        ${renderRecords(records)}
      </section>
    `;

    const form = container.querySelector('#facilityUsageForm');
    const dateInput = container.querySelector('#usageDate');
    const batchInput = container.querySelector('#usageBatch');
    const administeredInput = container.querySelector('#administeredDoses');
    const wastedInput = container.querySelector('#wastedDoses');
    const reasonGroup = container.querySelector('#wastageReasonGroup');
    const reasonInput = container.querySelector('#wastageReason');
    const totalEl = container.querySelector('#totalOpenedDoses');
    const rateEl = container.querySelector('#wastageRate');
    const balanceEl = container.querySelector('#batchBalance');
    const warningEl = container.querySelector('#wastageWarning');

    const updatePreview = () => {
      const administered = Number(administeredInput.value) || 0;
      const wasted = Number(wastedInput.value) || 0;
      const total = administered + wasted;
      const rate = calculateWastageRate(administered, wasted);
      const selectedOption = batchInput.selectedOptions[0];
      const editableBalance = selectedOption?.dataset.editable;

      totalEl.textContent = formatDoses(total);
      rateEl.textContent = `${rate.toFixed(2)}%`;
      const remaining = editableBalance === undefined ? null : Number(editableBalance) - total;
      balanceEl.textContent = remaining === null ? 'Pilih batch' : formatDoses(remaining);
      balanceEl.style.color = remaining !== null && remaining < 0 ? 'var(--danger-solid)' : '';
      reasonGroup.classList.toggle('hidden', wasted <= 0);
      reasonInput.required = wasted > 0;
      if (wasted <= 0) reasonInput.value = '';
      warningEl.classList.toggle('hidden', rate <= 10);
    };

    batchInput.addEventListener('change', updatePreview);
    administeredInput.addEventListener('input', updatePreview);
    wastedInput.addEventListener('input', updatePreview);
    dateInput.addEventListener('change', () => {
      if (dateInput.value) renderFacilityUsageView(container, dateInput.value);
    });

    container.querySelectorAll('[data-edit-batch]').forEach((button) => {
      button.addEventListener('click', () => {
        const record = records.find((item) => item.batch_id === Number(button.dataset.editBatch));
        if (!record) return;
        batchInput.value = String(record.batch_id);
        administeredInput.value = String(record.administered_doses);
        wastedInput.value = String(record.wasted_doses);
        reasonInput.value = record.wastage_reason || '';
        updatePreview();
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const administered = Number(administeredInput.value);
      const wasted = Number(wastedInput.value);
      if (
        !dateInput.value ||
        !batchInput.value ||
        administeredInput.value.trim() === '' ||
        wastedInput.value.trim() === '' ||
        !Number.isInteger(administered) ||
        administered < 0 ||
        !Number.isInteger(wasted) ||
        wasted < 0 ||
        administered + wasted <= 0 ||
        (wasted > 0 && !WASTAGE_REASONS.some((reason) => reason.value === reasonInput.value))
      ) {
        showToast('Data Belum Valid', 'Periksa tanggal, batch, jumlah dosis, dan alasan dosis rusak.', 'peringatan');
        return;
      }

      const submitButton = container.querySelector('#saveFacilityUsageBtn');
      submitButton.disabled = true;
      try {
        const saveResponse = await apiRequest('/facility-usage', {
          method: 'POST',
          body: JSON.stringify({
            immunization_date: dateInput.value,
            batch_id: Number(batchInput.value),
            administered_doses: administered,
            wasted_doses: wasted,
            wastage_reason: wasted > 0 ? reasonInput.value : null
          })
        });
        showToast('Catatan Tersimpan', saveResponse.message, 'sukses');
        await renderFacilityUsageView(container, dateInput.value);
      } catch (err) {
        showToast('Gagal Menyimpan Catatan', err.message, 'bahaya');
        submitButton.disabled = false;
      }
    });

    updatePreview();
  } catch (err) {
    if (seq !== facilityUsageRenderSeq || state.activeView !== 'facility-usage') return;
    container.innerHTML = `<div class="inline-alert danger" role="alert">${escapeHtml(err.message)}</div>`;
  }
}
