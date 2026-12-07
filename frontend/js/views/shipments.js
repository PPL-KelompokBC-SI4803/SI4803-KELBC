import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatTemp,
  formatDateId,
  formatDateTimeId,
  formatDoses,
  SHIPMENT_STATUS_MAP,
  getBoxHealthBadge,
  pickUniqueCourierAssignment,
  getUsedFleetSets,
  formatDurationMinutes,
  getRetentionBadgeInfo
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  printBastDocument,
  openBastPreviewModal,
  signatureFieldHtml,
  initializeSignatureCanvas,
  openDispatchOrderPreviewModal
} from '../components/bastPrint.js';
import { printSuratJalanDocument } from '../components/suratJalanPrint.js';
import { openShipmentScheduleModal } from '../components/shipmentScheduleModal.js';

let shipmentsRenderSeq = 0;

let activeStatusFilter = 'all';
let mapZoomLevel = 1.0;
let mapPanX = 0;
let mapPanY = 0;
let focusedShipmentId = null;
let selectedHubKey = null;
let autoTrackTimerId = null;
let lastPositionUpdateTime = null;
const liveProgressBonus = new Map();

const MAP_LOCATIONS = {
  // Pabrik Produsen (Jalur Barat Masuk Jawa Timur)
  mfg_1: {
    key: 'mfg_1', type: 'mfg', entityId: 1,
    x: 86, y: 120, labelDx: 0, labelDy: 22,
    lat: -6.8981, lng: 107.6034,
    shortName: 'Bio Farma',
    fullName: 'PT Bio Farma (Persero)',
    typeLabel: 'Pabrik Produsen Vaksin',
    address: 'Jl. Pasteur No. 28, Bandung • Jalur Tol Trans-Jawa',
    checkpoint: 'Bandung / Gerbang Tol Ngawi'
  },
  mfg_2: {
    key: 'mfg_2', type: 'mfg', entityId: 2,
    x: 86, y: 196, labelDx: 0, labelDy: 22,
    lat: -6.2088, lng: 106.8456,
    shortName: 'Kimia Farma',
    fullName: 'PT Kimia Farma Tbk',
    typeLabel: 'Pabrik Produsen Vaksin',
    address: 'Jakarta Timur • Jalur Tol Trans-Jawa',
    checkpoint: 'Jakarta / Tol Trans-Jawa'
  },
  // Gudang Regional Jawa Timur
  wh_1: {
    key: 'wh_1', type: 'wh', entityId: 1,
    x: 332, y: 152, labelDx: -14, labelDy: -25,
    lat: -7.2575, lng: 112.7521,
    shortName: 'Gudang Surabaya',
    fullName: 'UPTD Gudang Farmasi Surabaya',
    typeLabel: 'Gudang Farmasi Wilayah Surabaya',
    address: 'Jl. Tambaksari No. 45, Kota Surabaya',
    checkpoint: 'Tambaksari, Surabaya'
  },
  wh_2: {
    key: 'wh_2', type: 'wh', entityId: 2,
    x: 445, y: 236, labelDx: 0, labelDy: -25,
    lat: -7.9666, lng: 112.6326,
    shortName: 'Gudang Malang',
    fullName: 'UPTD Gudang Farmasi Malang',
    typeLabel: 'Gudang Farmasi Wilayah Malang',
    address: 'Jl. Simpang Panji Suroso No. 12, Kota Malang',
    checkpoint: 'Blimbing, Kota Malang'
  },
  wh_3: {
    key: 'wh_3', type: 'wh', entityId: 3,
    x: 710, y: 232, labelDx: 0, labelDy: -25,
    lat: -8.1724, lng: 113.7007,
    shortName: 'Gudang Jember',
    fullName: 'UPTD Gudang Farmasi Jember',
    typeLabel: 'Gudang Farmasi Wilayah Jember',
    address: 'Jl. Kalimantan No. 88, Kabupaten Jember',
    checkpoint: 'Sumbersari, Kab. Jember'
  },
  // Puskesmas Tujuan
  fac_1: {
    key: 'fac_1', type: 'fac', entityId: 1,
    x: 274, y: 215, labelDx: 0, labelDy: 26,
    lat: -7.2981, lng: 112.7383,
    shortName: 'Pusk. Wonokromo',
    fullName: 'Puskesmas Wonokromo',
    typeLabel: 'Fasilitas Kesehatan Tujuan (Surabaya)',
    address: 'Jl. Karangrejo VI No. 4, Wonokromo, Kota Surabaya',
    checkpoint: 'Wonokromo, Surabaya'
  },
  fac_2: {
    key: 'fac_2', type: 'fac', entityId: 2,
    x: 422, y: 124, labelDx: 10, labelDy: 24,
    lat: -7.2518, lng: 112.7621,
    shortName: 'Pusk. Tambaksari',
    fullName: 'Puskesmas Tambaksari',
    typeLabel: 'Fasilitas Kesehatan Tujuan (Surabaya)',
    address: 'Jl. Mendut No. 7, Tambaksari, Kota Surabaya',
    checkpoint: 'Tambaksari, Surabaya'
  },
  fac_3: {
    key: 'fac_3', type: 'fac', entityId: 3,
    x: 426, y: 318, labelDx: 0, labelDy: 24,
    lat: -8.1304, lng: 112.5728,
    shortName: 'Pusk. Kepanjen',
    fullName: 'Puskesmas Kepanjen',
    typeLabel: 'Fasilitas Kesehatan Tujuan (Malang)',
    address: 'Jl. Panji No. 10, Kepanjen, Kab. Malang',
    checkpoint: 'Kepanjen, Kab. Malang'
  },
  fac_4: {
    key: 'fac_4', type: 'fac', entityId: 4,
    x: 742, y: 318, labelDx: 0, labelDy: 24,
    lat: -8.3455, lng: 113.6061,
    shortName: 'Pusk. Ambulu',
    fullName: 'Puskesmas Ambulu',
    typeLabel: 'Fasilitas Kesehatan Tujuan (Jember)',
    address: 'Jl. Suyitman No. 18, Ambulu, Kab. Jember',
    checkpoint: 'Ambulu, Kab. Jember'
  }
};

function stopAutoTrackIfLeftView() {
  if (state.activeView !== 'shipments' && autoTrackTimerId) {
    clearInterval(autoTrackTimerId);
    autoTrackTimerId = null;
  }
}

function getInitials(name) {
  const parts = String(name || 'PG').trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'PG';
}

function resolveRouteWaypoints(s) {
  let originNode;
  let destNode;
  let midCheckpoint = 'Pos Pantau Jalan Tol';

  if (s.shipment_type === 'pabrik_ke_gudang') {
    originNode = MAP_LOCATIONS[`mfg_${s.manufacturer_id}`] || MAP_LOCATIONS.mfg_1;
    destNode = MAP_LOCATIONS[`wh_${s.warehouse_id}`] || MAP_LOCATIONS.wh_1;
    midCheckpoint = 'Gerbang Tol Mojokerto / Kertosono';
  } else {
    originNode = MAP_LOCATIONS[`wh_${s.warehouse_id}`] || MAP_LOCATIONS.wh_1;
    destNode = MAP_LOCATIONS[`fac_${s.facility_id}`] || {
      x: originNode.x + 35,
      y: originNode.y + 68,
      lat: originNode.lat - 0.12,
      lng: originNode.lng + 0.05,
      shortName: s.facility_name || 'Puskesmas Tujuan',
      checkpoint: s.facility_name || 'Puskesmas Tujuan'
    };
    if (Number(s.warehouse_id) === 1) midCheckpoint = 'Koridor Jalan Ahmad Yani Surabaya';
    else if (Number(s.warehouse_id) === 2) midCheckpoint = 'Koridor Pakisaji, Malang Selatan';
    else if (Number(s.warehouse_id) === 3) midCheckpoint = 'Koridor Balung – Wuluhan, Jember';
  }

  // Natural road curve control point
  const ctrlX = Math.round((originNode.x + destNode.x) / 2 + (originNode.y < destNode.y ? -14 : 14));
  const ctrlY = Math.round((originNode.y + destNode.y) / 2 - 12);

  return { originNode, destNode, ctrlX, ctrlY, midCheckpoint };
}

function pointOnQuadratic(p0, pc, p1, t) {
  const mt = 1 - t;
  const x = Math.round(mt * mt * p0.x + 2 * mt * t * pc.x + t * t * p1.x);
  const y = Math.round(mt * mt * p0.y + 2 * mt * t * pc.y + t * t * p1.y);
  return { x, y };
}

function computeShipmentTracking(s) {
  const { originNode, destNode, ctrlX, ctrlY, midCheckpoint } = resolveRouteWaypoints(s);
  const bonus = liveProgressBonus.get(s.id) || 0;

  let basePct = 60;
  if (s.status === 'siap_kirim') basePct = 5;
  else if (s.status === 'dalam_perjalanan') basePct = Math.min(95, 62 + bonus);
  else if (s.status === 'terlambat') basePct = Math.min(82, 42 + Math.floor(bonus / 2));
  else if (s.status === 'tiba' || s.status === 'diterima_bast') basePct = 100;
  else if (s.status === 'terkarantina') basePct = 52;

  const t = basePct / 100;
  const pos = pointOnQuadratic(originNode, { x: ctrlX, y: ctrlY }, destNode, t);
  const lat = Number((originNode.lat + (destNode.lat - originNode.lat) * t).toFixed(4));
  const lng = Number((originNode.lng + (destNode.lng - originNode.lng) * t).toFixed(4));

  let speedKmh = 0;
  let remainingText = 'Sudah Tiba';
  let markerColor = '#0d9488';

  if (s.status === 'siap_kirim') {
    speedKmh = 0;
    remainingText = 'Menunggu Berangkat';
    markerColor = '#64748b';
  } else if (s.status === 'dalam_perjalanan') {
    speedKmh = 42 + ((s.id * 7 + bonus) % 9);
    const minsLeft = Math.max(5, Math.round(((100 - basePct) / 100) * 65));
    remainingText = `${minsLeft} menit lagi`;
    markerColor = '#059669';
  } else if (s.status === 'terlambat') {
    speedKmh = 18 + ((s.id * 3) % 7);
    const minsLeft = Math.max(20, Math.round(((100 - basePct) / 100) * 85) + 15);
    remainingText = `${minsLeft} menit (+15 mnt)`;
    markerColor = '#d97706';
  } else if (s.status === 'tiba') {
    speedKmh = 0;
    remainingText = 'Sudah Tiba di Lokasi';
    markerColor = '#0284c7';
  } else if (s.status === 'diterima_bast') {
    speedKmh = 0;
    remainingText = 'Serah Terima Selesai';
    markerColor = '#0d9488';
  } else if (s.status === 'terkarantina') {
    speedKmh = 0;
    remainingText = 'Dihentikan (Karantina)';
    markerColor = '#dc2626';
  }

  const boxes = s.boxes || [];
  const hasDangerBox = boxes.some(
    (b) =>
      b.health_status === 'bahaya' ||
      b.health_status === 'terkarantina' ||
      Number(b.current_temp_c) > Number(b.max_safe_temp_c) ||
      Number(b.current_temp_c) < Number(b.min_safe_temp_c)
  );
  if (hasDangerBox && s.status !== 'diterima_bast') {
    markerColor = '#dc2626';
  }

  // Build partial progress segments along the quadratic curve for accurate visual fill
  const steps = 10;
  const donePts = [];
  for (let i = 0; i <= steps; i++) {
    const pt = pointOnQuadratic(originNode, { x: ctrlX, y: ctrlY }, destNode, (t * i) / steps);
    donePts.push(`${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`);
  }

  return {
    originNode,
    destNode,
    ctrlX,
    ctrlY,
    midCheckpoint,
    progressPct: basePct,
    x: pos.x,
    y: pos.y,
    donePath: donePts.join(' '),
    fullPath: `M ${originNode.x} ${originNode.y} Q ${ctrlX} ${ctrlY} ${destNode.x} ${destNode.y}`,
    lat,
    lng,
    speedKmh,
    remainingText,
    markerColor,
    hasDangerBox
  };
}

