const { db } = require('../config/database');

const CAPACITY_QUERY_SQL = `
  SELECT
    w.id AS warehouse_id,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    w.capacity_doses,
    COALESCE(SUM(CASE WHEN b.status IN ('tersedia', 'terkarantina') THEN b.available_quantity ELSE 0 END), 0) AS used_doses,
    COALESCE(SUM(CASE WHEN b.status = 'dalam_pengiriman_pabrik' THEN b.initial_quantity ELSE 0 END), 0) AS reserved_doses
  FROM warehouses w
  LEFT JOIN batches b ON b.warehouse_id = w.id
`;

function mapCapacityRow(row) {
  if (!row) return null;
  const capacityDoses = Number(row.capacity_doses || 0);
  const usedDoses = Number(row.used_doses || 0);
  const reservedDoses = Number(row.reserved_doses || 0);
  const remainingCapacityDoses = Math.max(0, capacityDoses - usedDoses - reservedDoses);
  const occupancyPct = capacityDoses > 0
    ? Math.min(100, Math.round(((usedDoses + reservedDoses) / capacityDoses) * 100))
    : 0;

  return {
    warehouse_id: Number(row.warehouse_id),
    warehouse_code: row.warehouse_code,
    warehouse_name: row.warehouse_name,
    capacity_doses: capacityDoses,
    used_doses: usedDoses,
    reserved_doses: reservedDoses,
    remaining_capacity_doses: remainingCapacityDoses,
    occupancy_pct: occupancyPct
  };
}

function getWarehouseCapacitySummary(warehouseId) {
  const id = Number(warehouseId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = db
    .prepare(`${CAPACITY_QUERY_SQL} WHERE w.id = ? GROUP BY w.id`)
    .get(id);
  return mapCapacityRow(row);
}

function getAllWarehouseCapacities() {
  const rows = db
    .prepare(`${CAPACITY_QUERY_SQL} GROUP BY w.id ORDER BY w.id ASC`)
    .all();
  return rows.map(mapCapacityRow);
}

module.exports = {
  getWarehouseCapacitySummary,
  getAllWarehouseCapacities
};
