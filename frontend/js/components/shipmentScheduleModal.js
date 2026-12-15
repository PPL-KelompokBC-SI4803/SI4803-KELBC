import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatDateTimeId, formatDurationMinutes, getTodayIso } from '../copy.js';
import { openModal, closeModal } from './modal.js';
import { showToast } from './toast.js';

const COOLING_PRESETS = [
  { label: 'Pendingin Aktif Kendaraan (24 Jam)', hours: 24 },
  { label: 'Kotak Gel Pendingin (12 Jam)', hours: 12 },
  { label: 'Kotak Es Pasif (8 Jam)', hours: 8 },
  { label: 'Kotak Beku Khusus (48 Jam)', hours: 48 }
];

function splitDateTimeParts(rawDateTime) {
  const m = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/.exec(String(rawDateTime || '').trim());
  if (m) return { date: m[1], time: m[2] };
  return { date: getTodayIso(), time: '08:00' };
}

function formatLocalArrival(dateStr, timeStr, addMinutes) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(String(timeStr || '').trim());
  if (!dm || !tm) return '-';
  const base = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0);
  if (isNaN(base.getTime())) return '-';
  const arrival = new Date(base.getTime() + Math.max(0, Number(addMinutes) || 0) * 60000);
  const yyyy = arrival.getFullYear();
  const mm = String(arrival.getMonth() + 1).padStart(2, '0');
  const dd = String(arrival.getDate()).padStart(2, '0');
  const hh = String(arrival.getHours()).padStart(2, '0');
  const mi = String(arrival.getMinutes()).padStart(2, '0');
  return formatDateTimeId(`${yyyy}-${mm}-${dd} ${hh}:${mi}`);
}

async function ensureCatalogFleetsLoaded() {
  if (state.catalog?.fleets && state.catalog.fleets.length > 0) return;
  try {
    const catRes = await apiRequest('/master/catalog');
    state.catalog = catRes.data || state.catalog;
  } catch (err) {
    console.warn('Gagal memuat katalog armada:', err?.message || err);
  }
}

async function fetchAvailableApprovedOrders() {
  try {
    const [reqRes, shipRes] = await Promise.all([
      apiRequest('/requisitions?status=disetujui_dinkes'),
      apiRequest('/shipments')
    ]);
    const activeReqIds = new Set(
      (shipRes.data || [])
        .filter((s) => s.requisition_id && ['siap_kirim', 'dalam_perjalanan', 'terlambat', 'tiba'].includes(s.status))
        .map((s) => Number(s.requisition_id))
    );
    return (reqRes.data || []).filter((r) => !activeReqIds.has(Number(r.id)));
  } catch (err) {
    console.warn('Gagal memuat daftar pesanan disetujui:', err?.message || err);
    return [];
  }
}

function resolveInitialWarehouseId(isEdit, shipment, requisition, warehouses) {
  if (isEdit) return Number(shipment.warehouse_id);
  if (requisition) return Number(requisition.warehouse_id);
  return Number(warehouses[0]?.id || 1);
}

function buildInitialStopsState({ isEdit, shipment, requisition, facilities, initialWarehouseId, initialTravelMins }) {
  if (isEdit && Array.isArray(shipment.route_stops) && shipment.route_stops.length > 0) {
    let prevEta = 0;
    return shipment.route_stops.map((st) => {
      const etaMin = Number(st.eta_minutes_from_start || 0);
      const segMin = Math.max(15, etaMin - prevEta || Math.round(initialTravelMins / shipment.route_stops.length));
      prevEta = etaMin;
      return {
        facility_id: st.facility_id ? Number(st.facility_id) : Number(facilities[0]?.id || 1),
        requisition_id: st.requisition_id ? Number(st.requisition_id) : null,
        distance_km: Number(st.distance_km || 20),
        segment_minutes: segMin
      };
    });
  }
  if (requisition) {
    return [
      {
        facility_id: Number(requisition.facility_id),
        requisition_id: Number(requisition.id),
        distance_km: 24,
        segment_minutes: 90
      }
    ];
  }
  const defaultFac = facilities.find((f) => Number(f.default_warehouse_id) === initialWarehouseId) || facilities[0];
  return [
    {
      facility_id: Number(defaultFac?.id || 1),
      requisition_id: null,
      distance_km: 24,
      segment_minutes: 90
    }
  ];
}

