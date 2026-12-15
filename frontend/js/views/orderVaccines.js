import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatDoses,
  formatTemp,
  formatDateTimeId,
  formatDateId,
  getTodayIso,
  parseStrictIntInput,
  REQUISITION_STATUS_MAP
} from '../copy.js';

const MAX_VACCINE_ORDER_DOSES = 2000;
const DEFAULT_MAX_ORDER_DOSES = 5000;
const MAX_PHYSICAL_STOCK_DOSES = 100000;

function getFacilityMaxOrderDoses() {
  const facility = (state.catalog?.facilities || []).find((item) => item.id === state.user?.facility_id);
  return Number(facility?.max_order_doses || DEFAULT_MAX_ORDER_DOSES);
}
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  printBastDocument,
  resolveInitialBoxTemp,
  bindArrivalTempWarning,
  collectArrivalTemps
} from '../components/bastPrint.js';

let activeOrderTab = 'catalog';
let orderViewRenderSeq = 0;

export function getActiveOrderTab() {
  return activeOrderTab;
}

export async function renderOrderVaccinesView(container) {
  const seq = ++orderViewRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat daftar vaksin dan pesanan Anda...</div>';

  try {
    const [catRes, reqRes] = await Promise.all([
      apiRequest('/master/catalog'),
      apiRequest('/requisitions')
    ]);
    if (seq !== orderViewRenderSeq || state.activeView !== 'order') return;
    state.catalog = catRes.data;

    const vaccines = state.catalog.vaccines || [];
    const stockList = state.catalog.warehouse_stock || [];
    const stockByVax = new Map(stockList.map((s) => [s.vaccine_id, Number(s.available_doses || 0)]));
    const myOrders = reqRes.data || [];
    const q = state.searchQuery.trim().toLowerCase();

    const filteredVaccines = vaccines.filter((v) => {
      if (!q) return true;
      return `${v.name} ${v.sku_code || ''} ${v.description_id}`.toLowerCase().includes(q);
    });
    const filteredOrders = myOrders.filter((o) => {
      if (!q) return true;
      const stLabel = REQUISITION_STATUS_MAP[o.status]?.label || o.status;
      const itemsText = (o.items || []).map((i) => `${i.vaccine_name} ${i.need_reason || ''}`).join(' ');
      const boxCodes = (o.shipment?.boxes || []).map((b) => b.box_code).join(' ');
      const shipText = o.shipment
        ? `${o.shipment.shipment_code || ''} ${o.shipment.delivery_note_number || ''} ${o.shipment.bast_number || ''} ${boxCodes}`
        : '';
      return `${o.order_number} ${o.warehouse_name} ${o.requester_name || ''} ${o.requester_phone || ''} ${o.status} ${stLabel} ${itemsText} ${shipText}`
        .toLowerCase()
        .includes(q);
    });

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Pesan Vaksin untuk ${escapeHtml(state.user?.facility_name || 'Puskesmas')}</h2>
          <p class="section-subtitle">Pilih vaksin yang tersedia di gudang wilayah Anda, masukkan ke keranjang, lalu kirim pesanan</p>
        </div>
        <button type="button" id="openRequisitionModalBtn" class="btn btn-primary">
          Ajukan Permohonan Pasokan
        </button>
      </div>

      <div class="tab-strip">
        <button type="button" class="tab-btn ${activeOrderTab === 'catalog' ? 'active' : ''}" data-order-tab="catalog">
          Katalog &amp; Keranjang Pesanan (${state.cart.length})
        </button>
        <button type="button" class="tab-btn ${activeOrderTab === 'track' ? 'active' : ''}" data-order-tab="track">
          Lacak Pesanan Saya (${filteredOrders.length})
        </button>
      </div>

      <div id="orderTabBody"></div>
    `;

    container.querySelectorAll('[data-order-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeOrderTab = btn.dataset.orderTab;
        renderOrderVaccinesView(container);
      });
    });

    container.querySelector('#openRequisitionModalBtn')?.addEventListener('click', () => {
      openRequisitionModal(vaccines, () => renderOrderVaccinesView(container));
    });

    const host = document.getElementById('orderTabBody');
    if (activeOrderTab === 'catalog') {
      renderCatalogAndCart(host, filteredVaccines, stockByVax, () => renderOrderVaccinesView(container));
    } else {
      renderTrackOrders(host, filteredOrders, () => renderOrderVaccinesView(container));
    }
  } catch (err) {
    if (seq !== orderViewRenderSeq || state.activeView !== 'order') return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function renderCatalogAndCart(host, vaccines, stockByVax, refreshFn) {
  const totalCartDoses = state.cart.reduce((s, item) => s + item.requested_doses, 0);
  const maxOrderDoses = getFacilityMaxOrderDoses();

  host.innerHTML = `
    <div class="ecommerce-layout">
      <div>
        <div class="vaccine-grid">
          ${vaccines
            .map((v) => {
              const avail = stockByVax.get(v.id) || 0;
              return `
                <div class="vaccine-card">
                  <div>
                    <div class="vaccine-card-title">${escapeHtml(v.name)}</div>
                    <p class="vaccine-card-desc">${escapeHtml(v.description_id)}</p>
                  </div>
                  <div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
                      <span class="badge ${avail > 0 ? 'badge-safe' : 'badge-warn'}">
                        Stok Gudang: ${formatDoses(avail)}
                      </span>
                      <span class="badge badge-info">
                        Suhu: ${formatTemp(v.min_temp_c)} s.d. ${formatTemp(v.max_temp_c)}
                      </span>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;">
                      <input
                        type="number"
                        min="1"
                        max="${MAX_VACCINE_ORDER_DOSES}"
                        step="1"
                        value="200"
                        id="qtyInput-${v.id}"
                        class="form-control"
                        aria-label="Jumlah dosis ${escapeHtml(v.name)}"
                      />
                      <button type="button" class="btn btn-primary btn-add-cart" data-vax-id="${v.id}">
                        Tambah ke Keranjang
                      </button>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <aside class="cart-card" aria-label="Keranjang Pesanan">
        <h3 class="card-title">Keranjang Pesanan (${state.cart.length} jenis)</h3>
        ${state.cart.length === 0
          ? '<div class="empty-state">Keranjang masih kosong. Pilih vaksin di sebelah kiri.</div>'
          : `
            <div style="margin-bottom:12px;">
              ${state.cart
                .map(
                  (item) => `
                  <div class="cart-item-row">
                    <div>
                      <strong>${escapeHtml(item.name)}</strong>
                      <div class="stat-hint">${formatDoses(item.requested_doses)}</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-remove-cart" data-vax-id="${item.vaccine_id}">
                      Hapus
                    </button>
                  </div>
                `
                )
                .join('')}
            </div>
            <div style="font-weight:800;margin-bottom:6px;">Total Dipesan: ${formatDoses(totalCartDoses)} / ${formatDoses(maxOrderDoses)}</div>
          `
        }
        <div class="stat-hint" style="margin-bottom:12px;">Batas: maks. ${formatDoses(MAX_VACCINE_ORDER_DOSES)}/vaksin &amp; ${formatDoses(maxOrderDoses)} total/pesanan.</div>

        <div class="form-group" style="margin-bottom:12px;">
          <span class="form-label">Tingkat Kebutuhan</span>
          <div style="display:flex;gap:14px;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="radio" name="orderUrgency" value="biasa" ${state.cartUrgency !== 'mendesak' ? 'checked' : ''} /> Biasa
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="radio" name="orderUrgency" value="mendesak" ${state.cartUrgency === 'mendesak' ? 'checked' : ''} /> Mendesak
            </label>
          </div>
        </div>

        <div class="form-group" style="margin-bottom:14px;">
          <label for="orderNotesInput" class="form-label">Catatan Pesanan (Opsional)</label>
          <textarea id="orderNotesInput" class="form-control" placeholder="Contoh: Untuk kegiatan posyandu bulan depan">${escapeHtml(state.cartNotes || '')}</textarea>
        </div>

        <button type="button" id="submitCartBtn" class="btn btn-primary" style="width:100%;" ${state.cart.length === 0 ? 'disabled' : ''}>
          Kirim Pesanan Vaksin
        </button>
      </aside>
    </div>
  `;

  host.querySelectorAll('input[name="orderUrgency"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      state.cartUrgency = radio.value;
    });
  });

  document.getElementById('orderNotesInput')?.addEventListener('input', (e) => {
    state.cartNotes = e.target.value;
  });

  host.querySelectorAll('.btn-add-cart').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vaxId = Number(btn.dataset.vaxId);
      const vax = vaccines.find((v) => v.id === vaxId);
      const qtyEl = document.getElementById(`qtyInput-${vaxId}`);
      const qty = parseStrictIntInput(qtyEl?.value);
      if (!vax || !Number.isInteger(qty) || qty <= 0) {
        showToast('Jumlah Tidak Valid', 'Masukkan jumlah dosis bilangan bulat lebih dari 0.', 'peringatan');
        return;
      }
      const existing = state.cart.find((c) => c.vaccine_id === vaxId);
      const nextVaxTotal = (existing ? existing.requested_doses : 0) + qty;
      if (nextVaxTotal > MAX_VACCINE_ORDER_DOSES) {
        showToast('Melebihi Batas Vaksin', `Maksimal ${formatDoses(MAX_VACCINE_ORDER_DOSES)} untuk ${vax.name} dalam satu pesanan.`, 'peringatan');
        return;
      }
      const currentTotal = state.cart.reduce((s, c) => s + c.requested_doses, 0);
      if (currentTotal + qty > maxOrderDoses) {
        showToast('Melebihi Batas Pesanan', `Total pesanan Puskesmas maksimal ${formatDoses(maxOrderDoses)}.`, 'peringatan');
        return;
      }
      if (existing) {
        existing.requested_doses = nextVaxTotal;
      } else {
        state.cart.push({ vaccine_id: vaxId, name: vax.name, requested_doses: qty });
      }
      showToast('Ditambahkan ke Keranjang', `${vax.name} (${formatDoses(qty)}) masuk ke keranjang.`, 'sukses');
      refreshFn();
    });
  });

  host.querySelectorAll('.btn-remove-cart').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vaxId = Number(btn.dataset.vaxId);
      state.cart = state.cart.filter((c) => c.vaccine_id !== vaxId);
      refreshFn();
    });
  });

  document.getElementById('submitCartBtn')?.addEventListener('click', async () => {
    if (state.cart.length === 0) return;
    const urgency = document.querySelector('input[name="orderUrgency"]:checked')?.value || 'biasa';
    const notes = document.getElementById('orderNotesInput')?.value.trim() || '';
    const btn = document.getElementById('submitCartBtn');
    btn.disabled = true;
    btn.textContent = 'Mengirim Pesanan...';

    try {
      const res = await apiRequest('/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          urgency,
          notes,
          items: state.cart.map((c) => ({ vaccine_id: c.vaccine_id, requested_doses: c.requested_doses }))
        })
      });
      state.cart = [];
      state.cartUrgency = 'biasa';
      state.cartNotes = '';
      activeOrderTab = 'track';
      showToast('Pesanan Berhasil Dikirim', res.message, 'sukses');
      refreshFn();
    } catch (err) {
      showToast('Gagal Mengirim Pesanan', err.message, 'bahaya');
      btn.disabled = false;
      btn.textContent = 'Kirim Pesanan Vaksin';
    }
  });
}

