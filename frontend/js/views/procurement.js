import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatDoses,
  formatDateId,
  formatDateTimeId,
  formatTemp,
  getTodayIso,
  getOffsetIsoDate,
  parseStrictIntInput,
  PO_STATUS_MAP,
  pickUniqueCourierAssignment,
  getUsedFleetSets
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  printBastDocument,
  resolveInitialBoxTemp,
  bindArrivalTempWarning,
  collectArrivalTemps
} from '../components/bastPrint.js';
import { buildPoDocumentHtml, printPoDocument } from '../components/poPrint.js';
import { printSuratJalanDocument } from '../components/suratJalanPrint.js';

function buildGudangCapacityBannerHtml(role, transitCount, reservedCapDoses, whCap) {
  if (role !== 'gudang' || transitCount <= 0) return '';
  const remainingDetail = whCap
    ? ` (sisa kapasitas tersedia ${formatDoses(whCap.remaining_capacity_doses)} dari ${formatDoses(whCap.capacity_doses)})`
    : '';
  return `
    <div id="gudangIncomingCapacityBanner" class="inline-alert info">
      <strong>Kesiapan Ruang Pendingin Gudang:</strong> Terdapat <strong>${transitCount}</strong> kiriman pabrik dalam perjalanan dengan kapasitas terpesan sebesar <strong>${formatDoses(reservedCapDoses)}</strong>${remainingDetail}. Mohon siapkan ruang penyimpanan sebelum kiriman tiba.
    </div>
  `;
}

function getProcurementSubtitle(role) {
  if (role === 'produsen') {
    return `Daftar pesanan dari Dinas Kesehatan untuk ${escapeHtml(state.user?.manufacturer_name || 'Perusahaan Anda')}`;
  }
  if (role === 'gudang') {
    return 'Pantau dan terima kiriman vaksin dari pabrik yang menuju ke gudang Anda';
  }
  return 'Buat pesanan pengadaan vaksin ke produsen dan pantau pengirimannya ke gudang';
}

function buildPoShipmentHintHtml(shipment) {
  if (!shipment?.delivery_note_number) return '';
  const bastText = shipment.bast_number ? ` • BAST: ${escapeHtml(shipment.bast_number)}` : '';
  return `<div class="stat-hint">Surat Jalan: ${escapeHtml(shipment.delivery_note_number)}${bastText}</div>`;
}

let procurementRenderSeq = 0;

