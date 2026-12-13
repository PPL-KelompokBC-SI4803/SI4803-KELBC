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

export async function openShipmentScheduleModal({ mode = 'create', shipment = null, requisition = null, onSaved = null } = {}) {
  const isEdit = mode === 'edit' && Boolean(shipment);

  if (!state.catalog?.fleets || state.catalog.fleets.length === 0) {
    try {
      const catRes = await apiRequest('/master/catalog');
      state.catalog = catRes.data || state.catalog;
    } catch (_err) {
      void _err;
    }
  }

  let approvedOrders = [];
  if (!isEdit) {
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
      approvedOrders = (reqRes.data || []).filter((r) => !activeReqIds.has(Number(r.id)));
    } catch (_err) {
      approvedOrders = [];
    }
  }

  const warehouses = state.catalog.warehouses || [];
  const facilities = state.catalog.facilities || [];
  const fleets = state.catalog.fleets || [];

  const initialWarehouseId = isEdit
    ? Number(shipment.warehouse_id)
    : requisition
      ? Number(requisition.warehouse_id)
      : Number(warehouses[0]?.id || 1);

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

  let stopsState = [];
  if (isEdit && Array.isArray(shipment.route_stops) && shipment.route_stops.length > 0) {
    let prevEta = 0;
    stopsState = shipment.route_stops.map((st) => {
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
  } else if (requisition) {
    stopsState = [
      {
        facility_id: Number(requisition.facility_id),
        requisition_id: Number(requisition.id),
        distance_km: 24,
        segment_minutes: 90
      }
    ];
  } else {
    const defaultFac = facilities.find((f) => Number(f.default_warehouse_id) === initialWarehouseId) || facilities[0];
    stopsState = [
      {
        facility_id: Number(defaultFac?.id || 1),
        requisition_id: null,
        distance_km: 24,
        segment_minutes: 90
      }
    ];
  }

  const initTravelHours = Math.floor(initialTravelMins / 60);
  const initTravelRemMins = initialTravelMins % 60;

  openModal({
    title: isEdit
      ? `Atur Jadwal, Armada & Rute (${shipment.shipment_code})`
      : 'Susun Jadwal Pengiriman, Penugasan Armada & Rute Logistik',
    bodyHtml: `
      <form id="shipmentScheduleForm" novalidate style="display:flex;flex-direction:column;gap:14px;">
        ${!isEdit
          ? `
            <div class="form-row-2">
              <div class="form-group">
                <label for="schedReqSelect" class="form-label">Pesanan Puskesmas Disetujui (Opsional)</label>
                <select id="schedReqSelect" class="form-control">
                  <option value="">-- Rute Terjadwal Langsung (Multi-Tujuan) --</option>
                  ${approvedOrders
                    .map(
                      (o) =>
                        `<option value="${o.id}" ${requisition && Number(requisition.id) === Number(o.id) ? 'selected' : ''}>${escapeHtml(o.order_number)} — ${escapeHtml(o.facility_name)} (${escapeHtml(o.warehouse_name)})</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div class="form-group">
                <label for="schedWarehouseSelect" class="form-label">Gudang Asal Pengirim</label>
                <select id="schedWarehouseSelect" class="form-control" ${requisition ? 'disabled' : ''}>
                  ${warehouses
                    .map(
                      (w) =>
                        `<option value="${w.id}" ${Number(w.id) === initialWarehouseId ? 'selected' : ''}>${escapeHtml(w.name)} (${escapeHtml(w.region_name)})</option>`
                    )
                    .join('')}
                </select>
              </div>
            </div>
          `
          : `
            <div class="inline-alert info" style="margin-bottom:0;">
              <strong>${escapeHtml(shipment.shipment_code)}</strong> • Gudang Asal: <strong>${escapeHtml(shipment.warehouse_name)}</strong>
              ${shipment.order_number ? ` • Pesanan: <strong>${escapeHtml(shipment.order_number)}</strong>` : ''}
            </div>
          `
        }

        <div class="card" style="margin-bottom:0;background:#f8fafc;padding:14px;">
          <div style="font-weight:800;font-size:14px;margin-bottom:10px;color:var(--text-main);">1. Penugasan Armada &amp; Pengemudi</div>
          <div class="form-row-2">
            <div class="form-group">
              <label for="schedFleetSelect" class="form-label">Pilih Armada Kendaraan Pendingin</label>
              <select id="schedFleetSelect" class="form-control">
                ${fleets
                  .map(
                    (fv) =>
                      `<option value="${fv.id}" ${matchingFleet && Number(matchingFleet.id) === Number(fv.id) ? 'selected' : ''}>${escapeHtml(fv.name)} (${escapeHtml(fv.vehicle_plate)}) — Ketahanan ${fv.cooling_durability_hours} jam</option>`
                  )
                  .join('')}
                <option value="__custom__" ${!matchingFleet ? 'selected' : ''}>Armada Khusus / Input Manual</option>
              </select>
            </div>
            <div class="form-group">
              <label for="schedFleetName" class="form-label">Nama Unit Armada</label>
              <input type="text" id="schedFleetName" class="form-control" value="${escapeHtml(isEdit ? (shipment.fleet_name || '') : (matchingFleet?.name || 'Truk Pendingin Box 01'))}" required />
            </div>
          </div>
          <div class="form-row-2" style="margin-top:10px;">
            <div class="form-group">
              <label for="schedCourierName" class="form-label">Nama Pengemudi Bertugas</label>
              <input type="text" id="schedCourierName" class="form-control" value="${escapeHtml(isEdit ? shipment.courier_name : (matchingFleet?.default_driver_name || ''))}" required />
            </div>
            <div class="form-group">
              <label for="schedVehiclePlate" class="form-label">Pelat Nomor Kendaraan</label>
              <input type="text" id="schedVehiclePlate" class="form-control" value="${escapeHtml(isEdit ? shipment.vehicle_plate : (matchingFleet?.vehicle_plate || ''))}" required />
            </div>
          </div>
          <div class="form-row-2" style="margin-top:10px;">
            <div class="form-group">
              <label for="schedDriverPhone" class="form-label">Nomor Telepon Pengemudi</label>
              <input type="text" id="schedDriverPhone" class="form-control" value="${escapeHtml(isEdit ? shipment.driver_phone : (matchingFleet?.default_driver_phone || ''))}" required />
            </div>
            <div class="form-group">
              <label for="schedCoolingType" class="form-label">Jenis Pendingin &amp; Ketahanan</label>
              <select id="schedCoolingType" class="form-control">
                ${COOLING_PRESETS.map(
                  (p) => `<option value="${escapeHtml(p.label)}" data-hours="${p.hours}" ${initialCoolingType === p.label ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
                ).join('')}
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
          <textarea id="schedNotes" class="form-control" placeholder="Contoh: Prioritaskan pengantaran titik pertama sebelum siang hari, pastikan segel kotak utuh.">${escapeHtml(isEdit ? (shipment.schedule_notes || '') : '')}</textarea>
        </div>

        <div id="schedFormError" class="inline-alert danger hidden"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" id="schedCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="schedSubmitBtn" class="btn btn-primary">${isEdit ? 'Simpan Perubahan Jadwal' : 'Simpan Jadwal & Tugaskan Armada'}</button>
    `,
    onMount: () => {
      const reqSelect = document.getElementById('schedReqSelect');
      const whSelect = document.getElementById('schedWarehouseSelect');
      const fleetSelect = document.getElementById('schedFleetSelect');
      const fleetNameEl = document.getElementById('schedFleetName');
      const courierEl = document.getElementById('schedCourierName');
      const plateEl = document.getElementById('schedVehiclePlate');
      const phoneEl = document.getElementById('schedDriverPhone');
      const coolingTypeEl = document.getElementById('schedCoolingType');
      const coolingHoursEl = document.getElementById('schedCoolingHours');
      const depDateEl = document.getElementById('schedDepartureDate');
      const depTimeEl = document.getElementById('schedDepartureTime');
      const travelHoursEl = document.getElementById('schedTravelHours');
      const travelMinsEl = document.getElementById('schedTravelMinutes');
      const stopsHost = document.getElementById('schedStopsList');
      const retentionBox = document.getElementById('schedRetentionBox');
      const totalDistEl = document.getElementById('schedTotalDistanceText');
      const errBox = document.getElementById('schedFormError');
      const submitBtn = document.getElementById('schedSubmitBtn');

      function syncTotalFromStops() {
        const totalDist = stopsState.reduce((sum, s) => sum + (Number(s.distance_km) || 0), 0);
        const totalMins = stopsState.reduce((sum, s) => sum + (Number(s.segment_minutes) || 0), 0);
        if (totalDistEl) totalDistEl.textContent = `${totalDist.toFixed(1)} km`;
        if (travelHoursEl && travelMinsEl && totalMins > 0) {
          travelHoursEl.value = String(Math.floor(totalMins / 60));
          travelMinsEl.value = String(totalMins % 60);
        }
        updateRetentionPreview();
      }

      function updateRetentionPreview() {
        const totalTravelMins = (parseInt(travelHoursEl.value || '0', 10) || 0) * 60 + (parseInt(travelMinsEl.value || '0', 10) || 0);
        const coolingHours = parseFloat(coolingHoursEl.value || '0') || 0;
        const coolingCapMins = Math.round(coolingHours * 60);
        const totalDist = stopsState.reduce((sum, s) => sum + (Number(s.distance_km) || 0), 0);
        if (totalDistEl) totalDistEl.textContent = `${totalDist.toFixed(1)} km`;

        const targetArrivalStr = formatLocalArrival(depDateEl.value, depTimeEl.value, totalTravelMins);
        const marginMins = coolingCapMins - totalTravelMins;
        const pctUsed = coolingCapMins > 0 ? Math.min(100, Math.max(4, Math.round((totalTravelMins / coolingCapMins) * 100))) : 100;

        let statusClass = 'aman';
        let badgeClass = 'badge-safe';
        let statusMessage = `Aman — Selisih waktu cadangan ${formatDurationMinutes(marginMins)} sebelum batas ketahanan pendingin habis.`;

        if (totalTravelMins <= 0 || coolingCapMins <= 0) {
          statusClass = 'bahaya';
          badgeClass = 'badge-danger';
          statusMessage = 'Estimasi waktu tempuh dan batas ketahanan pendingin harus lebih dari 0.';
          submitBtn.disabled = true;
        } else if (marginMins < 0) {
          statusClass = 'bahaya';
          badgeClass = 'badge-danger';
          statusMessage = `Bahaya — Estimasi perjalanan melebihi ketahanan pendingin sebesar ${formatDurationMinutes(Math.abs(marginMins))}. Gunakan armada dengan pendingin lebih lama atau pecah rute pengiriman!`;
          submitBtn.disabled = true;
        } else if (marginMins <= 120) {
          statusClass = 'waspada';
          badgeClass = 'badge-warn';
          statusMessage = `Waspada — Sisa cadangan waktu pendingin tipis (${formatDurationMinutes(marginMins)}). Pastikan armada berangkat tepat waktu.`;
          submitBtn.disabled = false;
        } else {
          submitBtn.disabled = false;
        }

        retentionBox.className = `retention-box ${statusClass}`;
        retentionBox.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <strong style="font-size:14px;">Evaluasi Ketahanan Pendingin &amp; Target Tiba</strong>
            <span class="badge ${badgeClass}">${marginMins < 0 ? 'Melebihi Batas Pendingin' : marginMins <= 120 ? 'Cadangan Tipis' : 'Jadwal Aman'}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:14px;">
            <span>Target Tiba: <strong>${escapeHtml(targetArrivalStr)}</strong></span>
            <span>Waktu Tempuh: <strong>${formatDurationMinutes(totalTravelMins)}</strong></span>
            <span>Ketahanan Maksimal: <strong>${coolingHours} jam</strong></span>
          </div>
          <div class="retention-meter-track">
            <div class="retention-meter-fill ${statusClass}" style="width:${pctUsed}%;"></div>
          </div>
          <div style="font-size:14px;font-weight:600;">${escapeHtml(statusMessage)}</div>
        `;
      }

      function renderStops() {
        stopsHost.innerHTML = stopsState
          .map((st, idx) => {
            return `
              <div class="stop-builder-row" data-stop-idx="${idx}">
                <div class="stop-order-pill">Titik ${idx + 1}</div>
                <div class="form-group">
                  <label class="form-label">Puskesmas Tujuan</label>
                  <select class="form-control sched-stop-facility" data-stop-idx="${idx}">
                    ${facilities
                      .map(
                        (f) =>
                          `<option value="${f.id}" ${Number(f.id) === Number(st.facility_id) ? 'selected' : ''}>${escapeHtml(f.name)} (${escapeHtml(f.region_name)})</option>`
                      )
                      .join('')}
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
                  <button type="button" class="btn btn-secondary btn-stop-down" data-stop-idx="${idx}" ${idx === stopsState.length - 1 ? 'disabled' : ''} title="Turunkan urutan">Turun</button>
                  <button type="button" class="btn btn-danger btn-stop-remove" data-stop-idx="${idx}" ${stopsState.length <= 1 ? 'disabled' : ''}>Hapus</button>
                </div>
              </div>
            `;
          })
          .join('');

        stopsHost.querySelectorAll('.sched-stop-facility').forEach((el) => {
          el.addEventListener('change', () => {
            const idx = Number(el.dataset.stopIdx);
            stopsState[idx].facility_id = Number(el.value);
          });
        });

        stopsHost.querySelectorAll('.sched-stop-dist').forEach((el) => {
          el.addEventListener('input', () => {
            const idx = Number(el.dataset.stopIdx);
            stopsState[idx].distance_km = Math.max(0, parseFloat(el.value || '0') || 0);
            const totalDist = stopsState.reduce((sum, s) => sum + (Number(s.distance_km) || 0), 0);
            if (totalDistEl) totalDistEl.textContent = `${totalDist.toFixed(1)} km`;
          });
        });

        stopsHost.querySelectorAll('.sched-stop-minutes').forEach((el) => {
          el.addEventListener('input', () => {
            const idx = Number(el.dataset.stopIdx);
            stopsState[idx].segment_minutes = Math.max(0, parseInt(el.value || '0', 10) || 0);
            syncTotalFromStops();
          });
        });

        stopsHost.querySelectorAll('.btn-stop-up').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.stopIdx);
            if (idx > 0) {
              const tmp = stopsState[idx - 1];
              stopsState[idx - 1] = stopsState[idx];
              stopsState[idx] = tmp;
              renderStops();
              syncTotalFromStops();
            }
          });
        });

        stopsHost.querySelectorAll('.btn-stop-down').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.stopIdx);
            if (idx < stopsState.length - 1) {
              const tmp = stopsState[idx + 1];
              stopsState[idx + 1] = stopsState[idx];
              stopsState[idx] = tmp;
              renderStops();
              syncTotalFromStops();
            }
          });
        });

        stopsHost.querySelectorAll('.btn-stop-remove').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.stopIdx);
            if (stopsState.length > 1) {
              stopsState.splice(idx, 1);
              renderStops();
              syncTotalFromStops();
            }
          });
        });
      }

      reqSelect?.addEventListener('change', () => {
        const selectedReqId = Number(reqSelect.value);
        const ord = approvedOrders.find((o) => Number(o.id) === selectedReqId);
        if (ord) {
          if (whSelect) {
            whSelect.value = String(ord.warehouse_id);
            whSelect.disabled = true;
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
          if (whFleet && fleetSelect) {
            fleetSelect.value = String(whFleet.id);
            fleetSelect.dispatchEvent(new Event('change'));
          }
          renderStops();
          syncTotalFromStops();
        } else if (whSelect) {
          whSelect.disabled = false;
        }
      });

      fleetSelect?.addEventListener('change', () => {
        const val = fleetSelect.value;
        if (val === '__custom__') return;
        const fv = fleets.find((f) => Number(f.id) === Number(val));
        if (!fv) return;
        fleetNameEl.value = fv.name;
        courierEl.value = fv.default_driver_name;
        plateEl.value = fv.vehicle_plate;
        phoneEl.value = fv.default_driver_phone;
        coolingTypeEl.value = fv.cooling_type;
        coolingHoursEl.value = String(fv.cooling_durability_hours);
        updateRetentionPreview();
      });

      coolingTypeEl?.addEventListener('change', () => {
        const selOpt = coolingTypeEl.options[coolingTypeEl.selectedIndex];
        const presetHours = Number(selOpt?.dataset?.hours);
        if (Number.isFinite(presetHours) && presetHours > 0) {
          coolingHoursEl.value = String(presetHours);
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

      [depDateEl, depTimeEl, travelHoursEl, travelMinsEl, coolingHoursEl].forEach((el) => {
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

      submitBtn?.addEventListener('click', async () => {
        errBox.classList.add('hidden');
        errBox.textContent = '';

        const totalTravelMins = (parseInt(travelHoursEl.value || '0', 10) || 0) * 60 + (parseInt(travelMinsEl.value || '0', 10) || 0);
        const totalDistKm = stopsState.reduce((sum, s) => sum + (Number(s.distance_km) || 0), 0);
        const selectedFleetId = fleetSelect?.value && fleetSelect.value !== '__custom__' ? Number(fleetSelect.value) : null;

        const payload = {
          warehouse_id: isEdit ? Number(shipment.warehouse_id) : Number(whSelect.value),
          requisition_id: isEdit
            ? shipment.requisition_id || null
            : reqSelect?.value
              ? Number(reqSelect.value)
              : null,
          fleet_vehicle_id: selectedFleetId,
          fleet_name: fleetNameEl.value.trim(),
          courier_name: courierEl.value.trim(),
          vehicle_plate: plateEl.value.trim().toUpperCase(),
          driver_phone: phoneEl.value.trim(),
          departure_at: `${depDateEl.value} ${depTimeEl.value}`,
          travel_duration_minutes: totalTravelMins,
          route_distance_km: Number(totalDistKm.toFixed(1)),
          cooling_type: coolingTypeEl.value,
          cooling_durability_hours: parseFloat(coolingHoursEl.value),
          schedule_notes: document.getElementById('schedNotes').value.trim(),
          route_stops: stopsState.map((s) => ({
            facility_id: s.facility_id,
            requisition_id: s.requisition_id,
            distance_km: s.distance_km,
            segment_minutes: s.segment_minutes
          }))
        };

        submitBtn.disabled = true;
        const prevLabel = submitBtn.textContent;
        submitBtn.textContent = 'Menyimpan Jadwal...';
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
          errBox.classList.remove('hidden');
          errBox.textContent = err.message;
          submitBtn.disabled = false;
          submitBtn.textContent = prevLabel;
        }
      });
    }
  });
}