function buildTrackingTimeline(s, tr) {
  const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;
  const boxesSummary = (s.boxes || [])
    .map((b) => `${b.box_code} (${formatTemp(b.current_temp_c)})`)
    .join(', ');
  const dispatchLabel = s.dispatched_at ? formatDateTimeId(s.dispatched_at) : formatDateTimeId(s.created_at);

  const events = [];

  // Base events (oldest first, then reversed for Shopee/Tokopedia newest-on-top order)
  events.push({
    time: formatDateTimeId(s.created_at),
    title: `Surat Jalan ${s.delivery_note_number} Diterbitkan`,
    desc: `Paket vaksin dikemas di ${origin}${boxesSummary ? ` menggunakan kotak ${boxesSummary}` : ''}.`,
    tone: 'normal'
  });

  if (['dalam_perjalanan', 'terlambat', 'tiba', 'diterima_bast', 'terkarantina'].includes(s.status)) {
    events.push({
      time: dispatchLabel,
      title: `Diserahkan ke Pengantar (${s.courier_name})`,
      desc: `Armada pelat ${s.vehicle_plate} berangkat menuju ${dest}.`,
      tone: 'normal'
    });
  }

  if (s.status === 'dalam_perjalanan') {
    events.push({
      time: lastPositionUpdateTime || 'Baru saja',
      title: `Dalam Perjalanan Menuju ${dest}`,
      desc: `Melintas di sekitar ${tr.midCheckpoint} (${tr.speedKmh} km/jam). Perkiraan tiba: ${tr.remainingText}.`,
      tone: 'normal'
    });
  } else if (s.status === 'terlambat') {
    events.push({
      time: dispatchLabel,
      title: `Armada Melintasi ${tr.midCheckpoint}`,
      desc: `Perjalanan menuju ${dest} sedang dipantau.`,
      tone: 'normal'
    });
    events.push({
      time: lastPositionUpdateTime || 'Baru saja',
      title: 'Keterlambatan Terdeteksi di Rute Perjalanan',
      desc: `Kecepatan melambat (${tr.speedKmh} km/jam) di koridor ${tr.midCheckpoint}. Perkiraan tiba: ${tr.remainingText}.`,
      tone: 'warn'
    });
  } else if (s.status === 'terkarantina') {
    events.push({
      time: lastPositionUpdateTime || formatDateTimeId(s.created_at),
      title: 'Pengiriman Dihentikan — Kotak Dikarantina',
      desc: `Terjadi penyimpangan suhu di luar batas aman pada kotak (${boxesSummary || 'kotak pendingin'}). Menunggu penanganan petugas.`,
      tone: 'danger'
    });
  } else if (s.status === 'tiba') {
    events.push({
      time: dispatchLabel,
      title: `Melewati Pos ${tr.midCheckpoint}`,
      desc: 'Suhu kotak pendingin tetap terpantau selama perjalanan.',
      tone: 'normal'
    });
    events.push({
      time: s.arrived_at ? formatDateTimeId(s.arrived_at) : 'Baru saja',
      title: `Armada Sudah Tiba di ${dest}`,
      desc: 'Menunggu petugas penerima memeriksa suhu kedatangan dan menandatangani Bukti Serah Terima.',
      tone: 'normal'
    });
  } else if (s.status === 'diterima_bast') {
    events.push({
      time: dispatchLabel,
      title: `Melewati Pos ${tr.midCheckpoint}`,
      desc: 'Perjalanan berjalan lancar menuju lokasi tujuan.',
      tone: 'normal'
    });
    events.push({
      time: s.arrived_at ? formatDateTimeId(s.arrived_at) : formatDateTimeId(s.bast?.signed_at),
      title: `Armada Tiba di ${dest}`,
      desc: 'Kendaraan pengantar tiba di halaman fasilitas tujuan.',
      tone: 'normal'
    });
    const bastTempText =
      Array.isArray(s.bast?.box_temps) && s.bast.box_temps.length > 0
        ? s.bast.box_temps.map((bt) => `${bt.box_code}: ${formatTemp(bt.arrival_temp_c)}`).join(', ')
        : formatTemp(s.bast?.arrival_temp_c);
    events.push({
      time: s.bast?.signed_at ? formatDateTimeId(s.bast.signed_at) : 'Selesai',
      title: `Diterima oleh ${s.bast?.receiver_name || 'Petugas Penerima'}`,
      desc: `Bukti Terima ${s.bast?.bast_number || ''} selesai dicatat. Suhu tiba: ${bastTempText}.`,
      tone: 'normal'
    });
  }

  return events.reverse();
}

function getLocationMatches(hub, allShipments, allRequisitions) {
  if (!hub) return { shipments: [], requisitions: [] };
  const matchedShipments = (allShipments || []).filter((s) => {
    if (hub.type === 'mfg') return Number(s.manufacturer_id) === hub.entityId;
    if (hub.type === 'wh') return Number(s.warehouse_id) === hub.entityId;
    if (hub.type === 'fac') return Number(s.facility_id) === hub.entityId;
    return false;
  });
  const matchedReqs = (allRequisitions || []).filter((r) => {
    if (hub.type === 'wh') return Number(r.warehouse_id) === hub.entityId;
    if (hub.type === 'fac') return Number(r.facility_id) === hub.entityId;
    return false;
  });
  return { shipments: matchedShipments, requisitions: matchedReqs };
}