function computeTotalDistance(stopsState) {
  return stopsState.reduce((sum, s) => sum + (Number(s.distance_km) || 0), 0);
}

function computeTotalMinutes(stopsState) {
  return stopsState.reduce((sum, s) => sum + (Number(s.segment_minutes) || 0), 0);
}

function buildScheduleHeaderSectionHtml({ isEdit, shipment, requisition, approvedOrders, warehouses, initialWarehouseId }) {
  if (isEdit) {
    const orderInfoHtml = shipment.order_number
      ? ` • Pesanan: <strong>${escapeHtml(shipment.order_number)}</strong>`
      : '';
    return `
      <div class="inline-alert info" style="margin-bottom:0;">
        <strong>${escapeHtml(shipment.shipment_code)}</strong> • Gudang Asal: <strong>${escapeHtml(shipment.warehouse_name)}</strong>
        ${orderInfoHtml}
      </div>
    `;
  }

  const orderOptionsHtml = approvedOrders
    .map((o) => {
      const selectedAttr = requisition && Number(requisition.id) === Number(o.id) ? 'selected' : '';
      return `<option value="${o.id}" ${selectedAttr}>${escapeHtml(o.order_number)} — ${escapeHtml(o.facility_name)} (${escapeHtml(o.warehouse_name)})</option>`;
    })
    .join('');

  const warehouseOptionsHtml = warehouses
    .map((w) => {
      const selectedAttr = Number(w.id) === initialWarehouseId ? 'selected' : '';
      return `<option value="${w.id}" ${selectedAttr}>${escapeHtml(w.name)} (${escapeHtml(w.region_name)})</option>`;
    })
    .join('');

  const disabledAttr = requisition ? 'disabled' : '';
  return `
    <div class="form-row-2">
      <div class="form-group">
        <label for="schedReqSelect" class="form-label">Pesanan Puskesmas Disetujui (Opsional)</label>
        <select id="schedReqSelect" class="form-control">
          <option value="">-- Rute Terjadwal Langsung (Multi-Tujuan) --</option>
          ${orderOptionsHtml}
        </select>
      </div>
      <div class="form-group">
        <label for="schedWarehouseSelect" class="form-label">Gudang Asal Pengirim</label>
        <select id="schedWarehouseSelect" class="form-control" ${disabledAttr}>
          ${warehouseOptionsHtml}
        </select>
      </div>
    </div>
  `;
}

