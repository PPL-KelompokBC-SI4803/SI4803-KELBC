const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi11_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { db } = require('../backend/config/database');

async function request(baseUrl, method, urlPath, body, token) {
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const responseBody = await response.json();
  return { status: response.status, body: responseBody };
}

async function login(baseUrl, email) {
  const response = await request(baseUrl, 'POST', '/auth/login', {
    identifier: email,
    password: 'Password123!'
  });
  assert.equal(response.status, 200, `Login failed for ${email}`);
  return response.body.token;
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function run() {
  console.log('VAXCHAIN ID - PBI 11 AUTOMATED TEST: REQUISITION');

  seedDatabase({ reset: true });
  const server = await startBackendServer(0);
  const baseUrl = `http://localhost:${server.address().port}/api`;

  try {
    const puskesmasToken = await login(baseUrl, 'puskesmas.wonokromo@surabaya.go.id');
    const dinkesToken = await login(baseUrl, 'admin.dinkes@jatimprov.go.id');
    const gudangToken = await login(baseUrl, 'gudang.surabaya@farmasi.id');

    const foreignFacility = await request(baseUrl, 'POST', '/requisitions', {
      facility_id: 2,
      items: [{ vaccine_id: 1, requested_doses: 100 }]
    }, puskesmasToken);
    assert.equal(foreignFacility.status, 403);

    const invalidPhone = await request(baseUrl, 'POST', '/requisitions', {
      requester_name: 'Petugas PBI 11',
      requester_phone: 'invalid',
      needed_date: '2027-06-15',
      warehouse_id: 1,
      items: [{ vaccine_id: 1, requested_doses: 100 }]
    }, puskesmasToken);
    assert.equal(invalidPhone.status, 400);

    const create = await request(baseUrl, 'POST', '/requisitions', {
      requester_name: 'Petugas PBI 11',
      requester_phone: '081234567890',
      needed_date: '2027-06-15',
      warehouse_id: 1,
      urgency: 'mendesak',
      notes: 'Automated test PBI 11',
      items: [{
        vaccine_id: 1,
        requested_doses: 250,
        physical_stock_doses: 40,
        need_reason: 'Stok Menipis'
      }]
    }, puskesmasToken);
    assert.equal(create.status, 201);
    assert.equal(create.body.data.status, 'menunggu_persetujuan');
    assert.equal(create.body.data.requester_name, 'Petugas PBI 11');
    assert.equal(create.body.data.items[0].requested_doses, 250);
    assert.equal(create.body.data.items[0].physical_stock_doses, 40);

    const requisitionId = create.body.data.id;
    const gudangBeforeReview = await request(baseUrl, 'GET', `/requisitions/${requisitionId}`, undefined, gudangToken);
    assert.equal(gudangBeforeReview.status, 403);

    const forbiddenReview = await request(baseUrl, 'PATCH', `/requisitions/${requisitionId}/review`, {
      decision: 'approve'
    }, gudangToken);
    assert.equal(forbiddenReview.status, 403);

    const approve = await request(baseUrl, 'PATCH', `/requisitions/${requisitionId}/review`, {
      decision: 'approve'
    }, dinkesToken);
    assert.equal(approve.status, 200);
    assert.equal(approve.body.data.status, 'disetujui_dinkes');
    assert.equal(approve.body.data.items[0].approved_doses, 250);

    const gudangAfterReview = await request(baseUrl, 'GET', `/requisitions/${requisitionId}`, undefined, gudangToken);
    assert.equal(gudangAfterReview.status, 200);
    assert.equal(gudangAfterReview.body.data.status, 'disetujui_dinkes');

    const persisted = db.prepare('SELECT status, requester_name, requester_phone FROM requisitions WHERE id = ?').get(requisitionId);
    assert.deepEqual(
      { status: persisted.status, requester_name: persisted.requester_name, requester_phone: persisted.requester_phone },
      { status: 'disetujui_dinkes', requester_name: 'Petugas PBI 11', requester_phone: '081234567890' }
    );

    const negOrder = await request(baseUrl, 'POST', '/requisitions', {
      items: [{ vaccine_id: 1, requested_doses: -1 }]
    }, puskesmasToken);
    assert.equal(negOrder.status, 400);

    const overPerVax = await request(baseUrl, 'POST', '/requisitions', {
      items: [{ vaccine_id: 1, requested_doses: 2001 }]
    }, puskesmasToken);
    assert.equal(overPerVax.status, 422);
    assert.equal(overPerVax.body.error_code, 'ERR_DOMAIN_VALIDATION');

    const dupOverPerVax = await request(baseUrl, 'POST', '/requisitions', {
      items: [
        { vaccine_id: 1, requested_doses: 1200 },
        { vaccine_id: 1, requested_doses: 1200 }
      ]
    }, puskesmasToken);
    assert.equal(dupOverPerVax.status, 422);
    assert.equal(dupOverPerVax.body.error_code, 'ERR_DOMAIN_VALIDATION');

    const overTotalOrder = await request(baseUrl, 'POST', '/requisitions', {
      items: [
        { vaccine_id: 1, requested_doses: 2000 },
        { vaccine_id: 2, requested_doses: 2000 },
        { vaccine_id: 3, requested_doses: 1500 }
      ]
    }, puskesmasToken);
    assert.equal(overTotalOrder.status, 422);
    assert.equal(overTotalOrder.body.error_code, 'ERR_DOMAIN_VALIDATION');

    console.log('  PASS: Puskesmas can submit a complete requisition');
    console.log('  PASS: Invalid scope, negative doses, and facility order limits are rejected');
    console.log('  PASS: Invalid scope and input are rejected');
    console.log('  PASS: Only Dinkes can approve and Gudang receives it afterward');
    console.log('PBI 11 AUTOMATED TEST: ALL CHECKS PASSED');
  } finally {
    await closeServer(server);
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(testDbPath + suffix);
      } catch (_) {}
    }
  }
}

run().catch((error) => {
  console.error('PBI 11 AUTOMATED TEST FAILED:', error);
  process.exit(1);
});
