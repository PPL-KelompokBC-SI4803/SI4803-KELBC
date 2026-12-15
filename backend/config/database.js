const path = require('node:path');
const fs = require('node:fs');

const DEFAULT_DB_PATH = path.resolve(__dirname, '../db/vaxchain.sqlite');
const DB_PATH = process.env.VAXCHAIN_DB_PATH
  ? path.resolve(process.env.VAXCHAIN_DB_PATH)
  : DEFAULT_DB_PATH;

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let db;

try {
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_PATH);

  db.pragma = function (pragmaStr) {
    return db.exec(`PRAGMA ${pragmaStr};`);
  };

  db.transaction = function (fn) {
    return function (...args) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn(...args);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch (_) {
          // Ignore rollback error if transaction already closed
        }
        throw err;
      }
    };
  };
} catch (err) {
  console.error('[Database Error] node:sqlite failed to initialize:', err.message);
  throw err;
}

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const ALL_TABLES_DROP_ORDER = [
  'facility_usage_records',
  'notifications',
  'temperature_alarms',
  'temperature_logs',
  'bast_records',
  'shipment_route_stops',
  'shipment_boxes',
  'requisition_allocations',
  'box_items',
  'cold_boxes',
  'shipments',
  'fleet_vehicles',
  'requisition_items',
  'requisitions',
  'batches',
  'purchase_order_items',
  'purchase_orders',
  'users',
  'vaccines',
  'manufacturers',
  'facilities',
  'warehouses',
  'regions',
  'roles',
  // Legacy prototype tables
  'outbound_items',
  'outbound_transactions',
  'temperature_incidents',
  'role_permissions',
  'permissions'
];

function isLegacyOrIncompleteSchema() {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => r.name);

  if (tables.length === 0) return false;

  const requiredTables = [
    'roles', 'regions', 'warehouses', 'facilities', 'manufacturers', 'vaccines',
    'users', 'purchase_orders', 'purchase_order_items', 'batches',
    'requisitions', 'requisition_items', 'shipments', 'cold_boxes', 'box_items',
    'requisition_allocations', 'shipment_boxes', 'bast_records',
    'temperature_logs', 'temperature_alarms', 'notifications'
  ];

  for (const t of requiredTables) {
    if (!tables.includes(t)) return true;
  }

  // Ensure legacy kurir role is retired
  try {
    const kurirRow = db.prepare("SELECT id FROM roles WHERE role_name = 'kurir'").get();
    if (kurirRow) return true;
  } catch {
    // Missing or unreadable roles table indicates legacy/incomplete schema
    return true;
  }

  // Ensure batches has warehouse_id column
  try {
    const batchCols = new Set(db.prepare('PRAGMA table_info(batches)').all().map((c) => c.name));
    if (!batchCols.has('warehouse_id') || !batchCols.has('vaccine_id')) {
      return true;
    }
  } catch {
    // Missing or unreadable batches metadata indicates legacy/incomplete schema
    return true;
  }

  return false;
}

function dropAllTables() {
  db.pragma('foreign_keys = OFF');
  for (const table of ALL_TABLES_DROP_ORDER) {
    db.exec(`DROP TABLE IF EXISTS ${table};`);
  }
  db.pragma('foreign_keys = ON');
}

