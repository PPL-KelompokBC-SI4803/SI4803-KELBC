import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatTemp,
  formatDoses,
  formatDateTimeId,
  getBoxHealthBadge
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { handleAcknowledgeAlarm, openMitigationDrawer, openQuarantineModal } from '../components/alarmBanner.js';
import { openReleaseBoxQuarantineModal } from '../components/quarantineModal.js';

let selectedTelemetryBoxId = null;
let renderSequence = 0;
const mitigationActionLabels = {
  'Penggantian Ice-Pack': 'Penggantian Bahan Pendingin',
  'Redirect Rute Pengiriman': 'Pengalihan Rute Pengiriman',
  'Hubungi Pengemudi': 'Menghubungi Pengemudi'
};

export async function renderTemperatureMonitorView(container) {
  const currentRender = ++renderSequence;
  container.innerHTML = '<div class="empty-state">Memuat data suhu kotak pendingin...</div>';

  try {
    const [boxesRes, alarmsRes] = await Promise.all([
      apiRequest('/cold-boxes'),
      apiRequest('/alarms')
    ]);

    const boxes = boxesRes.data || [];
    if (currentRender !== renderSequence) return;

    if (!boxes.some((box) => Number(box.id) === Number(selectedTelemetryBoxId))) {
      selectedTelemetryBoxId = boxes.length > 0 ? Number(boxes[0].id) : null;
    }

    const selectedBox = boxes.find((box) => Number(box.id) === Number(selectedTelemetryBoxId));
    const selectedBoxRes = selectedBox ? await apiRequest(`/cold-boxes/${selectedBox.id}`) : null;
    if (currentRender !== renderSequence) return;

    state.boxes = boxes;
    const alarms = alarmsRes.data || [];
    const q = state.searchQuery.trim().toLowerCase();
    const telemetryBox = selectedBoxRes?.data || null;
    const telemetryLogs = (telemetryBox?.temperature_logs || []).slice().reverse();

    const filteredBoxes = boxes.filter((b) => {
      if (!q) return true;
      const itemsArr = (b.items && b.items.length > 0) ? b.items : (b.all_items || []);
      const itemsText = itemsArr.map((i) => `${i.vaccine_name} ${i.batch_code}`).join(' ');
      return `${b.box_code} ${b.label} ${b.route_label} ${itemsText}`.toLowerCase().includes(q);
    });

    const troubledCount = boxes.filter(
      (b) =>
        b.health_status === 'bahaya' ||
        b.health_status === 'terkarantina' ||
        b.current_temp_c > b.max_safe_temp_c ||
        b.current_temp_c < b.min_safe_temp_c
    ).length;

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Pantau Suhu Kotak Pendingin</h2>
          <p class="section-subtitle">Kondisi suhu terkini, isi vaksin di setiap kotak, dan riwayat kejadian suhu</p>
        </div>
        <div>
          <span class="badge ${troubledCount > 0 ? 'badge-danger' : 'badge-safe'}" style="font-size:15px;padding:8px 16px;">
            ${troubledCount > 0 ? `Ada ${troubledCount} Kotak Bermasalah` : 'Semua Kotak Aman'}
          </span>
          ${['dinkes', 'gudang'].includes(state.user?.role)
            ? `<button type="button" class="btn btn-danger" id="testTemperatureExcursionBtn" ${selectedBox ? '' : 'disabled'}>
                Uji Penyimpangan Suhu (+9.4°C)
              </button>`
            : ''
          }
        </div>
      </div>

      <section class="card telemetry-chart-card" aria-labelledby="temperatureTelemetryTitle" aria-label="Grafik Telemetri Suhu Real-Time">
        <div class="telemetry-chart-header">
          <div>
            <h3 class="card-title" id="temperatureTelemetryTitle">Grafik Suhu Real-Time</h3>
            <p class="stat-hint">Pantau perubahan suhu kotak pendingin dan batas aman +2°C hingga +8°C.</p>
          </div>
          <div class="telemetry-chart-controls">
            <label class="telemetry-sensor-label" for="temperatureSensorSelect">Pilih kotak</label>
            <select id="temperatureSensorSelect" class="form-control" ${boxes.length === 0 ? 'disabled' : ''}>
              ${boxes
                .map(
                  (box) =>
                    `<option value="${Number(box.id)}" ${Number(box.id) === Number(selectedTelemetryBoxId) ? 'selected' : ''}>${escapeHtml(box.box_code)} — ${escapeHtml(box.label)}</option>`
                )
                .join('')}
            </select>
            <button type="button" class="btn btn-secondary" id="exportTemperatureCsvBtn" ${telemetryLogs.length === 0 ? 'disabled' : ''} aria-label="Ekspor Data CSV">
              Ekspor Data
            </button>
          </div>
        </div>
        ${telemetryBox
          ? `
            <div class="telemetry-chart-summary">
              <div>
                <strong>${escapeHtml(telemetryBox.box_code)}</strong>
                <span class="stat-hint">${escapeHtml(telemetryBox.label)}</span>
              </div>
              <div class="telemetry-latest-value">
                <span class="stat-hint">Suhu terkini</span>
                <strong>${formatTemp(telemetryBox.current_temp_c)}</strong>
              </div>
              <span class="badge ${getBoxHealthBadge(telemetryBox).badge}">${escapeHtml(getBoxHealthBadge(telemetryBox).label)}</span>
            </div>
            ${renderSensorTelemetryStatus(telemetryBox)}
            <div class="telemetry-chart-wrap" id="temperatureTelemetryChart">
              ${buildTemperatureChartSvg(telemetryLogs, telemetryBox.min_safe_temp_c, telemetryBox.max_safe_temp_c)}
            </div>
            <p class="telemetry-chart-caption">
              ${telemetryLogs.length > 0
                ? `${telemetryLogs.length} pembacaan terakhir · Data diperbarui saat pembacaan sensor diterima.`
                : 'Belum ada catatan suhu untuk kotak ini.'}
            </p>
          `
          : '<div class="empty-state">Belum ada kotak pendingin yang tersedia untuk dipantau.</div>'
        }
      </section>

      ${filteredBoxes.length === 0
        ? '<div class="card"><div class="empty-state">Belum ada kotak pendingin yang berada dalam pantauan Anda.</div></div>'
        : `
          <div class="box-cards-grid">
            ${filteredBoxes
              .map((box) => {
                const badge = getBoxHealthBadge(box);
                const isDanger = badge.badge === 'badge-danger';
                const isQuar = box.health_status === 'terkarantina';
                const displayItems = (box.items && box.items.length > 0) ? box.items : (box.all_items || []);
                const itemsHtml =
                  displayItems.length > 0
                    ? displayItems
                        .map(
                          (i) =>
                            `<li><strong>${escapeHtml(i.vaccine_name)}</strong> (${formatDoses(i.quantity_doses)}, Batch ${escapeHtml(i.batch_code)})${i.status === 'terkarantina' ? ' <span class="badge badge-warn">Terkarantina</span>' : ''}</li>`
                        )
                        .join('')
                    : '<li>Kotak belum berisi vaksin</li>';
                const canReleaseQuar =
                  isQuar &&
                  ['dinkes', 'gudang'].includes(state.user?.role) &&
                  (state.user.role === 'dinkes' || (box.warehouse_id != null && box.warehouse_id === state.user.warehouse_id));

                return `
                  <div class="cold-box-card ${isDanger ? 'danger' : isQuar ? 'quarantined' : ''}" data-box-code="${escapeHtml(box.box_code)}">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                      <div>
                        <div style="font-size:17px;font-weight:800;">${escapeHtml(box.box_code)}</div>
                        <div class="stat-hint">${escapeHtml(box.label)}</div>
                      </div>
                      <div class="box-temp-big">${formatTemp(box.current_temp_c)}</div>
                    </div>

                    <div class="stat-hint" style="color:#1e293b;">${escapeHtml(box.route_label || box.region_name || '')}</div>
                    <div class="stat-hint">Batas aman: <strong>${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</strong></div>
                    ${renderSensorTelemetryStatus(box)}

                    <div>
                      <div style="font-size:13px;font-weight:700;margin-bottom:4px;">Vaksin di Dalam Kotak:</div>
                      <ul style="padding-left:18px;font-size:14px;">${itemsHtml}</ul>
                    </div>

                    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;padding-top:8px;border-top:1px solid #e2e8f0;">
                      <span class="badge ${badge.badge}">${escapeHtml(badge.label)}</span>
                      <div class="row-actions">
                        ${canReleaseQuar
                          ? `<button type="button" class="btn btn-warn btn-release-box-quar" data-box-id="${box.id}">Selesaikan Karantina</button>`
                          : ''
                        }
                        <button type="button" class="btn btn-secondary btn-box-history" data-box-id="${box.id}">
                          Riwayat Suhu &amp; Kejadian
                        </button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
      }

      <div class="card" style="margin-top:20px;">
        <h3 class="card-title">Catatan Kejadian Suhu di Luar Batas Aman (${alarms.length})</h3>
        ${alarms.length === 0
          ? '<div class="empty-state">Belum ada kejadian suhu bermasalah pada kotak yang Anda pantau.</div>'
          : `
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Kotak</th>
                    <th>Waktu Kejadian</th>
                    <th>Suhu Tercatat</th>
                    <th>Isi Vaksin Terdampak</th>
                    <th>Status &amp; Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  ${alarms
                    .map((a) => {
                      const vaxText = (a.contained_vaccines || [])
                        .map((v) => `${v.vaccine_name} (${formatDoses(v.quantity_doses)})`)
                        .join(', ') || 'Kosong';
                      const statusMap = {
                        aktif: { label: 'Bahaya Aktif', cls: 'badge-danger' },
                        diketahui: { label: 'Sudah Diketahui', cls: 'badge-warn' },
                        dikarantina: { label: 'Dikarantina', cls: 'badge-warn' },
                        selesai_normal: { label: 'Kembali Aman', cls: 'badge-safe' }
                      };
                      const st = statusMap[a.status] || { label: a.status, cls: 'badge-neutral' };
                      const canQuar = ['dinkes', 'gudang', 'puskesmas'].includes(state.user?.role);

                      return `
                        <tr>
                          <td><strong>${escapeHtml(a.box_code)}</strong></td>
                          <td>${formatDateTimeId(a.triggered_at)}</td>
                          <td>
                            <strong style="color:#dc2626;">${formatTemp(a.extreme_temp_c)}</strong>
                            <div class="stat-hint">Batas: ${formatTemp(a.threshold_min_c)} s.d. ${formatTemp(a.threshold_max_c)}</div>
                          </td>
                          <td>${escapeHtml(vaxText)}</td>
                          <td>
                            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                              <span class="badge ${st.cls}">${st.label}</span>
                              ${a.status === 'aktif'
                                ? `<button type="button" class="btn btn-secondary btn-alarm-ack" data-alarm-id="${a.id}">Tandai Sudah Diketahui</button>`
                                : ''
                              }
                              ${['aktif', 'diketahui'].includes(a.status) && canQuar
                                ? `<button type="button" class="btn btn-danger btn-alarm-quar" data-alarm-id="${a.id}">Karantina Isi Kotak</button>`
                                : ''
                              }
                              ${['aktif', 'diketahui'].includes(a.status) && ['dinkes', 'gudang'].includes(state.user?.role)
                                ? `<button type="button" class="btn btn-secondary btn-alarm-mitigate" data-alarm-id="${a.id}">Catat Tindakan Darurat</button>`
                                : ''
                              }
                              ${a.resolution_action
                                ? `<span class="stat-hint">Tindakan: ${escapeHtml(mitigationActionLabels[a.resolution_action] || a.resolution_action)}</span>`
                                : ''
                              }
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
        }
      </div>
    `;

    container.querySelector('#temperatureSensorSelect')?.addEventListener('change', (event) => {
      selectedTelemetryBoxId = Number(event.currentTarget.value);
      renderTemperatureMonitorView(container);
    });

    container.querySelector('#exportTemperatureCsvBtn')?.addEventListener('click', () => {
      if (telemetryBox && telemetryLogs.length > 0) {
        exportTemperatureCsv(telemetryBox, telemetryLogs);
      }
    });

    container.querySelector('#testTemperatureExcursionBtn')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const res = await apiRequest('/alarms/simulate-excursion', {
          method: 'POST',
          body: JSON.stringify({ box_id: selectedTelemetryBoxId })
        });
        showToast('Uji Suhu Berhasil', res.message, 'bahaya');
        await renderTemperatureMonitorView(container);
      } catch (err) {
        showToast('Uji Suhu Gagal', err.message, 'bahaya');
        button.disabled = false;
      }
    });

    container.querySelectorAll('.btn-box-history').forEach((btn) => {
      btn.addEventListener('click', () => openBoxHistoryModal(Number(btn.dataset.boxId)));
    });

    container.querySelectorAll('.btn-release-box-quar').forEach((btn) => {
      btn.addEventListener('click', () => {
        const box = boxes.find((b) => b.id === Number(btn.dataset.boxId));
        if (box) openReleaseBoxQuarantineModal(box, () => renderTemperatureMonitorView(container));
      });
    });

    container.querySelectorAll('.btn-alarm-ack').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await handleAcknowledgeAlarm(Number(btn.dataset.alarmId));
        renderTemperatureMonitorView(container);
      });
    });

    container.querySelectorAll('.btn-alarm-quar').forEach((btn) => {
      btn.addEventListener('click', () => {
        const alarm = alarms.find((a) => a.id === Number(btn.dataset.alarmId));
        if (alarm) openQuarantineModal(alarm);
      });
    });

    container.querySelectorAll('.btn-alarm-mitigate').forEach((btn) => {
      btn.addEventListener('click', () => {
        const alarm = alarms.find((a) => a.id === Number(btn.dataset.alarmId));
        if (alarm) openMitigationDrawer(alarm);
      });
    });

    if (state.selectedMonitorBoxId) {
      const targetId = state.selectedMonitorBoxId;
      state.selectedMonitorBoxId = null;
      openBoxHistoryModal(targetId);
    }
  } catch (err) {
    if (currentRender !== renderSequence) return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function renderSensorTelemetryStatus(box) {
  if (!box.sensor_id) {
    return '<div class="telemetry-sensor-status is-unpaired"><span class="telemetry-sensor-dot"></span>Belum terhubung ke sensor</div>';
  }

  const signalDbm = Number(box.signal_dbm);
  const signalBars = Number.isFinite(signalDbm)
    ? signalDbm >= -60 ? 4 : signalDbm >= -70 ? 3 : signalDbm >= -80 ? 2 : 1
    : 0;
  const barsSvg = `
    <svg class="sensor-signal-bars" viewBox="0 0 32 20" role="img" aria-label="Kekuatan sinyal ${signalBars} dari 4">
      ${[0, 1, 2, 3].map((index) => `<rect x="${index * 8}" y="${16 - (index + 1) * 4}" width="5" height="${(index + 1) * 4}" rx="1" class="${index < signalBars ? 'is-active' : ''}"></rect>`).join('')}
    </svg>
  `;

  return `
    <div class="telemetry-sensor-status is-active">
      <span class="telemetry-sensor-dot"></span>
      <strong>${escapeHtml(box.sensor_status || 'Active Tracking')}</strong>
      <span class="batch-code">${escapeHtml(box.sensor_id)}</span>
      <span>Baterai ${Number(box.battery_pct || 0)}%</span>
      <span class="sensor-signal">${barsSvg}<span>${Number.isFinite(signalDbm) ? `${signalDbm} dBm` : 'Sinyal tidak diketahui'}</span></span>
    </div>
  `;
}

async function openBoxHistoryModal(boxId) {
  try {
    const res = await apiRequest(`/cold-boxes/${boxId}`);
    const box = res.data;
    const logs = (box.temperature_logs || []).slice().reverse(); // oldest -> newest for chart
    const chartSvg = buildTemperatureChartSvg(logs, box.min_safe_temp_c, box.max_safe_temp_c);

    openModal({
      title: `Riwayat Suhu ${box.box_code} — ${box.label}`,
      bodyHtml: `
        <div class="inline-alert info">
          Lokasi / Rute: <strong>${escapeHtml(box.route_label)}</strong><br/>
          Suhu Terkini: <strong>${formatTemp(box.current_temp_c)}</strong> • Batas Aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}
        </div>
        <div>
          <div class="form-label" style="margin-bottom:6px;">Grafik Perubahan Suhu</div>
          ${chartSvg}
        </div>
        <div>
          <div class="form-label" style="margin-bottom:6px;">Catatan Pembacaan Suhu Terbaru (${(box.temperature_logs || []).length})</div>
          <div class="table-scroll" style="max-height:240px;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Suhu</th>
                  <th>Status</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                ${(box.temperature_logs || [])
                  .slice(0, 30)
                  .map(
                    (l) => `
                    <tr>
                      <td>${formatDateTimeId(l.recorded_at)}</td>
                      <td><strong>${formatTemp(l.temperature_c)}</strong></td>
                      <td>
                        <span class="badge ${l.is_breach ? 'badge-danger' : 'badge-safe'}">
                          ${l.breach_type === 'terlalu_panas' ? 'Terlalu Panas' : l.breach_type === 'terlalu_dingin' ? 'Terlalu Dingin' : 'Suhu Aman'}
                        </span>
                      </td>
                      <td>${escapeHtml(l.note || l.recorded_by || '-')}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `,
      footerHtml: '<button type="button" id="boxHistCloseBtn" class="btn btn-secondary">Tutup</button>',
      onMount: () => {
        document.getElementById('boxHistCloseBtn')?.addEventListener('click', closeModal);
      }
    });
  } catch (err) {
    showToast('Informasi Kotak', err.message || 'Gagal memuat riwayat suhu kotak.', 'info');
  }
}