function validateRequisitionHeader({ officerName, phone, warehouseId, neededDate, rowCount }) {
  if (rowCount === 0) {
    return 'Tambahkan minimal satu jenis vaksin sebelum mengirim permohonan.';
  }
  if (!officerName || !phone || !Number.isInteger(warehouseId) || warehouseId <= 0 || !neededDate) {
    return 'Lengkapi nama petugas, nomor kontak, gudang penyuplai, dan tanggal kebutuhan.';
  }
  const phoneDigits = phone.replace(/\D/g, '');
  if (!/^[0-9+\-\s]+$/.test(phone) || phoneDigits.length < 8 || phoneDigits.length > 15) {
    return 'Format nomor kontak tidak valid (gunakan 8–15 angka).';
  }
  if (neededDate < getTodayIso()) {
    return 'Tanggal kebutuhan tidak boleh sebelum hari ini.';
  }
  return '';
}

function parseRequisitionItemRows(rows, maxOrderDoses = DEFAULT_MAX_ORDER_DOSES) {
  const items = [];
  const selectedVaccines = new Set();
  let totalDoses = 0;
  for (const row of rows) {
    const vaccineRaw = row.querySelector('.requisition-vaccine').value.trim();
    const physicalStockRaw = row.querySelector('.requisition-physical-stock').value.trim();
    const dosesRaw = row.querySelector('.requisition-dose').value.trim();
    const vaccineId = parseStrictIntInput(vaccineRaw);
    const physicalStock = parseStrictIntInput(physicalStockRaw);
    const doses = parseStrictIntInput(dosesRaw);
    const reason = row.querySelector('.requisition-reason').value;

    const isValidRow =
      Number.isInteger(vaccineId) && vaccineId > 0 &&
      Number.isInteger(physicalStock) && physicalStock >= 0 &&
      Number.isInteger(doses) && doses > 0 &&
      Boolean(reason);
    if (!isValidRow) {
      return {
        items: null,
        error: 'Setiap item wajib memiliki vaksin, stok fisik 0 atau lebih, dosis lebih dari 0, dan alasan kebutuhan.'
      };
    }
    if (physicalStock > MAX_PHYSICAL_STOCK_DOSES) {
      return {
        items: null,
        error: `Sisa stok fisik maksimal ${MAX_PHYSICAL_STOCK_DOSES.toLocaleString('id-ID')} dosis.`
      };
    }
    if (doses > MAX_VACCINE_ORDER_DOSES) {
      return {
        items: null,
        error: `Jumlah diajukan per jenis vaksin maksimal ${formatDoses(MAX_VACCINE_ORDER_DOSES)}.`
      };
    }
    if (selectedVaccines.has(vaccineId)) {
      return {
        items: null,
        error: 'Jenis vaksin yang sama tidak boleh ditambahkan lebih dari satu kali.'
      };
    }
    selectedVaccines.add(vaccineId);
    totalDoses += doses;
    items.push({
      vaccine_id: vaccineId,
      requested_doses: doses,
      physical_stock_doses: physicalStock,
      need_reason: reason
    });
  }
  if (totalDoses > maxOrderDoses) {
    return {
      items: null,
      error: `Total permohonan (${formatDoses(totalDoses)}) melebihi batas maksimal ${formatDoses(maxOrderDoses)} per pesanan.`
    };
  }
  return { items, error: '' };
}

