import { escapeHtml, formatTemp, formatDateTimeId, formatDurationMinutes } from '../copy.js';
import { openModal, closeModal } from './modal.js';

export function resolveInitialBoxTemp(box, defaultFallback = 4.5) {
  const raw = box?.current_temp_c;
  if (raw !== null && raw !== undefined && raw !== '' && typeof raw !== 'boolean' && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (box && Number.isFinite(Number(box.min_safe_temp_c)) && Number.isFinite(Number(box.max_safe_temp_c))) {
    return Number(((Number(box.min_safe_temp_c) + Number(box.max_safe_temp_c)) / 2).toFixed(1));
  }
  return defaultFallback;
}

export function parseStrictTempInput(rawVal) {
  const s = String(rawVal ?? '').trim();
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && n >= -80 && n <= 60 ? n : NaN;
}

export function bindArrivalTempWarning(inputSelector, warnElementId, actionHintText) {
  const warnEl = document.getElementById(warnElementId);
  function updateTempWarn() {
    if (!warnEl) return;
    const badBoxes = [];
    document.querySelectorAll(inputSelector).forEach((inp) => {
      const val = parseStrictTempInput(inp.value);
      const minT = Number(inp.dataset.minTemp);
      const maxT = Number(inp.dataset.maxTemp);
      if (Number.isFinite(val) && (val < minT || val > maxT)) {
        badBoxes.push(`${inp.dataset.boxCode || 'Kotak'} (${formatTemp(val)} di luar ${formatTemp(minT)} s.d. ${formatTemp(maxT)})`);
      }
    });
    if (badBoxes.length > 0) {
      warnEl.classList.remove('hidden');
      warnEl.textContent = `Suhu di luar batas aman pada: ${badBoxes.join('; ')}. ${actionHintText}`;
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }
  }
  updateTempWarn();
  document.querySelectorAll(inputSelector).forEach((inp) => {
    inp.addEventListener('input', updateTempWarn);
  });
}

export function collectArrivalTemps(inputSelector, fallbackInputId) {
  const boxInputs = Array.from(document.querySelectorAll(inputSelector));
  if (boxInputs.length > 0) {
    const boxTemps = [];
    for (const inp of boxInputs) {
      const val = parseStrictTempInput(inp.value);
      if (!Number.isFinite(val)) {
        return {
          boxTemps: null,
          singleTemp: null,
          errorMessage: `Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C) untuk kotak ${inp.dataset.boxCode || ''}.`.trim()
        };
      }
      boxTemps.push({ box_id: Number(inp.dataset.boxId), arrival_temp_c: val });
    }
    return { boxTemps, singleTemp: null, errorMessage: null };
  }

  const singleTemp = parseStrictTempInput(document.getElementById(fallbackInputId)?.value);
  if (!Number.isFinite(singleTemp)) {
    return {
      boxTemps: null,
      singleTemp: null,
      errorMessage: 'Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C).'
    };
  }
  return { boxTemps: null, singleTemp, errorMessage: null };
}

export function signatureFieldHtml({ id, label, name }) {
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  return `
    <div class="form-group">
      <label for="${escapedId}" class="form-label">${escapedLabel}</label>
      <canvas
        id="${escapedId}"
        aria-label="${escapedLabel}"
        style="display:block;width:100%;height:150px;border:1px solid #94a3b8;border-radius:8px;background:#fff;touch-action:none;"
      ></canvas>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;">
        <span class="stat-hint">${escapeHtml(name)}</span>
        <button type="button" class="btn btn-secondary" id="${escapedId}Clear">Bersihkan</button>
      </div>
    </div>
  `;
}

export function initializeSignatureCanvas(canvasId, clearButtonId) {
  const canvas = document.getElementById(canvasId);
  const clearButton = document.getElementById(clearButtonId);
  const context = canvas?.getContext('2d');
  if (!canvas || !context || !clearButton) return null;

  const ratio = window.devicePixelRatio || 1;
  const bounds = canvas.getBoundingClientRect();
  canvas.width = Math.round(bounds.width * ratio);
  canvas.height = Math.round(bounds.height * ratio);
  context.scale(ratio, ratio);
  context.strokeStyle = '#0f172a';
  context.lineWidth = 2;
  context.lineCap = 'round';
  context.lineJoin = 'round';

  let drawing = false;
  let hasSignature = false;
  const pointFromEvent = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    drawing = true;
    hasSignature = true;
    canvas.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    context.beginPath();
    context.moveTo(point.x, point.y);
    context.lineTo(point.x + 0.1, point.y + 0.1);
    context.stroke();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drawing) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    context.lineTo(point.x, point.y);
    context.stroke();
  });
  const finishStroke = () => {
    drawing = false;
    context.closePath();
  };
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
  canvas.addEventListener('pointerleave', (event) => {
    if (drawing && event.buttons === 0) finishStroke();
  });
  clearButton.addEventListener('click', () => {
    context.clearRect(0, 0, canvas.width / ratio, canvas.height / ratio);
    hasSignature = false;
  });

  return () => (hasSignature ? canvas.toDataURL('image/png') : '');
}