export async function renderProcurementView(container) {
  const seq = ++procurementRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat daftar pesanan ke pabrik...</div>';

  try {
    const [poRes, boxesRes, shipsRes] = await Promise.all([
      apiRequest('/purchase-orders'),
      state.user?.role === 'produsen' ? apiRequest('/cold-boxes') : Promise.resolve({ data: [] }),
      state.user?.role === 'produsen' ? apiRequest('/shipments').catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
    ]);
    if (seq !== procurementRenderSeq || state.activeView !== 'procurement') return;
    const orders = poRes.data || [];
    const mfgBoxes = boxesRes.data || [];
    const existingShipments = shipsRes?.data || [];
    const role = state.user?.role;
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = orders.filter((po) => {
      if (!q) return true;
      const stLabel = PO_STATUS_MAP[po.status]?.label || po.status;
      const itemsText = (po.items || []).map((i) => i.vaccine_name).join(' ');
      const boxCodes = (po.shipment?.boxes || []).map((b) => b.box_code).join(' ');
      const sjText = po.shipment
        ? `${po.shipment.delivery_note_number || ''} ${po.shipment.shipment_code || ''} ${po.shipment.bast_number || ''} ${boxCodes}`
        : '';
      return `${po.po_number} ${po.manufacturer_name} ${po.target_warehouse_name} ${po.target_region_name || ''} ${po.status} ${stLabel} ${sjText} ${itemsText}`
        .toLowerCase()
        .includes(q);
    });

    const newCount = orders.filter((o) => o.status === 'menunggu_konfirmasi').length;
    const prepCount = orders.filter((o) => ['diproses_pabrik', 'siap_kirim'].includes(o.status)).length;
    const transitPos = orders.filter((o) => o.status === 'dalam_perjalanan');
    const transitCount = transitPos.length;
    const whCap = transitPos[0]?.target_warehouse_capacity || orders[0]?.target_warehouse_capacity || null;
    const reservedCapDoses = Number(
      whCap?.reserved_doses ??
        transitPos.reduce((sum, o) => sum + Number(o.total_requested_doses || 0), 0)
    );
    const gudangCapacityBannerHtml = buildGudangCapacityBannerHtml(role, transitCount, reservedCapDoses, whCap);
    const subtitleText = getProcurementSubtitle(role);

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Pesanan Vaksin ke Pabrik</h2>
          <p class="section-subtitle">
            ${subtitleText}
          </p>
        </div>
        ${role === 'dinkes'
          ? `
            <div class="section-actions">
              <button type="button" id="openCreatePoBtn" class="btn btn-primary">Buat Pesanan ke Pabrik</button>
            </div>
          `
          : ''
        }
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Pesanan Baru</div>
          <div class="stat-value">${newCount}</div>
          <div class="stat-hint">Menunggu konfirmasi pabrik</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Sedang Disiapkan</div>
          <div class="stat-value">${prepCount}</div>
          <div class="stat-hint">Dalam penyiapan di pabrik</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Dalam Pengiriman</div>
          <div class="stat-value">${transitCount}</div>
          <div class="stat-hint">Menuju gudang farmasi wilayah</div>
        </div>
      </div>

      ${gudangCapacityBannerHtml}

      <div class="card">
        <h3 class="card-title">Daftar Pesanan Pabrik (${filtered.length})</h3>
        ${filtered.length === 0
          ? '<div class="empty-state">Belum ada data pesanan pabrik saat ini.</div>'
          : `
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Nomor Pesanan</th>
                    <th>Produsen &amp; Tujuan</th>
                    <th>Rincian Vaksin</th>
                    <th>Status</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((po) => {
                      const st = PO_STATUS_MAP[po.status] || { label: po.status, badge: 'badge-neutral' };
                      const itemsHtml = (po.items || [])
                        .map((i) => `${escapeHtml(i.vaccine_name)}: <strong>${formatDoses(i.requested_doses)}</strong>`)
                        .join('<br/>');
                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(po.po_number)}</strong>
                            <div class="stat-hint">${formatDateTimeId(po.created_at)}</div>
                            ${buildPoShipmentHintHtml(po.shipment)}
                          </td>
                          <td>
                            <strong>${escapeHtml(po.manufacturer_name)}</strong>
                            <div class="stat-hint">Tujuan: ${escapeHtml(po.target_warehouse_name)}</div>
                          </td>
                          <td>${itemsHtml}</td>
                          <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                          <td>
                            <div class="row-actions">
                              <button type="button" class="btn btn-secondary btn-open-po-detail" data-po-id="${po.id}">
                                Buka Rincian
                              </button>
                              ${role === 'gudang' && po.status === 'dalam_perjalanan'
                                ? `<button type="button" class="btn btn-primary btn-receive-po" data-po-id="${po.id}">Terima Kiriman Pabrik</button>`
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

    document.getElementById('openCreatePoBtn')?.addEventListener('click', () => {
      openCreatePoModal(() => renderProcurementView(container));
    });

    container.querySelectorAll('.btn-open-po-detail').forEach((btn) => {
      btn.addEventListener('click', () => {
        const po = orders.find((o) => o.id === Number(btn.dataset.poId));
        if (po) openPoDetailModal(po, mfgBoxes, existingShipments, () => renderProcurementView(container));
      });
    });

    container.querySelectorAll('.btn-receive-po').forEach((btn) => {
      btn.addEventListener('click', () => {
        const po = orders.find((o) => o.id === Number(btn.dataset.poId));
        if (po) openReceivePoModal(po, () => renderProcurementView(container));
      });
    });

    if (state.selectedPoId) {
      const targetPoId = Number(state.selectedPoId);
      state.selectedPoId = null;
      const targetPo = orders.find((o) => Number(o.id) === targetPoId);
      if (targetPo) {
        openPoDetailModal(targetPo, mfgBoxes, () => renderProcurementView(container));
      }
    }
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function openCreatePoModal(refreshFn) {
  const manufacturers = state.catalog.manufacturers || [];
  const warehouses = state.catalog.warehouses || [];
  const vaccines = state.catalog.vaccines || [];

  const initialMfgId = manufacturers[0]?.id;
  const defaultTargetDate = getOffsetIsoDate(14);

  openModal({
    title: 'Buat Pesanan ke Pabrik Vaksin',
    bodyHtml: `
      <div class="form-row-2">
        <div class="form-group">
          <label for="poMfgSelect" class="form-label">Pilih Produsen Vaksin</label>
          <select id="poMfgSelect" class="form-control">
            ${manufacturers.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="poWhSelect" class="form-label">Gudang Tujuan Pengiriman</label>
          <select id="poWhSelect" class="form-control">
            ${warehouses.map((w) => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join('')}
          </select>
          <div id="poTargetWhCapHint" class="stat-hint"></div>
        </div>
      </div>

      <div class="form-group">
        <label for="poTargetFulfillmentDate" class="form-label">Target Tanggal Pemenuhan / Tiba di Gudang</label>
        <input type="date" id="poTargetFulfillmentDate" class="form-control" min="${getTodayIso()}" value="${defaultTargetDate}" />
      </div>

      <div id="poDemandSummaryBox" class="po-demand-box">
        <div class="po-demand-header">
          <div>
            <strong>Rekap Kebutuhan Gabungan Puskesmas</strong>
            <div class="stat-hint">Membandingkan permintaan aktif Puskesmas dengan stok gudang tujuan dan pesanan pabrik berjalan.</div>
          </div>
          <button type="button" id="poLoadDemandBtn" class="btn btn-secondary" disabled>
            Isi Sesuai Kebutuhan Puskesmas
          </button>
        </div>
        <div id="poDemandSummaryBody" class="stat-hint">Memuat rekap kebutuhan Puskesmas...</div>
      </div>

      <div class="form-group">
        <label class="form-label">Pilih Jenis Vaksin &amp; Jumlah Dosis</label>
        <div id="poVaccineLines"></div>
      </div>

      <div class="form-group">
        <label for="poNotesInput" class="form-label">Catatan Pengadaan</label>
        <textarea id="poNotesInput" class="form-control" placeholder="Contoh: Pengadaan stok triwulan wilayah Jawa Timur"></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="poCreateCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="poCreateSubmitBtn" class="btn btn-primary">Kirim Pesanan ke Pabrik</button>
    `,
    onMount: () => {
      const mfgSelect = document.getElementById('poMfgSelect');
      const whSelect = document.getElementById('poWhSelect');
      const linesHost = document.getElementById('poVaccineLines');
      const demandBody = document.getElementById('poDemandSummaryBody');
      const loadDemandBtn = document.getElementById('poLoadDemandBtn');
      let latestDemandItems = [];

      function renderLinesForMfg(mfgId) {
        const filteredVax = vaccines.filter((v) => v.manufacturer_id === Number(mfgId));
        linesHost.innerHTML = filteredVax
          .map(
            (v) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #e2e8f0;">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1;">
                <input type="checkbox" class="po-vax-check" data-vax-id="${v.id}" />
                <span><strong>${escapeHtml(v.name)}</strong> (${formatTemp(v.min_temp_c)} s.d. ${formatTemp(v.max_temp_c)})</span>
              </label>
              <input type="number" class="form-control po-vax-qty" data-vax-id="${v.id}" min="1" step="1" value="1000" style="max-width:140px;" />
            </div>
          `
          )
          .join('');
      }

      async function loadDemandSummary() {
        if (!demandBody || !loadDemandBtn) return;
        demandBody.innerHTML = '<div class="stat-hint">Memuat rekap kebutuhan Puskesmas...</div>';
        loadDemandBtn.disabled = true;

        try {
          const whId = Number(whSelect?.value || 0);
          const mfgId = Number(mfgSelect?.value || 0);
          const res = await apiRequest(
            `/purchase-orders/demand-summary?warehouse_id=${whId}&manufacturer_id=${mfgId}`
          );
          latestDemandItems = res.data?.items || [];

          if (latestDemandItems.length === 0) {
            demandBody.innerHTML =
              '<div class="stat-hint">Belum ada permintaan aktif dari Puskesmas untuk produsen dan gudang tujuan ini. Anda tetap dapat membuat pesanan stok secara manual.</div>';
            return;
          }

          loadDemandBtn.disabled = false;
          demandBody.innerHTML = latestDemandItems
            .map((item) => {
              const facList = (item.facilities || [])
                .map((f) => `${escapeHtml(f.facility_name)} (${formatDoses(f.doses)})`)
                .join(', ');
              return `
                <div class="po-demand-item">
                  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">
                    <strong>${escapeHtml(item.vaccine_name)}</strong>
                    <span>Permintaan: <strong>${formatDoses(item.total_requested_doses)}</strong> (${Number(item.order_count || 0)} pesanan)</span>
                  </div>
                  <div class="stat-hint">
                    Stok Gudang: ${formatDoses(item.warehouse_available_doses)} • Sedang Dipesan ke Pabrik: ${formatDoses(item.in_transit_po_doses)} • Kekurangan: <strong>${formatDoses(item.shortfall_doses)}</strong>
                  </div>
                  <div class="stat-hint">Puskesmas Pemesan: ${facList || '-'}</div>
                </div>
              `;
            })
            .join('');
        } catch (err) {
          latestDemandItems = [];
          demandBody.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
        }
      }

      const whCapHint = document.getElementById('poTargetWhCapHint');
      function updateWhCapHint() {
        if (!whCapHint) return;
        const selectedWh = warehouses.find((w) => w.id === Number(whSelect?.value));
        if (!selectedWh) {
          whCapHint.textContent = '';
          return;
        }
        const remCap = Number(selectedWh.remaining_capacity_doses ?? selectedWh.capacity_doses ?? 0);
        whCapHint.textContent = `Sisa kapasitas ruang pendingin tersedia: ${formatDoses(remCap)} dari ${formatDoses(selectedWh.capacity_doses || 0)}.`;
      }

      renderLinesForMfg(initialMfgId);
      updateWhCapHint();
      loadDemandSummary();

      mfgSelect?.addEventListener('change', () => {
        renderLinesForMfg(mfgSelect.value);
        loadDemandSummary();
      });
      whSelect?.addEventListener('change', () => {
        updateWhCapHint();
        loadDemandSummary();
      });

      loadDemandBtn?.addEventListener('click', () => {
        let filledCount = 0;
        for (const item of latestDemandItems) {
          const chk = document.querySelector(`.po-vax-check[data-vax-id="${item.vaccine_id}"]`);
          const qtyInput = document.querySelector(`.po-vax-qty[data-vax-id="${item.vaccine_id}"]`);
          if (chk && qtyInput) {
            chk.checked = true;
            const targetDoses =
              item.suggested_order_doses > 0 ? item.suggested_order_doses : item.total_requested_doses;
            qtyInput.value = String(targetDoses);
            filledCount += 1;
          }
        }
        if (filledCount > 0) {
          showToast(
            'Kebutuhan Puskesmas Dimuat',
            `${filledCount} jenis vaksin diisi otomatis sesuai rekap kebutuhan Puskesmas.`,
            'sukses'
          );
        }
      });

      document.getElementById('poCreateCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('poCreateSubmitBtn')?.addEventListener('click', async () => {
        const items = [];
        let totalPoDoses = 0;
        for (const chk of document.querySelectorAll('.po-vax-check:checked')) {
          const vaxId = Number(chk.dataset.vaxId);
          const vax = vaccines.find((v) => v.id === vaxId);
          const qty = parseStrictIntInput(document.querySelector(`.po-vax-qty[data-vax-id="${vaxId}"]`)?.value);
          if (!Number.isInteger(qty) || qty <= 0) {
            showToast('Jumlah Tidak Valid', `Jumlah dosis untuk ${vax?.name || 'vaksin'} harus bilangan bulat lebih dari 0.`, 'peringatan');
            return;
          }
          totalPoDoses += qty;
          items.push({ vaccine_id: vaxId, requested_doses: qty });
        }
        if (items.length === 0) {
          showToast('Pilih Vaksin', 'Centang minimal satu jenis vaksin yang dipesan.', 'peringatan');
          return;
        }
        const targetFulfillmentDate = document.getElementById('poTargetFulfillmentDate')?.value.trim() || '';
        if (targetFulfillmentDate && targetFulfillmentDate < getTodayIso()) {
          showToast('Tanggal Tidak Valid', 'Target tanggal pemenuhan tidak boleh sebelum hari ini.', 'peringatan');
          return;
        }
        const selectedWh = warehouses.find((w) => w.id === Number(whSelect.value));
        const remCap = Number(selectedWh?.remaining_capacity_doses ?? selectedWh?.capacity_doses ?? Infinity);
        if (totalPoDoses > remCap) {
          showToast(
            'Melebihi Kapasitas Gudang',
            `Total pesanan (${formatDoses(totalPoDoses)}) melampaui sisa kapasitas ${selectedWh?.name || 'gudang tujuan'} (${formatDoses(remCap)}).`,
            'peringatan'
          );
          return;
        }
        const payload = {
          manufacturer_id: Number(mfgSelect.value),
          target_warehouse_id: Number(whSelect.value),
          notes: document.getElementById('poNotesInput').value.trim(),
          items
        };
        if (targetFulfillmentDate) {
          payload.target_fulfillment_date = targetFulfillmentDate;
        }
        const btn = document.getElementById('poCreateSubmitBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest('/purchase-orders', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Pesanan Pabrik Terkirim', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Membuat Pesanan', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}

function buildPoDispatchItemBoxCellHtml(item, readyBoxes, hasIncompatibleItems) {
  if (!hasIncompatibleItems) return '';
  const boxOptions = readyBoxes.map((b) => `<option value="${b.id}">${escapeHtml(b.box_code)}</option>`).join('');
  const frozenSelected = Number(item.max_temp_c) < 0 ? 'selected' : '';
  return `
    <td>
      <select class="form-control po-disp-item-box" data-vax-id="${item.vaccine_id}">
        <option value="__default__">Ikuti Kotak Utama</option>
        ${boxOptions}
        <option value="__new_alt__" ${frozenSelected}>+ Kotak Beku Terpisah</option>
      </select>
    </td>
  `;
}

function buildPoDispatchSectionHtml(po, readyBoxes, assignedCourier, defaultEtaDate) {
  const itemsList = po.items || [];
  const maxMinTemp = itemsList.length > 0 ? Math.max(...itemsList.map((i) => Number(i.min_temp_c ?? 2))) : 2;
  const minMaxTemp = itemsList.length > 0 ? Math.min(...itemsList.map((i) => Number(i.max_temp_c ?? 8))) : 8;
  const hasIncompatibleItems = maxMinTemp > minMaxTemp;
  const rowsHtml = itemsList
    .map(
      (item, idx) => `
      <tr>
        <td>
          <strong>${escapeHtml(item.vaccine_name)}</strong>
          <div class="stat-hint">${formatTemp(item.min_temp_c)} s.d. ${formatTemp(item.max_temp_c)}</div>
        </td>
        <td>
          <input type="text" class="form-control po-disp-batch" data-vax-id="${item.vaccine_id}" value="MFG-${po.po_number.slice(-4)}-${idx + 1}" required />
        </td>
        <td>
          <input type="date" class="form-control po-disp-exp" data-vax-id="${item.vaccine_id}" min="${getOffsetIsoDate(1)}" value="2027-09-30" required />
        </td>
        <td>
          <input type="number" class="form-control po-disp-qty" data-vax-id="${item.vaccine_id}" value="${item.requested_doses}" min="1" max="${item.requested_doses}" step="1" required />
        </td>
        ${buildPoDispatchItemBoxCellHtml(item, readyBoxes, hasIncompatibleItems)}
      </tr>
    `
    )
    .join('');

  return `
    <div class="card" style="margin-bottom:0;background:#f8fafc;">
      <h3 class="card-title">Siapkan Batch &amp; Kirim Barang + Surat Jalan</h3>
      <div id="poCapacityStatusBox" class="inline-alert info"></div>
      ${hasIncompatibleItems
        ? `<div class="inline-alert danger">Pesanan ini memuat vaksin dengan kebutuhan suhu berbeda. Gunakan kotak pendingin terpisah untuk vaksin beku (-25°C s.d. -15°C).</div>`
        : ''
      }
      <div id="poDispCompatBanner" class="inline-alert info hidden"></div>
      <div class="table-scroll" style="margin-bottom:12px;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Vaksin</th>
              <th>Nomor Batch Pabrik</th>
              <th>Tanggal Kedaluwarsa</th>
              <th>Jumlah Dosis</th>
              ${hasIncompatibleItems ? '<th>Kotak Terpisah</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div class="form-row-2">
        <div class="form-group">
          <label for="poDispBoxSelect" class="form-label">Kotak Pendingin Pengiriman</label>
          <select id="poDispBoxSelect" class="form-control">
            ${readyBoxes.map((b) => `<option value="${b.id}">${escapeHtml(b.box_code)} — ${escapeHtml(b.label)} (maks. ${formatDoses(b.max_capacity_doses || 10000)})</option>`).join('')}
            <option value="__new__">+ Buat Kotak Transit Baru (maks. 10.000 dosis)</option>
          </select>
        </div>
        <div class="form-group">
          <label for="poDispSjInput" class="form-label">Nomor Surat Jalan</label>
          <input type="text" id="poDispSjInput" class="form-control" placeholder="Kosongkan untuk nomor otomatis" />
        </div>
      </div>

      <div id="poNewBoxFields" class="form-row-2 ${readyBoxes.length > 0 ? 'hidden' : ''}">
        <div class="form-group">
          <label for="poNewBoxCode" class="form-label">Kode Kotak Baru</label>
          <input type="text" id="poNewBoxCode" class="form-control" value="BOX-MFG-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}" />
        </div>
        <div class="form-group">
          <label for="poNewBoxLabel" class="form-label">Nama Kotak Baru</label>
          <input type="text" id="poNewBoxLabel" class="form-control" value="Kotak Transit Pabrik Baru" />
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px;">
        <span class="stat-hint" style="margin-top:0;">Pengantar &amp; pelat kendaraan dipilih otomatis agar berbeda tiap pengiriman.</span>
        <button type="button" id="poDispNextCourierBtn" class="btn btn-secondary">Ganti Armada</button>
      </div>
      <div id="poDispDupWarn" class="inline-alert danger hidden" style="margin-top:8px;"></div>
      <div class="form-row-2" style="margin-top:8px;">
        <div class="form-group">
          <label for="poDispCourier" class="form-label">Nama Pengantar</label>
          <input type="text" id="poDispCourier" class="form-control" value="${escapeHtml(assignedCourier.courier_name)}" required />
        </div>
        <div class="form-group">
          <label for="poDispPlate" class="form-label">Pelat Nomor Kendaraan</label>
          <input type="text" id="poDispPlate" class="form-control" value="${escapeHtml(assignedCourier.vehicle_plate)}" required />
        </div>
      </div>
      <div class="form-row-2" style="margin-top:8px;">
        <div class="form-group">
          <label for="poDispPhone" class="form-label">Nomor Telepon Pengantar</label>
          <input type="text" id="poDispPhone" class="form-control" value="${escapeHtml(assignedCourier.driver_phone)}" required />
        </div>
        <div class="form-group">
          <label for="poDispEta" class="form-label">Perkiraan Tanggal Tiba</label>
          <input type="date" id="poDispEta" class="form-control" min="${getTodayIso()}" value="${defaultEtaDate}" required />
        </div>
      </div>
      <div class="form-group" style="margin-top:8px;">
        <label for="poDispEtaTime" class="form-label">Perkiraan Jam Tiba (WIB)</label>
        <input type="time" id="poDispEtaTime" class="form-control" value="09:00" />
      </div>
    </div>
  `;
}

function buildPoValidateSectionHtml(defaultReadyDate) {
  return `
    <div class="card" style="margin-bottom:0;background:#f8fafc;">
      <h3 class="card-title">Konfirmasi Pesanan oleh Pabrik</h3>
      <div class="form-group" style="margin-bottom:10px;">
        <label for="poReadyDateInput" class="form-label">Perkiraan Tanggal Siap Kirim</label>
        <input type="date" id="poReadyDateInput" class="form-control" min="${getTodayIso()}" value="${defaultReadyDate}" />
      </div>
      <div class="form-group">
        <label for="poRejectReasonInput" class="form-label">Alasan Penolakan (Isi hanya jika menolak pesanan)</label>
        <textarea id="poRejectReasonInput" class="form-control" placeholder="Contoh: Kapasitas produksi sedang penuh hingga minggu depan"></textarea>
      </div>
    </div>
  `;
}

function formatShipmentEtaText(shipment) {
  if (!shipment?.eta_date) return '';
  const etaTimeSuffix = shipment.eta_time ? ` pukul ${escapeHtml(shipment.eta_time)} WIB` : '';
  return ` • Perkiraan Tiba: ${formatDateId(shipment.eta_date)}${etaTimeSuffix}`;
}

function buildPoDetailFooterHtml(po, canValidate, canDispatch) {
  if (canValidate) {
    return `
      <button type="button" id="poPrintBtn" class="btn btn-secondary">Cetak Surat Pesanan</button>
      <button type="button" id="poRejectBtn" class="btn btn-danger">Tolak Pesanan</button>
      <button type="button" id="poAcceptBtn" class="btn btn-primary">Terima Pesanan</button>
    `;
  }
  if (canDispatch) {
    return `
      <button type="button" id="poPrintBtn" class="btn btn-secondary">Cetak Surat Pesanan</button>
      <button type="button" id="poDispCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="poDispSubmitBtn" class="btn btn-primary">Kirim Barang &amp; Surat Jalan</button>
    `;
  }
  const printSjBtn = po.shipment
    ? '<button type="button" id="poPrintSjBtn" class="btn btn-secondary">Cetak Surat Jalan</button>'
    : '';
  return `
    <button type="button" id="poPrintBtn" class="btn btn-secondary">Cetak Surat Pesanan</button>
    ${printSjBtn}
    <button type="button" id="poDetailCloseBtn" class="btn btn-secondary">Tutup</button>
  `;
}

function resolveDefaultBoxTarget(boxSel) {
  if (!boxSel || boxSel.value === '__new__') return '__new_main__';
  return boxSel.value;
}

function hasTemperatureConflictInGroups(groups) {
  for (const grpItems of groups.values()) {
    const effMin = Math.max(...grpItems.map((i) => Number(i.min_temp_c ?? 2)));
    const effMax = Math.min(...grpItems.map((i) => Number(i.max_temp_c ?? 8)));
    if (effMin > effMax) return true;
  }
  return false;
}

function evaluatePoDispatchCompatibility(poItems, boxSel, readyBoxes = []) {
  const defaultTarget = resolveDefaultBoxTarget(boxSel);
  const readyBoxMap = new Map((readyBoxes || []).map((b) => [String(b.id), b]));
  const groups = new Map();
  for (const item of poItems) {
    const itemBoxSel = document.querySelector(`.po-disp-item-box[data-vax-id="${item.vaccine_id}"]`);
    const choice = itemBoxSel ? itemBoxSel.value : '__default__';
    const boxKey = choice === '__default__' ? defaultTarget : choice;
    if (!groups.has(boxKey)) groups.set(boxKey, []);
    groups.get(boxKey).push(item);
  }
  const hasConflict = hasTemperatureConflictInGroups(groups);
  const boxOverflows = [];
  for (const [boxKey, grpItems] of groups.entries()) {
    const boxObj = readyBoxMap.get(String(boxKey));
    const maxCap = Number(boxObj?.max_capacity_doses || 10000);
    const existingDoses = Number(boxObj?.total_doses || 0);
    const plannedDoses = grpItems.reduce((sum, item) => {
      const val = parseStrictIntInput(document.querySelector(`.po-disp-qty[data-vax-id="${item.vaccine_id}"]`)?.value);
      return sum + (Number.isInteger(val) && val > 0 ? val : 0);
    }, 0);
    if (existingDoses + plannedDoses > maxCap) {
      const boxName = boxObj ? boxObj.box_code : 'Kotak Transit Baru';
      boxOverflows.push(`${boxName} (${formatDoses(existingDoses + plannedDoses)} / maks. ${formatDoses(maxCap)})`);
    }
  }
  const anyIncompatiblePair =
    poItems.length > 1 &&
    Math.max(...poItems.map((i) => Number(i.min_temp_c ?? 2))) >
      Math.min(...poItems.map((i) => Number(i.max_temp_c ?? 8)));
  return { hasConflict, boxOverflows, anyIncompatiblePair, groupCount: groups.size };
}

function parseSinglePoDispatchItem(item, todayIso, altCodeSuffix) {
  const itemBoxChoice = document.querySelector(`.po-disp-item-box[data-vax-id="${item.vaccine_id}"]`)?.value ?? '__default__';
  const batchCode = document.querySelector(`.po-disp-batch[data-vax-id="${item.vaccine_id}"]`)?.value.trim() ?? '';
  const expiryDate = document.querySelector(`.po-disp-exp[data-vax-id="${item.vaccine_id}"]`)?.value ?? '';
  const qty = parseStrictIntInput(document.querySelector(`.po-disp-qty[data-vax-id="${item.vaccine_id}"]`)?.value);
  if (!batchCode) {
    showToast('Batch Wajib Diisi', `Nomor batch untuk ${item.vaccine_name} wajib diisi.`, 'peringatan');
    return null;
  }
  if (!expiryDate || expiryDate <= todayIso) {
    showToast('Kedaluwarsa Tidak Valid', `Tanggal kedaluwarsa ${item.vaccine_name} harus setelah hari ini.`, 'peringatan');
    return null;
  }
  if (!Number.isInteger(qty) || qty !== Number(item.requested_doses)) {
    showToast(
      'Jumlah Dosis Tidak Sesuai',
      `Jumlah dikirim untuk ${item.vaccine_name} wajib bilangan bulat tepat ${formatDoses(item.requested_doses)}.`,
      'peringatan'
    );
    return null;
  }
  const entry = {
    vaccine_id: item.vaccine_id,
    batch_code: batchCode,
    expiry_date: expiryDate,
    quantity_doses: qty
  };
  if (itemBoxChoice === '__new_alt__') {
    entry.box_code = `BOX-MFG-F${altCodeSuffix}`;
    entry.box_label = 'Kotak Transit Beku Pabrik';
  } else if (itemBoxChoice && itemBoxChoice !== '__default__') {
    entry.box_id = Number(itemBoxChoice);
  }
  return entry;
}

function collectPoDispatchItems(poItems, todayIso, altCodeSuffix) {
  const items = [];
  for (const item of poItems ?? []) {
    const entry = parseSinglePoDispatchItem(item, todayIso, altCodeSuffix);
    if (!entry) return null;
    items.push(entry);
  }
  return items;
}

function buildPoDispatchPayload(boxSel, etaDate, items) {
  const boxChoice = boxSel?.value;
  const isNewBox = boxChoice === '__new__';
  const etaTime = document.getElementById('poDispEtaTime')?.value.trim() ?? '';
  const sjNumber = document.getElementById('poDispSjInput')?.value.trim() ?? '';
  return {
    box_id: boxChoice && !isNewBox ? Number(boxChoice) : undefined,
    box_code: isNewBox ? document.getElementById('poNewBoxCode')?.value.trim() : undefined,
    box_label: isNewBox ? document.getElementById('poNewBoxLabel')?.value.trim() : undefined,
    delivery_note_number: sjNumber || undefined,
    courier_name: document.getElementById('poDispCourier')?.value.trim(),
    vehicle_plate: document.getElementById('poDispPlate')?.value.trim(),
    driver_phone: document.getElementById('poDispPhone')?.value.trim(),
    eta_date: etaDate,
    eta_time: etaTime || undefined,
    items
  };
}

function openPoDetailModal(po, mfgBoxes, existingShipments, refreshFn) {
  if (typeof existingShipments === 'function') {
    refreshFn = existingShipments;
    existingShipments = [];
  }
  const isProdusen = state.user?.role === 'produsen';
  const canValidate = isProdusen && po.status === 'menunggu_konfirmasi';
  const canDispatch = isProdusen && ['diproses_pabrik', 'siap_kirim'].includes(po.status);
  const st = PO_STATUS_MAP[po.status] || { label: po.status, badge: 'badge-neutral' };
  const readyBoxes = (mfgBoxes || []).filter((b) => b.custody_type === 'manufacturer' && b.health_status === 'normal');
  const defaultReadyDate = getOffsetIsoDate(3);
  const defaultEtaDate = getOffsetIsoDate(2);
  const assignedCourier = pickUniqueCourierAssignment(existingShipments || [], {
    type: 'produsen',
    manufacturerId: po.manufacturer_id
  });
  const { usedCouriers, usedPlates } = getUsedFleetSets(existingShipments || []);

  let actionSectionHtml = '';
  if (canValidate) {
    actionSectionHtml = buildPoValidateSectionHtml(defaultReadyDate);
  } else if (canDispatch) {
    actionSectionHtml = buildPoDispatchSectionHtml(po, readyBoxes, assignedCourier, defaultEtaDate);
  }

  const notice = po.official_notice || {};
  const noticeRecipient = notice.recipient_email || po.manufacturer_email || '-';
  const noticeSubject = notice.subject || `Surat Pesanan Resmi ${po.po_number}`;
  const noticeSummary = notice.summary_text || '-';
  const shipmentEtaText = formatShipmentEtaText(po.shipment);

  openModal({
    title: `Surat Pesanan Resmi ${po.po_number}`,
    bodyHtml: `
      ${buildPoDocumentHtml(po)}

      <div class="po-email-preview">
        <div style="font-weight:800;margin-bottom:4px;">Pratinjau Pemberitahuan Resmi ke Email Produsen</div>
        <div><strong>Kepada:</strong> ${escapeHtml(noticeRecipient)}</div>
        <div><strong>Perihal:</strong> ${escapeHtml(noticeSubject)}</div>
        <div><strong>Ringkasan Pesan:</strong> ${escapeHtml(noticeSummary)}</div>
      </div>

      ${po.shipment ? `<div class="inline-alert info">Nomor Surat Jalan Pengiriman: <strong>${escapeHtml(po.shipment.delivery_note_number)}</strong> • Status: <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>${shipmentEtaText}</div>` : ''}
      ${po.rejection_reason ? `<div class="inline-alert danger">Alasan penolakan: ${escapeHtml(po.rejection_reason)}</div>` : ''}
      ${actionSectionHtml}
    `,
    footerHtml: buildPoDetailFooterHtml(po, canValidate, canDispatch),
    onMount: () => {
      document.getElementById('poPrintBtn')?.addEventListener('click', () => printPoDocument(po));
      document.getElementById('poPrintSjBtn')?.addEventListener('click', () => {
        if (po.shipment) printSuratJalanDocument(po.shipment, po);
      });
      document.getElementById('poDetailCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('poDispCancelBtn')?.addEventListener('click', closeModal);

      document.getElementById('poAcceptBtn')?.addEventListener('click', async () => {
        const readyDate = document.getElementById('poReadyDateInput')?.value;
        if (!readyDate || readyDate < getTodayIso()) {
          showToast('Tanggal Tidak Valid', 'Perkiraan tanggal siap kirim wajib diisi dan tidak boleh sebelum hari ini.', 'peringatan');
          return;
        }
        const btn = document.getElementById('poAcceptBtn');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          const res = await apiRequest(`/purchase-orders/${po.id}/validate`, {
            method: 'PATCH',
            body: JSON.stringify({ decision: 'accept', estimated_ready_date: readyDate })
          });
          closeModal();
          showToast('Pesanan Diterima', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menerima Pesanan', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Terima Pesanan';
        }
      });

      document.getElementById('poRejectBtn')?.addEventListener('click', async () => {
        const reason = document.getElementById('poRejectReasonInput')?.value.trim() || '';
        if (!reason) {
          showToast('Alasan Wajib Diisi', 'Isi alasan penolakan terlebih dahulu.', 'peringatan');
          return;
        }
        const btn = document.getElementById('poRejectBtn');
        btn.disabled = true;
        btn.textContent = 'Menolak...';
        try {
          const res = await apiRequest(`/purchase-orders/${po.id}/validate`, {
            method: 'PATCH',
            body: JSON.stringify({ decision: 'reject', rejection_reason: reason })
          });
          closeModal();
          showToast('Pesanan Ditolak', res.message, 'peringatan');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menolak Pesanan', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Tolak Pesanan';
        }
      });

      const capacityBox = document.getElementById('poCapacityStatusBox');
      const whCapacity = po.target_warehouse_capacity || null;

      function updatePoCapacityBox() {
        if (!capacityBox || !canDispatch) return;
        const plannedDoses = Array.from(document.querySelectorAll('.po-disp-qty')).reduce((sum, inp) => {
          const val = parseInt(inp.value || '0', 10);
          return sum + (Number.isFinite(val) && val > 0 ? val : 0);
        }, 0);

        if (!whCapacity) {
          capacityBox.className = 'inline-alert info';
          capacityBox.innerHTML = `Total dosis yang akan dikirim ke ${escapeHtml(po.target_warehouse_name)}: <strong>${formatDoses(plannedDoses)}</strong>.`;
          return;
        }

        const totalCap = Number(whCapacity.capacity_doses || 0);
        const usedCap = Number(whCapacity.used_doses || 0);
        const reservedCap = Number(whCapacity.reserved_doses || 0);
        const remainingCap = Number(whCapacity.remaining_capacity_doses || 0);
        const projectedRemaining = remainingCap - plannedDoses;
        const exceeded = plannedDoses > remainingCap;

        capacityBox.className = exceeded ? 'inline-alert danger' : 'inline-alert info';
        capacityBox.innerHTML = `
          <div><strong>Kapasitas Ruang Pendingin ${escapeHtml(po.target_warehouse_name)}</strong></div>
          <div>Total Kapasitas: <strong>${formatDoses(totalCap)}</strong> • Terpakai: ${formatDoses(usedCap)} • Terpesan: ${formatDoses(reservedCap)} • Sisa Tersedia: <strong>${formatDoses(remainingCap)}</strong></div>
          <div>
            ${exceeded
              ? `<strong>Melebihi Sisa Kapasitas!</strong> Jumlah dikirim (${formatDoses(plannedDoses)}) melampaui sisa kapasitas (${formatDoses(remainingCap)}) sebesar <strong>${formatDoses(plannedDoses - remainingCap)}</strong>.`
              : `Akan dikirim: <strong>${formatDoses(plannedDoses)}</strong> • Proyeksi sisa ruang pendingin setelah dikirim: <strong>${formatDoses(projectedRemaining)}</strong>.`
            }
          </div>
        `;
      }

      updatePoCapacityBox();
      document.querySelectorAll('.po-disp-qty').forEach((inp) => {
        inp.addEventListener('input', updatePoCapacityBox);
      });

      const boxSel = document.getElementById('poDispBoxSelect');
      const poCompatBanner = document.getElementById('poDispCompatBanner');

      function updatePoDispCompatBanner() {
        if (!poCompatBanner || !canDispatch) return;
        const { hasConflict, boxOverflows, anyIncompatiblePair, groupCount } = evaluatePoDispatchCompatibility(po.items || [], boxSel, readyBoxes);
        if (hasConflict) {
          poCompatBanner.className = 'inline-alert danger';
          poCompatBanner.textContent =
            'Ada kotak yang mencampur vaksin suhu berbeda. Pisahkan vaksin beku (-25°C s.d. -15°C) ke kotak terpisah.';
        } else if (boxOverflows.length > 0) {
          poCompatBanner.className = 'inline-alert danger';
          poCompatBanner.textContent = `Muatan melebihi kapasitas kotak transit pada ${boxOverflows.join(', ')}.`;
        } else if (anyIncompatiblePair) {
          poCompatBanner.className = 'inline-alert sukses';
          poCompatBanner.textContent = `Pembagian kotak sesuai: ${groupCount} kotak terpisah siap dikirim.`;
        } else {
          poCompatBanner.className = 'inline-alert info hidden';
          poCompatBanner.textContent = '';
        }
      }

      updatePoDispCompatBanner();
      document.querySelectorAll('.po-disp-qty').forEach((inp) => {
        inp.addEventListener('input', updatePoDispCompatBanner);
      });
      boxSel?.addEventListener('change', () => {
        const newBoxDiv = document.getElementById('poNewBoxFields');
        if (boxSel.value === '__new__') newBoxDiv?.classList.remove('hidden');
        else newBoxDiv?.classList.add('hidden');
        updatePoDispCompatBanner();
      });
      document.querySelectorAll('.po-disp-item-box').forEach((sel) => {
        sel.addEventListener('change', updatePoDispCompatBanner);
      });

      const poCourierInp = document.getElementById('poDispCourier');
      const poPlateInp = document.getElementById('poDispPlate');
      const poPhoneInp = document.getElementById('poDispPhone');
      const poDupWarnEl = document.getElementById('poDispDupWarn');
      const poVirtualUsed = [...(existingShipments || [])];

      const updatePoFleetDupWarn = () => {
        if (!poDupWarnEl) return;
        const curName = (poCourierInp?.value || '').trim().toLowerCase();
        const curPlate = (poPlateInp?.value || '').trim().toUpperCase();
        const dupReasons = [];
        if (curName && usedCouriers.has(curName)) dupReasons.push('Nama pengantar sudah dipakai pengiriman lain');
        if (curPlate && usedPlates.has(curPlate)) dupReasons.push(`Pelat ${curPlate} sudah dipakai pengiriman lain`);
        if (dupReasons.length > 0) {
          poDupWarnEl.classList.remove('hidden');
          poDupWarnEl.textContent = `Peringatan: ${dupReasons.join(' & ')}. Klik "Ganti Armada" agar tetap unik.`;
        } else {
          poDupWarnEl.classList.add('hidden');
          poDupWarnEl.textContent = '';
        }
      };
      poCourierInp?.addEventListener('input', updatePoFleetDupWarn);
      poPlateInp?.addEventListener('input', updatePoFleetDupWarn);
      updatePoFleetDupWarn();

      document.getElementById('poDispNextCourierBtn')?.addEventListener('click', () => {
        if (poCourierInp?.value.trim() || poPlateInp?.value.trim()) {
          poVirtualUsed.push({
            status: 'dalam_perjalanan',
            courier_name: poCourierInp?.value.trim(),
            vehicle_plate: poPlateInp?.value.trim()
          });
        }
        const next = pickUniqueCourierAssignment(poVirtualUsed, {
          type: 'produsen',
          manufacturerId: po.manufacturer_id
        });
        if (poCourierInp) poCourierInp.value = next.courier_name;
        if (poPlateInp) poPlateInp.value = next.vehicle_plate;
        if (poPhoneInp) poPhoneInp.value = next.driver_phone;
        updatePoFleetDupWarn();
      });

      document.getElementById('poDispSubmitBtn')?.addEventListener('click', async () => {
        const altCodeSuffix = `${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
        const todayIso = getTodayIso();
        const poItems = po.items ?? [];
        const items = collectPoDispatchItems(poItems, todayIso, altCodeSuffix);
        if (!items) return;

        const etaDate = document.getElementById('poDispEta')?.value ?? '';
        if (!etaDate || etaDate < todayIso) {
          showToast('Tanggal Tiba Tidak Valid', 'Perkiraan tanggal tiba tidak boleh sebelum hari ini.', 'peringatan');
          return;
        }
        const { boxOverflows } = evaluatePoDispatchCompatibility(poItems, boxSel, readyBoxes);
        if (boxOverflows.length > 0) {
          showToast('Melebihi Kapasitas Kotak', `Muatan melebihi kapasitas maksimal kotak pada ${boxOverflows.join(', ')}.`, 'peringatan');
          return;
        }

        const payload = buildPoDispatchPayload(boxSel, etaDate, items);
        const btn = document.getElementById('poDispSubmitBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/purchase-orders/${po.id}/dispatch`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Kiriman Pabrik Dikirim', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Mengirim Barang', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}

function buildReceivePoBoxInputsHtml(boxes, hasCompatibleItemsRange, itemMin, itemMax) {
  if (boxes.length > 1) {
    const boxesHtml = boxes
      .map((b, idx) => {
        const minS = Number(b.min_safe_temp_c ?? 2.0);
        const maxS = Number(b.max_safe_temp_c ?? 8.0);
        const defVal = resolveInitialBoxTemp(b, 4.2);
        const boxItemsDesc = (b.items || [])
          .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
          .join(', ');
        const inputId = idx === 0 ? 'recPoTemp' : `recPoTemp-${b.id}`;
        const itemsHintHtml = boxItemsDesc ? `<div class="stat-hint">Isi: ${boxItemsDesc}</div>` : '';
        return `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;">
            <div style="flex:1;min-width:200px;">
              <div><strong>${escapeHtml(b.box_code)}</strong> — ${escapeHtml(b.label || 'Kotak Transit')}</div>
              ${itemsHintHtml}
              <div class="stat-hint">Batas aman kotak: <strong>${formatTemp(minS)} s.d. ${formatTemp(maxS)}</strong></div>
            </div>
            <div style="width:160px;">
              <label for="${inputId}" class="form-label">Suhu Tiba (°C)</label>
              <input
                type="number"
                id="${inputId}"
                class="form-control rec-po-box-temp"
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
      .join('');

    return `
      <div class="card" style="margin-bottom:0;background:#f8fafc;padding:12px;">
        <div class="form-label" style="margin-bottom:8px;">Pemeriksaan Suhu per Kotak Pendingin (${boxes.length} Kotak)</div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${boxesHtml}
        </div>
      </div>
      <div class="form-group">
        <label for="recPoCond" class="form-label">Kondisi Barang Saat Tiba</label>
        <select id="recPoCond" class="form-control">
          <option value="baik_lengkap">Baik dan Lengkap</option>
          <option value="jumlah_kurang">Jumlah Kurang</option>
          <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
        </select>
      </div>
    `;
  }

  if (boxes.length === 1) {
    const box = boxes[0];
    const boxItems = box.items || [];
    const itemsDesc = boxItems
      .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
      .join(', ');
    const itemsHintHtml = boxItems.length > 0 ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : '';
    return `
      <div class="form-row-2">
        <div class="form-group">
          <label for="recPoTemp" class="form-label">Suhu Kotak ${escapeHtml(box.box_code)} Saat Tiba (°C)</label>
          <input
            type="number"
            id="recPoTemp"
            class="form-control rec-po-box-temp"
            data-box-id="${box.id}"
            data-box-code="${escapeHtml(box.box_code)}"
            data-min-temp="${Number(box.min_safe_temp_c ?? 2.0)}"
            data-max-temp="${Number(box.max_safe_temp_c ?? 8.0)}"
            step="0.1"
            value="${resolveInitialBoxTemp(box, 4.2)}"
            required
          />
          ${itemsHintHtml}
          <div class="stat-hint">Batas aman: <strong>${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</strong></div>
        </div>
        <div class="form-group">
          <label for="recPoCond" class="form-label">Kondisi Barang Saat Tiba</label>
          <select id="recPoCond" class="form-control">
            <option value="baik_lengkap">Baik dan Lengkap</option>
            <option value="jumlah_kurang">Jumlah Kurang</option>
            <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
          </select>
        </div>
      </div>
    `;
  }

  const defaultTemp = hasCompatibleItemsRange ? Number(((itemMin + itemMax) / 2).toFixed(1)) : 4.2;
  return `
    <div class="form-row-2">
      <div class="form-group">
        <label for="recPoTemp" class="form-label">Suhu Kotak Saat Tiba (°C)</label>
        <input type="number" id="recPoTemp" class="form-control" step="0.1" value="${defaultTemp}" required />
      </div>
      <div class="form-group">
        <label for="recPoCond" class="form-label">Kondisi Barang Saat Tiba</label>
        <select id="recPoCond" class="form-control">
          <option value="baik_lengkap">Baik dan Lengkap</option>
          <option value="jumlah_kurang">Jumlah Kurang</option>
          <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
        </select>
      </div>
    </div>
  `;
}

function buildReceivePoInfoRangeHtml(boxes, hasCompatibleItemsRange, itemMin, itemMax) {
  if (boxes.length === 1) {
    return `Batas Suhu Aman: <strong>${formatTemp(boxes[0].min_safe_temp_c)} s.d. ${formatTemp(boxes[0].max_safe_temp_c)}</strong>`;
  }
  if (boxes.length > 1) {
    return `Jumlah Kotak: <strong>${boxes.length} kotak pendingin</strong> (periksa batas suhu masing-masing kotak di bawah)`;
  }
  if (hasCompatibleItemsRange) {
    return `Batas Suhu Aman: <strong>${formatTemp(itemMin)} s.d. ${formatTemp(itemMax)}</strong>`;
  }
  return 'Batas Suhu Aman: <strong>Sesuai jenis vaksin masing-masing</strong>';
}

function openReceivePoModal(po, refreshFn) {
  const boxes = po.shipment?.boxes || [];
  const items = po.items || [];
  const itemMin = items.length > 0 ? Math.max(...items.map((i) => Number(i.min_temp_c ?? 2))) : 2.0;
  const itemMax = items.length > 0 ? Math.min(...items.map((i) => Number(i.max_temp_c ?? 8))) : 8.0;
  const hasCompatibleItemsRange = itemMin <= itemMax;

  const boxInputsHtml = buildReceivePoBoxInputsHtml(boxes, hasCompatibleItemsRange, itemMin, itemMax);
  const infoRangeHtml = buildReceivePoInfoRangeHtml(boxes, hasCompatibleItemsRange, itemMin, itemMax);

  openModal({
    title: `Terima Kiriman Pabrik (${po.po_number})`,
    bodyHtml: `
      <div class="inline-alert info">
        Dari: <strong>${escapeHtml(po.manufacturer_name)}</strong><br/>
        Tujuan: <strong>${escapeHtml(po.target_warehouse_name)}</strong><br/>
        ${po.shipment ? `Surat Jalan: <strong>${escapeHtml(po.shipment.delivery_note_number)}</strong> • ` : ''}
        ${infoRangeHtml}
      </div>
      ${boxInputsHtml}
      <div id="recPoTempWarn" class="inline-alert danger hidden"></div>
      <div class="form-group">
        <label for="recPoLocation" class="form-label">Lokasi Lemari Pendingin Penyimpanan</label>
        <input type="text" id="recPoLocation" class="form-control" value="Lemari Pendingin Utama 1" required />
      </div>
      <div class="form-group">
        <label for="recPoNotes" class="form-label">Catatan Pemeriksaan</label>
        <textarea id="recPoNotes" class="form-control" placeholder="Contoh: Segel kotak utuh, jumlah vial sesuai Surat Jalan."></textarea>
      </div>
    `,
    footerHtml: `
      <button type="button" id="recPoCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="recPoSubmitBtn" class="btn btn-primary">Konfirmasi Terima &amp; Simpan Stok</button>
    `,
    onMount: () => {
      bindArrivalTempWarning(
        '.rec-po-box-temp',
        'recPoTempWarn',
        'Pilih kondisi "Suhu Bermasalah (Karantina)" sebelum menyimpan.'
      );

      document.getElementById('recPoCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('recPoSubmitBtn')?.addEventListener('click', async () => {
        const { boxTemps, singleTemp, errorMessage } = collectArrivalTemps('.rec-po-box-temp', 'recPoTemp');
        if (errorMessage) {
          showToast('Suhu Wajib Diisi', errorMessage, 'peringatan');
          return;
        }

        const storageLocation = document.getElementById('recPoLocation').value.trim();
        if (!storageLocation) {
          showToast('Lokasi Wajib Diisi', 'Masukkan lokasi lemari pendingin penyimpanan.', 'peringatan');
          return;
        }

        const payload = {
          ...(boxTemps ? { box_temps: boxTemps } : { arrival_temp_c: singleTemp }),
          condition_status: document.getElementById('recPoCond').value,
          storage_location: storageLocation,
          notes: document.getElementById('recPoNotes').value.trim()
        };
        const btn = document.getElementById('recPoSubmitBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/purchase-orders/${po.id}/receive`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          let hydratedShipment = null;
          if (po.shipment?.id) {
            try {
              const sRes = await apiRequest(`/shipments/${po.shipment.id}`);
              hydratedShipment = sRes.data;
            } catch {
              // Hydration is optional for printing BAST; receipt has already succeeded.
              hydratedShipment = null;
            }
          }
          closeModal();
          showToast('Penerimaan Pabrik Dicatat', res.message, res.data?.quarantined ? 'peringatan' : 'sukses');
          if (hydratedShipment && res.data?.bast) {
            printBastDocument(hydratedShipment, res.data.bast, boxTemps);
          }
          refreshFn();
        } catch (err) {
          showToast('Gagal Mencatat Penerimaan', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}
