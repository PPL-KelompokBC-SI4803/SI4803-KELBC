const path = require('path');
const fs = require('fs');

const DB_DIR = path.resolve(__dirname, '../db');
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const DB_PATH = path.join(DB_DIR, 'vaxchain.sqlite');

let db;

// 1. Prioritize Node.js built-in node:sqlite (Node 22.5+, Node 24+)
// Reason: Zero external C++ native build dependency, works out-of-the-box on all machines!
try {
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_PATH);

  // Polyfill better-sqlite3 compatibility methods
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
        db.exec('ROLLBACK');
        throw err;
      }
    };
  };
  console.log('[Database] Connected using built-in node:sqlite engine (zero C++ compilation required)');
} catch (e1) {
  // 2. Fallback to better-sqlite3 if node:sqlite is not supported (Node < 22)
  try {
    const Database = require('better-sqlite3');
    db = new Database(DB_PATH);
    const origTx = db.transaction.bind(db);
    db.transaction = function (fn) {
      const tx = origTx(fn);
      return function (...args) {
        return tx.immediate(...args);
      };
    };
    console.log('[Database] Connected using better-sqlite3 engine');
  } catch (e2) {
    console.error('[Database Error] Failed to initialize SQLite engine:', e1.message, e2.message);
    throw new Error('No compatible SQLite engine found. Please use Node.js v22+ or install build tools.');
  }
}

// Configure SQLite pragmas for high performance & ACID integrity
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name VARCHAR(50) NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action VARCHAR(50) NOT NULL,
      resource VARCHAR(50) NOT NULL,
      UNIQUE(action, resource)
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INTEGER NOT NULL,
      permission_id INTEGER NOT NULL,
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_id)
    );

    CREATE TABLE IF NOT EXISTS regions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      region_name VARCHAR(100) NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username VARCHAR(100) NOT NULL UNIQUE,
      email VARCHAR(100) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role_id INTEGER NOT NULL,
      region_id INTEGER,
      name VARCHAR(150),
      role_title VARCHAR(150),
      facility VARCHAR(150),
      avatar VARCHAR(10),
      default_view VARCHAR(50),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (role_id) REFERENCES roles(id),
      FOREIGN KEY (region_id) REFERENCES regions(id)
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code VARCHAR(50) NOT NULL UNIQUE,
      vaccine_name VARCHAR(100) NOT NULL,
      manufacturer VARCHAR(100) NOT NULL,
      quantity INTEGER NOT NULL,
      expiry_date TEXT NOT NULL,
      arrival_temp REAL NOT NULL,
      chamber VARCHAR(50) NOT NULL,
      status VARCHAR(50) NOT NULL DEFAULT 'Tersedia',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS outbound_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      outbound_code VARCHAR(50) NOT NULL UNIQUE,
      vaccine_name VARCHAR(100) NOT NULL,
      destination_facility VARCHAR(150) NOT NULL,
      total_quantity INTEGER NOT NULL,
      notes TEXT,
      allocated_by_user_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (allocated_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS outbound_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      outbound_id INTEGER NOT NULL,
      batch_id INTEGER NOT NULL,
      batch_code VARCHAR(50) NOT NULL,
      allocated_quantity INTEGER NOT NULL,
      batch_expiry_date TEXT NOT NULL,
      FOREIGN KEY (outbound_id) REFERENCES outbound_transactions(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES batches(id)
    );

    CREATE TABLE IF NOT EXISTS temperature_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code VARCHAR(50) NOT NULL,
      vaccine_name VARCHAR(100),
      sensor_id VARCHAR(50),
      cause VARCHAR(150) NOT NULL,
      extreme_temp REAL NOT NULL,
      exposure_duration VARCHAR(50) NOT NULL,
      notes TEXT,
      photo_url TEXT,
      action_taken VARCHAR(100) NOT NULL DEFAULT 'Karantina Sementara',
      reported_by VARCHAR(150),
      reporter_role VARCHAR(50),
      facility VARCHAR(150),
      status VARCHAR(50) NOT NULL DEFAULT 'Terkarantina',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  try {
    db.exec('ALTER TABLE users ADD COLUMN role_title VARCHAR(150)');
  } catch (e) {
    // Column already exists or error ignored
  }
}

module.exports = {
  db,
  DB_PATH,
  initDb
};
