const { AppError } = require('./errors');

const DEFAULT_COOLING_HOLD_HOURS = 48;

function toValidDateMs(input, fallbackToEndOfDay = false) {
  if (!input || typeof input !== 'string') return NaN;
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = fallbackToEndOfDay ? 'T18:00:00' : 'T08:00:00';
    return new Date(`${trimmed}${suffix}`).getTime();
  }
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  return new Date(normalized).getTime();
}

/**
 * Evaluates scheduled departure, estimated arrival, and cooler hold duration.
 * Throws 422 ERR_COOLING_HOLD_EXCEEDED only when enforceHoldLimit is true.
 */
function evaluateCoolingHoldSchedule({
  scheduledDepartureAt = null,
  etaDate,
  coolingHoldHours = DEFAULT_COOLING_HOLD_HOURS,
  enforceHoldLimit = false
}) {
  const holdHours = Number(coolingHoldHours || DEFAULT_COOLING_HOLD_HOURS);
  if (!Number.isFinite(holdHours) || holdHours < 4 || holdHours > 240) {
    throw new AppError(
      400,
      'ERR_BAD_REQUEST',
      'Batas ketahanan pendingin harus berupa angka antara 4 hingga 240 jam.'
    );
  }

  let normalizedDeparture = null;
  if (scheduledDepartureAt && typeof scheduledDepartureAt === 'string' && scheduledDepartureAt.trim()) {
    const depMs = toValidDateMs(scheduledDepartureAt, false);
    if (!Number.isFinite(depMs)) {
      throw new AppError(400, 'ERR_BAD_REQUEST', 'Format waktu keberangkatan jadwal tidak valid.');
    }
    normalizedDeparture = scheduledDepartureAt.trim();
  }

  const startMs = normalizedDeparture
    ? toValidDateMs(normalizedDeparture, false)
    : Date.now();
  const endMs = toValidDateMs(etaDate, true);

  let estimatedHours = 6;
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    const diffHours = Math.round((endMs - startMs) / 3600000);
    if (enforceHoldLimit && diffHours < 1) {
      throw new AppError(
        422,
        'ERR_DOMAIN_VALIDATION',
        'Perkiraan waktu tiba harus setelah jadwal keberangkatan armada.'
      );
    }
    estimatedHours = Math.max(1, diffHours);
  }

  const exceedsHoldLimit = estimatedHours > holdHours;
  if (enforceHoldLimit && exceedsHoldLimit) {
    throw new AppError(
      422,
      'ERR_COOLING_HOLD_EXCEEDED',
      `Jadwal pengiriman (${estimatedHours} jam) melebihi batas ketahanan pendingin kotak (${holdHours} jam). Percepat jadwal tiba atau pilih kotak berdaya tahan lebih lama.`
    );
  }

  return {
    scheduledDepartureAt: normalizedDeparture || new Date(startMs).toISOString().slice(0, 16).replace('T', ' '),
    coolingHoldHours: Math.round(holdHours),
    estimatedTransitHours: estimatedHours,
    exceedsHoldLimit
  };
}

/**
 * Validates and saves ordered multi-drop stops into shipment_route_stops.
 */