export function buildBastDocumentHtml(shipment, bast, boxTemps = null) {
  const conditionLabels = {
    baik_lengkap: 'Baik dan Lengkap',
    suhu_bermasalah: 'Suhu Bermasalah (Dikarantina)',
    jumlah_kurang: 'Jumlah Tidak Lengkap'
  };

  let resolvedBoxTemps = [];
  if (Array.isArray(boxTemps) && boxTemps.length > 0) {
    resolvedBoxTemps = boxTemps;
  } else if (Array.isArray(bast?.box_temps)) {
    resolvedBoxTemps = bast.box_temps;
  }

  const tempByBoxId = new Map(
    resolvedBoxTemps
      .filter(
        (bt) =>
          Number.isInteger(Number(bt?.box_id)) &&
          bt?.arrival_temp_c !== null &&
          bt?.arrival_temp_c !== undefined &&
          bt?.arrival_temp_c !== '' &&
          Number.isFinite(Number(bt.arrival_temp_c))
      )
      .map((bt) => [Number(bt.box_id), Number(bt.arrival_temp_c)])
  );
  const boxTempSummary =
    tempByBoxId.size > 1
      ? (shipment.boxes || [])
          .filter((b) => tempByBoxId.has(Number(b.id)))
          .map((b) => `${escapeHtml(b.box_code)}: ${formatTemp(tempByBoxId.get(Number(b.id)))}`)
          .join(' • ')
      : '';

  const itemsRows = (shipment.boxes || [])
    .flatMap((b) =>
      (b.items || []).map(
        (i) => `
          <tr>
            <td style="border:1px solid #333;padding:8px;">${escapeHtml(b.box_code)}</td>
            <td style="border:1px solid #333;padding:8px;">${escapeHtml(i.vaccine_name)}</td>
            <td style="border:1px solid #333;padding:8px;">${escapeHtml(i.batch_code)}</td>
            <td style="border:1px solid #333;padding:8px;">${i.quantity_doses.toLocaleString('id-ID')} dosis</td>
          </tr>
        `
      )
    )
    .join('');

  return `
    <div style="font-family:Arial,sans-serif;max-width:760px;margin:0 auto;">
      <h2 style="margin-bottom:4px;">BUKTI SERAH TERIMA (BAST) VAKSIN</h2>
      <p style="margin-bottom:16px;color:#333;">Nomor Dokumen: <strong>${escapeHtml(bast.bast_number)}</strong></p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <tr><td style="padding:6px 0;width:210px;">Nomor Pengiriman</td><td>: ${escapeHtml(shipment.shipment_code)}</td></tr>
        <tr><td style="padding:6px 0;">Nomor Surat Jalan</td><td>: ${escapeHtml(shipment.delivery_note_number)}</td></tr>
        <tr><td style="padding:6px 0;">Asal Pengirim</td><td>: ${escapeHtml(shipment.shipment_type === 'pabrik_ke_gudang' ? shipment.manufacturer_name : shipment.warehouse_name)}</td></tr>
        <tr><td style="padding:6px 0;">Tujuan Penerima</td><td>: ${escapeHtml(shipment.facility_name || shipment.warehouse_name)}</td></tr>
        <tr><td style="padding:6px 0;">Nama Penerima</td><td>: ${escapeHtml(bast.receiver_name)}</td></tr>
        <tr><td style="padding:6px 0;">Suhu Saat Diterima</td><td>: ${boxTempSummary || formatTemp(bast.arrival_temp_c)}</td></tr>
        <tr><td style="padding:6px 0;">Kondisi Barang</td><td>: ${escapeHtml(conditionLabels[bast.condition_status] || bast.condition_status)}</td></tr>
        <tr><td style="padding:6px 0;">Waktu Serah Terima</td><td>: ${formatDateTimeId(bast.signed_at)}</td></tr>
      </table>

      <h3 style="margin-bottom:8px;">Rincian Vaksin yang Diterima</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:18px;">
        <thead>
          <tr>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Kode Kotak</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Nama Vaksin</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Nomor Batch</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Jumlah</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows || '<tr><td colspan="4" style="border:1px solid #333;padding:8px;">Tidak ada rincian item.</td></tr>'}
        </tbody>
      </table>

      <p style="margin-bottom:36px;">Catatan: ${escapeHtml(bast.notes || '-')}</p>
      <div style="display:flex;justify-content:space-between;margin-top:40px;">
        <div style="width:50%;text-align:center;">
          <p>Petugas Pengirim / Pengantar</p>
          ${bast.courier_signature_data
            ? `<img src="${escapeHtml(bast.courier_signature_data)}" alt="Tanda tangan digital kurir" style="display:block;width:220px;height:90px;object-fit:contain;margin:0 auto 8px;border-bottom:1px solid #64748b;" />`
            : '<div style="height:90px;border-bottom:1px solid #64748b;margin:0 auto 8px;max-width:220px;"></div>'
          }
          <p><strong>${escapeHtml(shipment.courier_name || '-')}</strong></p>
        </div>
        <div style="width:50%;text-align:center;">
          <p>Petugas Penerima</p>
          ${bast.recipient_signature_data || bast.receiver_signature_data
            ? `<img src="${escapeHtml(bast.recipient_signature_data || bast.receiver_signature_data)}" alt="Tanda tangan digital petugas penerima" style="display:block;width:220px;height:90px;object-fit:contain;margin:0 auto 8px;border-bottom:1px solid #64748b;" />`
            : '<div style="height:90px;border-bottom:1px solid #64748b;margin:0 auto 8px;max-width:220px;"></div>'
          }
          <p><strong>${escapeHtml(bast.receiver_name)}</strong></p>
        </div>
      </div>
    </div>
  `;
}

