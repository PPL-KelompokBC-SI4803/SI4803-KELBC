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

const PORT = 3091;
const BASE_URL = `http://localhost:${PORT}/api`;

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
  const res = await fetch(`${BASE_URL}${urlPath}`, {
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

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - PRODUCTION BACKEND API & ISOLATION TEST SUITE');
  console.log('='.repeat(70));

  seedDatabase({ reset: true });
  const server = await startBackendServer(PORT);

  try {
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
        eta_date: '2026-12-01'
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
        eta_date: '2026-12-01'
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
        estimated_ready_date: '2026-12-10'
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
        eta_date: '2026-12-11',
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

      // Stationary warehouse fridge (penyimpanan_gudang) rejected from outbound pack-and-dispatch -> 422
      const reqOrd = await api('POST', '/requisitions', {
        urgency: 'biasa',
        items: [{ vaccine_id: 1, requested_doses: 100 }]
      }, tokens.pkmWnk);
      const reqId = reqOrd.body.data.id;
      await api('PATCH', `/requisitions/${reqId}/review`, { decision: 'approve' }, tokens.dinkes1);
      const reqItemId = reqOrd.body.data.items[0].id;
      const fridgeBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-03'").get();
      const fridgeDisp = await api('POST', `/requisitions/${reqId}/pack-and-dispatch`, {
        box_allocations: [{ box_id: fridgeBox.id, items: [{ requisition_item_id: reqItemId, batch_id: sbyBatch.id, quantity_doses: 100 }] }],
        courier_name: 'Pengantar',
        vehicle_plate: 'L 1234 XX',
        driver_phone: '08123456',
        eta_date: '2026-12-05'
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
        eta_date: '2026-12-03'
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
        estimated_ready_date: '2026-12-12'
      }, tokens.prodKf);

      const kfBox = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MFG-02'").get();
      // Packing both into 1 box must fail 422
      const singleBoxFail = await api('POST', `/purchase-orders/${mixPoId}/dispatch`, {
        box_id: kfBox.id,
        courier_name: 'Armada KF',
        vehicle_plate: 'B 1122 KF',
        driver_phone: '0812000111',
        eta_date: '2026-12-14',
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
        eta_date: '2026-12-14',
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

      // Hydrated shipment GET /api/shipments/:id preserves per-box BAST arrival temps for BAST reprint
      const hydratedShip2 = await api('GET', `/shipments/${dispMix2.body.data.id}`, null, tokens.pkmWnk);
      assert.equal(hydratedShip2.status, 200);
      assert.equal(hydratedShip2.body.data.bast.box_temps.length, 2);
      const tC = hydratedShip2.body.data.bast.box_temps.find((bt) => bt.box_id === boxMixC.id);
      const tD = hydratedShip2.body.data.bast.box_temps.find((bt) => bt.box_id === boxMixD.id);
      assert.equal(tC.arrival_temp_c, 4.1);
      assert.equal(tD.arrival_temp_c, -20.2);
    });
  } finally {
    server.close();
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
