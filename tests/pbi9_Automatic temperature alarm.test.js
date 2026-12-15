const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPbiTestServer } = require('./helpers/pbiTestServer');
const { SIMULATOR_API_KEY } = require('../backend/middlewares/simulatorAuth');

test('PBI 9 creates an excursion alarm and records a mitigation action', async () => {
  const context = await createPbiTestServer();

  try {
    const gudangToken = await context.login('gudang.surabaya@farmasi.id');
    const boxResponse = await context.api('POST', '/cold-boxes', {
      box_code: `BOX-PBI9-${Date.now()}`,
      label: 'Thermo-Box Alarm PBI 9',
      box_category: 'transit_puskesmas'
    }, gudangToken);
    assert.equal(boxResponse.status, 201);

    const excursion = await context.api('POST', '/alarms/simulate-excursion', {
      box_id: boxResponse.body.data.id
    }, gudangToken);
    assert.equal(excursion.status, 200);
    assert.equal(excursion.body.data.log.temperature_c, 9.4);
    assert.ok(excursion.body.data.alarm, 'an out-of-range reading should create an alarm');

    const alarmsResponse = await context.api('GET', '/alarms', null, gudangToken);
    assert.equal(alarmsResponse.status, 200);
    const alarm = alarmsResponse.body.data.find(
      (row) => row.id === excursion.body.data.alarm.id
    );
    assert.ok(alarm, 'the generated alarm should be visible in alarm history');
    assert.equal(alarm.box_id, boxResponse.body.data.id);
    assert.ok(alarm.excursion_elapsed_seconds >= 0);

    const coldBoxResponse = await context.api('POST', '/cold-boxes', {
      box_code: `BOX-PBI9-COLD-${Date.now()}`,
      label: 'Thermo-Box Cold Alarm PBI 9',
      box_category: 'transit_puskesmas'
    }, gudangToken);
    assert.equal(coldBoxResponse.status, 201);

    for (const safeTemperature of [2.0, 8.0]) {
      const safeReading = await context.api(
        'POST',
        `/simulator/boxes/${coldBoxResponse.body.data.id}/temperature`,
        { temperature_c: safeTemperature },
        null,
        { 'x-simulator-key': SIMULATOR_API_KEY }
      );
      assert.equal(safeReading.status, 200);
      assert.equal(safeReading.body.data.alarm_triggered, false);
    }

    const coldExcursion = await context.api(
      'POST',
      `/simulator/boxes/${coldBoxResponse.body.data.id}/temperature`,
      { temperature_c: 1.9 },
      null,
      { 'x-simulator-key': SIMULATOR_API_KEY }
    );
    assert.equal(coldExcursion.status, 200);
    assert.equal(coldExcursion.body.data.alarm_triggered, true);
    assert.equal(coldExcursion.body.data.alarm.breach_type, 'terlalu_dingin');

    const mitigation = await context.api('PATCH', `/alarms/${alarm.id}/mitigate`, {
      resolution_action: 'Penggantian Ice-Pack',
      resolution_notes: 'Pendingin telah diganti pada uji otomatis.'
    }, gudangToken);
    assert.equal(mitigation.status, 200);
    assert.equal(mitigation.body.data.resolution_action, 'Penggantian Ice-Pack');
    assert.equal(
      mitigation.body.data.resolution_notes,
      'Pendingin telah diganti pada uji otomatis.'
    );

    const storedAlarm = context.db.prepare(`
      SELECT resolution_action, resolution_notes FROM temperature_alarms WHERE id = ?
    `).get(alarm.id);
    assert.equal(storedAlarm.resolution_action, 'Penggantian Ice-Pack');
    assert.equal(storedAlarm.resolution_notes, 'Pendingin telah diganti pada uji otomatis.');
  } finally {
    await context.close();
  }
});