function buildScheduleModalBodyHtml(ctx) {
  const {
    isEdit,
    shipment,
    fleets,
    matchingFleet,
    initialCoolingType,
    initialParts,
    initTravelHours,
    initTravelRemMins,
    initialCoolingHours
  } = ctx;

  const headerSectionHtml = buildScheduleHeaderSectionHtml(ctx);
  const fleetOptionsHtml = fleets
    .map((fv) => {
      const selectedAttr = matchingFleet && Number(matchingFleet.id) === Number(fv.id) ? 'selected' : '';
      return `<option value="${fv.id}" ${selectedAttr}>${escapeHtml(fv.name)} (${escapeHtml(fv.vehicle_plate)}) — Ketahanan ${fv.cooling_durability_hours} jam</option>`;
    })
    .join('');
  const coolingOptionsHtml = COOLING_PRESETS.map((p) => {
    const selectedAttr = initialCoolingType === p.label ? 'selected' : '';
    return `<option value="${escapeHtml(p.label)}" data-hours="${p.hours}" ${selectedAttr}>${escapeHtml(p.label)}</option>`;
  }).join('');

  const fleetNameVal = isEdit ? (shipment.fleet_name || '') : (matchingFleet?.name || 'Truk Pendingin Box 01');
  const courierVal = isEdit ? shipment.courier_name : (matchingFleet?.default_driver_name || '');
  const plateVal = isEdit ? shipment.vehicle_plate : (matchingFleet?.vehicle_plate || '');
  const phoneVal = isEdit ? shipment.driver_phone : (matchingFleet?.default_driver_phone || '');
  const notesVal = isEdit ? (shipment.schedule_notes || '') : '';

  return `
    <form id="shipmentScheduleForm" novalidate style="display:flex;flex-direction:column;gap:14px;">
      ${headerSectionHtml}

      <div class="card" style="margin-bottom:0;background:#f8fafc;padding:14px;">
        <div style="font-weight:800;font-size:14px;margin-bottom:10px;color:var(--text-main);">1. Penugasan Armada &amp; Pengemudi</div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="schedFleetSelect" class="form-label">Pilih Armada Kendaraan Pendingin</label>
            <select id="schedFleetSelect" class="form-control">
              ${fleetOptionsHtml}
              <option value="__custom__" ${!matchingFleet ? 'selected' : ''}>Armada Khusus / Input Manual</option>
            </select>
          </div>
          <div class="form-group">
            <label for="schedFleetName" class="form-label">Nama Unit Armada</label>
            <input type="text" id="schedFleetName" class="form-control" value="${escapeHtml(fleetNameVal)}" required />
          </div>
        </div>
        <div class="form-row-2" style="margin-top:10px;">
          <div class="form-group">
            <label for="schedCourierName" class="form-label">Nama Pengemudi Bertugas</label>
            <input type="text" id="schedCourierName" class="form-control" value="${escapeHtml(courierVal)}" required />
          </div>
          <div class="form-group">
            <label for="schedVehiclePlate" class="form-label">Pelat Nomor Kendaraan</label>
            <input type="text" id="schedVehiclePlate" class="form-control" value="${escapeHtml(plateVal)}" required />
          </div>
        </div>
        <div class="form-row-2" style="margin-top:10px;">
          <div class="form-group">
            <label for="schedDriverPhone" class="form-label">Nomor Telepon Pengemudi</label>
            <input type="text" id="schedDriverPhone" class="form-control" value="${escapeHtml(phoneVal)}" required />
          </div>
          <div class="form-group">
            <label for="schedCoolingType" class="form-label">Jenis Pendingin &amp; Ketahanan</label>
            <select id="schedCoolingType" class="form-control">
              ${coolingOptionsHtml}
            </select>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:0;padding:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <div style="font-weight:800;font-size:14px;color:var(--text-main);">2. Urutan Rute Logistik &amp; Titik Tujuan</div>
            <div class="stat-hint" style="margin-top:2px;">Susun satu atau beberapa titik tujuan Puskesmas sesuai urutan pengantaran</div>
          </div>
          <button type="button" id="schedAddStopBtn" class="btn btn-secondary">+ Tambah Titik Tujuan</button>
        </div>
        <div id="schedStopsList" class="stop-builder-list"></div>
      </div>

      <div class="card" style="margin-bottom:0;background:#f8fafc;padding:14px;">
        <div style="font-weight:800;font-size:14px;margin-bottom:10px;color:var(--text-main);">3. Jadwal Keberangkatan &amp; Batas Ketahanan Pendingin</div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="schedDepartureDate" class="form-label">Tanggal Keberangkatan</label>
            <input type="date" id="schedDepartureDate" class="form-control" value="${escapeHtml(initialParts.date)}" required />
          </div>
          <div class="form-group">
            <label for="schedDepartureTime" class="form-label">Jam Keberangkatan</label>
            <input type="time" id="schedDepartureTime" class="form-control" value="${escapeHtml(initialParts.time)}" required />
          </div>
        </div>
        <div class="form-row-2" style="margin-top:10px;">
          <div class="form-group">
            <label class="form-label">Total Estimasi Waktu Tempuh</label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div>
                <input type="number" id="schedTravelHours" class="form-control" min="0" max="168" value="${initTravelHours}" aria-label="Jam tempuh" />
                <div class="stat-hint">Jam</div>
              </div>
              <div>
                <input type="number" id="schedTravelMinutes" class="form-control" min="0" max="59" value="${initTravelRemMins}" aria-label="Menit tempuh" />
                <div class="stat-hint">Menit</div>
              </div>
            </div>
          </div>
          <div class="form-group">
            <label for="schedCoolingHours" class="form-label">Batas Ketahanan Pendingin Maksimal (Jam)</label>
            <input type="number" id="schedCoolingHours" class="form-control" min="1" max="168" step="0.5" value="${initialCoolingHours}" required />
            <div class="stat-hint">Total jarak rute: <strong id="schedTotalDistanceText">0.0 km</strong></div>
          </div>
        </div>
      </div>

      <div id="schedRetentionBox" class="retention-box"></div>

      <div class="form-group">
        <label for="schedNotes" class="form-label">Catatan Rute &amp; Instruksi Pengantaran</label>
        <textarea id="schedNotes" class="form-control" placeholder="Contoh: Prioritaskan pengantaran titik pertama sebelum siang hari, pastikan segel kotak utuh.">${escapeHtml(notesVal)}</textarea>
      </div>

      <div id="schedFormError" class="inline-alert danger hidden"></div>
    </form>
  `;
}

