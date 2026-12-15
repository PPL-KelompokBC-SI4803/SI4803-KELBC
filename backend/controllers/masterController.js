const { db } = require('../config/database');
const { sendError, sendSuccess } = require('../services/errors');
const { hydrateBoxes } = require('../services/boxService');
const { getAllWarehouseCapacities } = require('../services/capacityService');
const { getFacilityAvailableBatches } = require('./facilityUsageController');

function attachCapacityFields(warehouses, capacityMap) {
  return warehouses.map((w) => {
    const cap = capacityMap.get(Number(w.id));
    return {
      ...w,
      used_doses: cap ? cap.used_doses : 0,
      reserved_doses: cap ? cap.reserved_doses : 0,
      remaining_capacity_doses: cap ? cap.remaining_capacity_doses : Number(w.capacity_doses || 0),
      occupancy_pct: cap ? cap.occupancy_pct : 0
    };
  });
}

function getCatalog(req, res) {
  const user = req.user;
  const regions = db.prepare('SELECT * FROM regions ORDER BY id ASC').all();
  const capacityMap = new Map(getAllWarehouseCapacities().map((c) => [c.warehouse_id, c]));
  const rawWarehouses = db
    .prepare(`
      SELECT w.*, reg.region_name
      FROM warehouses w
      JOIN regions reg ON w.region_id = reg.id
      ORDER BY w.id ASC
    `)
    .all();
  const warehouses = attachCapacityFields(rawWarehouses, capacityMap);
  const facilities = db
    .prepare(`
      SELECT f.*, reg.region_name, w.name AS default_warehouse_name
      FROM facilities f
      JOIN regions reg ON f.region_id = reg.id
      JOIN warehouses w ON f.default_warehouse_id = w.id
      ORDER BY f.id ASC
    `)
    .all();
  const manufacturers = db.prepare('SELECT * FROM manufacturers WHERE is_active = 1 ORDER BY id ASC').all();
  const vaccines = db
    .prepare(`
      SELECT v.*, m.name AS manufacturer_name, m.code AS manufacturer_code
      FROM vaccines v
      JOIN manufacturers m ON v.manufacturer_id = m.id
      WHERE v.is_active = 1
      ORDER BY v.id ASC
    `)
    .all();

  const fleets = db
    .prepare(`
      SELECT fv.*, w.name AS warehouse_name, w.code AS warehouse_code
      FROM fleet_vehicles fv
      LEFT JOIN warehouses w ON fv.warehouse_id = w.id
      WHERE fv.is_active = 1
      ORDER BY fv.id ASC
    `)
    .all();

  let warehouseStock = [];
  if (user.role === 'puskesmas' && user.default_warehouse_id) {
    warehouseStock = db
      .prepare(`
        SELECT b.vaccine_id, b.warehouse_id, SUM(b.available_quantity) AS available_doses
        FROM batches b
        WHERE b.warehouse_id = ? AND b.status = 'tersedia' AND b.available_quantity > 0
        GROUP BY b.vaccine_id, b.warehouse_id
      `)
      .all(user.default_warehouse_id);
  } else if (user.role === 'gudang' && user.warehouse_id) {
    warehouseStock = db
      .prepare(`
        SELECT b.vaccine_id, b.warehouse_id, SUM(b.available_quantity) AS available_doses
        FROM batches b
        WHERE b.warehouse_id = ? AND b.status = 'tersedia' AND b.available_quantity > 0
        GROUP BY b.vaccine_id, b.warehouse_id
      `)
      .all(user.warehouse_id);
  } else if (user.role === 'dinkes') {
    warehouseStock = db
      .prepare(`
        SELECT b.vaccine_id, b.warehouse_id, SUM(b.available_quantity) AS available_doses
        FROM batches b
        WHERE b.status = 'tersedia' AND b.available_quantity > 0
        GROUP BY b.vaccine_id, b.warehouse_id
      `)
      .all();
  }

  return sendSuccess(res, 200, 'Data induk berhasil dimuat.', {
    regions,
    warehouses,
    facilities,
    manufacturers,
    vaccines,
    fleets,
    warehouse_stock: warehouseStock
  });
}

