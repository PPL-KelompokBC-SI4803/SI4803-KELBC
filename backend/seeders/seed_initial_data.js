const { db, initDb } = require('../config/database');
const bcrypt = require('bcryptjs');

function seedDatabase() {
  console.log('[Seed] Initializing SQLite database schema...');
  initDb();

  const BCRYPT_DEFAULT_HASH = '$2a$10$hqBKEES.mXeSPNNDtTLXCOPqSc3Qq1JdOmAttZl/ZLBvPehE8ZFle'; // Password123!

  // 1. Seed Roles
  const roles = [
    { id: 1, name: 'dinkes' },
    { id: 2, name: 'gudang' },
    { id: 3, name: 'puskesmas' },
    { id: 4, name: 'kurir' },
    { id: 5, name: 'produsen' }
  ];

  const insertRole = db.prepare(`
    INSERT INTO roles (id, role_name) VALUES (@id, @name)
    ON CONFLICT(id) DO UPDATE SET role_name = excluded.role_name
  `);

  const insertRolesTx = db.transaction(() => {
    for (const r of roles) {
      insertRole.run(r);
    }
  });
  insertRolesTx();

  // 2. Seed Regions
  const regions = [
    { id: 1, name: 'Provinsi Jawa Timur' },
    { id: 2, name: 'Kota Surabaya' },
    { id: 3, name: 'Kota Malang' },
    { id: 4, name: 'Kabupaten Jember' }
  ];

  const insertRegion = db.prepare(`
    INSERT INTO regions (id, region_name) VALUES (@id, @name)
    ON CONFLICT(id) DO UPDATE SET region_name = excluded.region_name
  `);

  const insertRegionsTx = db.transaction(() => {
    for (const reg of regions) {
      insertRegion.run(reg);
    }
  });
  insertRegionsTx();

  // 3. Seed Permissions
  const permissions = [
    { id: 1, action: 'read', resource: 'overview' },
    { id: 2, action: 'read', resource: 'telemetry' },
    { id: 3, action: 'read', resource: 'fefo' },
    { id: 4, action: 'write', resource: 'fefo' },
    { id: 5, action: 'read', resource: 'faskes' },
    { id: 6, action: 'write', resource: 'faskes' },
    { id: 7, action: 'read', resource: 'procurement' },
    { id: 8, action: 'write', resource: 'procurement' },
    { id: 9, action: 'read', resource: 'gps' },
    { id: 10, action: 'write', resource: 'inbound' }
  ];

  const insertPermission = db.prepare(`
    INSERT INTO permissions (id, action, resource) VALUES (@id, @action, @resource)
    ON CONFLICT(action, resource) DO NOTHING
  `);

  const insertPermissionsTx = db.transaction(() => {
    for (const p of permissions) {
      insertPermission.run(p);
    }
  });
  insertPermissionsTx();

  // 4. Seed Role Permissions
  const rolePermissionsMap = {
    1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // dinkes (full access)
    2: [1, 2, 3, 4, 10],                 // gudang (fefo, telemetry, inbound, overview)
    3: [1, 5, 6],                        // puskesmas (faskes, overview)
    4: [1, 2, 9],                        // kurir (telemetry, gps, overview)
    5: [1, 7, 8]                         // produsen (procurement, overview)
  };

  const insertRolePerm = db.prepare(`
    INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)
  `);

  const insertRolePermsTx = db.transaction(() => {
    for (const [roleId, permIds] of Object.entries(rolePermissionsMap)) {
      for (const permId of permIds) {
        insertRolePerm.run(parseInt(roleId, 10), permId);
      }
    }
  });
  insertRolePermsTx();

  // 5. Seed Default Users
  const users = [
    {
      username: 'admin_dinkes_prov',
      email: 'admin@dinkes.go.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 1, // dinkes
      region_id: 1,
      name: 'Admin Dinkes Jatim',
      role_title: 'Admin Dinkes Provinsi Jawa Timur',
      facility: 'Dinas Kesehatan Provinsi Jawa Timur',
      avatar: 'AD',
      default_view: 'overview'
    },
    {
      username: 'petugas_gudang_sby',
      email: 'petugas@gudang.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 2, // gudang
      region_id: 2,
      name: 'Petugas Gudang Farmasi',
      role_title: 'Pengelola Gudang Farmasi Surabaya',
      facility: 'UPTD Gudang Farmasi Surabaya',
      avatar: 'PG',
      default_view: 'fefo'
    },
    {
      username: 'faskes_puskesmas_wonokromo',
      email: 'faskes@puskesmas.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 3, // puskesmas
      region_id: 2,
      name: 'Petugas Puskesmas Wonokromo',
      role_title: 'Petugas Puskesmas Wonokromo',
      facility: 'Puskesmas Wonokromo Surabaya',
      avatar: 'PW',
      default_view: 'faskes'
    },
    {
      username: 'kurir_coldchain_01',
      email: 'kurir@logistik.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 4, // kurir
      region_id: 2,
      name: 'Kurir Cold Chain Logistik',
      role_title: 'Kurir Rantai Dingin Jatim',
      facility: 'Logistik Rantai Dingin Surabaya',
      avatar: 'KL',
      default_view: 'telemetry'
    },
    // Compatibility seed users (for Chrome CDP & Katalon regression tests)
    {
      username: 'admin_dinkes',
      email: 'dinkes@vaxchain.go.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 1,
      region_id: 1,
      name: 'Kadek Galih Mahotama',
      role_title: 'Admin Dinkes Jawa Timur (PM)',
      facility: 'Dinas Kesehatan Provinsi Jawa Timur',
      avatar: 'KG',
      default_view: 'overview'
    },
    {
      username: 'gudang_sby',
      email: 'gudang@vaxchain.go.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 2,
      region_id: 2,
      name: 'Aron Ernesto Siregar',
      role_title: 'Pengelola Gudang Farmasi Surabaya',
      facility: 'UPTD Gudang Farmasi Surabaya',
      avatar: 'AR',
      default_view: 'fefo'
    },
    {
      username: 'faskes_wonokromo',
      email: 'puskesmas@vaxchain.go.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 3,
      region_id: 2,
      name: 'Ardian Nugroho Jati',
      role_title: 'Petugas Puskesmas Wonokromo',
      facility: 'Puskesmas Wonokromo Surabaya',
      avatar: 'AJ',
      default_view: 'faskes'
    },
    {
      username: 'biofarma_prod',
      email: 'produsen@biofarma.co.id',
      password_hash: BCRYPT_DEFAULT_HASH,
      role_id: 5, // produsen
      region_id: 1,
      name: 'M. Saladin Hanafi',
      role_title: 'Supply Chain Manager PT Bio Farma',
      facility: 'PT Bio Farma (Persero) Bandung',
      avatar: 'SH',
      default_view: 'procurement'
    }
  ];

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, role_id, region_id, name, role_title, facility, avatar, default_view)
    VALUES (@username, @email, @password_hash, @role_id, @region_id, @name, @role_title, @facility, @avatar, @default_view)
    ON CONFLICT(email) DO UPDATE SET
      username = excluded.username,
      password_hash = excluded.password_hash,
      role_id = excluded.role_id,
      region_id = excluded.region_id,
      name = excluded.name,
      role_title = excluded.role_title,
      facility = excluded.facility,
      avatar = excluded.avatar,
      default_view = excluded.default_view
  `);

  const insertUsersTx = db.transaction(() => {
    for (const u of users) {
      insertUser.run(u);
    }
  });
  insertUsersTx();

  // 6. Seed Initial FEFO Batches
  const initialBatches = [
    {
      batch_code: 'VAC-COR-2026-A1',
      vaccine_name: 'CoronaVac 0.5ml',
      manufacturer: 'PT Bio Farma',
      quantity: 2400,
      expiry_date: '2026-06-15',
      arrival_temp: 3.5,
      chamber: 'Cold Room A (2-8°C)',
      status: 'Tersedia'
    },
    {
      batch_code: 'VAC-BNT-2026-B3',
      vaccine_name: 'Comirnaty (Pfizer)',
      manufacturer: 'Pfizer Inc',
      quantity: 1200,
      expiry_date: '2026-08-20',
      arrival_temp: 4.2,
      chamber: 'Freezer Ultra -20°C',
      status: 'Tersedia'
    },
    {
      batch_code: 'VAC-AZ-2026-C8',
      vaccine_name: 'Vaxzevria (AstraZeneca)',
      manufacturer: 'AstraZeneca',
      quantity: 3500,
      expiry_date: '2026-11-30',
      arrival_temp: 5.1,
      chamber: 'Cold Room B (2-8°C)',
      status: 'Tersedia'
    },
    {
      batch_code: 'VAC-MR-2027-D2',
      vaccine_name: 'Campak-Rubella (MR)',
      manufacturer: 'PT Bio Farma',
      quantity: 5000,
      expiry_date: '2027-03-10',
      arrival_temp: 4.0,
      chamber: 'Cold Room A (2-8°C)',
      status: 'Tersedia'
    }
  ];

  const insertBatch = db.prepare(`
    INSERT INTO batches (batch_code, vaccine_name, manufacturer, quantity, expiry_date, arrival_temp, chamber, status)
    VALUES (@batch_code, @vaccine_name, @manufacturer, @quantity, @expiry_date, @arrival_temp, @chamber, @status)
    ON CONFLICT(batch_code) DO NOTHING
  `);

  const insertBatchesTx = db.transaction(() => {
    for (const b of initialBatches) {
      insertBatch.run(b);
    }
  });
  insertBatchesTx();

  console.log('[Seed] Database successfully seeded with roles, regions, permissions, users, and batches.');
}

if (require.main === module) {
  seedDatabase();
}

module.exports = { seedDatabase };
