const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi8_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { db } = require('../backend/config/database');
const { SIMULATOR_API_KEY } = require('../backend/middlewares/simulatorAuth');

async function request(baseUrl, method, urlPath, body, headers = {}) {
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const responseBody = await response.json();
  return { status: response.status, body: responseBody };
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function run() {
  console.log('VAXCHAIN ID - PBI 8 AUTOMATED TEST: TELEMETRI & ALARM');

  seedDatabase({ reset: true });
  const server = await startBackendServer(0);
  const baseUrl = `http://localhost:${server.address().port}/api`;

  try {
    const box = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
    assert.ok(box, 'BOX-MLG-01 must exist in seed data');

    const breach = await request(
      baseUrl,
      'POST',
      `/simulator/boxes/${box.id}/temperature`,
      { temperature_c: 10.5, note: 'PBI 8 automated test' },
      { 'X-Simulator-Key': SIMULATOR_API_KEY }
    );
    assert.equal(breach.status, 200);
    assert.equal(breach.body.data.alarm_triggered, true);
    assert.equal(breach.body.data.log.is_breach, 1);

    const log = db
      .prepare("SELECT * FROM temperature_logs WHERE box_id = ? AND temperature_c = 10.5 ORDER BY id DESC LIMIT 1")
      .get(box.id);
    assert.ok(log, 'Breach temperature must be persisted');
    assert.equal(log.breach_type, 'terlalu_panas');

    const alarm = db
      .prepare("SELECT * FROM temperature_alarms WHERE box_id = ? AND status = 'aktif' ORDER BY id DESC LIMIT 1")
      .get(box.id);
    assert.ok(alarm, 'Active alarm must be created');
    assert.equal(alarm.extreme_temp_c, 10.5);
    assert.equal(JSON.parse(alarm.contained_vaccines_json).length, 2);

    const recipients = db.prepare(`
      SELECT DISTINCT u.id, u.email, r.role_name AS role, u.warehouse_id, u.facility_id
      FROM notifications n
      JOIN users u ON u.id = n.recipient_user_id
      JOIN roles r ON r.id = u.role_id
      WHERE n.reference_type = 'cold_box' AND n.reference_id = ?
    `).all(box.id);
    const recipientEmails = recipients.map((recipient) => recipient.email);
    assert.ok(recipientEmails.includes('admin.dinkes@jatimprov.go.id'));
    assert.ok(recipientEmails.includes('gudang.malang@farmasi.id'));
    assert.ok(recipientEmails.includes('puskesmas.kepanjen@malang.go.id'));
    assert.ok(!recipientEmails.includes('gudang.surabaya@farmasi.id'));

    const invalid = await request(
      baseUrl,
      'POST',
      `/simulator/boxes/${box.id}/temperature`,
      { temperature_c: null },
      { 'X-Simulator-Key': SIMULATOR_API_KEY }
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error_code, 'ERR_BAD_REQUEST');

    console.log('  PASS: Simulator breach is persisted and creates a scoped alarm');
    console.log('  PASS: Alarm notifications reach Dinkes, Malang warehouse, and Kepanjen only');
    console.log('  PASS: Invalid temperature is rejected');
    console.log('PBI 8 AUTOMATED TEST: ALL CHECKS PASSED');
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
  console.error('PBI 8 AUTOMATED TEST FAILED:', error);
  process.exit(1);
});
