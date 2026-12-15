const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi13_test_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { db } = require('../backend/config/database');

let baseUrl = '';
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL: ${name}`);
    console.error(err);
  }
}

async function api(method, endpoint, body = null, token = null) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}/api${endpoint}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function login(email, password = 'Password123!') {
  const res = await api('POST', '/auth/login', { identifier: email, password });
  assert.equal(res.status, 200, `Login gagal untuk ${email}: ${JSON.stringify(res.body)}`);
  return res.body.data.token;
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - PBI 13 AUTOMATED TEST SUITE (DELIVERY SCHEDULING, FLEET & ROUTE ESTIMATION)');
  console.log('='.repeat(70));

  let server = null;
  try {
    seedDatabase({ reset: true });
    server = await startBackendServer(0);
    const port = server.address().port;
    baseUrl = `http://localhost:${port}`;

    const tokens = {
      dinkes: await login('admin.dinkes@jatimprov.go.id'),
      gudangSby: await login('gudang.surabaya@farmasi.id'),
      pkmWnk: await login('puskesmas.wonokromo@surabaya.go.id'),
      pkmTbs: await login('puskesmas.tambaksari@surabaya.go.id'),
      pkmKpj: await login('puskesmas.kepanjen@malang.go.id'),
      prodBio: await login('supplychain@biofarma.co.id')
    };

    let approvedOrderId = null;
    let approvedOrderItemId = null;
    let unapprovedOrderId = null;
    let scheduledShipmentId = null;

    await test('Katalog memuat daftar armada kendaraan beserta jenis & batas ketahanan pendingin', async () => {
      const cat = await api('GET', '/master/catalog', null, tokens.dinkes);
      assert.equal(cat.status, 200);
      const fleets = cat.body.data.fleets;
      assert.ok(Array.isArray(fleets) && fleets.length >= 4);
      for (const f of fleets) {
        assert.ok(f.name && f.vehicle_plate && f.default_driver_name);
        assert.ok(f.cooling_type && Number(f.cooling_durability_hours) > 0);
      }
    });

    await test('RBAC & Validasi Payload Penjadwalan Pengiriman + Guard Batas Ketahanan Pendingin', async () => {
      // Buat 1 pesanan belum disetujui & 1 pesanan disetujui Dinkes
      const unappRes = await api('POST', '/requisitions', {
        urgency: 'biasa',
        notes: 'Pesanan belum disetujui uji PBI 13',
        items: [{ vaccine_id: 1, requested_doses: 100 }]
      }, tokens.pkmWnk);
      assert.equal(unappRes.status, 201);
      unapprovedOrderId = unappRes.body.data.id;

      const ordRes = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Pesanan siap dijadwalkan PBI 13',
        items: [{ vaccine_id: 1, requested_doses: 150 }]
      }, tokens.pkmWnk);
      assert.equal(ordRes.status, 201);
      approvedOrderId = ordRes.body.data.id;
      approvedOrderItemId = ordRes.body.data.items[0].id;

      const revRes = await api('PATCH', `/requisitions/${approvedOrderId}/review`, { decision: 'approve' }, tokens.dinkes);
      assert.equal(revRes.status, 200);

      // Non-dinkes ditolak 403 saat menyusun jadwal pengiriman
      for (const nonDinkes of [tokens.gudangSby, tokens.pkmWnk, tokens.prodBio]) {
        const forbidden = await api('POST', '/shipments/schedule', {
          warehouse_id: 1,
          requisition_id: approvedOrderId,
          fleet_vehicle_id: 1,
          departure_at: '2026-12-16 08:00',
          travel_duration_minutes: 90,
          cooling_durability_hours: 12,
          route_stops: [{ facility_id: 1, distance_km: 15, segment_minutes: 90 }]
        }, nonDinkes);
        assert.equal(forbidden.status, 403);
      }

      // Pesanan yang belum disetujui Dinkes ditolak 422
      const unapprovedSched = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: unapprovedOrderId,
        fleet_vehicle_id: 1,
        departure_at: '2026-12-16 08:00',
        travel_duration_minutes: 60,
        cooling_durability_hours: 12,
        route_stops: [{ facility_id: 1, distance_km: 15, segment_minutes: 60 }]
      }, tokens.dinkes);
      assert.equal(unapprovedSched.status, 422);

      // Input tidak valid (tanpa route_stops atau jam keberangkatan salah) -> 400
      const invalidDate = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: approvedOrderId,
        fleet_vehicle_id: 1,
        departure_at: 'bukan-tanggal',
        travel_duration_minutes: 60,
        cooling_durability_hours: 12,
        route_stops: [{ facility_id: 1, distance_km: 15, segment_minutes: 60 }]
      }, tokens.dinkes);
      assert.equal(invalidDate.status, 400);

      // Melebihi batas ketahanan pendingin (540 menit > 8 jam = 480 menit) -> 422 ERR_COOLING_CAPACITY_EXCEEDED
      const exceedCooling = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: approvedOrderId,
        fleet_vehicle_id: 4,
        departure_at: '2026-12-16 08:00',
        travel_duration_minutes: 540,
        cooling_durability_hours: 8,
        route_stops: [{ facility_id: 1, distance_km: 160, segment_minutes: 540 }]
      }, tokens.dinkes);
      assert.equal(exceedCooling.status, 422);
      assert.equal(exceedCooling.body.error_code, 'ERR_COOLING_CAPACITY_EXCEEDED');
    });

    await test('Penyusunan jadwal multi-drop, estimasi waktu tiba per titik, status ketahanan & isolasi rute', async () => {
      // Pilih margin tipis (<= 120 menit -> status 'waspada'): ketahanan 8 jam (480 mnt), tempuh 390 mnt (margin 90 mnt)
      const schedRes = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: approvedOrderId,
        fleet_vehicle_id: 4,
        departure_at: '2026-12-16 07:30',
        travel_duration_minutes: 390,
        cooling_type: 'Kotak Es Pasif (8 Jam)',
        cooling_durability_hours: 8,
        schedule_notes: 'Rute uji multi-tujuan margin waspada',
        route_stops: [
          { facility_id: 1, requisition_id: approvedOrderId, distance_km: 22.5, segment_minutes: 210 },
          { facility_id: 2, distance_km: 16.5, segment_minutes: 180 }
        ]
      }, tokens.dinkes);
      assert.equal(schedRes.status, 201);
      const ship = schedRes.body.data;
      scheduledShipmentId = ship.id;

      assert.equal(ship.status, 'siap_kirim');
      assert.equal(ship.target_arrival_at, '2026-12-16 14:00');
      assert.equal(ship.route_distance_km, 39);
      assert.equal(ship.route_stops.length, 2);
      assert.equal(ship.route_stops[0].estimated_arrival_at, '2026-12-16 11:00');
      assert.equal(ship.route_stops[1].estimated_arrival_at, '2026-12-16 14:00');
      assert.equal(ship.retention_summary.margin_minutes, 90);
      assert.equal(ship.retention_summary.status, 'waspada');

      // Jadwal duplikat untuk requisition yang sama -> 409 ERR_CONFLICT
      const dupSched = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: approvedOrderId,
        fleet_vehicle_id: 1,
        departure_at: '2026-12-16 08:00',
        travel_duration_minutes: 90,
        cooling_durability_hours: 24,
        route_stops: [{ facility_id: 1, distance_km: 15, segment_minutes: 90 }]
      }, tokens.dinkes);
      assert.equal(dupSched.status, 409);
      assert.equal(dupSched.body.error_code, 'ERR_CONFLICT');

      // Puskesmas tujuan #2 (Tambaksari) dalam rute dapat melihat kiriman, Puskesmas luar rute (Kepanjen) ditolak 403
      const tbsView = await api('GET', `/shipments/${scheduledShipmentId}`, null, tokens.pkmTbs);
      assert.equal(tbsView.status, 200);
      const kpjView = await api('GET', `/shipments/${scheduledShipmentId}`, null, tokens.pkmKpj);
      assert.equal(kpjView.status, 403);
    });

    await test('Pembaruan jadwal, guard kotak sebelum berangkat, penggabungan pack-and-dispatch & penyelesaian rute BAST', async () => {
      // Pembaruan jadwal tidak boleh melebihi ketahanan pendingin baru -> 422
      const badUpd = await api('PATCH', `/shipments/${scheduledShipmentId}/schedule`, {
        fleet_vehicle_id: 4,
        departure_at: '2026-12-16 08:00',
        travel_duration_minutes: 600,
        cooling_durability_hours: 8,
        route_stops: [{ facility_id: 1, requisition_id: approvedOrderId, distance_km: 30, segment_minutes: 600 }]
      }, tokens.dinkes);
      assert.equal(badUpd.status, 422);
      assert.equal(badUpd.body.error_code, 'ERR_COOLING_CAPACITY_EXCEEDED');

      // Perbarui armada menjadi Truk Pendingin Box 01 (24 jam) & durasi 120 menit -> status ketahanan 'aman'
      const updRes = await api('PATCH', `/shipments/${scheduledShipmentId}/schedule`, {
        fleet_vehicle_id: 1,
        departure_at: '2026-12-16 09:00',
        travel_duration_minutes: 120,
        cooling_type: 'Pendingin Aktif Kendaraan (24 Jam)',
        cooling_durability_hours: 24,
        route_stops: [
          { facility_id: 1, requisition_id: approvedOrderId, distance_km: 18.0, segment_minutes: 70 },
          { facility_id: 2, distance_km: 12.0, segment_minutes: 50 }
        ]
      }, tokens.dinkes);
      assert.equal(updRes.status, 200);
      assert.equal(updRes.body.data.fleet_name, 'Truk Pendingin Box 01');
      assert.equal(updRes.body.data.target_arrival_at, '2026-12-16 11:00');
      assert.equal(updRes.body.data.retention_summary.status, 'aman');

      // Tidak bisa mengubah status ke dalam_perjalanan sebelum gudang mengemas kotak vaksin -> 422
      const prematureDepart = await api('PATCH', `/shipments/${scheduledShipmentId}/status`, {
        status: 'dalam_perjalanan'
      }, tokens.dinkes);
      assert.equal(prematureDepart.status, 422);

      // Gudang memeriksa FEFO preview (mendapatkan scheduled_shipment) lalu mengemas & mengirim
      const fefoRes = await api('POST', `/requisitions/${approvedOrderId}/fefo-preview`, {}, tokens.gudangSby);
      assert.equal(fefoRes.status, 200);
      assert.equal(fefoRes.body.data.scheduled_shipment.id, scheduledShipmentId);

      const boxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI13-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Pengiriman Jadwal PBI 13',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(boxRes.status, 201);

      const allocItems = fefoRes.body.data.plan_items[0].allocations.map((a) => ({
        requisition_item_id: approvedOrderItemId,
        batch_id: a.batch_id,
        quantity_doses: a.quantity_doses
      }));

      const dispRes = await api('POST', `/requisitions/${approvedOrderId}/pack-and-dispatch`, {
        box_allocations: [{ box_id: boxRes.body.data.id, items: allocItems }],
        courier_name: updRes.body.data.courier_name,
        vehicle_plate: updRes.body.data.vehicle_plate,
        driver_phone: updRes.body.data.driver_phone,
        eta_date: updRes.body.data.eta_date
      }, tokens.gudangSby);
      assert.equal(dispRes.status, 201);
      assert.equal(dispRes.body.data.id, scheduledShipmentId);
      assert.equal(dispRes.body.data.status, 'dalam_perjalanan');

      // Selesaikan kiriman via BAST Puskesmas -> seluruh titik rute menjadi 'selesai'
      const bastRes = await api('POST', `/shipments/${scheduledShipmentId}/bast`, {
        receiver_name: 'Ns. Dwi Lestari',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.3,
        notes: 'Tiba tepat waktu sesuai jadwal PBI 13.'
      }, tokens.pkmWnk);
      assert.equal(bastRes.status, 201);

      const stopStatuses = db
        .prepare('SELECT status FROM shipment_route_stops WHERE shipment_id = ? ORDER BY stop_order ASC')
        .all(scheduledShipmentId)
        .map((r) => r.status);
      assert.deepEqual(stopStatuses, ['selesai', 'selesai']);
    });
  } finally {
    if (server) {
      try {
        server.closeAllConnections?.();
      } catch (_) {}
      await new Promise((resolve) => server.close(() => resolve()));
    }
    try {
      db.close();
    } catch (_) {}
    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(testDbPath + ext);
      } catch (_) {}
    }
  }

  console.log('='.repeat(70));
  console.log(`PBI 13 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(70));
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
