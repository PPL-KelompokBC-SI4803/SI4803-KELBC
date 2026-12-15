import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatDoses,
  formatDateId,
  formatTemp,
  getTodayIso,
  getOffsetIsoDate,
  parseStrictIntInput,
  BATCH_STATUS_MAP,
  getBoxHealthBadge,
  pickUniqueCourierAssignment,
  getUsedFleetSets
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { openReleaseBoxQuarantineModal, openResolveBatchQuarantineModal } from '../components/quarantineModal.js';

let activeInventoryTab = 'queue';
let inventoryRenderSeq = 0;
let html5QrcodeLoaderPromise = null;
const GS1_GROUP_SEPARATOR = '\u001d';

function loadHtml5QrcodeLibrary() {
  if (typeof window.Html5Qrcode === 'function') {
    return Promise.resolve(window.Html5Qrcode);
  }
  if (!html5QrcodeLoaderPromise) {
    html5QrcodeLoaderPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/html5-qrcode.min.js';
      script.async = true;
      script.onload = () => {
        if (typeof window.Html5Qrcode === 'function') {
          resolve(window.Html5Qrcode);
        } else {
          html5QrcodeLoaderPromise = null;
          reject(new Error('Pustaka pemindai kamera tidak tersedia.'));
        }
      };
      script.onerror = () => {
        html5QrcodeLoaderPromise = null;
        reject(new Error('Gagal memuat pemindai kamera.'));
      };
      document.head.appendChild(script);
    });
  }
  return html5QrcodeLoaderPromise;
}