function openRequisitionModal(vaccines, refreshFn) {
  const facility = (state.catalog.facilities || []).find(
    (item) => item.id === state.user?.facility_id
  );
  const facilityName = state.user?.facility_name || facility?.name || 'Puskesmas';
  const facilityPhone = facility?.phone || '';
  const regionId = state.user?.region_id || facility?.region_id;
  const warehouses = (state.catalog.warehouses || []).filter(
    (warehouse) => warehouse.region_id === regionId
  );
  const defaultWarehouseId =
    state.user?.facility_default_warehouse_id ||
    facility?.default_warehouse_id ||
    warehouses[0]?.id;

  const maxOrderDoses = getFacilityMaxOrderDoses();
  const vaccineOptions = vaccines
    .map((vaccine) => `<option value="${vaccine.id}">${escapeHtml(vaccine.name)}</option>`)
    .join('');

  openModal({
    title: 'Formulir Permohonan Pasokan Vaksin Faskes',
    bodyHtml: `
      <form id="requisitionForm" novalidate>
        <div class="form-row-2">
          <div class="form-group">
            <label class="form-label" for="requisitionFacilityName">Nama Puskesmas</label>
            <input id="requisitionFacilityName" class="form-control" value="${escapeHtml(facilityName)}" readonly />
          </div>
          <div class="form-group">
            <label class="form-label" for="requisitionOfficerName">Nama Petugas</label>
            <input id="requisitionOfficerName" class="form-control" value="${escapeHtml(state.user?.name || '')}" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="requisitionPhone">Nomor Kontak</label>
            <input id="requisitionPhone" class="form-control" type="tel" value="${escapeHtml(facilityPhone)}" placeholder="Contoh: 081234567890" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="requisitionWarehouse">Target Gudang Penyuplai Regional</label>
            <select id="requisitionWarehouse" class="form-control" required>
              ${warehouses
                .map((warehouse) => `
                  <option value="${warehouse.id}" ${warehouse.id === defaultWarehouseId ? 'selected' : ''}>
                    ${escapeHtml(warehouse.name)}
                  </option>
                `)
                .join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="requisitionNeededDate">Tanggal Kebutuhan Diharapkan Tiba</label>
            <input id="requisitionNeededDate" class="form-control" type="date" min="${getTodayIso()}" required />
          </div>
        </div>

        <div style="margin-top:14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;">
            <div>
              <div class="form-label">Item Permintaan</div>
              <div class="stat-hint">Tambahkan satu baris per jenis vaksin (maks. ${formatDoses(MAX_VACCINE_ORDER_DOSES)}/vaksin, total maks. ${formatDoses(maxOrderDoses)}).</div>
            </div>
            <button type="button" id="addRequisitionItemBtn" class="btn btn-secondary">+ Tambah Vaksin</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Jenis Vaksin</th>
                  <th>Sisa Stok Fisik</th>
                  <th>Jumlah Diajukan</th>
                  <th>Alasan Kebutuhan</th>
                  <th aria-label="Aksi"></th>
                </tr>
              </thead>
              <tbody id="requisitionItemsBody"></tbody>
            </table>
          </div>
        </div>

        <div class="form-group" style="margin-top:14px;">
          <label class="form-label" for="requisitionNotes">Catatan Tambahan (Opsional)</label>
          <textarea id="requisitionNotes" class="form-control" rows="3" placeholder="Tambahkan informasi pendukung untuk peninjauan."></textarea>
        </div>
        <div id="requisitionFormError" class="inline-alert danger hidden" role="alert"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" id="cancelRequisitionBtn" class="btn btn-secondary">Batal</button>
      <button type="submit" form="requisitionForm" id="submitRequisitionBtn" class="btn btn-primary">Kirim Permohonan</button>
    `,
    onMount: (host) => {
      const tbody = host.querySelector('#requisitionItemsBody');
      let itemIndex = 0;

      const addItemRow = () => {
        const rowIndex = itemIndex++;
        const tr = document.createElement('tr');
        tr.dataset.itemIndex = String(rowIndex);
        const rowLabel = rowIndex + 1;
        tr.innerHTML = `
          <td>
            <select class="form-control requisition-vaccine" aria-label="Jenis vaksin baris ${rowLabel}" required>
              <option value="">Pilih vaksin</option>
              ${vaccineOptions}
            </select>
          </td>
          <td>
            <input class="form-control requisition-physical-stock" type="number" min="0" step="1" value="0" aria-label="Sisa stok fisik baris ${rowLabel}" required />
          </td>
          <td>
            <input class="form-control requisition-dose" type="number" min="1" max="${MAX_VACCINE_ORDER_DOSES}" step="1" value="200" aria-label="Jumlah diajukan baris ${rowLabel}" required />
          </td>
          <td>
            <select class="form-control requisition-reason" aria-label="Alasan kebutuhan baris ${rowLabel}" required>
              <option value="">Pilih alasan</option>
              <option value="Imunisasi Rutin">Imunisasi Rutin</option>
              <option value="Crash Program">Crash Program</option>
              <option value="Stok Menipis">Stok Menipis</option>
            </select>
          </td>
          <td>
            <button type="button" class="btn btn-secondary requisition-remove-row" aria-label="Hapus item baris ${rowLabel}">Hapus</button>
          </td>
        `;
        tbody.appendChild(tr);
        tr.querySelector('.requisition-remove-row').addEventListener('click', () => {
          tr.remove();
        });
      };

      addItemRow();
      host.querySelector('#addRequisitionItemBtn').addEventListener('click', addItemRow);
      host.querySelector('#cancelRequisitionBtn').addEventListener('click', closeModal);

      host.querySelector('#requisitionForm').addEventListener('submit', async (event) => {
        event.preventDefault();

        const errorBox = host.querySelector('#requisitionFormError');
        const showFormError = (msg) => {
          errorBox.textContent = msg;
          errorBox.classList.remove('hidden');
        };
        errorBox.classList.add('hidden');
        errorBox.textContent = '';

        const officerName = host.querySelector('#requisitionOfficerName').value.trim();
        const phone = host.querySelector('#requisitionPhone').value.trim();
        const warehouseRaw = host.querySelector('#requisitionWarehouse').value.trim();
        const warehouseId = warehouseRaw === '' ? NaN : Number(warehouseRaw);
        const neededDate = host.querySelector('#requisitionNeededDate').value.trim();
        const notes = host.querySelector('#requisitionNotes').value.trim();
        const rows = Array.from(tbody.querySelectorAll('tr'));
        const headerError = validateRequisitionHeader({
          officerName,
          phone,
          warehouseId,
          neededDate,
          rowCount: rows.length
        });
        if (headerError) {
          showFormError(headerError);
          return;
        }

        const { items, error: itemsError } = parseRequisitionItemRows(rows, maxOrderDoses);
        if (itemsError) {
          showFormError(itemsError);
          return;
        }

        const submitBtn = host.querySelector('#submitRequisitionBtn');
        submitBtn.disabled = true;
        submitBtn.textContent = 'Mengirim...';

        try {
          const response = await apiRequest('/requisitions', {
            method: 'POST',
            body: JSON.stringify({
              requester_name: officerName,
              requester_phone: phone,
              needed_date: neededDate,
              warehouse_id: warehouseId,
              urgency: 'biasa',
              notes,
              items
            })
          });
          closeModal();
          activeOrderTab = 'track';
          showToast('Permohonan Berhasil Dikirim', response.message, 'sukses');
          refreshFn();
        } catch (err) {
          errorBox.textContent = err.message;
          errorBox.classList.remove('hidden');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Kirim Permohonan';
        }
      });
    }
  });
}