function getOverview(req, res) {
  const pendingRequisitions = db
    .prepare("SELECT COUNT(*) AS cnt FROM requisitions WHERE status = 'menunggu_persetujuan'")
    .get().cnt;
  const activeAlarms = db
    .prepare("SELECT COUNT(*) AS cnt FROM temperature_alarms WHERE status IN ('aktif', 'diketahui')")
    .get().cnt;
  const inTransitShipments = db
    .prepare("SELECT COUNT(*) AS cnt FROM shipments WHERE status IN ('siap_kirim', 'dalam_perjalanan', 'terlambat', 'tiba')")
    .get().cnt;
  const pendingUsers = db
    .prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'pending'")
    .get().cnt;
  const totalAvailableDoses = db
    .prepare("SELECT COALESCE(SUM(available_quantity), 0) AS total FROM batches WHERE status = 'tersedia'")
    .get().total;
  const quarantinedBatches = db
    .prepare("SELECT COUNT(*) AS cnt FROM batches WHERE status = 'terkarantina'")
    .get().cnt;

  const capacityMap = new Map(getAllWarehouseCapacities().map((c) => [c.warehouse_id, c]));
  const rawWarehouseSummary = db
    .prepare(`
      SELECT
        w.id, w.code, w.name, w.region_id, reg.region_name, w.capacity_doses,
        COALESCE(SUM(CASE WHEN b.status = 'tersedia' THEN b.available_quantity ELSE 0 END), 0) AS available_doses,
        COUNT(DISTINCT CASE WHEN b.status = 'tersedia' AND b.available_quantity > 0 THEN b.id END) AS active_batches,
        COUNT(DISTINCT CASE WHEN b.status = 'terkarantina' THEN b.id END) AS quarantined_batches,
        (SELECT COUNT(*) FROM requisitions r WHERE r.warehouse_id = w.id AND r.status = 'disetujui_dinkes') AS ready_to_pack_orders,
        (SELECT COUNT(*) FROM cold_boxes cb WHERE cb.warehouse_id = w.id AND cb.health_status IN ('bahaya', 'terkarantina')) AS troubled_boxes
      FROM warehouses w
      JOIN regions reg ON w.region_id = reg.id
      LEFT JOIN batches b ON b.warehouse_id = w.id
      GROUP BY w.id
      ORDER BY w.id ASC
    `)
    .all();
  const warehouseSummary = attachCapacityFields(rawWarehouseSummary, capacityMap);

  const rawBoxes = db
    .prepare(`
      SELECT
        cb.*,
        reg.region_name,
        w.name AS warehouse_name, w.code AS warehouse_code,
        f.name AS facility_name, f.code AS facility_code,
        m.name AS manufacturer_name, m.code AS manufacturer_code
      FROM cold_boxes cb
      LEFT JOIN regions reg ON cb.region_id = reg.id
      LEFT JOIN warehouses w ON cb.warehouse_id = w.id
      LEFT JOIN facilities f ON cb.facility_id = f.id
      LEFT JOIN manufacturers m ON cb.manufacturer_id = m.id
      ORDER BY CASE WHEN cb.health_status IN ('bahaya', 'terkarantina') THEN 0 ELSE 1 END, cb.id ASC
    `)
    .all();

  return sendSuccess(res, 200, 'Ringkasan provinsi berhasil dimuat.', {
    summary: {
      pending_requisitions: pendingRequisitions,
      active_alarms: activeAlarms,
      in_transit_shipments: inTransitShipments,
      pending_users: pendingUsers,
      total_available_doses: totalAvailableDoses,
      quarantined_batches: quarantinedBatches
    },
    warehouses: warehouseSummary,
    boxes: hydrateBoxes(rawBoxes)
  });
}

function resolveWarehouseDashboardLocation(user, locationId, res) {
  if (user.role === 'puskesmas') {
    sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Akun Puskesmas hanya dapat melihat stok fasilitasnya.');
    return null;
  }

  if (locationId === 'all' && user.role === 'dinkes') {
    return { id: 'all', name: 'Semua Gudang', region_name: '' };
  }

  const warehouseId = Number(locationId || user.warehouse_id);
  if (!Number.isSafeInteger(warehouseId) || warehouseId <= 0) {
    sendError(res, 400, 'ERR_INVALID_INPUT', 'Gudang dashboard stok tidak valid.');
    return null;
  }
  if (user.role === 'gudang' && warehouseId !== user.warehouse_id) {
    sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak dapat melihat stok gudang wilayah lain.');
    return null;
  }

  const warehouse = db
    .prepare(`
      SELECT w.id, w.name, reg.region_name
      FROM warehouses w
      JOIN regions reg ON reg.id = w.region_id
      WHERE w.id = ?
    `)
    .get(warehouseId);
  if (!warehouse) {
    sendError(res, 404, 'ERR_NOT_FOUND', 'Gudang dashboard stok tidak ditemukan.');
    return null;
  }
  return warehouse;
}

function resolveFacilityDashboardLocation(user, locationId, res) {
  if (user.role === 'gudang') {
    sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Akun Gudang hanya dapat melihat stok gudangnya.');
    return null;
  }

  const facilityId = Number(locationId || user.facility_id);
  if (!Number.isSafeInteger(facilityId) || facilityId <= 0) {
    sendError(res, 400, 'ERR_INVALID_INPUT', 'Fasilitas dashboard stok tidak valid.');
    return null;
  }
  if (user.role === 'puskesmas' && facilityId !== user.facility_id) {
    sendError(res, 403, 'ERR_FORBIDDEN_SCOPE', 'Anda tidak dapat melihat stok fasilitas lain.');
    return null;
  }

  const facility = db
    .prepare(`
      SELECT f.id, f.name, reg.region_name
      FROM facilities f
      JOIN regions reg ON reg.id = f.region_id
      WHERE f.id = ?
    `)
    .get(facilityId);
  if (!facility) {
    sendError(res, 404, 'ERR_NOT_FOUND', 'Fasilitas dashboard stok tidak ditemukan.');
    return null;
  }
  return facility;
}