function buildTemperatureChartSvg(logs, minSafe, maxSafe) {
  if (!logs || logs.length === 0) {
    return '<div class="empty-state">Belum ada data suhu untuk ditampilkan.</div>';
  }
  const points = logs
    .map((log) => ({ ...log, temperature_c: Number(log.temperature_c) }))
    .filter((log) => Number.isFinite(log.temperature_c));
  if (points.length === 0) {
    return '<div class="empty-state">Belum ada data suhu valid untuk ditampilkan.</div>';
  }

  const safeMin = Number.isFinite(Number(minSafe)) ? Number(minSafe) : 2;
  const safeMax = Number.isFinite(Number(maxSafe)) ? Number(maxSafe) : 8;
  const w = 760;
  const h = 280;
  const padLeft = 56;
  const padRight = 22;
  const padTop = 18;
  const padBottom = 42;
  const temps = points.map((log) => log.temperature_c);
  const minY = Math.min(...temps, safeMin) - 1;
  const maxY = Math.max(...temps, safeMax) + 1;
  const spanY = maxY - minY || 1;

  const yFor = (t) => h - padBottom - ((t - minY) / spanY) * (h - padTop - padBottom);
  const xFor = (idx) =>
    points.length === 1
      ? (padLeft + (w - padRight)) / 2
      : padLeft + (idx / (points.length - 1)) * (w - padLeft - padRight);

  const safeTop = yFor(safeMax);
  const safeBottom = yFor(safeMin);
  const polylinePoints = points.map((log, i) => `${xFor(i).toFixed(1)},${yFor(log.temperature_c).toFixed(1)}`).join(' ');
  const gridLines = Array.from({ length: 5 }, (_, index) => {
    const value = minY + ((maxY - minY) * index) / 4;
    const y = yFor(value).toFixed(1);
    return `
      <line x1="${padLeft}" y1="${y}" x2="${w - padRight}" y2="${y}" class="telemetry-grid-line" />
      <text x="${padLeft - 10}" y="${Number(y) + 4}" text-anchor="end" class="telemetry-axis-label">${value.toFixed(1)}°C</text>
    `;
  }).join('');
  const timeLabels = points.length === 1
    ? [{ log: points[0], x: xFor(0) }]
    : [0, Math.floor((points.length - 1) / 2), points.length - 1]
      .filter((index, position, indexes) => indexes.indexOf(index) === position)
      .map((index) => ({ log: points[index], x: xFor(index) }));

  return `
    <svg class="telemetry-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Grafik suhu dengan batas aman dari ${safeMin} sampai ${safeMax} derajat Celsius">
      <rect x="${padLeft}" y="${safeTop}" width="${w - padLeft - padRight}" height="${Math.max(2, safeBottom - safeTop)}" class="telemetry-safe-zone" />
      ${gridLines}
      <line x1="${padLeft}" y1="${safeTop}" x2="${w - padRight}" y2="${safeTop}" class="telemetry-limit-line telemetry-limit-high" />
      <line x1="${padLeft}" y1="${safeBottom}" x2="${w - padRight}" y2="${safeBottom}" class="telemetry-limit-line telemetry-limit-low" />
      <text x="${w - padRight - 4}" y="${safeTop - 6}" text-anchor="end" class="telemetry-limit-label">Batas atas ${formatTemp(safeMax)}</text>
      <text x="${w - padRight - 4}" y="${safeBottom + 15}" text-anchor="end" class="telemetry-limit-label">Batas bawah ${formatTemp(safeMin)}</text>
      <polyline fill="none" class="telemetry-temperature-line" points="${polylinePoints}" />
      ${points
        .map((log, i) => {
          const cx = xFor(i).toFixed(1);
          const cy = yFor(log.temperature_c).toFixed(1);
          const isSafe = log.temperature_c >= safeMin && log.temperature_c <= safeMax;
          const tooltip = `${formatTelemetryTime(log.recorded_at)} - ${formatTemp(log.temperature_c)} - ${isSafe ? 'Suhu Optimal' : 'Suhu di luar batas aman'}`;
          return `<circle cx="${cx}" cy="${cy}" r="4.5" class="telemetry-data-point ${isSafe ? '' : 'is-breach'}" tabindex="0" role="img" aria-label="${escapeHtml(tooltip)}"><title>${escapeHtml(tooltip)}</title></circle>`;
        })
        .join('')}
      ${timeLabels
        .map(({ log, x }) => `<text x="${x.toFixed(1)}" y="${h - 12}" text-anchor="middle" class="telemetry-axis-label">${escapeHtml(formatTelemetryTimeShort(log.recorded_at))}</text>`)
        .join('')}
    </svg>
  `;
}

function formatTelemetryTime(value) {
  const rawValue = String(value || '');
  const normalizedValue = rawValue.includes('T') ? rawValue : `${rawValue.replace(' ', 'T')}Z`;
  const date = new Date(normalizedValue);
  if (Number.isNaN(date.getTime())) return `${String(value || '-')} WIB`;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(date);
  return `${time} WIB`;
}

function formatTelemetryTimeShort(value) {
  const time = formatTelemetryTime(value);
  return time.replace(' WIB', '');
}

function exportTemperatureCsv(box, logs) {
  const headers = ['Waktu', 'Kode Kotak', 'Suhu (°C)', 'Batas Bawah (°C)', 'Batas Atas (°C)', 'Status', 'Catatan'];
  const rows = logs.map((log) => [
    log.recorded_at || '',
    box.box_code || '',
    Number(log.temperature_c).toFixed(1),
    box.min_safe_temp_c,
    box.max_safe_temp_c,
    Number(log.is_breach) === 1 ? 'Di luar batas aman' : 'Suhu optimal',
    log.note || log.recorded_by || ''
  ]);
  const escapeCsv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const content = `\uFEFF${[headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n')}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `suhu-${String(box.box_code || 'kotak').replace(/[^a-z0-9_-]/gi, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
