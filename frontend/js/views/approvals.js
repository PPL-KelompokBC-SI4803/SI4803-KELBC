import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatDoses,
  formatDateTimeId,
  formatDateId,
  parseStrictIntInput,
  REQUISITION_STATUS_MAP
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { openShipmentScheduleModal } from '../components/shipmentScheduleModal.js';

export async function renderApprovalsView(container) {
  container.innerHTML = '<div class="empty-state">Memuat daftar pesanan Puskesmas...</div>';

  try {
    const [reqRes, ovRes] = await Promise.all([
      apiRequest('/requisitions'),
      apiRequest('/overview')
    ]);
    const orders = reqRes.data || [];
    const summary = ovRes.data?.summary || {};
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = orders.filter((o) => {
      if (!q) return true;
      const stLabel = REQUISITION_STATUS_MAP[o.status]?.label || o.status;
      const urgencyLabel = o.urgency === 'mendesak' ? 'mendesak' : 'biasa';
      const itemsText = (o.items || []).map((i) => `${i.vaccine_name} ${i.need_reason || ''}`).join(' ');
      const hay = `${o.order_number} ${o.facility_name} ${o.region_name} ${o.warehouse_name} ${o.requester_name || ''} ${o.requester_phone || ''} ${o.status} ${stLabel} ${urgencyLabel} ${itemsText}`.toLowerCase();
      return hay.includes(q);
    });

    const pendingOrders = filtered.filter((o) => o.status === 'menunggu_persetujuan');
    const historyOrders = filtered.filter((o) => o.status !== 'menunggu_persetujuan');

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Persetujuan Pesanan Vaksin Puskesmas</h2>
          <p class="section-subtitle">Periksa dan setujui permintaan vaksin dari seluruh Puskesmas di Jawa Timur</p>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Pesanan Puskesmas Menunggu</div>
          <div class="stat-value">${summary.pending_requisitions ?? pendingOrders.length}</div>
          <div class="stat-hint">Perlu keputusan persetujuan Anda</div>
        </div>
        <div class="stat-card ${(summary.active_alarms || 0) > 0 ? 'danger' : ''}">
          <div class="stat-label">Kotak Pendingin Bermasalah</div>
          <div class="stat-value">${summary.active_alarms ?? 0}</div>
          <div class="stat-hint">Suhu di luar batas aman saat ini</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pengiriman Berjalan</div>
          <div class="stat-value">${summary.in_transit_shipments ?? 0}</div>
          <div class="stat-hint">Menuju gudang atau Puskesmas</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pendaftaran Akun Baru</div>
          <div class="stat-value">${summary.pending_users ?? 0}</div>
          <div class="stat-hint">Menunggu verifikasi petugas baru</div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Permintaan Pasokan Faskes Menunggu Persetujuan (${pendingOrders.length})</h3>
        ${pendingOrders.length === 0
          ? '<div class="empty-state">Belum ada pesanan yang menunggu persetujuan saat ini.</div>'
          : renderOrdersTable(pendingOrders, true)
        }
      </div>

      <div class="card">
        <h3 class="card-title">Riwayat &amp; Progres Pesanan (${historyOrders.length})</h3>
        ${historyOrders.length === 0
          ? '<div class="empty-state">Belum ada riwayat pesanan lainnya.</div>'
          : renderOrdersTable(historyOrders, false)
        }
      </div>
    `;

    container.querySelectorAll('.btn-review-order').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = Number(btn.dataset.orderId);
        const order = orders.find((o) => o.id === orderId);
        if (order) openReviewModal(order, () => renderApprovalsView(container));
      });
    });

    container.querySelectorAll('.btn-schedule-order').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = Number(btn.dataset.orderId);
        const order = orders.find((o) => o.id === orderId);
        if (order) {
          openShipmentScheduleModal({
            mode: 'create',
            requisition: order,
            onSaved: () => renderApprovalsView(container)
          });
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function renderOrdersTable(list, isPending) {
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>Nomor Pesanan</th>
            <th>Puskesmas &amp; Wilayah</th>
            <th>Rincian Vaksin</th>
            <th>Prioritas</th>
            <th>Status</th>
            <th>Tindakan</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((o) => {
              const st = REQUISITION_STATUS_MAP[o.status] || { label: o.status, badge: 'badge-neutral' };
              const itemsText = (o.items || [])
                .map((i) => `
                  <div>
                    <strong>${escapeHtml(i.vaccine_name)}</strong> (${formatDoses(i.approved_doses || i.requested_doses)})
                    ${i.need_reason ? `<div class="stat-hint">${escapeHtml(i.need_reason)} • Stok fisik ${formatDoses(i.physical_stock_doses)}</div>` : ''}
                  </div>
                `)
                .join('');
              return `
                <tr>
                  <td>
                    <strong>${escapeHtml(o.order_number)}</strong>
                    <div class="stat-hint">${formatDateTimeId(o.created_at)}</div>
                  </td>
                  <td>
                    <strong>${escapeHtml(o.facility_name)}</strong>
                    <div class="stat-hint">${escapeHtml(o.region_name)} • ${escapeHtml(o.warehouse_name)}</div>
                    ${o.requester_name ? `<div class="stat-hint">Pemohon: ${escapeHtml(o.requester_name)}</div>` : ''}
                    ${o.needed_date ? `<div class="stat-hint">Dibutuhkan: ${escapeHtml(formatDateId(o.needed_date))}</div>` : ''}
                  </td>
                  <td>${itemsText}</td>
                  <td>
                    <span class="badge ${o.urgency === 'mendesak' ? 'badge-danger' : 'badge-neutral'}">
                      ${o.urgency === 'mendesak' ? 'Mendesak' : 'Biasa'}
                    </span>
                  </td>
                  <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                  <td>
                    <div class="row-actions">
                      <button type="button" class="btn ${isPending ? 'btn-primary' : 'btn-secondary'} btn-review-order" data-order-id="${o.id}">
                        ${isPending ? 'Periksa &amp; Setujui' : 'Lihat Rincian'}
                      </button>
                      ${!isPending && o.status === 'disetujui_dinkes' && !o.shipment
                        ? `<button type="button" class="btn btn-primary btn-schedule-order" data-order-id="${o.id}">Jadwalkan Armada</button>`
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
  `;
}

function openReviewModal(order, onDone) {
  const isPending = order.status === 'menunggu_persetujuan';
  let rejectSectionHtml = '';
  if (isPending) {
    rejectSectionHtml = `
      <div class="form-group">
        <label for="rejectReasonInput" class="form-label">Alasan Penolakan (Isi hanya jika pesanan ditolak)</label>
        <textarea id="rejectReasonInput" class="form-control" placeholder="Contoh: Stok sedang dialihkan untuk wilayah prioritas..."></textarea>
      </div>
    `;
  } else if (order.rejection_reason) {
    rejectSectionHtml = `<div class="inline-alert danger">Alasan penolakan: ${escapeHtml(order.rejection_reason)}</div>`;
  }

  openModal({
    title: `Rincian Pesanan ${order.order_number}`,
    bodyHtml: `
      <div class="inline-alert info">
        <strong>${escapeHtml(order.facility_name)}</strong> (${escapeHtml(order.region_name)})<br/>
        Gudang Pengirim: ${escapeHtml(order.warehouse_name)}<br/>
        ${order.requester_name ? `Nama Petugas: ${escapeHtml(order.requester_name)}<br/>` : ''}
        ${order.requester_phone ? `Nomor Kontak: ${escapeHtml(order.requester_phone)}<br/>` : ''}
        ${order.needed_date ? `Tanggal Kebutuhan: ${escapeHtml(formatDateId(order.needed_date))}<br/>` : ''}
        Catatan Pemesan: ${escapeHtml(order.notes || 'Tidak ada catatan tambahan')}
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Nama Vaksin</th>
              <th>Sisa Stok Fisik</th>
              <th>Alasan Kebutuhan</th>
              <th>Jumlah Diminta</th>
              <th>${isPending ? 'Jumlah Disetujui (Dosis)' : 'Jumlah Disetujui'}</th>
            </tr>
          </thead>
          <tbody>
            ${(order.items || [])
              .map(
                (item) => `
                <tr>
                  <td><strong>${escapeHtml(item.vaccine_name)}</strong></td>
                  <td>${formatDoses(item.physical_stock_doses || 0)}</td>
                  <td>${escapeHtml(item.need_reason || '-')}</td>
                  <td>${formatDoses(item.requested_doses)}</td>
                  <td>
                    ${isPending
                      ? `<input type="number" class="form-control approved-dose-input" data-item-id="${item.id}" data-requested="${item.requested_doses}" min="1" max="${Math.min(2000, item.requested_doses)}" step="1" value="${Math.min(2000, item.requested_doses)}" />`
                      : formatDoses(item.approved_doses || item.requested_doses)
                    }
                  </td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      </div>
      ${rejectSectionHtml}
    `,
    footerHtml: isPending
      ? `
        <button type="button" id="modalRejectOrderBtn" class="btn btn-danger">Tolak Pesanan</button>
        <button type="button" id="modalApproveOrderBtn" class="btn btn-primary">Setujui Pesanan</button>
      `
      : `<button type="button" id="modalCloseOkBtn" class="btn btn-secondary">Tutup</button>`,
    onMount: () => {
      document.getElementById('modalCloseOkBtn')?.addEventListener('click', closeModal);

      document.getElementById('modalApproveOrderBtn')?.addEventListener('click', async () => {
        const inputs = Array.from(document.querySelectorAll('.approved-dose-input'));
        const approvedItems = [];
        let totalApproved = 0;
        for (const el of inputs) {
          const requestedDoses = Number(el.dataset.requested || 0);
          const approvedDoses = parseStrictIntInput(el.value);
          if (!Number.isInteger(approvedDoses) || approvedDoses <= 0) {
            showToast('Jumlah Tidak Valid', 'Jumlah dosis disetujui harus bilangan bulat lebih dari 0.', 'peringatan');
            return;
          }
          if (approvedDoses > requestedDoses || approvedDoses > 2000) {
            showToast(
              'Melebihi Batas Persetujuan',
              `Jumlah disetujui maksimal ${formatDoses(Math.min(2000, requestedDoses))} sesuai permintaan Puskesmas.`,
              'peringatan'
            );
            return;
          }
          totalApproved += approvedDoses;
          approvedItems.push({ item_id: Number(el.dataset.itemId), approved_doses: approvedDoses });
        }
        if (totalApproved > 5000) {
          showToast('Melebihi Batas Pesanan', 'Total dosis disetujui maksimal 5.000 dosis per pesanan.', 'peringatan');
          return;
        }
        const btn = document.getElementById('modalApproveOrderBtn');
        btn.disabled = true;
        btn.textContent = 'Menyimpan Persetujuan...';
        try {
          const res = await apiRequest(`/requisitions/${order.id}/review`, {
            method: 'PATCH',
            body: JSON.stringify({ decision: 'approve', approved_items: approvedItems })
          });
          closeModal();
          showToast('Pesanan Disetujui', res.message, 'sukses');
          onDone();
        } catch (err) {
          showToast('Gagal Menyetujui', err.message, 'bahaya');
          btn.disabled = false;
          btn.textContent = 'Setujui Pesanan';
        }
      });

      document.getElementById('modalRejectOrderBtn')?.addEventListener('click', async () => {
        const reason = document.getElementById('rejectReasonInput')?.value.trim() || '';
        if (!reason) {
          showToast('Alasan Wajib Diisi', 'Mohon isi alasan penolakan sebelum menolak pesanan.', 'peringatan');
          return;
        }
        const btn = document.getElementById('modalRejectOrderBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/requisitions/${order.id}/review`, {
            method: 'PATCH',
            body: JSON.stringify({ decision: 'reject', rejection_reason: reason })
          });
          closeModal();
          showToast('Pesanan Ditolak', res.message, 'peringatan');
          onDone();
        } catch (err) {
          showToast('Gagal Menolak', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}