function getStepIndex(status) {
  const map = {
    menunggu_persetujuan: 0,
    disetujui_dinkes: 1,
    sedang_dikemas: 2,
    dalam_perjalanan: 3,
    tiba_di_puskesmas: 4,
    selesai_bast: 4
  };
  return map[status] ?? 0;
}

function getStepNodeClass(idx, activeIdx, status) {
  if (idx < activeIdx || status === 'selesai_bast') return 'done';
  if (idx === activeIdx) return 'current';
  return '';
}

function buildOrderProgressHtml(order, steps, activeIdx, isRejectedOrQuar) {
  if (!isRejectedOrQuar) {
    const nodesHtml = steps
      .map((label, idx) => {
        const cls = getStepNodeClass(idx, activeIdx, order.status);
        return `<div class="step-node ${cls}">${idx + 1}. ${label}</div>`;
      })
      .join('');
    return `<div class="stepper-track">${nodesHtml}</div>`;
  }
  const alertMessage =
    order.status === 'ditolak'
      ? `Ditolak: ${escapeHtml(order.rejection_reason || '-')}`
      : 'Kiriman ini dikarantina karena suhu di luar batas aman.';
  return `<div class="inline-alert danger">${alertMessage}</div>`;
}

function buildOrderBoxesSummaryHtml(order, boxes) {
  if (boxes.length === 0) return '';
  const hasBast = Boolean(order.shipment?.bast_number);
  const boxesHtml = boxes
    .map((b) => {
      const tempVal = hasBast
        ? (b.arrival_temp_c ?? order.shipment?.bast_arrival_temp_c ?? b.current_temp_c)
        : b.current_temp_c;
      const prefix = hasBast ? 'Tiba: ' : '';
      return `<strong>${escapeHtml(b.box_code)}</strong> (${prefix}${formatTemp(tempVal)})`;
    })
    .join(', ');
  const bastHtml = hasBast
    ? ` • BAST: <strong>${escapeHtml(order.shipment.bast_number)}</strong>`
    : '';
  return `<div class="stat-hint" style="margin-bottom:10px;">Kotak Pendingin: ${boxesHtml}${bastHtml}</div>`;
}

