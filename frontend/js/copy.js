export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatTemp(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  return `${num > 0 ? '+' : ''}${num.toFixed(1)}°C`;
}

export function formatDoses(val) {
  const num = Number(val || 0);
  return `${num.toLocaleString('id-ID')} dosis`;
}

export function formatDateId(dateStr) {
  if (!dateStr) return '-';
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr).trim());
  const d = isoMatch
    ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
    : new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function getTodayIso() {
  return getOffsetIsoDate(0);
}

export function getOffsetIsoDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseStrictIntInput(rawVal) {
  const trimmed = String(rawVal ?? '').trim();
  if (!trimmed) return NaN;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : NaN;
}

export function formatDateTimeId(dateStr) {
  if (!dateStr) return '-';
  const normalized = String(dateStr).includes('T') ? String(dateStr) : String(dateStr).replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export const ROLE_LABELS = {
  dinkes: 'Admin Dinas Kesehatan',
  gudang: 'Petugas Gudang Farmasi',
  puskesmas: 'Petugas Puskesmas',
  produsen: 'Produsen Vaksin'
};

export const REQUISITION_STATUS_MAP = {
  menunggu_persetujuan: { label: 'Menunggu Persetujuan', badge: 'badge-warn' },
  disetujui_dinkes: { label: 'Disetujui Dinas', badge: 'badge-info' },
  sedang_dikemas: { label: 'Sedang Dikemas', badge: 'badge-info' },
  dalam_perjalanan: { label: 'Sedang Dikirim', badge: 'badge-info' },
  tiba_di_puskesmas: { label: 'Sudah Tiba', badge: 'badge-safe' },
  selesai_bast: { label: 'Selesai Diterima', badge: 'badge-safe' },
  ditolak: { label: 'Ditolak', badge: 'badge-danger' },
  terkarantina_pengiriman: { label: 'Dikarantina', badge: 'badge-danger' }
};

export const PO_STATUS_MAP = {
  menunggu_konfirmasi: { label: 'Menunggu Konfirmasi Pabrik', badge: 'badge-warn' },
  diproses_pabrik: { label: 'Sedang Disiapkan Pabrik', badge: 'badge-info' },
  siap_kirim: { label: 'Siap Dikirim', badge: 'badge-info' },
  dalam_perjalanan: { label: 'Sedang Dikirim', badge: 'badge-info' },
  diterima_gudang: { label: 'Sudah Diterima Gudang', badge: 'badge-safe' },
  ditolak: { label: 'Ditolak Pabrik', badge: 'badge-danger' },
  terkarantina: { label: 'Kiriman Dikarantina', badge: 'badge-danger' }
};

export const SHIPMENT_STATUS_MAP = {
  siap_kirim: { label: 'Siap Dikirim', badge: 'badge-neutral' },
  dalam_perjalanan: { label: 'Sedang Dikirim', badge: 'badge-info' },
  terlambat: { label: 'Terlambat', badge: 'badge-warn' },
  tiba: { label: 'Sudah Tiba', badge: 'badge-safe' },
  diterima_bast: { label: 'Selesai Diterima', badge: 'badge-safe' },
  terkarantina: { label: 'Dikarantina', badge: 'badge-danger' }
};

export const BATCH_STATUS_MAP = {
  tersedia: { label: 'Siap Dipakai', badge: 'badge-safe' },
  terkarantina: { label: 'Terkarantina', badge: 'badge-danger' },
  rusak: { label: 'Dimusnahkan', badge: 'badge-danger' },
  habis: { label: 'Stok Habis', badge: 'badge-neutral' },
  kedaluwarsa: { label: 'Kedaluwarsa', badge: 'badge-danger' },
  dalam_pengiriman_pabrik: { label: 'Dalam Pengiriman', badge: 'badge-info' },
  dikembalikan_pabrik: { label: 'Dikembalikan ke Pabrik', badge: 'badge-neutral' }
};

export function getBoxHealthBadge(box) {
  if (!box) return { label: '-', badge: 'badge-neutral' };
  if (box.health_status === 'terkarantina') {
    return { label: 'Dikarantina', badge: 'badge-warn' };
  }
  if (box.current_temp_c > box.max_safe_temp_c) {
    return { label: 'Bahaya: Suhu Terlalu Panas', badge: 'badge-danger' };
  }
  if (box.current_temp_c < box.min_safe_temp_c) {
    return { label: 'Bahaya: Suhu Terlalu Dingin', badge: 'badge-danger' };
  }
  return { label: 'Suhu Aman', badge: 'badge-safe' };
}

export const FLEET_COURIER_CATALOG = [
  // Gudang Surabaya (warehouse_id: 1)
  { scope: 'wh_1', courier_name: 'Agus Setiawan', vehicle_plate: 'L 8821 AB', driver_phone: '081234560099' },
  { scope: 'wh_1', courier_name: 'Fajar Nugroho', vehicle_plate: 'L 9042 CD', driver_phone: '081234560101' },
  { scope: 'wh_1', courier_name: 'Dedi Kurniawan', vehicle_plate: 'L 9318 EF', driver_phone: '081234560102' },
  { scope: 'wh_1', courier_name: 'Wahyu Hidayat', vehicle_plate: 'L 9574 GH', driver_phone: '081234560103' },
  { scope: 'wh_1', courier_name: 'Surya Pratama', vehicle_plate: 'L 9721 JK', driver_phone: '081234560104' },
  // Gudang Malang (warehouse_id: 2)
  { scope: 'wh_2', courier_name: 'Bambang Sutrisno', vehicle_plate: 'N 9124 AB', driver_phone: '081234567801' },
  { scope: 'wh_2', courier_name: 'Hendra Gunawan', vehicle_plate: 'N 8412 CD', driver_phone: '081334560201' },
  { scope: 'wh_2', courier_name: 'Rendra Saputra', vehicle_plate: 'N 8659 EF', driver_phone: '081334560202' },
  { scope: 'wh_2', courier_name: 'Ilham Permana', vehicle_plate: 'N 8930 GH', driver_phone: '081334560203' },
  // Gudang Jember (warehouse_id: 3)
  { scope: 'wh_3', courier_name: 'Eko Prasetyo', vehicle_plate: 'P 8812 CD', driver_phone: '081234567802' },
  { scope: 'wh_3', courier_name: 'Taufik Rahman', vehicle_plate: 'P 9145 EF', driver_phone: '081534560301' },
  { scope: 'wh_3', courier_name: 'Bayu Wibisono', vehicle_plate: 'P 9382 GH', driver_phone: '081534560302' },
  { scope: 'wh_3', courier_name: 'Arif Budiman', vehicle_plate: 'P 9604 JK', driver_phone: '081534560303' },
  // Pabrik Bio Farma (manufacturer_id: 1)
  { scope: 'mfg_1', courier_name: 'Rudi Hartono', vehicle_plate: 'D 9045 BF', driver_phone: '081200008899' },
  { scope: 'mfg_1', courier_name: 'Darmawan Putra', vehicle_plate: 'D 9182 BG', driver_phone: '081200008901' },
  { scope: 'mfg_1', courier_name: 'Andika Mahendra', vehicle_plate: 'D 9340 BH', driver_phone: '081200008902' },
  // Pabrik Kimia Farma (manufacturer_id: 2)
  { scope: 'mfg_2', courier_name: 'Slamet Wahyudi', vehicle_plate: 'B 9128 KF', driver_phone: '081300007701' },
  { scope: 'mfg_2', courier_name: 'Haryo Susanto', vehicle_plate: 'B 9274 KG', driver_phone: '081300007702' },
  { scope: 'mfg_2', courier_name: 'Teguh Santoso', vehicle_plate: 'B 9416 KH', driver_phone: '081300007703' }
];

export function getUsedFleetSets(existingShipments = []) {
  const usedCouriers = new Set();
  const usedPlates = new Set();
  const activeStatuses = new Set(['siap_kirim', 'dalam_perjalanan', 'terlambat', 'tiba']);
  for (const s of existingShipments || []) {
    if (s?.status && !activeStatuses.has(s.status)) continue;
    if (s?.courier_name) usedCouriers.add(String(s.courier_name).trim().toLowerCase());
    if (s?.vehicle_plate) usedPlates.add(String(s.vehicle_plate).trim().toUpperCase());
  }
  return { usedCouriers, usedPlates };
}

function resolveFallbackPlatePrefix(type, warehouseId, manufacturerId) {
  if (type === 'produsen') {
    return Number(manufacturerId) === 2 ? 'B' : 'D';
  }
  if (Number(warehouseId) === 2) return 'N';
  if (Number(warehouseId) === 3) return 'P';
  return 'L';
}

export function pickUniqueCourierAssignment(existingShipments = [], options = {}) {
  const { type = 'gudang', warehouseId = 1, manufacturerId = 1 } = options;
  const preferredScope = type === 'produsen' ? `mfg_${manufacturerId || 1}` : `wh_${warehouseId || 1}`;
  const { usedCouriers, usedPlates } = getUsedFleetSets(existingShipments);

  const prioritized = [
    ...FLEET_COURIER_CATALOG.filter((f) => f.scope === preferredScope),
    ...FLEET_COURIER_CATALOG.filter((f) => f.scope !== preferredScope)
  ];

  const available = prioritized.find(
    (f) => !usedCouriers.has(f.courier_name.toLowerCase()) && !usedPlates.has(f.vehicle_plate.toUpperCase())
  );
  if (available) {
    return { ...available };
  }

  // Fallback generator guaranteed distinct from all existing shipments
  const platePrefix = resolveFallbackPlatePrefix(type, warehouseId, manufacturerId);
  const firstNames = ['Bagas', 'Dimas', 'Galang', 'Iqbal', 'Naufal', 'Pras', 'Reza', 'Satrio', 'Yoga', 'Zaki'];
  const lastNames = ['Wijaya', 'Saputra', 'Pratama', 'Hidayat', 'Santoso', 'Maulana', 'Ramadhan', 'Nugraha'];
  let idx = (existingShipments?.length || 0) + 1;
  while (idx < 999) {
    const fn = firstNames[idx % firstNames.length];
    const ln = lastNames[(idx * 3) % lastNames.length];
    const courier_name = `${fn} ${ln} ${idx}`;
    const numPart = String(8100 + ((idx * 37) % 1800));
    const letters = String.fromCharCode(65 + (idx % 26)) + String.fromCharCode(65 + ((idx * 5) % 26));
    const vehicle_plate = `${platePrefix} ${numPart} ${letters}`;
    const driver_phone = `0812${String(34000000 + idx * 137).slice(0, 8)}`;
    if (!usedCouriers.has(courier_name.toLowerCase()) && !usedPlates.has(vehicle_plate.toUpperCase())) {
      return { scope: preferredScope, courier_name, vehicle_plate, driver_phone };
    }
    idx += 1;
  }
  return {
    scope: preferredScope,
    courier_name: `Pengantar ${Date.now()}`,
    vehicle_plate: `${platePrefix} 9999 ZZ`,
    driver_phone: '081299990000'
  };
}

export function formatDurationMinutes(totalMinutes) {
  const mins = Math.round(Number(totalMinutes));
  if (!Number.isFinite(mins) || mins < 0) return '-';
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs === 0) return `${rem} menit`;
  if (rem === 0) return `${hrs} jam`;
  return `${hrs} jam ${rem} mnt`;
}

