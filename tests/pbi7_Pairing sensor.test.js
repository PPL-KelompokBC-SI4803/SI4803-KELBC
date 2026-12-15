const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPbiTestServer } = require('./helpers/pbiTestServer');

test('PBI 7 pairs an IoT sensor to a packed thermo-box and records its baseline', async () => {
  const context = await createPbiTestServer();

  try {
    const gudangToken = await context.login('gudang.surabaya@farmasi.id');
    const otherWarehouseToken = await context.login('gudang.malang@farmasi.id');
    const warehouse = context.db.prepare(`
      SELECT warehouse_id FROM users WHERE email = 'gudang.surabaya@farmasi.id'
    `).get();
    const batch = context.db.prepare(`
      SELECT id FROM batches
      WHERE warehouse_id = ? AND status = 'tersedia' AND available_quantity > 0
        AND expiry_date >= date('now', 'localtime')
      ORDER BY expiry_date ASC, id ASC LIMIT 1
    `).get(warehouse.warehouse_id);
    assert.ok(batch, 'seed data should include an unexpired vaccine batch');

    const boxResponse = await context.api('POST', '/cold-boxes', {
      box_code: `BOX-PBI7-${Date.now()}`,
      label: 'Thermo-Box PBI 7',
      box_category: 'transit_puskesmas'
    }, gudangToken);
    assert.equal(boxResponse.status, 201);
    const box = boxResponse.body.data;

    const packResponse = await context.api('POST', `/cold-boxes/${box.id}/pack`, {
      items: [{ batch_id: batch.id, quantity_doses: 1 }]
    }, gudangToken);
    assert.equal(packResponse.status, 200);

    const pairResponse = await context.api('POST', `/cold-boxes/${box.id}/pair-sensor`, {
      sensor_id: 'SENS-IOT-092'
    }, gudangToken);
    assert.equal(pairResponse.status, 200);
    assert.equal(pairResponse.body.data.sensor_id, 'SENS-IOT-092');
    assert.equal(pairResponse.body.data.sensor_status, 'Active Tracking');
    assert.ok(pairResponse.body.data.paired_at);

    const baseline = context.db.prepare(`
      SELECT temperature_c, note FROM temperature_logs
      WHERE box_id = ? AND source = 'sensor'
      ORDER BY id DESC LIMIT 1
    `).get(box.id);
    assert.ok(baseline, 'pairing should create an initial sensor temperature log');
    assert.equal(baseline.temperature_c, packResponse.body.data.current_temp_c);
    assert.match(baseline.note, /batch muatan:/);

    const unavailableSensors = await context.api(
      'GET',
      '/cold-boxes/sensors/available',
      null,
      gudangToken
    );
    assert.equal(unavailableSensors.status, 200);
    assert.equal(
      unavailableSensors.body.data.some((sensor) => sensor.sensor_id === 'SENS-IOT-092'),
      false,
      'a paired sensor must no longer appear as available'
    );

    const duplicateBoxPair = await context.api(
      'POST',
      `/cold-boxes/${box.id}/pair-sensor`,
      { sensor_id: 'SENS-IOT-104' },
      gudangToken
    );
    assert.equal(duplicateBoxPair.status, 409);

    const outOfScopePair = await context.api(
      'POST',
      `/cold-boxes/${box.id}/pair-sensor`,
      { sensor_id: 'SENS-IOT-104' },
      otherWarehouseToken
    );
    assert.equal(outOfScopePair.status, 403);
  } finally {
    await context.close();
  }
});
