import { apiRequest } from '../api.js';
import { state } from '../state.js';
import {
  escapeHtml,
  formatTemp,
  formatDateId,
  formatDateTimeId,
  formatDoses,
  formatDurationMinutes,
  getRetentionBadgeInfo,
  SHIPMENT_STATUS_MAP,
  getBoxHealthBadge
} from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  printBastDocument,
  openBastPreviewModal,
  signatureFieldHtml,
  initializeSignatureCanvas,
  resolveInitialBoxTemp,
  bindArrivalTempWarning,
  collectArrivalTemps,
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

  const ctrlX = Math.round((originNode.x + destNode.x) / 2 + (originNode.y < destNode.y ? -14 : 14));
  const ctrlY = Math.round((originNode.y + destNode.y) / 2 - 12);
  return { originNode, destNode, ctrlX, ctrlY, midCheckpoint };
}

function pointOnQuadratic(p0, pc, p1, t) {
  const mt = 1 - t;
  return {
    x: Math.round(mt * mt * p0.x + 2 * mt * t * pc.x + t * t * p1.x),
    y: Math.round(mt * mt * p0.y + 2 * mt * t * pc.y + t * t * p1.y)
  };
}

function computeBaseProgressPct(status, bonus) {
  switch (status) {
    case 'siap_kirim':
      return 5;
    case 'dalam_perjalanan':
      return Math.min(95, 62 + bonus);
    case 'terlambat':
      return Math.min(82, 42 + Math.floor(bonus / 2));
    case 'tiba':
    case 'diterima_bast':
      return 100;
    case 'terkarantina':
      return 52;
    default:
      return 60;
  }
}

function resolveTrackingStatusMetrics(s, basePct, bonus) {
  switch (s.status) {
    case 'siap_kirim':
      return { speedKmh: 0, remainingText: 'Menunggu Berangkat', markerColor: '#64748b' };
    case 'dalam_perjalanan': {
      const minsLeft = Math.max(5, Math.round(((100 - basePct) / 100) * 65));
      return {
        speedKmh: 42 + ((s.id * 7 + bonus) % 9),
        remainingText: `${minsLeft} menit lagi`,
        markerColor: '#059669'
      };
    }
    case 'terlambat': {
      const minsLeft = Math.max(20, Math.round(((100 - basePct) / 100) * 85) + 15);
      return {
        speedKmh: 18 + ((s.id * 3) % 7),
        remainingText: `${minsLeft} menit (+15 mnt)`,
        markerColor: '#d97706'
      };
    }
    case 'tiba':
      return { speedKmh: 0, remainingText: 'Sudah Tiba di Lokasi', markerColor: '#0284c7' };
    case 'diterima_bast':
      return { speedKmh: 0, remainingText: 'Serah Terima Selesai', markerColor: '#0d9488' };
    case 'terkarantina':
      return { speedKmh: 0, remainingText: 'Dihentikan (Karantina)', markerColor: '#dc2626' };
    default:
      return { speedKmh: 0, remainingText: 'Sudah Tiba', markerColor: '#0d9488' };
  }
}

function hasAnyDangerBox(boxes) {
  return (boxes || []).some(
    (b) =>
      b.health_status === 'bahaya' ||
      b.health_status === 'terkarantina' ||
      Number(b.current_temp_c) > Number(b.max_safe_temp_c) ||
      Number(b.current_temp_c) < Number(b.min_safe_temp_c)
  );
}

function computeShipmentTracking(s) {
  const { originNode, destNode, ctrlX, ctrlY, midCheckpoint } = resolveRouteWaypoints(s);
  const bonus = liveProgressBonus.get(s.id) || 0;
  const basePct = computeBaseProgressPct(s.status, bonus);

  const t = basePct / 100;
  const pos = pointOnQuadratic(originNode, { x: ctrlX, y: ctrlY }, destNode, t);
  const lat = Number((originNode.lat + (destNode.lat - originNode.lat) * t).toFixed(4));
  const lng = Number((originNode.lng + (destNode.lng - originNode.lng) * t).toFixed(4));

  const metrics = resolveTrackingStatusMetrics(s, basePct, bonus);
  const hasDangerBox = hasAnyDangerBox(s.boxes);
  const markerColor = hasDangerBox && s.status !== 'diterima_bast' ? '#dc2626' : metrics.markerColor;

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
    speedKmh: metrics.speedKmh,
    remainingText: metrics.remainingText,
    markerColor,
    hasDangerBox
  };
}

function buildInitialTimelineDesc(s, origin, boxesSummary) {
  if (boxesSummary) {
    return `Paket vaksin dikemas di ${origin} menggunakan kotak ${boxesSummary}.`;
  }
  const fleetSuffix = s.fleet_name ? ` (${s.fleet_name})` : '';
  return `Jadwal armada disiapkan dari ${origin}${fleetSuffix}.`;
}

function formatBastTimelineTemps(bast) {
  if (Array.isArray(bast?.box_temps) && bast.box_temps.length > 0) {
    return bast.box_temps.map((bt) => `${bt.box_code}: ${formatTemp(bt.arrival_temp_c)}`).join(', ');
  }
  return formatTemp(bast?.arrival_temp_c);
}

