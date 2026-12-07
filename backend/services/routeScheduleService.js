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
      .filter((s) => s && (s.facility_id || s.stop_label || s.stop_name))
      .sort((a, b) => Number(a.stop_order || 999) - Number(b.stop_order || 999));

    for (const stop of ordered) {
      const facId = stop.facility_id ? Number(stop.facility_id) : null;
      if (facId) {
        if (seenFacilityIds.has(`fac_${facId}`)) continue;
        const fac = database.prepare('SELECT id, name, address FROM facilities WHERE id = ?').get(facId);
        if (!fac) {
          throw new AppError(400, 'ERR_BAD_REQUEST', `Tujuan Puskesmas #${facId} pada urutan rute tidak ditemukan.`);
        }
        seenFacilityIds.add(`fac_${facId}`);
        cleanStops.push({
          stop_order: cleanStops.length + 1,
          facility_id: fac.id,
          requisition_id: stop.requisition_id || primaryDestination.requisition_id || null,
          stop_name: String(stop.stop_name || stop.stop_label || fac.name).trim(),
          stop_address: stop.stop_address || fac.address || null,
          distance_km: Number(stop.distance_km || 0),
          eta_minutes_from_start: Number(stop.eta_minutes_from_start || 0),
          estimated_arrival_at: stop.estimated_arrival_at ? String(stop.estimated_arrival_at).trim() : null,
          status: ['terjadwal', 'dalam_perjalanan', 'tiba', 'selesai'].includes(stop.status || stop.stop_status)
            ? (stop.status || stop.stop_status)
            : 'dalam_perjalanan'
        });
      }
    }
  }

  if (cleanStops.length === 0 && primaryDestination.facility_id) {
    const fac = database.prepare('SELECT id, name, address FROM facilities WHERE id = ?').get(primaryDestination.facility_id);
    if (fac) {
      cleanStops.push({
        stop_order: 1,
        facility_id: fac.id,
        requisition_id: primaryDestination.requisition_id || null,
        stop_name: String(primaryDestination.stop_name || primaryDestination.stop_label || fac.name).trim(),
        stop_address: fac.address || null,
        distance_km: 0,
        eta_minutes_from_start: 0,
        estimated_arrival_at: primaryDestination.estimated_arrival_at || null,
        status: 'dalam_perjalanan'
      });
    }
  } else if (primaryDestination.facility_id && !seenFacilityIds.has(`fac_${primaryDestination.facility_id}`)) {
    const fac = database.prepare('SELECT id, name, address FROM facilities WHERE id = ?').get(primaryDestination.facility_id);
    if (fac) {
      cleanStops.unshift({
        stop_order: 1,
        facility_id: fac.id,
        requisition_id: primaryDestination.requisition_id || null,
        stop_name: String(primaryDestination.stop_name || primaryDestination.stop_label || fac.name).trim(),
        stop_address: fac.address || null,
        distance_km: 0,
        eta_minutes_from_start: 0,
        estimated_arrival_at: primaryDestination.estimated_arrival_at || null,
        status: 'dalam_perjalanan'
      });
      cleanStops.forEach((s, idx) => {
        s.stop_order = idx + 1;
      });
    }
  }

  database.prepare('DELETE FROM shipment_route_stops WHERE shipment_id = ?').run(shipmentId);
  const insertStmt = database.prepare(`
    INSERT INTO shipment_route_stops (
      shipment_id, stop_order, facility_id, requisition_id, stop_name, stop_address,
      distance_km, eta_minutes_from_start, estimated_arrival_at, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of cleanStops) {
    insertStmt.run(
      shipmentId,
      s.stop_order,
      s.facility_id,
      s.requisition_id,
      s.stop_name,
      s.stop_address,
      s.distance_km,
      s.eta_minutes_from_start,
      s.estimated_arrival_at,
      s.status
    );
  }

  return getShipmentRouteStops(database, shipmentId);
}

function getShipmentRouteStops(database, shipmentId) {
  return database
    .prepare(`
      SELECT rs.*, f.code AS facility_code, rs.stop_name AS stop_label
      FROM shipment_route_stops rs
      LEFT JOIN facilities f ON rs.facility_id = f.id
      WHERE rs.shipment_id = ?
      ORDER BY rs.stop_order ASC, rs.id ASC
    `)
    .all(shipmentId);
}

module.exports = {
  DEFAULT_COOLING_HOLD_HOURS,
  evaluateCoolingHoldSchedule,
  saveShipmentRouteStops,
  getShipmentRouteStops
};