function isValidGs1Gtin(gtin) {
  if (!/^\d{14}$/.test(gtin)) return false;
  let sum = 0;
  let weight = 3;
  for (let i = gtin.length - 2; i >= 0; i -= 1) {
    sum += Number(gtin[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10 === Number(gtin[gtin.length - 1]);
}

function parseGs1Expiry(value) {
  if (!/^\d{6}$/.test(value)) throw new Error('Format tanggal kedaluwarsa pada barcode tidak valid.');
  const shortYear = Number(value.slice(0, 2));
  const year = shortYear >= 50 ? 1900 + shortYear : 2000 + shortYear;
  const month = Number(value.slice(2, 4));
  const encodedDay = Number(value.slice(4, 6));
  if (month < 1 || month > 12 || encodedDay > 31) {
    throw new Error('Format tanggal kedaluwarsa pada barcode tidak valid.');
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = encodedDay === 0 ? lastDay : encodedDay;
  if (day < 1 || day > lastDay) {
    throw new Error('Format tanggal kedaluwarsa pada barcode tidak valid.');
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseParenthesizedGs1Fields(parenthesizedFields) {
  let gtin = '';
  let lot = '';
  let expiry = '';
  for (const [, ai, fieldValue] of parenthesizedFields) {
    const value = fieldValue.split(GS1_GROUP_SEPARATOR)[0].trim();
    if (ai === '01') gtin = value.slice(0, 14);
    if (ai === '17') expiry = value.slice(0, 6);
    if (ai === '10') lot = value;
  }
  return { gtin, lot, expiry };
}

function parseUnparenthesizedGs1Segment(segment, acc) {
  let cursor = 0;
  while (cursor < segment.length) {
    const ai = segment.slice(cursor, cursor + 2);
    if (ai === '01') {
      acc.gtin = segment.slice(cursor + 2, cursor + 16);
      cursor += 16;
    } else if (ai === '17') {
      acc.expiry = segment.slice(cursor + 2, cursor + 8);
      cursor += 8;
    } else if (ai === '10') {
      acc.lot = segment.slice(cursor + 2).trim();
      return;
    } else {
      return;
    }
  }
}

function parseUnparenthesizedGs1Fields(raw) {
  const acc = { gtin: '', lot: '', expiry: '' };
  for (const segment of raw.split(GS1_GROUP_SEPARATOR)) {
    parseUnparenthesizedGs1Segment(segment, acc);
  }
  return acc;
}

function parseGs1VaccineBarcode(rawValue) {
  const raw = String(rawValue || '')
    .trim()
    .replace(/^\](?:C1|d2)/i, '')
    .replace(/[\r\n]/g, '');
  if (!raw) throw new Error('Barcode kosong. Pindai atau tempel kode kemasan.');

  const parenthesizedFields = [...raw.matchAll(/\((\d{2})\)([^()]*)/g)];
  const { gtin, lot, expiry } =
    parenthesizedFields.length > 0
      ? parseParenthesizedGs1Fields(parenthesizedFields)
      : parseUnparenthesizedGs1Fields(raw);

  if (!gtin || !isValidGs1Gtin(gtin)) {
    throw new Error('Kode produk pada barcode tidak ditemukan atau tidak valid.');
  }
  if (!lot) throw new Error('Nomor lot tidak ditemukan pada barcode.');
  if (!expiry) throw new Error('Tanggal kedaluwarsa tidak ditemukan pada barcode.');

  return { gtin, lot, expiryDate: parseGs1Expiry(expiry) };
}

export function getActiveInventoryTab() {
  return activeInventoryTab;
}

export async function renderInventoryView(container) {
  const seq = ++inventoryRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat stok vaksin dan antrean pengemasan...</div>';

  try {
    const [batchesRes, reqsRes, boxesRes] = await Promise.all([
      apiRequest('/batches'),
      apiRequest('/requisitions'),
      apiRequest('/cold-boxes')
    ]);
    if (seq !== inventoryRenderSeq) return;

    const batches = batchesRes.data || [];
    const reqs = reqsRes.data || [];
    const boxes = boxesRes.data || [];
    const readyQueue = reqs.filter((r) => r.status === 'disetujui_dinkes');
    const q = state.searchQuery.trim().toLowerCase();

    const filteredReadyQueue = readyQueue.filter((r) => {
      if (!q) return true;
      const itemsText = (r.items || []).map((i) => i.vaccine_name).join(' ');
      return `${r.order_number} ${r.facility_name} ${r.region_name} ${r.urgency || ''} ${itemsText}`.toLowerCase().includes(q);
    });

    const filteredBatches = batches.filter((b) => {
      if (!q) return true;
      const stLabel = BATCH_STATUS_MAP[b.status]?.label || b.status;
      return `${b.batch_code} ${b.vaccine_name} ${b.storage_location} ${b.warehouse_name} ${b.status} ${stLabel}`.toLowerCase().includes(q);
    });

    const filteredBoxes = boxes.filter((b) => {
      if (!q) return true;
      const itemsArr = (b.items && b.items.length > 0) ? b.items : (b.all_items || []);
      const itemsText = itemsArr.map((i) => `${i.vaccine_name} ${i.batch_code}`).join(' ');
      const healthLabel = getBoxHealthBadge(b).label;
      return `${b.box_code} ${b.label} ${b.route_label || ''} ${b.health_status || ''} ${healthLabel} ${itemsText}`.toLowerCase().includes(q);
    });

    const totalAvailable = batches
      .filter((b) => b.status === 'tersedia')
      .reduce((s, b) => s + b.available_quantity, 0);
    const activeBoxes = boxes.filter((b) => b.custody_type === 'warehouse' || b.custody_type === 'in_transit');

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Stok Gudang &amp; Kemas Kotak Pendingin</h2>
          <p class="section-subtitle">Vaksin yang paling cepat kedaluwarsa otomatis didahulukan saat pengemasan</p>
        </div>
        <div class="section-actions">
          <button type="button" id="openInboundModalBtn" class="btn btn-primary">Catat Vaksin Masuk</button>
          <button type="button" id="openNewBoxModalBtn" class="btn btn-secondary">Tambah Kotak Pendingin</button>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Vaksin Siap Kirim</div>
          <div class="stat-value">${totalAvailable.toLocaleString('id-ID')}</div>
          <div class="stat-hint">Dosis tersedia di gudang</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pesanan Perlu Dikemas</div>
          <div class="stat-value">${readyQueue.length}</div>
          <div class="stat-hint">Sudah disetujui Dinas Kesehatan</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Kotak Pendingin Aktif</div>
          <div class="stat-value">${activeBoxes.length}</div>
          <div class="stat-hint">Kotak gudang &amp; dalam pengiriman</div>
        </div>
      </div>

      <div class="tab-strip">
        <button type="button" class="tab-btn ${activeInventoryTab === 'queue' ? 'active' : ''}" data-inv-tab="queue">
          Pesanan Siap Dikemas (${filteredReadyQueue.length})
        </button>
        <button type="button" class="tab-btn ${activeInventoryTab === 'stock' ? 'active' : ''}" data-inv-tab="stock">
          Daftar Stok Vaksin (${filteredBatches.length})
        </button>
        <button type="button" class="tab-btn ${activeInventoryTab === 'boxes' ? 'active' : ''}" data-inv-tab="boxes">
          Kotak Pendingin Gudang (${filteredBoxes.length})
        </button>
      </div>

      <div id="inventoryTabContent"></div>
    `;

    container.querySelectorAll('[data-inv-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeInventoryTab = btn.dataset.invTab;
        renderInventoryView(container);
      });
    });

    document.getElementById('openInboundModalBtn')?.addEventListener('click', () => {
      openInboundBatchModal(() => renderInventoryView(container));
    });
    document.getElementById('openNewBoxModalBtn')?.addEventListener('click', () => {
      openCreateBoxModal(() => renderInventoryView(container));
    });

    const tabHost = document.getElementById('inventoryTabContent');
    if (activeInventoryTab === 'queue') {
      renderQueueTab(tabHost, filteredReadyQueue, () => renderInventoryView(container));
    } else if (activeInventoryTab === 'stock') {
      renderStockTab(tabHost, filteredBatches, () => renderInventoryView(container));
    } else {
      renderBoxesTab(tabHost, filteredBoxes, batches, () => renderInventoryView(container));
    }
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function renderQueueTab(host, readyQueue, refreshFn) {
  if (readyQueue.length === 0) {
    host.innerHTML = '<div class="card"><div class="empty-state">Belum ada pesanan yang perlu dikemas saat ini.</div></div>';
    return;
  }

  const showWarehouse = state.user?.role === 'dinkes';

  host.innerHTML = `
    <div class="card">
      <h3 class="card-title">Antrean Pesanan Disetujui Dinas Kesehatan</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Nomor Pesanan</th>
              <th>Puskesmas Tujuan</th>
              <th>Jenis &amp; Jumlah Vaksin</th>
              <th>Prioritas</th>
              <th>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            ${readyQueue
              .map(
                (o) => `
                <tr>
                  <td><strong>${escapeHtml(o.order_number)}</strong></td>
                  <td>
                    <strong>${escapeHtml(o.facility_name)}</strong>
                    <div class="stat-hint">${escapeHtml(o.region_name)}${showWarehouse && o.warehouse_name ? ` • ${escapeHtml(o.warehouse_name)}` : ''}</div>
                  </td>
                  <td>
                    ${(o.items || [])
                      .map((i) => `${escapeHtml(i.vaccine_name)}: <strong>${formatDoses(i.approved_doses || i.requested_doses)}</strong>`)
                      .join('<br/>')}
                  </td>
                  <td>
                    <span class="badge ${o.urgency === 'mendesak' ? 'badge-danger' : 'badge-neutral'}">
                      ${o.urgency === 'mendesak' ? 'Mendesak' : 'Biasa'}
                    </span>
                  </td>
                  <td>
                    <button type="button" class="btn btn-primary btn-pack-dispatch" data-order-id="${o.id}">
                      Kemas &amp; Kirim Pesanan
                    </button>
                  </td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  host.querySelectorAll('.btn-pack-dispatch').forEach((btn) => {
    btn.addEventListener('click', () => openPackDispatchWizard(Number(btn.dataset.orderId), refreshFn));
  });
}

function renderStockTab(host, batches, refreshFn) {
  const canResolveQuar = ['dinkes', 'gudang'].includes(state.user?.role);

  host.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
        <h3 class="card-title" style="margin-bottom:0;">Daftar Batch Vaksin (Kedaluwarsa Terdekat Didahulukan)</h3>
        <span class="badge badge-info">Urutan Otomatis: Kedaluwarsa Paling Dekat di Atas</span>
      </div>
      ${batches.length === 0
        ? '<div class="empty-state">Belum ada stok vaksin yang cocok.</div>'
        : `
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Kode Batch</th>
                  <th>Nama Vaksin</th>
                  <th>Kedaluwarsa</th>
                  <th>Sisa Stok</th>
                  <th>Lokasi Penyimpanan</th>
                  <th>Status</th>
                  <th>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                ${batches
                  .map((b) => {
                    const st = BATCH_STATUS_MAP[b.status] || { label: b.status, badge: 'badge-neutral' };
                    const showResolve = canResolveQuar && b.status === 'terkarantina';
                    return `
                      <tr>
                        <td><strong>${escapeHtml(b.batch_code)}</strong></td>
                        <td>
                          <strong>${escapeHtml(b.vaccine_name)}</strong>
                          <div class="stat-hint">${escapeHtml(b.manufacturer_name || '-')} • Batas aman: ${formatTemp(b.min_temp_c)} s.d. ${formatTemp(b.max_temp_c)}</div>
                        </td>
                        <td>${formatDateId(b.expiry_date)}</td>
                        <td><strong>${formatDoses(b.available_quantity)}</strong></td>
                        <td>
                          ${escapeHtml(b.storage_location)}
                          <div class="stat-hint">${escapeHtml(b.warehouse_name)}</div>
                        </td>
                        <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                        <td>
                          ${showResolve
                            ? `<button type="button" class="btn btn-warn btn-resolve-batch-quar" data-batch-id="${b.id}">Selesaikan Karantina</button>`
                            : '<span class="stat-hint">-</span>'
                          }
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

    ${buildInboundHistoryCardHtml(batches)}
  `;

  host.querySelectorAll('.btn-resolve-batch-quar').forEach((btn) => {
    btn.addEventListener('click', () => {
      const batch = batches.find((b) => b.id === Number(btn.dataset.batchId));
      if (batch) openResolveBatchQuarantineModal(batch, refreshFn);
    });
  });
}

function buildInboundHistoryCardHtml(batches) {
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
        <h3 class="card-title" style="margin-bottom:0;">Riwayat Pencatatan Vaksin Masuk</h3>
        <span class="badge badge-neutral">${batches.length} Catatan Penerimaan</span>
      </div>
      ${batches.length === 0
        ? '<div class="empty-state">Belum ada riwayat pencatatan vaksin masuk.</div>'
        : `
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Waktu Tercatat</th>
                  <th>Kode Batch</th>
                  <th>Vaksin &amp; Pabrik Produsen</th>
                  <th>Gudang &amp; Lokasi</th>
                  <th>Jumlah Awal</th>
                  <th>Suhu Tiba</th>
                </tr>
              </thead>
              <tbody>
                ${batches
                  .slice()
                  .sort((a, b) => Number(b.id) - Number(a.id))
                  .slice(0, 10)
                  .map((b) => {
                    const st = BATCH_STATUS_MAP[b.status] || { label: b.status, badge: 'badge-neutral' };
                    return `
                    <tr>
                      <td>${formatDateId(b.created_at)}</td>
                      <td><strong>${escapeHtml(b.batch_code)}</strong></td>
                      <td>
                        <strong>${escapeHtml(b.vaccine_name)}</strong>
                        <div class="stat-hint">${escapeHtml(b.manufacturer_name || '-')}</div>
                      </td>
                      <td>
                        ${escapeHtml(b.warehouse_name)}
                        <div class="stat-hint">${escapeHtml(b.storage_location)}</div>
                      </td>
                      <td><strong>${formatDoses(b.initial_quantity)}</strong></td>
                      <td>
                        <span class="badge badge-safe">${formatTemp(b.arrival_temp_c)}</span>
                        <div style="margin-top:4px;"><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></div>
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
}

function getColdBoxCardStateClass(isDanger, isQuar) {
  if (isDanger) return 'danger';
  if (isQuar) return 'quarantined';
  return '';
}

function renderBoxesTab(host, boxes, batches, refreshFn) {
  const warehouseBoxes = boxes.filter((b) => b.custody_type === 'warehouse');
  const pairableBoxes = warehouseBoxes.filter(
    (box) => box.health_status === 'normal' && (box.items || []).length > 0 && !box.sensor_id
  );

  host.innerHTML = `
    <div class="card">
      <div class="inventory-boxes-header">
        <h3 class="card-title">Kotak Pendingin Milik Gudang</h3>
        ${state.user?.role === 'gudang' && pairableBoxes.length > 0
          ? '<button type="button" class="btn btn-primary btn-pairing-primary" id="pairWarehouseSensorBtn">Hubungkan Sensor</button>'
          : ''
        }
      </div>
      <p class="section-subtitle" style="margin-bottom:14px;">
        Anda dapat memasukkan lebih dari satu jenis vaksin ke dalam satu kotak pendingin selama suhu aman penyimpanannya sama.
      </p>
      ${boxes.length === 0
        ? '<div class="empty-state">Belum ada kotak pendingin terdaftar.</div>'
        : `
          <div class="box-cards-grid">
            ${boxes
              .map((box) => {
                const badge = getBoxHealthBadge(box);
                const isDanger = badge.badge === 'badge-danger';
                const isQuar = box.health_status === 'terkarantina';
                const displayItems = (box.items && box.items.length > 0) ? box.items : (box.all_items || []);
                const itemsList = displayItems
                  .map(
                    (i) =>
                      `<li>${escapeHtml(i.vaccine_name)} — ${formatDoses(i.quantity_doses)} (${escapeHtml(i.batch_code)})${i.status === 'terkarantina' ? ' <span class="badge badge-warn">Terkarantina</span>' : ''}</li>`
                  )
                  .join('');
                const canPackDirect =
                  box.custody_type === 'warehouse' &&
                  box.health_status === 'normal' &&
                  !isDanger;
                const canPairSensor =
                  state.user?.role === 'gudang' &&
                  box.custody_type === 'warehouse' &&
                  box.health_status === 'normal' &&
                  displayItems.length > 0 &&
                  !box.sensor_id;
                const canReleaseQuar =
                  isQuar &&
                  ['dinkes', 'gudang'].includes(state.user?.role) &&
                  (state.user.role === 'dinkes' || (box.warehouse_id != null && box.warehouse_id === state.user.warehouse_id));

                const cardStateClass = getColdBoxCardStateClass(isDanger, isQuar);

                return `
                  <div class="cold-box-card ${cardStateClass}">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                      <div>
                        <strong>${escapeHtml(box.box_code)}</strong>
                        <div class="stat-hint">${escapeHtml(box.label)}</div>
                      </div>
                      <div class="box-temp-big">${formatTemp(box.current_temp_c)}</div>
                    </div>
                    <div class="stat-hint">${escapeHtml(box.route_label)}</div>
                    <div class="stat-hint">Batas aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</div>
                    <div class="stat-hint">Muatan: <strong>${formatDoses(box.total_doses || 0)}</strong> / ${formatDoses(box.max_capacity_doses || 2000)}</div>
                    ${box.sensor_id
                      ? `<div class="sensor-paired-summary"><span class="badge badge-teal">${escapeHtml(box.sensor_status || 'Active Tracking')}</span><span>${escapeHtml(box.sensor_id)}</span><span>Baterai ${Number(box.battery_pct || 0)}%</span></div>`
                      : ''
                    }
                    <ul style="padding-left:18px;font-size:14px;">
                      ${itemsList || '<li>Kotak belum berisi vaksin</li>'}
                    </ul>
                    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;">
                      <span class="badge ${badge.badge}">${badge.label}</span>
                      <div class="row-actions">
                        ${canReleaseQuar
                          ? `<button type="button" class="btn btn-warn btn-release-box-quar" data-box-id="${box.id}">Selesaikan Karantina</button>`
                          : ''
                        }
                        ${canPackDirect
                          ? `<button type="button" class="btn btn-secondary btn-pack-box-direct" data-box-id="${box.id}">Isi Vaksin ke Kotak</button>`
                          : ''
                        }
                        ${canPairSensor
                          ? `<button type="button" class="btn btn-primary btn-pairing-primary btn-pair-box-sensor" data-box-id="${box.id}">Hubungkan Sensor</button>`
                          : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
      }
    </div>

    ${buildInboundHistoryCardHtml(batches)}
  `;

  host.querySelector('#pairWarehouseSensorBtn')?.addEventListener('click', () => {
    openSensorPairingModal(pairableBoxes, refreshFn);
  });

  host.querySelectorAll('.btn-pack-box-direct').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = warehouseBoxes.find((b) => b.id === Number(btn.dataset.boxId));
      if (box) openDirectPackBoxModal(box, batches, refreshFn);
    });
  });

  host.querySelectorAll('.btn-release-box-quar').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = boxes.find((b) => b.id === Number(btn.dataset.boxId));
      if (box) openReleaseBoxQuarantineModal(box, refreshFn);
    });
  });

  host.querySelectorAll('.btn-pair-box-sensor').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = warehouseBoxes.find((b) => b.id === Number(btn.dataset.boxId));
      if (box) openSensorPairingModal([box], refreshFn);
    });
  });
}

async function openSensorPairingModal(boxes, refreshFn) {
  const eligibleBoxes = boxes.filter(
    (box) =>
      box.custody_type === 'warehouse' &&
      box.health_status === 'normal' &&
      (box.items || []).length > 0 &&
      !box.sensor_id
  );
  if (eligibleBoxes.length === 0) {
    showToast('Kotak Belum Siap', 'Pilih kotak pendingin normal yang sudah berisi vaksin.', 'peringatan');
    return;
  }

  let sensors;
  try {
    const response = await apiRequest('/cold-boxes/sensors/available');
    sensors = response.data || [];
  } catch (err) {
    showToast('Sensor Tidak Dapat Dimuat', err.message, 'bahaya');
    return;
  }

  const firstSensorId = sensors[0]?.sensor_id || '';
  openModal({
    title: 'Hubungkan Sensor ke Kotak Pendingin',
    bodyHtml: `
      <div class="sensor-pairing">
        <p class="section-subtitle">Hubungkan sensor aktif pada kotak berisi vaksin untuk memulai pencatatan suhu.</p>
        <div class="form-group">
          <label for="pairingBoxSelect" class="form-label">Kotak pendingin tujuan</label>
          <select id="pairingBoxSelect" class="form-control">
            ${eligibleBoxes
              .map((box) => `<option value="${box.id}">${escapeHtml(box.box_code)} — ${escapeHtml(box.label)}</option>`)
              .join('')}
          </select>
        </div>
        <div class="sensor-pairing-batches" id="pairingBatchList" aria-live="polite"></div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="pairingSensorSelect" class="form-label">Pilih sensor aktif</label>
            <select id="pairingSensorSelect" class="form-control" ${sensors.length === 0 ? 'disabled' : ''}>
              ${sensors.length > 0
                ? sensors.map((sensor) => `<option value="${escapeHtml(sensor.sensor_id)}">${escapeHtml(sensor.sensor_id)}</option>`).join('')
                : '<option value="">Tidak ada sensor aktif tersedia</option>'
              }
            </select>
          </div>
          <div class="form-group">
            <label for="pairingSensorScan" class="form-label">Atau pindai / masukkan ID sensor</label>
            <input id="pairingSensorScan" class="form-control" type="text" list="pairingSensorIds" value="${escapeHtml(firstSensorId)}" placeholder="Contoh: SENS-IOT-092" autocomplete="off" ${sensors.length === 0 ? 'disabled' : ''} />
            <datalist id="pairingSensorIds">
              ${sensors.map((sensor) => `<option value="${escapeHtml(sensor.sensor_id)}"></option>`).join('')}
            </datalist>
          </div>
        </div>
        <div class="sensor-pairing-details" id="pairingSensorDetails" aria-live="polite"></div>
        ${sensors.length === 0
          ? '<div class="inline-alert info">Semua sensor aktif sedang digunakan. Lepaskan sensor dari sistem perangkat sebelum menghubungkan kembali.</div>'
          : ''
        }
      </div>
    `,
    footerHtml: `
      <button type="button" id="pairingCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="pairingSubmitBtn" class="btn btn-primary btn-pairing-primary" ${sensors.length === 0 ? 'disabled' : ''}>Kunci &amp; Aktifkan Pelacakan Rute</button>
    `,
    onMount: () => {
      const boxSelect = document.getElementById('pairingBoxSelect');
      const sensorSelect = document.getElementById('pairingSensorSelect');
      const sensorScan = document.getElementById('pairingSensorScan');
      const sensorDetails = document.getElementById('pairingSensorDetails');
      const submitBtn = document.getElementById('pairingSubmitBtn');
      const sensorById = new Map(sensors.map((sensor) => [sensor.sensor_id, sensor]));

      function updateSelectedBox() {
        const selectedBox = eligibleBoxes.find((box) => box.id === Number(boxSelect.value));
        const items = selectedBox?.items || [];
        const itemsHtml = items
          .map(
            (item) =>
              `<li><span class="batch-code">${escapeHtml(item.batch_code)}</span> — ${escapeHtml(item.vaccine_name)} (${formatDoses(item.quantity_doses)})</li>`
          )
          .join('');
        const batchListBody =
          items.length > 0
            ? `<ul>${itemsHtml}</ul>`
            : '<p class="stat-hint">Kotak ini tidak memiliki batch aktif.</p>';
        document.getElementById('pairingBatchList').innerHTML = `
          <strong>Batch muatan terikat</strong>
          ${batchListBody}
        `;
      }

      function updateSelectedSensor(sensorId) {
        const normalizedId = String(sensorId || '').trim().toUpperCase();
        const sensor = sensorById.get(normalizedId);
        if (sensor) {
          sensorSelect.value = sensor.sensor_id;
          sensorScan.value = sensor.sensor_id;
          const signalLevel = getSignalLevelLabel(sensor.signal_dbm);
          sensorDetails.innerHTML = `
            <div class="sensor-detail-row">
              <strong>${escapeHtml(sensor.sensor_id)}</strong>
              <span class="badge badge-safe">${escapeHtml(sensor.status)}</span>
            </div>
            <div class="sensor-detail-metrics">
              <span class="sensor-battery">Daya baterai <strong>${Number(sensor.battery_pct)}%</strong></span>
              <span class="sensor-signal">${renderSignalBars(sensor.signal_dbm)} <span>${signalLevel} (${Number(sensor.signal_dbm)} dBm)</span></span>
              <span>Kalibrasi <strong>${escapeHtml(sensor.calibration_status)}</strong></span>
            </div>
          `;
          submitBtn.disabled = false;
        } else {
          sensorDetails.innerHTML = '<div class="inline-alert danger">ID sensor tidak tersedia atau sudah terhubung ke kotak pendingin lain.</div>';
          submitBtn.disabled = true;
        }
      }

      updateSelectedBox();
      updateSelectedSensor(firstSensorId);
      boxSelect.addEventListener('change', updateSelectedBox);
      sensorSelect.addEventListener('change', () => updateSelectedSensor(sensorSelect.value));
      sensorScan.addEventListener('input', () => updateSelectedSensor(sensorScan.value));

      document.getElementById('pairingCancelBtn')?.addEventListener('click', closeModal);
      submitBtn.addEventListener('click', async () => {
        const selectedBox = eligibleBoxes.find((box) => box.id === Number(boxSelect.value));
        const sensor = sensorById.get(String(sensorScan.value || '').trim().toUpperCase());
        if (!selectedBox || !sensor) {
          showToast('Pilihan Belum Lengkap', 'Pilih kotak dan sensor yang aktif.', 'peringatan');
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Mengaktifkan Pelacakan...';
        try {
          const result = await apiRequest(`/cold-boxes/${selectedBox.id}/pair-sensor`, {
            method: 'POST',
            body: JSON.stringify({ sensor_id: sensor.sensor_id })
          });
          closeModal();
          showToast('Pelacakan Rute Aktif', result.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menghubungkan Sensor', err.message, 'bahaya');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Kunci & Aktifkan Pelacakan Rute';
        }
      });
    }
  });
}

function getSignalLevelLabel(signalDbm) {
  const dbm = Number(signalDbm);
  if (dbm >= -60) return 'Sangat kuat';
  if (dbm >= -70) return 'Kuat';
  if (dbm >= -80) return 'Cukup';
  return 'Lemah';
}

function getSignalBarCount(signalDbm) {
  const dbm = Number(signalDbm);
  if (dbm >= -60) return 4;
  if (dbm >= -70) return 3;
  if (dbm >= -80) return 2;
  return 1;
}

function renderSignalBars(signalDbm) {
  const bars = getSignalBarCount(signalDbm);
  return `
    <svg class="sensor-signal-bars" viewBox="0 0 32 20" role="img" aria-label="Kekuatan sinyal ${bars} dari 4">
      ${[0, 1, 2, 3].map((index) => `<rect x="${index * 8}" y="${16 - (index + 1) * 4}" width="5" height="${(index + 1) * 4}" rx="1" class="${index < bars ? 'is-active' : ''}"></rect>`).join('')}
    </svg>
  `;
}

function groupAllocationsByTempBand(flatAllocations) {
  const tempBands = [];
  for (let idx = 0; idx < flatAllocations.length; idx += 1) {
    const alloc = flatAllocations[idx];
    const aMin = Number(alloc.min_temp_c ?? 2);
    const aMax = Number(alloc.max_temp_c ?? 8);
    let placed = false;
    for (const band of tempBands) {
      const nextMin = Math.max(band.min, aMin);
      const nextMax = Math.min(band.max, aMax);
      if (nextMin <= nextMax) {
        band.min = nextMin;
        band.max = nextMax;
        band.allocIndices.push(idx);
        placed = true;
        break;
      }
    }
    if (!placed) {
      tempBands.push({ min: aMin, max: aMax, allocIndices: [idx] });
    }
  }
  return tempBands;
}

function canMergeSlotTemp(slot, alloc) {
  const nextMin = Math.max(slot.minT, Number(alloc.min_temp_c ?? 2));
  const nextMax = Math.min(slot.maxT, Number(alloc.max_temp_c ?? 8));
  return nextMin <= nextMax;
}

function planBoxSplitsForAllocations(flatAllocations, availableBoxes) {
  const emptyBoxes = availableBoxes.filter((b) => Number(b.active_item_count || 0) === 0);
  const slots = emptyBoxes.map((box) => ({
    box,
    usedDoses: 0,
    maxCapacity: Number(box.max_capacity_doses || 2000),
    minT: -Infinity,
    maxT: Infinity
  }));

  const packRows = [];
  let needsNewBox = emptyBoxes.length === 0;

  for (const alloc of flatAllocations) {
    let remaining = Number(alloc.quantity_doses || 0);
    const aMin = Number(alloc.min_temp_c ?? 2);
    const aMax = Number(alloc.max_temp_c ?? 8);

    while (remaining > 0) {
      const slot =
        slots.find((s) => s.usedDoses > 0 && s.usedDoses < s.maxCapacity && canMergeSlotTemp(s, alloc)) ||
        slots.find((s) => s.usedDoses === 0 && s.maxCapacity > 0);
      if (!slot) {
        needsNewBox = true;
        packRows.push({
          ...alloc,
          quantity_doses: remaining,
          defaultBoxId: availableBoxes[0]?.id
        });
        break;
      }
      const availCap = slot.maxCapacity - slot.usedDoses;
      const take = Math.min(remaining, availCap);
      slot.usedDoses += take;
      slot.minT = Math.max(slot.minT, aMin);
      slot.maxT = Math.min(slot.maxT, aMax);
      packRows.push({
        ...alloc,
        quantity_doses: take,
        defaultBoxId: slot.box.id
      });
      remaining -= take;
    }
  }

  return { packRows, needsNewBox };
}

function buildPackMixedTempWarningHtml(hasIncompatibleItems, needsNewBox) {
  if (!hasIncompatibleItems && !needsNewBox) return '';
  const headingHtml = hasIncompatibleItems
    ? '<strong>Perhatian Suhu Berbeda:</strong> Pesanan ini memuat vaksin dengan batas suhu penyimpanan yang berbeda. Masukkan ke kotak pendingin yang terpisah sesuai suhu aman masing-masing vaksin.'
    : '<strong>Kotak Pendingin Kosong Tambahan Diperlukan:</strong> Kapasitas atau kecocokan suhu kotak yang tersedia saat ini belum mencukupi seluruh muatan pesanan.';
  const quickAddHtml = needsNewBox
    ? `
      <div style="margin-top:8px;">
        <button type="button" id="packQuickAddBoxBtn" class="btn btn-secondary">
          + Tambah Kotak Pendingin Transit Baru
        </button>
      </div>
    `
    : '';
  return `
    <div class="inline-alert danger" id="packMixedTempWarning">
      ${headingHtml}
      ${quickAddHtml}
    </div>
  `;
}

function findPackBoxTempConflicts(grouped, boxById) {
  const conflicts = [];
  for (const [boxId, allocs] of grouped.entries()) {
    const box = boxById.get(boxId);
    const ranges = allocs.map((a) => ({ min: Number(a.min_temp_c ?? 2), max: Number(a.max_temp_c ?? 8) }));
    if (box && Number(box.active_item_count || 0) > 0) {
      ranges.push({ min: Number(box.min_safe_temp_c ?? 2), max: Number(box.max_safe_temp_c ?? 8) });
    }
    const effMin = Math.max(...ranges.map((r) => r.min));
    const effMax = Math.min(...ranges.map((r) => r.max));
    if (effMin > effMax) {
      conflicts.push(box ? box.box_code : `#${boxId}`);
    }
  }
  return conflicts;
}

function findPackBoxCapacityOverflows(grouped, boxById) {
  const overflows = [];
  for (const [boxId, allocs] of grouped.entries()) {
    const box = boxById.get(boxId);
    const maxCap = Number(box?.max_capacity_doses || 2000);
    const existingDoses = Number(box?.total_doses || 0);
    const plannedDoses = allocs.reduce((sum, a) => sum + Number(a.quantity_doses || 0), 0);
    if (existingDoses + plannedDoses > maxCap) {
      const boxLabel = box ? box.box_code : `#${boxId}`;
      overflows.push(`${boxLabel} (${formatDoses(existingDoses + plannedDoses)} / maks. ${formatDoses(maxCap)})`);
    }
  }
  return overflows;
}

async function openPackDispatchWizard(orderId, refreshFn) {
  try {
    const [res, shipsRes] = await Promise.all([
      apiRequest(`/requisitions/${orderId}/fefo-preview`, { method: 'POST' }),
      apiRequest('/shipments').catch(() => ({ data: [] }))
    ]);
    const plan = res.data;
    const existingShipments = shipsRes?.data || [];
    const otherShipments = plan.scheduled_shipment
      ? existingShipments.filter((s) => Number(s.id) !== Number(plan.scheduled_shipment.id))
      : existingShipments;
    const availableBoxes = plan.available_boxes || [];

    if (availableBoxes.length === 0) {
      showToast(
        'Kotak Pendingin Tidak Tersedia',
        'Semua kotak pendingin di gudang sedang dipakai. Tambahkan kotak pendingin baru terlebih dahulu.',
        'peringatan'
      );
      return;
    }

    const flatAllocations = plan.plan_items.flatMap((pi) => pi.allocations);
    const tempBands = groupAllocationsByTempBand(flatAllocations);
    const hasIncompatibleItems = tempBands.length > 1;
    const { packRows, needsNewBox } = planBoxSplitsForAllocations(flatAllocations, availableBoxes);

    const todayPlus1 = getOffsetIsoDate(1);
    const assignedCourier = pickUniqueCourierAssignment(otherShipments, {
      type: 'gudang',
      warehouseId: plan.warehouse_id
    });
    const { usedCouriers, usedPlates } = getUsedFleetSets(otherShipments);
    const skippedQuarCodes = plan.plan_items.flatMap((pi) => (pi.quarantined_skipped || []).map((qb) => qb.batch_code));
    const skippedExpCodes = plan.plan_items.flatMap((pi) => (pi.expired_skipped || []).map((eb) => eb.batch_code));
    const skippedNoticeParts = [];
    if (skippedQuarCodes.length > 0) {
      skippedNoticeParts.push(`Batch terkarantina dilewati: ${skippedQuarCodes.join(', ')}`);
    }
    if (skippedExpCodes.length > 0) {
      skippedNoticeParts.push(`Batch kedaluwarsa dilewati: ${skippedExpCodes.join(', ')}`);
    }
    const mixedTempWarningHtml = buildPackMixedTempWarningHtml(hasIncompatibleItems, needsNewBox);

    openModal({
      title: `Kemas & Kirim Pesanan ${plan.order_number}`,
      bodyHtml: `
        <div class="inline-alert info">
          <strong>Langkah 1: Pilihan Batch Otomatis (Kedaluwarsa Terdekat Didahulukan)</strong><br/>
          Vaksin dengan tanggal kedaluwarsa paling dekat sudah dipilihkan otomatis, dan batch terkarantina maupun kedaluwarsa dilewati.
          ${skippedNoticeParts.length > 0 ? `<div style="margin-top:4px;">${escapeHtml(skippedNoticeParts.join(' • '))}</div>` : ''}
        </div>

        ${mixedTempWarningHtml}

        <div id="packCompatBanner" class="inline-alert info hidden"></div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Vaksin</th>
                <th>Batch Terpilih</th>
                <th>Kedaluwarsa</th>
                <th>Jumlah</th>
                <th>Masukkan ke Kotak</th>
              </tr>
            </thead>
            <tbody>
              ${packRows
                .map((a, idx) => {
                  const selectedBoxId = a.defaultBoxId ?? availableBoxes[0].id;
                  return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(a.vaccine_name)}</strong>
                      <div class="stat-hint">Aman: ${formatTemp(a.min_temp_c)} s.d. ${formatTemp(a.max_temp_c)}</div>
                    </td>
                    <td>${escapeHtml(a.batch_code)}</td>
                    <td>${formatDateId(a.expiry_date)}</td>
                    <td><strong>${formatDoses(a.quantity_doses)}</strong></td>
                    <td>
                      <select class="form-control pack-box-select" data-alloc-idx="${idx}">
                        ${availableBoxes
                          .map((b) => {
                            const hasItems = Number(b.active_item_count || 0) > 0;
                            const maxCap = Number(b.max_capacity_doses || 2000);
                            const boxStatusText = hasItems
                              ? `(terisi ${b.active_item_count} item — gunakan kotak kosong)`
                              : `(kosong • maks. ${formatDoses(maxCap)})`;
                            return `<option value="${b.id}" ${b.id === selectedBoxId ? 'selected' : ''} ${hasItems ? 'disabled' : ''}>${escapeHtml(b.box_code)} — ${escapeHtml(b.label)} ${boxStatusText}</option>`;
                          })
                          .join('')}
                      </select>
                    </td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>

        <p class="stat-hint">
          <strong>Langkah 2:</strong> Anda dapat memasukkan lebih dari satu jenis vaksin ke dalam satu kotak pendingin selama suhu aman penyimpanannya sama dan tidak melebihi batas kapasitas kotak.
        </p>

        <div class="inline-alert info" style="margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong>Langkah 3: Data Pengantar &amp; Pengiriman</strong>
            ${plan.scheduled_shipment
              ? `<div style="margin-top:4px;">Menggunakan jadwal armada dari Dinas Kesehatan (<strong>${escapeHtml(plan.scheduled_shipment.fleet_name || 'Armada Terjadwal')}</strong> &bull; ${escapeHtml(plan.scheduled_shipment.shipment_code)}).</div>`
              : '<div class="stat-hint" style="margin-top:2px;">Pengantar dan pelat kendaraan dipilih otomatis agar berbeda tiap pengiriman aktif.</div>'
            }
          </div>
          ${!plan.scheduled_shipment
            ? '<button type="button" id="packNextCourierBtn" class="btn btn-secondary">Ganti Armada</button>'
            : ''
          }
        </div>
        <div id="packFleetDupWarn" class="inline-alert danger hidden"></div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="packCourierName" class="form-label">Nama Pengantar</label>
            <input type="text" id="packCourierName" class="form-control" value="${escapeHtml(plan.scheduled_shipment?.courier_name || assignedCourier.courier_name)}" required />
          </div>
          <div class="form-group">
            <label for="packVehiclePlate" class="form-label">Pelat Nomor Kendaraan</label>
            <input type="text" id="packVehiclePlate" class="form-control" value="${escapeHtml(plan.scheduled_shipment?.vehicle_plate || assignedCourier.vehicle_plate)}" required />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="packDriverPhone" class="form-label">Nomor Telepon Pengantar</label>
            <input type="text" id="packDriverPhone" class="form-control" value="${escapeHtml(plan.scheduled_shipment?.driver_phone || assignedCourier.driver_phone)}" required />
          </div>
          <div class="form-group">
            <label for="packEtaDate" class="form-label">Perkiraan Tanggal Tiba</label>
            <input type="date" id="packEtaDate" class="form-control" min="${getTodayIso()}" value="${escapeHtml(plan.scheduled_shipment?.eta_date || todayPlus1)}" required />
          </div>
        </div>
        <div class="form-group">
          <label for="packDeliveryNote" class="form-label">Nomor Surat Jalan (Opsional — otomatis jika dikosongkan)</label>
          <input type="text" id="packDeliveryNote" class="form-control" value="${escapeHtml(plan.scheduled_shipment?.delivery_note_number || '')}" placeholder="Contoh: SJ-2026-0099" />
        </div>
      `,
      footerHtml: `
        <button type="button" id="packCancelBtn" class="btn btn-secondary">Batal</button>
        <button type="button" id="packSubmitBtn" class="btn btn-primary">Kirim Pesanan</button>
      `,
      onMount: () => {
        const boxById = new Map(availableBoxes.map((b) => [b.id, b]));
        const compatBanner = document.getElementById('packCompatBanner');
        const submitBtn = document.getElementById('packSubmitBtn');

        function updateCompatBanner() {
          if (!compatBanner) return;
          const grouped = new Map();
          document.querySelectorAll('.pack-box-select').forEach((sel) => {
            const idx = Number(sel.dataset.allocIdx);
            const boxId = Number(sel.value);
            if (!grouped.has(boxId)) grouped.set(boxId, []);
            grouped.get(boxId).push(packRows[idx]);
          });

          const conflicts = findPackBoxTempConflicts(grouped, boxById);
          const overflows = findPackBoxCapacityOverflows(grouped, boxById);

          if (conflicts.length > 0) {
            compatBanner.className = 'inline-alert danger';
            compatBanner.textContent = `Kotak ${conflicts.join(', ')} mencampur vaksin dengan suhu penyimpanan yang tidak cocok. Pindahkan ke kotak lain yang terpisah.`;
            if (submitBtn) submitBtn.disabled = true;
          } else if (overflows.length > 0) {
            compatBanner.className = 'inline-alert danger';
            compatBanner.textContent = `Muatan melebihi kapasitas kotak pada ${overflows.join(', ')}. Bagi ke kotak kosong lain atau tambah kotak baru.`;
            if (submitBtn) submitBtn.disabled = true;
          } else if (hasIncompatibleItems || grouped.size > 1) {
            const boxSummary = Array.from(grouped.entries())
              .map(([bId, list]) => {
                const b = boxById.get(bId);
                const boxLabel = b ? b.box_code : `#${bId}`;
                const sumDoses = list.reduce((s, x) => s + Number(x.quantity_doses || 0), 0);
                return `${boxLabel} (${formatDoses(sumDoses)} / ${formatDoses(b?.max_capacity_doses || 2000)})`;
              })
              .join(', ');
            compatBanner.className = 'inline-alert sukses';
            compatBanner.textContent = `Pembagian kotak sesuai (${grouped.size} kotak): ${boxSummary}.`;
            if (submitBtn) submitBtn.disabled = false;
          } else {
            compatBanner.className = 'inline-alert info hidden';
            compatBanner.textContent = '';
            if (submitBtn) submitBtn.disabled = false;
          }
        }

        updateCompatBanner();
        document.querySelectorAll('.pack-box-select').forEach((sel) => {
          sel.addEventListener('change', updateCompatBanner);
        });

        const courierInp = document.getElementById('packCourierName');
        const plateInp = document.getElementById('packVehiclePlate');
        const phoneInp = document.getElementById('packDriverPhone');
        const dupWarnEl = document.getElementById('packFleetDupWarn');
        const virtualUsedList = [...otherShipments];

        const updateFleetDupWarn = () => {
          if (!dupWarnEl) return;
          const curName = (courierInp?.value || '').trim().toLowerCase();
          const curPlate = (plateInp?.value || '').trim().toUpperCase();
          const dupReasons = [];
          if (curName && usedCouriers.has(curName)) dupReasons.push('Nama pengantar sedang dipakai di pengiriman aktif lain');
          if (curPlate && usedPlates.has(curPlate)) dupReasons.push(`Pelat ${curPlate} sedang dipakai di pengiriman aktif lain`);
          if (dupReasons.length > 0) {
            dupWarnEl.classList.remove('hidden');
            dupWarnEl.textContent = `Peringatan: ${dupReasons.join(' & ')}. Klik "Ganti Armada" agar tetap unik.`;
          } else {
            dupWarnEl.classList.add('hidden');
            dupWarnEl.textContent = '';
          }
        };
        if (!plan.scheduled_shipment) {
          courierInp?.addEventListener('input', updateFleetDupWarn);
          plateInp?.addEventListener('input', updateFleetDupWarn);
          updateFleetDupWarn();
        }

        document.getElementById('packNextCourierBtn')?.addEventListener('click', () => {
          if (courierInp?.value.trim() || plateInp?.value.trim()) {
            virtualUsedList.push({
              status: 'dalam_perjalanan',
              courier_name: courierInp?.value.trim(),
              vehicle_plate: plateInp?.value.trim()
            });
          }
          const next = pickUniqueCourierAssignment(virtualUsedList, {
            type: 'gudang',
            warehouseId: plan.warehouse_id
          });
          if (courierInp) courierInp.value = next.courier_name;
          if (plateInp) plateInp.value = next.vehicle_plate;
          if (phoneInp) phoneInp.value = next.driver_phone;
          updateFleetDupWarn();
        });

        document.getElementById('packQuickAddBoxBtn')?.addEventListener('click', async () => {
          const addBtn = document.getElementById('packQuickAddBoxBtn');
          addBtn.disabled = true;
          try {
            await apiRequest('/cold-boxes', {
              method: 'POST',
              body: JSON.stringify({
                box_code: `BOX-KRM-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`,
                label: 'Kotak Transit Tambahan',
                box_category: 'transit_puskesmas',
                warehouse_id: plan.warehouse_id
              })
            });
            showToast('Kotak Ditambahkan', 'Kotak pendingin transit baru siap dipilih.', 'sukses');
            openPackDispatchWizard(orderId, refreshFn);
          } catch (err) {
            showToast('Gagal Menambah Kotak', err.message, 'bahaya');
            addBtn.disabled = false;
          }
        });

        document.getElementById('packCancelBtn')?.addEventListener('click', closeModal);
        document.getElementById('packSubmitBtn')?.addEventListener('click', async () => {
          const courierName = document.getElementById('packCourierName').value.trim();
          const vehiclePlate = document.getElementById('packVehiclePlate').value.trim();
          const driverPhone = document.getElementById('packDriverPhone').value.trim();
          const etaDate = document.getElementById('packEtaDate').value;
          if (!courierName || !vehiclePlate || !driverPhone || !etaDate) {
            showToast('Data Pengantar Belum Lengkap', 'Mohon lengkapi nama pengantar, pelat nomor, nomor telepon, dan tanggal tiba.', 'peringatan');
            return;
          }
          if (etaDate < getTodayIso()) {
            showToast('Tanggal Tidak Valid', 'Perkiraan tanggal tiba tidak boleh sebelum hari ini.', 'peringatan');
            return;
          }

          const boxMap = new Map();
          document.querySelectorAll('.pack-box-select').forEach((sel) => {
            const idx = Number(sel.dataset.allocIdx);
            const boxId = Number(sel.value);
            const alloc = packRows[idx];
            if (!boxMap.has(boxId)) boxMap.set(boxId, []);
            boxMap.get(boxId).push({
              requisition_item_id: alloc.requisition_item_id,
              batch_id: alloc.batch_id,
              quantity_doses: alloc.quantity_doses
            });
          });

          const box_allocations = Array.from(boxMap.entries()).map(([box_id, items]) => ({ box_id, items }));
          const payload = {
            box_allocations,
            courier_name: courierName,
            vehicle_plate: vehiclePlate,
            driver_phone: driverPhone,
            eta_date: etaDate,
            delivery_note_number: document.getElementById('packDeliveryNote').value.trim() || undefined
          };

          const btn = document.getElementById('packSubmitBtn');
          btn.disabled = true;
          btn.textContent = 'Memproses Pengiriman...';
          try {
            const sendRes = await apiRequest(`/requisitions/${orderId}/pack-and-dispatch`, {
              method: 'POST',
              body: JSON.stringify(payload)
            });
            closeModal();
            showToast('Pengiriman Berhasil Dikirim', sendRes.message, 'sukses');
            refreshFn();
          } catch (err) {
            showToast('Gagal Mengemas & Mengirim', err.message, 'bahaya');
            btn.disabled = false;
            btn.textContent = 'Kirim Pesanan';
          }
        });
      }
    });
  } catch (err) {
    showToast('Stok Tidak Siap', err.message, 'bahaya');
  }
}

async function createNativeBarcodeDetector() {
  const Detector = window.BarcodeDetector;
  if (typeof Detector !== 'function') return null;
  const availableFormats =
    typeof Detector.getSupportedFormats === 'function'
      ? await Detector.getSupportedFormats()
      : ['code_128', 'data_matrix', 'qr_code'];
  const formats = availableFormats.filter((format) =>
    ['code_128', 'data_matrix', 'qr_code', 'ean_13', 'ean_8'].includes(format)
  );
  return formats.length > 0 ? new Detector({ formats }) : null;
}

function installFallbackPlayAbortGuard() {
  if (typeof HTMLMediaElement === 'undefined') return null;
  const originalPlay = HTMLMediaElement.prototype.play;
  const guardedPlay = function playWithAbortGuard(...args) {
    const playPromise = originalPlay.apply(this, args);
    if (this.closest?.('#inbBarcodeFallbackReader') && playPromise && typeof playPromise.catch === 'function') {
      return playPromise.catch((playErr) => {
        if (playErr?.name === 'AbortError') return undefined;
        throw playErr;
      });
    }
    return playPromise;
  };
  HTMLMediaElement.prototype.play = guardedPlay;
  return () => {
    if (HTMLMediaElement.prototype.play === guardedPlay) {
      HTMLMediaElement.prototype.play = originalPlay;
    }
  };
}

function isFatalCameraError(err) {
  const name = err?.name || '';
  const msg = String(err?.message || err || '');
  return (
    name === 'NotAllowedError' ||
    name === 'NotFoundError' ||
    name === 'NotReadableError' ||
    name === 'SecurityError' ||
    /NotAllowedError|NotFoundError|NotReadableError|SecurityError/i.test(msg)
  );
}

function getSupportedHtml5QrcodeFormats() {
  const supportedEnum = window.Html5QrcodeSupportedFormats;
  if (!supportedEnum) return undefined;
  return ['QR_CODE', 'CODE_128', 'DATA_MATRIX', 'EAN_13', 'EAN_8']
    .map((key) => supportedEnum[key])
    .filter((val) => val !== undefined);
}

async function startHtml5FallbackScanner(Html5QrcodeCtor, { isSessionActive, onDecode }) {
  const scanner = new Html5QrcodeCtor('inbBarcodeFallbackReader', {
    verbose: false,
    formatsToSupport: getSupportedHtml5QrcodeFormats(),
    useBarCodeDetectorIfSupported: false
  });
  const scanConfig = { fps: 10 };
  try {
    await scanner.start({ facingMode: 'environment' }, scanConfig, onDecode, () => {});
    return { scanner, started: true };
  } catch (primaryErr) {
    const errName = primaryErr?.name || '';
    if (errName === 'NotAllowedError' || errName === 'SecurityError') {
      throw primaryErr;
    }
  }

  const cameras =
    typeof Html5QrcodeCtor.getCameras === 'function'
      ? await Html5QrcodeCtor.getCameras().catch(() => [])
      : [];
  if (!isSessionActive()) {
    await Promise.resolve(scanner.stop()).catch(() => {});
    return { scanner, started: false, cancelled: true };
  }

  try {
    const target = cameras.length > 0 ? cameras[0].id : { facingMode: 'user' };
    await scanner.start(target, scanConfig, onDecode, () => {});
    return { scanner, started: true };
  } catch (secondaryErr) {
    if (isFatalCameraError(secondaryErr)) {
      throw secondaryErr;
    }
    return { scanner, started: false };
  }
}

function openInboundBatchModal(refreshFn) {
  const vaccines = state.catalog.vaccines || [];
  const manufacturers = state.catalog.manufacturers || [];
  const warehouses = state.catalog.warehouses || [];
  const userWhId = state.user?.warehouse_id;
  const isDinkes = state.user?.role === 'dinkes';
  const defaultMfgId = vaccines[0]?.manufacturer_id || manufacturers[0]?.id || 1;

  openModal({
    title: 'Catat Vaksin Masuk ke Gudang',
    bodyHtml: `
      <div class="form-row-2">
        <div class="form-group">
          <label for="inbBatchCode" class="form-label">Nomor Batch</label>
          <input type="text" id="inbBatchCode" class="form-control" placeholder="Contoh: LOT-BCG-2026-01" required />
          <button type="button" id="inbScanBarcodeBtn" class="btn btn-secondary barcode-scan-trigger">
            Scan Barcode / QR
          </button>
          <div id="inbBarcodeScanPanel" class="barcode-scan-panel hidden">
            <video id="inbBarcodeVideo" class="barcode-scan-video hidden" playsinline muted></video>
            <div id="inbBarcodeFallbackReader" class="barcode-scan-fallback hidden"></div>
            <p id="inbBarcodeScanStatus" class="barcode-scan-status" role="status">
              Kamera akan digunakan bila didukung. Kamu juga dapat menempel kode kemasan di bawah.
            </p>
            <label for="inbBarcodeInput" class="form-label">Scanner USB atau tempel kode kemasan</label>
            <div class="barcode-scan-input-row">
              <input
                type="text"
                id="inbBarcodeInput"
                class="form-control"
                placeholder="Pindai atau tempel barcode di sini"
                autocomplete="off"
              />
              <button type="button" id="inbApplyBarcodeBtn" class="btn btn-secondary">Gunakan Barcode</button>
            </div>
            <button type="button" id="inbStopBarcodeBtn" class="btn-link">Tutup pemindai</button>
          </div>
        </div>
        <div class="form-group">
          <label for="inbManufacturer" class="form-label">Pabrik Produsen</label>
          <select id="inbManufacturer" class="form-control">
            ${manufacturers
              .map((m) => `<option value="${m.id}" ${m.id === defaultMfgId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`)
              .join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="inbVaccine" class="form-label">Jenis Vaksin</label>
        <select id="inbVaccine" class="form-control">
          ${vaccines
            .map((v) => `<option value="${v.id}">${escapeHtml(v.name)} (${formatTemp(v.min_temp_c)} s.d. ${formatTemp(v.max_temp_c)})</option>`)
            .join('')}
        </select>
      </div>
      ${isDinkes
        ? `
          <div class="form-group">
            <label for="inbWarehouse" class="form-label">Gudang Tujuan</label>
            <select id="inbWarehouse" class="form-control">
              ${warehouses.map((w) => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join('')}
            </select>
          </div>
        `
        : ''
      }
      <div class="form-row-2">
        <div class="form-group">
          <label for="inbQuantity" class="form-label">Jumlah Dosis</label>
          <input type="number" id="inbQuantity" class="form-control" min="1" value="1000" required />
        </div>
        <div class="form-group">
          <label for="inbExpiry" class="form-label">Tanggal Kedaluwarsa</label>
          <input type="date" id="inbExpiry" class="form-control" value="2027-06-30" required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label for="inbTemp" class="form-label">Suhu Kedatangan (°C)</label>
          <input type="number" id="inbTemp" class="form-control" step="0.1" value="4.2" required />
        </div>
        <div class="form-group">
          <label for="inbLocation" class="form-label">Lokasi Lemari Pendingin</label>
          <input type="text" id="inbLocation" class="form-control" value="Lemari Pendingin Utama 1" required />
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" id="inbCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="inbSubmitBtn" class="btn btn-primary">Simpan Vaksin Masuk</button>
    `,
    onMount: () => {
      const modalHost = document.getElementById('modalHost');
      const scanPanel = document.getElementById('inbBarcodeScanPanel');
      const scanStatus = document.getElementById('inbBarcodeScanStatus');
      const scanVideo = document.getElementById('inbBarcodeVideo');
      const scanFallback = document.getElementById('inbBarcodeFallbackReader');
      const barcodeInput = document.getElementById('inbBarcodeInput');
      const batchInput = document.getElementById('inbBatchCode');
      const expiryInput = document.getElementById('inbExpiry');
      let scannerStream = null;
      let scannerTimer = null;
      let scannerActive = false;
      let barcodeDetector = null;
      let html5Scanner = null;
      let restorePlayGuard = null;
      let cameraSession = 0;
      const previousOverlayClick = modalHost?.onclick;
      let scannerOverlayClick = null;

      const setScanStatus = (message) => {
        if (scanStatus) scanStatus.textContent = message;
      };

      const getCameraErrorMessage = (err) => {
        const name = err?.name || '';
        const msg = String(err?.message || err || '');
        if (name === 'NotAllowedError' || /NotAllowedError|Permission/i.test(msg)) {
          return 'Izin kamera ditolak. Aktifkan di pengaturan browser/Windows.';
        }
        if (name === 'NotFoundError' || /NotFoundError/i.test(msg)) {
          return 'Kamera tidak ditemukan.';
        }
        if (name === 'NotReadableError' || /NotReadableError/i.test(msg)) {
          return 'Kamera sedang dipakai aplikasi lain (tutup Meet/Zoom).';
        }
        if (name === 'SecurityError' || /SecurityError/i.test(msg)) {
          return 'Gunakan localhost atau HTTPS.';
        }
        return 'Kamera tidak dapat digunakan pada perangkat ini.';
      };

      const getCameraStream = async () => {
        const constraints = [
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          { video: true, audio: false }
        ];
        let lastError;

        for (const constraint of constraints) {
          try {
            return await navigator.mediaDevices.getUserMedia(constraint);
          } catch (err) {
            lastError = err;
            if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') throw err;
          }
        }

        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const camera = devices.find((device) => device.kind === 'videoinput' && device.deviceId);
          if (camera) {
            return await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: camera.deviceId } },
              audio: false
            });
          }
        } catch (err) {
          lastError = err;
        }

        throw lastError || new Error('Kamera tidak ditemukan.');
      };

      const stopCamera = () => {
        cameraSession += 1;
        scannerActive = false;
        if (scannerTimer !== null) {
          window.clearTimeout(scannerTimer);
          scannerTimer = null;
        }
        scannerStream?.getTracks().forEach((track) => track.stop());
        scannerStream = null;
        if (scanVideo) {
          scanVideo.pause();
          scanVideo.srcObject = null;
          scanVideo.classList.add('hidden');
        }
        const activeFallback = html5Scanner;
        html5Scanner = null;
        if (activeFallback) {
          Promise.resolve(activeFallback.stop())
            .catch(() => {})
            .finally(() => {
              try {
                activeFallback.clear();
              } catch {
                // Ignore fallback DOM cleanup errors when scanner is already torn down.
              }
              if (restorePlayGuard) {
                restorePlayGuard();
                restorePlayGuard = null;
              }
            });
        } else if (restorePlayGuard) {
          restorePlayGuard();
          restorePlayGuard = null;
        }
        if (scanFallback) {
          scanFallback.classList.add('hidden');
          if (!activeFallback) scanFallback.innerHTML = '';
        }
        if (modalHost && modalHost.onclick === scannerOverlayClick) {
          modalHost.onclick = previousOverlayClick;
        }
      };

      const applyBarcode = (rawValue) => {
        try {
          const parsed = parseGs1VaccineBarcode(rawValue);
          if (batchInput) batchInput.value = parsed.lot;
          if (expiryInput) expiryInput.value = parsed.expiryDate;
          if (barcodeInput) barcodeInput.value = '';
          stopCamera();
          scanPanel?.classList.add('hidden');
          showToast('Barcode Berhasil Dipindai', `Lot ${parsed.lot} dan tanggal kedaluwarsa berhasil diisi.`, 'sukses');
        } catch (err) {
          stopCamera();
          setScanStatus(err.message);
          showToast('Barcode Tidak Valid', err.message, 'bahaya');
        }
      };

      const isCameraSessionActive = (session) =>
        session === cameraSession && Boolean(scanPanel?.isConnected) && !scanPanel.classList.contains('hidden');

      const attachStreamToVideo = async (stream, session) => {
        if (!isCameraSessionActive(session)) {
          stream.getTracks().forEach((track) => track.stop());
          return false;
        }
        scannerStream = stream;
        scanVideo.playsInline = true;
        scanVideo.muted = true;
        scanVideo.srcObject = stream;
        await scanVideo.play();
        scanVideo.classList.remove('hidden');
        return true;
      };

      const tryStartFallbackScanner = async (session) => {
        let Html5QrcodeCtor = null;
        try {
          Html5QrcodeCtor = await loadHtml5QrcodeLibrary();
        } catch {
          // Fallback scanner library is optional; continue to plain video preview.
          Html5QrcodeCtor = null;
        }
        if (!isCameraSessionActive(session)) return 'cancelled';
        if (!Html5QrcodeCtor || !scanFallback) return 'unavailable';

        if (!restorePlayGuard) {
          restorePlayGuard = installFallbackPlayAbortGuard();
        }
        scanFallback.classList.remove('hidden');
        const onDecode = (decodedText) => {
          if (session !== cameraSession) return;
          applyBarcode(decodedText);
        };
        const result = await startHtml5FallbackScanner(Html5QrcodeCtor, {
          isSessionActive: () => isCameraSessionActive(session),
          onDecode
        });
        html5Scanner = result.scanner;
        if (result.cancelled || !isCameraSessionActive(session)) {
          stopCamera();
          return 'cancelled';
        }
        if (result.started) {
          setScanStatus('Arahkan kamera ke barcode kemasan.');
          return 'started';
        }
        html5Scanner = null;
        scanFallback.classList.add('hidden');
        scanFallback.innerHTML = '';
        return 'unavailable';
      };

      const startCamera = async () => {
        const session = ++cameraSession;
        if (!window.isSecureContext) {
          setScanStatus('Gunakan localhost atau HTTPS.');
          barcodeInput?.focus();
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          setScanStatus('Kamera tidak ditemukan.');
          barcodeInput?.focus();
          return;
        }

        setScanStatus('Mengaktifkan kamera...');
        barcodeDetector = null;
        try {
          barcodeDetector = await createNativeBarcodeDetector();

          if (barcodeDetector) {
            const stream = await getCameraStream();
            if (!(await attachStreamToVideo(stream, session))) return;
            scannerActive = true;
            setScanStatus('Arahkan kamera ke barcode kemasan.');
            scanCameraFrame();
            return;
          }

          const fallbackOutcome = await tryStartFallbackScanner(session);
          if (fallbackOutcome !== 'unavailable') return;

          const stream = await getCameraStream();
          if (!(await attachStreamToVideo(stream, session))) return;
          setScanStatus('Deteksi otomatis barcode tidak tersedia di browser ini. Gunakan input tempel.');
        } catch (err) {
          if (session !== cameraSession) return;
          stopCamera();
          setScanStatus(`${getCameraErrorMessage(err)} Gunakan scanner USB atau tempel kode kemasan.`);
          barcodeInput?.focus();
        }
      };

      const scanCameraFrame = async () => {
        if (!scannerActive || !barcodeDetector || !scanVideo) return;
        try {
          const detections = await barcodeDetector.detect(scanVideo);
          const value = detections.find((result) => result.rawValue)?.rawValue;
          if (value) {
            applyBarcode(value);
            return;
          }
        } catch {
          // Stop camera and inform user when frame detection throws.
          stopCamera();
          setScanStatus('Pemindaian kamera gagal. Gunakan scanner USB atau tempel kode kemasan.');
          return;
        }
        if (scannerActive) scannerTimer = window.setTimeout(scanCameraFrame, 200);
      };

      document.getElementById('inbScanBarcodeBtn')?.addEventListener('click', () => {
        if (!scanPanel) return;
        if (!scanPanel.classList.contains('hidden')) {
          stopCamera();
          scanPanel.classList.add('hidden');
          return;
        }
        scanPanel.classList.remove('hidden');
        startCamera();
      });
      document.getElementById('inbApplyBarcodeBtn')?.addEventListener('click', () => {
        applyBarcode(barcodeInput?.value || '');
      });
      barcodeInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyBarcode(barcodeInput.value);
        }
      });
      document.getElementById('inbStopBarcodeBtn')?.addEventListener('click', () => {
        stopCamera();
        scanPanel?.classList.add('hidden');
      });
      document.getElementById('modalCloseBtn')?.addEventListener('click', stopCamera);
      if (modalHost) {
        scannerOverlayClick = (event) => {
          if (event.target === modalHost) stopCamera();
          if (typeof previousOverlayClick === 'function') previousOverlayClick.call(modalHost, event);
        };
        modalHost.onclick = scannerOverlayClick;
      }

      const inbVaccineEl = document.getElementById('inbVaccine');
      const inbMfgEl = document.getElementById('inbManufacturer');
      const inbTempEl = document.getElementById('inbTemp');
      inbVaccineEl?.addEventListener('change', () => {
        const selectedVax = vaccines.find((v) => v.id === Number(inbVaccineEl.value));
        if (selectedVax) {
          if (inbMfgEl && selectedVax.manufacturer_id) {
            inbMfgEl.value = String(selectedVax.manufacturer_id);
          }
          if (inbTempEl) {
            const midTemp = ((Number(selectedVax.min_temp_c) + Number(selectedVax.max_temp_c)) / 2).toFixed(1);
            inbTempEl.value = midTemp;
          }
        }
      });

      document.getElementById('inbCancelBtn')?.addEventListener('click', () => {
        stopCamera();
        closeModal();
      });
      document.getElementById('inbSubmitBtn')?.addEventListener('click', async () => {
        stopCamera();
        const payload = {
          batch_code: document.getElementById('inbBatchCode').value.trim(),
          vaccine_id: Number(document.getElementById('inbVaccine').value),
          manufacturer_id: inbMfgEl ? Number(inbMfgEl.value) : undefined,
          warehouse_id: isDinkes ? Number(document.getElementById('inbWarehouse').value) : userWhId,
          quantity: parseInt(document.getElementById('inbQuantity').value, 10),
          expiry_date: document.getElementById('inbExpiry').value,
          arrival_temp_c: parseFloat(document.getElementById('inbTemp').value),
          storage_location: document.getElementById('inbLocation').value.trim()
        };
        const btn = document.getElementById('inbSubmitBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest('/batches/inbound', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Vaksin Berhasil Dicatat', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Mencatat Vaksin', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}

function openCreateBoxModal(refreshFn) {
  const warehouses = state.catalog.warehouses || [];
  const isDinkes = state.user?.role === 'dinkes';

  openModal({
    title: 'Tambah Kotak Pendingin Baru',
    bodyHtml: `
      <div class="form-row-2">
        <div class="form-group">
          <label for="newBoxCode" class="form-label">Kode Kotak</label>
          <input type="text" id="newBoxCode" class="form-control" placeholder="Contoh: BOX-SBY-04" required />
        </div>
        <div class="form-group">
          <label for="newBoxLabel" class="form-label">Nama Kotak Pendingin</label>
          <input type="text" id="newBoxLabel" class="form-control" placeholder="Contoh: Kotak Pendingin Surabaya 04" required />
        </div>
      </div>
      <div class="form-group">
        <label for="newBoxCapacity" class="form-label">Kapasitas Maksimal Kotak (Dosis)</label>
        <input type="number" id="newBoxCapacity" class="form-control" min="1" max="10000" step="1" value="2000" required />
      </div>
      ${isDinkes
        ? `
          <div class="form-group">
            <label for="newBoxWarehouse" class="form-label">Gudang Pemilik</label>
            <select id="newBoxWarehouse" class="form-control">
              ${warehouses.map((w) => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join('')}
            </select>
          </div>
        `
        : ''
      }
    `,
    footerHtml: `
      <button type="button" id="newBoxCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="newBoxSaveBtn" class="btn btn-primary">Simpan Kotak Baru</button>
    `,
    onMount: () => {
      document.getElementById('newBoxCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('newBoxSaveBtn')?.addEventListener('click', async () => {
        const boxCode = document.getElementById('newBoxCode').value.trim();
        const label = document.getElementById('newBoxLabel').value.trim();
        const maxCapacity = parseStrictIntInput(document.getElementById('newBoxCapacity')?.value);
        if (!boxCode || !label) {
          showToast('Data Belum Lengkap', 'Kode kotak dan nama label wajib diisi.', 'peringatan');
          return;
        }
        if (!Number.isInteger(maxCapacity) || maxCapacity <= 0 || maxCapacity > 10000) {
          showToast('Kapasitas Tidak Valid', 'Kapasitas kotak harus bilangan bulat antara 1 s.d. 10.000 dosis.', 'peringatan');
          return;
        }
        const payload = {
          box_code: boxCode,
          label,
          box_category: 'transit_puskesmas',
          max_capacity_doses: maxCapacity,
          warehouse_id: isDinkes ? Number(document.getElementById('newBoxWarehouse').value) : state.user?.warehouse_id
        };
        const btn = document.getElementById('newBoxSaveBtn');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          const res = await apiRequest('/cold-boxes', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Kotak Ditambahkan', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menambah Kotak', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Simpan Kotak Baru';
        }
      });
    }
  });
}

function summarizeDirectPackSelection(checkedNodes, batchById) {
  const checkedBatches = checkedNodes
    .map((chk) => batchById.get(Number(chk.dataset.batchId)))
    .filter(Boolean);

  let plannedIncoming = 0;
  let hasInvalidQty = false;
  for (const chk of checkedNodes) {
    const bId = Number(chk.dataset.batchId);
    const qtyVal = parseStrictIntInput(document.querySelector(`.direct-pack-qty[data-batch-id="${bId}"]`)?.value);
    if (!Number.isInteger(qtyVal) || qtyVal <= 0) {
      hasInvalidQty = true;
    } else {
      plannedIncoming += qtyVal;
    }
  }
  return { checkedBatches, plannedIncoming, hasInvalidQty };
}

function computeDirectPackBannerState({ checkedBatches, boxItems, plannedIncoming, hasInvalidQty, remainingCap }) {
  if (checkedBatches.length === 0) {
    return { className: 'inline-alert info hidden', text: '', disabled: false };
  }

  const dangerClass = 'inline-alert danger';
  const ranges = [
    ...(boxItems ?? []).map((i) => ({ min: Number(i.min_temp_c), max: Number(i.max_temp_c) })),
    ...checkedBatches.map((b) => ({ min: Number(b.min_temp_c), max: Number(b.max_temp_c) }))
  ];
  const effMin = Math.max(...ranges.map((r) => r.min));
  const effMax = Math.min(...ranges.map((r) => r.max));

  if (effMin > effMax) {
    return {
      className: dangerClass,
      text: 'Pilihan vaksin mencampur suhu penyimpanan yang tidak cocok. Pisahkan ke kotak pendingin yang berbeda.',
      disabled: true
    };
  }
  if (hasInvalidQty) {
    return {
      className: dangerClass,
      text: 'Setiap vaksin yang dicentang wajib memiliki jumlah dosis bilangan bulat lebih dari 0.',
      disabled: true
    };
  }
  if (plannedIncoming > remainingCap) {
    return {
      className: dangerClass,
      text: `Total muatan baru (${formatDoses(plannedIncoming)}) melebihi sisa kapasitas kotak (${formatDoses(remainingCap)}).`,
      disabled: true
    };
  }
  return {
    className: 'inline-alert sukses',
    text: `Kecocokan suhu terpenuhi (${formatTemp(effMin)} s.d. ${formatTemp(effMax)}) • Muatan baru ${formatDoses(plannedIncoming)} dari sisa kapasitas ${formatDoses(remainingCap)}.`,
    disabled: false
  };
}

function openDirectPackBoxModal(box, allBatches, refreshFn) {
  const todayIso = getTodayIso();
  const eligible = allBatches.filter(
    (b) =>
      b.warehouse_id === box.warehouse_id &&
      b.status === 'tersedia' &&
      b.available_quantity > 0 &&
      (!b.expiry_date || b.expiry_date >= todayIso)
  );

  const maxCap = Number(box.max_capacity_doses || 2000);
  const currentDoses = Number(box.total_doses || 0);
  const remainingCap = Math.max(0, maxCap - currentDoses);

  openModal({
    title: `Isi Vaksin ke ${box.box_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Anda dapat memilih lebih dari satu vaksin untuk dimasukkan ke kotak yang sama selama batas suhu amannya cocok.
        Saat ini kotak memiliki batas aman ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}.<br/>
        <strong>Kapasitas Kotak:</strong> Terisi ${formatDoses(currentDoses)} / ${formatDoses(maxCap)} (<strong>Sisa ${formatDoses(remainingCap)}</strong>).
      </div>
      <div id="dpCompatBanner" class="inline-alert info hidden"></div>
      ${eligible.length === 0
        ? '<div class="empty-state">Tidak ada stok batch tersedia di gudang ini.</div>'
        : `
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Pilih</th>
                  <th>Vaksin &amp; Batch</th>
                  <th>Tersedia</th>
                  <th>Jumlah Dosis</th>
                </tr>
              </thead>
              <tbody>
                ${eligible
                  .map(
                    (b) => `
                    <tr>
                      <td><input type="checkbox" class="direct-pack-check" data-batch-id="${b.id}" /></td>
                      <td>
                        <strong>${escapeHtml(b.vaccine_name)}</strong>
                        <div class="stat-hint">${escapeHtml(b.batch_code)} • Aman: ${formatTemp(b.min_temp_c)} s.d. ${formatTemp(b.max_temp_c)}</div>
                      </td>
                      <td>${formatDoses(b.available_quantity)}</td>
                      <td>
                        <input type="number" class="form-control direct-pack-qty" data-batch-id="${b.id}" min="1" max="${b.available_quantity}" value="${Math.min(200, b.available_quantity)}" />
                      </td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
      }
    `,
    footerHtml: `
      <button type="button" id="dpCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="dpSaveBtn" class="btn btn-primary">Masukkan ke Kotak</button>
    `,
    onMount: () => {
      const batchById = new Map(eligible.map((b) => [b.id, b]));
      const compatBanner = document.getElementById('dpCompatBanner');
      const saveBtn = document.getElementById('dpSaveBtn');

      function updateDirectPackCompat() {
        if (!compatBanner) return;
        const checkedNodes = Array.from(document.querySelectorAll('.direct-pack-check:checked'));
        const summary = summarizeDirectPackSelection(checkedNodes, batchById);
        const bannerState = computeDirectPackBannerState({
          ...summary,
          boxItems: box.items,
          remainingCap
        });
        compatBanner.className = bannerState.className;
        compatBanner.textContent = bannerState.text;
        if (saveBtn) saveBtn.disabled = bannerState.disabled;
      }

      document.querySelectorAll('.direct-pack-check').forEach((chk) => {
        chk.addEventListener('change', updateDirectPackCompat);
      });
      document.querySelectorAll('.direct-pack-qty').forEach((inp) => {
        inp.addEventListener('input', updateDirectPackCompat);
      });

      document.getElementById('dpCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('dpSaveBtn')?.addEventListener('click', async () => {
        const items = [];
        let totalIncoming = 0;
        for (const chk of document.querySelectorAll('.direct-pack-check:checked')) {
          const batchId = Number(chk.dataset.batchId);
          const batch = batchById.get(batchId);
          const qtyEl = document.querySelector(`.direct-pack-qty[data-batch-id="${batchId}"]`);
          const qty = parseStrictIntInput(qtyEl?.value);
          if (!Number.isInteger(qty) || qty <= 0) {
            showToast('Jumlah Tidak Sesuai', `Masukkan jumlah dosis bulat (> 0) untuk batch ${batch?.batch_code || ''}.`, 'peringatan');
            return;
          }
          if (batch && qty > batch.available_quantity) {
            showToast('Jumlah Melebihi Stok', `Batch ${batch.batch_code} hanya memiliki ${formatDoses(batch.available_quantity)}.`, 'peringatan');
            return;
          }
          totalIncoming += qty;
          items.push({ batch_id: batchId, quantity_doses: qty });
        }
        if (items.length === 0) {
          showToast('Pilih Vaksin', 'Centang minimal satu batch vaksin.', 'peringatan');
          return;
        }
        if (totalIncoming > remainingCap) {
          showToast('Melebihi Kapasitas Kotak', `Total dosis (${formatDoses(totalIncoming)}) melebihi sisa kapasitas kotak (${formatDoses(remainingCap)}).`, 'peringatan');
          return;
        }
        const btn = document.getElementById('dpSaveBtn');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          const res = await apiRequest(`/cold-boxes/${box.id}/pack`, {
            method: 'POST',
            body: JSON.stringify({ items })
          });
          closeModal();
          showToast('Berhasil Dikemas', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Memasukkan ke Kotak', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Masukkan ke Kotak';
        }
      });
    }
  });
}