function evaluateRetentionStatus(totalTravelMins, coolingCapMins) {
  const marginMins = coolingCapMins - totalTravelMins;
  if (totalTravelMins <= 0 || coolingCapMins <= 0) {
    return {
      statusClass: 'bahaya',
      badgeClass: 'badge-danger',
      badgeLabel: marginMins < 0 ? 'Melebihi Batas Pendingin' : 'Cadangan Tipis',
      statusMessage: 'Estimasi waktu tempuh dan batas ketahanan pendingin harus lebih dari 0.',
      disableSubmit: true
    };
  }
  if (marginMins < 0) {
    return {
      statusClass: 'bahaya',
      badgeClass: 'badge-danger',
      badgeLabel: 'Melebihi Batas Pendingin',
      statusMessage: `Bahaya — Estimasi perjalanan melebihi ketahanan pendingin sebesar ${formatDurationMinutes(Math.abs(marginMins))}. Gunakan armada dengan pendingin lebih lama atau pecah rute pengiriman!`,
      disableSubmit: true
    };
  }
  if (marginMins <= 120) {
    return {
      statusClass: 'waspada',
      badgeClass: 'badge-warn',
      badgeLabel: 'Cadangan Tipis',
      statusMessage: `Waspada — Sisa cadangan waktu pendingin tipis (${formatDurationMinutes(marginMins)}). Pastikan armada berangkat tepat waktu.`,
      disableSubmit: false
    };
  }
  return {
    statusClass: 'aman',
    badgeClass: 'badge-safe',
    badgeLabel: 'Jadwal Aman',
    statusMessage: `Aman — Selisih waktu cadangan ${formatDurationMinutes(marginMins)} sebelum batas ketahanan pendingin habis.`,
    disableSubmit: false
  };
}