function buildStatusTimelineEvents(s, tr, { dest, dispatchLabel, boxesSummary }) {
  const nowLabel = lastPositionUpdateTime || 'Baru saja';
  switch (s.status) {
    case 'dalam_perjalanan':
      return [
        {
          time: nowLabel,
          title: `Dalam Perjalanan Menuju ${dest}`,
          desc: `Melintas di sekitar ${tr.midCheckpoint} (${tr.speedKmh} km/jam). Perkiraan tiba: ${tr.remainingText}.`,
          tone: 'normal'
        }
      ];
    case 'terlambat':
      return [
        {
          time: dispatchLabel,
          title: `Armada Melintasi ${tr.midCheckpoint}`,
          desc: `Perjalanan menuju ${dest} sedang dipantau.`,
          tone: 'normal'
        },
        {
          time: nowLabel,
          title: 'Keterlambatan Terdeteksi di Rute Perjalanan',
          desc: `Kecepatan melambat (${tr.speedKmh} km/jam) di koridor ${tr.midCheckpoint}. Perkiraan tiba: ${tr.remainingText}.`,
          tone: 'warn'
        }
      ];
    case 'terkarantina':
      return [
        {
          time: lastPositionUpdateTime || formatDateTimeId(s.created_at),
          title: 'Pengiriman Dihentikan — Kotak Dikarantina',
          desc: `Terjadi penyimpangan suhu di luar batas aman pada kotak (${boxesSummary || 'kotak pendingin'}). Menunggu penanganan petugas.`,
          tone: 'danger'
        }
      ];
    case 'tiba':
      return [
        {
          time: dispatchLabel,
          title: `Melewati Pos ${tr.midCheckpoint}`,
          desc: 'Suhu kotak pendingin tetap terpantau selama perjalanan.',
          tone: 'normal'
        },
        {
          time: s.arrived_at ? formatDateTimeId(s.arrived_at) : 'Baru saja',
          title: `Armada Sudah Tiba di ${dest}`,
          desc: 'Menunggu petugas penerima memeriksa suhu kedatangan dan menandatangani Bukti Serah Terima.',
          tone: 'normal'
        }
      ];
    case 'diterima_bast':
      return [
        {
          time: dispatchLabel,
          title: `Melewati Pos ${tr.midCheckpoint}`,
          desc: 'Perjalanan berjalan lancar menuju lokasi tujuan.',
          tone: 'normal'
        },
        {
          time: s.arrived_at ? formatDateTimeId(s.arrived_at) : formatDateTimeId(s.bast?.signed_at),
          title: `Armada Tiba di ${dest}`,
          desc: 'Kendaraan pengantar tiba di halaman fasilitas tujuan.',
          tone: 'normal'
        },
        {
          time: s.bast?.signed_at ? formatDateTimeId(s.bast.signed_at) : 'Selesai',
          title: `Diterima oleh ${s.bast?.receiver_name || 'Petugas Penerima'}`,
          desc: `Bukti Terima ${s.bast?.bast_number || ''} selesai dicatat. Suhu tiba: ${formatBastTimelineTemps(s.bast)}.`,
          tone: 'normal'
        }
      ];
    default:
      return [];
  }
}

function buildTrackingTimeline(s, tr) {
  const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;
  const boxesSummary = (s.boxes || [])
    .map((b) => `${b.box_code} (${formatTemp(b.current_temp_c)})`)
    .join(', ');
  const dispatchLabel = s.dispatched_at ? formatDateTimeId(s.dispatched_at) : formatDateTimeId(s.created_at);

  const events = [
    {
      time: formatDateTimeId(s.created_at),
      title: `Surat Jalan ${s.delivery_note_number} Diterbitkan`,
      desc: buildInitialTimelineDesc(s, origin, boxesSummary),
      tone: 'normal'
    }
  ];

  if (['dalam_perjalanan', 'terlambat', 'tiba', 'diterima_bast', 'terkarantina'].includes(s.status)) {
    events.push({
      time: dispatchLabel,
      title: `Diserahkan ke Pengantar (${s.courier_name})`,
      desc: `Armada pelat ${s.vehicle_plate} berangkat menuju ${dest}.`,
      tone: 'normal'
    });
  }

  events.push(...buildStatusTimelineEvents(s, tr, { dest, dispatchLabel, boxesSummary }));
  return events.reverse();
}