function renderTrackOrders(host, orders, refreshFn) {
  if (orders.length === 0) {
    host.innerHTML = '<div class="card"><div class="empty-state">Belum ada data pesanan saat ini.</div></div>';
    return;
  }

  const steps = [
    'Menunggu Persetujuan',
    'Disetujui Dinas',
    'Dikemas di Gudang',
    'Sedang Dikirim',
    'Tiba & Diterima'
  ];

  host.innerHTML = orders
    .map((o) => {
      const st = REQUISITION_STATUS_MAP[o.status] || { label: o.status, badge: 'badge-neutral' };
      const activeIdx = getStepIndex(o.status);
      const isRejectedOrQuar = o.status === 'ditolak' || o.status === 'terkarantina_pengiriman';
      const boxes = o.shipment?.boxes || [];
      const canReceiveBast =
        o.shipment && ['dalam_perjalanan', 'terlambat', 'tiba'].includes(o.shipment.status);
      const requesterPhoneText = o.requester_phone ? ` • ${escapeHtml(o.requester_phone)}` : '';
      const requesterHtml = o.requester_name
        ? `<div class="stat-hint">Pemohon: ${escapeHtml(o.requester_name)}${requesterPhoneText}</div>`
        : '';
      const progressHtml = buildOrderProgressHtml(o, steps, activeIdx, isRejectedOrQuar);
      const boxesSummaryHtml = buildOrderBoxesSummaryHtml(o, boxes);

      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">
            <div>
              <h3 class="card-title" style="margin-bottom:4px;">${escapeHtml(o.order_number)}</h3>
              <div class="stat-hint">Diajukan ${formatDateTimeId(o.created_at)} • Gudang: ${escapeHtml(o.warehouse_name)}</div>
              ${o.needed_date ? `<div class="stat-hint">Diharapkan tiba: ${escapeHtml(formatDateId(o.needed_date))}</div>` : ''}
              ${requesterHtml}
            </div>
            <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
          </div>

          <div style="margin:10px 0;">
            ${(o.items || [])
              .map((i) => `
                <span class="badge badge-neutral" style="margin-right:6px;margin-bottom:6px;">
                  ${escapeHtml(i.vaccine_name)}: ${formatDoses(i.approved_doses || i.requested_doses)}
                  ${i.need_reason ? ` • ${escapeHtml(i.need_reason)}` : ''}
                  ${Number.isInteger(i.physical_stock_doses) ? ` • Stok fisik ${formatDoses(i.physical_stock_doses)}` : ''}
                </span>
              `)
              .join('')}
          </div>

          ${progressHtml}

          ${boxesSummaryHtml}

          <div class="row-actions">
            ${canReceiveBast
              ? `<button type="button" class="btn btn-primary btn-track-bast" data-ship-id="${o.shipment.id}">Konfirmasi Terima &amp; Cetak Bukti</button>`
              : ''
            }
            ${o.status === 'terkarantina_pengiriman'
              ? `<button type="button" class="btn btn-warn btn-request-replacement" data-order-id="${o.id}">Ajukan Pengiriman Pengganti</button>`
              : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  host.querySelectorAll('.btn-track-bast').forEach((btn) => {
    btn.addEventListener('click', () => openBastModalFromTrack(Number(btn.dataset.shipId), refreshFn));
  });

  host.querySelectorAll('.btn-request-replacement').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const origOrder = orders.find((o) => o.id === Number(btn.dataset.orderId));
      if (!origOrder) return;
      btn.disabled = true;
      btn.textContent = 'Mengajukan Pengganti...';
      try {
        const res = await apiRequest('/requisitions', {
          method: 'POST',
          body: JSON.stringify({
            urgency: 'mendesak',
            notes: `Pengiriman pengganti untuk ${origOrder.order_number} yang dikarantina.`,
            replacement_for_order_id: origOrder.id,
            items: origOrder.items.map((i) => ({
              vaccine_id: i.vaccine_id,
              requested_doses: i.approved_doses || i.requested_doses
            }))
          })
        });
        showToast('Pengganti Diajukan', res.message, 'sukses');
        refreshFn();
      } catch (err) {
        showToast('Gagal Mengajukan Pengganti', err.message, 'bahaya');
        btn.disabled = false;
        btn.textContent = 'Ajukan Pengiriman Pengganti';
      }
    });
  });
}

