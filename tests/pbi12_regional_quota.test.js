const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi12_test_${Date.now()}.sqlite`);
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
  console.log('VAXCHAIN ID - PBI 12 AUTOMATED TEST SUITE (REGIONAL ALLOCATION QUOTA APPROVAL)');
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

    let sbyOrderId = null;
    let sbyOrderItemId = null;
    let mlgOrderId = null;
    let mlgOrderItemId = null;

    await test('Admin Dinkes dapat meninjau stok & permintaan lintas wilayah (Surabaya, Malang, Jember)', async () => {
      const overviewRes = await api('GET', '/overview', null, tokens.dinkes);
      assert.equal(overviewRes.status, 200);
      assert.ok(overviewRes.body.data.warehouses.length >= 3, 'Overview harus menampilkan 3 gudang regional');
      for (const wh of overviewRes.body.data.warehouses) {
        assert.equal(typeof wh.available_doses, 'number');
        assert.equal(typeof wh.capacity_doses, 'number');
        assert.equal(typeof wh.remaining_capacity_doses, 'number');
      }

      const provStockRes = await api('GET', '/stock-dashboard?location_type=warehouse&location_id=all', null, tokens.dinkes);
      assert.equal(provStockRes.status, 200);
      assert.ok(provStockRes.body.data.batches.length > 0);

      const sbyReqs = await api('GET', '/requisitions?region_id=2', null, tokens.dinkes);
      const mlgReqs = await api('GET', '/requisitions?region_id=3', null, tokens.dinkes);
      assert.equal(sbyReqs.status, 200);
      assert.equal(mlgReqs.status, 200);
      assert.ok(sbyReqs.body.data.every((r) => r.region_id === 2));
      assert.ok(mlgReqs.body.data.every((r) => r.region_id === 3));
    });

    await test('RBAC & Validasi Peninjauan Kuota Regional hanya mengizinkan Admin Dinkes', async () => {
      // Buat 2 permintaan dari wilayah berbeda (Surabaya & Malang)
      const sbyCreate = await api('POST', '/requisitions', {
        urgency: 'mendesak',
        notes: 'Permintaan kuota regional Surabaya PBI 12',
        items: [{ vaccine_id: 1, requested_doses: 500, physical_stock_doses: 40, need_reason: 'Stok Menipis' }]
      }, tokens.pkmWnk);
      assert.equal(sbyCreate.status, 201);
      sbyOrderId = sbyCreate.body.data.id;
      sbyOrderItemId = sbyCreate.body.data.items[0].id;

      const mlgCreate = await api('POST', '/requisitions', {
        urgency: 'biasa',
        notes: 'Permintaan kuota regional Malang PBI 12',
        items: [{ vaccine_id: 1, requested_doses: 400, physical_stock_doses: 80, need_reason: 'Imunisasi Rutin' }]
      }, tokens.pkmKpj);
      assert.equal(mlgCreate.status, 201);
      mlgOrderId = mlgCreate.body.data.id;
      mlgOrderItemId = mlgCreate.body.data.items[0].id;

      // Non-dinkes ditolak 403 saat mencoba menyetujui kuota
      for (const nonDinkes of [tokens.pkmWnk, tokens.gudangSby, tokens.prodBio]) {
        const denied = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
          decision: 'approve',
          approved_items: [{ item_id: sbyOrderItemId, approved_doses: 300 }]
        }, nonDinkes);
        assert.equal(denied.status, 403);
      }

      // Validasi input review: approved_doses <= 0 atau keputusan tidak valid -> 400
      const zeroApproved = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
        decision: 'approve',
        approved_items: [{ item_id: sbyOrderItemId, approved_doses: 0 }]
      }, tokens.dinkes);
      assert.equal(zeroApproved.status, 400);
      assert.equal(zeroApproved.body.error_code, 'ERR_BAD_REQUEST');

      const badDecision = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
        decision: 'tunda'
      }, tokens.dinkes);
      assert.equal(badDecision.status, 400);

      const overRequested = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
        decision: 'approve',
        approved_items: [{ item_id: sbyOrderItemId, approved_doses: 600 }]
      }, tokens.dinkes);
      assert.equal(overRequested.status, 422);
      assert.equal(overRequested.body.error_code, 'ERR_DOMAIN_VALIDATION');
    });

    await test('Admin Dinkes dapat menyetujui alokasi kuota proporsional antar-wilayah & terikat pada FEFO gudang', async () => {
      // Sesuaikan kuota proporsional: Surabaya 500 -> 320 dosis, Malang 400 -> 280 dosis
      const appSby = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
        decision: 'approve',
        approved_items: [{ item_id: sbyOrderItemId, approved_doses: 320 }]
      }, tokens.dinkes);
      assert.equal(appSby.status, 200);
      assert.equal(appSby.body.data.status, 'disetujui_dinkes');
      assert.equal(appSby.body.data.items[0].requested_doses, 500);
      assert.equal(appSby.body.data.items[0].approved_doses, 320);

      const appMlg = await api('PATCH', `/requisitions/${mlgOrderId}/review`, {
        decision: 'approve',
        approved_items: [{ item_id: mlgOrderItemId, approved_doses: 280 }]
      }, tokens.dinkes);
      assert.equal(appMlg.status, 200);
      assert.equal(appMlg.body.data.status, 'disetujui_dinkes');
      assert.equal(appMlg.body.data.items[0].approved_doses, 280);

      // Verifikasi database mencatat reviewer & timestamp persetujuan
      const dbReqSby = db.prepare('SELECT status, reviewed_by_user_id, reviewed_at FROM requisitions WHERE id = ?').get(sbyOrderId);
      assert.equal(dbReqSby.status, 'disetujui_dinkes');
      assert.ok(dbReqSby.reviewed_by_user_id > 0);
      assert.ok(dbReqSby.reviewed_at);

      // Verifikasi review ulang pesanan yang sudah disetujui ditolak 422
      const reReview = await api('PATCH', `/requisitions/${sbyOrderId}/review`, {
        decision: 'approve'
      }, tokens.dinkes);
      assert.equal(reReview.status, 422);

      // Verifikasi FEFO preview gudang Surabaya dan Malang memakai kuota yang disetujui (320 & 280), bukan requested_doses (500 & 400)
      const sbyFefo = await api('POST', `/requisitions/${sbyOrderId}/fefo-preview`, {}, tokens.gudangSby);
      assert.equal(sbyFefo.status, 200);
      assert.equal(sbyFefo.body.data.plan_items[0].needed_doses, 320);

      const mlgFefo = await api('POST', `/requisitions/${mlgOrderId}/fefo-preview`, {}, tokens.gudangMlg);
      assert.equal(mlgFefo.status, 200);
      assert.equal(mlgFefo.body.data.plan_items[0].needed_doses, 280);

      // Verifikasi notifikasi terisolasi per wilayah (Gudang Malang tidak menerima notifikasi pesanan Surabaya)
      const mlgNotifs = await api('GET', '/notifications', null, tokens.gudangMlg);
      assert.equal(
        mlgNotifs.body.data.some((n) => n.reference_type === 'requisition' && n.reference_id === sbyOrderId),
        false,
        'Notifikasi alokasi wilayah Surabaya tidak boleh bocor ke Gudang Malang'
      );
    });

    await test('Penolakan permintaan kuota mewajibkan alasan penolakan dan mengunci status ditolak', async () => {
      const rejOrdRes = await api('POST', '/requisitions', {
        urgency: 'biasa',
        notes: 'Permintaan berlebih untuk uji penolakan kuota PBI 12',
        items: [{ vaccine_id: 1, requested_doses: 900 }]
      }, tokens.pkmWnk);
      assert.equal(rejOrdRes.status, 201);
      const rejOrdId = rejOrdRes.body.data.id;

      // Tolak tanpa alasan -> 400 ERR_BAD_REQUEST
      const missingReason = await api('PATCH', `/requisitions/${rejOrdId}/review`, {
        decision: 'reject',
        rejection_reason: '   '
      }, tokens.dinkes);
      assert.equal(missingReason.status, 400);

      // Tolak dengan alasan proporsionalitas kuota regional -> 200
      const rejected = await api('PATCH', `/requisitions/${rejOrdId}/review`, {
        decision: 'reject',
        rejection_reason: 'Kuota regional wilayah Surabaya bulan ini dialihkan untuk wilayah prioritas KLB.'
      }, tokens.dinkes);
      assert.equal(rejected.status, 200);
      assert.equal(rejected.body.data.status, 'ditolak');
      assert.ok(rejected.body.data.rejection_reason.includes('Kuota regional'));

      // Gudang ditolak 403 & Dinkes ditolak 422 jika mencoba FEFO untuk pesanan yang ditolak
      const gudangBlockedFefo = await api('POST', `/requisitions/${rejOrdId}/fefo-preview`, {}, tokens.gudangSby);
      assert.equal(gudangBlockedFefo.status, 403);
      const dinkesBlockedFefo = await api('POST', `/requisitions/${rejOrdId}/fefo-preview`, {}, tokens.dinkes);
      assert.equal(dinkesBlockedFefo.status, 422);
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
  console.log(`PBI 12 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(70));
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