function buildStopRowHtml(st, idx, totalStops, facilities) {
  const facilityOptionsHtml = facilities
    .map((f) => {
      const selectedAttr = Number(f.id) === Number(st.facility_id) ? 'selected' : '';
      return `<option value="${f.id}" ${selectedAttr}>${escapeHtml(f.name)} (${escapeHtml(f.region_name)})</option>`;
    })
    .join('');

  return `
    <div class="stop-builder-row" data-stop-idx="${idx}">
      <div class="stop-order-pill">Titik ${idx + 1}</div>
      <div class="form-group">
        <label class="form-label">Puskesmas Tujuan</label>
        <select class="form-control sched-stop-facility" data-stop-idx="${idx}">
          ${facilityOptionsHtml}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">Jarak (km)</label>
        <input type="number" class="form-control sched-stop-dist" data-stop-idx="${idx}" min="0" step="0.5" value="${Number(st.distance_km)}" />
      </div>
      <div class="form-group">
        <label class="form-label">Tempuh (mnt)</label>
        <input type="number" class="form-control sched-stop-minutes" data-stop-idx="${idx}" min="5" step="5" value="${Number(st.segment_minutes)}" />
      </div>
      <div class="stop-row-actions">
        <button type="button" class="btn btn-secondary btn-stop-up" data-stop-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naikkan urutan">Naik</button>
        <button type="button" class="btn btn-secondary btn-stop-down" data-stop-idx="${idx}" ${idx === totalStops - 1 ? 'disabled' : ''} title="Turunkan urutan">Turun</button>
        <button type="button" class="btn btn-danger btn-stop-remove" data-stop-idx="${idx}" ${totalStops <= 1 ? 'disabled' : ''}>Hapus</button>
      </div>
    </div>
  `;
}

function bindStopRowEvents(stopsHost, getStops, { totalDistEl, onRerender, onSyncTotal }) {
  stopsHost.querySelectorAll('.sched-stop-facility').forEach((el) => {
    el.addEventListener('change', () => {
      const idx = Number(el.dataset.stopIdx);
      getStops()[idx].facility_id = Number(el.value);
    });
  });

  stopsHost.querySelectorAll('.sched-stop-dist').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.dataset.stopIdx);
      const stops = getStops();
      stops[idx].distance_km = Math.max(0, parseFloat(el.value || '0') || 0);
      if (totalDistEl) totalDistEl.textContent = `${computeTotalDistance(stops).toFixed(1)} km`;
    });
  });

  stopsHost.querySelectorAll('.sched-stop-minutes').forEach((el) => {
    el.addEventListener('input', () => {
      const idx = Number(el.dataset.stopIdx);
      getStops()[idx].segment_minutes = Math.max(0, parseInt(el.value || '0', 10) || 0);
      onSyncTotal();
    });
  });

  stopsHost.querySelectorAll('.btn-stop-up').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.stopIdx);
      const stops = getStops();
      if (idx > 0) {
        const tmp = stops[idx - 1];
        stops[idx - 1] = stops[idx];
        stops[idx] = tmp;
        onRerender();
        onSyncTotal();
      }
    });
  });

  stopsHost.querySelectorAll('.btn-stop-down').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.stopIdx);
      const stops = getStops();
      if (idx < stops.length - 1) {
        const tmp = stops[idx + 1];
        stops[idx + 1] = stops[idx];
        stops[idx] = tmp;
        onRerender();
        onSyncTotal();
      }
    });
  });

  stopsHost.querySelectorAll('.btn-stop-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.stopIdx);
      const stops = getStops();
      if (stops.length > 1) {
        stops.splice(idx, 1);
        onRerender();
        onSyncTotal();
      }
    });
  });
}

function resolveSubmitRequisitionId(isEdit, shipment, reqSelect) {
  if (isEdit) return shipment.requisition_id || null;
  if (reqSelect?.value) return Number(reqSelect.value);
  return null;
}