function buildTrackBastBoxTempFieldsHtml(boxes) {
  if (boxes.length > 1) {
    const boxesHtml = boxes
      .map((b, idx) => {
        const minS = Number(b.min_safe_temp_c ?? 2.0);
        const maxS = Number(b.max_safe_temp_c ?? 8.0);
        const defVal = resolveInitialBoxTemp(b);
        const itemsDesc = (b.items || [])
          .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
          .join(', ');
        const inputId = idx === 0 ? 'bastArrivalTemp' : `bastArrivalTemp-${b.id}`;
        const itemsHintHtml = itemsDesc ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : '';
        return `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;">
            <div style="flex:1;min-width:200px;">
              <div><strong>${escapeHtml(b.box_code)}</strong> — ${escapeHtml(b.label || 'Kotak Pendingin')}</div>
              ${itemsHintHtml}
              <div class="stat-hint">Batas aman kotak: <strong>${formatTemp(minS)} s.d. ${formatTemp(maxS)}</strong></div>
            </div>
            <div style="width:160px;">
              <label for="${inputId}" class="form-label">Suhu Tiba (°C)</label>
              <input
                type="number"
                id="${inputId}"
                class="form-control track-bast-box-temp"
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
        <label for="bastCondition" class="form-label">Kondisi Vaksin &amp; Kotak</label>
        <select id="bastCondition" class="form-control">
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
          <label for="bastArrivalTemp" class="form-label">Suhu Kotak ${escapeHtml(box.box_code)} Saat Tiba (°C)</label>
          <input
            type="number"
            id="bastArrivalTemp"
            class="form-control track-bast-box-temp"
            data-box-id="${box.id}"
            data-box-code="${escapeHtml(box.box_code)}"
            data-min-temp="${Number(box.min_safe_temp_c ?? 2.0)}"
            data-max-temp="${Number(box.max_safe_temp_c ?? 8.0)}"
            step="0.1"
            value="${resolveInitialBoxTemp(box)}"
            required
          />
          ${itemsHintHtml}
          <div class="stat-hint">Batas aman: <strong>${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</strong></div>
        </div>
        <div class="form-group">
          <label for="bastCondition" class="form-label">Kondisi Vaksin &amp; Kotak</label>
          <select id="bastCondition" class="form-control">
            <option value="baik_lengkap">Baik dan Lengkap</option>
            <option value="jumlah_kurang">Jumlah Kurang</option>
            <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
          </select>
        </div>
      </div>
    `;
  }

  return `
    <div class="form-row-2">
      <div class="form-group">
        <label for="bastArrivalTemp" class="form-label">Suhu Kotak Saat Tiba (°C)</label>
        <input type="number" id="bastArrivalTemp" class="form-control" step="0.1" value="4.5" required />
      </div>
      <div class="form-group">
        <label for="bastCondition" class="form-label">Kondisi Vaksin &amp; Kotak</label>
        <select id="bastCondition" class="form-control">
          <option value="baik_lengkap">Baik dan Lengkap</option>
          <option value="jumlah_kurang">Jumlah Kurang</option>
          <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
        </select>
      </div>
    </div>
  `;
}

async function openBastModalFromTrack(shipmentId, refreshFn) {
  try {
    const res = await apiRequest(`/shipments/${shipmentId}`);
    const shipment = res.data;
    const boxes = shipment.boxes || [];

    const boxTempFieldsHtml = buildTrackBastBoxTempFieldsHtml(boxes);

    openModal({
      title: `Konfirmasi Terima & Cetak Bukti (${shipment.shipment_code})`,
      bodyHtml: `
        <div class="inline-alert info">
          Surat Jalan: <strong>${escapeHtml(shipment.delivery_note_number)}</strong><br/>
          Asal Pengirim: ${escapeHtml(shipment.warehouse_name)}
          ${boxes.length > 1 ? `<br/>Jumlah Kotak: <strong>${boxes.length} kotak pendingin</strong>` : ''}
        </div>
        <div class="form-group">
          <label for="bastReceiverName" class="form-label">Nama Petugas Penerima</label>
          <input type="text" id="bastReceiverName" class="form-control" value="${escapeHtml(state.user?.name || '')}" required />
        </div>
        ${boxTempFieldsHtml}
        <div id="trackBastTempWarn" class="inline-alert danger hidden"></div>
        <div class="form-group">
          <label for="bastNotes" class="form-label">Catatan Penerimaan</label>
          <textarea id="bastNotes" class="form-control" placeholder="Contoh: Kemasan dan segel dalam kondisi baik."></textarea>
        </div>
      `,
      footerHtml: `
        <button type="button" id="bastCancelBtn" class="btn btn-secondary">Batal</button>
        <button type="button" id="bastConfirmBtn" class="btn btn-primary">Konfirmasi Terima &amp; Cetak Bukti</button>
      `,
      onMount: () => {
        bindArrivalTempWarning(
          '.track-bast-box-temp',
          'trackBastTempWarn',
          'Pilih kondisi "Suhu Bermasalah (Karantina)" untuk mengkarantina kiriman.'
        );

        document.getElementById('bastCancelBtn')?.addEventListener('click', closeModal);
        document.getElementById('bastConfirmBtn')?.addEventListener('click', async () => {
          const { boxTemps, singleTemp, errorMessage } = collectArrivalTemps('.track-bast-box-temp', 'bastArrivalTemp');
          if (errorMessage) {
            showToast('Suhu Wajib Diisi', errorMessage, 'peringatan');
            return;
          }

          const payload = {
            receiver_name: document.getElementById('bastReceiverName').value.trim(),
            ...(boxTemps ? { box_temps: boxTemps } : { arrival_temp_c: singleTemp }),
            condition_status: document.getElementById('bastCondition').value,
            notes: document.getElementById('bastNotes').value.trim()
          };
          const btn = document.getElementById('bastConfirmBtn');
          btn.disabled = true;
          try {
            const bastRes = await apiRequest(`/shipments/${shipmentId}/bast`, {
              method: 'POST',
              body: JSON.stringify(payload)
            });
            closeModal();
            showToast(
              'Bukti Terima Tercatat',
              bastRes.message,
              bastRes.data?.quarantined ? 'peringatan' : 'sukses'
            );
            printBastDocument(shipment, bastRes.data.bast, boxTemps);
            refreshFn();
          } catch (err) {
            showToast('Gagal Mencatat Serah Terima', err.message, 'bahaya');
            btn.disabled = false;
          }
        });
      }
    });
  } catch (err) {
    showToast('Gagal Memuat Rincian Kiriman', err.message, 'bahaya');
  }
}
