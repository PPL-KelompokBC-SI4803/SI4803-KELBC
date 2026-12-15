const bcrypt = require('bcryptjs');
const { db, initDb } = require('../config/database');
const { getLocalTodayIso } = require('../services/boxService');

function seedDatabase({ reset = false } = {}) {
  initDb({ forceReset: reset });

  if (!reset) {
    const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
    if (existingUsers > 0) {
      return;
    }
  }

  const passwordHash = bcrypt.hashSync('Password123!', 10);

  db.transaction(() => {
    // 1. Roles (Strictly 4 roles; kurir retired)
    const roles = [
      { id: 1, role_name: 'dinkes' },
      { id: 2, role_name: 'gudang' },
      { id: 3, role_name: 'puskesmas' },
      { id: 4, role_name: 'produsen' }
    ];
    const insertRole = db.prepare('INSERT INTO roles (id, role_name) VALUES (?, ?)');
    for (const r of roles) {
      insertRole.run(r.id, r.role_name);
    }

    // 2. Regions
    const regions = [
      { id: 1, code: 'JTM-PROV', region_name: 'Provinsi Jawa Timur' },
      { id: 2, code: 'SBY', region_name: 'Kota Surabaya' },
      { id: 3, code: 'MLG', region_name: 'Kota Malang' },
      { id: 4, code: 'JBR', region_name: 'Kabupaten Jember' }
    ];
    const insertRegion = db.prepare('INSERT INTO regions (id, code, region_name) VALUES (?, ?, ?)');
    for (const reg of regions) {
      insertRegion.run(reg.id, reg.code, reg.region_name);
    }

    // 3. Warehouses
    const warehouses = [
      {
        id: 1,
        code: 'GF-SBY',
        name: 'UPTD Gudang Farmasi Surabaya',
        region_id: 2,
        address: 'Jl. Tambaksari No. 45, Kota Surabaya',
        capacity_doses: 150000
      },
      {
        id: 2,
        code: 'GF-MLG',
        name: 'UPTD Gudang Farmasi Malang',
        region_id: 3,
        address: 'Jl. Simpang Panji Suroso No. 12, Kota Malang',
        capacity_doses: 120000
      },
      {
        id: 3,
        code: 'GF-JBR',
        name: 'UPTD Gudang Farmasi Jember',
        region_id: 4,
        address: 'Jl. Kalimantan No. 88, Kabupaten Jember',
        capacity_doses: 100000
      }
    ];
    const insertWarehouse = db.prepare(`
      INSERT INTO warehouses (id, code, name, region_id, address, capacity_doses, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    for (const w of warehouses) {
      insertWarehouse.run(w.id, w.code, w.name, w.region_id, w.address, w.capacity_doses);
    }

    // 4. Facilities (Puskesmas)
    const facilities = [
      {
        id: 1,
        code: 'PKM-WNK',
        name: 'Puskesmas Wonokromo',
        region_id: 2,
        default_warehouse_id: 1,
        address: 'Jl. Karangrejo VI No. 4, Wonokromo, Kota Surabaya',
        phone: '031-8281234'
      },
      {
        id: 2,
        code: 'PKM-TBS',
        name: 'Puskesmas Tambaksari',
        region_id: 2,
        default_warehouse_id: 1,
        address: 'Jl. Mendut No. 7, Tambaksari, Kota Surabaya',
        phone: '031-5034567'
      },
      {
        id: 3,
        code: 'PKM-KPJ',
        name: 'Puskesmas Kepanjen',
        region_id: 3,
        default_warehouse_id: 2,
        address: 'Jl. Ahmad Yani No. 102, Kepanjen, Malang',
        phone: '0341-395111'
      },
      {
        id: 4,
        code: 'PKM-AMB',
        name: 'Puskesmas Ambulu',
        region_id: 4,
        default_warehouse_id: 3,
        address: 'Jl. Suyitman No. 50, Ambulu, Kabupaten Jember',
        phone: '0336-881222'
      }
    ];
    const insertFacility = db.prepare(`
      INSERT INTO facilities (id, code, name, region_id, default_warehouse_id, address, phone, max_order_doses)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const f of facilities) {
      insertFacility.run(f.id, f.code, f.name, f.region_id, f.default_warehouse_id, f.address, f.phone, 5000);
    }

    // 5. Manufacturers
    const manufacturers = [
      {
        id: 1,
        code: 'MFG-BIOFARMA',
        name: 'PT Bio Farma (Persero)',
        city: 'Bandung',
        contact_email: 'supplychain@biofarma.co.id'
      },
      {
        id: 2,
        code: 'MFG-KIMIAFARMA',
        name: 'PT Kimia Farma Tbk',
        city: 'Jakarta',
        contact_email: 'supplychain@kimiafarma.co.id'
      }
    ];
    const insertManufacturer = db.prepare(`
      INSERT INTO manufacturers (id, code, name, city, contact_email, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    for (const m of manufacturers) {
      insertManufacturer.run(m.id, m.code, m.name, m.city, m.contact_email);
    }

    // 6. Canonical Vaccine Catalog
    const vaccines = [
      {
        id: 1,
        sku_code: 'VAX-BCG',
        name: 'Vaksin BCG',
        manufacturer_id: 1,
        doses_per_vial: 20,
        min_temp_c: 2.0,
        max_temp_c: 8.0,
        description_id: 'Vaksin imunisasi dasar untuk pencegahan tuberkulosis pada bayi dan anak. Disimpan pada suhu sejuk +2°C s.d. +8°C.'
      },
      {
        id: 2,
        sku_code: 'VAX-POL-NOPV2',
        name: 'Vaksin Polio Tetes (nOPV2)',
        manufacturer_id: 1,
        doses_per_vial: 50,
        min_temp_c: 2.0,
        max_temp_c: 8.0,
        description_id: 'Vaksin polio tetes oral untuk melindungi anak dari virus polio tipe 2. Disimpan pada suhu +2°C s.d. +8°C.'
      },
      {
        id: 3,
        sku_code: 'VAX-MR',
        name: 'Vaksin Campak-Rubella (MR)',
        manufacturer_id: 1,
        doses_per_vial: 10,
        min_temp_c: 2.0,
        max_temp_c: 8.0,
        description_id: 'Vaksin kombinasi untuk pencegahan penyakit campak dan rubella pada balita serta anak sekolah.'
      },
      {
        id: 4,
        sku_code: 'VAX-PNT',
        name: 'Vaksin Pentavalen (DPT-HB-Hib)',
        manufacturer_id: 1,
        doses_per_vial: 5,
        min_temp_c: 2.0,
        max_temp_c: 8.0,
        description_id: 'Vaksin kombinasi lima perlindungan: difteri, pertusis, tetanus, hepatitis B, dan infeksi Hib.'
      },
      {
        id: 5,
        sku_code: 'VAX-COR',
        name: 'Vaksin CoronaVac 0.5 ml',
        manufacturer_id: 2,
        doses_per_vial: 1,
        min_temp_c: 2.0,
        max_temp_c: 8.0,
        description_id: 'Vaksin dosis tunggal dalam kemasan vial untuk imunisasi lanjutan dewasa dan lansia.'
      },
      {
        id: 6,
        sku_code: 'VAX-PFZ',
        name: 'Vaksin Comirnaty (Pfizer)',
        manufacturer_id: 2,
        doses_per_vial: 6,
        min_temp_c: -25.0,
        max_temp_c: -15.0,
        description_id: 'Vaksin penyimpanan beku khusus (-25°C s.d. -15°C). Tidak boleh dicampur satu kotak dengan vaksin suhu +2°C s.d. +8°C.'
      }
    ];
    const insertVaccine = db.prepare(`
      INSERT INTO vaccines (id, sku_code, name, manufacturer_id, doses_per_vial, min_temp_c, max_temp_c, description_id, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const v of vaccines) {
      insertVaccine.run(v.id, v.sku_code, v.name, v.manufacturer_id, v.doses_per_vial, v.min_temp_c, v.max_temp_c, v.description_id);
    }

    // 7. Seed Multi-Region Users (Section 3.2 Matrix)
    const users = [
      // Dinkes (Global scope)
      {
        id: 1,
        username: 'admin.dinkes',
        email: 'admin.dinkes@jatimprov.go.id',
        role_id: 1,
        region_id: 1,
        warehouse_id: null,
        facility_id: null,
        manufacturer_id: null,
        name: 'dr. Siti Rahmawati',
        role_title: 'Admin Dinas Kesehatan Provinsi',
        avatar: 'SR'
      },
      {
        id: 2,
        username: 'dinkes.jatim',
        email: 'dinkes@vaxchain.go.id',
        role_id: 1,
        region_id: 1,
        warehouse_id: null,
        facility_id: null,
        manufacturer_id: null,
        name: 'Budi Santoso, S.Farm',
        role_title: 'Admin Dinas Kesehatan Provinsi',
        avatar: 'BS'
      },
      {
        id: 3,
        username: 'admin.dinkes.legacy',
        email: 'admin@dinkes.go.id',
        role_id: 1,
        region_id: 1,
        warehouse_id: null,
        facility_id: null,
        manufacturer_id: null,
        name: 'Dr. Hendra Wijaya',
        role_title: 'Admin Dinas Kesehatan Provinsi',
        avatar: 'HW'
      },
      // Gudang Surabaya (GF-SBY)
      {
        id: 4,
        username: 'gudang.surabaya',
        email: 'gudang.surabaya@farmasi.id',
        role_id: 2,
        region_id: 2,
        warehouse_id: 1,
        facility_id: null,
        manufacturer_id: null,
        name: 'Ahmad Fauzi',
        role_title: 'Petugas Gudang Farmasi Surabaya',
        avatar: 'AF'
      },
      {
        id: 5,
        username: 'gudang2.surabaya',
        email: 'gudang2.surabaya@farmasi.id',
        role_id: 2,
        region_id: 2,
        warehouse_id: 1,
        facility_id: null,
        manufacturer_id: null,
        name: 'Dewi Lestari',
        role_title: 'Petugas Gudang Farmasi Surabaya',
        avatar: 'DL'
      },
      // Gudang Malang (GF-MLG)
      {
        id: 6,
        username: 'gudang.malang',
        email: 'gudang.malang@farmasi.id',
        role_id: 2,
        region_id: 3,
        warehouse_id: 2,
        facility_id: null,
        manufacturer_id: null,
        name: 'Rizky Pratama',
        role_title: 'Petugas Gudang Farmasi Malang',
        avatar: 'RP'
      },
      // Gudang Jember (GF-JBR)
      {
        id: 7,
        username: 'gudang.jember',
        email: 'gudang.jember@farmasi.id',
        role_id: 2,
        region_id: 4,
        warehouse_id: 3,
        facility_id: null,
        manufacturer_id: null,
        name: 'Slamet Riyadi',
        role_title: 'Petugas Gudang Farmasi Jember',
        avatar: 'SR'
      },
      // Puskesmas Surabaya: Wonokromo (PKM-WNK) & Tambaksari (PKM-TBS)
      {
        id: 8,
        username: 'puskesmas.wonokromo',
        email: 'puskesmas.wonokromo@surabaya.go.id',
        role_id: 3,
        region_id: 2,
        warehouse_id: null,
        facility_id: 1,
        manufacturer_id: null,
        name: 'Sri Wahyuni, A.Md.Kep',
        role_title: 'Petugas Puskesmas Wonokromo',
        avatar: 'SW'
      },
      {
        id: 9,
        username: 'puskesmas.tambaksari',
        email: 'puskesmas.tambaksari@surabaya.go.id',
        role_id: 3,
        region_id: 2,
        warehouse_id: null,
        facility_id: 2,
        manufacturer_id: null,
        name: 'Nadia Kusuma, S.Kep',
        role_title: 'Petugas Puskesmas Tambaksari',
        avatar: 'NK'
      },
      // Puskesmas Malang: Kepanjen (PKM-KPJ)
      {
        id: 10,
        username: 'puskesmas.kepanjen',
        email: 'puskesmas.kepanjen@malang.go.id',
        role_id: 3,
        region_id: 3,
        warehouse_id: null,
        facility_id: 3,
        manufacturer_id: null,
        name: 'Yuliati Ningsih',
        role_title: 'Petugas Puskesmas Kepanjen',
        avatar: 'YN'
      },
      // Puskesmas Jember: Ambulu (PKM-AMB)
      {
        id: 11,
        username: 'puskesmas.ambulu',
        email: 'puskesmas.ambulu@jember.go.id',
        role_id: 3,
        region_id: 4,
        warehouse_id: null,
        facility_id: 4,
        manufacturer_id: null,
        name: 'Bagus Setiawan',
        role_title: 'Petugas Puskesmas Ambulu',
        avatar: 'BS'
      },
      // Produsen Vaksin: Bio Farma & Kimia Farma
      {
        id: 12,
        username: 'produsen.biofarma',
        email: 'supplychain@biofarma.co.id',
        role_id: 4,
        region_id: 1,
        warehouse_id: null,
        facility_id: null,
        manufacturer_id: 1,
        name: 'Hendra Gunawan',
        role_title: 'Produsen Vaksin PT Bio Farma (Persero)',
        avatar: 'HG'
      },
      {
        id: 13,
        username: 'produsen.kimiafarma',
        email: 'supplychain@kimiafarma.co.id',
        role_id: 4,
        region_id: 1,
        warehouse_id: null,
        facility_id: null,
        manufacturer_id: 2,
        name: 'Ratna Sari',
        role_title: 'Produsen Vaksin PT Kimia Farma Tbk',
        avatar: 'RS'
      }
    ];

    const insertUser = db.prepare(`
      INSERT INTO users (
        id, username, email, password_hash, role_id, region_id,
        warehouse_id, facility_id, manufacturer_id,
        name, role_title, requested_facility_note, avatar, status, approved_by, approved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'approved', 1, CURRENT_TIMESTAMP)
    `);
    for (const u of users) {
      insertUser.run(
        u.id,
        u.username,
        u.email,
        passwordHash,
        u.role_id,
        u.region_id,
        u.warehouse_id,
        u.facility_id,
        u.manufacturer_id,
        u.name,
        u.role_title,
        u.avatar
      );
    }

    // 8. Purchase Orders (Dinkes -> Produsen)
    const insertPO = db.prepare(`
      INSERT INTO purchase_orders (
        id, po_number, manufacturer_id, target_warehouse_id, target_region_id,
        created_by_user_id, status, estimated_ready_date, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertPOItem = db.prepare(`
      INSERT INTO purchase_order_items (po_id, vaccine_id, requested_doses, packed_doses)
      VALUES (?, ?, ?, ?)
    `);

    insertPO.run(
      1, 'PO-2026-0001', 1, 1, 2, 1, 'menunggu_konfirmasi', null,
      'Pengadaan stok rutin triwulan untuk Gudang Farmasi Surabaya'
    );
    insertPOItem.run(1, 1, 2000, 0);
    insertPOItem.run(1, 2, 3000, 0);

    insertPO.run(
      2, 'PO-2026-0002', 1, 2, 3, 1, 'diproses_pabrik', getLocalTodayIso(14),
      'Tambahan vaksin Campak-Rubella untuk wilayah Malang'
    );
    insertPOItem.run(2, 3, 1500, 0);

    insertPO.run(
      3, 'PO-2026-0003', 2, 3, 4, 2, 'menunggu_konfirmasi', null,
      'Kebutuhan vaksin CoronaVac untuk Kabupaten Jember'
    );
    insertPOItem.run(3, 5, 2500, 0);

    // 9. Batches across Warehouses (GF-SBY, GF-MLG, GF-JBR)
    const batches = [
      // Surabaya (GF-SBY, region 2)
      { id: 1, code: 'LOT-BCG-SBY-01', vax: 1, mfg: 1, wh: 1, reg: 2, init: 3500, avail: 2500, exp: getLocalTodayIso(45), temp: 4.1, loc: 'Lemari Pendingin Utama 1', status: 'tersedia' },
      { id: 2, code: 'LOT-BCG-SBY-02', vax: 1, mfg: 1, wh: 1, reg: 2, init: 4000, avail: 4000, exp: getLocalTodayIso(120), temp: 4.0, loc: 'Lemari Pendingin Utama 1', status: 'tersedia' },
      { id: 3, code: 'LOT-POL-SBY-01', vax: 2, mfg: 1, wh: 1, reg: 2, init: 6500, avail: 6000, exp: getLocalTodayIso(60), temp: 4.3, loc: 'Lemari Pendingin Utama 2', status: 'tersedia' },
      { id: 4, code: 'LOT-POL-SBY-02', vax: 2, mfg: 1, wh: 1, reg: 2, init: 5000, avail: 5000, exp: getLocalTodayIso(180), temp: 4.2, loc: 'Lemari Pendingin Utama 2', status: 'tersedia' },
      { id: 5, code: 'LOT-MR-SBY-01', vax: 3, mfg: 1, wh: 1, reg: 2, init: 3200, avail: 3200, exp: getLocalTodayIso(90), temp: 4.4, loc: 'Lemari Pendingin Utama 2', status: 'tersedia' },
      { id: 6, code: 'LOT-PNT-SBY-01', vax: 4, mfg: 1, wh: 1, reg: 2, init: 4500, avail: 4500, exp: getLocalTodayIso(160), temp: 4.6, loc: 'Lemari Pendingin Utama 3', status: 'tersedia' },
      { id: 7, code: 'LOT-COR-SBY-01', vax: 5, mfg: 2, wh: 1, reg: 2, init: 1800, avail: 1800, exp: getLocalTodayIso(100), temp: 4.5, loc: 'Lemari Pendingin Utama 3', status: 'tersedia' },
      { id: 8, code: 'LOT-PFZ-SBY-01', vax: 6, mfg: 2, wh: 1, reg: 2, init: 900, avail: 900, exp: getLocalTodayIso(75), temp: -20.0, loc: 'Lemari Beku Khusus -20°C', status: 'tersedia' },
      { id: 9, code: 'LOT-QUAR-SBY-01', vax: 5, mfg: 2, wh: 1, reg: 2, init: 600, avail: 600, exp: getLocalTodayIso(30), temp: 10.2, loc: 'Area Karantina Surabaya', status: 'terkarantina' },

      // Malang (GF-MLG, region 3)
      { id: 10, code: 'LOT-BCG-MLG-01', vax: 1, mfg: 1, wh: 2, reg: 3, init: 2500, avail: 2000, exp: getLocalTodayIso(50), temp: 4.2, loc: 'Lemari Pendingin Malang 1', status: 'tersedia' },
      { id: 11, code: 'LOT-BCG-MLG-02', vax: 1, mfg: 1, wh: 2, reg: 3, init: 3000, avail: 3000, exp: getLocalTodayIso(140), temp: 4.3, loc: 'Lemari Pendingin Malang 1', status: 'tersedia' },
      { id: 12, code: 'LOT-MR-MLG-01', vax: 3, mfg: 1, wh: 2, reg: 3, init: 3800, avail: 3500, exp: getLocalTodayIso(105), temp: 4.1, loc: 'Lemari Pendingin Malang 1', status: 'tersedia' },
      { id: 13, code: 'LOT-POL-MLG-01', vax: 2, mfg: 1, wh: 2, reg: 3, init: 4000, avail: 4000, exp: getLocalTodayIso(130), temp: 4.5, loc: 'Lemari Pendingin Malang 2', status: 'tersedia' },
      { id: 14, code: 'LOT-PNT-MLG-01', vax: 4, mfg: 1, wh: 2, reg: 3, init: 2200, avail: 2200, exp: getLocalTodayIso(200), temp: 4.4, loc: 'Lemari Pendingin Malang 2', status: 'tersedia' },

      // Jember (GF-JBR, region 4)
      { id: 15, code: 'LOT-BCG-JBR-01', vax: 1, mfg: 1, wh: 3, reg: 4, init: 1800, avail: 1800, exp: getLocalTodayIso(55), temp: 4.3, loc: 'Lemari Pendingin Jember 1', status: 'tersedia' },
      { id: 16, code: 'LOT-PNT-JBR-01', vax: 4, mfg: 1, wh: 3, reg: 4, init: 5400, avail: 4600, exp: getLocalTodayIso(220), temp: 4.7, loc: 'Lemari Pendingin Jember 1', status: 'tersedia' },
      { id: 17, code: 'LOT-COR-JBR-01', vax: 5, mfg: 2, wh: 3, reg: 4, init: 2700, avail: 2400, exp: getLocalTodayIso(110), temp: 4.4, loc: 'Lemari Pendingin Jember 2', status: 'tersedia' }
    ];

    const insertBatch = db.prepare(`
      INSERT INTO batches (
        id, batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        source_po_id, initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?, ?)
    `);
    for (const b of batches) {
      insertBatch.run(b.id, b.code, b.vax, b.mfg, b.wh, b.reg, b.init, b.avail, b.exp, b.temp, b.loc, b.status);
    }

    // 10. Requisitions (Puskesmas Vaccine Orders)
    const insertReq = db.prepare(`
      INSERT INTO requisitions (
        id, order_number, facility_id, region_id, warehouse_id, requested_by_user_id,
        urgency, status, notes, reviewed_by_user_id, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertReqItem = db.prepare(`
      INSERT INTO requisition_items (id, requisition_id, vaccine_id, requested_doses, approved_doses, allocated_doses)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // ORD-2026-0001: PKM-WNK awaiting Dinkes approval
    insertReq.run(
      1, 'ORD-2026-0001', 1, 2, 1, 8, 'mendesak', 'menunggu_persetujuan',
      'Kebutuhan jadwal imunisasi balita pekan depan di Puskesmas Wonokromo', null, null
    );
    insertReqItem.run(1, 1, 1, 400, null, 0);
    insertReqItem.run(2, 1, 2, 600, null, 0);

    // ORD-2026-0002: PKM-TBS approved by Dinkes, ready for GF-SBY packing
    insertReq.run(
      2, 'ORD-2026-0002', 2, 2, 1, 9, 'biasa', 'disetujui_dinkes',
      'Pengisian stok rutin bulanan Puskesmas Tambaksari', 1, '2026-11-28 09:00:00'
    );
    insertReqItem.run(3, 2, 1, 300, 300, 0);
    insertReqItem.run(4, 2, 3, 400, 400, 0);

    // ORD-2026-0003: PKM-KPJ in transit from GF-MLG inside BOX-MLG-01 (multi-vaccine!)
    insertReq.run(
      3, 'ORD-2026-0003', 3, 3, 2, 10, 'biasa', 'dalam_perjalanan',
      'Pengiriman gabungan BCG & Campak-Rubella untuk Puskesmas Kepanjen', 1, '2026-11-29 08:30:00'
    );
    insertReqItem.run(5, 3, 1, 500, 500, 500);
    insertReqItem.run(6, 3, 3, 300, 300, 300);

    // ORD-2026-0004: PKM-AMB completed with BAST from GF-JBR
    insertReq.run(
      4, 'ORD-2026-0004', 4, 4, 3, 11, 'biasa', 'selesai_bast',
      'Stok Pentavalen untuk Posyandu wilayah Ambulu', 2, '2026-11-25 10:00:00'
    );
    insertReqItem.run(7, 4, 4, 400, 400, 400);

    // 10b. Fleet Vehicles (Armada Kendaraan Pendingin Regional)
    const insertFleet = db.prepare(`
      INSERT INTO fleet_vehicles (
        id, code, name, vehicle_plate, default_driver_name, default_driver_phone,
        cooling_type, cooling_durability_hours, warehouse_id, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertFleet.run(1, 'ARM-SBY-01', 'Truk Pendingin Box 01', 'L 8821 AB', 'Agus Setiawan', '081234560099', 'Pendingin Aktif Kendaraan (24 Jam)', 24.0, 1);
    insertFleet.run(2, 'ARM-SBY-02', 'Truk Pendingin Box 02', 'L 9045 CD', 'Slamet Riyadi', '081234560122', 'Kotak Gel Pendingin (12 Jam)', 12.0, 1);
    insertFleet.run(3, 'ARM-MLG-01', 'Mobil Vaksin Lapangan 01', 'N 9124 AB', 'Bambang Sutrisno', '081234567801', 'Kotak Gel Pendingin (12 Jam)', 12.0, 2);
    insertFleet.run(4, 'ARM-JBR-01', 'Mobil Vaksin Lapangan 02', 'P 8812 CD', 'Eko Prasetyo', '081234567802', 'Kotak Es Pasif (8 Jam)', 8.0, 3);

    function formatLocalDateTimeOffset(offsetMinutes = 0) {
      const d = new Date(Date.now() + offsetMinutes * 60000);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
    }

    // 11. Shipments (created before cold_boxes per DDL FK ordering)
    const insertShipment = db.prepare(`
      INSERT INTO shipments (
        id, shipment_code, delivery_note_number, shipment_type,
        po_id, requisition_id, region_id, manufacturer_id, warehouse_id, facility_id,
        fleet_vehicle_id, fleet_name, courier_name, vehicle_plate, driver_phone, status,
        departure_at, dispatched_at, eta_date, target_arrival_at,
        travel_duration_minutes, route_distance_km, cooling_type, cooling_durability_hours, schedule_notes,
        arrived_at, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const krm1Departure = formatLocalDateTimeOffset(-45);
    const krm1TargetArrival = formatLocalDateTimeOffset(65);
    insertShipment.run(
      1, 'KRM-2026-0001', 'SJ-2026-0001', 'gudang_ke_puskesmas',
      null, 3, 3, null, 2, 3,
      3, 'Mobil Vaksin Lapangan 01', 'Bambang Sutrisno', 'N 9124 AB', '081234567801', 'dalam_perjalanan',
      krm1Departure, krm1Departure + ':00', krm1TargetArrival.slice(0, 10), krm1TargetArrival,
      110, 34.5, 'Kotak Gel Pendingin (12 Jam)', 12.0,
      'Jalur utama Malang - Kepanjen dengan pemantauan suhu berkala.',
      null, 6
    );

    insertShipment.run(
      2, 'KRM-2026-0002', 'SJ-2026-0002', 'gudang_ke_puskesmas',
      null, 4, 4, null, 3, 4,
      4, 'Mobil Vaksin Lapangan 02', 'Eko Prasetyo', 'P 8812 CD', '081234567802', 'diterima_bast',
      '2026-11-25 13:00', '2026-11-25 13:00:00', '2026-11-26', '2026-11-25 14:40',
      100, 28.0, 'Kotak Es Pasif (8 Jam)', 8.0,
      'Pengiriman selesai sesuai jadwal target.',
      '2026-11-26 09:15:00', 7
    );

    const insertRouteStop = db.prepare(`
      INSERT INTO shipment_route_stops (
        shipment_id, stop_order, facility_id, requisition_id, stop_name, stop_address,
        distance_km, eta_minutes_from_start, estimated_arrival_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertRouteStop.run(
      1, 1, 3, 3, 'Puskesmas Kepanjen', 'Jl. Ahmad Yani No. 102, Kepanjen, Malang',
      34.5, 110, krm1TargetArrival, 'dalam_perjalanan'
    );
    insertRouteStop.run(
      2, 1, 4, 4, 'Puskesmas Ambulu', 'Jl. Suyitman No. 50, Ambulu, Kabupaten Jember',
      28.0, 100, '2026-11-25 14:40', 'selesai'
    );

    // 12. Cold Boxes (Multi-vaccine storage & transit units)
    const insertColdBox = db.prepare(`
      INSERT INTO cold_boxes (
        id, box_code, label, box_category, custody_type, region_id,
        warehouse_id, facility_id, manufacturer_id, active_shipment_id,
        current_temp_c, min_safe_temp_c, max_safe_temp_c, max_capacity_doses, health_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertColdBox.run(1, 'BOX-SBY-01', 'Kotak Pendingin Surabaya 01', 'transit_puskesmas', 'warehouse', 2, 1, null, null, null, 4.2, 2.0, 8.0, 2000, 'normal');
    insertColdBox.run(2, 'BOX-SBY-02', 'Kotak Pendingin Surabaya 02', 'transit_puskesmas', 'warehouse', 2, 1, null, null, null, 4.5, 2.0, 8.0, 2000, 'normal');
    insertColdBox.run(3, 'BOX-SBY-03', 'Lemari Pendingin Utama Surabaya', 'penyimpanan_gudang', 'warehouse', 2, 1, null, null, null, 4.1, 2.0, 8.0, 50000, 'normal');
    insertColdBox.run(4, 'BOX-MLG-01', 'Kotak Pendingin Malang 01', 'transit_puskesmas', 'in_transit', 3, 2, 3, null, 1, 4.3, 2.0, 8.0, 2000, 'normal');
    insertColdBox.run(5, 'BOX-MLG-02', 'Kotak Pendingin Malang 02', 'transit_puskesmas', 'warehouse', 3, 2, null, null, null, 4.6, 2.0, 8.0, 2000, 'normal');
    insertColdBox.run(6, 'BOX-JBR-01', 'Kotak Pendingin Jember 01', 'transit_puskesmas', 'warehouse', 4, 3, null, null, null, 4.4, 2.0, 8.0, 2000, 'normal');
    insertColdBox.run(7, 'BOX-MFG-01', 'Kotak Transit Bio Farma 01', 'transit_pabrik', 'manufacturer', 1, null, null, 1, null, 4.0, 2.0, 8.0, 10000, 'normal');
    insertColdBox.run(8, 'BOX-MFG-02', 'Kotak Transit Kimia Farma 01', 'transit_pabrik', 'manufacturer', 1, null, null, 2, null, 4.2, 2.0, 8.0, 10000, 'normal');
    insertColdBox.run(9, 'BOX-SBY-04', 'Kotak Pendingin Surabaya 04', 'transit_puskesmas', 'warehouse', 2, 1, null, null, null, 4.3, 2.0, 8.0, 2000, 'normal');

    // 13. Box Items (Demonstrating multiple vaccines inside a single cold box)
    const insertBoxItem = db.prepare(`
      INSERT INTO box_items (box_id, batch_id, vaccine_id, quantity_doses, status, packed_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // BOX-SBY-01: BCG (1000) + Polio (500)
    insertBoxItem.run(1, 1, 1, 1000, 'di_dalam_kotak', 4);
    insertBoxItem.run(1, 3, 2, 500, 'di_dalam_kotak', 4);

    // BOX-MLG-01 (in transit to PKM-KPJ): BCG (500) + MR (300)
    insertBoxItem.run(4, 10, 1, 500, 'di_dalam_kotak', 6);
    insertBoxItem.run(4, 12, 3, 300, 'di_dalam_kotak', 6);

    // BOX-JBR-01: Pentavalen (400) + CoronaVac (300)
    insertBoxItem.run(6, 16, 4, 400, 'di_dalam_kotak', 7);
    insertBoxItem.run(6, 17, 5, 300, 'di_dalam_kotak', 7);

    // 14. Requisition Allocations & Shipment Boxes & BAST
    const insertAlloc = db.prepare(`
      INSERT INTO requisition_allocations (requisition_item_id, batch_id, box_id, allocated_doses)
      VALUES (?, ?, ?, ?)
    `);
    insertAlloc.run(5, 10, 4, 500);
    insertAlloc.run(6, 12, 4, 300);
    insertAlloc.run(7, 16, 6, 400);

    const insertShipmentBox = db.prepare('INSERT INTO shipment_boxes (shipment_id, box_id) VALUES (?, ?)');
    insertShipmentBox.run(1, 4);
    insertShipmentBox.run(2, 6);

    db.prepare(`
      INSERT INTO bast_records (
        bast_number, shipment_id, requisition_id, po_id, region_id, warehouse_id, facility_id,
        received_by_user_id, receiver_name, condition_status, arrival_temp_c, notes, signed_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'BAST-2026-0001', 2, 4, 4, 3, 4, 11,
      'Bagus Setiawan', 'baik_lengkap', 4.5,
      'Segel kotak pendingin utuh, suhu tiba sesuai batas aman.', '2026-11-26 09:20:00'
    );

    // 15. Initial Temperature Logs (Normal historical baseline so charts display cleanly)
    const insertTempLog = db.prepare(`
      INSERT INTO temperature_logs (
        box_id, shipment_id, temperature_c, min_safe_temp_c, max_safe_temp_c,
        is_breach, breach_type, source, recorded_by, note, recorded_at
      ) VALUES (?, ?, ?, ?, ?, 0, 'normal', 'simulator', 'Sistem Awal', ?, ?)
    `);
    const sampleTemps = [
      [1, null, 4.0, 2.0, 8.0, 'Pemeriksaan rutin gudang Surabaya', '2026-11-29 08:00:00'],
      [1, null, 4.2, 2.0, 8.0, 'Pemeriksaan siang gudang Surabaya', '2026-11-29 12:00:00'],
      [4, 1, 4.1, 2.0, 8.0, 'Suhu keberangkatan dari Gudang Malang', '2026-11-29 10:05:00'],
      [4, 1, 4.3, 2.0, 8.0, 'Suhu dalam perjalanan menuju Kepanjen', '2026-11-29 11:30:00'],
      [6, null, 4.4, 2.0, 8.0, 'Pemeriksaan rutin gudang Jember', '2026-11-29 09:00:00']
    ];
    for (const t of sampleTemps) {
      insertTempLog.run(...t);
    }

    // 16. Initial Workflow Notifications (No false active temperature alarms on boot)
    const insertNotif = db.prepare(`
      INSERT INTO notifications (
        recipient_user_id, region_id, category, severity, title, message, reference_type, reference_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertNotif.run(
      1, 2, 'pesanan_baru', 'info',
      'Pesanan Vaksin Baru (ORD-2026-0001)',
      'Puskesmas Wonokromo mengajukan pesanan mendesak Vaksin BCG (400 dosis) dan Polio Tetes (600 dosis).',
      'requisition', 1
    );
    insertNotif.run(
      4, 2, 'persetujuan_pesanan', 'sukses',
      'Pesanan Siap Dikemas (ORD-2026-0002)',
      'Admin Dinas Kesehatan telah menyetujui pesanan Puskesmas Tambaksari untuk disiapkan di Gudang Surabaya.',
      'requisition', 2
    );
    insertNotif.run(
      10, 3, 'pengiriman', 'info',
      'Pengiriman Vaksin Sedang Menuju Lokasi (KRM-2026-0001)',
      'Kotak BOX-MLG-01 berisi Vaksin BCG & Campak-Rubella sedang dalam perjalanan ke Puskesmas Kepanjen.',
      'shipment', 1
    );
    insertNotif.run(
      12, 1, 'pesanan_baru', 'info',
      'Pesanan Baru dari Dinas Kesehatan (PO-2026-0001)',
      'Dinas Kesehatan Provinsi Jawa Timur menerbitkan pesanan untuk Gudang Farmasi Surabaya.',
      'purchase_order', 1
    );
  })();

  console.log('[Seed] Database successfully initialized with 24 tables and multi-region seed data.');
}

if (require.main === module) {
  seedDatabase({ reset: true });
}

module.exports = { seedDatabase };
