import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatDoses, getTodayIso } from '../copy.js';

let activeLocationKey = null;
let stockDashboardRenderSeq = 0;

export async function collectStokData(location) {
  const query = new URLSearchParams({
    location_type: location.type,
    location_id: String(location.id)
  });
  const response = await apiRequest(`/stock-dashboard?${query.toString()}`);
  return response.data;
}

function getLocationOptions() {
  const warehouses = state.catalog.warehouses || [];
  const facilities = state.catalog.facilities || [];

  if (state.user?.role === 'dinkes') {
    return [
      { id: 'all', type: 'warehouse', name: 'Semua Gudang', region_name: '' },
      ...warehouses.map((warehouse) => ({ ...warehouse, type: 'warehouse' })),
      ...facilities.map((facility) => ({ ...facility, type: 'facility' }))
    ];
  }

  if (state.user?.role === 'gudang') {
    const warehouse = warehouses.find((item) => item.id === state.user.warehouse_id);
    return warehouse ? [{ ...warehouse, type: 'warehouse' }] : [];
  }

  if (state.user?.role === 'puskesmas') {
    const facility = facilities.find((item) => item.id === state.user.facility_id);
    return facility ? [{ ...facility, type: 'facility' }] : [];
  }

  return [];
}

function getLocationKey(location) {
  return `${location.type}:${location.id}`;
}

function getDefaultLocation(options) {
  return (
    options.find((option) => getLocationKey(option) === activeLocationKey) ||
    options[0] ||
    null
  );
}

function getStockCategory(batch) {
  if (batch.status === 'terkarantina') return 'quarantined';
  if (batch.status === 'kedaluwarsa' || batch.status === 'rusak') return 'critical';

  const expiry = String(batch.expiry_date || '');
  const today = getTodayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return 'watch';

  const expiryTime = Date.parse(`${expiry}T00:00:00Z`);
  const todayTime = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(expiryTime) || !Number.isFinite(todayTime)) return 'watch';
  const daysUntilExpiry = Math.floor(
    (expiryTime - todayTime) / 86400000
  );
  if (daysUntilExpiry <= 30) return 'critical';
  if (daysUntilExpiry <= 90) return 'near';
  if (daysUntilExpiry <= 180) return 'watch';
  return 'safe';
}

function sumDoses(batches, category) {
  return batches.reduce((total, batch) => {
    if (getStockCategory(batch) !== category) return total;
    return total + Math.max(0, Number(batch.quantity_doses) || 0);
  }, 0);
}

function renderVaccineBreakdown(batches) {
  const vaccines = new Map();
  for (const batch of batches) {
    const entry = vaccines.get(batch.vaccine_id) || {
      name: batch.vaccine_name,
      safe: 0,
      watch: 0,
      near: 0,
      critical: 0,
      quarantined: 0
    };
    entry[getStockCategory(batch)] += Math.max(0, Number(batch.quantity_doses) || 0);
    vaccines.set(batch.vaccine_id, entry);
  }

  if (vaccines.size === 0) {
    return '<div class="empty-state">Belum ada data stok untuk lokasi ini.</div>';
  }

  return [...vaccines.values()]
    .map((vaccine) => {
      const total = vaccine.safe + vaccine.watch + vaccine.near + vaccine.critical + vaccine.quarantined;
      const segments = [
        ['safe', 'Stok aman'],
        ['watch', 'Perlu perhatian'],
        ['near', 'Mendekati kedaluwarsa'],
        ['critical', 'Kritis'],
        ['quarantined', 'Karantina']
      ]
        .map(([category, label]) => {
          const value = vaccine[category];
          if (!value || !total) return '';
          const width = (value / total) * 100;
          return `<span class="stock-bar-segment ${category}" style="width:${width}%" title="${escapeHtml(label)}: ${formatDoses(value)}"></span>`;
        })
        .join('');

      return `
        <div class="stock-breakdown-row">
          <div class="stock-breakdown-label">
            <strong>${escapeHtml(vaccine.name)}</strong>
            <span>${formatDoses(total)}</span>
          </div>
          <div class="stock-bar-track" role="img" aria-label="${escapeHtml(vaccine.name)}: ${formatDoses(total)}">
            ${segments}
          </div>
        </div>
      `;
    })
    .join('');
}

