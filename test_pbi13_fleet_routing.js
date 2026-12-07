const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

console.log('=== VERIFIKASI PBI 13 (Penjadwalan Rute Pengiriman Logistik & Penugasan Armada) ===');

const dbJs = fs.readFileSync(path.resolve('backend/config/database.js'), 'utf8');
const routeSvc = fs.readFileSync(path.resolve('backend/services/routeScheduleService.js'), 'utf8');
const shipCtrl = fs.readFileSync(path.resolve('backend/controllers/shipmentController.js'), 'utf8');
const reqCtrl = fs.readFileSync(path.resolve('backend/controllers/requisitionController.js'), 'utf8');
const invJs = fs.readFileSync(path.resolve('frontend/js/views/inventory.js'), 'utf8');
const shipJs = fs.readFileSync(path.resolve('frontend/js/views/shipments.js'), 'utf8');
const auditJs = fs.readFileSync(path.resolve('tests/ui_audit_responsive_jargon.test.js'), 'utf8');

// 1. Static UI & Backend Coverage (AC 1, AC 2, AC 3)
const staticChecks = [
  ['Tabel multi-titik shipment_route_stops pada skema 24 tabel', dbJs.includes('CREATE TABLE IF NOT EXISTS shipment_route_stops')],
  ['Kolom jadwal & ketahanan pendingin di shipments', dbJs.includes('scheduled_departure_at') && dbJs.includes('cooling_hold_hours') && dbJs.includes('route_name')],
  ['Validasi batas ketahanan pendingin (ERR_COOLING_HOLD_EXCEEDED)', routeSvc.includes('ERR_COOLING_HOLD_EXCEEDED')],
  ['Endpoint PATCH /:id/route-schedule di backend', shipCtrl.includes('function updateShipmentRouteSchedule(req, res)')],
  ['Pack & dispatch menyimpan route_stops & schedule metadata', reqCtrl.includes('saveShipmentRouteStops') && reqCtrl.includes('evaluateCoolingHoldSchedule')],
  ['Form Kemas & Kirim memiliki jadwal berangkat, ketahanan pendingin, & multi-titik', invJs.includes('id="packScheduledDeparture"') && invJs.includes('id="packCoolingHoldHours"') && invJs.includes('id="packRouteStopsList"')],
  ['Status Pengiriman memiliki tombol Susun Jadwal & modal Atur Jadwal Rute', shipJs.includes('id="goScheduleQueueBtn"') && shipJs.includes('openRouteScheduleModal') && shipJs.includes('id="schedRouteStopsList"')]
];

for (const [label, ok] of staticChecks) {
  assert.ok(ok, `PBI 13 static check failed: ${label}`);
  console.log(`  ✓ ${label}: OK`);
}

// 2. Anti-Jargon Scan on Modified Views
const regexMatches = auditJs.match(/const BANNED_JARGON_REGEXES = \[([\s\S]*?)\];/);
assert.ok(regexMatches, 'BANNED_JARGON_REGEXES tidak ditemukan');
const bannedList = eval(`[${regexMatches[1]}]`); // eslint-disable-line no-eval
for (const [fname, content] of [['inventory.js', invJs], ['shipments.js', shipJs]]) {
  const htmlSnippets = (content.match(/`[\s\S]*?`/g) || []).filter((s) => s.includes('<') && s.includes('>'));
  for (const snippet of htmlSnippets) {
    const cleaned = snippet
      .replace(/\$\{[\s\S]*?\}/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;/gi, ' ');
    for (const rx of bannedList) {
      const m = cleaned.match(rx);
      if (m) {
        throw new Error(`Jargon terlarang di ${fname}: ${rx.toString()} -> "${m[0]}"`);
      }
    }
  }
}
console.log('  ✓ Audit Anti-Jargon PBI 13 (inventory.js, shipments.js): 0 jargon terlarang');