function buildSelectedLocationPanelHtml(hubKey, allShipments, allRequisitions, user) {
  if (!hubKey || !MAP_LOCATIONS[hubKey]) return '';
  const hub = MAP_LOCATIONS[hubKey];
  const { shipments: relShips, requisitions: relReqs } = getLocationMatches(hub, allShipments, allRequisitions);
  const pendingPackReqs = relReqs.filter((r) => ['menunggu_persetujuan', 'disetujui_dinkes'].includes(r.status));

  let scopeHint = '';
  if (relShips.length === 0 && pendingPackReqs.length === 0) {
    if (user?.role === 'gudang' && hub.type !== 'mfg' && Number(user.warehouse_id) !== hub.entityId && hub.type === 'wh') {
      scopeHint = `Anda masuk sebagai ${escapeHtml(user.warehouse_name || 'Petugas Gudang')}. Untuk melihat kiriman milik ${escapeHtml(hub.fullName)}, masuk sebagai Admin Dinas Kesehatan atau petugas gudang wilayah tersebut.`;
    } else if (user?.role === 'puskesmas' && hub.type === 'fac' && Number(user.facility_id) !== hub.entityId) {
      scopeHint = `Anda masuk sebagai ${escapeHtml(user.facility_name || 'Petugas Puskesmas')}. Data wilayah Puskesmas lain dibatasi sesuai hak akses.`;
    } else {
      scopeHint = `Saat ini belum ada pengiriman atau antrean pesanan aktif pada ${escapeHtml(hub.fullName)}.`;
    }
  }

  return `
    <div class="ship-location-panel" id="mapLocationPanel">
      <div class="ship-location-head">
        <div>
          <strong style="font-size:15px;color:#0f172a;">${escapeHtml(hub.fullName)}</strong>
          <div class="stat-hint" style="margin-top:2px;">
            ${escapeHtml(hub.typeLabel)} &bull; ${escapeHtml(hub.address)} &bull; Koordinat: ${hub.lat}, ${hub.lng}
          </div>
        </div>
        <button type="button" id="closeLocationPanelBtn" class="btn btn-secondary">Tutup Info Lokasi</button>
      </div>

      ${relShips.length > 0
        ? `
          <div>
            <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px;">
              Pengiriman Terkait Lokasi Ini (${relShips.length})
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${relShips
                .map((s) => {
                  const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
                  const tr = computeShipmentTracking(s);
                  const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
                  const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;
                  const tempBadges = (s.boxes || [])
                    .map((b) => `${escapeHtml(b.box_code)}: ${formatTemp(b.current_temp_c)}`)
                    .join(' • ');
                  return `
                    <div class="ship-location-item">
                      <div>
                        <div>
                          <strong>${escapeHtml(s.shipment_code)}</strong>
                          <span class="badge ${st.badge}" style="margin-left:6px;">${escapeHtml(st.label)}</span>
                        </div>
                        <div class="stat-hint" style="margin-top:2px;">
                          ${escapeHtml(origin)} &rarr; ${escapeHtml(dest)} &bull; Sisa waktu: <strong>${escapeHtml(tr.remainingText)}</strong>
                        </div>
                        <div class="stat-hint" style="margin-top:2px;">
                          Pengantar: ${escapeHtml(s.courier_name)} (${escapeHtml(s.vehicle_plate)}) ${tempBadges ? `• ${tempBadges}` : ''}
                        </div>
                      </div>
                      <button type="button" class="btn btn-primary btn-focus-map" data-ship-id="${s.id}">Lacak di Peta</button>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : ''
      }

      ${pendingPackReqs.length > 0
        ? `
          <div>
            <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px;">
              Pesanan Belum Dikirim di Lokasi Ini (${pendingPackReqs.length})
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${pendingPackReqs
                .map((r) => {
                  const itemsSummary = (r.items || [])
                    .map((i) => `${escapeHtml(i.vaccine_name)} (${formatDoses(i.approved_doses || i.requested_doses)})`)
                    .join(', ');
                  const isReadyToPack = r.status === 'disetujui_dinkes' && ['dinkes', 'gudang'].includes(user?.role);
                  return `
                    <div class="ship-location-item">
                      <div>
                        <div>
                          <strong>${escapeHtml(r.order_number)}</strong>
                          <span class="badge badge-info" style="margin-left:6px;">
                            ${r.status === 'disetujui_dinkes' ? 'Siap Dikemas di Gudang' : 'Menunggu Persetujuan Dinas'}
                          </span>
                        </div>
                        <div class="stat-hint" style="margin-top:2px;">
                          ${escapeHtml(r.warehouse_name)} &rarr; ${escapeHtml(r.facility_name)}
                        </div>
                        <div class="stat-hint" style="margin-top:2px;">${itemsSummary}</div>
                      </div>
                      ${isReadyToPack
                        ? `<button type="button" class="btn btn-primary btn-go-pack-inventory">Kemas &amp; Kirim Sekarang</button>`
                        : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : ''
      }

      ${scopeHint ? `<div class="stat-hint" style="color:#334155;margin-top:0;">${scopeHint}</div>` : ''}
    </div>
  `;
}

function buildDetailedEastJavaMapSvg(shipments, selectedId, activeHubKey, allRequisitions) {
  const staticHubs = Object.values(MAP_LOCATIONS);

  const routesHtml = shipments
    .map((s) => {
      const tr = computeShipmentTracking(s);
      const isFocused = selectedId === s.id;
      return `
        <path
          d="${tr.fullPath}"
          fill="none"
          stroke="#94a3b8"
          stroke-width="${isFocused ? 5 : 3}"
          stroke-dasharray="7,5"
          stroke-linecap="round"
        />
        <path
          d="${tr.donePath}"
          fill="none"
          stroke="${tr.markerColor}"
          stroke-width="${isFocused ? 6 : 4}"
          stroke-linecap="round"
        />
      `;
    })
    .join('');

  const hubsHtml = staticHubs
    .map((h) => {
      const { shipments: relShips, requisitions: relReqs } = getLocationMatches(h, shipments, allRequisitions);
      const pendingPackCount = relReqs.filter((r) => r.status === 'disetujui_dinkes').length;
      const activityCount = relShips.length + pendingPackCount;
      const isHubSelected = activeHubKey === h.key;

      const badgeHtml =
        activityCount > 0
          ? `<g transform="translate(11, -12)">
               <circle r="8.5" fill="${relShips.length > 0 ? '#059669' : '#d97706'}" stroke="#ffffff" stroke-width="1.5" />
               <text x="0" y="3" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${activityCount}</text>
             </g>`
          : '';

      const selectedRing = isHubSelected
        ? `<circle r="21" fill="none" stroke="#0f766e" stroke-width="2.5" stroke-dasharray="4,3" />`
        : '';

      if (h.type === 'wh') {
        return `
          <g class="ship-map-hub" data-hub-key="${h.key}" transform="translate(${h.x}, ${h.y})">
            <circle r="20" fill="transparent" />
            ${selectedRing}
            <circle r="13" fill="#0d9488" opacity="${isHubSelected ? '0.30' : '0.18'}" />
            <circle r="7.5" fill="#0d9488" stroke="#ffffff" stroke-width="2" />
            ${badgeHtml}
            <g transform="translate(${h.labelDx}, ${h.labelDy})">
              <rect x="-54" y="-11" width="108" height="18" rx="4" fill="#ffffff" fill-opacity="0.95" stroke="${isHubSelected ? '#0d9488' : '#cbd5e1'}" stroke-width="${isHubSelected ? '1.5' : '0.9'}" />
              <text x="0" y="2" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">${escapeHtml(h.shortName)}</text>
            </g>
          </g>
        `;
      }
      if (h.type === 'mfg') {
        return `
          <g class="ship-map-hub" data-hub-key="${h.key}" transform="translate(${h.x}, ${h.y})">
            <circle r="20" fill="transparent" />
            ${selectedRing}
            <rect x="-8.5" y="-8.5" width="17" height="17" rx="4" fill="#334155" stroke="#ffffff" stroke-width="2" />
            ${badgeHtml}
            <text x="${h.labelDx}" y="${h.labelDy}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e293b">${escapeHtml(h.shortName)}</text>
          </g>
        `;
      }
      return `
        <g class="ship-map-hub" data-hub-key="${h.key}" transform="translate(${h.x}, ${h.y})">
          <circle r="20" fill="transparent" />
          ${selectedRing}
          <path d="M 0 -13 C 6 -13 10 -8 10 -2 C 10 4 0 13 0 13 C 0 13 -10 4 -10 -2 C -10 -8 -6 -13 0 -13 Z" fill="#0f766e" stroke="#ffffff" stroke-width="1.5" />
          <circle cx="0" cy="-3" r="3" fill="#ffffff" />
          ${badgeHtml}
          <text x="${h.labelDx}" y="${h.labelDy}" text-anchor="middle" font-size="10" font-weight="700" fill="#1e293b">${escapeHtml(h.shortName)}</text>
        </g>
      `;
    })
    .join('');

  const markersHtml = shipments
    .map((s, idx) => {
      const tr = computeShipmentTracking(s);
      const isFocused = selectedId === s.id;
      const offsetY = idx % 2 === 0 ? 0 : 14;
      const primaryTemp =
        s.boxes && s.boxes.length > 0
          ? formatTemp(s.bast ? (s.bast.box_temps?.[0]?.arrival_temp_c ?? s.bast.arrival_temp_c) : s.boxes[0].current_temp_c)
          : '-';

      return `
        <g
          class="ship-map-marker"
          data-ship-marker-id="${s.id}"
          transform="translate(${tr.x}, ${tr.y + offsetY})"
        >
          <circle r="30" fill="transparent" />
          ${['dalam_perjalanan', 'terlambat'].includes(s.status)
            ? `<circle r="24" fill="${tr.markerColor}" opacity="0.20" />`
            : ''
          }
          ${isFocused
            ? `<circle r="21" fill="none" stroke="#0f172a" stroke-width="2.2" stroke-dasharray="4,3" />`
            : ''
          }
          <circle
            r="${isFocused ? 16 : 14}"
            fill="#ffffff"
            stroke="${tr.markerColor}"
            stroke-width="${isFocused ? 3.5 : 2.5}"
          />
          <!-- Ikon Truk Pengiriman -->
          <rect x="-8" y="-5" width="10" height="7" rx="1.5" fill="${tr.markerColor}" />
          <path d="M 2 -3 L 6 -3 L 8 0 L 8 2 L 2 2 Z" fill="${tr.markerColor}" />
          <circle cx="-4.5" cy="4" r="2" fill="#0f172a" />
          <circle cx="5" cy="4" r="2" fill="#0f172a" />

          <rect x="-50" y="-36" width="100" height="19" rx="5" fill="${tr.markerColor}" />
          <text x="0" y="-23" text-anchor="middle" font-size="9.5" font-weight="700" fill="#ffffff">${escapeHtml(s.shipment_code)}</text>
          <rect x="-48" y="17" width="96" height="17" rx="4" fill="#ffffff" stroke="${tr.markerColor}" stroke-width="1.2" />
          <text x="0" y="29" text-anchor="middle" font-size="9" font-weight="700" fill="#0f172a">${escapeHtml(primaryTemp)} • ${escapeHtml(tr.progressPct)}%</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg
      id="shipmentLiveMapSvg"
      class="ship-map-svg"
      viewBox="0 0 920 380"
      style="transform: translate(${mapPanX}px, ${mapPanY}px) scale(${mapZoomLevel});"
      role="img"
      aria-label="Peta Jawa Timur dan Rute Pengiriman Vaksin"
    >
      <!-- Laut Jawa, Selat Madura & Samudra Hindia -->
      <rect width="920" height="380" fill="#dbeafe" />

      <!-- Pulau Jawa Bagian Barat/Tengah (Koridor Pabrik) & Daratan Jawa Timur -->
      <path
        d="M 0 65 L 185 75 L 250 112 L 345 102 L 420 128 L 515 162 L 645 168 L 785 165 L 875 182 L 895 290 L 835 345 L 705 348 L 550 352 L 385 345 L 210 335 L 95 298 L 0 265 Z"
        fill="#f8fafc"
        stroke="#94a3b8"
        stroke-width="2"
      />

      <!-- Pulau Madura -->
      <path
        d="M 385 52 Q 485 35 615 58 Q 645 78 605 95 Q 495 102 395 88 Q 368 72 385 52 Z"
        fill="#f1f5f9"
        stroke="#94a3b8"
        stroke-width="1.5"
      />
      <text x="500" y="75" text-anchor="middle" font-size="10.5" font-weight="600" fill="#64748b">Pulau Madura</text>

      <!-- Zona Pegunungan & Taman Nasional (Bromo / Arjuno / Semeru) -->
      <ellipse cx="475" cy="245" rx="58" ry="34" fill="#dcfce7" opacity="0.7" />
      <ellipse cx="620" cy="260" rx="44" ry="26" fill="#dcfce7" opacity="0.65" />

      <!-- Sungai Brantas -->
      <path d="M 255 198 Q 305 180 332 152" fill="none" stroke="#93c5fd" stroke-width="3" opacity="0.75" />

      <!-- Jaringan Jalan Tol Trans-Jawa & Jalan Arteri Jawa Timur -->
      <path d="M 86 120 Q 175 130 235 150 L 332 152" fill="none" stroke="#cbd5e1" stroke-width="5.5" stroke-linecap="round" />
      <path d="M 86 196 Q 170 175 235 150" fill="none" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round" />
      <path d="M 332 152 Q 405 188 445 236 L 426 318" fill="none" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />
      <path d="M 332 152 Q 470 175 560 195 Q 645 215 710 232 L 742 318" fill="none" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />
      <path d="M 332 152 L 274 215" fill="none" stroke="#cbd5e1" stroke-width="3.5" stroke-linecap="round" />
      <path d="M 332 152 L 422 124" fill="none" stroke="#cbd5e1" stroke-width="3.5" stroke-linecap="round" />

      <!-- Jembatan Suramadu -->
      <line x1="378" y1="114" x2="405" y2="88" stroke="#94a3b8" stroke-width="2.5" stroke-dasharray="3,2" />

      <!-- Label Wilayah Perairan & Kota -->
      <text x="200" y="34" text-anchor="middle" font-size="11" font-weight="600" fill="#3b82f6" opacity="0.85">Laut Jawa</text>
      <text x="515" y="130" text-anchor="middle" font-size="10.5" font-weight="600" fill="#3b82f6" opacity="0.85">Selat Madura</text>
      <text x="165" y="356" text-anchor="middle" font-size="11" font-weight="600" fill="#3b82f6" opacity="0.85">Samudra Hindia</text>
      <text x="210" y="128" text-anchor="middle" font-size="9.5" font-weight="600" fill="#64748b">Tol Trans-Jawa</text>
      <text x="560" y="184" text-anchor="middle" font-size="9.5" font-weight="600" fill="#64748b">Koridor Pasuruan – Probolinggo</text>
      <text x="615" y="264" text-anchor="middle" font-size="9" font-weight="600" fill="#15803d" opacity="0.8">Pegunungan Bromo-Semeru</text>

      ${routesHtml}
      ${hubsHtml}
      ${markersHtml}
    </svg>
  `;
}

function buildSelectedShipmentTrackerHtml(s, role) {
  if (!s) {
    const roleHint =
      role === 'produsen'
        ? 'Belum ada kiriman dari pabrik Anda. Untuk melihat contoh pengiriman aktif, buka pesanan di menu <strong>Pesanan ke Pabrik</strong> atau masuk sebagai <strong>Admin Dinas Kesehatan</strong> / <strong>Petugas Gudang</strong>.'
        : 'Belum ada pengiriman yang cocok dengan filter atau pencarian saat ini.';
    return `
      <div class="card ship-detail-panel">
        <div class="ship-hero-banner">
          <div>
            <div class="ship-hero-title">Pelacakan Paket Vaksin</div>
            <div class="ship-hero-sub">Pilih salah satu pengiriman untuk melihat riwayat perjalanan secara rinci</div>
          </div>
        </div>
        <div class="empty-state">${roleHint}</div>
      </div>
    `;
  }

  const tr = computeShipmentTracking(s);
  const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
  const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;

  const bannerCls =
    s.status === 'terkarantina' || tr.hasDangerBox
      ? 'quarantined'
      : s.status === 'terlambat'
        ? 'delayed'
        : s.status === 'tiba'
          ? 'arrived'
          : '';

  // 4-step milestone status
  let activeStep = 2; // 0: Dikemas, 1: Diserahkan, 2: Dalam Perjalanan, 3: Tiba & Diterima
  if (s.status === 'siap_kirim') activeStep = 0;
  else if (['dalam_perjalanan', 'terlambat', 'terkarantina'].includes(s.status)) activeStep = 2;
  else if (s.status === 'tiba') activeStep = 3;
  else if (s.status === 'diterima_bast') activeStep = 4;

  const milestones = [
    { label: 'Dikemas', num: '1' },
    { label: 'Diserahkan', num: '2' },
    { label: 'Di Jalan', num: '3' },
    { label: 'Tiba & Terima', num: '4' }
  ];

  const timeline = buildTrackingTimeline(s, tr);

  const canToggleDelay =
    ['dalam_perjalanan', 'terlambat'].includes(s.status) &&
    (role === 'dinkes' ||
      (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas') ||
      (role === 'produsen' && s.shipment_type === 'pabrik_ke_gudang'));

  const canMarkArrived =
    ['dalam_perjalanan', 'terlambat'].includes(s.status) &&
    (role === 'dinkes' ||
      (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas') ||
      (role === 'produsen' && s.shipment_type === 'pabrik_ke_gudang'));

  const isPrimaryPuskesmasStop =
    role === 'puskesmas' &&
    s.shipment_type === 'gudang_ke_puskesmas' &&
    Number(s.facility_id) === Number(state.user?.facility_id);

  const canSignBast =
    ['dalam_perjalanan', 'terlambat', 'tiba'].includes(s.status) &&
    (isPrimaryPuskesmasStop ||
      (role === 'gudang' && s.shipment_type === 'pabrik_ke_gudang'));

  const canEditSchedule =
    ['siap_kirim', 'dalam_perjalanan', 'terlambat'].includes(s.status) &&
    (role === 'dinkes' ||
      (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas') ||
      (role === 'produsen' && s.shipment_type === 'pabrik_ke_gudang'));

  const routeStops = Array.isArray(s.route_stops) && s.route_stops.length > 0
    ? s.route_stops
    : [{ stop_order: 1, stop_label: dest, estimated_arrival_at: s.eta_date }];
  const routeChainText = routeStops.map((rs) => `${rs.stop_order}. ${escapeHtml(rs.stop_label || rs.stop_name || dest)}`).join(' &rarr; ');
  const holdHours = Number(s.cooling_hold_hours || 48);
  const estHours = Number(s.estimated_transit_hours || 6);
  const holdBadgeCls = s.exceeds_hold_limit ? 'badge-danger' : 'badge-safe';
  const holdLabelText = s.exceeds_hold_limit
    ? `Risiko Melebihi Ketahanan (${estHours}/${holdHours} jam)`
    : `Ketahanan Pendingin Aman (${estHours}/${holdHours} jam)`;

  return `
    <div class="card ship-detail-panel" id="shipmentTrackerPanel">
      <!-- Banner Status ala Shopee / Tokopedia -->
      <div class="ship-hero-banner ${bannerCls}">
        <div>
          <div class="ship-hero-title">${escapeHtml(s.shipment_code)} &bull; ${escapeHtml(st.label)}</div>
          <div class="ship-hero-sub">
            ${escapeHtml(origin)} &rarr; ${escapeHtml(dest)} &bull; Sisa waktu: <strong>${escapeHtml(tr.remainingText)}</strong>
          </div>
        </div>
        <span class="badge" style="background:rgba(255,255,255,0.2);color:#ffffff;">${tr.progressPct}% Rute</span>
      </div>

      <!-- 4-Step Milestone Horizontal -->
      <div class="ship-step-track">
        ${milestones
          .map((m, idx) => {
            let cls = '';
            let icon = m.num;
            if (idx < activeStep) {
              cls = 'done';
              icon = '✓';
            } else if (idx === activeStep) {
              cls = s.status === 'terlambat' ? 'warn' : s.status === 'terkarantina' ? 'danger' : 'current';
            }
            return `
              <div class="ship-step-item ${cls}">
                <span class="ship-step-circle">${icon}</span>
                <span>${m.label}</span>
              </div>
            `;
          })
          .join('')}
      </div>

      <!-- Info Pengantar & Aksi Cepat -->
      <div class="ship-courier-card">
        <div class="ship-courier-profile">
          <div class="ship-courier-avatar">${escapeHtml(getInitials(s.courier_name))}</div>
          <div>
            <div style="font-weight:700;font-size:15px;">${escapeHtml(s.courier_name)}</div>
            <div class="stat-hint" style="margin-top:0;">
              ${escapeHtml(s.vehicle_plate)} &bull; ${escapeHtml(s.driver_phone)} &bull; ${tr.speedKmh} km/jam
            </div>
            <div class="stat-hint" style="margin-top:2px;">
              Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong> &bull; Koordinat: ${tr.lat}, ${tr.lng}
            </div>
            <div class="stat-hint" style="margin-top:2px;">
              Rute (${routeStops.length} titik): <strong>${routeChainText}</strong>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;align-items:center;">
              <span class="badge ${holdBadgeCls}">${escapeHtml(holdLabelText)}</span>
              ${s.scheduled_departure_at ? `<span class="stat-hint" style="margin-top:0;">Berangkat: ${escapeHtml(s.scheduled_departure_at)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-secondary btn-contact-driver" data-ship-id="${s.id}">Hubungi Pengantar</button>
          ${canEditSchedule
            ? `<button type="button" class="btn btn-secondary btn-edit-route-schedule" data-ship-id="${s.id}">Atur Jadwal &amp; Rute</button>`
            : ''
          }
          ${canToggleDelay
            ? `<button type="button" class="btn ${s.status === 'terlambat' ? 'btn-primary' : 'btn-warn'} btn-toggle-delay" data-ship-id="${s.id}" data-next-status="${s.status === 'terlambat' ? 'dalam_perjalanan' : 'terlambat'}">
                ${s.status === 'terlambat' ? 'Kembali Lancar' : 'Tandai Terlambat'}
              </button>`
            : ''
          }
          ${canMarkArrived
            ? `<button type="button" class="btn btn-secondary btn-ship-arrived" data-ship-id="${s.id}">Tandai Sudah Tiba</button>`
            : ''
          }
          ${canSignBast
            ? `<button type="button" class="btn btn-primary btn-ship-bast" data-ship-id="${s.id}">Konfirmasi Terima</button>`
            : ''
          }
        </div>
      </div>

      <!-- Linimasa Riwayat Perjalanan Detail -->
      <div class="ship-timeline-wrap">
        <div style="font-weight:800;font-size:14px;color:var(--text-main);margin-bottom:12px;">
          Riwayat Perjalanan Pengiriman
        </div>
        <div class="ship-timeline-list">
          ${timeline
            .map(
              (ev, idx) => `
              <div class="ship-timeline-item ${idx === 0 ? 'latest' : ''} ${ev.tone}">
                <div class="ship-timeline-time">${escapeHtml(ev.time)}</div>
                <div class="ship-timeline-axis">
                  <span class="ship-timeline-dot"></span>
                  <span class="ship-timeline-line"></span>
                </div>
                <div>
                  <div class="ship-timeline-title">${escapeHtml(ev.title)}</div>
                  <div class="ship-timeline-desc">${escapeHtml(ev.desc)}</div>
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      </div>

      <!-- Rincian Barang / Vaksin di Dalam Kotak Pendingin -->
      <div class="ship-package-section">
        <div style="font-weight:800;font-size:14px;color:var(--text-main);">
          Rincian Isi Paket &amp; Suhu Kotak Pendingin (${(s.boxes || []).length} Kotak)
        </div>
        ${(s.boxes || []).length === 0
          ? '<div class="stat-hint">Belum ada kotak pendingin yang terpasang pada pengiriman ini.</div>'
          : (s.boxes || [])
              .map((b) => {
                const bt = s.bast?.box_temps?.find((x) => Number(x.box_id) === Number(b.id));
                const dispTemp = s.bast ? (bt ? bt.arrival_temp_c : s.bast.arrival_temp_c) : b.current_temp_c;
                const badge = getBoxHealthBadge(b);
                const itemsHtml = (b.items || [])
                  .map(
                    (it) =>
                      `<li><strong>${escapeHtml(it.vaccine_name)}</strong> — ${formatDoses(it.quantity_doses)} (Batch ${escapeHtml(it.batch_code)})</li>`
                  )
                  .join('');

                return `
                  <div class="ship-package-box">
                    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                      <div>
                        <strong>${escapeHtml(b.box_code)}</strong>
                        <span class="stat-hint">(${escapeHtml(b.label || 'Kotak Pendingin')})</span>
                      </div>
                      <span class="badge ${badge.badge}">
                        ${s.bast ? 'Tiba: ' : ''}${escapeHtml(formatTemp(dispTemp))} &bull; ${escapeHtml(badge.label)}
                      </span>
                    </div>
                    <div class="stat-hint">Batas aman: ${formatTemp(b.min_safe_temp_c)} s.d. ${formatTemp(b.max_safe_temp_c)}</div>
                    <ul style="padding-left:18px;margin-top:6px;font-size:13px;">
                      ${itemsHtml || '<li>Tidak ada rincian isi vaksin.</li>'}
                    </ul>
                  </div>
                `;
              })
              .join('')
        }
      </div>
    </div>
  `;
}

export async function renderShipmentsView(container) {
  stopAutoTrackIfLeftView();
  const seq = ++shipmentsRenderSeq;
  container.innerHTML = '<div class="empty-state">Memuat peta rute, jadwal armada, dan bukti serah terima...</div>';

  try {
    const role = state.user?.role;
    const [res, reqsRes] = await Promise.all([
      apiRequest('/shipments'),
      ['dinkes', 'gudang', 'puskesmas'].includes(role)
        ? apiRequest('/requisitions').catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] })
    ]);
    if (seq !== shipmentsRenderSeq || state.activeView !== 'shipments') return;
    const allShipments = res.data || [];
    const shipments = allShipments;
    const allRequisitions = reqsRes?.data || [];
    const q = state.searchQuery.trim().toLowerCase();

    const searchFiltered = allShipments.filter((s) => {
      if (!q) return true;
      const stLabel = SHIPMENT_STATUS_MAP[s.status]?.label || s.status;
      const boxCodes = (s.boxes || []).map((b) => b.box_code).join(' ');
      const stopNames = (s.route_stops || []).map((st) => st.stop_name).join(' ');
      return `${s.shipment_code} ${s.delivery_note_number} ${s.warehouse_name} ${s.facility_name || ''} ${s.manufacturer_name || ''} ${s.fleet_name || ''} ${s.courier_name} ${s.vehicle_plate} ${s.status} ${stLabel} ${s.bast?.bast_number || ''} ${s.order_number || ''} ${s.po_number || ''} ${boxCodes} ${stopNames}`.toLowerCase().includes(q);
    });

    const statusCounts = {
      all: searchFiltered.length,
      dalam_perjalanan: searchFiltered.filter((s) => s.status === 'dalam_perjalanan').length,
      terlambat: searchFiltered.filter((s) => s.status === 'terlambat').length,
      tiba: searchFiltered.filter((s) => s.status === 'tiba').length,
      diterima_bast: searchFiltered.filter((s) => s.status === 'diterima_bast').length,
      terkarantina: searchFiltered.filter((s) => s.status === 'terkarantina').length
    };

    const scheduledCount = shipments.filter((s) => s.status === 'siap_kirim').length;
    const inTransitCount = shipments.filter((s) => s.status === 'dalam_perjalanan').length;
    const safeCoolingCount = shipments.filter((s) => {
      if (!['siap_kirim', 'dalam_perjalanan'].includes(s.status)) return false;
      const ret = getRetentionBadgeInfo(s);
      return ret && ret.badge === 'badge-safe';
    }).length;

    const filtered = searchFiltered.filter((s) =>
      activeStatusFilter === 'all' ? true : s.status === activeStatusFilter
    );

    if (!filtered.some((s) => s.id === focusedShipmentId)) {
      const inTransit = filtered.find((s) => ['dalam_perjalanan', 'terlambat', 'tiba'].includes(s.status));
      focusedShipmentId = inTransit ? inTransit.id : filtered[0]?.id || null;
    }
    const selectedShipment = filtered.find((s) => s.id === focusedShipmentId) || null;

    const filterTabs = [
      { id: 'all', label: `Semua (${statusCounts.all})` },
      { id: 'dalam_perjalanan', label: `Sedang Dikirim (${statusCounts.dalam_perjalanan})` },
      { id: 'terlambat', label: `Terlambat (${statusCounts.terlambat})` },
      { id: 'tiba', label: `Sudah Tiba (${statusCounts.tiba})` },
      { id: 'diterima_bast', label: `Selesai Diterima (${statusCounts.diterima_bast})` },
      { id: 'terkarantina', label: `Dikarantina (${statusCounts.terkarantina})` }
    ];

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Lacak Pengiriman, Peta Lokasi &amp; Bukti Serah Terima</h2>
          <p class="section-subtitle">Susun jadwal armada, pantau rute pada peta Jawa Timur, riwayat perjalanan lengkap, ketahanan pendingin, dan bukti serah terima</p>
        </div>
        <div class="section-actions">
          ${role === 'dinkes'
            ? '<button type="button" id="openScheduleModalBtn" class="btn btn-primary">Susun Jadwal &amp; Armada</button>'
            : ''
          }
          ${['dinkes', 'gudang'].includes(role)
            ? '<button type="button" id="goScheduleQueueBtn" class="btn btn-secondary">Susun Jadwal Pesanan</button>'
            : ''
          }
          <button type="button" id="toggleAutoTrackBtn" class="btn ${autoTrackTimerId ? 'btn-primary' : 'btn-secondary'}">
            ${autoTrackTimerId ? 'Pembaruan Otomatis: Aktif (5d)' : 'Pembaruan Otomatis: Nonaktif'}
          </button>
          <button type="button" id="refreshGpsPosBtn" class="btn btn-primary">
            Perbarui Posisi Pengiriman
          </button>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">Total Pengiriman</div>
          <div class="stat-value">${shipments.length}</div>
          <div class="stat-hint">Seluruh jadwal dan kiriman tercatat</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Terjadwal Siap Kirim</div>
          <div class="stat-value">${scheduledCount}</div>
          <div class="stat-hint">Menunggu keberangkatan armada</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Sedang Dalam Perjalanan</div>
          <div class="stat-value">${inTransitCount}</div>
          <div class="stat-hint">Armada aktif menuju tujuan</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Ketahanan Pendingin Aman</div>
          <div class="stat-value">${safeCoolingCount}</div>
          <div class="stat-hint">Jadwal aktif dengan cadangan cukup</div>
        </div>
      </div>

      <!-- FILTER STATUS PERJALANAN -->
      <div class="ship-map-toolbar">
        <div class="ship-filter-strip">
          ${filterTabs
            .map(
              (ft) => `
              <button
                type="button"
                class="tab-btn ship-filter-btn ${activeStatusFilter === ft.id ? 'active' : ''}"
                data-ship-filter="${ft.id}"
              >
                ${escapeHtml(ft.label)}
              </button>
            `
            )
            .join('')}
        </div>
        <div class="stat-hint" style="margin-top:0;">
          Pembaruan posisi: <strong>${lastPositionUpdateTime ? escapeHtml(lastPositionUpdateTime) : 'Tersinkronisasi langsung'}</strong>
        </div>
      </div>

      <!-- TATA LETAK PELACAKAN 2 KOLOM ALA SHOPEE / TOKOPEDIA -->
      <div class="ship-tracker-split">
        <!-- KOLOM KIRI: PETA RUTE JAWA TIMUR YANG JELAS -->
        <section class="card ship-map-card" style="margin-bottom:0;" aria-label="Peta Lokasi Pengiriman Vaksin">
          <div class="ship-map-head">
            <div>
              <h3 class="card-title" style="margin-bottom:2px;">Peta Rute Pengiriman Jawa Timur</h3>
              <div class="stat-hint" style="margin-top:0;">Geser peta untuk melihat wilayah lain, gulir untuk perbesaran, atau klik lokasi &amp; penanda truk</div>
            </div>
            <div class="ship-map-controls">
              <span class="stat-hint" style="margin-top:0;">Perbesaran: <strong id="mapZoomLabel">${Math.round(mapZoomLevel * 100)}%</strong></span>
              <button type="button" id="mapZoomInBtn" class="btn btn-secondary ship-map-zoom-btn" aria-label="Perbesar Peta">+</button>
              <button type="button" id="mapZoomOutBtn" class="btn btn-secondary ship-map-zoom-btn" aria-label="Perkecil Peta">&minus;</button>
              <button type="button" id="mapZoomResetBtn" class="btn btn-secondary ship-map-zoom-btn" aria-label="Reset Ukuran Peta">Reset</button>
            </div>
          </div>
          <div class="ship-map-canvas-wrap" id="shipMapCanvasWrap">
            ${buildDetailedEastJavaMapSvg(filtered, focusedShipmentId, selectedHubKey, allRequisitions)}
          </div>
          ${buildSelectedLocationPanelHtml(selectedHubKey, allShipments, allRequisitions, state.user)}
          <div class="ship-map-foot">
            <div class="ship-map-legend">
              <span class="ship-legend-item"><span class="ship-legend-dot" style="background:#059669;"></span> Sedang Dikirim</span>
              <span class="ship-legend-item"><span class="ship-legend-dot" style="background:#d97706;"></span> Terlambat</span>
              <span class="ship-legend-item"><span class="ship-legend-dot" style="background:#0284c7;"></span> Sudah Tiba</span>
              <span class="ship-legend-item"><span class="ship-legend-dot" style="background:#0d9488;"></span> Selesai / Gudang</span>
              <span class="ship-legend-item"><span class="ship-legend-dot" style="background:#dc2626;"></span> Dikarantina / Bahaya</span>
            </div>
            <div>Menampilkan ${filtered.length} armada pengiriman</div>
          </div>
        </section>

        <!-- KOLOM KANAN: LINIMASA PERJALANAN & RINCIAN ISI PAKET -->
        ${buildSelectedShipmentTrackerHtml(selectedShipment, role)}
      </div>

      <!-- TABEL DAFTAR SEMUA PENGIRIMAN -->
      <div class="card">
        <h3 class="card-title">Daftar Jadwal &amp; Pengiriman (${filtered.length})</h3>
        ${filtered.length === 0
          ? '<div class="empty-state">Belum ada data pengiriman yang sesuai saat ini.</div>'
          : `
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Kode &amp; Surat Jalan</th>
                    <th>Rute Asal &rarr; Tujuan</th>
                    <th>Kotak &amp; Ketahanan Pendingin</th>
                    <th>Armada &amp; Jadwal Tiba</th>
                    <th>Status</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((s) => {
                      const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
                      const tr = computeShipmentTracking(s);
                      const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
                      const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;
                      const isRowSelected = s.id === focusedShipmentId;
                      const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
                      const routeHtml =
                        stops.length > 0
                          ? stops
                              .map((stItem, i) => `<div class="stat-hint">${stops.length > 1 ? `${i + 1}. ` : '&rarr; '}${escapeHtml(stItem.stop_name || stItem.stop_label || dest)}</div>`)
                              .join('')
                          : `<div class="stat-hint">&rarr; ${escapeHtml(dest || '-')}</div>`;
                      const boxesText = (s.boxes || [])
                        .map((b) => {
                          const vaxCount = (b.items || []).length;
                          const bt = s.bast?.box_temps?.find((x) => Number(x.box_id) === Number(b.id));
                          const displayTemp = s.bast
                            ? (bt ? bt.arrival_temp_c : s.bast.arrival_temp_c)
                            : b.current_temp_c;
                          const tempText = s.bast ? `Tiba: ${formatTemp(displayTemp)}` : formatTemp(displayTemp);
                          return `<strong>${escapeHtml(b.box_code)}</strong> (${tempText}, ${vaxCount} jenis vaksin)`;
                        })
                        .join('<br/>');

                      const retInfo = getRetentionBadgeInfo(s);
                      const retentionHtml = retInfo
                        ? `
                          <div style="margin-top:6px;">
                            <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
                            <div class="stat-hint">${escapeHtml(s.cooling_type || `${s.cooling_durability_hours} jam`)} &bull; ${escapeHtml(retInfo.marginText)}</div>
                            ${retInfo.liveRemainingText ? `<div class="stat-hint">${escapeHtml(retInfo.liveRemainingText)}</div>` : ''}
                          </div>
                        `
                        : '';

                      const hasPackedBoxes = (s.boxes || []).length > 0;
                      const canStartDispatch =
                        s.status === 'siap_kirim' &&
                        (s.shipment_type !== 'gudang_ke_puskesmas' || hasPackedBoxes) &&
                        (role === 'dinkes' || (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas'));
                      const awaitingPacking =
                        s.status === 'siap_kirim' && s.shipment_type === 'gudang_ke_puskesmas' && !hasPackedBoxes;

                      const canEditSchedule =
                        role === 'dinkes' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        ['siap_kirim', 'dalam_perjalanan'].includes(s.status);

                      const canMarkArrived =
                        ['dalam_perjalanan', 'terlambat'].includes(s.status) &&
                        (role === 'dinkes' ||
                          (role === 'gudang' && s.shipment_type === 'gudang_ke_puskesmas') ||
                          (role === 'produsen' && s.shipment_type === 'pabrik_ke_gudang'));

                      const isPrimaryPuskesmasStop =
                        role === 'puskesmas' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        Number(s.facility_id) === Number(state.user?.facility_id);
                      const isSecondaryRouteStop =
                        role === 'puskesmas' &&
                        s.shipment_type === 'gudang_ke_puskesmas' &&
                        ['dalam_perjalanan', 'tiba'].includes(s.status) &&
                        Number(s.facility_id) !== Number(state.user?.facility_id);

                      const canSignBast =
                        ['dalam_perjalanan', 'terlambat', 'tiba'].includes(s.status) &&
                        (isPrimaryPuskesmasStop ||
                          (role === 'gudang' && s.shipment_type === 'pabrik_ke_gudang'));

                      const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);

                      return `
                        <tr class="${isRowSelected ? 'ship-row-selected' : ''}" data-ship-row-id="${s.id}">
                          <td>
                            <strong>${escapeHtml(s.shipment_code)}</strong>
                            <div class="stat-hint">Surat Jalan: ${escapeHtml(s.delivery_note_number)}</div>
                            ${s.order_number ? `<div class="stat-hint">Pesanan: ${escapeHtml(s.order_number)}</div>` : ''}
                            ${s.bast ? `<div class="stat-hint">BAST: <strong>${escapeHtml(s.bast.bast_number)}</strong></div>` : ''}
                          </td>
                          <td>
                            <div><strong>${escapeHtml(origin)}</strong></div>
                            ${routeHtml}
                            ${s.route_distance_km ? `<div class="stat-hint">Jarak total: ${Number(s.route_distance_km).toFixed(1)} km</div>` : ''}
                          </td>
                          <td>
                            ${boxesText || '<span class="stat-hint">Kotak disiapkan gudang</span>'}
                            ${retentionHtml}
                          </td>
                          <td>
                            ${s.fleet_name ? `<div><strong>${escapeHtml(s.fleet_name)}</strong></div>` : ''}
                            <div>${escapeHtml(s.courier_name)} (${escapeHtml(s.vehicle_plate)})</div>
                            ${s.departure_at ? `<div class="stat-hint">Berangkat: ${formatDateTimeId(s.departure_at)}</div>` : ''}
                            ${s.target_arrival_at
                              ? `<div class="stat-hint">Target tiba: ${formatDateTimeId(s.target_arrival_at)} • ${escapeHtml(tr.remainingText)}</div>`
                              : `<div class="stat-hint">Perkiraan tiba: ${formatDateId(s.eta_date)}${s.eta_time ? ` • ${escapeHtml(s.eta_time)} WIB` : ''} • ${escapeHtml(tr.remainingText)} • Ketahanan ${Number(s.cooling_durability_hours || s.cooling_hold_hours || 48)} jam</div>`
                            }
                          </td>
                          <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                          <td>
                            <div class="row-actions">
                              <button type="button" class="btn btn-secondary btn-focus-map" data-ship-id="${s.id}">Lacak</button>
                              <button type="button" class="btn btn-secondary btn-ship-detail" data-ship-id="${s.id}">Detail</button>
                              ${canEditSchedule
                                ? `<button type="button" class="btn btn-secondary btn-ship-edit-sched" data-ship-id="${s.id}">Atur Jadwal</button>`
                                : ''
                              }
                              ${canStartDispatch
                                ? `<button type="button" class="btn btn-primary btn-ship-depart" data-ship-id="${s.id}">Berangkatkan Armada</button>`
                                : ''
                              }
                              ${awaitingPacking
                                ? '<span class="stat-hint">Menunggu pengemasan gudang</span>'
                                : ''
                              }
                              ${canMarkArrived
                                ? `<button type="button" class="btn btn-secondary btn-ship-arrived" data-ship-id="${s.id}">Tandai Sudah Tiba</button>`
                                : ''
                              }
                              ${canSignBast
                                ? `<button type="button" class="btn btn-primary btn-ship-bast" data-ship-id="${s.id}">Konfirmasi Terima &amp; Cetak Bukti</button>`
                                : ''
                              }
                              ${isSecondaryRouteStop
                                ? '<span class="badge badge-neutral">Titik Rute Lanjutan</span>'
                                : ''
                              }
                              ${hasScheduleDoc
                                ? `<button type="button" class="btn btn-secondary btn-ship-dispatch-doc" data-ship-id="${s.id}">Surat Tugas</button>`
                                : ''
                              }
                              ${s.bast
                                ? `<button type="button" class="btn btn-secondary btn-ship-reprint" data-ship-id="${s.id}">Cetak Bukti</button>`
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

<<<<<<< HEAD
    // Filter tabs
    container.querySelectorAll('.ship-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeStatusFilter = btn.dataset.shipFilter || 'all';
        renderShipmentsView(container);
      });
    });

    // Map Pan & Zoom Controls (Drag-to-Pan + Wheel Zoom + Buttons)
    const mapWrap = document.getElementById('shipMapCanvasWrap');
    const mapSvg = document.getElementById('shipmentLiveMapSvg');
    const zoomLabel = document.getElementById('mapZoomLabel');
    let suppressNextMapClick = false;

    const clampPan = () => {
      const wrapW = mapWrap?.clientWidth || 640;
      const wrapH = mapWrap?.clientHeight || 360;
      const maxPanX = Math.max(120, Math.round((wrapW * (mapZoomLevel - 1)) / 2 + 120));
      const maxPanY = Math.max(80, Math.round((wrapH * (mapZoomLevel - 1)) / 2 + 80));
      mapPanX = Math.max(-maxPanX, Math.min(maxPanX, mapPanX));
      mapPanY = Math.max(-maxPanY, Math.min(maxPanY, mapPanY));
    };

    const applyMapTransform = () => {
      clampPan();
      if (mapSvg) {
        mapSvg.style.transform = `translate(${mapPanX}px, ${mapPanY}px) scale(${mapZoomLevel})`;
      }
      if (zoomLabel) {
        zoomLabel.textContent = `${Math.round(mapZoomLevel * 100)}%`;
      }
    };

    if (mapWrap && mapSvg) {
      let isDragging = false;
      let hasCapturedPointer = false;
      let dragStartX = 0;
      let dragStartY = 0;
      let origPanX = 0;
      let origPanY = 0;

      mapWrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        isDragging = true;
        hasCapturedPointer = false;
        suppressNextMapClick = false;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        origPanX = mapPanX;
        origPanY = mapPanY;
      });

      mapWrap.addEventListener('pointermove', (e) => {
        if (!isDragging) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        if (Math.hypot(dx, dy) > 5) {
          suppressNextMapClick = true;
          if (!hasCapturedPointer) {
            hasCapturedPointer = true;
            mapWrap.classList.add('is-dragging');
            mapSvg.classList.add('is-dragging');
            try {
              mapWrap.setPointerCapture(e.pointerId);
            } catch (_) {}
          }
          mapPanX = origPanX + dx;
          mapPanY = origPanY + dy;
          applyMapTransform();
        }
      });

      const endDrag = (e) => {
        if (!isDragging) return;
        isDragging = false;
        mapWrap.classList.remove('is-dragging');
        mapSvg.classList.remove('is-dragging');
        if (hasCapturedPointer) {
          try {
            if (e?.pointerId !== undefined) mapWrap.releasePointerCapture(e.pointerId);
          } catch (_) {}
        }
        hasCapturedPointer = false;
        if (suppressNextMapClick) {
          setTimeout(() => {
            suppressNextMapClick = false;
          }, 80);
        }
      };

      mapWrap.addEventListener('pointerup', endDrag);
      mapWrap.addEventListener('pointercancel', endDrag);

      mapWrap.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.15 : -0.15;
          mapZoomLevel = Math.max(0.85, Math.min(2.2, Number((mapZoomLevel + delta).toFixed(2))));
          applyMapTransform();
        },
        { passive: false }
      );
    }

    document.getElementById('mapZoomInBtn')?.addEventListener('click', () => {
      mapZoomLevel = Math.min(2.2, Number((mapZoomLevel + 0.15).toFixed(2)));
      applyMapTransform();
    });
    document.getElementById('mapZoomOutBtn')?.addEventListener('click', () => {
      mapZoomLevel = Math.max(0.85, Number((mapZoomLevel - 0.15).toFixed(2)));
      applyMapTransform();
    });
    document.getElementById('mapZoomResetBtn')?.addEventListener('click', () => {
      mapZoomLevel = 1.0;
      mapPanX = 0;
      mapPanY = 0;
      applyMapTransform();
    });

    // Live position refresh
    const advanceLivePositions = (silent = false) => {
      for (const s of allShipments) {
        if (['dalam_perjalanan', 'terlambat'].includes(s.status)) {
          const cur = liveProgressBonus.get(s.id) || 0;
          liveProgressBonus.set(s.id, cur >= 32 ? 0 : cur + 6);
        }
      }
      lastPositionUpdateTime = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      if (!silent) {
        showToast('Posisi Diperbarui', 'Koordinat armada dan perkiraan sisa waktu perjalanan berhasil disegarkan.', 'sukses');
      }
      if (state.activeView === 'shipments') {
        renderShipmentsView(container);
      } else {
        stopAutoTrackIfLeftView();
      }
    };

    document.getElementById('refreshGpsPosBtn')?.addEventListener('click', () => advanceLivePositions(false));

    document.getElementById('toggleAutoTrackBtn')?.addEventListener('click', () => {
      if (autoTrackTimerId) {
        clearInterval(autoTrackTimerId);
        autoTrackTimerId = null;
        showToast('Pembaruan Otomatis Dimatikan', 'Pembaruan posisi berkala telah dihentikan.', 'info');
        renderShipmentsView(container);
      } else {
        autoTrackTimerId = setInterval(() => {
          if (state.activeView !== 'shipments') {
            stopAutoTrackIfLeftView();
            return;
          }
          advanceLivePositions(true);
        }, 5000);
        showToast('Pembaruan Otomatis Aktif', 'Posisi armada pada peta akan diperbarui setiap 5 detik.', 'sukses');
        advanceLivePositions(true);
      }
    });

    // Map marker click & table/card focus
    const focusShipment = (shipId) => {
      const s = allShipments.find((x) => x.id === shipId);
      if (!s) return;
      focusedShipmentId = shipId;
      const tr = computeShipmentTracking(s);
      showToast(
        `Melacak ${s.shipment_code}`,
        `Pengantar: ${s.courier_name} • Koordinat: ${tr.lat}, ${tr.lng} • Sisa waktu: ${tr.remainingText}`,
        s.status === 'terlambat' ? 'peringatan' : 'info'
      );
      renderShipmentsView(container);
      setTimeout(() => {
        document.getElementById('shipmentTrackerPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    };

    container.querySelectorAll('.ship-map-hub').forEach((g) => {
      g.addEventListener('click', () => {
        if (suppressNextMapClick) return;
        const hubKey = g.dataset.hubKey;
        const hub = MAP_LOCATIONS[hubKey];
        if (!hub) return;
        selectedHubKey = selectedHubKey === hubKey ? null : hubKey;
        if (selectedHubKey) {
          const { shipments: relShips } = getLocationMatches(hub, filtered, allRequisitions);
          if (relShips.length > 0) {
            focusedShipmentId = relShips[0].id;
          }
          showToast('Lokasi Dipilih', `Menampilkan informasi pengiriman untuk ${hub.fullName}.`, 'info');
        }
        renderShipmentsView(container);
      });
    });

    document.getElementById('closeLocationPanelBtn')?.addEventListener('click', () => {
      selectedHubKey = null;
      renderShipmentsView(container);
    });

    container.querySelectorAll('.btn-go-pack-inventory').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelector('#sidebarNav .nav-item[data-view="inventory"]')?.click();
      });
    });

    document.getElementById('goScheduleQueueBtn')?.addEventListener('click', () => {
      document.querySelector('#sidebarNav .nav-item[data-view="inventory"]')?.click();
    });

    container.querySelectorAll('.btn-edit-route-schedule').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allShipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openRouteScheduleModal(s, allShipments, () => renderShipmentsView(container));
      });
    });

    container.querySelectorAll('.ship-map-marker').forEach((g) => {
      g.addEventListener('click', () => {
        if (suppressNextMapClick) return;
        focusShipment(Number(g.dataset.shipMarkerId));
      });
    });

    container.querySelectorAll('.btn-focus-map').forEach((btn) => {
      btn.addEventListener('click', () => focusShipment(Number(btn.dataset.shipId)));
    });

    container.querySelectorAll('.btn-contact-driver').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allShipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openDriverContactModal(s);
      });
    });

    container.querySelectorAll('.btn-toggle-delay').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const shipId = Number(btn.dataset.shipId);
        const nextStatus = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          const upd = await apiRequest(`/shipments/${shipId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus })
          });
          showToast(
            nextStatus === 'terlambat' ? 'Ditandai Terlambat' : 'Perjalanan Kembali Lancar',
            upd.message,
            nextStatus === 'terlambat' ? 'peringatan' : 'sukses'
          );
          renderShipmentsView(container);
        } catch (err) {
          showToast('Gagal Memperbarui Status', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    });

    document.getElementById('openScheduleModalBtn')?.addEventListener('click', () => {
      openShipmentScheduleModal({
        mode: 'create',
        onSaved: () => renderShipmentsView(container)
      });
    });

    container.querySelectorAll('.btn-ship-detail').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allShipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openShipmentDetailModal(s);
      });
    });

    container.querySelectorAll('.btn-ship-edit-sched').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) {
          openShipmentScheduleModal({
            mode: 'edit',
            shipment: s,
            onSaved: () => renderShipmentsView(container)
          });
        }
      });
    });

    container.querySelectorAll('.btn-ship-depart').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const shipId = Number(btn.dataset.shipId);
        try {
          const upd = await apiRequest(`/shipments/${shipId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'dalam_perjalanan' })
          });
          showToast('Armada Diberangkatkan', upd.message, 'sukses');
          renderShipmentsView(container);
        } catch (err) {
          showToast('Gagal Memperbarui Status', err.message, 'bahaya');
        }
      });
    });

    container.querySelectorAll('.btn-ship-arrived').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const shipId = Number(btn.dataset.shipId);
        try {
          const upd = await apiRequest(`/shipments/${shipId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'tiba' })
          });
          showToast('Status Diperbarui', upd.message, 'sukses');
          renderShipmentsView(container);
        } catch (err) {
          showToast('Gagal Memperbarui Status', err.message, 'bahaya');
        }
      });
    });

    container.querySelectorAll('.btn-ship-bast').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allShipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openBastSignModal(s, () => renderShipmentsView(container));
      });
    });

    container.querySelectorAll('.btn-ship-dispatch-doc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s) openDispatchOrderPreviewModal(s);
      });
    });

    container.querySelectorAll('.btn-ship-reprint').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allShipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s && s.bast) printBastDocument(s, s.bast);
      });
    });
  } catch (err) {
    if (seq !== shipmentsRenderSeq || state.activeView !== 'shipments') return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function openRouteScheduleModal(s, allShipments, refreshFn) {
  const isFactory = s.shipment_type === 'pabrik_ke_gudang';
  const facilities = state.catalog.facilities || [];
  const originLabel = isFactory ? s.manufacturer_name : s.warehouse_name;
  const defaultStops = Array.isArray(s.route_stops) && s.route_stops.length > 0
    ? s.route_stops.map((rs, idx) => ({
        facility_id: rs.facility_id || null,
        warehouse_id: rs.warehouse_id || null,
        stop_label: rs.stop_label || s.facility_name || s.warehouse_name,
        isPrimary: idx === 0
      }))
    : [{
        facility_id: s.facility_id || null,
        warehouse_id: s.facility_id ? null : s.warehouse_id,
        stop_label: s.facility_name || s.warehouse_name || 'Tujuan Utama',
        isPrimary: true
      }];

  const routeStopsState = [...defaultStops];
  const { usedCouriers, usedPlates } = getUsedFleetSets(allShipments.filter((item) => item.id !== s.id));
  const virtualUsed = allShipments.filter((item) => item.id !== s.id);
  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const depDefault = s.scheduled_departure_at
    ? String(s.scheduled_departure_at).trim().replace(' ', 'T').slice(0, 16)
    : nowLocal;
  const holdDefault = Number(s.cooling_hold_hours || 48);

  openModal({
    title: `Atur Jadwal Rute & Armada (${s.shipment_code})`,
    bodyHtml: `
      <div class="inline-alert info" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>
          <strong>Asal: ${escapeHtml(originLabel || '-')}</strong>
          <div class="stat-hint" style="margin-top:2px;">Susun jadwal berangkat, batas ketahanan pendingin, pengantar unik, serta urutan tujuan.</div>
        </div>
        <button type="button" id="schedNextCourierBtn" class="btn btn-secondary">Ganti Armada</button>
      </div>
      <div id="schedFleetDupWarn" class="inline-alert danger hidden"></div>
      <div class="form-group">
        <label for="schedRouteName" class="form-label">Nama Rute Pengiriman</label>
        <input type="text" id="schedRouteName" class="form-control" value="${escapeHtml(s.route_name || `${originLabel} → ${routeStopsState.map((x) => x.stop_label).join(' → ')}`)}" required />
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label for="schedCourierName" class="form-label">Nama Pengantar</label>
          <input type="text" id="schedCourierName" class="form-control" value="${escapeHtml(s.courier_name)}" required />
        </div>
        <div class="form-group">
          <label for="schedVehiclePlate" class="form-label">Pelat Nomor Kendaraan</label>
          <input type="text" id="schedVehiclePlate" class="form-control" value="${escapeHtml(s.vehicle_plate)}" required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label for="schedDriverPhone" class="form-label">Nomor Telepon Pengantar</label>
          <input type="text" id="schedDriverPhone" class="form-control" value="${escapeHtml(s.driver_phone)}" required />
        </div>
        <div class="form-group">
          <label for="schedDepartureAt" class="form-label">Jadwal Keberangkatan</label>
          <input type="datetime-local" id="schedDepartureAt" class="form-control" value="${escapeHtml(depDefault)}" required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label for="schedEtaDate" class="form-label">Perkiraan Tanggal Tiba</label>
          <input type="date" id="schedEtaDate" class="form-control" value="${escapeHtml(s.eta_date)}" required />
        </div>
        <div class="form-group">
          <label for="schedCoolingHoldHours" class="form-label">Batas Ketahanan Pendingin (Jam)</label>
          <select id="schedCoolingHoldHours" class="form-control">
            ${[24, 48, 72, 96]
              .map((h) => `<option value="${h}" ${h === holdDefault ? 'selected' : ''}>${h} jam</option>`)
              .join('')}
          </select>
        </div>
      </div>
      <div id="schedCoolingHoldAlert" class="inline-alert info"></div>
      ${!isFactory
        ? `
          <div class="form-group">
            <label class="form-label">Urutan Tujuan Pengantaran (Rute Multi-Titik)</label>
            <div id="schedRouteStopsList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px;"></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <select id="schedExtraStopSelect" class="form-control" style="flex:1;min-width:200px;">
                <option value="">-- Tambah Puskesmas tujuan ke urutan rute --</option>
                ${facilities
                  .map((f) => `<option value="${f.id}">${escapeHtml(f.name)} (${escapeHtml(f.region_name || '')})</option>`)
                  .join('')}
              </select>
              <button type="button" id="schedAddStopBtn" class="btn btn-secondary">+ Tambah Titik Tujuan</button>
            </div>
          </div>
        `
        : ''
      }
    `,
    footerHtml: `
      <button type="button" id="schedCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="schedSaveBtn" class="btn btn-primary">Simpan Jadwal &amp; Rute</button>
    `,
    onMount: () => {
      const courierInp = document.getElementById('schedCourierName');
      const plateInp = document.getElementById('schedVehiclePlate');
      const phoneInp = document.getElementById('schedDriverPhone');
      const dupWarnEl = document.getElementById('schedFleetDupWarn');
      const depInp = document.getElementById('schedDepartureAt');
      const etaInp = document.getElementById('schedEtaDate');
      const holdSel = document.getElementById('schedCoolingHoldHours');
      const holdAlertEl = document.getElementById('schedCoolingHoldAlert');
      const stopsListEl = document.getElementById('schedRouteStopsList');
      const routeNameInp = document.getElementById('schedRouteName');

      const updateFleetDup = () => {
        if (!dupWarnEl) return;
        const cn = (courierInp?.value || '').trim().toLowerCase();
        const vp = (plateInp?.value || '').trim().toUpperCase();
        const issues = [];
        if (cn && usedCouriers.has(cn)) issues.push('Nama pengantar sudah dipakai di pengiriman lain');
        if (vp && usedPlates.has(vp)) issues.push(`Pelat ${vp} sudah dipakai di pengiriman lain`);
        if (issues.length > 0) {
          dupWarnEl.classList.remove('hidden');
          dupWarnEl.textContent = `Peringatan: ${issues.join(' & ')}. Gunakan "Ganti Armada" agar unik.`;
        } else {
          dupWarnEl.classList.add('hidden');
          dupWarnEl.textContent = '';
        }
      };

      const updateHoldPreview = () => {
        if (!holdAlertEl) return;
        const depVal = depInp?.value;
        const etaVal = etaInp?.value;
        const holdHrs = Number(holdSel?.value || 48);
        if (!depVal || !etaVal) return;
        const diffHours = Math.round((new Date(`${etaVal}T18:00:00`).getTime() - new Date(depVal).getTime()) / 3600000);
        if (diffHours < 1) {
          holdAlertEl.className = 'inline-alert danger';
          holdAlertEl.textContent = 'Perkiraan tanggal tiba harus setelah jadwal keberangkatan armada.';
        } else if (diffHours > holdHrs) {
          holdAlertEl.className = 'inline-alert danger';
          holdAlertEl.textContent = `Perjalanan (${diffHours} jam) melebihi batas ketahanan pendingin (${holdHrs} jam).`;
        } else {
          holdAlertEl.className = 'inline-alert sukses';
          holdAlertEl.textContent = `Ketahanan Pendingin Aman: Estimasi perjalanan ${diffHours} jam dari batas ${holdHrs} jam.`;
        }
      };

      const renderStops = () => {
        if (!stopsListEl) return;
        stopsListEl.innerHTML = routeStopsState
          .map(
            (stop, idx) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;">
              <div>
                <strong>Titik ${idx + 1}: ${escapeHtml(stop.stop_label)}</strong>
                ${stop.isPrimary ? '<span class="badge badge-info" style="margin-left:6px;">Tujuan Utama</span>' : ''}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary sched-stop-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>Naik</button>
                <button type="button" class="btn btn-secondary sched-stop-down" data-idx="${idx}" ${idx === routeStopsState.length - 1 ? 'disabled' : ''}>Turun</button>
                ${!stop.isPrimary ? `<button type="button" class="btn btn-danger sched-stop-remove" data-idx="${idx}">Hapus</button>` : ''}
              </div>
            </div>
          `
          )
          .join('');

        stopsListEl.querySelectorAll('.sched-stop-up').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.idx);
            if (idx > 0) {
              [routeStopsState[idx - 1], routeStopsState[idx]] = [routeStopsState[idx], routeStopsState[idx - 1]];
              renderStops();
            }
          });
        });
        stopsListEl.querySelectorAll('.sched-stop-down').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.idx);
            if (idx < routeStopsState.length - 1) {
              [routeStopsState[idx + 1], routeStopsState[idx]] = [routeStopsState[idx], routeStopsState[idx + 1]];
              renderStops();
            }
          });
        });
        stopsListEl.querySelectorAll('.sched-stop-remove').forEach((btn) => {
          btn.addEventListener('click', () => {
            routeStopsState.splice(Number(btn.dataset.idx), 1);
            renderStops();
          });
        });
      };

      courierInp?.addEventListener('input', updateFleetDup);
      plateInp?.addEventListener('input', updateFleetDup);
      depInp?.addEventListener('change', updateHoldPreview);
      etaInp?.addEventListener('change', updateHoldPreview);
      holdSel?.addEventListener('change', updateHoldPreview);
      updateFleetDup();
      updateHoldPreview();
      renderStops();

      document.getElementById('schedNextCourierBtn')?.addEventListener('click', () => {
        if (courierInp?.value.trim() || plateInp?.value.trim()) {
          virtualUsed.push({ courier_name: courierInp.value.trim(), vehicle_plate: plateInp.value.trim() });
        }
        const next = pickUniqueCourierAssignment(virtualUsed, {
          type: isFactory ? 'produsen' : 'gudang',
          warehouseId: s.warehouse_id,
          manufacturerId: s.manufacturer_id || 1
        });
        if (courierInp) courierInp.value = next.courier_name;
        if (plateInp) plateInp.value = next.vehicle_plate;
        if (phoneInp) phoneInp.value = next.driver_phone;
        updateFleetDup();
      });

      document.getElementById('schedAddStopBtn')?.addEventListener('click', () => {
        const sel = document.getElementById('schedExtraStopSelect');
        const facId = Number(sel?.value || 0);
        if (!facId) return;
        if (routeStopsState.some((x) => Number(x.facility_id) === facId)) {
          showToast('Titik Sudah Ada', 'Puskesmas tersebut sudah masuk dalam urutan rute.', 'peringatan');
          return;
        }
        const fac = facilities.find((f) => Number(f.id) === facId);
        if (fac) {
          routeStopsState.push({ facility_id: fac.id, stop_label: fac.name, isPrimary: false });
          renderStops();
          if (routeNameInp) {
            routeNameInp.value = `${originLabel} → ${routeStopsState.map((x) => x.stop_label).join(' → ')}`;
          }
        }
        if (sel) sel.value = '';
      });

      document.getElementById('schedCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('schedSaveBtn')?.addEventListener('click', async () => {
        const saveBtn = document.getElementById('schedSaveBtn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan Jadwal...';
        try {
          const res = await apiRequest(`/shipments/${s.id}/route-schedule`, {
            method: 'PATCH',
            body: JSON.stringify({
              route_name: routeNameInp?.value.trim() || undefined,
              courier_name: courierInp?.value.trim(),
              vehicle_plate: plateInp?.value.trim(),
              driver_phone: phoneInp?.value.trim(),
              scheduled_departure_at: depInp?.value ? depInp.value.replace('T', ' ') : undefined,
              eta_date: etaInp?.value,
              cooling_hold_hours: Number(holdSel?.value || 48),
              enforce_hold_limit: true,
              route_stops: routeStopsState.map((stop, idx) => ({
                stop_order: idx + 1,
                facility_id: stop.facility_id,
                warehouse_id: stop.warehouse_id,
                stop_label: stop.stop_label
              }))
            })
          });
          closeModal();
          showToast('Jadwal & Rute Diperbarui', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menyimpan Jadwal', err.message, 'bahaya');
          saveBtn.disabled = false;
          saveBtn.textContent = 'Simpan Jadwal & Rute';
        }
      });
    }
  });
}

