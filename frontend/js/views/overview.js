import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, formatDoses, formatTemp, getBoxHealthBadge } from '../copy.js';

export async function renderOverviewView(container, navigateFn) {
  container.innerHTML = '<div class="empty-state">Memuat ringkasan wilayah provinsi...</div>';

  try {
    const res = await apiRequest('/overview');
    const { summary, warehouses, boxes } = res.data;
    const q = state.searchQuery.trim().toLowerCase();
    const filteredBoxes = (boxes || []).filter((b) => {
      if (!q) return true;
      const itemsArr = (b.items && b.items.length > 0) ? b.items : (b.all_items || []);
      const items = itemsArr.map((i) => `${i.vaccine_name} ${i.batch_code || ''}`).join(' ');
      return `${b.box_code} ${b.label} ${b.route_label} ${items}`.toLowerCase().includes(q);
    });

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Ringkasan Wilayah Provinsi Jawa Timur</h2>
          <p class="section-subtitle">Pantauan stok gudang farmasi, pesanan berjalan, dan kesehatan kotak pendingin</p>
        </div>
        <div class="section-actions">
          <button type="button" id="ovGoProcurementBtn" class="btn btn-primary">Buat Pesanan ke Pabrik</button>
          <button type="button" id="ovGoTempBtn" class="btn btn-secondary">Pantau Suhu Kotak</button>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Stok Vaksin Provinsi</div>
          <div class="stat-value">${Number(summary.total_available_doses || 0).toLocaleString('id-ID')}</div>
          <div class="stat-hint">Dosis siap pakai di seluruh gudang</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pesanan Menunggu Persetujuan</div>
          <div class="stat-value">${summary.pending_requisitions || 0}</div>
          <div class="stat-hint">Permintaan dari Puskesmas</div>
        </div>
        <div class="stat-card ${(summary.active_alarms || 0) > 0 ? 'danger' : ''}">
          <div class="stat-label">Kotak Pendingin Bermasalah</div>
          <div class="stat-value">${summary.active_alarms || 0}</div>
          <div class="stat-hint">Perlu penanganan segera</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Batch Terkarantina</div>
          <div class="stat-value">${summary.quarantined_batches || 0}</div>
          <div class="stat-hint">Diblokir dari pengiriman</div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Kesiapan Gudang Farmasi Wilayah</h3>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Gudang &amp; Wilayah</th>
                <th>Stok &amp; Ruang Pendingin</th>
                <th>Batch Aktif</th>
                <th>Pesanan Siap Dikemas</th>
                <th>Kotak Bermasalah</th>
              </tr>
            </thead>
            <tbody>
              ${(warehouses || [])
                .map((w) => {
                  const usedDoses = Number(w.used_doses ?? w.available_doses ?? 0);
                  const reservedDoses = Number(w.reserved_doses ?? 0);
                  const capDoses = Number(w.capacity_doses ?? 0);
                  const remainingDoses = Number(
                    w.remaining_capacity_doses ?? Math.max(0, capDoses - usedDoses - reservedDoses)
                  );
                  const occPct = Number(
                    w.occupancy_pct ?? (capDoses > 0 ? Math.min(100, Math.round(((usedDoses + reservedDoses) / capDoses) * 100)) : 0)
                  );
                  return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(w.name)}</strong>
                      <div class="stat-hint">${escapeHtml(w.region_name)} (${escapeHtml(w.code)})</div>
                    </td>
                    <td>
                      <strong>${formatDoses(w.available_doses)}</strong>
                      <div class="stat-hint">Ruang Pendingin: ${(usedDoses + reservedDoses).toLocaleString('id-ID')} / ${capDoses.toLocaleString('id-ID')} dosis (${occPct}%)</div>
                      <div class="stat-hint">Terpesan: ${formatDoses(reservedDoses)} • Sisa: ${formatDoses(remainingDoses)}</div>
                    </td>
                    <td>${w.active_batches} batch</td>
                    <td>${w.ready_to_pack_orders} pesanan</td>
                    <td>
                      <span class="badge ${w.troubled_boxes > 0 ? 'badge-danger' : 'badge-safe'}">
                        ${w.troubled_boxes > 0 ? `${w.troubled_boxes} kotak bermasalah` : 'Semua aman'}
                      </span>
                    </td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Ringkasan Kotak Pendingin Aktif (${filteredBoxes.length})</h3>
        <div class="box-cards-grid">
          ${filteredBoxes
            .map((box) => {
              const badge = getBoxHealthBadge(box);
              const isDanger = badge.badge === 'badge-danger';
              const isQuar = box.health_status === 'terkarantina';
              let cardStateClass = '';
              if (isDanger) cardStateClass = 'danger';
              else if (isQuar) cardStateClass = 'quarantined';
              const displayItems = (box.items && box.items.length > 0) ? box.items : (box.all_items || []);
              const itemsText =
                displayItems.length > 0
                  ? displayItems
                      .map((i) => `${i.vaccine_name} (${formatDoses(i.quantity_doses)})${i.status === 'terkarantina' ? ' (Terkarantina)' : ''}`)
                      .join(', ')
                  : 'Kotak kosong';
              return `
                <div class="cold-box-card ${cardStateClass}">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                    <div>
                      <strong>${escapeHtml(box.box_code)}</strong>
                      <div class="stat-hint">${escapeHtml(box.route_label)}</div>
                    </div>
                    <div class="box-temp-big">${formatTemp(box.current_temp_c)}</div>
                  </div>
                  <div class="stat-hint">Isi: ${escapeHtml(itemsText)}</div>
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <span class="stat-hint">Aman: ${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}</span>
                    <span class="badge ${badge.badge}">${badge.label}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    document.getElementById('ovGoProcurementBtn')?.addEventListener('click', () => navigateFn('procurement'));
    document.getElementById('ovGoTempBtn')?.addEventListener('click', () => navigateFn('temperature'));
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}
