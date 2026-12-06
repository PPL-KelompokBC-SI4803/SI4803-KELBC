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
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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

export function formatDurationMinutes(totalMinutes) {
  const mins = Math.round(Number(totalMinutes));
  if (!Number.isFinite(mins) || mins < 0) return '-';
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs === 0) return `${rem} menit`;
  if (rem === 0) return `${hrs} jam`;
  return `${hrs} jam ${rem} mnt`;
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
  let badge = 'badge-safe';
  let label = 'Aman Sebelum Habis';
  if (marginMin < 0) {
    badge = 'badge-danger';
    label = 'Melebihi Batas Pendingin';
  } else if (marginMin <= 120) {
    badge = 'badge-warn';
    label = 'Cadangan Waktu Tipis';
  }

  let liveRemainingText = '';
  if (shipment.status === 'dalam_perjalanan' && shipment.departure_at) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(String(shipment.departure_at).trim());
    if (m) {
      const depDt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
      if (!isNaN(depDt.getTime())) {
        const elapsedMin = Math.max(0, Math.round((Date.now() - depDt.getTime()) / 60000));
        const remMin = capacityMin - elapsedMin;
        liveRemainingText =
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
      }
    }
  }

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