function getLocationMatches(hub, allShipments, allRequisitions) {
  if (!hub) return { shipments: [], requisitions: [] };
  const matchedShipments = (allShipments || []).filter((s) => {
    if (hub.type === 'mfg') return Number(s.manufacturer_id) === hub.entityId;
    if (hub.type === 'wh') return Number(s.warehouse_id) === hub.entityId;
    if (hub.type === 'fac') {
      if (Number(s.facility_id) === hub.entityId) return true;
      return Array.isArray(s.route_stops) && s.route_stops.some((st) => Number(st.facility_id) === hub.entityId);
    }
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
    if (user?.role === 'gudang' && hub.type === 'wh' && Number(user.warehouse_id) !== hub.entityId) {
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
                        ? '<button type="button" class="btn btn-primary btn-go-pack-inventory">Kemas &amp; Kirim Sekarang</button>'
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

function buildHubBadgeHtml(activityCount, relShipsCount) {
  if (activityCount <= 0) return '';
  const badgeFill = relShipsCount > 0 ? '#059669' : '#d97706';
  return `<g transform="translate(11, -12)">
    <circle r="8.5" fill="${badgeFill}" stroke="#ffffff" stroke-width="1.5" />
    <text x="0" y="3" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${activityCount}</text>
  </g>`;
}

function resolvePrimaryMarkerTemp(s) {
  if (!s.boxes || s.boxes.length === 0) return '-';
  if (s.bast) {
    return formatTemp(s.bast.box_temps?.[0]?.arrival_temp_c ?? s.bast.arrival_temp_c);
  }
  return formatTemp(s.boxes[0].current_temp_c);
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
      const badgeHtml = buildHubBadgeHtml(activityCount, relShips.length);

      const selectedRing = isHubSelected
        ? '<circle r="21" fill="none" stroke="#0f766e" stroke-width="2.5" stroke-dasharray="4,3" />'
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
      const primaryTemp = resolvePrimaryMarkerTemp(s);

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
            ? '<circle r="21" fill="none" stroke="#0f172a" stroke-width="2.2" stroke-dasharray="4,3" />'
            : ''
          }
          <circle
            r="${isFocused ? 16 : 14}"
            fill="#ffffff"
            stroke="${tr.markerColor}"
            stroke-width="${isFocused ? 3.5 : 2.5}"
          />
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
      <rect width="920" height="380" fill="#dbeafe" />
      <path
        d="M 0 65 L 185 75 L 250 112 L 345 102 L 420 128 L 515 162 L 645 168 L 785 165 L 875 182 L 895 290 L 835 345 L 705 348 L 550 352 L 385 345 L 210 335 L 95 298 L 0 265 Z"
        fill="#f8fafc"
        stroke="#94a3b8"
        stroke-width="2"
      />
      <path
        d="M 385 52 Q 485 35 615 58 Q 645 78 605 95 Q 495 102 395 88 Q 368 72 385 52 Z"
        fill="#f1f5f9"
        stroke="#94a3b8"
        stroke-width="1.5"
      />
      <text x="500" y="75" text-anchor="middle" font-size="10.5" font-weight="600" fill="#64748b">Pulau Madura</text>
      <ellipse cx="475" cy="245" rx="58" ry="34" fill="#dcfce7" opacity="0.7" />
      <ellipse cx="620" cy="260" rx="44" ry="26" fill="#dcfce7" opacity="0.65" />
      <path d="M 255 198 Q 305 180 332 152" fill="none" stroke="#93c5fd" stroke-width="3" opacity="0.75" />
      <path d="M 86 120 Q 175 130 235 150 L 332 152" fill="none" stroke="#cbd5e1" stroke-width="5.5" stroke-linecap="round" />
      <path d="M 86 196 Q 170 175 235 150" fill="none" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round" />
      <path d="M 332 152 Q 405 188 445 236 L 426 318" fill="none" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />
      <path d="M 332 152 Q 470 175 560 195 Q 645 215 710 232 L 742 318" fill="none" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />
      <path d="M 332 152 L 274 215" fill="none" stroke="#cbd5e1" stroke-width="3.5" stroke-linecap="round" />
      <path d="M 332 152 L 422 124" fill="none" stroke="#cbd5e1" stroke-width="3.5" stroke-linecap="round" />
      <line x1="378" y1="114" x2="405" y2="88" stroke="#94a3b8" stroke-width="2.5" stroke-dasharray="3,2" />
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

function canRoleManageTransitStatus(role, shipmentType) {
  if (role === 'dinkes') return true;
  if (role === 'gudang' && shipmentType === 'gudang_ke_puskesmas') return true;
  return role === 'produsen' && shipmentType === 'pabrik_ke_gudang';
}

function getShipmentPermissions(s, role) {
  const hasPackedBoxes = (s.boxes || []).length > 0;
  const isWarehouseToFac = s.shipment_type === 'gudang_ke_puskesmas';
  const isInTransit = ['dalam_perjalanan', 'terlambat'].includes(s.status);
  const isReceivableStatus = ['dalam_perjalanan', 'terlambat', 'tiba'].includes(s.status);
  const canManageTransit = isInTransit && canRoleManageTransitStatus(role, s.shipment_type);

  const canStartDispatch =
    s.status === 'siap_kirim' &&
    (!isWarehouseToFac || hasPackedBoxes) &&
    (role === 'dinkes' || (role === 'gudang' && isWarehouseToFac));
  const awaitingPacking = s.status === 'siap_kirim' && isWarehouseToFac && !hasPackedBoxes;
  const canEditSchedule =
    role === 'dinkes' && isWarehouseToFac && ['siap_kirim', 'dalam_perjalanan', 'terlambat'].includes(s.status);

  const isSameFacility = Number(s.facility_id) === Number(state.user?.facility_id);
  const isPrimaryPuskesmasStop = role === 'puskesmas' && isWarehouseToFac && isSameFacility;
  const isSecondaryRouteStop = role === 'puskesmas' && isWarehouseToFac && isReceivableStatus && !isSameFacility;
  const canSignBast =
    isReceivableStatus &&
    (isPrimaryPuskesmasStop || (role === 'gudang' && s.shipment_type === 'pabrik_ke_gudang'));

  const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
  const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);
  return {
    canStartDispatch,
    awaitingPacking,
    canEditSchedule,
    canToggleDelay: canManageTransit,
    canMarkArrived: canManageTransit,
    isSecondaryRouteStop,
    canSignBast,
    hasScheduleDoc
  };
}

function resolveTrackerBannerClass(s, hasDangerBox) {
  if (s.status === 'terkarantina' || hasDangerBox) return 'quarantined';
  if (s.status === 'terlambat') return 'delayed';
  if (s.status === 'tiba') return 'arrived';
  return '';
}

function resolveTrackerActiveStep(status) {
  if (status === 'siap_kirim') return 0;
  if (status === 'tiba') return 3;
  if (status === 'diterima_bast') return 4;
  return 2;
}

function resolveMilestoneStepState(m, idx, activeStep, status) {
  if (idx < activeStep) return { cls: 'done', icon: '✓' };
  if (idx !== activeStep) return { cls: '', icon: m.num };
  if (status === 'terlambat') return { cls: 'warn', icon: m.num };
  if (status === 'terkarantina') return { cls: 'danger', icon: m.num };
  return { cls: 'current', icon: m.num };
}

function buildTrackerScheduleMetaHtml(s, retInfo) {
  if (!s.departure_at && !s.target_arrival_at && !retInfo) return '';
  const parts = [];
  if (retInfo) {
    parts.push(`<span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>`);
  }
  if (s.departure_at) {
    parts.push(`<span class="stat-hint" style="margin-top:0;">Berangkat: ${formatDateTimeId(s.departure_at)}</span>`);
  }
  if (s.target_arrival_at) {
    parts.push(`<span class="stat-hint" style="margin-top:0;">Target tiba: ${formatDateTimeId(s.target_arrival_at)}</span>`);
  }
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;align-items:center;">${parts.join('')}</div>`;
}

function buildTrackerActionButtonsHtml(s, perms) {
  const buttons = [
    `<button type="button" class="btn btn-secondary btn-contact-driver" data-ship-id="${s.id}">Hubungi Pengantar</button>`
  ];
  if (perms.canEditSchedule) {
    buttons.push(`<button type="button" class="btn btn-secondary btn-ship-edit-sched" data-ship-id="${s.id}">Atur Jadwal</button>`);
  }
  if (perms.canStartDispatch) {
    buttons.push(`<button type="button" class="btn btn-primary btn-ship-depart" data-ship-id="${s.id}">Berangkatkan Armada</button>`);
  }
  if (perms.awaitingPacking) {
    buttons.push('<span class="stat-hint">Menunggu pengemasan gudang</span>');
  }
  if (perms.canToggleDelay) {
    const isDelayed = s.status === 'terlambat';
    const btnClass = isDelayed ? 'btn-primary' : 'btn-warn';
    const nextStatus = isDelayed ? 'dalam_perjalanan' : 'terlambat';
    const btnLabel = isDelayed ? 'Kembali Lancar' : 'Tandai Terlambat';
    buttons.push(
      `<button type="button" class="btn ${btnClass} btn-toggle-delay" data-ship-id="${s.id}" data-next-status="${nextStatus}">${btnLabel}</button>`
    );
  }
  if (perms.canMarkArrived) {
    buttons.push(`<button type="button" class="btn btn-secondary btn-ship-arrived" data-ship-id="${s.id}">Tandai Sudah Tiba</button>`);
  }
  if (perms.canSignBast) {
    buttons.push(`<button type="button" class="btn btn-primary btn-ship-bast" data-ship-id="${s.id}">Konfirmasi Terima</button>`);
  }
  if (perms.isSecondaryRouteStop) {
    buttons.push('<span class="badge badge-neutral">Titik Rute Lanjutan</span>');
  }
  if (perms.hasScheduleDoc) {
    buttons.push(`<button type="button" class="btn btn-secondary btn-ship-dispatch-doc" data-ship-id="${s.id}">Surat Tugas</button>`);
  }
  return buttons.join('');
}

function resolveBoxDisplayTemp(s, b) {
  if (!s.bast) return b.current_temp_c;
  const bt = s.bast.box_temps?.find((x) => Number(x.box_id) === Number(b.id));
  return bt ? bt.arrival_temp_c : s.bast.arrival_temp_c;
}

function buildTrackerPackageBoxesHtml(s) {
  const boxes = s.boxes || [];
  if (boxes.length === 0) {
    return '<div class="stat-hint">Kotak pendingin disiapkan oleh petugas gudang.</div>';
  }
  return boxes
    .map((b) => {
      const dispTemp = resolveBoxDisplayTemp(s, b);
      const badge = getBoxHealthBadge(b);
      const itemsHtml = (b.items || [])
        .map(
          (it) =>
            `<li><strong>${escapeHtml(it.vaccine_name)}</strong> — ${formatDoses(it.quantity_doses)} (Batch ${escapeHtml(it.batch_code)})</li>`
        )
        .join('');
      const arrivalPrefix = s.bast ? 'Tiba: ' : '';
      return `
        <div class="ship-package-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
            <div>
              <strong>${escapeHtml(b.box_code)}</strong>
              <span class="stat-hint">(${escapeHtml(b.label || 'Kotak Pendingin')})</span>
            </div>
            <span class="badge ${badge.badge}">
              ${arrivalPrefix}${escapeHtml(formatTemp(dispTemp))} &bull; ${escapeHtml(badge.label)}
            </span>
          </div>
          <div class="stat-hint">Batas aman: ${formatTemp(b.min_safe_temp_c)} s.d. ${formatTemp(b.max_safe_temp_c)}</div>
          <ul style="padding-left:18px;margin-top:6px;font-size:13px;">
            ${itemsHtml || '<li>Tidak ada rincian isi vaksin.</li>'}
          </ul>
        </div>
      `;
    })
    .join('');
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
  const bannerCls = resolveTrackerBannerClass(s, tr.hasDangerBox);
  const activeStep = resolveTrackerActiveStep(s.status);

  const milestones = [
    { label: 'Dikemas', num: '1' },
    { label: 'Diserahkan', num: '2' },
    { label: 'Di Jalan', num: '3' },
    { label: 'Tiba & Terima', num: '4' }
  ];
  const milestonesHtml = milestones
    .map((m, idx) => {
      const { cls, icon } = resolveMilestoneStepState(m, idx, activeStep, s.status);
      return `
        <div class="ship-step-item ${cls}">
          <span class="ship-step-circle">${icon}</span>
          <span>${m.label}</span>
        </div>
      `;
    })
    .join('');

  const timeline = buildTrackingTimeline(s, tr);
  const perms = getShipmentPermissions(s, role);
  const routeStops =
    Array.isArray(s.route_stops) && s.route_stops.length > 0
      ? s.route_stops
      : [{ stop_order: 1, stop_name: dest }];
  const routeChainText = routeStops
    .map((rs, idx) => `${rs.stop_order || idx + 1}. ${escapeHtml(rs.stop_name || rs.stop_label || dest)}`)
    .join(' &rarr; ');
  const retInfo = getRetentionBadgeInfo(s);
  const fleetLabelHtml = s.fleet_name
    ? `<span class="stat-hint" style="font-weight:600;"> &bull; ${escapeHtml(s.fleet_name)}</span>`
    : '';
  const scheduleMetaHtml = buildTrackerScheduleMetaHtml(s, retInfo);
  const actionButtonsHtml = buildTrackerActionButtonsHtml(s, perms);
  const packageBoxesHtml = buildTrackerPackageBoxesHtml(s);

  return `
    <div class="card ship-detail-panel" id="shipmentTrackerPanel">
      <div class="ship-hero-banner ${bannerCls}">
        <div>
          <div class="ship-hero-title">${escapeHtml(s.shipment_code)} &bull; ${escapeHtml(st.label)}</div>
          <div class="ship-hero-sub">
            ${escapeHtml(origin)} &rarr; ${escapeHtml(dest)} &bull; Sisa waktu: <strong>${escapeHtml(tr.remainingText)}</strong>
          </div>
        </div>
        <span class="badge" style="background:rgba(255,255,255,0.2);color:#ffffff;">${tr.progressPct}% Rute</span>
      </div>

      <div class="ship-step-track">
        ${milestonesHtml}
      </div>

      <div class="ship-courier-card">
        <div class="ship-courier-profile">
          <div class="ship-courier-avatar">${escapeHtml(getInitials(s.courier_name))}</div>
          <div>
            <div style="font-weight:700;font-size:15px;">
              ${escapeHtml(s.courier_name)}
              ${fleetLabelHtml}
            </div>
            <div class="stat-hint" style="margin-top:0;">
              ${escapeHtml(s.vehicle_plate)} &bull; ${escapeHtml(s.driver_phone)} &bull; ${tr.speedKmh} km/jam
            </div>
            <div class="stat-hint" style="margin-top:2px;">
              Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong> &bull; Koordinat: ${tr.lat}, ${tr.lng}
            </div>
            <div class="stat-hint" style="margin-top:2px;">
              Rute (${routeStops.length} titik): <strong>${routeChainText}</strong>
            </div>
            ${scheduleMetaHtml}
          </div>
        </div>
        <div class="row-actions">
          ${actionButtonsHtml}
        </div>
      </div>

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

      <div class="ship-package-section">
        <div style="font-weight:800;font-size:14px;color:var(--text-main);">
          Rincian Isi Paket &amp; Suhu Kotak Pendingin (${(s.boxes || []).length} Kotak)
        </div>
        ${packageBoxesHtml}
      </div>
    </div>
  `;
}

function buildShipmentRowRouteHtml(s, dest) {
  const stops = Array.isArray(s.route_stops) ? s.route_stops : [];
  if (stops.length === 0) {
    return `<div class="stat-hint">&rarr; ${escapeHtml(dest || '-')}</div>`;
  }
  return stops
    .map((stItem, i) => {
      const prefix = stops.length > 1 ? `${i + 1}. ` : '&rarr; ';
      return `<div class="stat-hint">${prefix}${escapeHtml(stItem.stop_name || stItem.stop_label || dest)}</div>`;
    })
    .join('');
}

function buildShipmentRowBoxesHtml(s) {
  return (s.boxes || [])
    .map((b) => {
      const vaxCount = (b.items || []).length;
      const displayTemp = resolveBoxDisplayTemp(s, b);
      const tempText = s.bast ? `Tiba: ${formatTemp(displayTemp)}` : formatTemp(displayTemp);
      return `<strong>${escapeHtml(b.box_code)}</strong> (${tempText}, ${vaxCount} jenis vaksin)`;
    })
    .join('<br/>');
}

function buildShipmentRowRetentionHtml(s) {
  const retInfo = getRetentionBadgeInfo(s);
  if (!retInfo) return '';
  const coolingLabel = s.cooling_type || `${s.cooling_durability_hours} jam`;
  const liveRemHtml = retInfo.liveRemainingText
    ? `<div class="stat-hint">${escapeHtml(retInfo.liveRemainingText)}</div>`
    : '';
  return `
    <div style="margin-top:6px;">
      <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
      <div class="stat-hint">${escapeHtml(coolingLabel)} &bull; ${escapeHtml(retInfo.marginText)}</div>
      ${liveRemHtml}
    </div>
  `;
}

function buildShipmentRowEtaHtml(s, tr) {
  if (s.target_arrival_at) {
    return `<div class="stat-hint">Target tiba: ${formatDateTimeId(s.target_arrival_at)} &bull; ${escapeHtml(tr.remainingText)}</div>`;
  }
  const etaTimeSuffix = s.eta_time ? ` • ${escapeHtml(s.eta_time)} WIB` : '';
  return `<div class="stat-hint">Perkiraan tiba: ${formatDateId(s.eta_date)}${etaTimeSuffix} &bull; ${escapeHtml(tr.remainingText)}</div>`;
}

function buildShipmentRowActionsHtml(s, perms) {
  const actions = [
    `<button type="button" class="btn btn-secondary btn-focus-map" data-ship-id="${s.id}">Lacak</button>`,
    `<button type="button" class="btn btn-secondary btn-ship-detail" data-ship-id="${s.id}">Detail</button>`
  ];
  if (perms.canEditSchedule) {
    actions.push(`<button type="button" class="btn btn-secondary btn-ship-edit-sched" data-ship-id="${s.id}">Atur Jadwal</button>`);
  }
  if (perms.canStartDispatch) {
    actions.push(`<button type="button" class="btn btn-primary btn-ship-depart" data-ship-id="${s.id}">Berangkatkan Armada</button>`);
  }
  if (perms.awaitingPacking) {
    actions.push('<span class="stat-hint">Menunggu pengemasan gudang</span>');
  }
  if (perms.canMarkArrived) {
    actions.push(`<button type="button" class="btn btn-secondary btn-ship-arrived" data-ship-id="${s.id}">Tandai Sudah Tiba</button>`);
  }
  if (perms.canSignBast) {
    actions.push(`<button type="button" class="btn btn-primary btn-ship-bast" data-ship-id="${s.id}">Konfirmasi Terima &amp; Cetak Bukti</button>`);
  }
  if (perms.isSecondaryRouteStop) {
    actions.push('<span class="badge badge-neutral">Titik Rute Lanjutan</span>');
  }
  if (perms.hasScheduleDoc) {
    actions.push(`<button type="button" class="btn btn-secondary btn-ship-dispatch-doc" data-ship-id="${s.id}">Surat Tugas</button>`);
  }
  if (s.bast) {
    actions.push(`<button type="button" class="btn btn-secondary btn-ship-reprint" data-ship-id="${s.id}">Cetak Bukti</button>`);
  }
  return actions.join('');
}

function buildShipmentTableRowHtml(s, role) {
  const st = SHIPMENT_STATUS_MAP[s.status] || { label: s.status, badge: 'badge-neutral' };
  const tr = computeShipmentTracking(s);
  const origin = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const dest = s.shipment_type === 'pabrik_ke_gudang' ? s.warehouse_name : s.facility_name;
  const isRowSelected = s.id === focusedShipmentId;
  const routeHtml = buildShipmentRowRouteHtml(s, dest);
  const boxesText = buildShipmentRowBoxesHtml(s);
  const retentionHtml = buildShipmentRowRetentionHtml(s);
  const etaHtml = buildShipmentRowEtaHtml(s, tr);
  const perms = getShipmentPermissions(s, role);
  const actionsHtml = buildShipmentRowActionsHtml(s, perms);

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
        ${etaHtml}
      </td>
      <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
      <td>
        <div class="row-actions">
          ${actionsHtml}
        </div>
      </td>
    </tr>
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
    const shipments = res.data || [];
    const allRequisitions = reqsRes?.data || [];
    const q = state.searchQuery.trim().toLowerCase();

    const searchFiltered = shipments.filter((s) => {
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
    const inTransitCount = shipments.filter((s) => ['dalam_perjalanan', 'terlambat'].includes(s.status)).length;
    const safeCoolingCount = shipments.filter((s) => {
      if (!['siap_kirim', 'dalam_perjalanan', 'terlambat'].includes(s.status)) return false;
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
          <p class="section-subtitle">Susun jadwal rute logistik, pantau posisi armada di peta Jawa Timur, ketahanan pendingin, dan kelola serah terima</p>
        </div>
        <div class="section-actions">
          ${role === 'dinkes'
            ? '<button type="button" id="openScheduleModalBtn" class="btn btn-primary">Susun Jadwal &amp; Armada</button>'
            : ''
          }
          <button type="button" id="toggleAutoTrackBtn" class="btn ${autoTrackTimerId ? 'btn-primary' : 'btn-secondary'}">
            ${autoTrackTimerId ? 'Pembaruan Otomatis: Aktif (5d)' : 'Pembaruan Otomatis: Nonaktif'}
          </button>
          <button type="button" id="refreshGpsPosBtn" class="btn btn-secondary">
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

      <div class="ship-tracker-split">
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
          ${buildSelectedLocationPanelHtml(selectedHubKey, shipments, allRequisitions, state.user)}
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

        ${buildSelectedShipmentTrackerHtml(selectedShipment, role)}
      </div>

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
                  ${filtered.map((s) => buildShipmentTableRowHtml(s, role)).join('')}
                </tbody>
              </table>
            </div>
          `
        }
      </div>
    `;

    container.querySelectorAll('.ship-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeStatusFilter = btn.dataset.shipFilter || 'all';
        renderShipmentsView(container);
      });
    });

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
            } catch (err) {
              console.debug('setPointerCapture skipped:', err?.message || err);
            }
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
          } catch (err) {
            console.debug('releasePointerCapture skipped:', err?.message || err);
          }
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

    const advanceLivePositions = (silent = false) => {
      for (const s of shipments) {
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

    const focusShipment = (shipId) => {
      const s = shipments.find((x) => x.id === shipId);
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
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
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
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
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
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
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
        const s = shipments.find((x) => x.id === Number(btn.dataset.shipId));
        if (s && s.bast) printBastDocument(s, s.bast);
      });
    });
  } catch (err) {
    if (seq !== shipmentsRenderSeq || state.activeView !== 'shipments') return;
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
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

function buildDetailRouteStopsHtml(s, stops) {
  if (stops.length > 0) {
    return stops
      .map((stItem) => {
        const dotCls = stItem.status === 'selesai' || stItem.status === 'tiba' ? 'done' : '';
        const addrHtml = stItem.stop_address ? `<div class="stat-hint">${escapeHtml(stItem.stop_address)}</div>` : '';
        const etaHtml = stItem.estimated_arrival_at
          ? ` &bull; Perkiraan tiba: ${formatDateTimeId(stItem.estimated_arrival_at)}`
          : '';
        return `
          <div class="route-stop-item">
            <span class="route-stop-dot ${dotCls}"></span>
            <div><strong>Titik ${Number(stItem.stop_order)}: ${escapeHtml(stItem.stop_name)}</strong></div>
            ${addrHtml}
            <div class="stat-hint">Jarak: ${Number(stItem.distance_km || 0).toFixed(1)} km${etaHtml}</div>
          </div>
        `;
      })
      .join('');
  }
  const doneCls = ['tiba', 'diterima_bast'].includes(s.status) ? 'done' : '';
  const etaText = s.target_arrival_at ? formatDateTimeId(s.target_arrival_at) : formatDateId(s.eta_date);
  return `
    <div class="route-stop-item">
      <span class="route-stop-dot ${doneCls}"></span>
      <div><strong>Tujuan: ${escapeHtml(s.facility_name || s.warehouse_name)}</strong></div>
      <div class="stat-hint">Perkiraan tiba: ${etaText}</div>
    </div>
  `;
}

function buildDetailRouteTimelineHtml(s, stops) {
  const originName = s.shipment_type === 'pabrik_ke_gudang' ? s.manufacturer_name : s.warehouse_name;
  const originSub = s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}` : 'Gudang Pengirim';
  const stopsHtml = buildDetailRouteStopsHtml(s, stops);
  return `
    <div class="card" style="margin-bottom:0;">
      <h3 class="card-title" style="margin-bottom:10px;">Rute Logistik &amp; Urutan Titik Pemberhentian</h3>
      <div class="route-timeline">
        <div class="route-stop-item">
          <span class="route-stop-dot origin"></span>
          <div><strong>Titik Asal: ${escapeHtml(originName)}</strong></div>
          <div class="stat-hint">${originSub}</div>
        </div>
        ${stopsHtml}
      </div>
    </div>
  `;
}

function resolveRetentionBoxTone(badge) {
  if (badge === 'badge-danger') return { boxTone: 'bahaya', fillTone: 'bahaya' };
  if (badge === 'badge-warn') return { boxTone: 'waspada', fillTone: 'waspada' };
  return { boxTone: 'aman', fillTone: '' };
}

function buildDetailRetentionHtml(s) {
  const retInfo = getRetentionBadgeInfo(s);
  if (!retInfo) return '';
  const { boxTone, fillTone } = resolveRetentionBoxTone(retInfo.badge);
  const coolingLabel = s.cooling_type || `${s.cooling_durability_hours} jam`;
  const liveRemHtml = retInfo.liveRemainingText
    ? `<div style="font-size:14px;font-weight:700;">${escapeHtml(retInfo.liveRemainingText)}</div>`
    : '';
  return `
    <div class="retention-box ${boxTone}">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <strong>Status Ketahanan Pendingin (${escapeHtml(coolingLabel)})</strong>
        <span class="badge ${retInfo.badge}">${escapeHtml(retInfo.label)}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:14px;">
        <span>Waktu Tempuh: <strong>${formatDurationMinutes(retInfo.travelMin)}</strong></span>
        <span>Ketahanan Maksimal: <strong>${s.cooling_durability_hours} jam</strong></span>
        <span>Selisih: <strong>${escapeHtml(retInfo.marginText)}</strong></span>
      </div>
      <div class="retention-meter-track">
        <div class="retention-meter-fill ${fillTone}" style="width:${retInfo.usedPercent}%;"></div>
      </div>
      ${liveRemHtml}
    </div>
  `;
}

function buildDetailBastSummaryHtml(s) {
  if (!s.bast) return '';
  const conditionLabels = {
    baik_lengkap: 'Baik dan Lengkap',
    suhu_bermasalah: 'Suhu Bermasalah (Dikarantina)',
    jumlah_kurang: 'Jumlah Tidak Lengkap'
  };
  const bastBoxTempsText =
    Array.isArray(s.bast.box_temps) && s.bast.box_temps.length > 0
      ? s.bast.box_temps.map((bt) => `${escapeHtml(bt.box_code)}: ${formatTemp(bt.arrival_temp_c)}`).join(' • ')
      : formatTemp(s.bast.arrival_temp_c);
  return `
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

function buildDetailEtaLineHtml(s) {
  if (s.target_arrival_at) {
    return `Target Tiba: ${formatDateTimeId(s.target_arrival_at)}`;
  }
  const etaTimeSuffix = s.eta_time ? ` pukul ${escapeHtml(s.eta_time)} WIB` : '';
  return `Perkiraan Tiba: ${formatDateId(s.eta_date)}${etaTimeSuffix}`;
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
  const routeTimelineHtml = buildDetailRouteTimelineHtml(s, stops);
  const retentionHtml = buildDetailRetentionHtml(s);
  const bastSummaryHtml = buildDetailBastSummaryHtml(s);
  const etaLineHtml = buildDetailEtaLineHtml(s);
  const hasScheduleDoc = Boolean(s.fleet_name || s.cooling_durability_hours || stops.length > 0);

  openModal({
    title: `Rincian Pengiriman ${s.shipment_code}`,
    bodyHtml: `
      <div class="inline-alert info">
        Surat Jalan: <strong>${escapeHtml(s.delivery_note_number)}</strong><br/>
        ${s.fleet_name ? `Armada: <strong>${escapeHtml(s.fleet_name)}</strong><br/>` : ''}
        Pengemudi: ${escapeHtml(s.courier_name)} • ${escapeHtml(s.vehicle_plate)} • ${escapeHtml(s.driver_phone)}<br/>
        ${s.departure_at ? `Keberangkatan: ${formatDateTimeId(s.departure_at)}<br/>` : ''}
        ${etaLineHtml}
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

function formatBoxItemsDesc(items) {
  return (items || [])
    .map((it) => `${escapeHtml(it.vaccine_name)} (${formatDoses(it.quantity_doses)})`)
    .join(', ');
}

function buildBastBoxTempFieldsHtml(boxes) {
  if (boxes.length > 1) {
    const multiBoxRows = boxes
      .map((b, idx) => {
        const minS = Number(b.min_safe_temp_c ?? 2.0);
        const maxS = Number(b.max_safe_temp_c ?? 8.0);
        const defVal = resolveInitialBoxTemp(b);
        const itemsDesc = formatBoxItemsDesc(b.items);
        const inputId = idx === 0 ? 'sBastTemp' : `sBastTemp-${b.id}`;
        const itemsDescHtml = itemsDesc ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : '';
        return `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;">
            <div style="flex:1;min-width:200px;">
              <div><strong>${escapeHtml(b.box_code)}</strong> — ${escapeHtml(b.label || 'Kotak Pendingin')}</div>
              ${itemsDescHtml}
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
      .join('');

    return `
      <div class="card" style="margin-bottom:0;background:#f8fafc;padding:12px;">
        <div class="form-label" style="margin-bottom:8px;">Pemeriksaan Suhu per Kotak Pendingin (${boxes.length} Kotak)</div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${multiBoxRows}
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
    `;
  }

  if (boxes.length === 1) {
    const b0 = boxes[0];
    const itemsDesc = formatBoxItemsDesc(b0.items);
    const itemsDescHtml = itemsDesc ? `<div class="stat-hint">Isi: ${itemsDesc}</div>` : '';
    return `
      <div class="form-row-2">
        <div class="form-group">
          <label for="sBastTemp" class="form-label">Suhu Kotak ${escapeHtml(b0.box_code)} Saat Tiba (°C)</label>
          <input
            type="number"
            id="sBastTemp"
            class="form-control s-bast-box-temp"
            data-box-id="${b0.id}"
            data-box-code="${escapeHtml(b0.box_code)}"
            data-min-temp="${Number(b0.min_safe_temp_c ?? 2.0)}"
            data-max-temp="${Number(b0.max_safe_temp_c ?? 8.0)}"
            step="0.1"
            value="${resolveInitialBoxTemp(b0)}"
            required
          />
          ${itemsDescHtml}
          <div class="stat-hint">Batas aman: <strong>${formatTemp(b0.min_safe_temp_c)} s.d. ${formatTemp(b0.max_safe_temp_c)}</strong></div>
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
  }

  return `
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
}

function openBastSignModal(s, refreshFn) {
  const isFactoryReceipt = s.shipment_type === 'pabrik_ke_gudang';
  const boxes = s.boxes || [];
  const boxTempFieldsHtml = buildBastBoxTempFieldsHtml(boxes);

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
      bindArrivalTempWarning(
        '.s-bast-box-temp',
        'sBastTempWarn',
        'Pilih kondisi "Suhu Bermasalah (Karantina)" untuk mengkarantina kiriman.'
      );

      document.getElementById('sBastCancelBtn')?.addEventListener('click', closeModal);
      document.getElementById('sBastConfirmBtn')?.addEventListener('click', async () => {
        const { boxTemps, singleTemp, errorMessage } = collectArrivalTemps('.s-bast-box-temp', 'sBastTemp');
        if (errorMessage) {
          showToast('Suhu Wajib Diisi', errorMessage, 'peringatan');
          return;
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