function evaluateLiveRetention(shipment, capacityMin, initialBadge, initialLabel) {
  let badge = initialBadge;
  let label = initialLabel;
  if (shipment.status !== 'dalam_perjalanan' || !shipment.departure_at) {
    return { badge, label, liveRemainingText: '' };
  }

  const m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(String(shipment.departure_at).trim());
  if (!m) {
    return { badge, label, liveRemainingText: '' };
  }

  const depDt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (isNaN(depDt.getTime())) {
    return { badge, label, liveRemainingText: '' };
  }

  const elapsedMin = Math.max(0, Math.round((Date.now() - depDt.getTime()) / 60000));
  const remMin = capacityMin - elapsedMin;
  const liveRemainingText =
    remMin > 0
      ? `Sisa ketahanan pendingin: ${formatDurationMinutes(remMin)}`
      : 'Batas ketahanan pendingin terlewati, segera periksa suhu kotak';

  if (remMin <= 0) {
    badge = 'badge-danger';
    label = 'Batas Pendingin Habis';
  } else if (remMin <= 120 && badge === 'badge-safe') {
    badge = 'badge-warn';
    label = 'Ketahanan Menipis';
  }

  return { badge, label, liveRemainingText };
}

export function getRetentionBadgeInfo(shipment) {
  if (!shipment) return null;
  const travelMin = Number(shipment.travel_duration_minutes);
  const coolingHrs = Number(shipment.cooling_durability_hours);
  if (!Number.isFinite(travelMin) || travelMin <= 0 || !Number.isFinite(coolingHrs) || coolingHrs <= 0) {
    return null;
  }

  const capacityMin = Math.round(coolingHrs * 60);
  const marginMin = capacityMin - Math.round(travelMin);
  let initialBadge = 'badge-safe';
  let initialLabel = 'Aman Sebelum Habis';
  if (marginMin < 0) {
    initialBadge = 'badge-danger';
    initialLabel = 'Melebihi Batas Pendingin';
  } else if (marginMin <= 120) {
    initialBadge = 'badge-warn';
    initialLabel = 'Cadangan Waktu Tipis';
  }

  const { badge, label, liveRemainingText } = evaluateLiveRetention(
    shipment,
    capacityMin,
    initialBadge,
    initialLabel
  );

  return {
    badge,
    label,
    capacityMin,
    travelMin: Math.round(travelMin),
    marginMin,
    marginText: marginMin >= 0 ? `Cadangan ${formatDurationMinutes(marginMin)}` : `Kurang ${formatDurationMinutes(Math.abs(marginMin))}`,
    usedPercent: Math.min(100, Math.max(4, Math.round((travelMin / capacityMin) * 100))),
    liveRemainingText
  };
}
