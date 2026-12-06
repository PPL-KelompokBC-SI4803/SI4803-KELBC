const { db } = require('../config/database');
const { sendSuccess } = require('../services/errors');
const { hydrateBoxes } = require('../services/boxService');
const { getAllWarehouseCapacities } = require('../services/capacityService');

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
    .prepare("SELECT COUNT(*) AS cnt FROM shipments WHERE status IN ('siap_kirim', 'dalam_perjalanan', 'tiba')")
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

module.exports = {
  getCatalog,
  getOverview
};
