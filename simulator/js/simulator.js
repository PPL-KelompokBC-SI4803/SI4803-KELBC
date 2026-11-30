const SIM_CONFIG = {
  API_BASE_URL: (window.__VAXCHAIN_SIM_CONFIG__ && window.__VAXCHAIN_SIM_CONFIG__.API_BASE_URL) || 'http://localhost:3000/api',
  SIMULATOR_KEY: (window.__VAXCHAIN_SIM_CONFIG__ && window.__VAXCHAIN_SIM_CONFIG__.SIMULATOR_KEY) || 'vaxchain-sim-dev-key-2026'
};

const state = {
  boxes: [],
  selectedBoxId: null,
  filterType: 'semua',
  regionFilter: '',
  searchQuery: '',
  targetTemp: 4.5,
  autoDriftByBox: new Map(),
  driftTimerId: null,
  logs: []
};

const els = {
  connectionStatus: document.getElementById('connectionStatus'),
  refreshBoxesBtn: document.getElementById('refreshBoxesBtn'),
  boxCountLabel: document.getElementById('boxCountLabel'),
  boxSearchInput: document.getElementById('boxSearchInput'),
  regionFilter: document.getElementById('regionFilter'),
  boxListContainer: document.getElementById('boxListContainer'),
  selectedBoxBadge: document.getElementById('selectedBoxBadge'),
  controlPanelEmpty: document.getElementById('controlPanelEmpty'),
  controlPanelContent: document.getElementById('controlPanelContent'),
  selBoxTitle: document.getElementById('selBoxTitle'),
  selBoxRoute: document.getElementById('selBoxRoute'),
  targetTempDisplay: document.getElementById('targetTempDisplay'),
  selSafeRange: document.getElementById('selSafeRange'),
  previewSafetyBadge: document.getElementById('previewSafetyBadge'),
  selVaccinesList: document.getElementById('selVaccinesList'),
  tempSlider: document.getElementById('tempSlider'),
  tempInput: document.getElementById('tempInput'),
  stepMinusBtn: document.getElementById('stepMinusBtn'),
  stepPlusBtn: document.getElementById('stepPlusBtn'),
  simNoteInput: document.getElementById('simNoteInput'),
  autoDriftCheckbox: document.getElementById('autoDriftCheckbox'),
  sendTempBtn: document.getElementById('sendTempBtn'),
  clearLogBtn: document.getElementById('clearLogBtn'),
  transmissionLogList: document.getElementById('transmissionLogList')
};

function formatTemp(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  return `${num > 0 ? '+' : ''}${num.toFixed(1)}°C`;
}

function getBoxHealthLabel(box) {
  if (box.health_status === 'terkarantina') {
    return { text: 'Terkarantina', cls: 'badge-warn' };
  }
  if (box.current_temp_c > box.max_safe_temp_c) {
    return { text: 'Bahaya: Suhu Terlalu Panas', cls: 'badge-danger' };
  }
  if (box.current_temp_c < box.min_safe_temp_c) {
    return { text: 'Bahaya: Suhu Terlalu Dingin', cls: 'badge-danger' };
  }
  return { text: 'Suhu Aman', cls: 'badge-safe' };
}