function createSchema() {
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name VARCHAR(32) NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS regions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code VARCHAR(16) NOT NULL UNIQUE,
      region_name VARCHAR(100) NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      region_id INTEGER NOT NULL REFERENCES regions(id),
      address TEXT NOT NULL,
      capacity_doses INTEGER NOT NULL DEFAULT 100000,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS facilities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL,
      region_id INTEGER NOT NULL REFERENCES regions(id),
      default_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      address TEXT NOT NULL,
      phone VARCHAR(32) NOT NULL,
      max_order_doses INTEGER NOT NULL DEFAULT 5000 CHECK(max_order_doses > 0)
    );

    CREATE TABLE IF NOT EXISTS manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(150) NOT NULL UNIQUE,
      city VARCHAR(100) NOT NULL,
      contact_email VARCHAR(120) NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS vaccines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku_code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL UNIQUE,
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      doses_per_vial INTEGER NOT NULL DEFAULT 10,
      min_temp_c REAL NOT NULL DEFAULT 2.0,
      max_temp_c REAL NOT NULL DEFAULT 8.0,
      description_id TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username VARCHAR(100) NOT NULL UNIQUE,
      email VARCHAR(120) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      region_id INTEGER REFERENCES regions(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      facility_id INTEGER REFERENCES facilities(id),
      manufacturer_id INTEGER REFERENCES manufacturers(id),
      name VARCHAR(150) NOT NULL,
      role_title VARCHAR(150) NOT NULL,
      requested_facility_note VARCHAR(200),
      avatar VARCHAR(8) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      approved_by INTEGER REFERENCES users(id),
      approved_at DATETIME,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number VARCHAR(40) NOT NULL UNIQUE,
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      target_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      target_region_id INTEGER NOT NULL REFERENCES regions(id),
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      status VARCHAR(32) NOT NULL DEFAULT 'menunggu_konfirmasi',
      estimated_ready_date TEXT,
      target_fulfillment_date TEXT,
      demand_summary_json TEXT,
      rejection_reason TEXT,
      notes TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      vaccine_id INTEGER NOT NULL REFERENCES vaccines(id),
      requested_doses INTEGER NOT NULL CHECK(requested_doses > 0),
      packed_doses INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code VARCHAR(64) NOT NULL,
      vaccine_id INTEGER NOT NULL REFERENCES vaccines(id),
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      region_id INTEGER NOT NULL REFERENCES regions(id),
      source_po_id INTEGER REFERENCES purchase_orders(id),
      initial_quantity INTEGER NOT NULL CHECK(initial_quantity >= 0),
      available_quantity INTEGER NOT NULL CHECK(available_quantity >= 0),
      reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK(reserved_quantity >= 0),
      expiry_date TEXT NOT NULL,
      arrival_temp_c REAL NOT NULL,
      storage_location VARCHAR(100) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'tersedia',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(batch_code, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS requisitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number VARCHAR(40) NOT NULL UNIQUE,
      facility_id INTEGER NOT NULL REFERENCES facilities(id),
      region_id INTEGER NOT NULL REFERENCES regions(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
      requester_name VARCHAR(150),
      requester_phone VARCHAR(32),
      needed_date DATE,
      urgency VARCHAR(24) NOT NULL DEFAULT 'biasa',
      status VARCHAR(32) NOT NULL DEFAULT 'menunggu_persetujuan',
      notes TEXT,
      reviewed_by_user_id INTEGER REFERENCES users(id),
      reviewed_at DATETIME,
      rejection_reason TEXT,
      replacement_for_order_id INTEGER REFERENCES requisitions(id),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS requisition_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requisition_id INTEGER NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
      vaccine_id INTEGER NOT NULL REFERENCES vaccines(id),
      requested_doses INTEGER NOT NULL CHECK(requested_doses > 0),
      physical_stock_doses INTEGER NOT NULL DEFAULT 0 CHECK(physical_stock_doses >= 0),
      need_reason VARCHAR(32),
      approved_doses INTEGER,
      allocated_doses INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS fleet_vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      vehicle_plate VARCHAR(32) NOT NULL,
      default_driver_name VARCHAR(120) NOT NULL,
      default_driver_phone VARCHAR(32) NOT NULL,
      cooling_type VARCHAR(80) NOT NULL DEFAULT 'Kotak Gel Pendingin (12 Jam)',
      cooling_durability_hours REAL NOT NULL DEFAULT 12.0,
      warehouse_id INTEGER REFERENCES warehouses(id),
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS shipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_code VARCHAR(40) NOT NULL UNIQUE,
      delivery_note_number VARCHAR(60) NOT NULL UNIQUE,
      shipment_type VARCHAR(32) NOT NULL,
      po_id INTEGER REFERENCES purchase_orders(id),
      requisition_id INTEGER REFERENCES requisitions(id),
      region_id INTEGER NOT NULL REFERENCES regions(id),
      manufacturer_id INTEGER REFERENCES manufacturers(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      facility_id INTEGER REFERENCES facilities(id),
      fleet_vehicle_id INTEGER REFERENCES fleet_vehicles(id),
      fleet_name VARCHAR(120),
      courier_name VARCHAR(120) NOT NULL,
      vehicle_plate VARCHAR(32) NOT NULL,
      driver_phone VARCHAR(32) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'siap_kirim',
      departure_at DATETIME,
      dispatched_at DATETIME,
      eta_date TEXT NOT NULL,
      eta_time TEXT,
      target_arrival_at DATETIME,
      travel_duration_minutes INTEGER,
      route_distance_km REAL,
      cooling_type VARCHAR(80),
      cooling_durability_hours REAL,
      schedule_notes TEXT,
      arrived_at DATETIME,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shipment_route_stops (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      stop_order INTEGER NOT NULL,
      facility_id INTEGER REFERENCES facilities(id),
      requisition_id INTEGER REFERENCES requisitions(id),
      stop_name VARCHAR(150) NOT NULL,
      stop_address TEXT,
      distance_km REAL NOT NULL DEFAULT 0,
      eta_minutes_from_start INTEGER NOT NULL DEFAULT 0,
      estimated_arrival_at DATETIME,
      status VARCHAR(24) NOT NULL DEFAULT 'terjadwal'
    );

    CREATE TABLE IF NOT EXISTS cold_boxes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      box_code VARCHAR(40) NOT NULL UNIQUE,
      label VARCHAR(120) NOT NULL,
      box_category VARCHAR(32) NOT NULL,
      custody_type VARCHAR(24) NOT NULL,
      region_id INTEGER NOT NULL REFERENCES regions(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      facility_id INTEGER REFERENCES facilities(id),
      manufacturer_id INTEGER REFERENCES manufacturers(id),
      active_shipment_id INTEGER REFERENCES shipments(id),
      current_temp_c REAL NOT NULL DEFAULT 4.5,
      min_safe_temp_c REAL NOT NULL DEFAULT 2.0,
      max_safe_temp_c REAL NOT NULL DEFAULT 8.0,
      max_capacity_doses INTEGER NOT NULL DEFAULT 2000 CHECK(max_capacity_doses > 0),
      health_status VARCHAR(24) NOT NULL DEFAULT 'normal',
      last_temp_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS box_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      box_id INTEGER NOT NULL REFERENCES cold_boxes(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      vaccine_id INTEGER NOT NULL REFERENCES vaccines(id),
      quantity_doses INTEGER NOT NULL CHECK(quantity_doses > 0),
      status VARCHAR(24) NOT NULL DEFAULT 'di_dalam_kotak',
      packed_by_user_id INTEGER NOT NULL REFERENCES users(id),
      packed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      unpacked_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS requisition_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requisition_item_id INTEGER NOT NULL REFERENCES requisition_items(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      box_id INTEGER NOT NULL REFERENCES cold_boxes(id),
      allocated_doses INTEGER NOT NULL CHECK(allocated_doses > 0),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shipment_boxes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
      box_id INTEGER NOT NULL REFERENCES cold_boxes(id),
      UNIQUE (shipment_id, box_id)
    );

    CREATE TABLE IF NOT EXISTS bast_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bast_number VARCHAR(48) NOT NULL UNIQUE,
      shipment_id INTEGER NOT NULL UNIQUE REFERENCES shipments(id),
      requisition_id INTEGER REFERENCES requisitions(id),
      po_id INTEGER REFERENCES purchase_orders(id),
      region_id INTEGER NOT NULL REFERENCES regions(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      facility_id INTEGER REFERENCES facilities(id),
      received_by_user_id INTEGER NOT NULL REFERENCES users(id),
      receiver_name VARCHAR(150) NOT NULL,
      condition_status VARCHAR(32) NOT NULL,
      arrival_temp_c REAL NOT NULL,
      notes TEXT,
      receiver_signature_data TEXT,
      courier_signature_data TEXT,
      signed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS facility_usage_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      facility_id INTEGER NOT NULL REFERENCES facilities(id),
      batch_id INTEGER NOT NULL REFERENCES batches(id),
      immunization_date TEXT NOT NULL,
      administered_doses INTEGER NOT NULL CHECK(administered_doses >= 0),
      wasted_doses INTEGER NOT NULL CHECK(wasted_doses >= 0),
      wastage_reason VARCHAR(64),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK(administered_doses + wasted_doses > 0),
      CHECK(
        (wasted_doses = 0 AND wastage_reason IS NULL) OR
        (wasted_doses > 0 AND wastage_reason IN (
          'vial_pecah',
          'sisa_vial_lewat_batas_waktu_vvm_berubah',
          'suhu_kulkas_puskesmas_drop'
        ))
      ),
      UNIQUE(facility_id, batch_id, immunization_date)
    );

    CREATE TABLE IF NOT EXISTS temperature_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      box_id INTEGER NOT NULL REFERENCES cold_boxes(id),
      shipment_id INTEGER REFERENCES shipments(id),
      temperature_c REAL NOT NULL,
      min_safe_temp_c REAL NOT NULL,
      max_safe_temp_c REAL NOT NULL,
      is_breach INTEGER NOT NULL DEFAULT 0,
      breach_type VARCHAR(24) NOT NULL DEFAULT 'normal',
      source VARCHAR(24) NOT NULL,
      recorded_by VARCHAR(120) NOT NULL,
      note TEXT,
      recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS temperature_alarms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      box_id INTEGER NOT NULL REFERENCES cold_boxes(id),
      shipment_id INTEGER REFERENCES shipments(id),
      region_id INTEGER NOT NULL REFERENCES regions(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      facility_id INTEGER REFERENCES facilities(id),
      manufacturer_id INTEGER REFERENCES manufacturers(id),
      breach_type VARCHAR(24) NOT NULL,
      trigger_temp_c REAL NOT NULL,
      extreme_temp_c REAL NOT NULL,
      threshold_min_c REAL NOT NULL,
      threshold_max_c REAL NOT NULL,
      contained_vaccines_json TEXT NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'aktif',
      triggered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      acknowledged_by_user_id INTEGER REFERENCES users(id),
      acknowledged_at DATETIME,
      resolution_action VARCHAR(120),
      resolution_notes TEXT,
      resolved_by_user_id INTEGER REFERENCES users(id),
      resolved_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      region_id INTEGER REFERENCES regions(id),
      category VARCHAR(32) NOT NULL,
      severity VARCHAR(16) NOT NULL,
      title VARCHAR(160) NOT NULL,
      message TEXT NOT NULL,
      reference_type VARCHAR(32),
      reference_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at DATETIME,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_batches_wh_vax_exp ON batches(warehouse_id, vaccine_id, status, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_cold_boxes_scope ON cold_boxes(region_id, warehouse_id, facility_id, manufacturer_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(recipient_user_id, is_read, created_at);
    CREATE INDEX IF NOT EXISTS idx_temp_logs_box ON temperature_logs(box_id, recorded_at);
    CREATE INDEX IF NOT EXISTS idx_alarms_status ON temperature_alarms(status, box_id);
  `);
}

function addColdBoxSensorColumns() {
  const columns = new Set(db.prepare('PRAGMA table_info(cold_boxes)').all().map((column) => column.name));
  const additions = [
    ['sensor_id', 'TEXT'],
    ['sensor_status', "TEXT NOT NULL DEFAULT 'Not Paired'"],
    ['battery_pct', 'INTEGER'],
    ['signal_dbm', 'INTEGER'],
    ['paired_at', 'DATETIME']
  ];

  for (const [name, definition] of additions) {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE cold_boxes ADD COLUMN ${name} ${definition}`);
    }
  }
}

function addBastSignatureColumns() {
  const columns = new Set(db.prepare('PRAGMA table_info(bast_records)').all().map((column) => column.name));
  const additions = [
    ['receiver_signature_data', 'TEXT'],
    ['courier_signature_data', 'TEXT']
  ];

  for (const [name, definition] of additions) {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE bast_records ADD COLUMN ${name} ${definition}`);
    }
  }
}

function ensurePbi11Columns() {
  const requisitionColumns = new Set(
    db.prepare('PRAGMA table_info(requisitions)').all().map((column) => column.name)
  );
  if (!requisitionColumns.has('requester_name')) {
    db.exec('ALTER TABLE requisitions ADD COLUMN requester_name VARCHAR(150)');
  }
  if (!requisitionColumns.has('requester_phone')) {
    db.exec('ALTER TABLE requisitions ADD COLUMN requester_phone VARCHAR(32)');
  }
  if (!requisitionColumns.has('needed_date')) {
    db.exec('ALTER TABLE requisitions ADD COLUMN needed_date DATE');
  }

  const requisitionItemColumns = new Set(
    db.prepare('PRAGMA table_info(requisition_items)').all().map((column) => column.name)
  );
  if (!requisitionItemColumns.has('physical_stock_doses')) {
    db.exec('ALTER TABLE requisition_items ADD COLUMN physical_stock_doses INTEGER NOT NULL DEFAULT 0');
  }
  if (!requisitionItemColumns.has('need_reason')) {
    db.exec('ALTER TABLE requisition_items ADD COLUMN need_reason VARCHAR(32)');
  }
}

function ensurePbi17Columns() {
  const poColumns = new Set(
    db.prepare('PRAGMA table_info(purchase_orders)').all().map((column) => column.name)
  );
  if (!poColumns.has('target_fulfillment_date')) {
    db.exec('ALTER TABLE purchase_orders ADD COLUMN target_fulfillment_date TEXT');
  }
  if (!poColumns.has('demand_summary_json')) {
    db.exec('ALTER TABLE purchase_orders ADD COLUMN demand_summary_json TEXT');
  }
}

function ensurePbi18Columns() {
  const shipmentColumns = new Set(
    db.prepare('PRAGMA table_info(shipments)').all().map((column) => column.name)
  );
  if (!shipmentColumns.has('eta_time')) {
    db.exec('ALTER TABLE shipments ADD COLUMN eta_time TEXT');
  }
}

function ensurePbi13Columns() {
  const shipmentColumns = new Set(
    db.prepare('PRAGMA table_info(shipments)').all().map((column) => column.name)
  );
  const missingCols = [
    ['fleet_vehicle_id', 'INTEGER REFERENCES fleet_vehicles(id)'],
    ['fleet_name', 'VARCHAR(120)'],
    ['departure_at', 'DATETIME'],
    ['target_arrival_at', 'DATETIME'],
    ['travel_duration_minutes', 'INTEGER'],
    ['route_distance_km', 'REAL'],
    ['cooling_type', 'VARCHAR(80)'],
    ['cooling_durability_hours', 'REAL'],
    ['schedule_notes', 'TEXT']
  ];
  for (const [colName, colType] of missingCols) {
    if (!shipmentColumns.has(colName)) {
      db.exec(`ALTER TABLE shipments ADD COLUMN ${colName} ${colType}`);
    }
  }
}

function ensurePbi13FleetSeed() {
  const fleetCount = db.prepare('SELECT COUNT(*) AS cnt FROM fleet_vehicles').get().cnt;
  if (fleetCount > 0) return;

  const warehouseIds = new Set(db.prepare('SELECT id FROM warehouses').all().map((w) => w.id));
  const defaults = [
    [1, 'ARM-SBY-01', 'Truk Pendingin Box 01', 'L 8821 AB', 'Agus Setiawan', '081234560099', 'Pendingin Aktif Kendaraan (24 Jam)', 24.0, 1],
    [2, 'ARM-SBY-02', 'Truk Pendingin Box 02', 'L 9045 CD', 'Slamet Riyadi', '081234560122', 'Kotak Gel Pendingin (12 Jam)', 12.0, 1],
    [3, 'ARM-MLG-01', 'Mobil Vaksin Lapangan 01', 'N 9124 AB', 'Bambang Sutrisno', '081234567801', 'Kotak Gel Pendingin (12 Jam)', 12.0, 2],
    [4, 'ARM-JBR-01', 'Mobil Vaksin Lapangan 02', 'P 8812 CD', 'Eko Prasetyo', '081234567802', 'Kotak Es Pasif (8 Jam)', 8.0, 3]
  ];
  const insertFleet = db.prepare(`
    INSERT OR IGNORE INTO fleet_vehicles (
      id, code, name, vehicle_plate, default_driver_name, default_driver_phone,
      cooling_type, cooling_durability_hours, warehouse_id, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  for (const row of defaults) {
    if (warehouseIds.has(row[8])) {
      insertFleet.run(...row);
    }
  }
}

function ensureBoundaryColumns() {
  const facilityColumns = new Set(db.prepare('PRAGMA table_info(facilities)').all().map((column) => column.name));
  if (!facilityColumns.has('max_order_doses')) {
    db.exec('ALTER TABLE facilities ADD COLUMN max_order_doses INTEGER NOT NULL DEFAULT 5000');
  }

  const boxColumns = new Set(db.prepare('PRAGMA table_info(cold_boxes)').all().map((column) => column.name));
  if (!boxColumns.has('max_capacity_doses')) {
    db.exec('ALTER TABLE cold_boxes ADD COLUMN max_capacity_doses INTEGER NOT NULL DEFAULT 2000');
    db.exec(`
      UPDATE cold_boxes
      SET max_capacity_doses = CASE
        WHEN box_category = 'transit_pabrik' THEN 10000
        WHEN box_category = 'penyimpanan_gudang' THEN 50000
        ELSE 2000
      END
    `);
  }
}

function initDb({ forceReset = false } = {}) {
  if (forceReset || isLegacyOrIncompleteSchema()) {
    console.log('[Database] Resetting/migrating to 24-table production schema...');
    dropAllTables();
  }
  createSchema();
  addColdBoxSensorColumns();
  addBastSignatureColumns();
  ensurePbi11Columns();
  ensurePbi17Columns();
  ensurePbi18Columns();
  ensurePbi13Columns();
  ensurePbi13FleetSeed();
  ensureBoundaryColumns();
}

module.exports = {
  db,
  DB_PATH,
  initDb,
  dropAllTables
};