function buildScheduleSubmitPayload(els, { isEdit, shipment, stopsState }) {
  const totalTravelMins =
    (parseInt(els.travelHoursEl.value || '0', 10) || 0) * 60 +
    (parseInt(els.travelMinsEl.value || '0', 10) || 0);
  const totalDistKm = computeTotalDistance(stopsState);
  const selectedFleetId =
    els.fleetSelect?.value && els.fleetSelect.value !== '__custom__' ? Number(els.fleetSelect.value) : null;

  return {
    warehouse_id: isEdit ? Number(shipment.warehouse_id) : Number(els.whSelect.value),
    requisition_id: resolveSubmitRequisitionId(isEdit, shipment, els.reqSelect),
    fleet_vehicle_id: selectedFleetId,
    fleet_name: els.fleetNameEl.value.trim(),
    courier_name: els.courierEl.value.trim(),
    vehicle_plate: els.plateEl.value.trim().toUpperCase(),
    driver_phone: els.phoneEl.value.trim(),
    departure_at: `${els.depDateEl.value} ${els.depTimeEl.value}`,
    travel_duration_minutes: totalTravelMins,
    route_distance_km: Number(totalDistKm.toFixed(1)),
    cooling_type: els.coolingTypeEl.value,
    cooling_durability_hours: parseFloat(els.coolingHoursEl.value),
    schedule_notes: document.getElementById('schedNotes').value.trim(),
    route_stops: stopsState.map((s) => ({
      facility_id: s.facility_id,
      requisition_id: s.requisition_id,
      distance_km: s.distance_km,
      segment_minutes: s.segment_minutes
    }))
  };
}

