import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatDoses,
  formatDateId,
  formatTemp,
  getTodayIso,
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

function parseGs1VaccineBarcode(rawValue) {
  const raw = String(rawValue || '')
    .trim()
    .replace(/^\](?:C1|d2)/i, '')
    .replace(/[\r\n]/g, '');
  if (!raw) throw new Error('Barcode kosong. Pindai atau tempel kode kemasan.');

  let gtin = '';
  let lot = '';
  let expiry = '';
  const parenthesizedFields = [...raw.matchAll(/\((\d{2})\)([^()]*)/g)];

  if (parenthesizedFields.length > 0) {
    for (const [, ai, fieldValue] of parenthesizedFields) {
      const value = fieldValue.split(GS1_GROUP_SEPARATOR)[0].trim();
      if (ai === '01') gtin = value.slice(0, 14);
      if (ai === '17') expiry = value.slice(0, 6);
      if (ai === '10') lot = value;
    }
  } else {
    for (const segment of raw.split(GS1_GROUP_SEPARATOR)) {
      let cursor = 0;
      while (cursor < segment.length) {
        const ai = segment.slice(cursor, cursor + 2);
        if (ai === '01') {
          gtin = segment.slice(cursor + 2, cursor + 16);
          cursor += 16;
        } else if (ai === '17') {
          expiry = segment.slice(cursor + 2, cursor + 8);
          cursor += 8;
        } else if (ai === '10') {
          lot = segment.slice(cursor + 2).trim();
          break;
        } else {
          break;
        }
      }
    }
  }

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

  host.querySelectorAll('.btn-resolve-batch-quar').forEach((btn) => {
    btn.addEventListener('click', () => {
      const batch = batches.find((b) => b.id === Number(btn.dataset.batchId));
      if (batch) openResolveBatchQuarantineModal(batch, refreshFn);
    });
  });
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

                return `
                  <div class="cold-box-card ${isDanger ? 'danger' : isQuar ? 'quarantined' : ''}">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                      <div>
                        <strong>${escapeHtml(box.box_code)}</strong>
                        <div class="stat-hint">${escapeHtml(box.label)}</div>
                      </div>
                      <div class="box-temp-big">${formatTemp(box.current_temp_c)}</div>
                    </div>
                    <div class="stat-hint">${escapeHtml(box.route_label)}</div>
                    <div class="stat-hint">Batas aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</div>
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
        document.getElementById('pairingBatchList').innerHTML = `
          <strong>Batch muatan terikat</strong>
          ${items.length > 0
            ? `<ul>${items.map((item) => `<li><span class="batch-code">${escapeHtml(item.batch_code)}</span> — ${escapeHtml(item.vaccine_name)} (${formatDoses(item.quantity_doses)})</li>`).join('')}</ul>`
            : '<p class="stat-hint">Kotak ini tidak memiliki batch aktif.</p>'
          }
        `;
      }

      function updateSelectedSensor(sensorId) {
        const normalizedId = String(sensorId || '').trim().toUpperCase();
        const sensor = sensorById.get(normalizedId);
        if (sensor) {
          sensorSelect.value = sensor.sensor_id;
          sensorScan.value = sensor.sensor_id;
          const signalLevel = sensor.signal_dbm >= -60 ? 'Sangat kuat' : sensor.signal_dbm >= -70 ? 'Kuat' : sensor.signal_dbm >= -80 ? 'Cukup' : 'Lemah';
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

function renderSignalBars(signalDbm) {
  const bars = Number(signalDbm) >= -60 ? 4 : Number(signalDbm) >= -70 ? 3 : Number(signalDbm) >= -80 ? 2 : 1;
  return `
    <svg class="sensor-signal-bars" viewBox="0 0 32 20" role="img" aria-label="Kekuatan sinyal ${bars} dari 4">
      ${[0, 1, 2, 3].map((index) => `<rect x="${index * 8}" y="${16 - (index + 1) * 4}" width="5" height="${(index + 1) * 4}" rx="1" class="${index < bars ? 'is-active' : ''}"></rect>`).join('')}
    </svg>
  `;
}

async function openPackDispatchWizard(orderId, refreshFn) {
  try {
    const [res, shipsRes] = await Promise.all([
      apiRequest(`/requisitions/${orderId}/fefo-preview`, { method: 'POST' }),
      apiRequest('/shipments').catch(() => ({ data: [] }))
    ]);
    const plan = res.data;
    const existingShipments = shipsRes?.data || [];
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
    const hasIncompatibleItems = tempBands.length > 1;

    function isBoxCompatibleWithRange(box, minT, maxT) {
      if (Number(box.active_item_count || 0) === 0) return true;
      const nextMin = Math.max(Number(box.min_safe_temp_c ?? 2), minT);
      const nextMax = Math.min(Number(box.max_safe_temp_c ?? 8), maxT);
      return nextMin <= nextMax;
    }

    const bandsSorted = tempBands
      .map((band) => ({
        band,
        compatible: availableBoxes.filter((b) => isBoxCompatibleWithRange(b, band.min, band.max))
      }))
      .sort((a, b) => a.compatible.length - b.compatible.length);

    const usedBoxIds = new Set();
    const defaultBoxByAllocIdx = new Map();
    const emptyAvailableBoxes = availableBoxes.filter((b) => Number(b.active_item_count || 0) === 0);
    let needsNewBox = emptyAvailableBoxes.length === 0;

    for (const entry of bandsSorted) {
      const candidate = entry.compatible.find(
        (b) => !usedBoxIds.has(b.id) && Number(b.active_item_count || 0) === 0
      );

      if (!candidate) {
        needsNewBox = true;
      }
      const preferred =
        candidate ||
        emptyAvailableBoxes.find((b) => !usedBoxIds.has(b.id)) ||
        emptyAvailableBoxes[0] ||
        availableBoxes[0];
      if (preferred) {
        usedBoxIds.add(preferred.id);
        for (const idx of entry.band.allocIndices) {
          defaultBoxByAllocIdx.set(idx, preferred.id);
        }
      }
    }

    const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    const defaultDepartureLocal = nowLocal.toISOString().slice(0, 16);
    const todayPlus1 = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const allFacilities = state.catalog.facilities || [];
    const primaryFacility = allFacilities.find((f) => Number(f.id) === Number(plan.facility_id));
    const initialRouteStops = [
      {
        facility_id: Number(plan.facility_id) || primaryFacility?.id || null,
        stop_label: plan.facility_name || primaryFacility?.name || 'Puskesmas Tujuan Utama',
        isPrimary: true
      }
    ].filter((s) => s.facility_id);
    const defaultRouteName = `${plan.warehouse_name || 'Gudang Farmasi'} → ${plan.facility_name || primaryFacility?.name || 'Puskesmas'}`;
    const assignedCourier = pickUniqueCourierAssignment(existingShipments, {
      type: 'gudang',
      warehouseId: plan.warehouse_id
    });
    const { usedCouriers, usedPlates } = getUsedFleetSets(existingShipments);
    const skippedQuarCodes = plan.plan_items.flatMap((pi) => (pi.quarantined_skipped || []).map((qb) => qb.batch_code));
    const skippedExpCodes = plan.plan_items.flatMap((pi) => (pi.expired_skipped || []).map((eb) => eb.batch_code));
    const skippedNoticeParts = [];
    if (skippedQuarCodes.length > 0) {
      skippedNoticeParts.push(`Batch terkarantina dilewati: ${skippedQuarCodes.join(', ')}`);
    }
    if (skippedExpCodes.length > 0) {
      skippedNoticeParts.push(`Batch kedaluwarsa dilewati: ${skippedExpCodes.join(', ')}`);
    }

    openModal({
      title: `Kemas & Kirim Pesanan ${plan.order_number}`,
      bodyHtml: `
        <div class="inline-alert info">
          <strong>Langkah 1: Pilihan Batch Otomatis (Kedaluwarsa Terdekat Didahulukan)</strong><br/>
          Vaksin dengan tanggal kedaluwarsa paling dekat sudah dipilihkan otomatis, dan batch terkarantina maupun kedaluwarsa dilewati.
          ${skippedNoticeParts.length > 0 ? `<div style="margin-top:4px;">${escapeHtml(skippedNoticeParts.join(' • '))}</div>` : ''}
        </div>

        ${hasIncompatibleItems || needsNewBox
          ? `
            <div class="inline-alert danger" id="packMixedTempWarning">
              ${hasIncompatibleItems
                ? '<strong>Perhatian Suhu Berbeda:</strong> Pesanan ini memuat vaksin dengan batas suhu penyimpanan yang berbeda. Masukkan ke kotak pendingin yang terpisah sesuai suhu aman masing-masing vaksin.'
                : '<strong>Kotak Pendingin yang Cocok Belum Tersedia:</strong> Kotak yang ada di gudang saat ini sudah terisi vaksin dengan batas suhu berbeda.'
              }
              ${needsNewBox
                ? `
                  <div style="margin-top:8px;">
                    <button type="button" id="packQuickAddBoxBtn" class="btn btn-secondary">
                      + Tambah Kotak Pendingin Transit Baru
                    </button>
                  </div>
                `
                : ''
              }
            </div>
          `
          : ''
        }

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
              ${flatAllocations
                .map((a, idx) => {
                  const selectedBoxId = defaultBoxByAllocIdx.get(idx) ?? availableBoxes[0].id;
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
                            const boxStatusText = hasItems
                              ? `(terisi ${b.active_item_count} item — gunakan kotak kosong)`
                              : '(kosong)';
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
          <strong>Langkah 2:</strong> Anda dapat memasukkan lebih dari satu jenis vaksin ke dalam satu kotak pendingin selama suhu aman penyimpanannya sama.
        </p>

        <div class="inline-alert info" style="margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong>Langkah 3: Jadwal Pengiriman, Ketahanan Pendingin &amp; Penugasan Armada</strong>
            ${plan.scheduled_shipment
              ? `<div style="margin-top:4px;">Menggunakan jadwal armada dari Dinas Kesehatan (<strong>${escapeHtml(plan.scheduled_shipment.fleet_name || 'Armada Terjadwal')}</strong> &bull; ${escapeHtml(plan.scheduled_shipment.shipment_code)}).</div>`
              : '<div class="stat-hint" style="margin-top:2px;">Otomatis memilih pengantar dan pelat kendaraan unik serta memeriksa batas jam ketahanan pendingin.</div>'
            }
          </div>
          <button type="button" id="packNextCourierBtn" class="btn btn-secondary">Ganti Armada</button>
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
            <label for="packScheduledDeparture" class="form-label">Jadwal Keberangkatan</label>
            <input type="datetime-local" id="packScheduledDeparture" class="form-control" value="${defaultDepartureLocal}" required />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="packEtaDate" class="form-label">Perkiraan Tanggal Tiba</label>
            <input type="date" id="packEtaDate" class="form-control" value="${escapeHtml(plan.scheduled_shipment?.eta_date || todayPlus1)}" required />
          </div>
          <div class="form-group">
            <label for="packCoolingHoldHours" class="form-label">Batas Ketahanan Pendingin (Jam)</label>
            <select id="packCoolingHoldHours" class="form-control">
              <option value="24">24 jam (Jarak Dekat Dalam Kota)</option>
              <option value="48" selected>48 jam (Standar Kotak Pendingin)</option>
              <option value="72">72 jam (Rute Regional Jarak Menengah)</option>
              <option value="96">96 jam (Kotak Pendingin Jarak Jauh)</option>
            </select>
          </div>
        </div>
        <div id="packCoolingHoldAlert" class="inline-alert info"></div>
        <div class="form-group">
          <label for="packRouteName" class="form-label">Nama Rute Logistik</label>
          <input type="text" id="packRouteName" class="form-control" value="${escapeHtml(defaultRouteName)}" />
        </div>
        <div class="form-group">
          <label class="form-label">Langkah 4: Urutan Tujuan Pengantaran (Rute Multi-Titik)</label>
          <div id="packRouteStopsList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px;"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <select id="packExtraStopSelect" class="form-control" style="flex:1;min-width:200px;">
              <option value="">-- Pilih Puskesmas tambahan dalam rute --</option>
              ${allFacilities
                .map((f) => `<option value="${f.id}">${escapeHtml(f.name)} (${escapeHtml(f.region_name || '')})</option>`)
                .join('')}
            </select>
            <button type="button" id="packAddStopBtn" class="btn btn-secondary">+ Tambah Titik Tujuan</button>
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
            grouped.get(boxId).push(flatAllocations[idx]);
          });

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

          if (conflicts.length > 0) {
            compatBanner.className = 'inline-alert danger';
            compatBanner.textContent = `Kotak ${conflicts.join(', ')} mencampur vaksin dengan suhu penyimpanan yang tidak cocok. Pindahkan ke kotak lain yang terpisah.`;
            if (submitBtn) submitBtn.disabled = true;
          } else if (hasIncompatibleItems) {
            compatBanner.className = 'inline-alert sukses';
            compatBanner.textContent = `Pembagian kotak sesuai: ${grouped.size} kotak pendingin terpisah siap digunakan.`;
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
        const virtualUsedList = [...existingShipments];

        const updateFleetDupWarn = () => {
          if (!dupWarnEl) return;
          const curName = (courierInp?.value || '').trim().toLowerCase();
          const curPlate = (plateInp?.value || '').trim().toUpperCase();
          const dupReasons = [];
          if (curName && usedCouriers.has(curName)) dupReasons.push('Nama pengantar sudah dipakai di pengiriman lain');
          if (curPlate && usedPlates.has(curPlate)) dupReasons.push(`Pelat ${curPlate} sudah dipakai di pengiriman lain`);
          if (dupReasons.length > 0) {
            dupWarnEl.classList.remove('hidden');
            dupWarnEl.textContent = `Peringatan: ${dupReasons.join(' & ')}. Klik "Ganti Armada" agar tetap unik.`;
          } else {
            dupWarnEl.classList.add('hidden');
            dupWarnEl.textContent = '';
          }
        };
        courierInp?.addEventListener('input', updateFleetDupWarn);
        plateInp?.addEventListener('input', updateFleetDupWarn);
        updateFleetDupWarn();

        document.getElementById('packNextCourierBtn')?.addEventListener('click', () => {
          if (courierInp?.value.trim() || plateInp?.value.trim()) {
            virtualUsedList.push({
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

        const routeStopsState = [...initialRouteStops];
        const stopsListEl = document.getElementById('packRouteStopsList');
        const holdAlertEl = document.getElementById('packCoolingHoldAlert');
        const depInp = document.getElementById('packScheduledDeparture');
        const etaInp = document.getElementById('packEtaDate');
        const holdSel = document.getElementById('packCoolingHoldHours');
        const routeNameInp = document.getElementById('packRouteName');

        function renderRouteStopsList() {
          if (!stopsListEl) return;
          stopsListEl.innerHTML = routeStopsState
            .map(
              (stop, idx) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;">
                <div>
                  <strong>Titik ${idx + 1}: ${escapeHtml(stop.stop_label)}</strong>
                  ${stop.isPrimary ? '<span class="badge badge-info" style="margin-left:6px;">Tujuan Pesanan</span>' : ''}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary pack-stop-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>Naik</button>
                  <button type="button" class="btn btn-secondary pack-stop-down" data-idx="${idx}" ${idx === routeStopsState.length - 1 ? 'disabled' : ''}>Turun</button>
                  ${!stop.isPrimary ? `<button type="button" class="btn btn-danger pack-stop-remove" data-idx="${idx}">Hapus</button>` : ''}
                </div>
              </div>
            `
            )
            .join('');

          stopsListEl.querySelectorAll('.pack-stop-up').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.dataset.idx);
              if (idx > 0) {
                [routeStopsState[idx - 1], routeStopsState[idx]] = [routeStopsState[idx], routeStopsState[idx - 1]];
                renderRouteStopsList();
              }
            });
          });
          stopsListEl.querySelectorAll('.pack-stop-down').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.dataset.idx);
              if (idx < routeStopsState.length - 1) {
                [routeStopsState[idx + 1], routeStopsState[idx]] = [routeStopsState[idx], routeStopsState[idx + 1]];
                renderRouteStopsList();
              }
            });
          });
          stopsListEl.querySelectorAll('.pack-stop-remove').forEach((btn) => {
            btn.addEventListener('click', () => {
              const idx = Number(btn.dataset.idx);
              routeStopsState.splice(idx, 1);
              renderRouteStopsList();
            });
          });
        }

        function updateCoolingHoldCheck() {
          if (!holdAlertEl) return;
          const depVal = depInp?.value;
          const etaVal = etaInp?.value;
          const holdHrs = Number(holdSel?.value || 48);
          if (!depVal || !etaVal) {
            holdAlertEl.className = 'inline-alert info';
            holdAlertEl.textContent = `Ketahanan pendingin disetel ${holdHrs} jam.`;
            return;
          }
          const startMs = new Date(depVal).getTime();
          const endMs = new Date(`${etaVal}T18:00:00`).getTime();
          const diffHours = Math.round((endMs - startMs) / 3600000);
          if (diffHours < 1) {
            holdAlertEl.className = 'inline-alert danger';
            holdAlertEl.textContent = 'Perkiraan tanggal tiba harus setelah jadwal keberangkatan armada.';
          } else if (diffHours > holdHrs) {
            holdAlertEl.className = 'inline-alert danger';
            holdAlertEl.textContent = `Peringatan: Perkiraan durasi perjalanan (${diffHours} jam) melebihi batas ketahanan pendingin (${holdHrs} jam).`;
          } else {
            holdAlertEl.className = 'inline-alert sukses';
            holdAlertEl.textContent = `Ketahanan Pendingin Aman: Estimasi perjalanan ${diffHours} jam dari batas ${holdHrs} jam.`;
          }
        }

        renderRouteStopsList();
        updateCoolingHoldCheck();
        depInp?.addEventListener('change', updateCoolingHoldCheck);
        etaInp?.addEventListener('change', updateCoolingHoldCheck);
        holdSel?.addEventListener('change', updateCoolingHoldCheck);

        document.getElementById('packAddStopBtn')?.addEventListener('click', () => {
          const sel = document.getElementById('packExtraStopSelect');
          const facId = Number(sel?.value || 0);
          if (!facId) return;
          if (routeStopsState.some((s) => Number(s.facility_id) === facId)) {
            showToast('Titik Sudah Ada', 'Puskesmas tersebut sudah masuk dalam urutan rute.', 'peringatan');
            return;
          }
          const fac = allFacilities.find((f) => Number(f.id) === facId);
          if (fac) {
            routeStopsState.push({ facility_id: fac.id, stop_label: fac.name, isPrimary: false });
            renderRouteStopsList();
            if (routeNameInp) {
              routeNameInp.value = `${plan.warehouse_name || 'Gudang'} → ${routeStopsState.map((s) => s.stop_label).join(' → ')}`;
            }
          }
          if (sel) sel.value = '';
        });

        document.getElementById('packCancelBtn')?.addEventListener('click', closeModal);
        document.getElementById('packSubmitBtn')?.addEventListener('click', async () => {
          const courierName = document.getElementById('packCourierName').value.trim();
          const vehiclePlate = document.getElementById('packVehiclePlate').value.trim();
          const driverPhone = document.getElementById('packDriverPhone').value.trim();
          const etaDate = document.getElementById('packEtaDate').value;
          const scheduledDeparture = document.getElementById('packScheduledDeparture')?.value;
          const coolingHoldHours = Number(document.getElementById('packCoolingHoldHours')?.value || 48);
          const routeName = document.getElementById('packRouteName')?.value.trim() || undefined;
          if (!courierName || !vehiclePlate || !driverPhone || !etaDate) {
            showToast('Data Pengantar Belum Lengkap', 'Mohon lengkapi nama pengantar, pelat nomor, nomor telepon, dan tanggal tiba.', 'peringatan');
            return;
          }

          const boxMap = new Map();
          document.querySelectorAll('.pack-box-select').forEach((sel) => {
            const idx = Number(sel.dataset.allocIdx);
            const boxId = Number(sel.value);
            const alloc = flatAllocations[idx];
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
            scheduled_departure_at: scheduledDeparture ? scheduledDeparture.replace('T', ' ') : undefined,
            cooling_hold_hours: coolingHoldHours,
            enforce_hold_limit: true,
            route_name: routeName,
            route_stops: routeStopsState.map((s, idx) => ({
              stop_order: idx + 1,
              facility_id: s.facility_id,
              stop_label: s.stop_label
            })),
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
              } catch (_) {}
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

      const startCamera = async () => {
        const session = ++cameraSession;
        const Detector = window.BarcodeDetector;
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
          if (typeof Detector === 'function') {
            const availableFormats =
              typeof Detector.getSupportedFormats === 'function'
                ? await Detector.getSupportedFormats()
                : ['code_128', 'data_matrix', 'qr_code'];
            const formats = availableFormats.filter((format) =>
              ['code_128', 'data_matrix', 'qr_code', 'ean_13', 'ean_8'].includes(format)
            );
            barcodeDetector = formats.length > 0 ? new Detector({ formats }) : null;
          }

          if (barcodeDetector) {
            const stream = await getCameraStream();
            if (session !== cameraSession || !scanPanel?.isConnected || scanPanel.classList.contains('hidden')) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }

            scannerStream = stream;
            scanVideo.playsInline = true;
            scanVideo.muted = true;
            scanVideo.srcObject = stream;
            await scanVideo.play();
            scanVideo.classList.remove('hidden');
            scannerActive = true;
            setScanStatus('Arahkan kamera ke barcode kemasan.');
            scanCameraFrame();
            return;
          }

          let Html5QrcodeCtor = null;
          try {
            Html5QrcodeCtor = await loadHtml5QrcodeLibrary();
          } catch (_) {
            Html5QrcodeCtor = null;
          }
          if (session !== cameraSession || !scanPanel?.isConnected || scanPanel.classList.contains('hidden')) {
            return;
          }

          if (Html5QrcodeCtor && scanFallback) {
            if (!restorePlayGuard && typeof HTMLMediaElement !== 'undefined') {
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
              restorePlayGuard = () => {
                if (HTMLMediaElement.prototype.play === guardedPlay) {
                  HTMLMediaElement.prototype.play = originalPlay;
                }
              };
            }
            const supportedEnum = window.Html5QrcodeSupportedFormats;
            const formatsToSupport = supportedEnum
              ? ['QR_CODE', 'CODE_128', 'DATA_MATRIX', 'EAN_13', 'EAN_8']
                  .map((key) => supportedEnum[key])
                  .filter((val) => val !== undefined)
              : undefined;
            const scanner = new Html5QrcodeCtor('inbBarcodeFallbackReader', {
              verbose: false,
              formatsToSupport,
              useBarCodeDetectorIfSupported: false
            });
            html5Scanner = scanner;
            scanFallback.classList.remove('hidden');
            const scanConfig = { fps: 10 };
            const onDecode = (decodedText) => {
              if (session !== cameraSession) return;
              applyBarcode(decodedText);
            };
            let fallbackStarted = false;
            try {
              await scanner.start({ facingMode: 'environment' }, scanConfig, onDecode, () => {});
              fallbackStarted = true;
            } catch (primaryErr) {
              const errName = primaryErr?.name || '';
              if (errName === 'NotAllowedError' || errName === 'SecurityError') {
                throw primaryErr;
              }
              const cameras = typeof Html5QrcodeCtor.getCameras === 'function' ? await Html5QrcodeCtor.getCameras().catch(() => []) : [];
              if (session !== cameraSession || !scanPanel?.isConnected || scanPanel.classList.contains('hidden')) {
                await Promise.resolve(scanner.stop()).catch(() => {});
                return;
              }
              try {
                if (cameras.length > 0) {
                  await scanner.start(cameras[0].id, scanConfig, onDecode, () => {});
                } else {
                  await scanner.start({ facingMode: 'user' }, scanConfig, onDecode, () => {});
                }
                fallbackStarted = true;
              } catch (secondaryErr) {
                const secName = secondaryErr?.name || '';
                const secMsg = String(secondaryErr?.message || secondaryErr || '');
                if (
                  secName === 'NotAllowedError' ||
                  secName === 'NotFoundError' ||
                  secName === 'NotReadableError' ||
                  secName === 'SecurityError' ||
                  /NotAllowedError|NotFoundError|NotReadableError|SecurityError/i.test(secMsg)
                ) {
                  throw secondaryErr;
                }
              }
            }
            if (session !== cameraSession || !scanPanel?.isConnected || scanPanel.classList.contains('hidden')) {
              stopCamera();
              return;
            }
            if (fallbackStarted) {
              setScanStatus('Arahkan kamera ke barcode kemasan.');
              return;
            }
            html5Scanner = null;
            scanFallback.classList.add('hidden');
            scanFallback.innerHTML = '';
          }

          const stream = await getCameraStream();
          if (session !== cameraSession || !scanPanel?.isConnected || scanPanel.classList.contains('hidden')) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }

          scannerStream = stream;
          scanVideo.playsInline = true;
          scanVideo.muted = true;
          scanVideo.srcObject = stream;
          await scanVideo.play();
          scanVideo.classList.remove('hidden');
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
        } catch (err) {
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
        const payload = {
          box_code: document.getElementById('newBoxCode').value.trim(),
          label: document.getElementById('newBoxLabel').value.trim(),
          box_category: 'transit_puskesmas',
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

function openDirectPackBoxModal(box, allBatches, refreshFn) {
  const todayIso = getTodayIso();
  const eligible = allBatches.filter(
    (b) =>
      b.warehouse_id === box.warehouse_id &&
      b.status === 'tersedia' &&
      b.available_quantity > 0 &&
      (!b.expiry_date || b.expiry_date >= todayIso)
  );

  openModal({
    title: `Isi Vaksin ke ${box.box_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Anda dapat memilih lebih dari satu vaksin untuk dimasukkan ke kotak yang sama selama batas suhu amannya cocok.
        Saat ini kotak memiliki batas aman ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}.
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
        const checkedBatches = Array.from(document.querySelectorAll('.direct-pack-check:checked'))
          .map((chk) => batchById.get(Number(chk.dataset.batchId)))
          .filter(Boolean);

        if (checkedBatches.length === 0) {
          compatBanner.className = 'inline-alert info hidden';
          compatBanner.textContent = '';
          if (saveBtn) saveBtn.disabled = false;
          return;
        }

        const ranges = [
          ...(box.items || []).map((i) => ({ min: Number(i.min_temp_c), max: Number(i.max_temp_c) })),
          ...checkedBatches.map((b) => ({ min: Number(b.min_temp_c), max: Number(b.max_temp_c) }))
        ];
        const effMin = Math.max(...ranges.map((r) => r.min));
        const effMax = Math.min(...ranges.map((r) => r.max));
        if (effMin > effMax) {
          compatBanner.className = 'inline-alert danger';
          compatBanner.textContent =
            'Pilihan vaksin mencampur suhu penyimpanan yang tidak cocok. Pisahkan ke kotak pendingin yang berbeda.';
          if (saveBtn) saveBtn.disabled = true;
        } else {
          compatBanner.className = 'inline-alert sukses';
          compatBanner.textContent = `Kecocokan suhu terpenuhi: rentang aman kotak ${formatTemp(effMin)} s.d. ${formatTemp(effMax)}.`;
          if (saveBtn) saveBtn.disabled = false;
        }
      }

      document.querySelectorAll('.direct-pack-check').forEach((chk) => {
        chk.addEventListener('change', updateDirectPackCompat);
      });

      document.getElementById('dpCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('dpSaveBtn')?.addEventListener('click', async () => {
        const items = [];
        for (const chk of document.querySelectorAll('.direct-pack-check:checked')) {
          const batchId = Number(chk.dataset.batchId);
          const batch = batchById.get(batchId);
          const qtyEl = document.querySelector(`.direct-pack-qty[data-batch-id="${batchId}"]`);
          const qty = parseInt(qtyEl?.value || '0', 10);
          if (!Number.isInteger(qty) || qty <= 0) {
            showToast('Jumlah Tidak Sesuai', `Masukkan jumlah dosis (> 0) untuk batch ${batch?.batch_code || ''}.`, 'peringatan');
            return;
          }
          if (batch && qty > batch.available_quantity) {
            showToast('Jumlah Melebihi Stok', `Batch ${batch.batch_code} hanya memiliki ${formatDoses(batch.available_quantity)}.`, 'peringatan');
            return;
          }
          items.push({ batch_id: batchId, quantity_doses: qty });
        }
        if (items.length === 0) {
          showToast('Pilih Vaksin', 'Centang minimal satu batch vaksin.', 'peringatan');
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
