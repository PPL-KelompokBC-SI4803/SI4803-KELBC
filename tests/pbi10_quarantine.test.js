const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi10_test_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { db } = require('../backend/config/database');
const { SIMULATOR_API_KEY } = require('../backend/middlewares/simulatorAuth');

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

async function api(method, endpoint, body = null, token = null, extraHeaders = {}) {
  const headers = { ...extraHeaders };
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
  console.log('VAXCHAIN ID - PBI 10 AUTOMATED TEST SUITE (TEMPERATURE INCIDENT & BATCH QUARANTINE)');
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
      gudangMlg: await login('gudang.malang@farmasi.id'),
      pkmWnk: await login('puskesmas.wonokromo@surabaya.go.id'),
      pkmKpj: await login('puskesmas.kepanjen@malang.go.id'),
      prodBio: await login('supplychain@biofarma.co.id')
    };

    let quarWarehouseBatchId = null;
    let quarWarehouseBoxId = null;
    let healthyWarehouseBoxId = null;
    let warehouseAlarmId = null;

    await test('AC1 & AC2 (Gudang): Pelaporan insiden suhu dan Lock Karantina mengunci kotak & batch menjadi terkarantina', async () => {
      const batchRes = await api('POST', '/batches/inbound', {
        batch_code: `LOT-PBI10-SBY-${Date.now().toString().slice(-4)}`,
        vaccine_id: 1,
        quantity: 250,
        expiry_date: '2027-11-30',
        arrival_temp_c: 4.1,
        storage_location: 'Lemari Pendingin Surabaya Uji PBI 10'
      }, tokens.gudangSby);
      assert.equal(batchRes.status, 201);
      quarWarehouseBatchId = batchRes.body.data.id;

      const boxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI10-WH-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Uji Insiden Gudang PBI 10',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(boxRes.status, 201);
      quarWarehouseBoxId = boxRes.body.data.id;

      const healthyBoxRes = await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI10-OK-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Sehat Pembanding PBI 10',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby);
      assert.equal(healthyBoxRes.status, 201);
      healthyWarehouseBoxId = healthyBoxRes.body.data.id;

      const packRes = await api('POST', `/cold-boxes/${quarWarehouseBoxId}/pack`, {
        items: [{ batch_id: quarWarehouseBatchId, quantity_doses: 100 }]
      }, tokens.gudangSby);
      assert.equal(packRes.status, 200);

      // Laporkan insiden kerusakan suhu ekstrem (+11.8°C) dari sensor/simulator
      const breachRes = await api(
        'POST',
        `/simulator/boxes/${quarWarehouseBoxId}/temperature`,
        { temperature_c: 11.8, note: 'Kompresor kotak mati mendadak' },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(breachRes.status, 200);
      assert.equal(breachRes.body.data.alarm_triggered, true);
      warehouseAlarmId = breachRes.body.data.alarm.id;

      // Cross-region & role guard sebelum karantina
      const mlgBlocked = await api('POST', `/alarms/${warehouseAlarmId}/quarantine`, {
        cause: 'Uji akses lintas gudang',
        exposure_duration_text: '15 menit'
      }, tokens.gudangMlg);
      assert.equal(mlgBlocked.status, 403);

      const prodBlocked = await api('POST', `/alarms/${warehouseAlarmId}/quarantine`, {
        cause: 'Produsen tidak boleh karantina kotak gudang',
        exposure_duration_text: '15 menit'
      }, tokens.prodBio);
      assert.equal(prodBlocked.status, 403);

      // Pengelola Gudang melaporkan form insiden & menekan aksi Lock Karantina
      const quarRes = await api('POST', `/alarms/${warehouseAlarmId}/quarantine`, {
        cause: 'Kerusakan unit pendingin kotak',
        exposure_duration_text: '45 menit',
        resolution_notes: 'Segel inspeksi terpasang, foto kondisi dicatat pengelola gudang.'
      }, tokens.gudangSby);
      assert.equal(quarRes.status, 200);
      assert.ok(quarRes.body.data.locked_batch_ids.includes(quarWarehouseBatchId));

      const dbBatch = db.prepare('SELECT status FROM batches WHERE id = ?').get(quarWarehouseBatchId);
      const dbBox = db.prepare('SELECT health_status FROM cold_boxes WHERE id = ?').get(quarWarehouseBoxId);
      const dbAlarm = db.prepare('SELECT status, resolution_action, resolution_notes FROM temperature_alarms WHERE id = ?').get(warehouseAlarmId);
      assert.equal(dbBatch.status, 'terkarantina');
      assert.equal(dbBox.health_status, 'terkarantina');
      assert.equal(dbAlarm.status, 'dikarantina');
      assert.equal(dbAlarm.resolution_action, 'Karantina Isi Kotak');
      assert.ok(dbAlarm.resolution_notes.includes('Kerusakan unit pendingin kotak'));
      assert.ok(dbAlarm.resolution_notes.includes('45 menit'));

      // Karantina ulang pada alarm yang sudah dikarantina harus ditolak 422
      const duplicateQuar = await api('POST', `/alarms/${warehouseAlarmId}/quarantine`, {
        cause: 'Ulang karantina'
      }, tokens.gudangSby);
      assert.equal(duplicateQuar.status, 422);
    });

    await test('AC3 (Blokir Otomatis): Batch & kotak terkarantina diblokir dari packing, FEFO preview, dan distribusi', async () => {
      // 1. Blokir pengemasan langsung atas batch terkarantina
      const packQuarBatch = await api('POST', `/cold-boxes/${healthyWarehouseBoxId}/pack`, {
        items: [{ batch_id: quarWarehouseBatchId, quantity_doses: 50 }]
      }, tokens.gudangSby);
      assert.equal(packQuarBatch.status, 422);
      assert.equal(packQuarBatch.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');

      // 2. Blokir pengemasan ke dalam kotak terkarantina menggunakan batch sehat
      const healthyBatch = db.prepare(`
        SELECT id FROM batches
        WHERE warehouse_id = 1 AND vaccine_id = 1 AND status = 'tersedia' AND available_quantity >= 50
        ORDER BY expiry_date ASC, id ASC LIMIT 1
      `).get();
      assert.ok(healthyBatch, 'Harus ada batch BCG sehat untuk uji pemblokiran kotak terkarantina');

      const packQuarBox = await api('POST', `/cold-boxes/${quarWarehouseBoxId}/pack`, {
        items: [{ batch_id: healthyBatch.id, quantity_doses: 20 }]
      }, tokens.gudangSby);
      assert.equal(packQuarBox.status, 422);
      assert.equal(packQuarBox.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');

      // 3. Buat pesanan Puskesmas Wonokromo & setujui lewat Dinkes
      const ordRes = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Pesanan uji blokir batch terkarantina PBI 10',
        items: [{ vaccine_id: 1, requested_doses: 40 }]
      }, tokens.pkmWnk);
      assert.equal(ordRes.status, 201);
      const ordId = ordRes.body.data.id;
      const ordItemId = ordRes.body.data.items[0].id;

      const appRes = await api('PATCH', `/requisitions/${ordId}/review`, { decision: 'approve' }, tokens.dinkes);
      assert.equal(appRes.status, 200);

      // 4. FEFO preview otomatis melewati batch terkarantina
      const fefoRes = await api('POST', `/requisitions/${ordId}/fefo-preview`, {}, tokens.gudangSby);
      assert.equal(fefoRes.status, 200);
      const planItem = fefoRes.body.data.plan_items[0];
      assert.equal(
        planItem.allocations.some((a) => a.batch_id === quarWarehouseBatchId),
        false,
        'FEFO preview tidak boleh mengalokasikan batch terkarantina'
      );
      assert.ok(
        planItem.quarantined_skipped.some((qb) => qb.batch_id === quarWarehouseBatchId),
        'Batch terkarantina harus tercatat pada quarantined_skipped'
      );
      assert.equal(
        fefoRes.body.data.available_boxes.some((b) => b.id === quarWarehouseBoxId),
        false,
        'Kotak terkarantina tidak boleh muncul di daftar kotak siap kemas'
      );

      // 5. Paksa kirim batch terkarantina lewat pack-and-dispatch -> ditolak 422 ERR_QUARANTINED_BATCH_BLOCKED
      const blockedDispBatch = await api('POST', `/requisitions/${ordId}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: healthyWarehouseBoxId,
          items: [{ requisition_item_id: ordItemId, batch_id: quarWarehouseBatchId, quantity_doses: 40 }]
        }],
        courier_name: 'Kurir Uji Blokir',
        vehicle_plate: 'L 1010 BL',
        driver_phone: '081210101010',
        eta_date: '2027-01-15'
      }, tokens.gudangSby);
      assert.equal(blockedDispBatch.status, 422);
      assert.equal(blockedDispBatch.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');

      // 6. Paksa kirim menggunakan kotak terkarantina -> ditolak 422
      const blockedDispBox = await api('POST', `/requisitions/${ordId}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: quarWarehouseBoxId,
          items: [{ requisition_item_id: ordItemId, batch_id: healthyBatch.id, quantity_doses: 40 }]
        }],
        courier_name: 'Kurir Uji Blokir',
        vehicle_plate: 'L 1010 BL',
        driver_phone: '081210101010',
        eta_date: '2027-01-15'
      }, tokens.gudangSby);
      assert.equal(blockedDispBox.status, 422);
    });

    await test('AC1-AC3 (Puskesmas): Pelaporan insiden suhu in-transit oleh Petugas Puskesmas & blokir pemakaian BAST bermasalah', async () => {
      // Skenario A: Petugas Puskesmas Kepanjen melaporkan insiden suhu pada kiriman BOX-MLG-01 -> karantina
      const mlgBreach = await api(
        'POST',
        '/simulator/boxes/4/temperature',
        { temperature_c: 10.6, note: 'Pintu thermo-box transit terbuka saat perjalanan' },
        null,
        { 'X-Simulator-Key': SIMULATOR_API_KEY }
      );
      assert.equal(mlgBreach.status, 200);
      assert.equal(mlgBreach.body.data.alarm_triggered, true);

      const pkmQuar = await api('POST', `/alarms/${mlgBreach.body.data.alarm.id}/quarantine`, {
        cause: 'Paparan panas selama perjalanan',
        exposure_duration_text: '25 menit',
        resolution_notes: 'Dilaporkan Petugas Puskesmas Kepanjen sebelum vaksin digunakan.'
      }, tokens.pkmKpj);
      assert.equal(pkmQuar.status, 200);

      const mlgBoxAfter = db.prepare('SELECT health_status FROM cold_boxes WHERE id = 4').get();
      const mlgShipAfter = db.prepare('SELECT status FROM shipments WHERE id = 1').get();
      assert.equal(mlgBoxAfter.health_status, 'terkarantina');
      assert.equal(mlgShipAfter.status, 'terkarantina');

      // Skenario B: Kiriman baru ke Puskesmas Wonokromo diterima dengan BAST suhu_bermasalah -> terblokir dari pemakaian harian
      const wnkOrd = (await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Uji BAST suhu bermasalah PBI 10',
        items: [{ vaccine_id: 1, requested_doses: 30 }]
      }, tokens.pkmWnk)).body.data;
      await api('PATCH', `/requisitions/${wnkOrd.id}/review`, { decision: 'approve' }, tokens.dinkes);

      const badBatch = (await api('POST', '/batches/inbound', {
        batch_code: `LOT-PBI10-BAST-${Date.now().toString().slice(-4)}`,
        vaccine_id: 1,
        quantity: 30,
        expiry_date: '2027-02-01',
        arrival_temp_c: 4.0,
        storage_location: 'Lemari Uji BAST PBI 10'
      }, tokens.gudangSby)).body.data;

      const transitBox = (await api('POST', '/cold-boxes', {
        box_code: `BOX-PBI10-BAST-${Date.now().toString().slice(-4)}`,
        label: 'Kotak Uji BAST Rusak PBI 10',
        box_category: 'transit_puskesmas'
      }, tokens.gudangSby)).body.data;

      // Pastikan badBatch punya expiry paling dekat jika FEFO memeriksa
      db.prepare("UPDATE batches SET expiry_date = '2026-12-20' WHERE id = ?").run(badBatch.id);

      const dispRes = await api('POST', `/requisitions/${wnkOrd.id}/pack-and-dispatch`, {
        box_allocations: [{
          box_id: transitBox.id,
          items: [{ requisition_item_id: wnkOrd.items[0].id, batch_id: badBatch.id, quantity_doses: 30 }]
        }],
        courier_name: 'Kurir Uji BAST',
        vehicle_plate: 'L 1011 BA',
        driver_phone: '081210101011',
        eta_date: '2027-01-16'
      }, tokens.gudangSby);
      assert.equal(dispRes.status, 201);

      const bastBadRes = await api('POST', `/shipments/${dispRes.body.data.id}/bast`, {
        receiver_name: 'Ns. Rina Puspita',
        condition_status: 'suhu_bermasalah',
        arrival_temp_c: 12.2,
        notes: 'Suhu tiba +12.2°C, vaksin dikunci karantina dan dilarang disuntikkan.'
      }, tokens.pkmWnk);
      assert.equal(bastBadRes.status, 201);
      assert.equal(bastBadRes.body.data.quarantined, true);

      const badBoxAfter = db.prepare('SELECT health_status FROM cold_boxes WHERE id = ?').get(transitBox.id);
      const badBoxItemAfter = db.prepare('SELECT status FROM box_items WHERE box_id = ? AND batch_id = ? ORDER BY id DESC LIMIT 1').get(transitBox.id, badBatch.id);
      const badShipAfter = db.prepare('SELECT status FROM shipments WHERE id = ?').get(dispRes.body.data.id);
      const badReqAfter = db.prepare('SELECT status FROM requisitions WHERE id = ?').get(wnkOrd.id);
      assert.equal(badBoxAfter.health_status, 'terkarantina');
      assert.equal(badBoxItemAfter.status, 'terkarantina');
      assert.equal(badShipAfter.status, 'terkarantina');
      assert.equal(badReqAfter.status, 'terkarantina_pengiriman');

      // Pemakaian harian Puskesmas untuk batch yang dikarantina saat BAST ditolak (tidak masuk stok layak pakai fasilitas)
      const jakartaParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(new Date());
      const pv = Object.fromEntries(jakartaParts.map((p) => [p.type, p.value]));
      const todayIso = `${pv.year}-${pv.month}-${pv.day}`;

      const usageList = await api('GET', `/facility-usage?date=${todayIso}`, null, tokens.pkmWnk);
      assert.equal(usageList.status, 200);
      assert.equal(
        usageList.body.data.batches.some((b) => b.batch_id === badBatch.id),
        false,
        'Batch dari kiriman BAST suhu_bermasalah tidak boleh tersedia di saldo pemakaian Puskesmas'
      );

      const usageBlocked = await api('POST', '/facility-usage', {
        immunization_date: todayIso,
        batch_id: badBatch.id,
        administered_doses: 5,
        wasted_doses: 0
      }, tokens.pkmWnk);
      assert.equal(usageBlocked.status, 403);
      assert.equal(usageBlocked.body.error_code, 'ERR_FORBIDDEN_SCOPE');
    });

    await test('Guard penyelesaian karantina batch vs kotak terkarantina berjalan konsisten', async () => {
      // Tidak boleh dispose batch selama masih terikat dalam kotak terkarantina
      const blockedDispose = await api('POST', `/batches/${quarWarehouseBatchId}/resolve-quarantine`, {
        action: 'dispose',
        notes: 'Mencoba musnahkan sebelum kotak diselesaikan'
      }, tokens.gudangSby);
      assert.equal(blockedDispose.status, 422);

      // Selesaikan karantina kotak -> kemudian batch bisa diselesaikan
      const relBox = await api('POST', `/cold-boxes/${quarWarehouseBoxId}/release-quarantine`, {
        action: 'dispose_items',
        notes: 'Isi terpapar diamankan'
      }, tokens.gudangSby);
      assert.equal(relBox.status, 200);

      const resBatch = await api('POST', `/batches/${quarWarehouseBatchId}/resolve-quarantine`, {
        action: 'dispose',
        notes: 'Batch dimusnahkan sesuai berita acara PBI 10'
      }, tokens.gudangSby);
      assert.equal(resBatch.status, 200);
      assert.equal(resBatch.body.data.status, 'rusak');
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
  console.log(`PBI 10 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(70));
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