function openDriverContactModal(s) {
  const tr = computeShipmentTracking(s);
  const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
  const boxesSummary = (s.boxes || [])
    .map((b) => `${escapeHtml(b.box_code)}: ${formatTemp(b.current_temp_c)}`)
    .join(' • ');
  const cargoSummary = (s.boxes || [])
    .flatMap((b) => (b.items || []).map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`))
    .join(', ');

  openModal({
    title: `Rincian Armada & Pengantar (${s.shipment_code})`,
    bodyHtml: `
      <div class="inline-alert info">
        <strong>${escapeHtml(s.courier_name)}</strong> (${escapeHtml(s.vehicle_plate)})<br/>
        Nomor Telepon: <strong>${escapeHtml(s.driver_phone)}</strong><br/>
        Status Perjalanan: <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label for="drvCoordsInput" class="form-label">Koordinat Lokasi Saat Ini</label>
          <input type="text" id="drvCoordsInput" class="form-control" value="${tr.lat}, ${tr.lng}" readonly />
        </div>
        <div class="form-group">
          <label for="drvEtaInput" class="form-label">Kecepatan &amp; Sisa Waktu</label>
          <input type="text" id="drvEtaInput" class="form-control" value="${tr.speedKmh} km/jam • ${escapeHtml(tr.remainingText)}" readonly />
        </div>
      </div>
      <div class="form-group">
        <label for="drvBoxTempInput" class="form-label">Suhu Kotak Pendingin Aktif</label>
        <input type="text" id="drvBoxTempInput" class="form-control" value="${boxesSummary || 'Tidak ada kotak terpasang'}" readonly />
      </div>
      <div class="form-group">
        <label class="form-label">Muatan Vaksin yang Dibawa</label>
        <div class="stat-hint" style="color:#0f172a;margin-top:0;">${cargoSummary || 'Belum ada rincian muatan.'}</div>
      </div>
    `,
    footerHtml: `
      <button type="button" id="drvCloseBtn" class="btn btn-secondary">Tutup</button>
      <button type="button" id="drvCallBtn" class="btn btn-secondary">Hubungi via Telepon</button>
      <button type="button" id="drvAlertBtn" class="btn btn-primary">Kirim Pengingat Suhu</button>
    `,
    onMount: () => {
      document.getElementById('drvCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('drvCallBtn')?.addEventListener('click', () => {
        showToast('Menghubungi Pengantar', `Menghubungi ${s.courier_name} di nomor ${s.driver_phone}.`, 'info');
      });
      document.getElementById('drvAlertBtn')?.addEventListener('click', () => {
        showToast('Pengingat Terkirim', `Pengingat pemeriksaan suhu kotak dikirim ke ${s.courier_name}.`, 'sukses');
        closeModal();
      });
    }
  });
}

function openShipmentDetailModal(s) {
  const rows = (s.boxes || [])
    .flatMap((b) =>
      (b.items || []).map(
        (i) => `
          <tr>
            <td><strong>${escapeHtml(b.box_code)}</strong></td>
            <td>${escapeHtml(i.vaccine_name)}</td>
            <td>${escapeHtml(i.batch_code)}</td>
            <td>${formatDoses(i.quantity_doses)}</td>
          </tr>
        `
      )
    )
    .join('');

  const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
  const originName = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const routeTimelineHtml = `
    <div class="card" style="margin-bottom:0;">
      <h3 class="card-title" style="margin-bottom:10px;">Rute Logistik &amp; Urutan Titik Pemberhentian</h3>
      <div class="route-timeline">
        <div class="route-stop-item">
          <span class="route-stop-dot origin"></span>
          <div><strong>Titik Asal: ${escapeHtml(originName)}</strong></div>
          <div class="stat-hint">${s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}` : 'Gudang Pengirim'}</div>
        </div>
        ${stops.length > 0
          ? stops
              .map(
                (stItem) => `
                <div class="route-stop-item">
                  <span class="route-stop-dot ${stItem.status === 'selesai' || stItem.status === 'tiba' ? 'done' : ''}"></span>
                  <div><strong>Titik ${Number(stItem.stop_order)}: ${escapeHtml(stItem.stop_name)}</strong></div>
                  ${stItem.stop_address ? `<div class="stat-hint">${escapeHtml(stItem.stop_address)}</div>` : ''}
                  <div class="stat-hint">
                    Jarak: ${Number(stItem.distance_km || 0).toFixed(1)} km
                    ${stItem.estimated_arrival_at ? ` &bull; Perkiraan tiba: ${formatDateTimeId(stItem.estimated_arrival_at)}` : ''}
                  </div>
                </div>
              `
              )
              .join('')
          : `
            <div class="route-stop-item">
              <span class="route-stop-dot ${['tiba', 'diterima_bast'].includes(s.status) ? 'done' : ''}"></span>
              <div><strong>Tujuan: ${escapeHtml(s.facility_name || s.warehouse_name)}</strong></div>
              <div class="stat-hint">Perkiraan tiba: ${s.target_arrival_at ? formatDateTimeId(s.target_arrival_at) : formatDateId(s.eta_date)}</div>
            </div>
          `
        }
      </div>
    </div>
  `;

  const retInfo = getRetentionBadgeInfo(s);
  const retentionHtml = retInfo
    ? `
      <div class="retention-box ${retInfo.badge === 'badge-danger' ? 'bahaya' : retInfo.badge === 'badge-warn' ? 'waspada' : 'aman'}">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <strong>Status Ketahanan Pendingin (${escapeHtml(s.cooling_type || `${s.cooling_durability_hours} jam`)})</strong>
          <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:14px;">
          <span>Waktu Tempuh: <strong>${formatDurationMinutes(retInfo.travelMin)}</strong></span>
          <span>Ketahanan Maksimal: <strong>${s.cooling_durability_hours} jam</strong></span>
          <span>Selisih: <strong>${escapeHtml(retInfo.marginText)}</strong></span>
        </div>
        <div class="retention-meter-track">
          <div class="retention-meter-fill ${retInfo.badge === 'badge-danger' ? 'bahaya' : retInfo.badge === 'badge-warn' ? 'waspada' : ''}" style="width:${retInfo.usedPercent}%;"></div>
        </div>
        ${retInfo.liveRemainingText ? `<div style="font-size:14px;font-weight:700;">${escapeHtml(retInfo.liveRemainingText)}</div>` : ''}
      </div>
    `
    : '';

  const conditionLabels = {
    baik_lengkap: 'Baik dan Lengkap',
    suhu_bermasalah: 'Suhu Bermasalah (Dikarantina)',
    jumlah_kurang: 'Jumlah Tidak Lengkap'
  };

  let bastSummaryHtml = '';
  if (s.bast) {
    const bastBoxTempsText =
      Array.isArray(s.bast.box_temps) && s.bast.box_temps.length > 0
        ? s.bast.box_temps.map((bt) => `${escapeHtml(bt.box_code)}: ${formatTemp(bt.arrival_temp_c)}`).join(' • ')
        : formatTemp(s.bast.arrival_temp_c);
    bastSummaryHtml = `
      <div class="card" style="margin-bottom:0;background:#f8fafc;">
        <h3 class="card-title" style="margin-bottom:8px;">Ringkasan Bukti Serah Terima (${escapeHtml(s.bast.bast_number)})</h3>
        <div class="stat-hint" style="color:#0f172a;margin-top:0;">
          Penerima: <strong>${escapeHtml(s.bast.receiver_name)}</strong><br/>
          Waktu Serah Terima: ${formatDateTimeId(s.bast.signed_at)}<br/>
          Kondisi Barang: <strong>${escapeHtml(conditionLabels[s.bast.condition_status] || s.bast.condition_status)}</strong><br/>
          Suhu Saat Diterima: <strong>${bastBoxTempsText}</strong><br/>
          Catatan: ${escapeHtml(s.bast.notes || '-')}
        </div>
      </div>
    `;
  }

  const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);

  openModal({
    title: `Rincian Pengiriman ${s.shipment_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong><br/>
        ${s.fleet_name ? `Armada: <strong>${escapeHtml(s.fleet_name)}</strong><br/>` : ''}
        Pengemudi: ${escapeHtml(s.courier_name)} • ${escapeHtml(s.vehicle_plate)} • ${escapeHtml(s.driver_phone)}<br/>
        ${s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}<br/>` : ''}
        ${s.target_arrival_at
          ? `Target Tiba: ${formatDateTimeId(s.target_arrival_at)}`
          : `Perkiraan Tiba: ${formatDateId(s.eta_date)}${s.eta_time ? ` pukul ${escapeHtml(s.eta_time)} WIB` : ''}`
        }
        ${s.schedule_notes ? `<br/>Catatan Rute: ${escapeHtml(s.schedule_notes)}` : ''}
      </div>
      ${retentionHtml}
      ${routeTimelineHtml}
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Kode Kotak</th>
              <th>Nama Vaksin</th>
              <th>Batch</th>
              <th>Jumlah</th>
            </tr>
          </thead>
          <tbody>${rows || '<tr><td colspan="4">Kotak pendingin belum dikemas oleh gudang.</td></tr>'}</tbody>
        </table>
      </div>
      ${bastSummaryHtml}
    `,
    footerHtml: `
      <button type="button" id="shipDetCloseBtn" class="btn btn-secondary">Tutup</button>
      <button type="button" id="shipDetPrintSjBtn" class="btn btn-secondary">Cetak Surat Jalan</button>
      ${hasScheduleDoc ? '<button type="button" id="shipDetDispatchDocBtn" class="btn btn-secondary">Pratinjau Surat Tugas</button>' : ''}
      ${s.bast ? '<button type="button" id="shipDetPreviewBastBtn" class="btn btn-primary">Pratinjau &amp; Cetak Bukti</button>' : ''}
    `,
    onMount: () => {
      document.getElementById('shipDetCloseBtn')?.addEventListener('click', closeModal);
      document.getElementById('shipDetPrintSjBtn')?.addEventListener('click', () => {
        printSuratJalanDocument(s);
      });
      document.getElementById('shipDetDispatchDocBtn')?.addEventListener('click', () => {
        openDispatchOrderPreviewModal(s);
      });
      document.getElementById('shipDetPreviewBastBtn')?.addEventListener('click', () => {
        if (s.bast) openBastPreviewModal(s, s.bast);
      });
    }
  });
}

function resolveInitialBoxTemp(box, defaultFallback = 4.5) {
  const raw = box?.current_temp_c;
  if (raw !== null && raw !== undefined && raw !== '' && typeof raw !== 'boolean' && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (box && Number.isFinite(Number(box.min_safe_temp_c)) && Number.isFinite(Number(box.max_safe_temp_c))) {
    return Number(((Number(box.min_safe_temp_c) + Number(box.max_safe_temp_c)) / 2).toFixed(1));
  }
  return defaultFallback;
}

function parseStrictTempInput(rawVal) {
  const s = String(rawVal ?? '').trim();
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && n >= -80 && n <= 60 ? n : NaN;
}

function openBastSignModal(s, refreshFn) {
  const isFactoryReceipt = s.shipment_type === 'pabrik_ke_gudang';
  const boxes = s.boxes || [];

  const boxTempFieldsHtml =
    boxes.length > 1
      ? `
        <div class="card" style="margin-bottom:0;background:#f8fafc;padding:12px;">
          <div class="form-label" style="margin-bottom:8px;">Pemeriksaan Suhu per Kotak Pendingin (${boxes.length} Kotak)</div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${boxes
              .map((b, idx) => {
                const minS = Number(b.min_safe_temp_c ?? 2.0);
                const maxS = Number(b.max_safe_temp_c ?? 8.0);
                const defVal = resolveInitialBoxTemp(b);
                const itemsDesc = (b.items || [])
                  .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
                  .join(', ');
                const inputId = idx === 0 ? 'sBastTemp' : `sBastTemp-${b.id}`;
                return `
                  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;">
                    <div style="flex:1;min-width:200px;">
                      <div><strong>${escapeHtml(b.box_code)}</strong> — ${escapeHtml(b.label || 'Kotak Pendingin')}</div>
                      ${itemsDesc ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : ''}
                      <div class="stat-hint">Batas aman kotak: <strong>${formatTemp(minS)} s.d. ${formatTemp(maxS)}</strong></div>
                    </div>
                    <div style="width:160px;">
                      <label for="${inputId}" class="form-label">Suhu Tiba (°C)</label>
                      <input
                        type="number"
                        id="${inputId}"
                        class="form-control s-bast-box-temp"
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
              .join('')}
          </div>
        </div>
        <div class="form-group">
          <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
          <select id="sBastCond" class="form-control">
            <option value="baik_lengkap">Baik dan Lengkap</option>
            <option value="jumlah_kurang">Jumlah Kurang</option>
            <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
          </select>
        </div>
      `
      : boxes.length === 1
        ? `
          <div class="form-row-2">
            <div class="form-group">
              <label for="sBastTemp" class="form-label">Suhu Kotak ${escapeHtml(boxes[0].box_code)} Saat Tiba (°C)</label>
              <input
                type="number"
                id="sBastTemp"
                class="form-control s-bast-box-temp"
                data-box-id="${boxes[0].id}"
                data-box-code="${escapeHtml(boxes[0].box_code)}"
                data-min-temp="${Number(boxes[0].min_safe_temp_c ?? 2.0)}"
                data-max-temp="${Number(boxes[0].max_safe_temp_c ?? 8.0)}"
                step="0.1"
                value="${resolveInitialBoxTemp(boxes[0])}"
                required
              />
              ${(boxes[0].items || []).length > 0
                ? `<div class="stat-hint">Isi: ${(boxes[0].items || []).map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`).join(', ')}</div>`
                : ''
              }
              <div class="stat-hint">Batas aman: <strong>${formatTemp(boxes[0].min_safe_temp_c)} s.d. ${formatTemp(boxes[0].max_safe_temp_c)}</strong></div>
            </div>
            <div class="form-group">
              <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
              <select id="sBastCond" class="form-control">
                <option value="baik_lengkap">Baik dan Lengkap</option>
                <option value="jumlah_kurang">Jumlah Kurang</option>
                <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
              </select>
            </div>
          </div>
        `
        : `
          <div class="form-row-2">
            <div class="form-group">
              <label for="sBastTemp" class="form-label">Suhu Kotak Saat Tiba (°C)</label>
              <input type="number" id="sBastTemp" class="form-control" step="0.1" value="4.5" required />
            </div>
            <div class="form-group">
              <label for="sBastCond" class="form-label">Kondisi Barang Saat Tiba</label>
              <select id="sBastCond" class="form-control">
                <option value="baik_lengkap">Baik dan Lengkap</option>
                <option value="jumlah_kurang">Jumlah Kurang</option>
                <option value="suhu_bermasalah">Suhu Bermasalah (Karantina)</option>
              </select>
            </div>
          </div>
        `;

  openModal({
    title: `Konfirmasi Terima & Cetak Bukti (${s.shipment_code})`,
    bodyHtml: `
      <div class="inline-alert info">
        Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong><br/>
        Pengantar: ${escapeHtml(s.courier_name)} (${escapeHtml(s.vehicle_plate)})
        ${boxes.length > 1 ? `<br/>Jumlah Kotak: <strong>${boxes.length} kotak pendingin</strong>` : ''}
      </div>
      <div class="form-group">
        <label for="sBastReceiver" class="form-label">Nama Petugas Penerima</label>
        <input type="text" id="sBastReceiver" class="form-control" value="${escapeHtml(state.user?.name || '')}" required />
      </div>
      ${boxTempFieldsHtml}
      <div id="sBastTempWarn" class="inline-alert danger hidden"></div>
      ${isFactoryReceipt
        ? `
          <div class="form-group">
            <label for="sBastLocation" class="form-label">Lokasi Lemari Pendingin Penyimpanan</label>
            <input type="text" id="sBastLocation" class="form-control" value="Lemari Pendingin Utama 1" required />
          </div>
        `
        : ''
      }
      <div class="form-group">
        <label for="sBastNotes" class="form-label">Catatan Pemeriksaan</label>
        <textarea id="sBastNotes" class="form-control" placeholder="Contoh: Kemasan dan suhu sesuai ketentuan."></textarea>
      </div>
      ${signatureFieldHtml({
        id: 'sBastReceiverSignature',
        label: 'Tanda Tangan Digital Petugas Penerima',
        name: state.user?.name || 'Petugas Penerima'
      })}
      ${signatureFieldHtml({
        id: 'sBastCourierSignature',
        label: 'Tanda Tangan Digital Kurir / Driver Logistik',
        name: s.courier_name || 'Kurir / Driver'
      })}
    `,
    footerHtml: `
      <button type="button" id="sBastCancelBtn" class="btn btn-secondary">Batal</button>
      <button type="button" id="sBastConfirmBtn" class="btn btn-primary">Konfirmasi Terima &amp; Cetak Bukti</button>
    `,
    onMount: () => {
      const getReceiverSignature = initializeSignatureCanvas(
        'sBastReceiverSignature',
        'sBastReceiverSignatureClear'
      );
      const getCourierSignature = initializeSignatureCanvas(
        'sBastCourierSignature',
        'sBastCourierSignatureClear'
      );
      const warnEl = document.getElementById('sBastTempWarn');
      function updateTempWarn() {
        if (!warnEl) return;
        const badBoxes = [];
        document.querySelectorAll('.s-bast-box-temp').forEach((inp) => {
          const val = parseStrictTempInput(inp.value);
          const minT = Number(inp.dataset.minTemp);
          const maxT = Number(inp.dataset.maxTemp);
          if (Number.isFinite(val) && (val < minT || val > maxT)) {
            badBoxes.push(`${inp.dataset.boxCode || 'Kotak'} (${formatTemp(val)} di luar ${formatTemp(minT)} s.d. ${formatTemp(maxT)})`);
          }
        });
        if (badBoxes.length > 0) {
          warnEl.classList.remove('hidden');
          warnEl.textContent = `Suhu di luar batas aman pada: ${badBoxes.join('; ')}. Pilih kondisi "Suhu Bermasalah (Karantina)" untuk mengkarantina kiriman.`;
        } else {
          warnEl.classList.add('hidden');
          warnEl.textContent = '';
        }
      }
      updateTempWarn();
      document.querySelectorAll('.s-bast-box-temp').forEach((inp) => {
        inp.addEventListener('input', updateTempWarn);
      });

      document.getElementById('sBastCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('sBastConfirmBtn')?.addEventListener('click', async () => {
        const boxInputs = Array.from(document.querySelectorAll('.s-bast-box-temp'));
        let boxTemps = null;
        let singleTemp = null;

        if (boxInputs.length > 0) {
          boxTemps = [];
          for (const inp of boxInputs) {
            const val = parseStrictTempInput(inp.value);
            if (!Number.isFinite(val)) {
              showToast(
                'Suhu Wajib Diisi',
                `Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C) untuk kotak ${inp.dataset.boxCode || ''}.`.trim(),
                'peringatan'
              );
              return;
            }
            boxTemps.push({ box_id: Number(inp.dataset.boxId), arrival_temp_c: val });
          }
        } else {
          singleTemp = parseStrictTempInput(document.getElementById('sBastTemp')?.value);
          if (!Number.isFinite(singleTemp)) {
            showToast('Suhu Wajib Diisi', 'Masukkan suhu kedatangan yang valid (-80°C s.d. +60°C).', 'peringatan');
            return;
          }
        }

        const storageLocation = isFactoryReceipt ? document.getElementById('sBastLocation').value.trim() : undefined;
        if (isFactoryReceipt && !storageLocation) {
          showToast('Lokasi Wajib Diisi', 'Masukkan lokasi lemari pendingin penyimpanan.', 'peringatan');
          return;
        }

        const receiverSignatureData = getReceiverSignature?.() || '';
        const courierSignatureData = getCourierSignature?.() || '';
        if (!receiverSignatureData || !courierSignatureData) {
          showToast(
            'Tanda Tangan Wajib Diisi',
            'Petugas penerima dan kurir / driver harus membubuhkan tanda tangan digital sebelum BAST disahkan.',
            'peringatan'
          );
          return;
        }

        const payload = {
          receiver_name: document.getElementById('sBastReceiver').value.trim(),
          ...(boxTemps ? { box_temps: boxTemps } : { arrival_temp_c: singleTemp }),
          condition_status: document.getElementById('sBastCond').value,
          notes: document.getElementById('sBastNotes').value.trim(),
          storage_location: storageLocation,
          recipient_signature_data: receiverSignatureData,
          courier_signature_data: courierSignatureData
        };
        const btn = document.getElementById('sBastConfirmBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/shipments/${s.id}/bast`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          closeModal();
          showToast('Bukti Serah Terima Tercatat', res.message, res.data?.quarantined ? 'peringatan' : 'sukses');
          printBastDocument(s, res.data.bast, boxTemps);
          refreshFn();
        } catch (err) {
          showToast('Gagal Menyimpan Bukti Terima', err.message, 'bahaya');
          btn.disabled = false;
        }
      });
    }
  });
}