async function simFetch(path, options = {}) {
  const res = await fetch(`${SIM_CONFIG.API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Simulator-Key': SIM_CONFIG.SIMULATOR_KEY,
      ...(options.headers || {})
    }
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.message || 'Gagal menghubungi Sistem Utama.');
  }
  return json;
}

function populateRegionFilter() {
  const current = els.regionFilter.value;
  const regions = new Map();
  for (const b of state.boxes) {
    if (b.region_id && b.region_name) {
      regions.set(String(b.region_id), b.region_name);
    }
  }
  els.regionFilter.innerHTML = '<option value="">Semua Wilayah</option>';
  for (const [id, name] of regions.entries()) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = name;
    els.regionFilter.appendChild(opt);
  }
  if (current) els.regionFilter.value = current;
}

function getFilteredBoxes() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.boxes.filter((box) => {
    if (state.regionFilter && String(box.region_id) !== state.regionFilter) {
      return false;
    }
    const isDanger =
      box.health_status === 'bahaya' ||
      (box.health_status !== 'terkarantina' &&
        (box.current_temp_c > box.max_safe_temp_c || box.current_temp_c < box.min_safe_temp_c));
    if (state.filterType === 'normal' && isDanger) return false;
    if (state.filterType === 'bahaya' && !isDanger) return false;
    if (state.filterType === 'in_transit' && box.custody_type !== 'in_transit') return false;

    if (q) {
      const hay = [
        box.box_code,
        box.label,
        box.route_label,
        box.region_name,
        ...(box.items || []).map((i) => `${i.vaccine_name} ${i.batch_code}`)
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderBoxList() {
  const filtered = getFilteredBoxes();
  els.boxCountLabel.textContent = `${filtered.length} kotak`;

  if (filtered.length === 0) {
    els.boxListContainer.innerHTML = '<div class="empty-state">Tidak ada kotak pendingin yang sesuai dengan pencarian.</div>';
    return;
  }

  els.boxListContainer.innerHTML = '';
  for (const box of filtered) {
    const badge = getBoxHealthLabel(box);
    const isDanger = badge.cls === 'badge-danger';
    const isSelected = box.id === state.selectedBoxId;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = `box-card${isSelected ? ' selected' : ''}${isDanger ? ' danger' : ''}`;
    card.dataset.boxId = String(box.id);

    const vaccinesHtml =
      box.items && box.items.length > 0
        ? box.items
            .map((i) => `<span class="vax-tag">${escapeHtml(i.vaccine_name)} (${i.quantity_doses} dosis)</span>`)
            .join('')
        : '<span class="vax-tag">Kotak kosong</span>';

    card.innerHTML = `
      <div class="box-card-top">
        <div>
          <div class="box-code">${escapeHtml(box.box_code)}</div>
          <div class="box-label">${escapeHtml(box.label)}</div>
        </div>
        <div class="box-temp">${formatTemp(box.current_temp_c)}</div>
      </div>
      <div class="box-route">${escapeHtml(box.route_label || box.region_name || '')}</div>
      <div class="box-vaccines-preview">${vaccinesHtml}</div>
      <div class="box-card-footer">
        <span>Aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</span>
        <span class="badge ${badge.cls}">${badge.text}</span>
      </div>
    `;

    card.addEventListener('click', () => selectBox(box.id));
    els.boxListContainer.appendChild(card);
  }
}

function updatePreviewReadout() {
  const box = state.boxes.find((b) => b.id === state.selectedBoxId);
  if (!box) return;

  const val = Number(state.targetTemp);
  els.targetTempDisplay.textContent = formatTemp(val);
  els.tempSlider.value = String(Math.max(-30, Math.min(25, val)));
  els.tempInput.value = val.toFixed(1);

  const isHot = val > box.max_safe_temp_c;
  const isCold = val < box.min_safe_temp_c;
  if (isHot) {
    els.targetTempDisplay.classList.add('danger');
    els.previewSafetyBadge.className = 'badge badge-danger';
    els.previewSafetyBadge.textContent = 'Bahaya: Suhu Terlalu Panas';
  } else if (isCold) {
    els.targetTempDisplay.classList.add('danger');
    els.previewSafetyBadge.className = 'badge badge-danger';
    els.previewSafetyBadge.textContent = 'Bahaya: Suhu Terlalu Dingin';
  } else {
    els.targetTempDisplay.classList.remove('danger');
    els.previewSafetyBadge.className = 'badge badge-safe';
    els.previewSafetyBadge.textContent = 'Suhu Aman';
  }
}

function renderControlPanel() {
  const box = state.boxes.find((b) => b.id === state.selectedBoxId);
  if (!box) {
    els.selectedBoxBadge.textContent = 'Belum dipilih';
    els.selectedBoxBadge.className = 'badge badge-neutral';
    els.controlPanelEmpty.classList.remove('hidden');
    els.controlPanelContent.classList.add('hidden');
    return;
  }

  els.controlPanelEmpty.classList.add('hidden');
  els.controlPanelContent.classList.remove('hidden');

  const badge = getBoxHealthLabel(box);
  els.selectedBoxBadge.textContent = badge.text;
  els.selectedBoxBadge.className = `badge ${badge.cls}`;

  els.selBoxTitle.textContent = `${box.box_code} — ${box.label}`;
  els.selBoxRoute.textContent = `${box.route_label || ''} (${box.region_name || ''})`;
  els.selSafeRange.textContent = `${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}`;

  if (box.items && box.items.length > 0) {
    els.selVaccinesList.innerHTML = box.items
      .map(
        (i) =>
          `<li><strong>${escapeHtml(i.vaccine_name)}</strong>: ${i.quantity_doses.toLocaleString('id-ID')} dosis (Batch ${escapeHtml(i.batch_code)})</li>`
      )
      .join('');
  } else {
    els.selVaccinesList.innerHTML = '<li>Kotak ini sedang kosong (menggunakan batas aman standar +2.0°C s.d. +8.0°C).</li>';
  }

  els.autoDriftCheckbox.checked = Boolean(state.autoDriftByBox.get(box.id));
  updatePreviewReadout();
}

function selectBox(boxId) {
  state.selectedBoxId = boxId;
  const box = state.boxes.find((b) => b.id === boxId);
  if (box) {
    state.targetTemp = Number(box.current_temp_c);
  }
  renderBoxList();
  renderControlPanel();
}

function appendTransmissionLog(entry) {
  state.logs.unshift(entry);
  if (state.logs.length > 30) state.logs.pop();
  renderTransmissionLogs();
}

function renderTransmissionLogs() {
  if (state.logs.length === 0) {
    els.transmissionLogList.innerHTML = '<div class="empty-log">Belum ada pengiriman suhu pada sesi ini.</div>';
    return;
  }
  els.transmissionLogList.innerHTML = state.logs
    .map(
      (log) => `
      <div class="log-entry ${log.isBreach ? 'breach' : ''}">
        <div><strong>${escapeHtml(log.boxCode)}</strong> → ${escapeHtml(log.tempText)} — ${escapeHtml(log.statusText)}</div>
        <div class="log-meta">${escapeHtml(log.time)} | ${escapeHtml(log.detail)}</div>
      </div>
    `
    )
    .join('');
}

async function loadBoxes() {
  try {
    const res = await simFetch('/simulator/boxes');
    state.boxes = res.data || [];
    els.connectionStatus.textContent = 'Terhubung ke Sistem Utama';
    els.connectionStatus.className = 'status-pill status-connected';

    populateRegionFilter();
    if (!state.selectedBoxId && state.boxes.length > 0) {
      const firstBox = state.boxes.find((b) => b.items && b.items.length > 0) || state.boxes[0];
      state.selectedBoxId = firstBox.id;
      state.targetTemp = Number(firstBox.current_temp_c);
    }
    renderBoxList();
    renderControlPanel();
  } catch (err) {
    els.connectionStatus.textContent = 'Sistem Utama Tidak Terjangkau';
    els.connectionStatus.className = 'status-pill status-error';
    els.boxListContainer.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function sendTemperatureReading(overrideTemp = null, overrideNote = null) {
  const box = state.boxes.find((b) => b.id === state.selectedBoxId);
  if (!box) return;

  const tempToSend = overrideTemp !== null ? Number(overrideTemp) : Number(state.targetTemp);
  const noteToSend = overrideNote !== null ? overrideNote : els.simNoteInput.value.trim();

  if (!Number.isFinite(tempToSend)) return;

  els.sendTempBtn.disabled = true;
  els.sendTempBtn.textContent = 'Mengirim ke Sistem Utama...';
  try {
    const res = await simFetch(`/simulator/boxes/${box.id}/temperature`, {
      method: 'POST',
      body: JSON.stringify({
        temperature_c: Number(tempToSend.toFixed(1)),
        note: noteToSend || undefined
      })
    });
    const payload = res.data;
    const idx = state.boxes.findIndex((b) => b.id === box.id);
    if (idx !== -1 && payload.box) {
      state.boxes[idx] = payload.box;
    }

    const recipientsSummary =
      payload.notified_recipients && payload.notified_recipients.length > 0
        ? `Pemberitahuan dikirim ke ${payload.notified_recipients.map((r) => r.email).join(', ')}`
        : 'Tercatat sebagai suhu aman tanpa peringatan bahaya.';

    appendTransmissionLog({
      boxCode: box.box_code,
      tempText: formatTemp(tempToSend),
      statusText: payload.alarm_triggered ? 'Peringatan Suhu Berbahaya Terpicu!' : 'Tersimpan Normal',
      isBreach: Boolean(payload.alarm_triggered),
      time: new Date().toLocaleTimeString('id-ID'),
      detail: recipientsSummary
    });

    renderBoxList();
    renderControlPanel();
  } catch (err) {
    appendTransmissionLog({
      boxCode: box.box_code,
      tempText: formatTemp(tempToSend),
      statusText: 'Gagal Mengirim',
      isBreach: true,
      time: new Date().toLocaleTimeString('id-ID'),
      detail: err.message
    });
  } finally {
    els.sendTempBtn.disabled = false;
    els.sendTempBtn.textContent = 'Kirim Suhu ke Sistem Utama';
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setupEvents() {
  els.refreshBoxesBtn.addEventListener('click', loadBoxes);
  els.boxSearchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderBoxList();
  });
  els.regionFilter.addEventListener('change', (e) => {
    state.regionFilter = e.target.value;
    renderBoxList();
  });
  document.querySelectorAll('.pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterType = btn.dataset.filter;
      renderBoxList();
    });
  });

  els.tempSlider.addEventListener('input', (e) => {
    state.targetTemp = Number(e.target.value);
    updatePreviewReadout();
  });
  els.tempInput.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    if (Number.isFinite(val)) {
      state.targetTemp = val;
      updatePreviewReadout();
    }
  });
  els.stepMinusBtn.addEventListener('click', () => {
    state.targetTemp = Number((Number(state.targetTemp) - 0.5).toFixed(1));
    updatePreviewReadout();
  });
  els.stepPlusBtn.addEventListener('click', () => {
    state.targetTemp = Number((Number(state.targetTemp) + 0.5).toFixed(1));
    updatePreviewReadout();
  });

  document.querySelectorAll('.btn-scenario').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.targetTemp = Number(btn.dataset.temp);
      if (btn.dataset.note) {
        els.simNoteInput.value = btn.dataset.note;
      }
      updatePreviewReadout();
    });
  });

  els.sendTempBtn.addEventListener('click', () => sendTemperatureReading());

  els.autoDriftCheckbox.addEventListener('change', (e) => {
    if (!state.selectedBoxId) return;
    state.autoDriftByBox.set(state.selectedBoxId, e.target.checked);
  });

  els.clearLogBtn.addEventListener('click', () => {
    state.logs = [];
    renderTransmissionLogs();
  });

  // Auto-drift interval (only runs for boxes explicitly toggled on by the operator)
  state.driftTimerId = setInterval(() => {
    if (!state.selectedBoxId) return;
    if (!state.autoDriftByBox.get(state.selectedBoxId)) return;
    const delta = Number(((Math.random() - 0.4) * 0.8).toFixed(1));
    state.targetTemp = Number((Number(state.targetTemp) + delta).toFixed(1));
    updatePreviewReadout();
    sendTemperatureReading(state.targetTemp, 'Pembaruan otomatis pengatur suhu');
  }, 5000);
}

setupEvents();
loadBoxes();
