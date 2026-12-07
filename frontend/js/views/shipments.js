import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatTemp,
  formatDateId,
  formatDateTimeId,
  formatDoses,
  formatDurationMinutes,
  getRetentionBadgeInfo,
  SHIPMENT_STATUS_MAP
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  printBastDocument,
  openBastPreviewModal,
  signatureFieldHtml,
  initializeSignatureCanvas,
  openDispatchOrderPreviewModal
} from '../components/bastPrint.js';
import { printSuratJalanDocument } from '../components/suratJalanPrint.js';
import { openShipmentScheduleModal } from '../components/shipmentScheduleModal.js';

let shipmentsRenderSeq = 0;

export async function renderShipmentsView(container) {
  const seq = ++shipmentsRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat data pengiriman, jadwal armada, dan bukti serah terima...</div>';

  try {
    const res = await apiRequest('/shipments');
    if (seq !== shipmentsRenderSeq || state.activeView !== 'shipments') return;
    const shipments = res.data || [];
    const role = state.user?.role;
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = shipments.filter((s) => {
      if (!q) return true;
      const stLabel = SHIPMENT_STATUS_MAP[s.status]?.label || s.status;
      const boxCodes = (s.boxes || []).map((b) => b.box_code).join(' ');
      const stopNames = (s.route_stops || []).map((st) => st.stop_name).join(' ');
      return `${s.shipment_code} ${s.delivery_note_number} ${s.warehouse_name} ${s.facility_name || ''} ${s.manufacturer_name || ''} ${s.fleet_name || ''} ${s.courier_name} ${s.vehicle_plate} ${s.status} ${stLabel} ${s.bast?.bast_number || ''} ${s.order_number || ''} ${s.po_number || ''} ${boxCodes} ${stopNames}`.toLowerCase().includes(q);
    });

    const scheduledCount = shipments.filter((s) => s.status === 'siap_kirim').length;
    const inTransitCount = shipments.filter((s) => s.status === 'dalam_perjalanan').length;
    const safeCoolingCount = shipments.filter((s) => {
      if (!['siap_kirim', 'dalam_perjalanan'].includes(s.status)) return false;
      const ret = getRetentionBadgeInfo(s);
      return ret && ret.badge === 'badge-safe';
    }).length;

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Jadwal Pengiriman, Armada &amp; Bukti Serah Terima (BAST)</h2>
          <p class="section-subtitle">Susun jadwal rute logistik, penugasan armada, pantau ketahanan pendingin, dan kelola serah terima</p>
        </div>
        ${role === 'dinkes'
          ? `
            <div class="section-actions">
              <button type="button" id="openScheduleModalBtn" class="btn btn-primary">Susun Jadwal &amp; Armada</button>
            </div>
          `
          : ''
        }
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Pengiriman</div>
          <div class="stat-value">${shipments.length}</div>
          <div class="stat-hint">Seluruh jadwal dan kiriman tercatat</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Terjadwal Siap Kirim</div>
          <div class="stat-value">${scheduledCount}</div>
          <div class="stat-hint">Menunggu keberangkatan armada</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Sedang Dalam Perjalanan</div>
          <div class="stat-value">${inTransitCount}</div>
          <div class="stat-hint">Armada aktif menuju tujuan</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Ketahanan Pendingin Aman</div>
          <div class="stat-value">${safeCoolingCount}</div>
          <div class="stat-hint">Jadwal aktif dengan cadangan cukup</div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Daftar Jadwal &amp; Pengiriman (${filtered.length})</h3>
        ${filtered.length === 0
          ? '<div class="empty-state">Belum ada data pengiriman saat ini.</div>'
          : `
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Kode &amp; Surat Jalan</th>
                    <th>Rute Asal &rarr; Tujuan</th>
                    <th>Kotak &amp; Ketahanan Pendingin</th>
                    <th>Armada &amp; Jadwal Tiba</th>
                    <th>Status</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((s) => {
                      const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
                      const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
                      const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
                      const routeHtml =
                        stops.length > 0
                          ? stops
                              .map((stItem, i) => `<div class="stat-hint">${stops.length > 1 ? `${i + 1}. ` : '&rarr; '}${escapeHtml(stItem.stop_name)}</div>`)
                              .join('')
                          : `<div class="stat-hint">&rarr; ${escapeHtml(s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : (s.facility_name || '-'))}</div>`;

                      const boxesText = (s.boxes || [])
                        .map((b) => {
                          const vaxCount = (b.items || []).length;
                          const bt = s.bast?.box_temps?.find((x) => Number(x.box_id) === Number(b.id));
                          const displayTemp = s.bast
                            ? (bt ? bt.arrival_temp_c : s.bast.arrival_temp_c)
                            : b.current_temp_c;
                          const tempText = s.bast ? `Tiba: ${formatTemp(displayTemp)}` : formatTemp(displayTemp);
                          return `<strong>${escapeHtml(b.box_code)}</strong> (${tempText}, ${vaxCount} jenis vaksin)`;
                        })
                        .join('<br/>');

                      const retInfo = getRetentionBadgeInfo(s);
                      const retentionHtml = retInfo
                        ? `
                          <div style="margin-top:6px;">
                            <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
                            <div class="stat-hint">${escapeHtml(s.cooling_type || `${s.cooling_durability_hours} jam`)} &bull; ${escapeHtml(retInfo.marginText)}</div>
                            ${retInfo.liveRemainingText ? `<div class="stat-hint">${escapeHtml(retInfo.liveRemainingText)}</div>` : ''}
                          </div>
                        `
                        : '';

                      const hasPackedBoxes = (s.boxes || []).length > 0;
                      const canStartDispatch =
                        s.status === 'siap_kirim' &&
                        (s.shipment_type !== 'gudang_ke_puskesmas' || hasPackedBoxes) &&
                        (role === 'dinkes' || (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas'));
                      const awaitingPacking =
                        s.status === 'siap_kirim' && s.shipment_type === 'gudang_ke_puskesmas' && !hasPackedBoxes;

                      const canEditSchedule =
                        role === 'dinkes' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        ['siap_kirim', 'dalam_perjalanan'].includes(s.status);

                      const canMarkArrived =
                        ['dalam_perjalanan'].includes(s.status) &&
                        (role === 'dinkes' ||
                          (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas') ||
                          (role === 'produsen' && s.shipment_type === 'pabrik_ke_gudang'));

                      const isPrimaryPuskesmasStop =
                        role === 'puskesmas' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        Number(s.facility_id) === Number(state.user?.facility_id);
                      const isSecondaryRouteStop =
                        role === 'puskesmas' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        ['dalam_perjalanan', 'tiba'].includes(s.status) &&
                        Number(s.facility_id) !== Number(state.user?.facility_id);

                      const canSignBast =
                        ['dalam_perjalanan', 'tiba'].includes(s.status) &&
                        (isPrimaryPuskesmasStop ||
                          (role === 'gudang' && s.shipment_type === 'pabrik_ke_gudang'));

                      const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);

                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(s.shipment_code)}</strong>
                            <div class="stat-hint">Surat Jalan: ${escapeHtml(s.delivery_note_number)}</div>
                            ${s.order_number ? `<div class="stat-hint">Pesanan: ${escapeHtml(s.order_number)}</div>` : ''}
                            ${s.bast ? `<div class="stat-hint">BAST: <strong>${escapeHtml(s.bast.bast_number)}</strong></div>` : ''}
                          </td>
                          <td>
                            <div><strong>${escapeHtml(origin)}</strong></div>
                            ${routeHtml}
                            ${s.route_distance_km ? `<div class="stat-hint">Jarak total: ${Number(s.route_distance_km).toFixed(1)} km</div>` : ''}
                          </td>
                          <td>
                            ${boxesText || '<span class="stat-hint">Kotak disiapkan gudang</span>'}
                            ${retentionHtml}
                          </td>
                          <td>
                            ${s.fleet_name ? `<div><strong>${escapeHtml(s.fleet_name)}</strong></div>` : ''}
                            <div>${escapeHtml(s.courier_name)} (${escapeHtml(s.vehicle_plate)})</div>
                            ${s.departure_at ? `<div class="stat-hint">Berangkat: ${formatDateTimeId(s.departure_at)}</div>` : ''}
                            ${s.target_arrival_at
                              ? `<div class="stat-hint">Target tiba: ${formatDateTimeId(s.target_arrival_at)}</div>`
                              : `<div class="stat-hint">Perkiraan tiba: ${formatDateId(s.eta_date)}${s.eta_time ? ` • ${escapeHtml(s.eta_time)} WIB` : ''}</div>`
                            }
                          </td>
                          <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                          <td>
                            <div class="row-actions">
                              <button type="button" class="btn btn-secondary btn-ship-detail" data-ship-id="${s.id}">Detail</button>
                              ${canEditSchedule
                                ? `<button type="button" class="btn btn-secondary btn-ship-edit-sched" data-ship-id="${s.id}">Atur Jadwal</button>`
                                : ''
                              }
                              ${canStartDispatch
                                ? `<button type="button" class="btn btn-primary btn-ship-depart" data-ship-id="${s.id}">Berangkatkan Armada</button>`
                                : ''
                              }
                              ${awaitingPacking
                                ? '<span class="stat-hint">Menunggu pengemasan gudang</span>'
                                : ''
                              }
                              ${canMarkArrived
                                ? `<button type="button" class="btn btn-secondary btn-ship-arrived" data-ship-id="${s.id}">Tandai Sudah Tiba</button>`
                                : ''
                              }
                              ${canSignBast
                                ? `<button type="button" class="btn btn-primary btn-ship-bast" data-ship-id="${s.id}">Konfirmasi Terima &amp; Cetak Bukti</button>`
                                : ''
                              }
                              ${isSecondaryRouteStop
                                ? '<span class="badge badge-neutral">Titik Rute Lanjutan</span>'
                                : ''
                              }
                              ${hasScheduleDoc
                                ? `<button type="button" class="btn btn-secondary btn-ship-dispatch-doc" data-ship-id="${s.id}">Surat Tugas</button>`
                                : ''
                              }
                              ${s.bast
                                ? `<button type="button" class="btn btn-secondary btn-ship-reprint" data-ship-id="${s.id}">Cetak Bukti</button>`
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

    document.getElementById('openScheduleModalBtn')?.addEventListener('click', () => {
      openShipmentScheduleModal({
        mode: 'create',
        onSaved: () => renderShipmentsView(container)
      });
    });

    container.querySelectorAll('.btn-ship-detail').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openShipmentDetailModal(s);
      });
    });

    container.querySelectorAll('.btn-ship-edit-sched').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) {
          openShipmentScheduleModal({
            mode: 'edit',
            shipment: s,
            onSaved: () => renderShipmentsView(container)
          });
        }
      });
    });

    container.querySelectorAll('.btn-ship-depart').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const shipId = Number(btn.dataset.shipId);
        try {
          const upd = await apiRequest(`/shipments/${shipId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'dalam_perjalanan' })
          });
          showToast('Armada Diberangkatkan', upd.message, 'sukses');
          renderShipmentsView(container);
        } catch (err) {
          showToast('Gagal Memperbarui Status', err.message, 'bahaya');
        }
      });
    });

    container.querySelectorAll('.btn-ship-arrived').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const shipId = Number(btn.dataset.shipId);
        try {
          const upd = await apiRequest(`/shipments/${shipId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'tiba' })
          });
          showToast('Status Diperbarui', upd.message, 'sukses');
          renderShipmentsView(container);
        } catch (err) {
          showToast('Gagal Memperbarui Status', err.message, 'bahaya');
        }
      });
    });

    container.querySelectorAll('.btn-ship-bast').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openBastSignModal(s, () => renderShipmentsView(container));
      });
    });

    container.querySelectorAll('.btn-ship-dispatch-doc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openDispatchOrderPreviewModal(s);
      });
    });

    container.querySelectorAll('.btn-ship-reprint').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s && s.bast) printBastDocument(s, s.bast);
      });
    });
  } catch (err) {
    if (seq !== shipmentsRenderSeq || state.activeView !== 'shipments') return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function openShipmentDetailModal(s) {
  const rows = (s.boxes || [])
    .flatMap((b) =>
      (b.items || []).map(
        (i) => `
          <tr>
            <td><strong>${escapeHtml(b.box_code)}</strong></td>
            <td>${escapeHtml(i.vaccine_name)}</td>
            <td>${escapeHtml(i.batch_code)}</td>
            <td>${formatDoses(i.quantity_doses)}</td>
          </tr>
        `
      )
    )
    .join('');

  const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
  const originName = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const routeTimelineHtml = `
    <div class="card" style="margin-bottom:0;">
      <h3 class="card-title" style="margin-bottom:10px;">Rute Logistik &amp; Urutan Titik Pemberhentian</h3>
      <div class="route-timeline">
        <div class="route-stop-item">
          <span class="route-stop-dot origin"></span>
          <div><strong>Titik Asal: ${escapeHtml(originName)}</strong></div>
          <div class="stat-hint">${s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}` : 'Gudang Pengirim'}</div>
        </div>
        ${stops.length > 0
          ? stops
              .map(
                (stItem) => `
                <div class="route-stop-item">
                  <span class="route-stop-dot ${stItem.status === 'selesai' || stItem.status === 'tiba' ? 'done' : ''}"></span>
                  <div><strong>Titik ${Number(stItem.stop_order)}: ${escapeHtml(stItem.stop_name)}</strong></div>
                  ${stItem.stop_address ? `<div class="stat-hint">${escapeHtml(stItem.stop_address)}</div>` : ''}
                  <div class="stat-hint">
                    Jarak: ${Number(stItem.distance_km || 0).toFixed(1)} km
                    ${stItem.estimated_arrival_at ? ` &bull; Perkiraan tiba: ${formatDateTimeId(stItem.estimated_arrival_at)}` : ''}
                  </div>
                </div>
              `
              )
              .join('')
          : `
            <div class="route-stop-item">
              <span class="route-stop-dot ${['tiba', 'diterima_bast'].includes(s.status) ? 'done' : ''}"></span>
              <div><strong>Tujuan: ${escapeHtml(s.facility_name || s.warehouse_name)}</strong></div>
              <div class="stat-hint">Perkiraan tiba: ${s.target_arrival_at ? formatDateTimeId(s.target_arrival_at) : formatDateId(s.eta_date)}</div>
            </div>
          `
        }
      </div>
    </div>
  `;

  const retInfo = getRetentionBadgeInfo(s);
  const retentionHtml = retInfo
    ? `
      <div class="retention-box ${retInfo.badge === 'badge-danger' ? 'bahaya' : retInfo.badge === 'badge-warn' ? 'waspada' : 'aman'}">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <strong>Status Ketahanan Pendingin (${escapeHtml(s.cooling_type || `${s.cooling_durability_hours} jam`)})</strong>
          <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:14px;">
          <span>Waktu Tempuh: <strong>${formatDurationMinutes(retInfo.travelMin)}</strong></span>
          <span>Ketahanan Maksimal: <strong>${s.cooling_durability_hours} jam</strong></span>
          <span>Selisih: <strong>${escapeHtml(retInfo.marginText)}</strong></span>
        </div>
        <div class="retention-meter-track">
          <div class="retention-meter-fill ${retInfo.badge === 'badge-danger' ? 'bahaya' : retInfo.badge === 'badge-warn' ? 'waspada' : ''}" style="width:${retInfo.usedPercent}%;"></div>
        </div>
        ${retInfo.liveRemainingText ? `<div style="font-size:14px;font-weight:700;">${escapeHtml(retInfo.liveRemainingText)}</div>` : ''}
      </div>
    `
    : '';

  const conditionLabels = {
    baik_lengkap: 'Baik dan Lengkap',
    suhu_bermasalah: 'Suhu Bermasalah (Dikarantina)',
    jumlah_kurang: 'Jumlah Tidak Lengkap'
  };

  let bastSummaryHtml = '';
  if (s.bast) {
    const bastBoxTempsText =
      Array.isArray(s.bast.box_temps) && s.bast.box_temps.length > 0
        ? s.bast.box_temps.map((bt) => `${escapeHtml(bt.box_code)}: ${formatTemp(bt.arrival_temp_c)}`).join(' • ')
        : formatTemp(s.bast.arrival_temp_c);
    bastSummaryHtml = `
      <div class="card" style="margin-bottom:0;background:#f8fafc;">
        <h3 class="card-title" style="margin-bottom:8px;">Ringkasan Bukti Serah Terima (${escapeHtml(s.bast.bast_number)})</h3>
        <div class="stat-hint" style="color:#0f172a;margin-top:0;">
          Penerima: <strong>${escapeHtml(s.bast.receiver_name)}</strong><br/>
          Waktu Serah Terima: ${formatDateTimeId(s.bast.signed_at)}<br/>
          Kondisi Barang: <strong>${escapeHtml(conditionLabels[s.bast.condition_status] || s.bast.condition_status)}</strong><br/>
          Suhu Saat Diterima: <strong>${bastBoxTempsText}</strong><br/>
          Catatan: ${escapeHtml(s.bast.notes || '-')}
        </div>
      </div>
    `;
  }

  const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);

  openModal({
    title: `Rincian Pengiriman ${s.shipment_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong><br/>
        ${s.fleet_name ? `Armada: <strong>${escapeHtml(s.fleet_name)}</strong><br/>` : ''}
        Pengemudi: ${escapeHtml(s.courier_name)} • ${escapeHtml(s.vehicle_plate)} • ${escapeHtml(s.driver_phone)}<br/>
        ${s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}<br/>` : ''}
        ${s.target_arrival_at
          ? `Target Tiba: ${formatDateTimeId(s.target_arrival_at)}`
          : `Perkiraan Tiba: ${formatDateId(s.eta_date)}${s.eta_time ? ` pukul ${escapeHtml(s.eta_time)} WIB` : ''}`
        }
        ${s.schedule_notes ? `<br/>Catatan Rute: ${escapeHtml(s.schedule_notes)}` : ''}
      </div>
      ${retentionHtml}
      ${routeTimelineHtml}
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Kode Kotak</th>
              <th>Nama Vaksin</th>
              <th>Batch</th>
              <th>Jumlah</th>
            </tr>
          </thead>
          <tbody>${rows || '<tr><td colspan="4">Kotak pendingin belum dikemas oleh gudang.</td></tr>'}</tbody>
        </table>
      </div>
      ${bastSummaryHtml}
    `,
    footerHtml: `
      <button type="button" id="shipDetCloseBtn" class="btn btn-secondary">Tutup</button>
      <button type="button" id="shipDetPrintSjBtn" class="btn btn-secondary">Cetak Surat Jalan</button>
      ${hasScheduleDoc ? '<button type="button" id="shipDetDispatchDocBtn" class="btn btn-secondary">Pratinjau Surat Tugas</button>' : ''}
      ${s.bast ? '<button type="button" id="shipDetPreviewBastBtn" class="btn btn-primary">Pratinjau &amp; Cetak Bukti</button>' : ''}
    `,
    onMount: () => {
      document.getElementById('shipDetCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('shipDetPrintSjBtn')?.addEventListener('click', () => {
        printSuratJalanDocument(s);
      });
      document.getElementById('shipDetDispatchDocBtn')?.addEventListener('click', () => {
        openDispatchOrderPreviewModal(s);
      });
      document.getElementById('shipDetPreviewBastBtn')?.addEventListener('click', () => {
        if (s.bast) openBastPreviewModal(s, s.bast);
      });
    }
  });
}

function resolveInitialBoxTemp(box, defaultFallback = 4.5) {
  const raw = box?.current_temp_c;
  if (raw !== null && raw !== undefined && raw !== '' && typeof raw !== 'boolean' && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (box && Number.isFinite(Number(box.min_safe_temp_c)) && Number.isFinite(Number(box.max_safe_temp_c))) {
    return Number(((Number(box.min_safe_temp_c) + Number(box.max_safe_temp_c)) / 2).toFixed(1));
  }
  return defaultFallback;
}

function parseStrictTempInput(rawVal) {
  const s = String(rawVal ?? '').trim();
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && n >= -80 && n <= 60 ? n : NaN;
}

function openBastSignModal(s, refreshFn) {
  const isFactoryReceipt = s.shipment_type === 'pabrik_ke_gudang';
  const boxes = s.boxes || [];

  const boxTempFieldsHtml =
    boxes.length > 1
      ? `
        <div class="card" style="margin-bottom:0;background:#f8fafc;padding:12px;">
          <div class="form-label" style="margin-bottom:8px;">Pemeriksaan Suhu per Kotak Pendingin (${boxes.length} Kotak)</div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${boxes
              .map((b, idx) => {
                const minS = Number(b.min_safe_temp_c ?? 2.0);
                const maxS = Number(b.max_safe_temp_c ?? 8.0);
                const defVal = resolveInitialBoxTemp(b);
                const itemsDesc = (b.items || [])
                  .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
                  .join(', ');
                const inputId = idx === 0 ? 'sBastTemp' : `sBastTemp-${b.id}`;
                return `
                  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;">
                    <div style="flex:1;min-width:200px;">
                      <div><strong>${escapeHtml(b.box_code)}</strong> — ${escapeHtml(b.label || 'Kotak Pendingin')}</div>
                      ${itemsDesc ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : ''}
                      <div class="stat-hint">Batas aman kotak: <strong>${formatTemp(minS)} s.d. ${formatTemp(maxS)}</strong></div>
                    </div>
                    <div style="width:160px;">
                      <label for="${inputId}" class="form-label">Suhu Tiba (°C)</label>
                      <input
                        type="number"
                        id="${inputId}"
                        class="form-control s-bast-box-temp"
                        data-box-id="${b.id}"
                        data-box-code="${escapeHtml(b.box_code)}"
                        data-min-temp="${minS}"
                        data-max-temp="${maxS}"
                        step="0.1"
                        value="${defVal}"
                        required
                      />
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
        <div class="form-group">
          <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
          <select id="sBastCond" class="form-control">
            <option value="baik_lengkap">Baik dan Lengkap</option>
            <option value="jumlah_kurang">Jumlah Kurang</option>
            <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
          </select>
        </div>
      `
      : boxes.length === 1
        ? `
          <div class="form-row-2">
            <div class="form-group">
              <label for="sBastTemp" class="form-label">Suhu Kotak ${escapeHtml(boxes[0].box_code)} Saat Tiba (°C)</label>
              <input
                type="number"
                id="sBastTemp"
                class="form-control s-bast-box-temp"
                data-box-id="${boxes[0].id}"
                data-box-code="${escapeHtml(boxes[0].box_code)}"
                data-min-temp="${Number(boxes[0].min_safe_temp_c ?? 2.0)}"
                data-max-temp="${Number(boxes[0].max_safe_temp_c ?? 8.0)}"
                step="0.1"
                value="${resolveInitialBoxTemp(boxes[0])}"
                required
              />
              ${(boxes[0].items || []).length > 0
                ? `<div class="stat-hint">Isi: ${(boxes[0].items || []).map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`).join(', ')}</div>`
                : ''
              }
              <div class="stat-hint">Batas aman: <strong>${formatTemp(boxes[0].min_safe_temp_c)} s.d. ${formatTemp(boxes[0].max_safe_temp_c)}</strong></div>
            </div>
            <div class="form-group">
              <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
              <select id="sBastCond" class="form-control">
                <option value="baik_lengkap">Baik dan Lengkap</option>
                <option value="jumlah_kurang">Jumlah Kurang</option>
                <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
              </select>
            </div>
          </div>
        `
        : `
          <div class="form-row-2">
            <div class="form-group">
              <label for="sBastTemp" class="form-label">Suhu Kotak Saat Tiba (°C)</label>
              <input type="number" id="sBastTemp" class="form-control" step="0.1" value="4.5" required />
            </div>
            <div class="form-group">
              <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
              <select id="sBastCond" class="form-control">
                <option value="baik_lengkap">Baik dan Lengkap</option>
                <option value="jumlah_kurang">Jumlah Kurang</option>
                <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
              </select>
            </div>
          </div>
        `;

  openModal({
    title: `Konfirmasi Terima & Cetak Bukti (${s.shipment_code})`,
    bodyHtml: `
      <div class="inline-alert info">
        Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong><br/>
        Pengantar: ${escapeHtml(s.courier_name)} (${escapeHtml(s.vehicle_plate)})
        ${boxes.length > 1 ? `<br/>Jumlah Kotak: <strong>${boxes.length} kotak pendingin</strong>` : ''}
      </div>
      <div class="form-group">
        <label for="sBastReceiver" class="form-label">Nama Petugas Penerima</label>
        <input type="text" id="sBastReceiver" class="form-control" value="${escapeHtml(state.user?.name || '')}" required />
      </div>
      ${boxTempFieldsHtml}
      <div id="sBastTempWarn" class="inline-alert danger hidden"></div>
      ${isFactoryReceipt
        ? `
          <div class="form-group">
            <label for="sBastLocation" class="form-label">Lokasi Lemari Pendingin Penyimpanan</label>
            <input type="text" id="sBastLocation" class="form-control" value="Lemari Pendingin Utama 1" required />
          </div>
        `
        : ''
      }
      <div class="form-group">
        <label for="sBastNotes" class="form-label">Catatan Pemeriksaan</label>
        <textarea id="sBastNotes" class="form-control" placeholder="Contoh: Kemasan dan suhu sesuai ketentuan."></textarea>
      </div>
      ${signatureFieldHtml({
        id: 'sBastReceiverSignature',
        label: 'Tanda Tangan Digital Petugas Penerima',
        name: state.user?.name || 'Petugas Penerima'
      })}
      ${signatureFieldHtml({
        id: 'sBastCourierSignature',
        label: 'Tanda Tangan Digital Kurir / Driver Logistik',
        name: s.courier_name || 'Kurir / Driver'
      })}
    `,
    footerHtml: `
      <button type="button" id="sBastCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="sBastConfirmBtn" class="btn btn-primary">Konfirmasi Terima &amp; Cetak Bukti</button>
    `,
    onMount: () => {
      const getReceiverSignature = initializeSignatureCanvas(
        'sBastReceiverSignature',
        'sBastReceiverSignatureClear'
      );
      const getCourierSignature = initializeSignatureCanvas(
        'sBastCourierSignature',
        'sBastCourierSignatureClear'
      );
      const warnEl = document.getElementById('sBastTempWarn');
      function updateTempWarn() {
        if (!warnEl) return;
        const badBoxes = [];
        document.querySelectorAll('.s-bast-box-temp').forEach((inp) => {
          const val = parseStrictTempInput(inp.value);
          const minT = Number(inp.dataset.minTemp);
          const maxT = Number(inp.dataset.maxTemp);
          if (Number.isFinite(val) && (val < minT || val > maxT)) {
            badBoxes.push(`${inp.dataset.boxCode || 'Kotak'} (${formatTemp(val)} di luar ${formatTemp(minT)} s.d. ${formatTemp(maxT)})`);
          }
        });
        if (badBoxes.length > 0) {
          warnEl.classList.remove('hidden');
          warnEl.textContent = `Suhu di luar batas aman pada: ${badBoxes.join('; ')}. Pilih kondisi "Suhu Bermasalah (Karantina)" untuk mengkarantina kiriman.`;
        } else {
          warnEl.classList.add('hidden');
          warnEl.textContent = '';
        }
      }
      updateTempWarn();
      document.querySelectorAll('.s-bast-box-temp').forEach((inp) => {
        inp.addEventListener('input', updateTempWarn);
      });

      document.getElementById('sBastCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('sBastConfirmBtn')?.addEventListener('click', async () => {
        const boxInputs = Array.from(document.querySelectorAll('.s-bast-box-temp'));
        let boxTemps = null;
        let singleTemp = null;

        if (boxInputs.length > 0) {
          boxTemps = [];
          for (const inp of boxInputs) {
            const val = parseStrictTempInput(inp.value);
            if (!Number.isFinite(val)) {
              showToast(
                'Suhu Wajib Diisi',
                `Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C) untuk kotak ${inp.dataset.boxCode || ''}.`.trim(),
                'peringatan'
              );
              return;
            }
            boxTemps.push({ box_id: Number(inp.dataset.boxId), arrival_temp_c: val });
          }
        } else {
          singleTemp = parseStrictTempInput(document.getElementById('sBastTemp')?.value);
          if (!Number.isFinite(singleTemp)) {
            showToast('Suhu Wajib Diisi', 'Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C).', 'peringatan');
            return;
          }
        }

        const storageLocation = isFactoryReceipt ? document.getElementById('sBastLocation').value.trim() : undefined;
        if (isFactoryReceipt && !storageLocation) {
          showToast('Lokasi Wajib Diisi', 'Masukkan lokasi lemari pendingin penyimpanan.', 'peringatan');
          return;
        }

        const receiverSignatureData = getReceiverSignature?.() || '';
        const courierSignatureData = getCourierSignature?.() || '';
        if (!receiverSignatureData || !courierSignatureData) {
          showToast(
            'Tanda Tangan Wajib Diisi',
            'Petugas penerima dan kurir / driver harus membubuhkan tanda tangan digital sebelum BAST disahkan.',
            'peringatan'
          );
          return;
        }

        const payload = {
          receiver_name: document.getElementById('sBastReceiver').value.trim(),
          ...(boxTemps ? { box_temps: boxTemps } : { arrival_temp_c: singleTemp }),
          condition_status: document.getElementById('sBastCond').value,
          notes: document.getElementById('sBastNotes').value.trim(),
          storage_location: storageLocation,
          recipient_signature_data: receiverSignatureData,
          courier_signature_data: courierSignatureData
        };
        const btn = document.getElementById('sBastConfirmBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/shipments/${s.id}/bast`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Bukti Serah Terima Tercatat', res.message, res.data?.quarantined ? 'peringatan' : 'sukses');
          printBastDocument(s, res.data.bast, boxTemps);
          refreshFn();
        } catch (err) {
          showToast('Gagal Menyimpan Bukti Terima', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}
