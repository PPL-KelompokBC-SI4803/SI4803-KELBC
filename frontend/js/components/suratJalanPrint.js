import {
  escapeHtml,
  formatDoses,
  formatDateId,
  formatDateTimeId,
  formatTemp,
  SHIPMENT_STATUS_MAP
} from '../copy.js';

export function buildSuratJalanHtml(shipment, po = null) {
  if (!shipment) return '';
  const st = SHIPMENT_STATUS_MAP[shipment.status] || { label: shipment.status || '-' };
  const isFacilityDelivery = shipment.shipment_type === 'gudang_ke_puskesmas';
  const refNumber = po?.po_number || shipment.po_number || shipment.order_number || '-';
  const originName = isFacilityDelivery
    ? (shipment.warehouse_name || '-')
    : (po?.manufacturer_name || shipment.manufacturer_name || '-');
  const originDetail = isFacilityDelivery
    ? (shipment.region_name || '-')
    : (po?.manufacturer_city || shipment.region_name || '-');
  const destName = isFacilityDelivery
    ? (shipment.facility_name || '-')
    : (po?.target_warehouse_name || shipment.warehouse_name || '-');
  const destAddress = isFacilityDelivery
    ? (shipment.facility_address || shipment.region_name || '-')
    : (po?.target_warehouse_address || po?.target_region_name || shipment.region_name || '-');

  const boxes = Array.isArray(shipment.boxes) ? shipment.boxes : [];
  let rowIndex = 0;
  let totalDoses = 0;

  const itemRows = boxes
    .flatMap((box) => {
      const boxItems = Array.isArray(box.items) ? box.items : [];
      const safeRange = `${formatTemp(box.min_safe_temp_c)} s.d. ${formatTemp(box.max_safe_temp_c)}`;
      if (boxItems.length === 0) {
        rowIndex += 1;
        return [
          `
            <tr>
              <td>${rowIndex}</td>
              <td><strong>${escapeHtml(box.box_code || '-')}</strong></td>
              <td>${safeRange}</td>
              <td colspan="4">Tidak ada rincian muatan kotak.</td>
            </tr>
          `
        ];
      }
      return boxItems.map((item) => {
        rowIndex += 1;
        const qty = Number(item.quantity_doses || 0);
        totalDoses += qty;
        return `
          <tr>
            <td>${rowIndex}</td>
            <td><strong>${escapeHtml(box.box_code || '-')}</strong></td>
            <td>${safeRange}</td>
            <td>${escapeHtml(item.vaccine_name || '-')}</td>
            <td><strong>${escapeHtml(item.batch_code || '-')}</strong></td>
            <td>${formatDateId(item.expiry_date)}</td>
            <td><strong>${formatDoses(qty)}</strong></td>
          </tr>
        `;
      });
    })
    .join('');

  const etaTimeSuffix = shipment.eta_time ? ` pukul ${escapeHtml(shipment.eta_time)} WIB` : '';
  const etaDisplay = `${formatDateId(shipment.eta_date)}${etaTimeSuffix}`;
  const dispatchedDisplay = shipment.dispatched_at
    ? formatDateTimeId(shipment.dispatched_at)
    : formatDateTimeId(shipment.created_at);

  return `
    <div class="po-official-sheet">
      <div class="po-sheet-letterhead">
        <div class="po-sheet-agency">PEMERINTAH PROVINSI JAWA TIMUR</div>
        <h3 class="po-sheet-org">DINAS KESEHATAN PROVINSI JAWA TIMUR</h3>
        <div class="po-sheet-doc-title">SURAT JALAN PENGIRIMAN VAKSIN RESMI</div>
      </div>

      <div class="po-sheet-meta-grid">
        <div class="po-sheet-meta-box">
          <div class="po-sheet-meta-row"><span>Nomor Surat Jalan</span><strong>${escapeHtml(shipment.delivery_note_number || '-')}</strong></div>
          <div class="po-sheet-meta-row"><span>Kode Pengiriman</span><strong>${escapeHtml(shipment.shipment_code || '-')}</strong></div>
          <div class="po-sheet-meta-row"><span>Referensi Pesanan</span><strong>${escapeHtml(refNumber)}</strong></div>
          <div class="po-sheet-meta-row"><span>Status Pengiriman</span><strong>${escapeHtml(st.label)}</strong></div>
          <div class="po-sheet-meta-row"><span>Waktu Berangkat</span><strong>${dispatchedDisplay}</strong></div>
          <div class="po-sheet-meta-row"><span>Perkiraan Tiba</span><strong>${etaDisplay}</strong></div>
        </div>
        <div class="po-sheet-meta-box">
          <div class="po-sheet-meta-row"><span>Asal Pengirim</span><strong>${escapeHtml(originName)}</strong></div>
          <div class="po-sheet-meta-row"><span>Kota / Wilayah Asal</span><strong>${escapeHtml(originDetail)}</strong></div>
          <div class="po-sheet-meta-row"><span>Tujuan Penerima</span><strong>${escapeHtml(destName)}</strong></div>
          <div class="po-sheet-meta-row"><span>Alamat Tujuan</span><strong>${escapeHtml(destAddress)}</strong></div>
          <div class="po-sheet-meta-row"><span>Petugas Pengantar</span><strong>${escapeHtml(shipment.courier_name || '-')}</strong></div>
          <div class="po-sheet-meta-row"><span>Kendaraan &amp; Kontak</span><strong>${escapeHtml(shipment.vehicle_plate || '-')} • ${escapeHtml(shipment.driver_phone || '-')}</strong></div>
        </div>
      </div>

      <h4 class="po-sheet-section-title">Rincian Kotak Pendingin &amp; Muatan Vaksin</h4>
      <div class="table-scroll">
        <table class="data-table po-sheet-table">
          <thead>
            <tr>
              <th>No</th>
              <th>Kotak Pendingin</th>
              <th>Batas Suhu Aman</th>
              <th>Nama Vaksin</th>
              <th>Nomor Batch</th>
              <th>Kedaluwarsa</th>
              <th>Jumlah</th>
            </tr>
          </thead>
          <tbody>
            ${itemRows || '<tr><td colspan="7">Belum ada rincian kotak pendingin.</td></tr>'}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5"><strong>Total Muatan Dikirim (${boxes.length} Kotak Pendingin)</strong></td>
              <td colspan="2"><strong>${formatDoses(totalDoses)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="po-sheet-notes">
        <strong>Ketentuan Pengiriman:</strong> Petugas pengantar wajib menjaga suhu kotak pendingin dalam batas aman hingga proses serah terima di tujuan selesai.
      </div>

      <div class="po-sheet-signatures">
        <div class="po-sheet-sign-block">
          <div>Diserahkan oleh Pengirim,</div>
          <div class="po-sheet-sign-space"></div>
          <strong>${escapeHtml(originName)}</strong>
          <div class="stat-hint">Pengantar: ${escapeHtml(shipment.courier_name || '-')}</div>
        </div>
        <div class="po-sheet-sign-block">
          <div>Diterima oleh Petugas Tujuan,</div>
          <div class="po-sheet-sign-space"></div>
          <strong>${escapeHtml(destName)}</strong>
          <div class="stat-hint">${escapeHtml(destAddress)}</div>
        </div>
      </div>
    </div>
  `;
}

export function printSuratJalanDocument(shipment, po = null) {
  const container = document.getElementById('printDocumentContainer');
  if (!container || !shipment) return;

  document.getElementById('printBastContainer')?.classList.remove('print-active');
  container.classList.add('print-active');
  container.innerHTML = buildSuratJalanHtml(shipment, po);

  try {
    window.__lastPrintedSuratJalan = shipment.delivery_note_number;
    window.print();
  } catch (_) {
    // Ignore print dialog block in headless environments
  }
}