export function printBastDocument(shipment, bast, boxTemps = null) {
  const container = document.getElementById('printBastContainer');
  if (!container) return;

  document.getElementById('printDocumentContainer')?.classList.remove('print-active');
  container.classList.add('print-active');
  container.innerHTML = buildBastDocumentHtml(shipment, bast, boxTemps);

  try {
    window.__lastPrintedBast = bast.bast_number;
    window.print();
  } catch (_) {
    // Ignore print dialog block in headless environments
  }
}

export function openBastPreviewModal(shipment, bast, boxTemps = null) {
  const html = buildBastDocumentHtml(shipment, bast, boxTemps);
  openModal({
    title: `Pratinjau Bukti Serah Terima (${bast.bast_number})`,
    bodyHtml: `
      <div id="bastPreviewContent" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;">
        ${html}
      </div>
    `,
    footerHtml: `
      <button type="button" id="bastPrevCloseBtn" class="btn btn-secondary">Tutup</button>
      <button type="button" id="bastPrevPrintBtn" class="btn btn-primary">Cetak Bukti</button>
    `,
    onMount: () => {
      document.getElementById('bastPrevCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('bastPrevPrintBtn')?.addEventListener('click', () => {
        printBastDocument(shipment, bast, boxTemps);
      });
    }
  });
}

function buildDispatchStopsRows(shipment) {
  const stops = Array.isArray(shipment.route_stops) ? shipment.route_stops : [];
  if (stops.length > 0) {
    return stops
      .map(
        (st) => `
          <tr>
            <td style="border:1px solid #333;padding:8px;">Titik ${Number(st.stop_order)}</td>
            <td style="border:1px solid #333;padding:8px;"><strong>${escapeHtml(st.stop_name)}</strong>${st.stop_address ? `<br/><small>${escapeHtml(st.stop_address)}</small>` : ''}</td>
            <td style="border:1px solid #333;padding:8px;">${Number(st.distance_km || 0).toFixed(1)} km</td>
            <td style="border:1px solid #333;padding:8px;">${st.estimated_arrival_at ? formatDateTimeId(st.estimated_arrival_at) : '-'}</td>
          </tr>
        `
      )
      .join('');
  }

  const targetArrivalDisplay = shipment.target_arrival_at ? formatDateTimeId(shipment.target_arrival_at) : '-';
  return `
    <tr>
      <td style="border:1px solid #333;padding:8px;">Titik 1</td>
      <td style="border:1px solid #333;padding:8px;"><strong>${escapeHtml(shipment.facility_name || shipment.warehouse_name)}</strong></td>
      <td style="border:1px solid #333;padding:8px;">${Number(shipment.route_distance_km || 0).toFixed(1)} km</td>
      <td style="border:1px solid #333;padding:8px;">${targetArrivalDisplay}</td>
    </tr>
  `;
}

