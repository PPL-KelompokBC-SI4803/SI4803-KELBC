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
import { handleAcknowledgeAlarm, openQuarantineModal } from '../components/alarmBanner.js';
import { openReleaseBoxQuarantineModal } from '../components/quarantineModal.js';

export async function renderTemperatureMonitorView(container) {
  container.innerHTML = '<div class="empty-state">Memuat data suhu kotak pendingin...</div>';

  try {
    const [boxesRes, alarmsRes] = await Promise.all([
      apiRequest('/cold-boxes'),
      apiRequest('/alarms')
    ]);

    const boxes = boxesRes.data || [];
    state.boxes = boxes;
    const alarms = alarmsRes.data || [];
    const q = state.searchQuery.trim().toLowerCase();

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
        </div>
      </div>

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

    if (state.selectedMonitorBoxId) {
      const targetId = state.selectedMonitorBoxId;
      state.selectedMonitorBoxId = null;
      openBoxHistoryModal(targetId);
    }
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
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
    return '<div class="empty-state">Belum ada riwayat suhu untuk kotak ini.</div>';
  }
  const w = 620;
  const h = 160;
  const padLeft = 48;
  const padRight = 24;
  const padY = 24;
  const temps = logs.map((l) => Number(l.temperature_c));
  const minY = Math.min(...temps, minSafe, -2) - 2;
  const maxY = Math.max(...temps, maxSafe, 12) + 2;
  const spanY = maxY - minY || 1;

  const yFor = (t) => h - padY - ((t - minY) / spanY) * (h - padY * 2);
  const xFor = (idx) =>
    logs.length === 1
      ? (padLeft + (w - padRight)) / 2
      : padLeft + (idx / (logs.length - 1)) * (w - padLeft - padRight);

  const safeTop = yFor(maxSafe);
  const safeBottom = yFor(minSafe);
  const points = logs.map((l, i) => `${xFor(i).toFixed(1)},${yFor(l.temperature_c).toFixed(1)}`).join(' ');

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
      <rect x="${padLeft}" y="${safeTop}" width="${w - padLeft - padRight}" height="${Math.max(2, safeBottom - safeTop)}" fill="#dcfce7" opacity="0.85" />
      <line x1="${padLeft}" y1="${safeTop}" x2="${w - padRight}" y2="${safeTop}" stroke="#16a34a" stroke-dasharray="4 4" />
      <line x1="${padLeft}" y1="${safeBottom}" x2="${w - padRight}" y2="${safeBottom}" stroke="#16a34a" stroke-dasharray="4 4" />
      <polyline fill="none" stroke="#0f766e" stroke-width="3" points="${points}" />
      ${logs
        .map((l, i) => {
          const cx = xFor(i).toFixed(1);
          const cy = yFor(l.temperature_c).toFixed(1);
          const fill = l.is_breach ? '#dc2626' : '#0f766e';
          return `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${fill}" />`;
        })
        .join('')}
      <text x="6" y="${safeTop + 4}" font-size="11" fill="#166534">${maxSafe}°C</text>
      <text x="6" y="${safeBottom + 4}" font-size="11" fill="#166534">${minSafe}°C</text>
    </svg>
  `;
}