// 3. End-to-End Live API Verification for AC 1, AC 2, AC 3
async function runLiveApiChecks() {
  const tmpDb = path.join(os.tmpdir(), `vaxchain_pbi13_e2e_${Date.now()}.sqlite`);
  process.env.VAXCHAIN_DB_PATH = tmpDb;
  process.env.NODE_ENV = 'test';

  const { db } = require('./backend/config/database');
  const { seedDatabase } = require('./backend/seeders/seed_initial_data');
  const { startBackendServer } = require('./backend/server');

  let server = null;
  try {
    seedDatabase({ reset: true });
    server = await startBackendServer(0);
    const port = server.address().port;
    const baseUrl = `http://localhost:${port}/api`;

    async function api(method, route, body, token) {
      const res = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      return { status: res.status, body: await res.json() };
    }

    const tokDinkes = (await api('POST', '/auth/login', { identifier: 'admin.dinkes@jatimprov.go.id', password: 'Password123!' })).body.data.token;
    const tokGudang = (await api('POST', '/auth/login', { identifier: 'gudang.surabaya@farmasi.id', password: 'Password123!' })).body.data.token;
    const tokPkm = (await api('POST', '/auth/login', { identifier: 'puskesmas.wonokromo@surabaya.go.id', password: 'Password123!' })).body.data.token;

    const req1 = await api('POST', '/requisitions', { urgency: 'mendesak', notes: 'Uji PBI 13 AC 1-3', items: [{ vaccine_id: 1, requested_doses: 100 }] }, tokPkm);
    const req2 = await api('POST', '/requisitions', { urgency: 'biasa', notes: 'Uji PBI 13 Unik', items: [{ vaccine_id: 2, requested_doses: 100 }] }, tokPkm);
    assert.equal(req1.status, 201);
    assert.equal(req2.status, 201);

    await api('PATCH', `/requisitions/${req1.body.data.id}/review`, { decision: 'approve' }, tokDinkes);
    await api('PATCH', `/requisitions/${req2.body.data.id}/review`, { decision: 'approve' }, tokDinkes);

    const b1 = await api('POST', '/cold-boxes', { box_code: 'BOX-13-A', label: 'Kotak 13A', box_category: 'transit_puskesmas' }, tokGudang);
    const b2 = await api('POST', '/cold-boxes', { box_code: 'BOX-13-B', label: 'Kotak 13B', box_category: 'transit_puskesmas' }, tokGudang);
    const p1 = (await api('POST', `/requisitions/${req1.body.data.id}/fefo-preview`, {}, tokDinkes)).body.data.plan_items[0].allocations[0];
    const p2 = (await api('POST', `/requisitions/${req2.body.data.id}/fefo-preview`, {}, tokDinkes)).body.data.plan_items[0].allocations[0];

    // AC 1: Cooling hold exceed check returns 422 ERR_COOLING_HOLD_EXCEEDED
    const exceedRes = await api('POST', `/requisitions/${req1.body.data.id}/pack-and-dispatch`, {
      box_allocations: [{ box_id: b1.body.data.id, items: [{ requisition_item_id: p1.requisition_item_id, batch_id: p1.batch_id, quantity_doses: 100 }] }],
      courier_name: 'Agus Setiawan',
      vehicle_plate: 'L 8821 AB',
      driver_phone: '081234560099',
      scheduled_departure_at: '2026-12-07 08:00',
      eta_date: '2026-12-12',
      cooling_hold_hours: 24,
      enforce_hold_limit: true
    }, tokDinkes);
    assert.equal(exceedRes.status, 422);
    assert.equal(exceedRes.body.error_code, 'ERR_COOLING_HOLD_EXCEEDED');
    console.log('  ✓ AC 1 Validasi melebihi batas ketahanan pendingin (422 ERR_COOLING_HOLD_EXCEEDED): OK');

    // AC 1 + AC 2 + AC 3: Valid multi-drop schedule dispatch
    const disp1 = await api('POST', `/requisitions/${req1.body.data.id}/pack-and-dispatch`, {
      box_allocations: [{ box_id: b1.body.data.id, items: [{ requisition_item_id: p1.requisition_item_id, batch_id: p1.batch_id, quantity_doses: 100 }] }],
      courier_name: 'Agus Setiawan',
      vehicle_plate: 'L 8821 AB',
      driver_phone: '081234560099',
      scheduled_departure_at: '2026-12-07 08:00',
      eta_date: '2026-12-08',
      cooling_hold_hours: 48,
      enforce_hold_limit: true,
      route_name: 'Rute Surabaya Pagi',
      route_stops: [
        { stop_order: 1, facility_id: 1, stop_label: 'Puskesmas Wonokromo' },
        { stop_order: 2, facility_id: 2, stop_label: 'Puskesmas Tambaksari' }
      ]
    }, tokDinkes);
    assert.equal(disp1.status, 201);

    const ship1Detail = await api('GET', `/shipments/${disp1.body.data.id}`, undefined, tokDinkes);
    assert.equal(ship1Detail.status, 200);
    assert.equal(ship1Detail.body.data.route_stops.length, 2);
    assert.equal(ship1Detail.body.data.route_stops[0].stop_order, 1);
    assert.equal(ship1Detail.body.data.route_stops[1].stop_order, 2);
    assert.equal(ship1Detail.body.data.cooling_hold_hours, 48);
    console.log('  ✓ AC 3 Multi-titik tujuan berurutan (2 stops) tersimpan & terhidrasi: OK');

    // Update route stop sequence via PATCH /api/shipments/:id/route-schedule (reorder stop 2 first, add stop 3)
    const updRoute = await api('PATCH', `/shipments/${disp1.body.data.id}/route-schedule`, {
      route_name: 'Rute Surabaya Revisi',
      eta_date: '2026-12-08',
      cooling_hold_hours: 72,
      route_stops: [
        { stop_order: 1, facility_id: 2, stop_label: 'Puskesmas Tambaksari' },
        { stop_order: 2, facility_id: 1, stop_label: 'Puskesmas Wonokromo' },
        { stop_order: 3, facility_id: 3, stop_label: 'Puskesmas Kepanjen' }
      ]
    }, tokDinkes);
    assert.equal(updRoute.status, 200);
    assert.equal(updRoute.body.data.route_stops.length, 3);
    assert.equal(updRoute.body.data.route_stops[0].facility_id, 2);
    assert.equal(updRoute.body.data.cooling_hold_hours, 72);
    console.log('  ✓ AC 3 Pembaruan urutan multi-titik (3 stops) via PATCH /route-schedule: OK');

    // AC 2 uniqueness check
    const disp2 = await api('POST', `/requisitions/${req2.body.data.id}/pack-and-dispatch`, {
      box_allocations: [{ box_id: b2.body.data.id, items: [{ requisition_item_id: p2.requisition_item_id, batch_id: p2.batch_id, quantity_doses: 100 }] }],
      courier_name: 'Agus Setiawan',
      vehicle_plate: 'L 8821 AB',
      driver_phone: '081234560099',
      scheduled_departure_at: '2026-12-07 09:00',
      eta_date: '2026-12-08',
      cooling_hold_hours: 48,
      enforce_hold_limit: true
    }, tokDinkes);
    assert.equal(disp2.status, 201);
    assert.notEqual(disp2.body.data.courier_name, disp1.body.data.courier_name);
    assert.notEqual(disp2.body.data.vehicle_plate, disp1.body.data.vehicle_plate);
    console.log('  ✓ AC 2 Penugasan pengantar & pelat kendaraan unik antar pengiriman: OK');
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    }
    try { db.close(); } catch (_) {}
    for (const ext of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + ext); } catch (_) {}
    }
  }
}

runLiveApiChecks()
  .then(() => {
    console.log('\n✅ SEMUA VERIFIKASI PBI 13 (AC 1, AC 2, AC 3 + ANTI-JARGON) BERHASIL!');
  })
  .catch((err) => {
    console.error('\n❌ VERIFIKASI PBI 13 GAGAL:', err);
    process.exit(1);
  });