function fetchStockDashboardBatches(locationType, selectedLocationId) {
  if (locationType === 'warehouse') {
    const whereWarehouse = selectedLocationId === 'all' ? '' : 'AND b.warehouse_id = ?';
    const params = selectedLocationId === 'all' ? [] : [selectedLocationId];
    return db
      .prepare(`
        SELECT
          b.id, b.vaccine_id, v.name AS vaccine_name, b.batch_code,
          b.expiry_date, b.status, b.available_quantity AS quantity_doses,
          b.warehouse_id, NULL AS facility_id, NULL AS box_code
        FROM batches b
        JOIN vaccines v ON v.id = b.vaccine_id
        WHERE (b.available_quantity > 0 OR b.status = 'terkarantina')
          ${whereWarehouse}
        ORDER BY v.id ASC, b.expiry_date ASC, b.id ASC
      `)
      .all(...params);
  }

  const availableFacilityBatches = getFacilityAvailableBatches(selectedLocationId)
    .filter((batch) => batch.available_doses > 0)
    .map((batch) => ({
      id: batch.batch_id,
      vaccine_id: batch.vaccine_id,
      vaccine_name: batch.vaccine_name,
      batch_code: batch.batch_code,
      expiry_date: batch.expiry_date,
      status: batch.status,
      quantity_doses: batch.available_doses,
      warehouse_id: null,
      facility_id: selectedLocationId,
      box_code: null
    }));

  const quarantinedFacilityItems = db
    .prepare(`
      SELECT
        b.id, b.vaccine_id, v.name AS vaccine_name, b.batch_code,
        b.expiry_date, 'terkarantina' AS status,
        bi.quantity_doses, NULL AS warehouse_id, cb.facility_id, cb.box_code
      FROM box_items bi
      JOIN cold_boxes cb ON cb.id = bi.box_id
      JOIN batches b ON b.id = bi.batch_id
      JOIN vaccines v ON v.id = bi.vaccine_id
      WHERE cb.facility_id = ?
        AND (
          cb.custody_type = 'facility'
          OR EXISTS (
            SELECT 1 FROM bast_records br
            WHERE br.shipment_id = cb.active_shipment_id AND br.facility_id = ?
          )
        )
        AND (bi.status = 'terkarantina' OR cb.health_status = 'terkarantina')
      ORDER BY v.id ASC, b.expiry_date ASC, b.id ASC
    `)
    .all(selectedLocationId, selectedLocationId);

  return [...availableFacilityBatches, ...quarantinedFacilityItems].sort(
    (a, b) => a.vaccine_id - b.vaccine_id || String(a.expiry_date).localeCompare(String(b.expiry_date)) || a.id - b.id
  );
}

function getDashboardLocationOptions(user, locationType, selectedLocation) {
  if (user.role !== 'dinkes') {
    return [{ ...selectedLocation, type: locationType }];
  }
  return [
    { id: 'all', type: 'warehouse', name: 'Semua Gudang', region_name: '' },
    ...db
      .prepare(`
        SELECT w.id, 'warehouse' AS type, w.name, reg.region_name
        FROM warehouses w
        JOIN regions reg ON reg.id = w.region_id
        ORDER BY w.id ASC
      `)
      .all(),
    ...db
      .prepare(`
        SELECT f.id, 'facility' AS type, f.name, reg.region_name
        FROM facilities f
        JOIN regions reg ON reg.id = f.region_id
        ORDER BY f.id ASC
      `)
      .all()
  ];
}

function getStockDashboard(req, res) {
  const user = req.user;
  const locationType = String(req.query.location_type || '');
  const locationId = String(req.query.location_id || '');

  if (!['warehouse', 'facility'].includes(locationType)) {
    return sendError(res, 400, 'ERR_INVALID_INPUT', 'Jenis lokasi dashboard stok tidak valid.');
  }

  const selectedLocation =
    locationType === 'warehouse'
      ? resolveWarehouseDashboardLocation(user, locationId, res)
      : resolveFacilityDashboardLocation(user, locationId, res);
  if (!selectedLocation) return;

  const batches = fetchStockDashboardBatches(locationType, selectedLocation.id);
  const locations = getDashboardLocationOptions(user, locationType, selectedLocation);

  return sendSuccess(res, 200, 'Ringkasan kondisi stok berhasil dimuat.', {
    location: { ...selectedLocation, type: locationType },
    locations,
    batches
  });
}

module.exports = {
  getCatalog,
  getOverview,
  getStockDashboard
};