function saveShipmentRouteStops(database, shipmentId, rawStops = [], primaryDestination = {}) {
  const cleanStops = [];
  const seenFacilityIds = new Set();

  if (Array.isArray(rawStops) && rawStops.length > 0) {
    const ordered = [...rawStops]
      .filter((s) => s && (s.facility_id || s.warehouse_id || s.stop_label))
      .sort((a, b) => Number(a.stop_order || 999) - Number(b.stop_order || 999));

    for (const stop of ordered) {
      const facId = stop.facility_id ? Number(stop.facility_id) : null;
      const whId = stop.warehouse_id ? Number(stop.warehouse_id) : null;

      if (facId) {
        if (seenFacilityIds.has(`fac_${facId}`)) continue;
        const fac = database.prepare('SELECT id, name FROM facilities WHERE id = ?').get(facId);
        if (!fac) {
          throw new AppError(400, 'ERR_BAD_REQUEST', `Tujuan Puskesmas #${facId} pada urutan rute tidak ditemukan.`);
        }
        seenFacilityIds.add(`fac_${facId}`);
        cleanStops.push({
          stop_order: cleanStops.length + 1,
          facility_id: fac.id,
          warehouse_id: null,
          stop_label: String(stop.stop_label || fac.name).trim(),
          estimated_arrival_at: stop.estimated_arrival_at ? String(stop.estimated_arrival_at).trim() : null,
          stop_status: ['terjadwal', 'dalam_perjalanan', 'tiba', 'selesai'].includes(stop.stop_status)
            ? stop.stop_status
            : 'terjadwal',
          notes: stop.notes ? String(stop.notes).trim() : null
        });
      } else if (whId) {
        if (seenFacilityIds.has(`wh_${whId}`)) continue;
        const wh = database.prepare('SELECT id, name FROM warehouses WHERE id = ?').get(whId);
        if (!wh) {
          throw new AppError(400, 'ERR_BAD_REQUEST', `Gudang tujuan #${whId} pada urutan rute tidak ditemukan.`);
        }
        seenFacilityIds.add(`wh_${whId}`);
        cleanStops.push({
          stop_order: cleanStops.length + 1,
          facility_id: null,
          warehouse_id: wh.id,
          stop_label: String(stop.stop_label || wh.name).trim(),
          estimated_arrival_at: stop.estimated_arrival_at ? String(stop.estimated_arrival_at).trim() : null,
          stop_status: ['terjadwal', 'dalam_perjalanan', 'tiba', 'selesai'].includes(stop.stop_status)
            ? stop.stop_status
            : 'terjadwal',
          notes: stop.notes ? String(stop.notes).trim() : null
        });
      }
    }
  }

  // Ensure primary destination is included cleanly if no valid stops were supplied
  if (cleanStops.length === 0 && (primaryDestination.facility_id || primaryDestination.warehouse_id)) {
    cleanStops.push({
      stop_order: 1,
      facility_id: primaryDestination.facility_id || null,
      warehouse_id: primaryDestination.facility_id ? null : (primaryDestination.warehouse_id || null),
      stop_label: String(primaryDestination.stop_label || 'Tujuan Utama').trim(),
      estimated_arrival_at: primaryDestination.estimated_arrival_at || null,
      stop_status: 'dalam_perjalanan',
      notes: null
    });
  } else if (primaryDestination.facility_id && !seenFacilityIds.has(`fac_${primaryDestination.facility_id}`)) {
    // Keep primary requisition facility first if user appended extra drop stops
    cleanStops.unshift({
      stop_order: 1,
      facility_id: Number(primaryDestination.facility_id),
      warehouse_id: null,
      stop_label: String(primaryDestination.stop_label || 'Tujuan Utama').trim(),
      estimated_arrival_at: primaryDestination.estimated_arrival_at || null,
      stop_status: 'dalam_perjalanan',
      notes: 'Tujuan pesanan utama'
    });
    cleanStops.forEach((s, idx) => {
      s.stop_order = idx + 1;
    });
  }

  database.prepare('UPDATE shipments SET route_stops_json = ? WHERE id = ?').run(JSON.stringify(cleanStops), shipmentId);
  return cleanStops;
}

function getShipmentRouteStops(database, shipmentId) {
  const row = database.prepare('SELECT route_stops_json FROM shipments WHERE id = ?').get(shipmentId);
  if (!row || !row.route_stops_json) return [];
  try {
    const parsed = JSON.parse(row.route_stops_json);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

module.exports = {
  DEFAULT_COOLING_HOLD_HOURS,
  evaluateCoolingHoldSchedule,
  saveShipmentRouteStops,
  getShipmentRouteStops
};
