import {
  escapeHtml,
  formatDoses,
  formatDateId,
  formatDateTimeId,
  formatTemp,
  PO_STATUS_MAP
} from '../copy.js';

export function buildPoDocumentHtml(po) {
  const st = PO_STATUS_MAP[po.status] || { label: po.status };
  const items = Array.isArray(po.items) ? po.items : [];
  const demandSummary = Array.isArray(po.demand_summary) ? po.demand_summary : [];
  const totalRequestedDoses = Number(
    po.total_requested_doses ?? items.reduce((sum, item) => sum + Number(item.requested_doses || 0), 0)
  );

  const itemRows = items
    .map(
      (item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td><strong>${escapeHtml(item.sku_code || '-')}</strong></td>
        <td>${escapeHtml(item.vaccine_name)}</td>
        <td>${formatTemp(item.min_temp_c)} s.d. ${formatTemp(item.max_temp_c)}</td>
        <td><strong>${formatDoses(item.requested_doses)}</strong></td>
        <td>${formatDoses(item.packed_doses || 0)}</td>
      </tr>
    `
    )
    .join('');

  const demandRows = demandSummary
    .map((entry) => {
      const facilitiesText = (entry.facilities || [])
        .map((f) => `${escapeHtml(f.facility_name)} (${formatDoses(f.doses)})`)
        .join(', ');
      return `
        <tr>
          <td><strong>${escapeHtml(entry.vaccine_name)}</strong></td>
          <td>${formatDoses(entry.total_requested_doses)} (${Number(entry.order_count || 0)} pesanan)</td>
          <td>${formatDoses(entry.warehouse_available_doses)}</td>
          <td>${formatDoses(entry.shortfall_doses)}</td>
          <td>${facilitiesText || '-'}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="po-official-sheet">
      <div class="po-sheet-letterhead">
        <div class="po-sheet-agency">PEMERINTAH PROVINSI JAWA TIMUR</div>
        <h3 class="po-sheet-org">DINAS KESEHATAN PROVINSI JAWA TIMUR</h3>
        <div class="po-sheet-doc-title">SURAT PESANAN VAKSIN RESMI</div>
      </div>

      <div class="po-sheet-meta-grid">
        <div class="po-sheet-meta-box">
          <div class="po-sheet-meta-row"><span>Nomor Surat Pesanan</span><strong>${escapeHtml(po.po_number)}</strong></div>
          <div class="po-sheet-meta-row"><span>Tanggal Terbit</span><strong>${formatDateTimeId(po.created_at)}</strong></div>
          <div class="po-sheet-meta-row"><span>Status Pesanan</span><strong>${escapeHtml(st.label)}</strong></div>
          <div class="po-sheet-meta-row">
            <span>Target Pemenuhan</span>
            <strong>${po.target_fulfillment_date ? formatDateId(po.target_fulfillment_date) : 'Sesuai jadwal pengiriman terdekat'}</strong>
          </div>
          ${po.estimated_ready_date
            ? `<div class="po-sheet-meta-row"><span>Perkiraan Siap Kirim</span><strong>${formatDateId(po.estimated_ready_date)}</strong></div>`
            : ''
          }
        </div>
        <div class="po-sheet-meta-box">
          <div class="po-sheet-meta-row"><span>Produsen Tujuan</span><strong>${escapeHtml(po.manufacturer_name)}</strong></div>
          <div class="po-sheet-meta-row"><span>Email Kontak</span><strong>${escapeHtml(po.manufacturer_email || '-')}</strong></div>
          <div class="po-sheet-meta-row"><span>Kota Asal</span><strong>${escapeHtml(po.manufacturer_city || '-')}</strong></div>
          <div class="po-sheet-meta-row"><span>Gudang Penerima</span><strong>${escapeHtml(po.target_warehouse_name)}</strong></div>
          <div class="po-sheet-meta-row"><span>Alamat Gudang</span><strong>${escapeHtml(po.target_warehouse_address || po.target_region_name || '-')}</strong></div>
        </div>
      </div>

      <h4 class="po-sheet-section-title">Rincian Vaksin yang Dipesan</h4>
      <div class="table-scroll">
        <table class="data-table po-sheet-table">
          <thead>
            <tr>
              <th>No</th>
              <th>Kode Vaksin</th>
              <th>Nama Vaksin</th>
              <th>Rentang Suhu</th>
              <th>Jumlah Dipesan</th>
              <th>Sudah Dikemas</th>
            </tr>
          </thead>
          <tbody>
            ${itemRows || '<tr><td colspan="6">Tidak ada rincian vaksin.</td></tr>'}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4"><strong>Total Kebutuhan Dipesan</strong></td>
              <td colspan="2"><strong>${formatDoses(totalRequestedDoses)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      ${demandRows
        ? `
          <h4 class="po-sheet-section-title">Sumber Kebutuhan Puskesmas Tercatat</h4>
          <div class="table-scroll">
            <table class="data-table po-sheet-table">
              <thead>
                <tr>
                  <th>Nama Vaksin</th>
                  <th>Permintaan Puskesmas</th>
                  <th>Stok Gudang</th>
                  <th>Kekurangan Stok</th>
                  <th>Puskesmas Pemesan</th>
                </tr>
              </thead>
              <tbody>
                ${demandRows}
              </tbody>
            </table>
          </div>
        `
        : ''
      }

      <div class="po-sheet-notes">
        <strong>Catatan Pengadaan:</strong> ${escapeHtml(po.notes || '-')}
      </div>

      <div class="po-sheet-signatures">
        <div class="po-sheet-sign-block">
          <div>Diterbitkan oleh,</div>
          <div class="po-sheet-sign-space"></div>
          <strong>${escapeHtml(po.created_by_name || 'Pejabat Pengadaan Dinas Kesehatan')}</strong>
          <div class="stat-hint">Dinas Kesehatan Provinsi Jawa Timur</div>
        </div>
        <div class="po-sheet-sign-block">
          <div>Konfirmasi Produsen,</div>
          <div class="po-sheet-sign-space"></div>
          <strong>${escapeHtml(po.manufacturer_name)}</strong>
          <div class="stat-hint">${escapeHtml(po.manufacturer_email || '-')}</div>
        </div>
      </div>
    </div>
  `;
}

export function printPoDocument(po) {
  const container = document.getElementById('printDocumentContainer');
  if (!container || !po) return;

  document.getElementById('printBastContainer')?.classList.remove('print-active');
  container.classList.add('print-active');
  container.innerHTML = buildPoDocumentHtml(po);

  try {
    window.__lastPrintedPo = po.po_number;
    window.print();
  } catch (_) {
    // Ignore print dialog block in headless environments
  }
}