export function buildDispatchOrderHtml(shipment) {
  const stopsRows = buildDispatchStopsRows(shipment);

  return `
    <div style="font-family:Arial,sans-serif;max-width:760px;margin:0 auto;">
      <h2 style="margin-bottom:4px;">SURAT TUGAS PENGIRIMAN &amp; JADWAL RUTE ARMADA</h2>
      <p style="margin-bottom:16px;color:#333;">Kode Pengiriman: <strong>${escapeHtml(shipment.shipment_code)}</strong> &bull; Surat Jalan: <strong>${escapeHtml(shipment.delivery_note_number)}</strong></p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <tr><td style="padding:5px 0;width:230px;">Asal Gudang Pengirim</td><td>: ${escapeHtml(shipment.warehouse_name)}</td></tr>
        <tr><td style="padding:5px 0;">Armada Kendaraan</td><td>: ${escapeHtml(shipment.fleet_name || 'Armada Distribusi')} (${escapeHtml(shipment.vehicle_plate)})</td></tr>
        <tr><td style="padding:5px 0;">Nama &amp; Kontak Pengemudi</td><td>: ${escapeHtml(shipment.courier_name)} (${escapeHtml(shipment.driver_phone)})</td></tr>
        <tr><td style="padding:5px 0;">Jadwal Keberangkatan</td><td>: ${shipment.departure_at ? formatDateTimeId(shipment.departure_at) : '-'}</td></tr>
        <tr><td style="padding:5px 0;">Target Waktu Tiba</td><td>: ${shipment.target_arrival_at ? formatDateTimeId(shipment.target_arrival_at) : '-'}</td></tr>
        <tr><td style="padding:5px 0;">Estimasi Waktu Tempuh</td><td>: ${shipment.travel_duration_minutes ? formatDurationMinutes(shipment.travel_duration_minutes) : '-'} (${Number(shipment.route_distance_km || 0).toFixed(1)} km)</td></tr>
        <tr><td style="padding:5px 0;">Jenis &amp; Batas Ketahanan Pendingin</td><td>: ${escapeHtml(shipment.cooling_type || '-')} (Maksimal ${shipment.cooling_durability_hours ? `${shipment.cooling_durability_hours} jam` : '-'})</td></tr>
      </table>

      <h3 style="margin-bottom:8px;">Urutan Rute &amp; Titik Pemberhentian Tujuan</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:18px;">
        <thead>
          <tr>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Urutan</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Puskesmas / Lokasi Tujuan</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Jarak</th>
            <th style="border:1px solid #333;padding:8px;text-align:left;">Perkiraan Tiba</th>
          </tr>
        </thead>
        <tbody>${stopsRows}</tbody>
      </table>

      <p style="margin-bottom:32px;">Catatan Jadwal: ${escapeHtml(shipment.schedule_notes || '-')}</p>
      <div style="display:flex;justify-content:space-between;margin-top:36px;">
        <div>
          <p>Dinas Kesehatan Provinsi</p>
          <br/><br/>
          <p><strong>${escapeHtml(shipment.created_by_name || 'Admin Dinas Kesehatan')}</strong></p>
        </div>
        <div>
          <p>Pengemudi Armada Bertugas</p>
          <br/><br/>
          <p><strong>${escapeHtml(shipment.courier_name)}</strong></p>
        </div>
      </div>
    </div>
  `;
}

export function printDispatchOrderDocument(shipment) {
  const container = document.getElementById('printBastContainer');
  if (!container) return;

  document.getElementById('printDocumentContainer')?.classList.remove('print-active');
  container.classList.add('print-active');
  container.innerHTML = buildDispatchOrderHtml(shipment);
  try {
    window.__lastPrintedDispatch = shipment.shipment_code;
    window.print();
  } catch {
    // Abaikan pemblokiran dialog cetak pada lingkungan headless
  }
}

export function openDispatchOrderPreviewModal(shipment) {
  const html = buildDispatchOrderHtml(shipment);
  openModal({
    title: `Surat Tugas Pengiriman (${shipment.shipment_code})`,
    bodyHtml: `
      <div id="dispatchPreviewContent" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:16px;">
        ${html}
      </div>
    `,
    footerHtml: `
      <button type="button" id="dispPrevCloseBtn" class="btn btn-secondary">Tutup</button>
      <button type="button" id="dispPrevPrintBtn" class="btn btn-primary">Cetak Surat Tugas</button>
    `,
    onMount: () => {
      document.getElementById('dispPrevCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('dispPrevPrintBtn')?.addEventListener('click', () => {
        printDispatchOrderDocument(shipment);
      });
    }
  });
}