function mountScheduleModal({ isEdit, shipment, approvedOrders, facilities, fleets, initialStops, onSaved }) {
  let stopsState = initialStops;

  const els = {
    reqSelect: document.getElementById('schedReqSelect'),
    whSelect: document.getElementById('schedWarehouseSelect'),
    fleetSelect: document.getElementById('schedFleetSelect'),
    fleetNameEl: document.getElementById('schedFleetName'),
    courierEl: document.getElementById('schedCourierName'),
    plateEl: document.getElementById('schedVehiclePlate'),
    phoneEl: document.getElementById('schedDriverPhone'),
    coolingTypeEl: document.getElementById('schedCoolingType'),
    coolingHoursEl: document.getElementById('schedCoolingHours'),
    depDateEl: document.getElementById('schedDepartureDate'),
    depTimeEl: document.getElementById('schedDepartureTime'),
    travelHoursEl: document.getElementById('schedTravelHours'),
    travelMinsEl: document.getElementById('schedTravelMinutes'),
    stopsHost: document.getElementById('schedStopsList'),
    retentionBox: document.getElementById('schedRetentionBox'),
    totalDistEl: document.getElementById('schedTotalDistanceText'),
    errBox: document.getElementById('schedFormError'),
    submitBtn: document.getElementById('schedSubmitBtn')
  };

  function updateRetentionPreview() {
    const totalTravelMins =
      (parseInt(els.travelHoursEl.value || '0', 10) || 0) * 60 +
      (parseInt(els.travelMinsEl.value || '0', 10) || 0);
    const coolingHours = parseFloat(els.coolingHoursEl.value || '0') || 0;
    const coolingCapMins = Math.round(coolingHours * 60);
    if (els.totalDistEl) els.totalDistEl.textContent = `${computeTotalDistance(stopsState).toFixed(1)} km`;

    const targetArrivalStr = formatLocalArrival(els.depDateEl.value, els.depTimeEl.value, totalTravelMins);
    const pctUsed = coolingCapMins > 0 ? Math.min(100, Math.max(4, Math.round((totalTravelMins / coolingCapMins) * 100))) : 100;
    const evalRes = evaluateRetentionStatus(totalTravelMins, coolingCapMins);
    els.submitBtn.disabled = evalRes.disableSubmit;

    els.retentionBox.className = `retention-box ${evalRes.statusClass}`;
    els.retentionBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:14px;">Evaluasi Ketahanan Pendingin &amp; Target Tiba</strong>
        <span class="badge ${evalRes.badgeClass}">${evalRes.badgeLabel}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:14px;">
        <span>Target Tiba: <strong>${escapeHtml(targetArrivalStr)}</strong></span>
        <span>Waktu Tempuh: <strong>${formatDurationMinutes(totalTravelMins)}</strong></span>
        <span>Ketahanan Maksimal: <strong>${coolingHours} jam</strong></span>
      </div>
      <div class="retention-meter-track">
        <div class="retention-meter-fill ${evalRes.statusClass}" style="width:${pctUsed}%;"></div>
      </div>
      <div style="font-size:14px;font-weight:600;">${escapeHtml(evalRes.statusMessage)}</div>
    `;
  }

  function syncTotalFromStops() {
    const totalDist = computeTotalDistance(stopsState);
    const totalMins = computeTotalMinutes(stopsState);
    if (els.totalDistEl) els.totalDistEl.textContent = `${totalDist.toFixed(1)} km`;
    if (els.travelHoursEl && els.travelMinsEl && totalMins > 0) {
      els.travelHoursEl.value = String(Math.floor(totalMins / 60));
      els.travelMinsEl.value = String(totalMins % 60);
    }
    updateRetentionPreview();
  }

  function renderStops() {
    els.stopsHost.innerHTML = stopsState
      .map((st, idx) => buildStopRowHtml(st, idx, stopsState.length, facilities))
      .join('');
    bindStopRowEvents(els.stopsHost, () => stopsState, {
      totalDistEl: els.totalDistEl,
      onRerender: renderStops,
      onSyncTotal: syncTotalFromStops
    });
  }

  els.reqSelect?.addEventListener('change', () => {
    const selectedReqId = Number(els.reqSelect.value);
    const ord = approvedOrders.find((o) => Number(o.id) === selectedReqId);
    if (ord) {
      if (els.whSelect) {
        els.whSelect.value = String(ord.warehouse_id);
        els.whSelect.disabled = true;
      }
      stopsState = [
        {
          facility_id: Number(ord.facility_id),
          requisition_id: Number(ord.id),
          distance_km: 24,
          segment_minutes: 90
        }
      ];
      const whFleet = fleets.find((fv) => Number(fv.warehouse_id) === Number(ord.warehouse_id));
      if (whFleet && els.fleetSelect) {
        els.fleetSelect.value = String(whFleet.id);
        els.fleetSelect.dispatchEvent(new Event('change'));
      }
      renderStops();
      syncTotalFromStops();
    } else if (els.whSelect) {
      els.whSelect.disabled = false;
    }
  });

  els.fleetSelect?.addEventListener('change', () => {
    const val = els.fleetSelect.value;
    if (val === '__custom__') return;
    const fv = fleets.find((f) => Number(f.id) === Number(val));
    if (!fv) return;
    els.fleetNameEl.value = fv.name;
    els.courierEl.value = fv.default_driver_name;
    els.plateEl.value = fv.vehicle_plate;
    els.phoneEl.value = fv.default_driver_phone;
    els.coolingTypeEl.value = fv.cooling_type;
    els.coolingHoursEl.value = String(fv.cooling_durability_hours);
    updateRetentionPreview();
  });

  els.coolingTypeEl?.addEventListener('change', () => {
    const selOpt = els.coolingTypeEl.options[els.coolingTypeEl.selectedIndex];
    const presetHours = Number(selOpt?.dataset?.hours);
    if (Number.isFinite(presetHours) && presetHours > 0) {
      els.coolingHoursEl.value = String(presetHours);
      updateRetentionPreview();
    }
  });

  document.getElementById('schedAddStopBtn')?.addEventListener('click', () => {
    const usedFacIds = new Set(stopsState.map((s) => Number(s.facility_id)));
    const nextFac = facilities.find((f) => !usedFacIds.has(Number(f.id))) || facilities[0];
    stopsState.push({
      facility_id: Number(nextFac?.id || 1),
      requisition_id: null,
      distance_km: 18,
      segment_minutes: 45
    });
    renderStops();
    syncTotalFromStops();
  });

  [els.depDateEl, els.depTimeEl, els.travelHoursEl, els.travelMinsEl, els.coolingHoursEl].forEach((el) => {
    el?.addEventListener('input', updateRetentionPreview);
    el?.addEventListener('change', updateRetentionPreview);
  });

  renderStops();
  if (!isEdit) {
    syncTotalFromStops();
  } else {
    updateRetentionPreview();
  }

  document.getElementById('schedCancelBtn')?.addEventListener('click', closeModal);

  els.submitBtn?.addEventListener('click', async () => {
    els.errBox.classList.add('hidden');
    els.errBox.textContent = '';

    const payload = buildScheduleSubmitPayload(els, { isEdit, shipment, stopsState });

    els.submitBtn.disabled = true;
    const prevLabel = els.submitBtn.textContent;
    els.submitBtn.textContent = 'Menyimpan Jadwal...';
    try {
      const res = isEdit
        ? await apiRequest(`/shipments/${shipment.id}/schedule`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          })
        : await apiRequest('/shipments/schedule', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
      closeModal();
      showToast(isEdit ? 'Jadwal Diperbarui' : 'Jadwal Pengiriman Disimpan', res.message, 'sukses');
      if (typeof onSaved === 'function') onSaved(res.data);
    } catch (err) {
      els.errBox.classList.remove('hidden');
      els.errBox.textContent = err.message;
      els.submitBtn.disabled = false;
      els.submitBtn.textContent = prevLabel;
    }
  });
}

export async function openShipmentScheduleModal({ mode = 'create', shipment = null, requisition = null, onSaved = null } = {}) {
  const isEdit = mode === 'edit' && Boolean(shipment);
  await ensureCatalogFleetsLoaded();
  const approvedOrders = isEdit ? [] : await fetchAvailableApprovedOrders();

  const warehouses = state.catalog.warehouses || [];
  const facilities = state.catalog.facilities || [];
  const fleets = state.catalog.fleets || [];

  const initialWarehouseId = resolveInitialWarehouseId(isEdit, shipment, requisition, warehouses);
  const matchingFleet = isEdit
    ? fleets.find((f) => Number(f.id) === Number(shipment.fleet_vehicle_id)) || null
    : fleets.find((f) => Number(f.warehouse_id) === initialWarehouseId) || fleets[0] || null;
  const initialParts = isEdit
    ? splitDateTimeParts(shipment.departure_at || `${shipment.eta_date || getTodayIso()} 08:00`)
    : { date: getTodayIso(), time: '08:00' };
  const initialTravelMins = isEdit && Number(shipment.travel_duration_minutes) > 0
    ? Number(shipment.travel_duration_minutes)
    : 90;
  const initialCoolingType = isEdit && shipment.cooling_type
    ? shipment.cooling_type
    : matchingFleet?.cooling_type || COOLING_PRESETS[0].label;
  const initialCoolingHours = isEdit && Number(shipment.cooling_durability_hours) > 0
    ? Number(shipment.cooling_durability_hours)
    : Number(matchingFleet?.cooling_durability_hours || 24);
  const stopsState = buildInitialStopsState({
    isEdit,
    shipment,
    requisition,
    facilities,
    initialWarehouseId,
    initialTravelMins
  });

  const bodyHtml = buildScheduleModalBodyHtml({
    isEdit,
    shipment,
    requisition,
    approvedOrders,
    warehouses,
    fleets,
    matchingFleet,
    initialWarehouseId,
    initialParts,
    initialCoolingType,
    initialCoolingHours,
    initTravelHours: Math.floor(initialTravelMins / 60),
    initTravelRemMins: initialTravelMins % 60
  });

  openModal({
    title: isEdit
      ? `Atur Jadwal, Armada & Rute (${shipment.shipment_code})`
      : 'Susun Jadwal Pengiriman, Penugasan Armada & Rute Logistik',
    bodyHtml,
    footerHtml: `
      <button type="button" id="schedCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="schedSubmitBtn" class="btn btn-primary">${isEdit ? 'Simpan Perubahan Jadwal' : 'Simpan Jadwal & Tugaskan Armada'}</button>
    `,
    onMount: () => {
      mountScheduleModal({
        isEdit,
        shipment,
        approvedOrders,
        facilities,
        fleets,
        initialStops: stopsState,
        onSaved
      });
    }
  });
}
