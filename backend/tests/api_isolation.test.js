const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Use isolated temp DB so automated test suite never corrupts developer's live DB
const testDbPath = path.join(os.tmpdir(), `vaxchain_api_test_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../seeders/seed_initial_data');
const { startBackendServer } = require('../server');
const { db } = require('../config/database');
const { SIMULATOR_API_KEY } = require('../middlewares/simulatorAuth');
const { getLocalTodayIso } = require('../services/boxService');

let baseUrl = '';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    failed += 1;
  }
}

async function api(method, urlPath, body = null, token = null, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
  });
  let json = null;
  try {
    json = await res.json();
  } catch (_) {}
  return { status: res.status, body: json };
}

async function login(email, password = 'Password123!') {
  const r = await api('POST', '/auth/login', { identifier: email, password });
  assert.equal(r.status, 200, `Login failed for ${email}: ${JSON.stringify(r.body)}`);
  return r.body;
}

function todayInJakarta() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - PRODUCTION BACKEND API & ISOLATION TEST SUITE');
  console.log('='.repeat(70));

  let server = null;

  try {
    seedDatabase({ reset: true });
    server = await startBackendServer(0);
    const port = server.address().port;
    baseUrl = `http://localhost:${port}/api`;
    // 1. Malformed JSON & Health
    await test('GET /api/health returns 200 and malformed JSON returns 400 ERR_INVALID_JSON', async () => {
      const h = await api('GET', '/health');
      assert.equal(h.status, 200);
      assert.equal(h.body.status, 'ok');

      const bad = await api('POST', '/auth/login', '{bad json');
      assert.equal(bad.status, 400);
      assert.equal(bad.body.error_code, 'ERR_INVALID_JSON');
    });

    // 2. Legacy kurir retired & 4-role check
    await test('Legacy kurir role is retired (only 4 roles exist, kurir login/register rejected)', async () => {
      const roles = db.prepare('SELECT role_name FROM roles').all().map((r) => r.role_name);
      assert.deepEqual(roles.sort(), ['dinkes', 'gudang', 'produsen', 'puskesmas']);

      const kurirLogin = await api('POST', '/auth/login', { identifier: 'kurir@logistik.id', password: 'Password123!' });
      assert.equal(kurirLogin.status, 401);

      const kurirReg = await api('POST', '/auth/register', {
        name: 'Kurir Tes',
        email: 'kurir.tes@test.id',
        role: 'kurir',
        region_id: 2,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(kurirReg.status, 400);
    });

    // 3. Multi-region account logins
    const tokens = {};
    await test('All 13 multi-region seed accounts authenticate cleanly via bcrypt', async () => {
      const accounts = [
        ['dinkes1', 'admin.dinkes@jatimprov.go.id', 'dinkes'],
        ['dinkes2', 'dinkes@vaxchain.go.id', 'dinkes'],
        ['dinkes3', 'admin@dinkes.go.id', 'dinkes'],
        ['gudangSby', 'gudang.surabaya@farmasi.id', 'gudang'],
        ['gudangSby2', 'gudang2.surabaya@farmasi.id', 'gudang'],
        ['gudangMlg', 'gudang.malang@farmasi.id', 'gudang'],
        ['gudangJbr', 'gudang.jember@farmasi.id', 'gudang'],
        ['pkmWnk', 'puskesmas.wonokromo@surabaya.go.id', 'puskesmas'],
        ['pkmTbs', 'puskesmas.tambaksari@surabaya.go.id', 'puskesmas'],
        ['pkmKpj', 'puskesmas.kepanjen@malang.go.id', 'puskesmas'],
        ['pkmAmb', 'puskesmas.ambulu@jember.go.id', 'puskesmas'],
        ['prodBio', 'supplychain@biofarma.co.id', 'produsen'],
        ['prodKf', 'supplychain@kimiafarma.co.id', 'produsen']
      ];
      for (const [key, email, expectedRole] of accounts) {
        const res = await login(email);
        assert.equal(res.user.role, expectedRole);
        tokens[key] = res.token;
      }
    });

    await test('Stock dashboard returns scoped warehouse/facility data and rejects cross-location access', async () => {
      const warehouseStock = await api(
        'GET',
        '/stock-dashboard?location_type=warehouse&location_id=1',
        null,
        tokens.gudangSby
      );
      assert.equal(warehouseStock.status, 200);
      assert.ok(warehouseStock.body.data.batches.every((batch) => batch.warehouse_id === 1));

      const otherWarehouse = await api(
        'GET',
        '/stock-dashboard?location_type=warehouse&location_id=2',
        null,
        tokens.gudangSby
      );
      assert.equal(otherWarehouse.status, 403);

      const facilityStock = await api(
        'GET',
        '/stock-dashboard?location_type=facility&location_id=1',
        null,
        tokens.pkmWnk
      );
      assert.equal(facilityStock.status, 200);
      assert.ok(facilityStock.body.data.batches.every((batch) => batch.facility_id === 1));

      const otherFacility = await api(
        'GET',
        '/stock-dashboard?location_type=facility&location_id=2',
        null,
        tokens.pkmWnk
      );
      assert.equal(otherFacility.status, 403);

      const provinceStock = await api(
        'GET',
        '/stock-dashboard?location_type=warehouse&location_id=all',
        null,
        tokens.dinkes1
      );
      assert.equal(provinceStock.status, 200);
      assert.ok(provinceStock.body.data.locations.some((location) => location.name === 'UPTD Gudang Farmasi Surabaya'));
      assert.ok(provinceStock.body.data.batches.length > 0);

      const producerStock = await api(
        'GET',
        '/stock-dashboard?location_type=warehouse&location_id=1',
        null,
        tokens.prodBio
      );
      assert.equal(producerStock.status, 403);
    });

    // 4. Registration & Admin Approval Entity Enforcement
    await test('Registration starts pending; Admin approval requires region + entity and enforces self-protection', async () => {
      const regEmail = `staf.baru.${Date.now()}@farmasi.id`;
      const regRes = await api('POST', '/auth/register', {
        name: 'Staf Baru Malang',
        email: regEmail,
        role: 'gudang',
        region_id: 3,
        requested_facility_note: 'Gudang Farmasi Malang',
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.body.data.status, 'pending');

      const pendingLogin = await api('POST', '/auth/login', { identifier: regEmail, password: 'Password123!' });
      assert.equal(pendingLogin.status, 403);

      // Non-admin blocked from /users
      const nonAdminUsers = await api('GET', '/users', null, tokens.gudangSby);
      assert.equal(nonAdminUsers.status, 403);

      const usersList = await api('GET', '/users?status=pending', null, tokens.dinkes1);
      assert.equal(usersList.status, 200);
      const pendingUser = usersList.body.data.find((u) => u.email === regEmail);
      assert.ok(pendingUser);

      // Approving gudang without warehouse_id fails 422
      const missingWh = await api('PATCH', `/users/${pendingUser.id}/approval`, {
        status: 'approved',
        region_id: 3
      }, tokens.dinkes1);
      assert.equal(missingWh.status, 422);

      // Self-deactivation blocked 422
      const meDinkes = await api('GET', '/auth/me', null, tokens.dinkes1);
      const selfReject = await api('PATCH', `/users/${meDinkes.body.user.id}/approval`, {
        status: 'inactive'
      }, tokens.dinkes1);
      assert.equal(selfReject.status, 422);

      // Proper approval with warehouse_id=2 (GF-MLG)
      const approveOk = await api('PATCH', `/users/${pendingUser.id}/approval`, {
        status: 'approved',
        region_id: 3,
        warehouse_id: 2
      }, tokens.dinkes1);
      assert.equal(approveOk.status, 200);

      const newLogin = await login(regEmail);
      assert.equal(newLogin.user.warehouse_id, 2);
    });

    // 5. Cross-Region / Cross-Entity IDOR Matrix
    await test('Cross-region & cross-entity IDOR isolation returns 403 and filters lists strictly', async () => {
      // Surabaya warehouse sees ONLY warehouse_id=1 batches; Malang batch ID returns 403
      const sbyBatches = await api('GET', '/batches', null, tokens.gudangSby);
      assert.equal(sbyBatches.status, 200);
      assert.ok(sbyBatches.body.data.every((b) => b.warehouse_id === 1));

      const mlgBatchRow = db.prepare('SELECT id FROM batches WHERE warehouse_id = 2 LIMIT 1').get();
      const idorBatch = await api('GET', `/batches/${mlgBatchRow.id}`, null, tokens.gudangSby);
      assert.equal(idorBatch.status, 403);

      // Surabaya warehouse cannot access Malang cold box (BOX-MLG-01)
      const mlgBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
      const idorBox = await api('GET', `/cold-boxes/${mlgBox.id}`, null, tokens.gudangSby);
      assert.equal(idorBox.status, 403);

      // Puskesmas Wonokromo (PKM-WNK) cannot see Tambaksari (PKM-TBS) or Kepanjen (PKM-KPJ) orders
      const wnkOrders = await api('GET', '/requisitions', null, tokens.pkmWnk);
      assert.equal(wnkOrders.status, 200);
      assert.ok(wnkOrders.body.data.every((r) => r.facility_id === 1));

      const tbsOrder = db.prepare('SELECT id FROM requisitions WHERE facility_id = 2 LIMIT 1').get();
      const idorReq = await api('GET', `/requisitions/${tbsOrder.id}`, null, tokens.pkmWnk);
      assert.equal(idorReq.status, 403);

      // Bio Farma cannot view or validate Kimia Farma PO
      const bioPos = await api('GET', '/purchase-orders', null, tokens.prodBio);
      assert.equal(bioPos.status, 200);
      assert.ok(bioPos.body.data.every((po) => po.manufacturer_id === 1));

      const kfPo = db.prepare('SELECT id FROM purchase_orders WHERE manufacturer_id = 2 LIMIT 1').get();
      const idorPoGet = await api('GET', `/purchase-orders/${kfPo.id}`, null, tokens.prodBio);
      assert.equal(idorPoGet.status, 403);
      const idorPoVal = await api('PATCH', `/purchase-orders/${kfPo.id}/validate`, {
        decision: 'accept',
        estimated_ready_date: '2026-12-15'
      }, tokens.prodBio);
      assert.equal(idorPoVal.status, 403);

      // Cold-box & simulator list isolation across roles
      const simBoxes = await api('GET', '/simulator/boxes', null, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      assert.equal(simBoxes.status, 200);
      assert.ok(simBoxes.body.data.length >= 6);

      const bioBoxes = await api('GET', '/cold-boxes', null, tokens.prodBio);
      assert.equal(bioBoxes.status, 200);
      assert.ok(bioBoxes.body.data.every((b) => b.manufacturer_id === 1));

      const kpjBoxes = await api('GET', '/cold-boxes', null, tokens.pkmKpj);
      assert.equal(kpjBoxes.status, 200);
      assert.ok(kpjBoxes.body.data.some((b) => b.box_code === 'BOX-MLG-01'));

      const wnkBoxes = await api('GET', '/cold-boxes', null, tokens.pkmWnk);
      assert.equal(wnkBoxes.status, 200);
      assert.equal(wnkBoxes.body.data.some((b) => b.box_code === 'BOX-MLG-01'), false);

      // Cross-box temperature logs blocked 403
      const sbyLogsOnMlg = await api('GET', `/temperature-logs?box_id=${mlgBox.id}`, null, tokens.gudangSby);
      assert.equal(sbyLogsOnMlg.status, 403);
    });

    // 6. Multi-Vaccine Cold Box & Temperature Compatibility Guard
    await test('Multi-vaccine packing succeeds for compatible (+2..+8°C) vaccines and rejects incompatible (-25..-15°C) with 422', async () => {
      const sbyBox2 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-02'").get();
      const bcgBatch = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-01'").get();
      const polBatch = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-POL-SBY-01'").get();
      const pfzBatch = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-PFZ-SBY-01'").get();

      const packOk = await api('POST', `/cold-boxes/${sbyBox2.id}/pack`, {
        items: [
          { batch_id: bcgBatch.id, quantity_doses: 100 },
          { batch_id: polBatch.id, quantity_doses: 200 }
        ]
      }, tokens.gudangSby);
      assert.equal(packOk.status, 200);
      assert.equal(packOk.body.data.items.length, 2);
      assert.equal(packOk.body.data.min_safe_temp_c, 2.0);
      assert.equal(packOk.body.data.max_safe_temp_c, 8.0);

      // Packing Comirnaty (-25..-15) into same +2..+8 box MUST return 422
      const packIncompat = await api('POST', `/cold-boxes/${sbyBox2.id}/pack`, {
        items: [{ batch_id: pfzBatch.id, quantity_doses: 60 }]
      }, tokens.gudangSby);
      assert.equal(packIncompat.status, 422);
      assert.equal(packIncompat.body.error_code, 'ERR_INCOMPATIBLE_VACCINE_TEMP');
    });

    // 7. FEFO Enforcement & E2E Puskesmas Order -> Dinkes Approve -> Gudang Pack & Dispatch -> Puskesmas BAST
    await test('FEFO order violation returns 422 ERR_FEFO_VIOLATION and valid FEFO pack-and-dispatch + BAST succeeds', async () => {
      // PKM-WNK places order
      const createOrd = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Tes alur pesanan puskesmas',
        items: [
          { vaccine_id: 1, requested_doses: 300 },
          { vaccine_id: 2, requested_doses: 400 }
        ]
      }, tokens.pkmWnk);
      assert.equal(createOrd.status, 201);
      const ordId = createOrd.body.data.id;
      const itemBcg = createOrd.body.data.items.find((i) => i.vaccine_id === 1);
      const itemPol = createOrd.body.data.items.find((i) => i.vaccine_id === 2);

      // Gudang cannot approve order -> 403
      const gudangApprove = await api('PATCH', `/requisitions/${ordId}/review`, { decision: 'approve' }, tokens.gudangSby);
      assert.equal(gudangApprove.status, 403);

      // Dinkes approves
      const dinkesApprove = await api('PATCH', `/requisitions/${ordId}/review`, { decision: 'approve' }, tokens.dinkes1);
      assert.equal(dinkesApprove.status, 200);
      assert.equal(dinkesApprove.body.data.status, 'disetujui_dinkes');

      // Create a fresh empty Surabaya box for dispatch
      const newBoxRes = await api('POST', '/cold-boxes', {
        box_code: 'BOX-SBY-TEST-99',
        label: 'Kotak Uji FEFO Surabaya',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(newBoxRes.status, 201);
      const testBoxId = newBoxRes.body.data.id;

      // Attempt FEFO violation: pick LOT-BCG-SBY-02 (exp 2026-12-20) while LOT-BCG-SBY-01 (exp 2026-08-15) still has stock!
      const bcgEarly = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-01'").get();
      const bcgLate = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-02'").get();
      const polEarly = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-POL-SBY-01'").get();

      const fefoViolation = await api('POST', `/requisitions/${ordId}/pack-and-dispatch`, {
        box_allocations: [
          {
            box_id: testBoxId,
            items: [
              { requisition_item_id: itemBcg.id, batch_id: bcgLate.id, quantity_doses: 300 },
              { requisition_item_id: itemPol.id, batch_id: polEarly.id, quantity_doses: 400 }
            ]
          }
        ],
        courier_name: 'Pengantar Uji',
        vehicle_plate: 'L 1111 AA',
        driver_phone: '08123456789',
        eta_date: getLocalTodayIso(2)
      }, tokens.gudangSby);
      assert.equal(fefoViolation.status, 422);
      assert.equal(fefoViolation.body.error_code, 'ERR_FEFO_VIOLATION');

      // Valid FEFO pack-and-dispatch (using earliest BCG & earliest Polio inside 1 box)
      const validDispatch = await api('POST', `/requisitions/${ordId}/pack-and-dispatch`, {
        box_allocations: [
          {
            box_id: testBoxId,
            items: [
              { requisition_item_id: itemBcg.id, batch_id: bcgEarly.id, quantity_doses: 300 },
              { requisition_item_id: itemPol.id, batch_id: polEarly.id, quantity_doses: 400 }
            ]
          }
        ],
        courier_name: 'Pengantar Uji',
        vehicle_plate: 'L 1111 AA',
        driver_phone: '08123456789',
        eta_date: getLocalTodayIso(2)
      }, tokens.gudangSby);
      assert.equal(validDispatch.status, 201);
      const shipId = validDispatch.body.data.id;

      // Cross-facility BAST attempt by Tambaksari (PKM-TBS) -> 403
      const tbsBast = await api('POST', `/shipments/${shipId}/bast`, {
        receiver_name: 'Salah Puskesmas',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5
      }, tokens.pkmTbs);
      assert.equal(tbsBast.status, 403);

      // Valid BAST by Wonokromo (PKM-WNK)
      const wnkBast = await api('POST', `/shipments/${shipId}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5,
        notes: 'Semua vaksin diterima baik.'
      }, tokens.pkmWnk);
      assert.equal(wnkBast.status, 201);
      assert.ok(wnkBast.body.data.bast.bast_number.startsWith('BAST-'));
    });

    await test('Puskesmas usage requires received facility stock and replaces same-day entries without double-counting', async () => {
      const date = todayInJakarta();
      const deniedList = await api('GET', `/facility-usage?date=${date}`, null, tokens.gudangSby);
      assert.equal(deniedList.status, 403);
      const deniedSave = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: 1,
        administered_doses: 1,
        wasted_doses: 0
      }, tokens.gudangSby);
      assert.equal(deniedSave.status, 403);

      const usageList = await api('GET', `/facility-usage?date=${date}`, null, tokens.pkmWnk);
      assert.equal(usageList.status, 200);
      const batch = usageList.body.data.batches.find((item) => item.received_doses > 1);
      assert.ok(batch, 'Expected a batch from a completed, full BAST for Wonokromo');

      const crossFacilitySave = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: batch.batch_id,
        administered_doses: 1,
        wasted_doses: 0
      }, tokens.pkmTbs);
      assert.equal(crossFacilitySave.status, 403);

      const futureDateSave = await api('POST', '/facility-usage', {
        immunization_date: '2999-12-31',
        batch_id: batch.batch_id,
        administered_doses: 1,
        wasted_doses: 0
      }, tokens.pkmWnk);
      assert.equal(futureDateSave.status, 400);

      const missingReason = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: batch.batch_id,
        administered_doses: 0,
        wasted_doses: 1
      }, tokens.pkmWnk);
      assert.equal(missingReason.status, 400);

      const created = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: batch.batch_id,
        administered_doses: 9,
        wasted_doses: 1,
        wastage_reason: 'vial_pecah'
      }, tokens.pkmWnk);
      assert.equal(created.status, 201);
      assert.equal(created.body.data.wastage_rate, 10);

      const syncedDashboardMid = await api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, tokens.pkmWnk);
      assert.equal(syncedDashboardMid.status, 200);
      const midBatchRow = syncedDashboardMid.body.data.batches.find((item) => item.id === batch.batch_id);
      assert.ok(midBatchRow, 'Facility stock dashboard must reflect received BAST batches');
      assert.equal(midBatchRow.quantity_doses, batch.received_doses - 10);

      const replaced = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: batch.batch_id,
        administered_doses: 1,
        wasted_doses: batch.received_doses - 1,
        wastage_reason: 'vial_pecah'
      }, tokens.pkmWnk);
      assert.equal(replaced.status, 200);
      assert.equal(replaced.body.data.total_opened_doses, batch.received_doses);
      assert.equal(
        replaced.body.data.wastage_rate,
        Number((((batch.received_doses - 1) / batch.received_doses) * 100).toFixed(2))
      );

      const overBalance = await api('POST', '/facility-usage', {
        immunization_date: date,
        batch_id: batch.batch_id,
        administered_doses: batch.received_doses + 1,
        wasted_doses: 0
      }, tokens.pkmWnk);
      assert.equal(overBalance.status, 422);

      const refreshed = await api('GET', `/facility-usage?date=${date}`, null, tokens.pkmWnk);
      const savedRecords = refreshed.body.data.records.filter((record) => record.batch_id === batch.batch_id);
      assert.equal(savedRecords.length, 1);
      assert.equal(savedRecords[0].total_opened_doses, batch.received_doses);
      assert.equal(
        refreshed.body.data.batches.find((item) => item.batch_id === batch.batch_id).available_doses,
        0
      );

      const syncedDashboardEnd = await api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, tokens.dinkes1);
      assert.equal(syncedDashboardEnd.status, 200);
      assert.equal(
        syncedDashboardEnd.body.data.batches.some((item) => item.id === batch.batch_id),
        false
      );
    });

    // 8. Simulator Breach, Targeted Notification Isolation & Quarantine Block
    await test('Simulator breach triggers targeted notifications (zero cross-region leakage) and quarantine locks batches', async () => {
      // Send +10.5°C to BOX-MLG-01 (in transit GF-MLG -> PKM-KPJ, containing BCG + MR)
      const mlgBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
      const simRes = await api(
        'POST',
        `/simulator/boxes/${mlgBox.id}/temperature`,
        { temperature_c: 10.5, note: 'Simulasi mesin pendingin mati' },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(simRes.status, 200);
      assert.equal(simRes.body.data.alarm_triggered, true);
      const alarmId = simRes.body.data.alarm.id;
      const snapshot = JSON.parse(simRes.body.data.alarm.contained_vaccines_json);
      assert.equal(snapshot.length, 2);

      // Malang gudang & Kepanjen puskesmas & Dinkes receive alarm notification; Surabaya gudang & Wonokromo do NOT!
      const dinkesNotifs = await api('GET', '/notifications', null, tokens.dinkes1);
      assert.ok(dinkesNotifs.body.data.some((n) => n.category === 'alarm_suhu' && n.reference_id === mlgBox.id));

      const mlgNotifs = await api('GET', '/notifications', null, tokens.gudangMlg);
      assert.ok(mlgNotifs.body.data.some((n) => n.category === 'alarm_suhu' && n.reference_id === mlgBox.id));

      const kpjNotifs = await api('GET', '/notifications', null, tokens.pkmKpj);
      assert.ok(kpjNotifs.body.data.some((n) => n.category === 'alarm_suhu' && n.reference_id === mlgBox.id));

      const sbyNotifs = await api('GET', '/notifications', null, tokens.gudangSby);
      assert.equal(sbyNotifs.body.data.some((n) => n.reference_id === mlgBox.id && n.category === 'alarm_suhu'), false);

      const wnkNotifs = await api('GET', '/notifications', null, tokens.pkmWnk);
      assert.equal(wnkNotifs.body.data.some((n) => n.reference_id === mlgBox.id && n.category === 'alarm_suhu'), false);

      // Cross-region acknowledge/quarantine attempt by Surabaya gudang -> 403
      const sbyAckMlg = await api('PATCH', `/alarms/${alarmId}/acknowledge`, {}, tokens.gudangSby);
      assert.equal(sbyAckMlg.status, 403);
      const sbyQuarMlg = await api('POST', `/alarms/${alarmId}/quarantine`, {
        cause: 'Tes',
        exposure_duration_text: '5 menit'
      }, tokens.gudangSby);
      assert.equal(sbyQuarMlg.status, 403);

      // Now trigger alarm on warehouse-stored box BOX-SBY-02 and quarantine it -> must lock its batches and block outbound pack!
      const sbyBox2 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-02'").get();
      const sbySim = await api(
        'POST',
        `/simulator/boxes/${sbyBox2.id}/temperature`,
        { temperature_c: 11.2, note: 'Pintu gudang terbuka' },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(sbySim.body.data.alarm_triggered, true);
      const sbyAlarmId = sbySim.body.data.alarm.id;

      const quarRes = await api('POST', `/alarms/${sbyAlarmId}/quarantine`, {
        cause: 'Pintu kotak terbuka',
        exposure_duration_text: '20 menit',
        resolution_notes: 'Dikarantina oleh petugas Surabaya'
      }, tokens.gudangSby);
      assert.equal(quarRes.status, 200);
      assert.ok(quarRes.body.data.locked_batch_ids.length >= 1);

      // Verify locked batch is blocked from packing into another box (422 ERR_QUARANTINED_BATCH_BLOCKED)
      const sbyBox3 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-03'").get();
      const lockedBatchId = quarRes.body.data.locked_batch_ids[0];
      const blockedPack = await api('POST', `/cold-boxes/${sbyBox3.id}/pack`, {
        items: [{ batch_id: lockedBatchId, quantity_doses: 50 }]
      }, tokens.gudangSby);
      assert.equal(blockedPack.status, 422);
      assert.equal(blockedPack.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');
    });

    // 9. Factory PO -> Produsen Accept & Dispatch -> Gudang Receive Flow
    await test('Dinkes PO -> Produsen Validate & Dispatch -> Gudang Receive activates batches cleanly', async () => {
      const poCreate = await api('POST', '/purchase-orders', {
        manufacturer_id: 1,
        target_warehouse_id: 1,
        notes: 'Pengadaan uji coba',
        items: [{ vaccine_id: 4, requested_doses: 1200 }]
      }, tokens.dinkes1);
      assert.equal(poCreate.status, 201);
      const poId = poCreate.body.data.id;

      const poAccept = await api('PATCH', `/purchase-orders/${poId}/validate`, {
        decision: 'accept',
        estimated_ready_date: getLocalTodayIso(2)
      }, tokens.prodBio);
      assert.equal(poAccept.status, 200);
      assert.equal(poAccept.body.data.status, 'diproses_pabrik');

      const mfgBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MFG-01'").get();
      const poDispatch = await api('POST', `/purchase-orders/${poId}/dispatch`, {
        box_id: mfgBox.id,
        delivery_note_number: `SJ-TEST-${Date.now()}`,
        courier_name: 'Truk Pendingin Bio Farma',
        vehicle_plate: 'D 7711 BF',
        driver_phone: '081111222333',
        eta_date: getLocalTodayIso(4),
        items: [
          {
            vaccine_id: 4,
            batch_code: `LOT-PNT-NEW-${Date.now()}`,
            expiry_date: '2027-12-15',
            quantity_doses: 1200
          }
        ]
      }, tokens.prodBio);
      assert.equal(poDispatch.status, 201);

      // Out-of-range arrival temp with 'baik_lengkap' rejected with 422
      const badTempRecv = await api('POST', `/purchase-orders/${poId}/receive`, {
        arrival_temp_c: 12.0,
        storage_location: 'Lemari Pendingin Utama 3',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(badTempRecv.status, 422);

      // Safe arrival temp activates batch into GF-SBY stock
      const goodRecv = await api('POST', `/purchase-orders/${poId}/receive`, {
        arrival_temp_c: 4.5,
        storage_location: 'Lemari Pendingin Utama 3',
        condition_status: 'baik_lengkap',
        notes: 'Suhu aman saat diterima'
      }, tokens.gudangSby);
      assert.equal(goodRecv.status, 201);
      assert.equal(goodRecv.body.data.quarantined, false);

      const newBatch = db.prepare('SELECT * FROM batches WHERE source_po_id = ?').get(poId);
      assert.equal(newBatch.status, 'tersedia');
      assert.equal(newBatch.available_quantity, 1200);
    });

    // 10. Input Validation & IDOR Hardening Edge Cases
    await test('Empty/null temperature inputs return 400 (never 0°C coercion) and foreign facility/batch IDOR returns 403', async () => {
      // Empty string temp on simulator -> 400
      const mlgBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
      const emptySimTemp = await api(
        'POST',
        `/simulator/boxes/${mlgBox.id}/temperature`,
        { temperature_c: '' },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(emptySimTemp.status, 400);

      const nullSimTemp = await api(
        'POST',
        `/simulator/boxes/${mlgBox.id}/temperature`,
        { temperature_c: null },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(nullSimTemp.status, 400);

      // Empty temp on inbound batch -> 400
      const emptyInbTemp = await api('POST', '/batches/inbound', {
        batch_code: 'LOT-EMPTY-TEMP-1',
        vaccine_id: 1,
        quantity: 100,
        expiry_date: '2027-05-01',
        arrival_temp_c: '',
        storage_location: 'Lemari 1'
      }, tokens.gudangSby);
      assert.equal(emptyInbTemp.status, 400);

      // Puskesmas trying to submit requisition with foreign facility_id -> 403
      const foreignOrder = await api('POST', '/requisitions', {
        facility_id: 2,
        urgency: 'biasa',
        items: [{ vaccine_id: 1, requested_doses: 100 }]
      }, tokens.pkmWnk);
      assert.equal(foreignOrder.status, 403);

      // Produsen trying to pack regional warehouse batch into manufacturer box -> 403
      const mfgBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MFG-01'").get();
      const sbyBatch = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-01'").get();
      const mfgPackWhBatch = await api('POST', `/cold-boxes/${mfgBox.id}/pack`, {
        items: [{ batch_id: sbyBatch.id, quantity_doses: 50 }]
      }, tokens.prodBio);
      assert.equal(mfgPackWhBatch.status, 403);

      const invalidReqDate = await api('POST', '/requisitions', {
        requester_name: 'Sri Wahyuni',
        requester_phone: '031-8281234',
        needed_date: '2027-02-31',
        warehouse_id: 1,
        items: [{
          vaccine_id: 1,
          requested_doses: 100,
          physical_stock_doses: 40,
          need_reason: 'Stok Menipis'
        }]
      }, tokens.pkmWnk);
      assert.equal(invalidReqDate.status, 400);

      const invalidReqPhone = await api('POST', '/requisitions', {
        requester_name: 'Sri Wahyuni',
        requester_phone: '+++++++++',
        needed_date: '2027-06-15',
        warehouse_id: 1,
        items: [{
          vaccine_id: 1,
          requested_doses: 100,
          physical_stock_doses: 40,
          need_reason: 'Stok Menipis'
        }]
      }, tokens.pkmWnk);
      assert.equal(invalidReqPhone.status, 400);

      const foreignReqWarehouse = await api('POST', '/requisitions', {
        requester_name: 'Sri Wahyuni',
        requester_phone: '031-8281234',
        needed_date: '2027-06-15',
        warehouse_id: 2,
        items: [{
          vaccine_id: 1,
          requested_doses: 100,
          physical_stock_doses: 40,
          need_reason: 'Stok Menipis'
        }]
      }, tokens.pkmWnk);
      assert.equal(foreignReqWarehouse.status, 400);

      // PBI 11 hardening regressions: null item, type coercion (empty/boolean/null), duplicate vaccine conflicts, & cart compatibility
      const nullItemReq = await api('POST', '/requisitions', {
        items: [null]
      }, tokens.pkmWnk);
      assert.equal(nullItemReq.status, 400);

      const basePbi11 = {
        requester_name: 'Sri Wahyuni',
        requester_phone: '031-8281234',
        needed_date: '2027-06-15',
        warehouse_id: 1,
        items: [{
          vaccine_id: 1,
          requested_doses: 100,
          physical_stock_doses: 40,
          need_reason: 'Stok Menipis'
        }]
      };

      for (const badStock of ['', false]) {
        const resBadStock = await api('POST', '/requisitions', {
          ...basePbi11,
          items: [{ vaccine_id: 1, requested_doses: 100, physical_stock_doses: badStock, need_reason: 'Stok Menipis' }]
        }, tokens.pkmWnk);
        assert.equal(resBadStock.status, 400, `physical_stock_doses=${JSON.stringify(badStock)} must return 400`);
      }

      for (const badWh of [null, '', false, true]) {
        const resBadWh = await api('POST', '/requisitions', {
          ...basePbi11,
          warehouse_id: badWh
        }, tokens.pkmWnk);
        assert.equal(resBadWh.status, 400, `warehouse_id=${JSON.stringify(badWh)} must return 400`);
      }

      for (const [field, badVal] of [['needed_date', ''], ['requester_name', ''], ['requester_phone', '']]) {
        const resEmptyField = await api('POST', '/requisitions', {
          ...basePbi11,
          [field]: badVal
        }, tokens.pkmWnk);
        assert.equal(resEmptyField.status, 400, `${field}='' must return 400`);
      }

      const dupConflictReason = await api('POST', '/requisitions', {
        ...basePbi11,
        items: [
          { vaccine_id: 1, requested_doses: 50, physical_stock_doses: 40, need_reason: 'Stok Menipis' },
          { vaccine_id: 1, requested_doses: 50, physical_stock_doses: 40, need_reason: 'Crash Program' }
        ]
      }, tokens.pkmWnk);
      assert.equal(dupConflictReason.status, 400);

      const dupConflictStock = await api('POST', '/requisitions', {
        ...basePbi11,
        items: [
          { vaccine_id: 1, requested_doses: 50, physical_stock_doses: 40, need_reason: 'Stok Menipis' },
          { vaccine_id: 1, requested_doses: 50, physical_stock_doses: 10, need_reason: 'Stok Menipis' }
        ]
      }, tokens.pkmWnk);
      assert.equal(dupConflictStock.status, 400);

      // Duplicate vaccine_id with consistent/omitted second row merges cleanly without losing PBI 11 values
      const dupConsistentMerge = await api('POST', '/requisitions', {
        ...basePbi11,
        items: [
          { vaccine_id: 1, requested_doses: 30, physical_stock_doses: 25, need_reason: 'Stok Menipis' },
          { vaccine_id: 1, requested_doses: 20 }
        ]
      }, tokens.pkmWnk);
      assert.equal(dupConsistentMerge.status, 201);
      assert.equal(dupConsistentMerge.body.data.items.length, 1);
      assert.equal(dupConsistentMerge.body.data.items[0].requested_doses, 50);
      assert.equal(dupConsistentMerge.body.data.items[0].physical_stock_doses, 25);
      assert.equal(dupConsistentMerge.body.data.items[0].need_reason, 'Stok Menipis');

      // Minimal cart payload without PBI 11 fields still succeeds 201
      const minimalCartReq = await api('POST', '/requisitions', {
        urgency: 'biasa',
        items: [{ vaccine_id: 1, requested_doses: 50 }]
      }, tokens.pkmWnk);
      assert.equal(minimalCartReq.status, 201);
      assert.equal(minimalCartReq.body.data.items[0].physical_stock_doses, 0);
      assert.equal(minimalCartReq.body.data.items[0].need_reason, 'Imunisasi Rutin');

      // Stationary warehouse fridge (penyimpanan_gudang) rejected from outbound pack-and-dispatch -> 422
      const reqOrd = await api('POST', '/requisitions', {
        urgency: 'biasa',
        requester_name: 'Sri Wahyuni',
        requester_phone: '031-8281234',
        needed_date: '2027-06-15',
        warehouse_id: 1,
        items: [{
          vaccine_id: 1,
          requested_doses: 100,
          physical_stock_doses: 40,
          need_reason: 'Stok Menipis'
        }]
      }, tokens.pkmWnk);
      assert.equal(reqOrd.status, 201);
      assert.equal(reqOrd.body.data.requester_name, 'Sri Wahyuni');
      assert.equal(reqOrd.body.data.needed_date, '2027-06-15');
      assert.equal(reqOrd.body.data.items[0].physical_stock_doses, 40);
      assert.equal(reqOrd.body.data.items[0].need_reason, 'Stok Menipis');
      const reqId = reqOrd.body.data.id;
      await api('PATCH', `/requisitions/${reqId}/review`, { decision: 'approve' }, tokens.dinkes1);
      const reqItemId = reqOrd.body.data.items[0].id;
      const fridgeBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-03'").get();
      const fridgeDisp = await api('POST', `/requisitions/${reqId}/pack-and-dispatch`, {
        box_allocations: [{ box_id: fridgeBox.id, items: [{ requisition_item_id: reqItemId, batch_id: sbyBatch.id, quantity_doses: 100 }] }],
        courier_name: 'Pengantar',
        vehicle_plate: 'L 1234 XX',
        driver_phone: '08123456',
        eta_date: getLocalTodayIso(2)
      }, tokens.gudangSby);
      assert.equal(fridgeDisp.status, 422);
    });

    // 11. Reused Cold Box Shipment Isolation & Open Alarm Auto-Resolution on BAST
    await test('Reused cold box never mixes items across shipments and BAST cleanly resolves open box alarms', async () => {
      // Reuse BOX-SBY-TEST-99 (delivered in test 7 for BCG+Polio) to ship ONLY Vaksin MR (vaccine_id=3)
      const reusedBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-TEST-99'").get();
      const mrOrd = await api('POST', '/requisitions', {
        urgency: 'biasa',
        items: [{ vaccine_id: 3, requested_doses: 150 }]
      }, tokens.pkmTbs);
      assert.equal(mrOrd.status, 201);
      const mrOrdId = mrOrd.body.data.id;
      const mrItemId = mrOrd.body.data.items[0].id;
      await api('PATCH', `/requisitions/${mrOrdId}/review`, { decision: 'approve' }, tokens.dinkes1);

      const mrBatch = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-MR-SBY-01'").get();
      const disp2 = await api('POST', `/requisitions/${mrOrdId}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: reusedBox.id,
          items: [{ requisition_item_id: mrItemId, batch_id: mrBatch.id, quantity_doses: 150 }]
        }],
        courier_name: 'Pengantar 2',
        vehicle_plate: 'L 2222 BB',
        driver_phone: '08123456700',
        eta_date: getLocalTodayIso(2)
      }, tokens.gudangSby);
      assert.equal(disp2.status, 201);
      const ship2Id = disp2.body.data.id;

      // Verify Shipment 2 ONLY contains 1 item (Vaksin MR), NOT old BCG+Polio from test 7!
      const ship2Detail = await api('GET', `/shipments/${ship2Id}`, null, tokens.pkmTbs);
      assert.equal(ship2Detail.status, 200);
      assert.equal(ship2Detail.body.data.boxes[0].items.length, 1);
      assert.equal(ship2Detail.body.data.boxes[0].items[0].vaccine_id, 3);

      // Trigger hot alarm on reusedBox while in transit, then complete safe BAST -> open alarm MUST resolve to selesai_normal
      const hotTrig = await api(
        'POST',
        `/simulator/boxes/${reusedBox.id}/temperature`,
        { temperature_c: 11.5 },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      const alarmId = hotTrig.body.data.alarm.id;

      const bast2 = await api('POST', `/shipments/${ship2Id}/bast`, {
        receiver_name: 'Nadia Kusuma',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5,
        notes: 'Sudah diperiksa aman'
      }, tokens.pkmTbs);
      assert.equal(bast2.status, 201);

      const alarmRow = db.prepare('SELECT status FROM temperature_alarms WHERE id = ?').get(alarmId);
      assert.equal(alarmRow.status, 'selesai_normal');

      // Attempting to acknowledge an already resolved alarm returns 422 (cannot reopen)
      const ackResolved = await api('PATCH', `/alarms/${alarmId}/acknowledge`, {}, tokens.pkmTbs);
      assert.equal(ackResolved.status, 422);
    });

    // 12. Mixed-Temp Factory PO (CoronaVac + Comirnaty) Multi-Box Dispatch & Receive
    await test('Mixed-temperature PO (CoronaVac +2..+8°C & Comirnaty -25..-15°C) splits across 2 boxes cleanly', async () => {
      const mixPo = await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        notes: 'Pengadaan campuran suhu normal dan beku',
        items: [
          { vaccine_id: 5, requested_doses: 500 },
          { vaccine_id: 6, requested_doses: 300 }
        ]
      }, tokens.dinkes1);
      assert.equal(mixPo.status, 201);
      const mixPoId = mixPo.body.data.id;

      await api('PATCH', `/purchase-orders/${mixPoId}/validate`, {
        decision: 'accept',
        estimated_ready_date: getLocalTodayIso(2)
      }, tokens.prodKf);

      const kfBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MFG-02'").get();
      // Packing both into 1 box must fail 422
      const singleBoxFail = await api('POST', `/purchase-orders/${mixPoId}/dispatch`, {
        box_id: kfBox.id,
        courier_name: 'Armada KF',
        vehicle_plate: 'B 1122 KF',
        driver_phone: '0812000111',
        eta_date: getLocalTodayIso(3),
        items: [
          { vaccine_id: 5, batch_code: `KF-COR-${Date.now()}`, expiry_date: '2027-06-01', quantity_doses: 500 },
          { vaccine_id: 6, batch_code: `KF-PFZ-${Date.now()}`, expiry_date: '2027-06-01', quantity_doses: 300 }
        ]
      }, tokens.prodKf);
      assert.equal(singleBoxFail.status, 422);
      assert.equal(singleBoxFail.body.error_code, 'ERR_INCOMPATIBLE_VACCINE_TEMP');

      // Splitting across 2 boxes succeeds 201
      const multiBoxOk = await api('POST', `/purchase-orders/${mixPoId}/dispatch`, {
        box_id: kfBox.id,
        courier_name: 'Armada KF',
        vehicle_plate: 'B 1122 KF',
        driver_phone: '0812000111',
        eta_date: getLocalTodayIso(3),
        items: [
          { vaccine_id: 5, batch_code: `KF-COR-OK-${Date.now()}`, expiry_date: '2027-06-01', quantity_doses: 500 },
          { vaccine_id: 6, batch_code: `KF-PFZ-OK-${Date.now()}`, expiry_date: '2027-06-01', quantity_doses: 300, box_code: `BOX-KF-FRZ-${Date.now().toString().slice(-3)}` }
        ]
      }, tokens.prodKf);
      assert.equal(multiBoxOk.status, 201);
      assert.equal(multiBoxOk.body.data.box_codes.length, 2);

      // Hydrated PO includes boxes with items[] and per-box safe ranges
      const mixPoDetail = await api('GET', `/purchase-orders/${mixPoId}`, null, tokens.gudangSby);
      assert.equal(mixPoDetail.status, 200);
      const poBoxes = mixPoDetail.body.data.shipment.boxes;
      assert.equal(poBoxes.length, 2);
      const normalPoBox = poBoxes.find((b) => b.min_safe_temp_c === 2.0);
      const frozenPoBox = poBoxes.find((b) => b.min_safe_temp_c === -25.0);
      assert.ok(normalPoBox && frozenPoBox, 'Must expose separate safe ranges per box');
      assert.ok(normalPoBox.items.length === 1 && frozenPoBox.items.length === 1);

      // Single arrival_temp_c cannot satisfy both disjoint boxes -> 422
      const singleTempPoRecvFail = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        arrival_temp_c: 4.5,
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(singleTempPoRecvFail.status, 422);

      // Empty box_temps value -> 400
      const emptyBoxTempFail = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        box_temps: [
          { box_id: normalPoBox.id, arrival_temp_c: 4.3 },
          { box_id: frozenPoBox.id, arrival_temp_c: '' }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(emptyBoxTempFail.status, 400);

      // Unknown box_id, duplicate box_id, invalid box_id, non-array box_temps, out-of-bounds temp -> 400
      const unknownPoBoxFail = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        box_temps: [
          { box_id: normalPoBox.id, arrival_temp_c: 4.3 },
          { box_id: frozenPoBox.id, arrival_temp_c: -20.5 },
          { box_id: 999999, arrival_temp_c: 4.0 }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(unknownPoBoxFail.status, 400);

      const dupPoBoxFail = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        box_temps: [
          { box_id: normalPoBox.id, arrival_temp_c: 4.3 },
          { box_id: normalPoBox.id, arrival_temp_c: 4.5 }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(dupPoBoxFail.status, 400);

      const invalidIdPoFail = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        box_temps: [
          { box_id: 'abc', arrival_temp_c: 4.3 },
          { box_id: frozenPoBox.id, arrival_temp_c: -20.5 }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(invalidIdPoFail.status, 400);

      const badArrivalAlongBoxTemps = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        arrival_temp_c: 'bukan-angka',
        box_temps: [
          { box_id: normalPoBox.id, arrival_temp_c: 4.3 },
          { box_id: frozenPoBox.id, arrival_temp_c: -20.5 }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap'
      }, tokens.gudangSby);
      assert.equal(badArrivalAlongBoxTemps.status, 400);

      // Per-box box_temps without arrival_temp_c succeeds 201 and saves accurate per-batch arrival_temp_c
      const multiBoxRecvOk = await api('POST', `/purchase-orders/${mixPoId}/receive`, {
        box_temps: [
          { box_id: normalPoBox.id, arrival_temp_c: 4.3 },
          { box_id: frozenPoBox.id, arrival_temp_c: -20.5 }
        ],
        storage_location: 'Lemari Pendingin Mix',
        condition_status: 'baik_lengkap',
        notes: 'Kotak suhu normal dan beku diterima sesuai standar.'
      }, tokens.gudangSby);
      assert.equal(multiBoxRecvOk.status, 201);
      assert.equal(multiBoxRecvOk.body.data.quarantined, false);
      assert.equal(multiBoxRecvOk.body.data.bast.box_temps.length, 2);

      const mixBatches = db.prepare('SELECT vaccine_id, arrival_temp_c, status FROM batches WHERE source_po_id = ?').all(mixPoId);
      const corBatch = mixBatches.find((b) => b.vaccine_id === 5);
      const pfzBatch = mixBatches.find((b) => b.vaccine_id === 6);
      assert.equal(corBatch.status, 'tersedia');
      assert.equal(pfzBatch.status, 'tersedia');
      assert.equal(corBatch.arrival_temp_c, 4.3);
      assert.equal(pfzBatch.arrival_temp_c, -20.5);
    });

    // 13. Mixed-Temp Puskesmas Multi-Box Pack & Dispatch + Per-Box BAST & Quarantine Notification (Zero NaN)
    await test('Mixed-temperature Puskesmas order packs across 2 boxes and BAST with box_temps handles normal & quarantine notifications without NaN', async () => {
      // Order 1: BCG (+2..+8) + Comirnaty (-25..-15) -> quarantine via box_temps without arrival_temp_c
      const mixOrd1 = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Pesanan campuran BCG dan Comirnaty 1',
        items: [
          { vaccine_id: 1, requested_doses: 100 },
          { vaccine_id: 6, requested_doses: 120 }
        ]
      }, tokens.pkmWnk);
      assert.equal(mixOrd1.status, 201);
      const ord1Id = mixOrd1.body.data.id;
      const itemBcg1 = mixOrd1.body.data.items.find((i) => i.vaccine_id === 1);
      const itemPfz1 = mixOrd1.body.data.items.find((i) => i.vaccine_id === 6);

      await api('PATCH', `/requisitions/${ord1Id}/review`, { decision: 'approve' }, tokens.dinkes1);

      const boxMixA = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-MIXA-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Mix Normal A',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      const boxMixB = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-MIXB-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Mix Beku B',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;

      const bcgBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 1 AND status = 'tersedia' AND available_quantity >= 100 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();
      const pfzBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 6 AND status = 'tersedia' AND available_quantity >= 120 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();

      const dispMix1 = await api('POST', `/requisitions/${ord1Id}/pack-and-dispatch`, {
        box_allocations: [
          { box_id: boxMixA.id, items: [{ requisition_item_id: itemBcg1.id, batch_id: bcgBatch.id, quantity_doses: 100 }] },
          { box_id: boxMixB.id, items: [{ requisition_item_id: itemPfz1.id, batch_id: pfzBatch.id, quantity_doses: 120 }] }
        ],
        courier_name: 'Armada Campuran',
        vehicle_plate: 'L 5500 MX',
        driver_phone: '081255005500',
        eta_date: '2026-12-20'
      }, tokens.gudangSby);
      assert.equal(dispMix1.status, 201);
      const ship1Id = dispMix1.body.data.id;

      // Frozen box current_temp_c must be initialized inside [-25, -15] (e.g. -20.0)
      const boxMixBRow = db.prepare('SELECT current_temp_c, min_safe_temp_c, max_safe_temp_c FROM cold_boxes WHERE id = ?').get(boxMixB.id);
      assert.equal(boxMixBRow.min_safe_temp_c, -25.0);
      assert.equal(boxMixBRow.max_safe_temp_c, -15.0);
      assert.ok(boxMixBRow.current_temp_c >= -25.0 && boxMixBRow.current_temp_c <= -15.0);

      // BAST with out-of-range frozen box (-5.0°C) & condition 'baik_lengkap' must return 422
      const badCondBast = await api('POST', `/shipments/${ship1Id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'baik_lengkap',
        box_temps: [
          { box_id: boxMixA.id, arrival_temp_c: 4.4 },
          { box_id: boxMixB.id, arrival_temp_c: -5.0 }
        ]
      }, tokens.pkmWnk);
      assert.equal(badCondBast.status, 422);

      // Unknown box_id, duplicate box_id, out-of-bounds temp on BAST -> 400
      const unknownBastBoxFail = await api('POST', `/shipments/${ship1Id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'suhu_bermasalah',
        box_temps: [
          { box_id: boxMixA.id, arrival_temp_c: 4.4 },
          { box_id: boxMixB.id, arrival_temp_c: -5.0 },
          { box_id: 999999, arrival_temp_c: 4.0 }
        ]
      }, tokens.pkmWnk);
      assert.equal(unknownBastBoxFail.status, 400);

      const dupBastBoxFail = await api('POST', `/shipments/${ship1Id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'suhu_bermasalah',
        box_temps: [
          { box_id: boxMixA.id, arrival_temp_c: 4.4 },
          { box_id: boxMixA.id, arrival_temp_c: 4.6 }
        ]
      }, tokens.pkmWnk);
      assert.equal(dupBastBoxFail.status, 400);

      const extremeTempBastFail = await api('POST', `/shipments/${ship1Id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'suhu_bermasalah',
        box_temps: [
          { box_id: boxMixA.id, arrival_temp_c: 4.4 },
          { box_id: boxMixB.id, arrival_temp_c: 999 }
        ]
      }, tokens.pkmWnk);
      assert.equal(extremeTempBastFail.status, 400);

      // Quarantine BAST with box_temps only (NO arrival_temp_c) -> must NOT interpolate NaN°C in notifications
      const quarBast = await api('POST', `/shipments/${ship1Id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'suhu_bermasalah',
        box_temps: [
          { box_id: boxMixA.id, arrival_temp_c: 4.4 },
          { box_id: boxMixB.id, arrival_temp_c: -5.0 }
        ],
        notes: 'Kotak beku tiba terlalu hangat (-5.0°C)'
      }, tokens.pkmWnk);
      assert.equal(quarBast.status, 201);
      assert.equal(quarBast.body.data.quarantined, true);
      assert.equal(quarBast.body.data.bast.arrival_temp_c, -5.0);

      // Safe boxMixA (+4.4°C) MUST NOT get a fabricated 'terlalu_panas' alarm when only boxMixB (-5.0°C) breached!
      const safeBoxAlarm = db.prepare('SELECT * FROM temperature_alarms WHERE box_id = ? AND shipment_id = ?').get(boxMixA.id, ship1Id);
      const badBoxAlarm = db.prepare('SELECT * FROM temperature_alarms WHERE box_id = ? AND shipment_id = ?').get(boxMixB.id, ship1Id);
      assert.equal(safeBoxAlarm, undefined, 'Safe boxMixA at +4.4°C must NOT have a fabricated temperature alarm');
      assert.ok(badBoxAlarm && badBoxAlarm.trigger_temp_c === -5.0 && badBoxAlarm.breach_type === 'terlalu_panas');

      const dinkesNotifsAfterQuar = await api('GET', '/notifications', null, tokens.dinkes1);
      const bastNotif = dinkesNotifsAfterQuar.body.data.find(
        (n) => n.reference_type === 'shipment' && n.reference_id === ship1Id && n.category === 'alarm_suhu'
      );
      assert.ok(bastNotif, 'Quarantine BAST must notify Dinkes');
      assert.equal(bastNotif.message.includes('NaN'), false, `Notification message must never contain NaN: ${bastNotif.message}`);
      assert.ok(bastNotif.message.includes('-5°C'), `Expected summaryTemp (-5°C) in notification message, got: ${bastNotif.message}`);

      // Order 2: Normal multi-box BAST using box_temps without arrival_temp_c
      const mixOrd2 = await api('POST', '/requisitions', {
        urgency: 'biasa',
        notes: 'Pesanan campuran BCG dan Comirnaty 2',
        items: [
          { vaccine_id: 1, requested_doses: 100 },
          { vaccine_id: 6, requested_doses: 120 }
        ]
      }, tokens.pkmWnk);
      const ord2Id = mixOrd2.body.data.id;
      const itemBcg2 = mixOrd2.body.data.items.find((i) => i.vaccine_id === 1);
      const itemPfz2 = mixOrd2.body.data.items.find((i) => i.vaccine_id === 6);
      await api('PATCH', `/requisitions/${ord2Id}/review`, { decision: 'approve' }, tokens.dinkes1);

      const boxMixC = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-MIXC-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Mix Normal C',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      const boxMixD = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-MIXD-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Mix Beku D',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;

      const bcgBatch2 = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 1 AND status = 'tersedia' AND available_quantity >= 100 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();
      const pfzBatch2 = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 6 AND status = 'tersedia' AND available_quantity >= 120 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();

      const dispMix2 = await api('POST', `/requisitions/${ord2Id}/pack-and-dispatch`, {
        box_allocations: [
          { box_id: boxMixC.id, items: [{ requisition_item_id: itemBcg2.id, batch_id: bcgBatch2.id, quantity_doses: 100 }] },
          { box_id: boxMixD.id, items: [{ requisition_item_id: itemPfz2.id, batch_id: pfzBatch2.id, quantity_doses: 120 }] }
        ],
        courier_name: 'Armada Campuran 2',
        vehicle_plate: 'L 5501 MX',
        driver_phone: '081255005501',
        eta_date: '2026-12-21'
      }, tokens.gudangSby);
      assert.equal(dispMix2.status, 201);

      const okBast2 = await api('POST', `/shipments/${dispMix2.body.data.id}/bast`, {
        receiver_name: 'Sri Wahyuni',
        condition_status: 'baik_lengkap',
        box_temps: [
          { box_id: boxMixC.id, arrival_temp_c: 4.1 },
          { box_id: boxMixD.id, arrival_temp_c: -20.2 }
        ],
        notes: 'Kedua kotak tiba pada suhu aman masing-masing'
      }, tokens.pkmWnk);
      assert.equal(okBast2.status, 201);
      assert.equal(okBast2.body.data.quarantined, false);

      // Hydrated shipment GET /api/shipments/:id preserves per-box BAST arrival temps for BAST reprint & empties boxes to standby temp
      const hydratedShip2 = await api('GET', `/shipments/${dispMix2.body.data.id}`, null, tokens.pkmWnk);
      assert.equal(hydratedShip2.status, 200);
      assert.equal(hydratedShip2.body.data.bast.box_temps.length, 2);
      const tC = hydratedShip2.body.data.bast.box_temps.find((bt) => bt.box_id === boxMixC.id);
      const tD = hydratedShip2.body.data.bast.box_temps.find((bt) => bt.box_id === boxMixD.id);
      assert.equal(tC.arrival_temp_c, 4.1);
      assert.equal(tD.arrival_temp_c, -20.2);

      // Emptied frozen boxMixD must reset to standby temp 4.5°C on 2..8°C range (never trigger false cold alarm!)
      const resetMixD = db.prepare('SELECT current_temp_c, min_safe_temp_c, max_safe_temp_c, health_status FROM cold_boxes WHERE id = ?').get(boxMixD.id);
      assert.equal(resetMixD.current_temp_c, 4.5);
      assert.equal(resetMixD.min_safe_temp_c, 2.0);
      assert.equal(resetMixD.max_safe_temp_c, 8.0);
      assert.equal(resetMixD.health_status, 'normal');
    });

    // 14. Quarantined Box Simulator Reporting, Safe Range Preservation & Recipient Accuracy
    await test('Quarantined frozen box preserves -25..-15°C safe range, returns empty notified_recipients, and distinguishes breach vs safe messages', async () => {
      const frzBox = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-FRZQ-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Beku Karantina Uji',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      const pfzBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 6 AND status = 'tersedia' AND available_quantity >= 60 LIMIT 1").get();
      await api('POST', `/cold-boxes/${frzBox.id}/pack`, {
        items: [{ batch_id: pfzBatch.id, quantity_doses: 60 }]
      }, tokens.gudangSby);

      // Normal reading on healthy box returns notified_recipients = []
      const safeRead = await api(
        'POST',
        `/simulator/boxes/${frzBox.id}/temperature`,
        { temperature_c: -20.0 },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(safeRead.status, 200);
      assert.equal(safeRead.body.data.alarm_triggered, false);
      assert.equal(safeRead.body.data.is_breach, false);
      assert.deepEqual(safeRead.body.data.notified_recipients, []);

      // Breach reading triggers alarm and returns notified_recipients
      const breachRead = await api(
        'POST',
        `/simulator/boxes/${frzBox.id}/temperature`,
        { temperature_c: -5.0 },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(breachRead.status, 200);
      assert.equal(breachRead.body.data.alarm_triggered, true);
      assert.equal(breachRead.body.data.is_breach, true);
      assert.ok(breachRead.body.data.notified_recipients.length > 0);

      // Quarantine the box
      const qRes = await api('POST', `/alarms/${breachRead.body.data.alarm.id}/quarantine`, {
        cause: 'Tes karantina beku',
        exposure_duration_text: '10 menit'
      }, tokens.gudangSby);
      assert.equal(qRes.status, 200);
      const biRow = db.prepare('SELECT unpacked_at FROM box_items WHERE box_id = ? ORDER BY id DESC LIMIT 1').get(frzBox.id);
      assert.ok(biRow.unpacked_at, 'box_items.unpacked_at must be populated upon quarantine');

      // Send -20.0°C (safe for Comirnaty) to quarantined box -> MUST keep -25..-15°C, NOT overwrite to 2..8°C!
      const quarSafe = await api(
        'POST',
        `/simulator/boxes/${frzBox.id}/temperature`,
        { temperature_c: -20.0 },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(quarSafe.status, 200);
      assert.equal(quarSafe.body.data.alarm_triggered, false);
      assert.equal(quarSafe.body.data.is_breach, false);
      assert.equal(quarSafe.body.data.box_quarantined, true);
      assert.deepEqual(quarSafe.body.data.notified_recipients, []);
      assert.equal(quarSafe.body.data.box.min_safe_temp_c, -25.0);
      assert.equal(quarSafe.body.data.box.max_safe_temp_c, -15.0);
      assert.equal(quarSafe.body.message.includes('Suhu aman'), false);
      assert.ok(quarSafe.body.message.includes('tetap dikarantina'));

      // Send +12.0°C (breach) to quarantined box -> is_breach=true, alarm_triggered=false, notified_recipients=[]
      const quarBreach = await api(
        'POST',
        `/simulator/boxes/${frzBox.id}/temperature`,
        { temperature_c: 12.0 },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(quarBreach.status, 200);
      assert.equal(quarBreach.body.data.alarm_triggered, false);
      assert.equal(quarBreach.body.data.is_breach, true);
      assert.equal(quarBreach.body.data.box_quarantined, true);
      assert.deepEqual(quarBreach.body.data.notified_recipients, []);
      assert.equal(quarBreach.body.message.includes('Suhu aman'), false);
      assert.ok(quarBreach.body.message.includes('di luar batas aman'));
    });

    // 15. Danger Box Block & Filled-Box Exclusion in Requisition Packing
    await test('Filled boxes (BOX-SBY-01) and bahaya boxes are excluded/blocked from packing and dispatch', async () => {
      // Create & approve requisition in Surabaya
      const ord = (await api('POST', '/requisitions', {
        urgency: 'biasa',
        items: [{ vaccine_id: 1, requested_doses: 50 }]
      }, tokens.pkmWnk)).body.data;
      await api('PATCH', `/requisitions/${ord.id}/review`, { decision: 'approve' }, tokens.dinkes1);

      const preview = await api('POST', `/requisitions/${ord.id}/fefo-preview`, {}, tokens.gudangSby);
      assert.equal(preview.status, 200);
      assert.equal(
        preview.body.data.available_boxes.some((b) => b.box_code === 'BOX-SBY-01'),
        false,
        'Filled BOX-SBY-01 must be excluded from fefo-preview available_boxes'
      );
      assert.ok(
        preview.body.data.available_boxes.some((b) => b.box_code === 'BOX-SBY-04'),
        'Empty seeded BOX-SBY-04 must be available in fefo-preview'
      );

      // Direct attempt to dispatch using filled BOX-SBY-01 -> 422
      const sbyBox1 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-01'").get();
      const bcgBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 1 AND status = 'tersedia' AND available_quantity >= 50 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();
      const filledFail = await api('POST', `/requisitions/${ord.id}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: sbyBox1.id,
          items: [{ requisition_item_id: ord.items[0].id, batch_id: bcgBatch.id, quantity_doses: 50 }]
        }],
        courier_name: 'Pengantar',
        vehicle_plate: 'L 9999 XX',
        driver_phone: '08123456',
        eta_date: '2026-12-22'
      }, tokens.gudangSby);
      assert.equal(filledFail.status, 422);

      // Put BOX-SBY-04 into bahaya -> blocked from packColdBox & packAndDispatch
      const sbyBox4 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-04'").get();
      await api('POST', `/simulator/boxes/${sbyBox4.id}/temperature`, { temperature_c: 13.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });

      const bahayaPack = await api('POST', `/cold-boxes/${sbyBox4.id}/pack`, {
        items: [{ batch_id: bcgBatch.id, quantity_doses: 50 }]
      }, tokens.gudangSby);
      assert.equal(bahayaPack.status, 422);

      const bahayaDisp = await api('POST', `/requisitions/${ord.id}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: sbyBox4.id,
          items: [{ requisition_item_id: ord.items[0].id, batch_id: bcgBatch.id, quantity_doses: 50 }]
        }],
        courier_name: 'Pengantar',
        vehicle_plate: 'L 9999 XX',
        driver_phone: '08123456',
        eta_date: '2026-12-22'
      }, tokens.gudangSby);
      assert.equal(bahayaDisp.status, 422);

      // Restore BOX-SBY-04 temperature to safe -> becomes normal and dispatches cleanly
      await api('POST', `/simulator/boxes/${sbyBox4.id}/temperature`, { temperature_c: 4.3 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      const okDisp = await api('POST', `/requisitions/${ord.id}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: sbyBox4.id,
          items: [{ requisition_item_id: ord.items[0].id, batch_id: bcgBatch.id, quantity_doses: 50 }]
        }],
        courier_name: 'Pengantar',
        vehicle_plate: 'L 9999 XX',
        driver_phone: '08123456',
        eta_date: '2026-12-22'
      }, tokens.gudangSby);
      assert.equal(okDisp.status, 201);
    });

    // 16. Mid-Transit Multi-Box Quarantine Consistency & Quarantine Release Endpoints (Dinkes + Gudang)
    await test('Mid-transit multi-box quarantine frees healthy siblings, updates PO status, and release-quarantine/resolve-quarantine enforce RBAC & scope', async () => {
      // Ensure LOT-BCG-SBY-01 is available if still locked from earlier test, or pick any available Surabaya batch
      const lotQuar = db.prepare("SELECT id, available_quantity FROM batches WHERE batch_code = 'LOT-QUAR-SBY-01'").get();
      assert.ok(lotQuar);

      // Puskesmas and Produsen cannot resolve batch quarantine -> 403
      const pkmResolveBatch = await api('POST', `/batches/${lotQuar.id}/resolve-quarantine`, { action: 'restore' }, tokens.pkmWnk);
      assert.equal(pkmResolveBatch.status, 403);
      const prodResolveBatch = await api('POST', `/batches/${lotQuar.id}/resolve-quarantine`, { action: 'restore' }, tokens.prodBio);
      assert.equal(prodResolveBatch.status, 403);
      // Cross-warehouse Gudang Malang cannot resolve Surabaya batch -> 403
      const mlgResolveSbyBatch = await api('POST', `/batches/${lotQuar.id}/resolve-quarantine`, { action: 'restore' }, tokens.gudangMlg);
      assert.equal(mlgResolveSbyBatch.status, 403);

      // Gudang Surabaya CAN restore LOT-QUAR-SBY-01 cleanly
      const sbyRestoreBatch = await api('POST', `/batches/${lotQuar.id}/resolve-quarantine`, {
        action: 'restore',
        storage_location: 'Lemari Pendingin Utama 3',
        notes: 'Lulus uji stabilitas'
      }, tokens.gudangSby);
      assert.equal(sbyRestoreBatch.status, 200);
      assert.equal(sbyRestoreBatch.body.data.status, 'tersedia');
      assert.equal(sbyRestoreBatch.body.data.storage_location, 'Lemari Pendingin Utama 3');

      // Multi-box factory PO mid-transit quarantine
      const poMid = (await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        notes: 'Uji karantina tengah perjalanan multi-kotak',
        items: [
          { vaccine_id: 5, requested_doses: 200 },
          { vaccine_id: 6, requested_doses: 120 }
        ]
      }, tokens.dinkes1)).body.data;
      await api('PATCH', `/purchase-orders/${poMid.id}/validate`, {
        decision: 'accept',
        estimated_ready_date: '2026-12-20'
      }, tokens.prodKf);

      const mfgBoxA = (await api('POST', '/cold-boxes', {
        box_code: `BOX-MFG-MIDA-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Pabrik A',
        box_category: 'transit_pabrik'
      }, tokens.prodKf)).body.data;
      const mfgBoxB = (await api('POST', '/cold-boxes', {
        box_code: `BOX-MFG-MIDB-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Pabrik B',
        box_category: 'transit_pabrik'
      }, tokens.prodKf)).body.data;

      const poMidDisp = await api('POST', `/purchase-orders/${poMid.id}/dispatch`, {
        box_id: mfgBoxA.id,
        courier_name: 'Armada Mid',
        vehicle_plate: 'B 4455 MD',
        driver_phone: '08124455',
        eta_date: '2026-12-25',
        items: [
          { vaccine_id: 5, batch_code: `KF-MID-COR-${Date.now()}`, expiry_date: '2027-08-01', quantity_doses: 200 },
          { vaccine_id: 6, batch_code: `KF-MID-PFZ-${Date.now()}`, expiry_date: '2027-08-01', quantity_doses: 120, box_id: mfgBoxB.id }
        ]
      }, tokens.prodKf);
      assert.equal(poMidDisp.status, 201);

      // Breach ONLY mfgBoxB (frozen box) mid-transit and quarantine it
      const midBreach = await api('POST', `/simulator/boxes/${mfgBoxB.id}/temperature`, { temperature_c: -2.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      assert.equal(midBreach.body.data.alarm_triggered, true);
      const midQuar = await api('POST', `/alarms/${midBreach.body.data.alarm.id}/quarantine`, {
        cause: 'Gangguan pendingin beku',
        exposure_duration_text: '15 menit'
      }, tokens.gudangSby);
      assert.equal(midQuar.status, 200);

      // PO status must now be 'terkarantina' (NOT stuck in 'dalam_perjalanan'), healthy sibling mfgBoxA must return to manufacturer normal
      const poAfterMid = db.prepare('SELECT status FROM purchase_orders WHERE id = ?').get(poMid.id);
      assert.equal(poAfterMid.status, 'terkarantina');
      const sibMfgA = db.prepare('SELECT custody_type, health_status, active_shipment_id FROM cold_boxes WHERE id = ?').get(mfgBoxA.id);
      assert.equal(sibMfgA.custody_type, 'manufacturer');
      assert.equal(sibMfgA.health_status, 'normal');
      assert.equal(sibMfgA.active_shipment_id, null);

      // Produsen Kimia Farma must receive quarantine notification
      const kfNotifs = await api('GET', '/notifications', null, tokens.prodKf);
      assert.ok(kfNotifs.body.data.some((n) => n.reference_type === 'cold_box' && n.reference_id === mfgBoxB.id && n.title.includes('Dikarantina')));

      // Release quarantined mfgBoxB via Dinkes: restore_items fails 422 while temp is -2.0°C (outside -25..-15), dispose_items succeeds 200
      const restoreTooHot = await api('POST', `/cold-boxes/${mfgBoxB.id}/release-quarantine`, { action: 'restore_items' }, tokens.dinkes1);
      assert.equal(restoreTooHot.status, 422);

      const disposeMfgB = await api('POST', `/cold-boxes/${mfgBoxB.id}/release-quarantine`, {
        action: 'dispose_items',
        notes: 'Dimusnahkan setelah pemeriksaan'
      }, tokens.dinkes1);
      assert.equal(disposeMfgB.status, 200);
      assert.equal(disposeMfgB.body.data.health_status, 'normal');
      assert.equal(disposeMfgB.body.data.current_temp_c, 4.2);
      assert.equal(disposeMfgB.body.data.custody_type, 'manufacturer');

      // Also verify warehouse/in-transit box release-quarantine: BOX-MLG-01 (quarantined in Test 8? Let's ensure a Malang box is quarantined and test RBAC)
      const mlgBox2 = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-02'").get();
      const mlgBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 2 AND status = 'tersedia' AND available_quantity >= 50 LIMIT 1").get();
      await api('POST', `/cold-boxes/${mlgBox2.id}/pack`, { items: [{ batch_id: mlgBatch.id, quantity_doses: 50 }] }, tokens.gudangMlg);
      const mlgSim = await api('POST', `/simulator/boxes/${mlgBox2.id}/temperature`, { temperature_c: 11.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      await api('POST', `/alarms/${mlgSim.body.data.alarm.id}/quarantine`, { cause: 'Uji rilis', exposure_duration_text: '5 menit' }, tokens.gudangMlg);

      // Surabaya gudang CANNOT release Malang box -> 403
      const sbyRelMlg = await api('POST', `/cold-boxes/${mlgBox2.id}/release-quarantine`, { action: 'dispose_items' }, tokens.gudangSby);
      assert.equal(sbyRelMlg.status, 403);
      // Puskesmas CANNOT release box -> 403
      const pkmRelMlg = await api('POST', `/cold-boxes/${mlgBox2.id}/release-quarantine`, { action: 'dispose_items' }, tokens.pkmKpj);
      assert.equal(pkmRelMlg.status, 403);

      // Bring mlgBox2 temp back to 4.5°C and let gudangMlg restore_items -> succeeds 200!
      await api('POST', `/simulator/boxes/${mlgBox2.id}/temperature`, { temperature_c: 4.5 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      const mlgRestore = await api('POST', `/cold-boxes/${mlgBox2.id}/release-quarantine`, {
        action: 'restore_items',
        notes: 'Suhu kembali aman dan lulus inspeksi fisik'
      }, tokens.gudangMlg);
      assert.equal(mlgRestore.status, 200);
      assert.equal(mlgRestore.body.data.health_status, 'normal');
      assert.equal(mlgRestore.body.data.items.length, 1);

      // Dispose a quarantined batch via Dinkes -> status becomes 'rusak', available_quantity = 0
      const targetBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND status = 'tersedia' AND available_quantity >= 100 LIMIT 1").get();
      const sbyBoxTest = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-DISPB-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Uji Musnah Batch',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      await api('POST', `/cold-boxes/${sbyBoxTest.id}/pack`, { items: [{ batch_id: targetBatch.id, quantity_doses: 50 }] }, tokens.gudangSby);
      const dispSim = await api('POST', `/simulator/boxes/${sbyBoxTest.id}/temperature`, { temperature_c: 14.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      await api('POST', `/alarms/${dispSim.body.data.alarm.id}/quarantine`, { cause: 'Uji musnah', exposure_duration_text: '30 menit' }, tokens.dinkes1);
      await api('POST', `/cold-boxes/${sbyBoxTest.id}/release-quarantine`, { action: 'dispose_items' }, tokens.gudangSby);
      const disposeBatch = await api('POST', `/batches/${targetBatch.id}/resolve-quarantine`, {
        action: 'dispose',
        notes: 'Batch rusak karena paparan suhu lama'
      }, tokens.dinkes1);
      assert.equal(disposeBatch.status, 200);
      assert.equal(disposeBatch.body.data.status, 'rusak');
      assert.equal(disposeBatch.body.data.available_quantity, 0);

      // Multi-box gudang_ke_puskesmas mid-transit quarantine frees healthy sibling and restores its stock
      const pkmMixOrd = (await api('POST', '/requisitions', {
        urgency: 'mendesak',
        items: [
          { vaccine_id: 1, requested_doses: 80 },
          { vaccine_id: 6, requested_doses: 60 }
        ]
      }, tokens.pkmWnk)).body.data;
      await api('PATCH', `/requisitions/${pkmMixOrd.id}/review`, { decision: 'approve' }, tokens.dinkes1);
      const pkmItemBcg = pkmMixOrd.items.find((i) => i.vaccine_id === 1);
      const pkmItemPfz = pkmMixOrd.items.find((i) => i.vaccine_id === 6);

      const sbyBoxHealthy = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-GKH-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Sehat Gudang->PKM',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      const sbyBoxSpoiled = (await api('POST', '/cold-boxes', {
        box_code: `BOX-SBY-GKS-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Rusak Gudang->PKM',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;

      // Ensure clean available BCG & Comirnaty batches exist for the multi-box gudang_ke_puskesmas test
      const bcgInbound = await api('POST', '/batches/inbound', {
        batch_code: `LOT-BCG-SIB-${Date.now()}`,
        vaccine_id: 1,
        quantity: 200,
        expiry_date: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
        arrival_temp_c: 4.2,
        storage_location: 'Lemari Sejuk Uji'
      }, tokens.gudangSby);
      assert.equal(bcgInbound.status, 201);

      const pfzInbound = await api('POST', '/batches/inbound', {
        batch_code: `LOT-PFZ-SIB-${Date.now()}`,
        vaccine_id: 6,
        quantity: 200,
        expiry_date: '2027-10-01',
        arrival_temp_c: -20.0,
        storage_location: 'Lemari Beku Uji'
      }, tokens.gudangSby);
      assert.equal(pfzInbound.status, 201);

      const bcgSibBatch = db.prepare("SELECT id, available_quantity FROM batches WHERE warehouse_id = 1 AND vaccine_id = 1 AND status = 'tersedia' AND available_quantity >= 80 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();
      const pfzSibBatch = db.prepare("SELECT id FROM batches WHERE warehouse_id = 1 AND vaccine_id = 6 AND status = 'tersedia' AND available_quantity >= 60 ORDER BY expiry_date ASC, id ASC LIMIT 1").get();
      assert.ok(bcgSibBatch && pfzSibBatch);
      const bcgQtyBefore = bcgSibBatch.available_quantity;

      const gkDisp = await api('POST', `/requisitions/${pkmMixOrd.id}/pack-and-dispatch`, {
        box_allocations: [
          { box_id: sbyBoxHealthy.id, items: [{ requisition_item_id: pkmItemBcg.id, batch_id: bcgSibBatch.id, quantity_doses: 80 }] },
          { box_id: sbyBoxSpoiled.id, items: [{ requisition_item_id: pkmItemPfz.id, batch_id: pfzSibBatch.id, quantity_doses: 60 }] }
        ],
        courier_name: 'Armada Multi PKM',
        vehicle_plate: 'L 7788 MK',
        driver_phone: '08127788',
        eta_date: '2026-12-26'
      }, tokens.gudangSby);
      assert.equal(gkDisp.status, 201);

      const gkBreach = await api('POST', `/simulator/boxes/${sbyBoxSpoiled.id}/temperature`, { temperature_c: -4.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      const gkQuar = await api('POST', `/alarms/${gkBreach.body.data.alarm.id}/quarantine`, {
        cause: 'Suhu beku naik saat transit',
        exposure_duration_text: '20 menit'
      }, tokens.gudangSby);
      assert.equal(gkQuar.status, 200);

      // Healthy sibling sbyBoxHealthy must return to warehouse normal, and bcgSibBatch stock (+80) must be restored!
      const healthyAfter = db.prepare('SELECT custody_type, health_status, facility_id, active_shipment_id FROM cold_boxes WHERE id = ?').get(sbyBoxHealthy.id);
      assert.equal(healthyAfter.custody_type, 'warehouse');
      assert.equal(healthyAfter.health_status, 'normal');
      assert.equal(healthyAfter.facility_id, null);
      assert.equal(healthyAfter.active_shipment_id, null);

      const bcgQtyAfter = db.prepare('SELECT available_quantity FROM batches WHERE id = ?').get(bcgSibBatch.id).available_quantity;
      assert.equal(bcgQtyAfter, bcgQtyBefore);
    });

    // 17. Deep Quarantine Release Edge Cases: In-Transit Puskesmas Restore Unpacks & Frees Box, Batch Dispose Guard While Box Quarantined, Sibling PoBatches Locked IDs, & Requisition BAST Arrival Temp
    await test('In-transit Puskesmas restore_items returns doses & frees box, batch dispose blocked while box quarantined, and requisition preserves BAST arrival_temp_c', async () => {
      // A. BOX-MLG-01 was put into bahaya in Test 8 -> quarantine it via Gudang Malang, then bring temp back to 4.5°C and call restore_items!
      const mlgBox1Row = db.prepare("SELECT id, health_status FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
      assert.equal(mlgBox1Row.health_status, 'bahaya');
      const mlgAlarm = db.prepare("SELECT id FROM temperature_alarms WHERE box_id = ? AND status IN ('aktif', 'diketahui') ORDER BY id DESC LIMIT 1").get(mlgBox1Row.id);
      assert.ok(mlgAlarm);
      const quarMlg1 = await api('POST', `/alarms/${mlgAlarm.id}/quarantine`, {
        cause: 'Suhu tinggi saat transit Malang',
        exposure_duration_text: '10 menit'
      }, tokens.gudangMlg);
      assert.equal(quarMlg1.status, 200);
      const mlgBox1 = db.prepare("SELECT id, health_status FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
      assert.equal(mlgBox1.health_status, 'terkarantina');

      const bcgMlgBefore = db.prepare("SELECT available_quantity FROM batches WHERE batch_code = 'LOT-BCG-MLG-01'").get().available_quantity;
      const mrMlgBefore = db.prepare("SELECT available_quantity FROM batches WHERE batch_code = 'LOT-MR-MLG-01'").get().available_quantity;

      // Bring BOX-MLG-01 back into safe range (+4.5°C)
      const mlgSafe = await api('POST', `/simulator/boxes/${mlgBox1.id}/temperature`, { temperature_c: 4.5 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      assert.equal(mlgSafe.status, 200);
      assert.equal(mlgSafe.body.data.box_quarantined, true);

      // restore_items on in-transit gudang_ke_puskesmas box must return 500 BCG + 300 MR to warehouse batches & leave BOX-MLG-01 empty and reusable!
      const mlgRestore = await api('POST', `/cold-boxes/${mlgBox1.id}/release-quarantine`, {
        action: 'restore_items',
        notes: 'Suhu kembali aman dan vaksin layak kembali ke stok gudang'
      }, tokens.gudangMlg);
      assert.equal(mlgRestore.status, 200);
      assert.equal(mlgRestore.body.data.health_status, 'normal');
      assert.equal(mlgRestore.body.data.custody_type, 'warehouse');
      assert.equal(mlgRestore.body.data.active_shipment_id, null);
      assert.equal(mlgRestore.body.data.items.length, 0, 'In-transit Puskesmas box must be unpacked back to warehouse stock so box is reusable');

      const bcgMlgAfter = db.prepare("SELECT available_quantity FROM batches WHERE batch_code = 'LOT-BCG-MLG-01'").get().available_quantity;
      const mrMlgAfter = db.prepare("SELECT available_quantity FROM batches WHERE batch_code = 'LOT-MR-MLG-01'").get().available_quantity;
      assert.equal(bcgMlgAfter, bcgMlgBefore + 500);
      assert.equal(mrMlgAfter, mrMlgBefore + 300);

      // Verify BOX-MLG-01 is now immediately usable in fefo-preview & pack-and-dispatch for a replacement order!
      const replOrd = (await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Pengganti setelah BOX-MLG-01 dipulihkan',
        items: [{ vaccine_id: 1, requested_doses: 100 }]
      }, tokens.pkmKpj)).body.data;
      await api('PATCH', `/requisitions/${replOrd.id}/review`, { decision: 'approve' }, tokens.dinkes1);
      const mlgPreview = await api('POST', `/requisitions/${replOrd.id}/fefo-preview`, {}, tokens.gudangMlg);
      assert.equal(mlgPreview.status, 200);
      assert.ok(mlgPreview.body.data.available_boxes.some((b) => b.box_code === 'BOX-MLG-01'));
      const mlgReplDisp = await api('POST', `/requisitions/${replOrd.id}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: mlgBox1.id,
          items: [{ requisition_item_id: replOrd.items[0].id, batch_id: mlgPreview.body.data.plan_items[0].allocations[0].batch_id, quantity_doses: 100 }]
        }],
        courier_name: 'Kurir Malang',
        vehicle_plate: 'N 1234 ML',
        driver_phone: '0812341234',
        eta_date: '2026-12-28'
      }, tokens.gudangMlg);
      assert.equal(mlgReplDisp.status, 201);

      // Complete BAST for this order at +4.4°C and verify GET /api/requisitions exposes historical arrival_temp_c
      const replBast = await api('POST', `/shipments/${mlgReplDisp.body.data.id}/bast`, {
        receiver_name: 'Yuliati Ningsih',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.4
      }, tokens.pkmKpj);
      assert.equal(replBast.status, 201);
      // Change box temperature afterward (e.g. simulator to -20.0°C) -> requisition must STILL preserve 4.4°C!
      await api('POST', `/simulator/boxes/${mlgBox1.id}/temperature`, { temperature_c: -20.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      const reqDetail = await api('GET', `/requisitions/${replOrd.id}`, null, tokens.pkmKpj);
      assert.equal(reqDetail.body.data.shipment.bast_arrival_temp_c, 4.4);
      assert.equal(reqDetail.body.data.shipment.boxes[0].arrival_temp_c, 4.4);

      // B. Batch dispose MUST be rejected (422) while still bound inside a quarantined cold box
      const guardBatch = (await api('POST', '/batches/inbound', {
        batch_code: `LOT-GUARD-${Date.now()}`,
        vaccine_id: 1,
        quantity: 200,
        expiry_date: '2027-11-01',
        arrival_temp_c: 4.0,
        storage_location: 'Lemari Uji Guard'
      }, tokens.gudangSby)).body.data;
      const guardBox = (await api('POST', '/cold-boxes', {
        box_code: `BOX-GUARD-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Uji Guard',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;
      await api('POST', `/cold-boxes/${guardBox.id}/pack`, { items: [{ batch_id: guardBatch.id, quantity_doses: 100 }] }, tokens.gudangSby);
      const guardSim = await api('POST', `/simulator/boxes/${guardBox.id}/temperature`, { temperature_c: 13.5 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      await api('POST', `/alarms/${guardSim.body.data.alarm.id}/quarantine`, { cause: 'Uji guard dispose', exposure_duration_text: '10 menit' }, tokens.gudangSby);

      const disposeBlocked = await api('POST', `/batches/${guardBatch.id}/resolve-quarantine`, { action: 'dispose' }, tokens.dinkes1);
      assert.equal(disposeBlocked.status, 422, 'Disposing batch while still inside quarantined cold box must return 422');

      // Release box via dispose_items -> then batch resolve-quarantine succeeds
      await api('POST', `/cold-boxes/${guardBox.id}/release-quarantine`, { action: 'dispose_items' }, tokens.gudangSby);
      const batchRestored = await api('POST', `/batches/${guardBatch.id}/resolve-quarantine`, { action: 'restore', storage_location: 'Lemari Pulih' }, tokens.gudangSby);
      assert.equal(batchRestored.status, 200);
      assert.equal(batchRestored.body.data.status, 'tersedia');

      // C. Multi-box pabrik_ke_gudang quarantine where BOTH boxes breached includes ALL sibling batch IDs in locked_batch_ids
      const poBoth = (await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        items: [
          { vaccine_id: 5, requested_doses: 100 },
          { vaccine_id: 6, requested_doses: 60 }
        ]
      }, tokens.dinkes1)).body.data;
      await api('PATCH', `/purchase-orders/${poBoth.id}/validate`, { decision: 'accept', estimated_ready_date: '2026-12-22' }, tokens.prodKf);
      const bothBoxA = (await api('POST', '/cold-boxes', { box_code: `BOX-MFG-BA-${Date.now().toString().slice(-3)}`, label: 'Pabrik A', box_category: 'transit_pabrik', manufacturer_id: 2 }, tokens.dinkes1)).body.data;
      const bothBoxB = (await api('POST', '/cold-boxes', { box_code: `BOX-MFG-BB-${Date.now().toString().slice(-3)}`, label: 'Pabrik B', box_category: 'transit_pabrik', manufacturer_id: 2 }, tokens.dinkes1)).body.data;
      await api('POST', `/purchase-orders/${poBoth.id}/dispatch`, {
        box_id: bothBoxA.id,
        courier_name: 'Armada Both',
        vehicle_plate: 'B 9988 XY',
        driver_phone: '08119988',
        eta_date: '2026-12-29',
        items: [
          { vaccine_id: 5, batch_code: `KF-BA-${Date.now()}`, expiry_date: '2027-09-01', quantity_doses: 100 },
          { vaccine_id: 6, batch_code: `KF-BB-${Date.now()}`, expiry_date: '2027-09-01', quantity_doses: 60, box_id: bothBoxB.id }
        ]
      }, tokens.prodKf);
      const brA = await api('POST', `/simulator/boxes/${bothBoxA.id}/temperature`, { temperature_c: 12.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      await api('POST', `/simulator/boxes/${bothBoxB.id}/temperature`, { temperature_c: -2.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      const quarBoth = await api('POST', `/alarms/${brA.body.data.alarm.id}/quarantine`, { cause: 'Kedua kotak gagal pendingin', exposure_duration_text: '20 menit' }, tokens.dinkes1);
      assert.equal(quarBoth.status, 200);
      assert.equal(quarBoth.body.data.locked_batch_ids.length, 2, 'Both sibling PO batches must appear in locked_batch_ids');
    });

    // 18. Multi-Box Mixed-Temperature Factory PO Partial vs Full Quarantine on Receive & BAST
    await test('Multi-box PO suhu_bermasalah quarantines ONLY breached boxes/batches and activates safe sibling boxes', async () => {
      // Case A: receivePurchaseOrder with 1 safe box (+4.3°C, even with a prior open alarm) and 1 breached frozen box (-5.0°C)
      const poMixPartial = (await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        notes: 'Uji terima PO multi-kotak sebagian bermasalah',
        items: [
          { vaccine_id: 5, requested_doses: 400 },
          { vaccine_id: 6, requested_doses: 200 }
        ]
      }, tokens.dinkes1)).body.data;
      await api('PATCH', `/purchase-orders/${poMixPartial.id}/validate`, {
        decision: 'accept',
        estimated_ready_date: '2026-12-23'
      }, tokens.prodKf);

      const boxSafe = (await api('POST', '/cold-boxes', {
        box_code: `BOX-MFG-SAFE-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Pabrik Aman',
        box_category: 'transit_pabrik'
      }, tokens.prodKf)).body.data;
      const boxBad = (await api('POST', '/cold-boxes', {
        box_code: `BOX-MFG-BAD-${Date.now().toString().slice(-3)}`,
        label: 'Kotak Pabrik Bermasalah',
        box_category: 'transit_pabrik'
      }, tokens.prodKf)).body.data;

      const dispPartial = await api('POST', `/purchase-orders/${poMixPartial.id}/dispatch`, {
        box_id: boxSafe.id,
        courier_name: 'Armada Partial',
        vehicle_plate: 'B 1020 PR',
        driver_phone: '0812102030',
        eta_date: '2026-12-26',
        items: [
          { vaccine_id: 5, batch_code: `KF-PART-COR-${Date.now()}`, expiry_date: '2027-09-15', quantity_doses: 400 },
          { vaccine_id: 6, batch_code: `KF-PART-PFZ-${Date.now()}`, expiry_date: '2027-09-15', quantity_doses: 200, box_id: boxBad.id }
        ]
      }, tokens.prodKf);
      assert.equal(dispPartial.status, 201);
      const partialShipId = dispPartial.body.data.shipment.id;

      // Trigger an earlier in-transit alarm on boxSafe so we verify it resolves to selesai_normal upon safe arrival
      const safePriorAlarm = await api('POST', `/simulator/boxes/${boxSafe.id}/temperature`, { temperature_c: 11.0 }, null, { 'X-Simulator-Key': SIMULATOR_API_KEY });
      assert.equal(safePriorAlarm.body.data.alarm_triggered, true);
      const safePriorAlarmId = safePriorAlarm.body.data.alarm.id;

      const partialRecv = await api('POST', `/purchase-orders/${poMixPartial.id}/receive`, {
        condition_status: 'suhu_bermasalah',
        storage_location: 'Lemari Campur Sebagian',
        box_temps: [
          { box_id: boxSafe.id, arrival_temp_c: 4.3 },
          { box_id: boxBad.id, arrival_temp_c: -5.0 }
        ],
        notes: 'Kotak CoronaVac aman 4.3C, kotak beku Comirnaty naik ke -5.0C'
      }, tokens.gudangSby);
      assert.equal(partialRecv.status, 201);
      assert.equal(partialRecv.body.data.quarantined, true);
      assert.equal(partialRecv.body.data.quarantined_batch_count, 1);
      assert.equal(partialRecv.body.data.accepted_batch_count, 1);
      assert.equal(partialRecv.body.message.includes('seluruh batch'), false);

      const batchesA = db.prepare('SELECT vaccine_id, status, available_quantity, arrival_temp_c, storage_location FROM batches WHERE source_po_id = ?').all(poMixPartial.id);
      const corA = batchesA.find((b) => b.vaccine_id === 5);
      const pfzA = batchesA.find((b) => b.vaccine_id === 6);
      assert.equal(corA.status, 'tersedia', 'Safe sibling CoronaVac batch must be activated to tersedia');
      assert.equal(corA.available_quantity, 400);
      assert.equal(corA.arrival_temp_c, 4.3);
      assert.equal(corA.storage_location, 'Lemari Campur Sebagian');

      assert.equal(pfzA.status, 'terkarantina', 'Breached Comirnaty batch must be quarantined');
      assert.equal(pfzA.available_quantity, 200);
      assert.equal(pfzA.arrival_temp_c, -5.0);
      assert.equal(pfzA.storage_location, 'Area Karantina — Lemari Campur Sebagian');

      const boxItemSafe = db.prepare('SELECT status FROM box_items WHERE box_id = ? ORDER BY id DESC LIMIT 1').get(boxSafe.id);
      const boxItemBad = db.prepare('SELECT status FROM box_items WHERE box_id = ? ORDER BY id DESC LIMIT 1').get(boxBad.id);
      assert.equal(boxItemSafe.status, 'diterima');
      assert.equal(boxItemBad.status, 'dikarantina_gudang');

      const safeAlarmAfter = db.prepare('SELECT status FROM temperature_alarms WHERE id = ?').get(safePriorAlarmId);
      assert.equal(safeAlarmAfter.status, 'selesai_normal', 'Prior open alarm on safe sibling box must resolve to selesai_normal');
      const safeQuarAlarms = db.prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND shipment_id = ? AND status = 'dikarantina'").all(boxSafe.id, partialShipId);
      assert.equal(safeQuarAlarms.length, 0, 'Safe sibling box must NOT get a quarantined alarm');
      const badQuarAlarm = db.prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND shipment_id = ? AND status = 'dikarantina'").get(boxBad.id, partialShipId);
      assert.ok(badQuarAlarm && badQuarAlarm.trigger_temp_c === -5.0);

      for (const bId of [boxSafe.id, boxBad.id]) {
        const bRow = db.prepare('SELECT custody_type, health_status, current_temp_c, active_shipment_id FROM cold_boxes WHERE id = ?').get(bId);
        assert.equal(bRow.custody_type, 'manufacturer');
        assert.equal(bRow.health_status, 'normal');
        assert.equal(bRow.current_temp_c, 4.2);
        assert.equal(bRow.active_shipment_id, null);
      }

      // Case B: When BOTH boxes are within safe temperature yet warehouse marks condition_status='suhu_bermasalah' (e.g. broken seal), ALL batches must quarantine
      const poManualAll = (await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        items: [
          { vaccine_id: 5, requested_doses: 150 },
          { vaccine_id: 6, requested_doses: 90 }
        ]
      }, tokens.dinkes1)).body.data;
      await api('PATCH', `/purchase-orders/${poManualAll.id}/validate`, { decision: 'accept', estimated_ready_date: '2026-12-24' }, tokens.prodKf);
      await api('POST', `/purchase-orders/${poManualAll.id}/dispatch`, {
        box_id: boxSafe.id,
        courier_name: 'Armada Seal',
        vehicle_plate: 'B 3040 SL',
        driver_phone: '08123040',
        eta_date: '2026-12-27',
        items: [
          { vaccine_id: 5, batch_code: `KF-SEAL-COR-${Date.now()}`, expiry_date: '2027-09-20', quantity_doses: 150 },
          { vaccine_id: 6, batch_code: `KF-SEAL-PFZ-${Date.now()}`, expiry_date: '2027-09-20', quantity_doses: 90, box_id: boxBad.id }
        ]
      }, tokens.prodKf);
      const manualAllRecv = await api('POST', `/purchase-orders/${poManualAll.id}/receive`, {
        condition_status: 'suhu_bermasalah',
        storage_location: 'Lemari Segel Rusak',
        box_temps: [
          { box_id: boxSafe.id, arrival_temp_c: 4.4 },
          { box_id: boxBad.id, arrival_temp_c: -20.1 }
        ],
        notes: 'Segel kedua kotak rusak saat tiba'
      }, tokens.gudangSby);
      assert.equal(manualAllRecv.status, 201);
      assert.equal(manualAllRecv.body.data.quarantined, true);
      assert.equal(manualAllRecv.body.data.quarantined_batch_count, 2);
      assert.equal(manualAllRecv.body.data.accepted_batch_count, 0);
      const batchesB = db.prepare('SELECT status FROM batches WHERE source_po_id = ?').all(poManualAll.id);
      assert.ok(batchesB.length === 2 && batchesB.every((b) => b.status === 'terkarantina'));

      // Case C: Verify createBast (/api/shipments/:id/bast) on pabrik_ke_gudang also selectively activates safe sibling & quarantines breached box
      const poBastPartial = (await api('POST', '/purchase-orders', {
        manufacturer_id: 2,
        target_warehouse_id: 1,
        items: [
          { vaccine_id: 5, requested_doses: 220 },
          { vaccine_id: 6, requested_doses: 110 }
        ]
      }, tokens.dinkes1)).body.data;
      await api('PATCH', `/purchase-orders/${poBastPartial.id}/validate`, { decision: 'accept', estimated_ready_date: '2026-12-25' }, tokens.prodKf);
      const dispBastPartial = await api('POST', `/purchase-orders/${poBastPartial.id}/dispatch`, {
        box_id: boxSafe.id,
        courier_name: 'Armada BAST Partial',
        vehicle_plate: 'B 5060 BP',
        driver_phone: '08125060',
        eta_date: '2026-12-28',
        items: [
          { vaccine_id: 5, batch_code: `KF-BAST-COR-${Date.now()}`, expiry_date: '2027-09-25', quantity_doses: 220 },
          { vaccine_id: 6, batch_code: `KF-BAST-PFZ-${Date.now()}`, expiry_date: '2027-09-25', quantity_doses: 110, box_id: boxBad.id }
        ]
      }, tokens.prodKf);
      const bastShipId = dispBastPartial.body.data.shipment.id;
      const bastPartialRes = await api('POST', `/shipments/${bastShipId}/bast`, {
        receiver_name: 'Ahmad Fauzi',
        condition_status: 'suhu_bermasalah',
        storage_location: 'Lemari BAST Sebagian',
        box_temps: [
          { box_id: boxSafe.id, arrival_temp_c: 4.5 },
          { box_id: boxBad.id, arrival_temp_c: -4.0 }
        ],
        notes: 'Hanya kotak beku yang bermasalah'
      }, tokens.gudangSby);
      assert.equal(bastPartialRes.status, 201);
      const batchesC = db.prepare('SELECT vaccine_id, status, arrival_temp_c FROM batches WHERE source_po_id = ?').all(poBastPartial.id);
      assert.equal(batchesC.find((b) => b.vaccine_id === 5).status, 'tersedia');
      assert.equal(batchesC.find((b) => b.vaccine_id === 6).status, 'terkarantina');
    });

    // 19. PBI 1 & PBI 4 Hardening Regressions (Province guard, expired-by-date block, same-date FEFO tie-breaker, null-element 400)
    await test('PBI 1/4 Hardening: register province guard, expired-by-date block, FEFO same-date id ASC tie-breaker, and null payload 400', async () => {
      // 1) Register rejects JTM-PROV (id=1) for puskesmas/gudang, allows for produsen
      const regPkmProv = await api('POST', '/auth/register', {
        name: 'Tes Pkm Prov',
        email: `pkm.prov.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 1,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(regPkmProv.status, 400);

      const regProdProv = await api('POST', '/auth/register', {
        name: 'Tes Prod Prov',
        email: `prod.prov.${Date.now()}@test.id`,
        role: 'produsen',
        region_id: 1,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(regProdProv.status, 201);

      // 2) Insert an expired-by-date batch with status 'tersedia' in Jember (warehouse 3, vaccine 2 Polio which has 0 stock in Jember)
      const expBatchInfo = db.prepare(`
        INSERT INTO batches (
          batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
          initial_quantity, available_quantity, reserved_quantity,
          expiry_date, arrival_temp_c, storage_location, status
        ) VALUES (?, 2, 1, 3, 4, 500, 500, 0, '2020-01-01', 4.0, 'Lemari Lama Jember', 'tersedia')
      `).run(`LOT-EXP-JBR-${Date.now()}`);
      const expBatchId = Number(expBatchInfo.lastInsertRowid);

      const jbrBox = (await api('POST', '/cold-boxes', {
        box_code: `BOX-JBR-EXP-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Uji Kedaluwarsa Jember',
        box_category: 'transit_puskesmas'
      }, tokens.gudangJbr)).body.data;

      // Direct pack of expired-by-date batch -> 422
      const packExp = await api('POST', `/cold-boxes/${jbrBox.id}/pack`, {
        items: [{ batch_id: expBatchId, quantity_doses: 100 }]
      }, tokens.gudangJbr);
      assert.equal(packExp.status, 422);

      // Null element in packColdBox -> 400 (never 500)
      const nullDirectPack = await api('POST', `/cold-boxes/${jbrBox.id}/pack`, {
        items: [null]
      }, tokens.gudangJbr);
      assert.equal(nullDirectPack.status, 400);

      // Requisition for Polio in Jember: fefo-preview must skip expired batch -> 422 ERR_INSUFFICIENT_STOCK
      const jbrOrd = (await api('POST', '/requisitions', {
        urgency: 'biasa',
        items: [{ vaccine_id: 2, requested_doses: 100 }]
      }, tokens.pkmAmb)).body.data;
      await api('PATCH', `/requisitions/${jbrOrd.id}/review`, { decision: 'approve' }, tokens.dinkes1);
      const jbrPreview = await api('POST', `/requisitions/${jbrOrd.id}/fefo-preview`, {}, tokens.gudangJbr);
      assert.equal(jbrPreview.status, 422);
      assert.equal(jbrPreview.body.error_code, 'ERR_INSUFFICIENT_STOCK');
      assert.ok(jbrPreview.body.data.plan_items[0].expired_skipped.some((e) => e.batch_id === expBatchId));

      // Null element in box_allocations -> 400 (never 500)
      const nullBoxAlloc = await api('POST', `/requisitions/${jbrOrd.id}/pack-and-dispatch`, {
        box_allocations: [null],
        courier_name: 'Kurir Uji',
        vehicle_plate: 'P 1111 XX',
        driver_phone: '0812345',
        eta_date: '2027-01-10'
      }, tokens.gudangJbr);
      assert.equal(nullBoxAlloc.status, 400);

      // Manual pack-and-dispatch picking expired batch -> 422
      const jbrItemId = jbrOrd.body ? jbrOrd.body.data.items[0].id : jbrOrd.items[0].id;
      const dispExp = await api('POST', `/requisitions/${jbrOrd.id}/pack-and-dispatch`, {
        box_allocations: [{ box_id: jbrBox.id, items: [{ requisition_item_id: jbrItemId, batch_id: expBatchId, quantity_doses: 100 }] }],
        courier_name: 'Kurir Uji',
        vehicle_plate: 'P 1111 XX',
        driver_phone: '0812345',
        eta_date: '2027-01-10'
      }, tokens.gudangJbr);
      assert.equal(dispExp.status, 422);

      // 3) Same expiry_date FEFO tie-breaker (id ASC) on Jember Polio
      const tieDate = '2028-06-15';
      const tie1 = Number(db.prepare(`
        INSERT INTO batches (
          batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
          initial_quantity, available_quantity, reserved_quantity,
          expiry_date, arrival_temp_c, storage_location, status
        ) VALUES (?, 2, 1, 3, 4, 300, 300, 0, ?, 4.0, 'Lemari Tie 1', 'tersedia')
      `).run(`LOT-TIE1-${Date.now()}`, tieDate).lastInsertRowid);
      const tie2 = Number(db.prepare(`
        INSERT INTO batches (
          batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
          initial_quantity, available_quantity, reserved_quantity,
          expiry_date, arrival_temp_c, storage_location, status
        ) VALUES (?, 2, 1, 3, 4, 300, 300, 0, ?, 4.0, 'Lemari Tie 2', 'tersedia')
      `).run(`LOT-TIE2-${Date.now()}`, tieDate).lastInsertRowid);

      // Picking tie2 while tie1 still has doses -> 422 ERR_FEFO_VIOLATION
      const tieViolation = await api('POST', `/requisitions/${jbrOrd.id}/pack-and-dispatch`, {
        box_allocations: [{ box_id: jbrBox.id, items: [{ requisition_item_id: jbrItemId, batch_id: tie2, quantity_doses: 100 }] }],
        courier_name: 'Kurir Tie',
        vehicle_plate: 'P 2222 XX',
        driver_phone: '0812345',
        eta_date: '2027-01-10'
      }, tokens.gudangJbr);
      assert.equal(tieViolation.status, 422);
      assert.equal(tieViolation.body.error_code, 'ERR_FEFO_VIOLATION');

      // Picking tie1 succeeds -> 201
      const tieValid = await api('POST', `/requisitions/${jbrOrd.id}/pack-and-dispatch`, {
        box_allocations: [{ box_id: jbrBox.id, items: [{ requisition_item_id: jbrItemId, batch_id: tie1, quantity_doses: 100 }] }],
        courier_name: 'Kurir Tie',
        vehicle_plate: 'P 2222 XX',
        driver_phone: '0812345',
        eta_date: '2027-01-10'
      }, tokens.gudangJbr);
      assert.equal(tieValid.status, 201);
    });

    await test('PBI 7 pairs an active sensor to a loaded in-scope box and records its baseline', async () => {
      const coreTableCount = db.prepare(`
        SELECT COUNT(*) AS count FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      `).get().count;
      assert.equal(coreTableCount, 24);

      const warehouse = db.prepare(`
        SELECT warehouse_id FROM users
        WHERE email = 'gudang.surabaya@farmasi.id'
      `).get();
      const batch = db.prepare(`
        SELECT id FROM batches
        WHERE warehouse_id = ? AND status = 'tersedia' AND available_quantity > 0
          AND expiry_date >= date('now', 'localtime')
        ORDER BY expiry_date ASC, id ASC LIMIT 1
      `).get(warehouse.warehouse_id);
      assert.ok(batch, 'seeded warehouse should have a usable vaccine batch');

      const boxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PAIR-${Date.now()}`,
        label: 'Thermo-Box Pairing Test',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(boxRes.status, 201);
      const box = boxRes.body.data;

      const packRes = await api('POST', `/cold-boxes/${box.id}/pack`, {
        items: [{ batch_id: batch.id, quantity_doses: 1 }]
      }, tokens.gudangSby);
      assert.equal(packRes.status, 200);

      const sensorsRes = await api('GET', '/cold-boxes/sensors/available', null, tokens.gudangSby);
      assert.equal(sensorsRes.status, 200);
      assert.ok(sensorsRes.body.data.some((sensor) => sensor.sensor_id === 'SENS-IOT-092'));

      const pairRes = await api('POST', `/cold-boxes/${box.id}/pair-sensor`, {
        sensor_id: 'SENS-IOT-092'
      }, tokens.gudangSby);
      assert.equal(pairRes.status, 200);
      assert.equal(pairRes.body.data.sensor_id, 'SENS-IOT-092');
      assert.equal(pairRes.body.data.sensor_status, 'Active Tracking');
      assert.ok(pairRes.body.data.paired_at);

      const baseline = db.prepare(`
        SELECT * FROM temperature_logs
        WHERE box_id = ? AND source = 'sensor'
        ORDER BY id DESC LIMIT 1
      `).get(box.id);
      assert.ok(baseline);
      assert.equal(baseline.temperature_c, packRes.body.data.current_temp_c);
      assert.match(baseline.note, /batch muatan:/);

      const sensorsAfterPair = await api('GET', '/cold-boxes/sensors/available', null, tokens.gudangSby);
      assert.ok(!sensorsAfterPair.body.data.some((sensor) => sensor.sensor_id === 'SENS-IOT-092'));

      const outOfScope = await api('POST', `/cold-boxes/${box.id}/pair-sensor`, {
        sensor_id: 'SENS-IOT-104'
      }, tokens.gudangMlg);
      assert.equal(outOfScope.status, 403);

      const duplicatePair = await api('POST', `/cold-boxes/${box.id}/pair-sensor`, {
        sensor_id: 'SENS-IOT-104'
      }, tokens.gudangSby);
      assert.equal(duplicatePair.status, 409);

      const otherBoxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PAIR-OTHER-${Date.now()}`,
        label: 'Thermo-Box Pairing Duplicate Test',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      const otherPack = await api('POST', `/cold-boxes/${otherBoxRes.body.data.id}/pack`, {
        items: [{ batch_id: batch.id, quantity_doses: 1 }]
      }, tokens.gudangSby);
      assert.equal(otherPack.status, 200);
      const reusedSensor = await api('POST', `/cold-boxes/${otherBoxRes.body.data.id}/pair-sensor`, {
        sensor_id: 'SENS-IOT-092'
      }, tokens.gudangSby);
      assert.equal(reusedSensor.status, 409);

      const emptyBoxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-EMPTY-PAIR-${Date.now()}`,
        label: 'Thermo-Box Kosong',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      const emptyPair = await api('POST', `/cold-boxes/${emptyBoxRes.body.data.id}/pair-sensor`, {
        sensor_id: 'SENS-IOT-104'
      }, tokens.gudangSby);
      assert.equal(emptyPair.status, 422);
    });

    await test('PBI 9 records an in-scope simulated excursion, its duration/deviation, and mitigation action', async () => {
      const boxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI9-${Date.now()}`,
        label: 'Kotak Uji Tindakan Darurat',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(boxRes.status, 201);

      const simulated = await api('POST', '/alarms/simulate-excursion', {
        box_id: boxRes.body.data.id
      }, tokens.gudangSby);
      assert.equal(simulated.status, 200);
      assert.equal(simulated.body.data.log.temperature_c, 9.4);
      assert.ok(simulated.body.data.alarm);

      await new Promise((resolve) => setTimeout(resolve, 1100));
      const alarms = await api('GET', '/alarms', null, tokens.gudangSby);
      const alarm = alarms.body.data.find((row) => row.id === simulated.body.data.alarm.id);
      assert.ok(alarm);
      assert.ok(alarm.excursion_elapsed_seconds >= 1);
      assert.ok(alarm.excursion_deviation_c_minutes > 0);

      const denied = await api('PATCH', `/alarms/${alarm.id}/mitigate`, {
        resolution_action: 'Hubungi Pengemudi',
        resolution_notes: 'Uji akses lintas gudang'
      }, tokens.gudangMlg);
      assert.equal(denied.status, 403);

      const mitigated = await api('PATCH', `/alarms/${alarm.id}/mitigate`, {
        resolution_action: 'Penggantian Ice-Pack',
        resolution_notes: 'Bahan pendingin telah diganti.'
      }, tokens.gudangSby);
      assert.equal(mitigated.status, 200);
      assert.equal(mitigated.body.data.resolution_action, 'Penggantian Ice-Pack');
      assert.equal(mitigated.body.data.resolution_notes, 'Bahan pendingin telah diganti.');
      const stored = db.prepare('SELECT status, resolution_action, resolution_notes FROM temperature_alarms WHERE id = ?').get(alarm.id);
      assert.equal(stored.status, 'aktif');
      assert.equal(stored.resolution_action, 'Penggantian Ice-Pack');
      assert.equal(stored.resolution_notes, 'Bahan pendingin telah diganti.');
    });

    // 18. PBI 2 Region Filter on Users & PBI 17 Demand Summary + Target Fulfillment Date + Official Notice
    await test('GET /api/users?region_id= filters by region with strict positive integer validation', async () => {
      const sbyUsers = await api('GET', '/users?region_id=2', null, tokens.dinkes1);
      assert.equal(sbyUsers.status, 200);
      assert.ok(sbyUsers.body.data.length > 0);
      assert.equal(
        sbyUsers.body.data.every((u) => u.region_id === 2),
        true,
        'Filtered user list must only contain Surabaya (region_id = 2) accounts'
      );

      const invalidRegion = await api('GET', '/users?region_id=abc', null, tokens.dinkes1);
      assert.equal(invalidRegion.status, 400);
      assert.equal(invalidRegion.body.error_code, 'ERR_BAD_REQUEST');

      const forbiddenNonDinkes = await api('GET', '/users?region_id=2', null, tokens.gudangSby);
      assert.equal(forbiddenNonDinkes.status, 403);
    });

    await test('GET /api/purchase-orders/demand-summary enforces dinkes role and aggregates active Puskesmas orders', async () => {
      for (const nonDinkesToken of [tokens.gudangSby, tokens.pkmWnk, tokens.prodBio]) {
        const denied = await api('GET', '/purchase-orders/demand-summary?warehouse_id=1&manufacturer_id=1', null, nonDinkesToken);
        assert.equal(denied.status, 403);
      }

      const badParam = await api('GET', '/purchase-orders/demand-summary?warehouse_id=abc', null, tokens.dinkes1);
      assert.equal(badParam.status, 400);
      assert.equal(badParam.body.error_code, 'ERR_BAD_REQUEST');

      const summaryRes = await api('GET', '/purchase-orders/demand-summary?warehouse_id=1&manufacturer_id=1', null, tokens.dinkes1);
      assert.equal(summaryRes.status, 200);
      const items = summaryRes.body.data.items;
      assert.ok(Array.isArray(items) && items.length > 0, 'Demand summary must list active vaccine requests');

      const bcgSummary = items.find((i) => i.vaccine_id === 1);
      assert.ok(bcgSummary, 'Demand summary for warehouse 1 / Bio Farma must include Vaksin BCG');
      assert.ok(bcgSummary.total_requested_doses >= 700, 'BCG summary must aggregate PKM-WNK and PKM-TBS requests');
      assert.ok(bcgSummary.order_count >= 2);
      assert.ok(typeof bcgSummary.warehouse_available_doses === 'number');
      assert.ok(typeof bcgSummary.in_transit_po_doses === 'number');
      assert.ok(typeof bcgSummary.shortfall_doses === 'number');
      assert.ok(typeof bcgSummary.suggested_order_doses === 'number');
      assert.ok(
        bcgSummary.facilities.some((f) => f.facility_name.includes('Wonokromo')) &&
          bcgSummary.facilities.some((f) => f.facility_name.includes('Tambaksari')),
        'BCG demand summary must include both Puskesmas Wonokromo and Puskesmas Tambaksari'
      );
    });

    await test('POST /api/purchase-orders validates target_fulfillment_date and hydrates official_notice & demand_summary', async () => {
      const invalidDateRes = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-02-30',
          items: [{ vaccine_id: 1, requested_doses: 500 }]
        },
        tokens.dinkes1
      );
      assert.equal(invalidDateRes.status, 400);
      assert.equal(invalidDateRes.body.error_code, 'ERR_BAD_REQUEST');

      const createRes = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-12-28',
          notes: 'Pengadaan uji Surat Pesanan Resmi PBI 17',
          items: [{ vaccine_id: 1, requested_doses: 1200 }]
        },
        tokens.dinkes1
      );
      assert.equal(createRes.status, 201);
      const po = createRes.body.data;
      assert.equal(po.target_fulfillment_date, '2026-12-28');
      assert.ok(po.manufacturer_email, 'Hydrated PO must expose manufacturer_email');
      assert.ok(po.manufacturer_city, 'Hydrated PO must expose manufacturer_city');
      assert.ok(po.target_warehouse_address, 'Hydrated PO must expose target_warehouse_address');
      assert.ok(Array.isArray(po.demand_summary) && po.demand_summary.length === 1);
      assert.equal(po.demand_summary[0].vaccine_id, 1);
      assert.equal(po.official_notice.recipient_email, po.manufacturer_email);
      assert.equal(po.official_notice.target_fulfillment_date, '2026-12-28');
      assert.ok(po.official_notice.subject.includes(po.po_number));
      assert.ok(po.official_notice.summary_text.includes('2026-12-28'));

      const detailRes = await api('GET', `/purchase-orders/${po.id}`, null, tokens.prodBio);
      assert.equal(detailRes.status, 200);
      assert.equal(detailRes.body.data.target_fulfillment_date, '2026-12-28');
      assert.equal(detailRes.body.data.official_notice.recipient_email, po.manufacturer_email);
    });

    // 19. PBI 18 Warehouse Cooling-Room Capacity Reservation, eta_time Validation & Over-Capacity Rejection (422)
    await test('PBI 18 exposes warehouse capacity in catalog/overview, validates eta_time, reserves capacity across dispatch->receive, and blocks 422 on overflow', async () => {
      const catRes = await api('GET', '/master/catalog', null, tokens.dinkes1);
      assert.equal(catRes.status, 200);
      const catSby = catRes.body.data.warehouses.find((w) => w.id === 1);
      assert.ok(catSby, 'Catalog must include Surabaya warehouse');
      assert.equal(typeof catSby.used_doses, 'number');
      assert.equal(typeof catSby.reserved_doses, 'number');
      assert.equal(typeof catSby.remaining_capacity_doses, 'number');
      assert.equal(typeof catSby.occupancy_pct, 'number');

      const ovBefore = await api('GET', '/overview', null, tokens.dinkes1);
      assert.equal(ovBefore.status, 200);
      const ovMlgBefore = ovBefore.body.data.warehouses.find((w) => w.id === 2);
      assert.ok(ovMlgBefore, 'Overview must include Malang warehouse');
      assert.equal(
        ovMlgBefore.remaining_capacity_doses,
        Math.max(0, ovMlgBefore.capacity_doses - ovMlgBefore.used_doses - ovMlgBefore.reserved_doses)
      );

      // Create PO for Bio Farma -> Malang (warehouse_id = 2)
      const capPoRes = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 2,
          notes: 'Pengadaan uji PBI 18 kapasitas dan jam tiba',
          items: [{ vaccine_id: 1, requested_doses: 1500 }]
        },
        tokens.dinkes1
      );
      assert.equal(capPoRes.status, 201);
      const capPo = capPoRes.body.data;
      assert.ok(capPo.target_warehouse_capacity, 'Hydrated PO must include target_warehouse_capacity');
      assert.equal(capPo.target_warehouse_capacity.warehouse_id, 2);

      const acceptRes = await api(
        'PATCH',
        `/purchase-orders/${capPo.id}/validate`,
        { decision: 'accept', estimated_ready_date: '2026-12-22' },
        tokens.prodBio
      );
      assert.equal(acceptRes.status, 200);

      // Invalid eta_time -> 400 ERR_BAD_REQUEST
      const badEtaRes = await api(
        'POST',
        `/purchase-orders/${capPo.id}/dispatch`,
        {
          box_code: `BOX-PBI18-BADETA-${Date.now().toString().slice(-4)}`,
          courier_name: 'Armada Uji PBI 18',
          vehicle_plate: 'N 1800 XX',
          driver_phone: '081218001800',
          eta_date: '2026-12-24',
          eta_time: '25:99',
          items: [
            {
              vaccine_id: 1,
              batch_code: `MFG-BADETA-${Date.now().toString().slice(-4)}`,
              expiry_date: '2027-10-01',
              quantity_doses: 1500
            }
          ]
        },
        tokens.prodBio
      );
      assert.equal(badEtaRes.status, 400);
      assert.equal(badEtaRes.body.error_code, 'ERR_BAD_REQUEST');

      // Over-capacity dispatch (> remaining_capacity_doses) -> 422 ERR_DOMAIN_VALIDATION and rolls back cleanly
      const overDoses = ovMlgBefore.remaining_capacity_doses + 500;
      const overBoxCode = `BOX-PBI18-OVER-${Date.now().toString().slice(-4)}`;
      const overCapRes = await api(
        'POST',
        `/purchase-orders/${capPo.id}/dispatch`,
        {
          box_code: overBoxCode,
          courier_name: 'Armada Uji PBI 18',
          vehicle_plate: 'N 1800 XX',
          driver_phone: '081218001800',
          eta_date: '2026-12-24',
          eta_time: '14:30',
          items: [
            {
              vaccine_id: 1,
              batch_code: `MFG-OVER-${Date.now().toString().slice(-4)}`,
              expiry_date: '2027-10-01',
              quantity_doses: overDoses
            }
          ]
        },
        tokens.prodBio
      );
      assert.equal(overCapRes.status, 422);
      assert.equal(overCapRes.body.error_code, 'ERR_DOMAIN_VALIDATION');
      assert.equal(
        db.prepare('SELECT id FROM cold_boxes WHERE box_code = ?').get(overBoxCode),
        undefined,
        'Over-capacity rollback must not persist newly created box'
      );

      // Valid dispatch with eta_time = '14:30' and 1500 doses -> 201 and increases reserved_doses by 1500
      const okDispRes = await api(
        'POST',
        `/purchase-orders/${capPo.id}/dispatch`,
        {
          box_code: `BOX-PBI18-OK-${Date.now().toString().slice(-4)}`,
          courier_name: 'Armada Uji PBI 18',
          vehicle_plate: 'N 1801 XX',
          driver_phone: '081218001801',
          eta_date: '2026-12-24',
          eta_time: '14:30',
          items: [
            {
              vaccine_id: 1,
              batch_code: `MFG-PBI18-${Date.now().toString().slice(-4)}`,
              expiry_date: '2027-10-01',
              quantity_doses: 1500
            }
          ]
        },
        tokens.prodBio
      );
      assert.equal(okDispRes.status, 201);
      assert.equal(okDispRes.body.data.shipment.eta_time, '14:30');

      const poAfterDisp = await api('GET', `/purchase-orders/${capPo.id}`, null, tokens.gudangMlg);
      assert.equal(poAfterDisp.status, 200);
      assert.equal(poAfterDisp.body.data.shipment.eta_time, '14:30');
      assert.equal(
        poAfterDisp.body.data.target_warehouse_capacity.reserved_doses,
        ovMlgBefore.reserved_doses + 1500
      );
      assert.equal(
        poAfterDisp.body.data.target_warehouse_capacity.remaining_capacity_doses,
        ovMlgBefore.remaining_capacity_doses - 1500
      );

      const shipsMlg = await api('GET', '/shipments', null, tokens.gudangMlg);
      const createdShip = shipsMlg.body.data.find((s) => s.id === okDispRes.body.data.shipment.id);
      assert.ok(createdShip);
      assert.equal(createdShip.eta_time, '14:30');

      const mlgNotifs = await api('GET', '/notifications', null, tokens.gudangMlg);
      const dispNotif = mlgNotifs.body.data.find(
        (n) => n.reference_type === 'shipment' && n.reference_id === okDispRes.body.data.shipment.id
      );
      assert.ok(dispNotif);
      assert.ok(dispNotif.message.includes('14:30'), 'Notification must include eta_time');

      // Receive PO -> reserved_doses returns to previous baseline and used_doses increases by 1500
      const recvRes = await api(
        'POST',
        `/purchase-orders/${capPo.id}/receive`,
        {
          arrival_temp_c: 4.1,
          storage_location: 'Lemari Pendingin Malang 1',
          condition_status: 'baik_lengkap',
          notes: 'Diterima lengkap uji PBI 18'
        },
        tokens.gudangMlg
      );
      assert.equal(recvRes.status, 201);

      const ovAfterRecv = await api('GET', '/overview', null, tokens.dinkes1);
      const ovMlgAfter = ovAfterRecv.body.data.warehouses.find((w) => w.id === 2);
      assert.equal(ovMlgAfter.reserved_doses, ovMlgBefore.reserved_doses);
      assert.equal(ovMlgAfter.used_doses, ovMlgBefore.used_doses + 1500);
      assert.equal(ovMlgAfter.remaining_capacity_doses, ovMlgBefore.remaining_capacity_doses - 1500);
    });

    // 20. PBI 13 (PPLBC-13): Delivery Scheduling, Fleet Assignment, Multi-Drop Route & Cooling Durability
    await test('PBI 13: Dinkes schedule creation, RBAC guard, cooling capacity check, multi-drop visibility & pack merge', async () => {
      const cat = await api('GET', '/master/catalog', null, tokens.dinkes1);
      assert.equal(cat.status, 200);
      assert.ok(Array.isArray(cat.body.data.fleets) && cat.body.data.fleets.length >= 4);

      // Create and approve a Surabaya requisition for Wonokromo (facility_id = 1)
      const pbi13OrdRes = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Pesanan uji jadwal pengiriman PBI 13',
        items: [{ vaccine_id: 1, requested_doses: 200 }]
      }, tokens.pkmWnk);
      assert.equal(pbi13OrdRes.status, 201);
      const ordId = pbi13OrdRes.body.data.id;
      const ordItemId = pbi13OrdRes.body.data.items[0].id;

      const appRes = await api('PATCH', `/requisitions/${ordId}/review`, { decision: 'approve' }, tokens.dinkes1);
      assert.equal(appRes.status, 200);

      const pbi13Day = getLocalTodayIso(2);
      // Non-dinkes cannot call POST /shipments/schedule -> 403
      const gudangSchedFail = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: ordId,
        fleet_vehicle_id: 1,
        departure_at: `${pbi13Day} 08:00`,
        travel_duration_minutes: 90,
        cooling_durability_hours: 12,
        route_stops: [{ facility_id: 1, distance_km: 20, segment_minutes: 90 }]
      }, tokens.gudangSby);
      assert.equal(gudangSchedFail.status, 403);

      // Exceeding cooling durability -> 422 ERR_COOLING_CAPACITY_EXCEEDED
      const exceedCooling = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: ordId,
        fleet_vehicle_id: 4,
        departure_at: `${pbi13Day} 08:00`,
        travel_duration_minutes: 540,
        cooling_durability_hours: 8,
        route_stops: [{ facility_id: 1, distance_km: 150, segment_minutes: 540 }]
      }, tokens.dinkes1);
      assert.equal(exceedCooling.status, 422);
      assert.equal(exceedCooling.body.error_code, 'ERR_COOLING_CAPACITY_EXCEEDED');

      // Valid multi-drop schedule (Wonokromo -> Tambaksari) with 12-hour cooler & 135-min travel
      const schedOk = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: ordId,
        fleet_vehicle_id: 2,
        departure_at: `${pbi13Day} 08:00`,
        travel_duration_minutes: 135,
        cooling_type: 'Kotak Gel Pendingin (12 Jam)',
        cooling_durability_hours: 12,
        schedule_notes: 'Rute Surabaya Selatan lalu Surabaya Timur',
        route_stops: [
          { facility_id: 1, requisition_id: ordId, distance_km: 18.5, segment_minutes: 75 },
          { facility_id: 2, distance_km: 14.0, segment_minutes: 60 }
        ]
      }, tokens.dinkes1);
      assert.equal(schedOk.status, 201);
      const ship = schedOk.body.data;
      assert.equal(ship.status, 'siap_kirim');
      assert.equal(ship.fleet_name, 'Truk Pendingin Box 02');
      assert.equal(ship.target_arrival_at, `${pbi13Day} 10:15`);
      assert.equal(ship.route_stops.length, 2);
      assert.equal(ship.route_stops[0].estimated_arrival_at, `${pbi13Day} 09:15`);
      assert.equal(ship.route_stops[1].estimated_arrival_at, `${pbi13Day} 10:15`);
      assert.equal(ship.retention_summary.margin_minutes, 585);
      assert.equal(ship.retention_summary.status, 'aman');

      // Multi-drop stop #2 (PKM Tambaksari) can view shipment, while Malang PKM Kepanjen gets 403
      const tbsView = await api('GET', `/shipments/${ship.id}`, null, tokens.pkmTbs);
      assert.equal(tbsView.status, 200);
      const kpjBlocked = await api('GET', `/shipments/${ship.id}`, null, tokens.pkmKpj);
      assert.equal(kpjBlocked.status, 403);

      // Update schedule to 24-hour active cooler -> 200
      const updSched = await api('PATCH', `/shipments/${ship.id}/schedule`, {
        fleet_vehicle_id: 1,
        departure_at: `${pbi13Day} 09:00`,
        travel_duration_minutes: 120,
        cooling_type: 'Pendingin Aktif Kendaraan (24 Jam)',
        cooling_durability_hours: 24,
        route_stops: [
          { facility_id: 1, requisition_id: ordId, distance_km: 18.5, segment_minutes: 70 },
          { facility_id: 2, distance_km: 14.0, segment_minutes: 50 }
        ]
      }, tokens.dinkes1);
      assert.equal(updSched.status, 200);
      assert.equal(updSched.body.data.fleet_name, 'Truk Pendingin Box 01');
      assert.equal(updSched.body.data.target_arrival_at, `${pbi13Day} 11:00`);

      // Cannot depart or mark terlambat on an unpacked scheduled shipment before warehouse packs cold boxes -> 422
      const prematureDepart = await api('PATCH', `/shipments/${ship.id}/status`, {
        status: 'dalam_perjalanan'
      }, tokens.dinkes1);
      assert.equal(prematureDepart.status, 422);
      assert.equal(prematureDepart.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const prematureDelay = await api('PATCH', `/shipments/${ship.id}/status`, {
        status: 'terlambat'
      }, tokens.gudangSby);
      assert.equal(prematureDelay.status, 422);
      assert.equal(prematureDelay.body.error_code, 'ERR_DOMAIN_VALIDATION');

      // Gudang packs and dispatches order -> merges cleanly into existing scheduled shipment
      const fefoPrev = await api('POST', `/requisitions/${ordId}/fefo-preview`, null, tokens.gudangSby);
      assert.equal(fefoPrev.status, 200);
      assert.equal(fefoPrev.body.data.scheduled_shipment.id, ship.id);

      const boxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI13-${Date.now().toString(36).slice(-4).toUpperCase()}`,
        label: 'Kotak Uji PBI 13',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(boxRes.status, 201);
      const fefoItems = fefoPrev.body.data.plan_items[0].allocations.map((a) => ({
        requisition_item_id: ordItemId,
        batch_id: a.batch_id,
        quantity_doses: a.quantity_doses
      }));

      const mergedDisp = await api('POST', `/requisitions/${ordId}/pack-and-dispatch`, {
        box_allocations: [{ box_id: boxRes.body.data.id, items: fefoItems }],
        courier_name: updSched.body.data.courier_name,
        vehicle_plate: updSched.body.data.vehicle_plate,
        driver_phone: updSched.body.data.driver_phone,
        eta_date: updSched.body.data.eta_date
      }, tokens.gudangSby);
      assert.equal(mergedDisp.status, 201, `Unexpected pack-and-dispatch response: ${JSON.stringify(mergedDisp.body)}`);
      assert.equal(mergedDisp.body.data.id, ship.id);
      assert.equal(mergedDisp.body.data.status, 'dalam_perjalanan');

      // PBI 14: Mark shipment terlambat -> 200, keeps active schedule guard (409), can return to dalam_perjalanan & still allow BAST from terlambat
      const markDelayed = await api('PATCH', `/shipments/${ship.id}/status`, {
        status: 'terlambat'
      }, tokens.gudangSby);
      assert.equal(markDelayed.status, 200);
      assert.equal(markDelayed.body.data.status, 'terlambat');

      const dupSchedWhileDelayed = await api('POST', '/shipments/schedule', {
        warehouse_id: 1,
        requisition_id: ordId,
        fleet_vehicle_id: 1,
        departure_at: '2026-12-07 10:00',
        travel_duration_minutes: 60,
        cooling_durability_hours: 12,
        route_stops: [{ facility_id: 1, distance_km: 15, segment_minutes: 60 }]
      }, tokens.dinkes1);
      assert.equal(dupSchedWhileDelayed.status, 422);

      const overviewDelayed = await api('GET', '/overview', null, tokens.dinkes1);
      assert.equal(overviewDelayed.status, 200);
      assert.ok(overviewDelayed.body.data.summary.in_transit_shipments >= 1);

      const resumeTransit = await api('PATCH', `/shipments/${ship.id}/status`, {
        status: 'dalam_perjalanan'
      }, tokens.gudangSby);
      assert.equal(resumeTransit.status, 200);
      assert.equal(resumeTransit.body.data.status, 'dalam_perjalanan');

      const markDelayedAgain = await api('PATCH', `/shipments/${ship.id}/status`, {
        status: 'terlambat'
      }, tokens.dinkes1);
      assert.equal(markDelayedAgain.status, 200);
      assert.equal(markDelayedAgain.body.data.status, 'terlambat');

      // Secondary route stop (PKM Tambaksari) cannot sign BAST -> 403, primary stop (PKM Wonokromo) can -> 201
      const tbsBastDenied = await api('POST', `/shipments/${ship.id}/bast`, {
        receiver_name: 'Petugas Tambaksari',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5
      }, tokens.pkmTbs);
      assert.equal(tbsBastDenied.status, 403);
      assert.equal(tbsBastDenied.body.error_code, 'ERR_FORBIDDEN_SCOPE');

      const wnkBastOk = await api('POST', `/shipments/${ship.id}/bast`, {
        receiver_name: 'Petugas Wonokromo',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5
      }, tokens.pkmWnk);
      assert.equal(wnkBastOk.status, 201);

      const completedShip = await api('GET', `/shipments/${ship.id}`, null, tokens.dinkes1);
      assert.equal(completedShip.status, 200);
      assert.equal(completedShip.body.data.status, 'diterima_bast');
      assert.ok(completedShip.body.data.route_stops.every((st) => st.status === 'selesai'));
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
  console.log(`API ISOLATION TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(70));
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