function renderStockMetrics(batches) {
  const safeDoses = sumDoses(batches, 'safe');
  const watchDoses = sumDoses(batches, 'watch');
  const nearDoses = sumDoses(batches, 'near');
  const criticalDoses = sumDoses(batches, 'critical');
  const quarantinedCount = batches.filter((batch) => getStockCategory(batch) === 'quarantined').length;
  const metrics = [
    { label: 'Stok Aman', value: formatDoses(safeDoses), note: 'Masa kedaluwarsa lebih dari 6 bulan', tone: 'safe' },
    { label: 'Perlu Perhatian', value: formatDoses(watchDoses), note: 'Masa kedaluwarsa 3 hingga 6 bulan', tone: 'watch' },
    { label: 'Mendekati Expiry', value: formatDoses(nearDoses), note: 'Masa kedaluwarsa hingga 3 bulan', tone: 'near' },
    { label: 'ED ≤ 30 Hari', value: formatDoses(criticalDoses), note: 'Stok kritis atau hampir kedaluwarsa', tone: 'critical' },
    { label: 'Karantina', value: quarantinedCount.toLocaleString('id-ID'), note: 'Batch atau item yang dikarantina', tone: 'quarantined' }
  ];

  return metrics
    .map(
      (metric) => `
        <article class="stock-metric-card ${metric.tone}">
          <div class="stock-metric-label">${metric.label}</div>
          <div class="stock-metric-value">${metric.value}</div>
          <div class="stock-metric-note">${metric.note}</div>
        </article>
      `
    )
    .join('');
}

export async function renderStokDashboard(container, requestedLocationKey = null) {
  const seq = ++stockDashboardRenderSeq;
  const options = getLocationOptions();
  const selectedLocation =
    options.find((option) => getLocationKey(option) === requestedLocationKey) ||
    getDefaultLocation(options);

  container.innerHTML = '<div class="empty-state">Memuat kondisi stok harian...</div>';
  if (!selectedLocation) {
    container.innerHTML = '<div class="inline-alert danger">Lokasi stok untuk akun ini tidak tersedia.</div>';
    return;
  }

  activeLocationKey = getLocationKey(selectedLocation);

  try {
    const data = await collectStokData(selectedLocation);
    if (seq !== stockDashboardRenderSeq || state.activeView !== 'view-stok') return;

    const batches = data.batches || [];
    const locationLabel = [data.location.name, data.location.region_name].filter(Boolean).join(' — ');
    const totalDoses = batches.reduce(
      (total, batch) => total + Math.max(0, Number(batch.quantity_doses) || 0),
      0
    );

    container.innerHTML = `
      <section id="view-stok" class="stock-dashboard">
        <div class="section-header stock-dashboard-header">
          <div>
            <h2 class="section-title">Kondisi Stok Harian &amp; Distribusi</h2>
            <p class="section-subtitle">Ringkasan dosis, masa kedaluwarsa, dan kelayakan vaksin per lokasi.</p>
          </div>
          <label class="stock-location-control" for="stockLocationSelect">
            <span>Lokasi fasilitas</span>
            <select id="stockLocationSelect" class="form-control">
              ${(data.locations || [])
                .map((location) => {
                  const key = getLocationKey(location);
                  const name = [location.name, location.region_name].filter(Boolean).join(' — ');
                  return `<option value="${escapeHtml(key)}" ${key === activeLocationKey ? 'selected' : ''}>${escapeHtml(name)}</option>`;
                })
                .join('')}
            </select>
          </label>
        </div>

        <div class="stock-location-summary">
          <span class="stock-location-name">${escapeHtml(locationLabel)}</span>
          <span>${formatDoses(totalDoses)} tercatat</span>
        </div>

        <div class="stock-metrics-grid">${renderStockMetrics(batches)}</div>

        <section class="card stock-breakdown-card" aria-labelledby="stockBreakdownTitle">
          <div class="stock-breakdown-heading">
            <div>
              <h3 id="stockBreakdownTitle" class="card-title">Breakdown Stok per Jenis Vaksin</h3>
              <p class="stock-section-note">Distribusi dosis dan status kelayakan setiap vaksin.</p>
            </div>
          </div>
          <div class="stock-breakdown-list">${renderVaccineBreakdown(batches)}</div>
          <div class="stock-legend" aria-label="Keterangan status stok">
            <span><i class="safe"></i>Aman (&gt; 6 bulan)</span>
            <span><i class="watch"></i>Perhatian (3–6 bulan)</span>
            <span><i class="near"></i>Mendekati ED (≤ 3 bulan)</span>
            <span><i class="critical"></i>Kritis (≤ 30 hari)</span>
            <span><i class="quarantined"></i>Karantina</span>
          </div>
        </section>
      </section>
    `;

    container.querySelector('#stockLocationSelect')?.addEventListener('change', (event) => {
      renderStokDashboard(container, event.target.value);
    });
  } catch (err) {
    if (seq !== stockDashboardRenderSeq || state.activeView !== 'view-stok') return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}
