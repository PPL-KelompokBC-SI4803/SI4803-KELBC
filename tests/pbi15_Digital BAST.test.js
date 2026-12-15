const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPbiTestServer } = require('./helpers/pbiTestServer');

const validPngSignature = 'data:image/png;base64,iVBORw0KGgo=';

test('PBI 15 validates both digital signatures and records the BAST on receipt', async () => {
  const context = await createPbiTestServer();

  try {
    const puskesmasToken = await context.login('puskesmas.wonokromo@surabaya.go.id');
    const dinkesToken = await context.login('admin.dinkes@jatimprov.go.id');
    const gudangToken = await context.login('gudang.surabaya@farmasi.id');

    const requisition = await context.api('POST', '/requisitions', {
      urgency: 'biasa',
      notes: 'Pengujian BAST digital PBI 15',
      items: [{ vaccine_id: 1, requested_doses: 1 }]
    }, puskesmasToken);
    assert.equal(requisition.status, 201);
    const requisitionId = requisition.body.data.id;
    const requisitionItem = requisition.body.data.items[0];

    const approval = await context.api(
      'PATCH',
      `/requisitions/${requisitionId}/review`,
      { decision: 'approve' },
      dinkesToken
    );
    assert.equal(approval.status, 200);

    const warehouse = context.db.prepare(`
      SELECT warehouse_id FROM users WHERE email = 'gudang.surabaya@farmasi.id'
    `).get();
    const batch = context.db.prepare(`
      SELECT id FROM batches
      WHERE warehouse_id = ? AND vaccine_id = 1 AND status = 'tersedia'
        AND available_quantity > 0 AND expiry_date >= date('now', 'localtime')
      ORDER BY expiry_date ASC, id ASC LIMIT 1
    `).get(warehouse.warehouse_id);
    assert.ok(batch, 'seed data should include an eligible BCG batch');

    const boxResponse = await context.api('POST', '/cold-boxes', {
      box_code: `BOX-PBI15-${Date.now()}`,
      label: 'Thermo-Box BAST PBI 15',
      box_category: 'transit_puskesmas'
    }, gudangToken);
    assert.equal(boxResponse.status, 201);

    const dispatch = await context.api(
      'POST',
      `/requisitions/${requisitionId}/pack-and-dispatch`,
      {
        box_allocations: [{
          box_id: boxResponse.body.data.id,
          items: [{
            requisition_item_id: requisitionItem.id,
            batch_id: batch.id,
            quantity_doses: 1
          }]
        }],
        courier_name: 'Kurir Uji',
        vehicle_plate: 'L 1234 TEST',
        driver_phone: '08123456789',
        eta_date: '2027-01-10'
      },
      gudangToken
    );
    assert.equal(dispatch.status, 201);

    const invalidSignature = await context.api(
      'POST',
      `/shipments/${dispatch.body.data.id}/bast`,
      {
        receiver_name: 'Petugas Wonokromo',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5,
        recipient_signature_data: validPngSignature,
        courier_signature_data: 'not-an-image'
      },
      puskesmasToken
    );
    assert.equal(invalidSignature.status, 400);
    assert.equal(invalidSignature.body.error_code, 'ERR_BAD_REQUEST');

    const bastResponse = await context.api(
      'POST',
      `/shipments/${dispatch.body.data.id}/bast`,
      {
        receiver_name: 'Petugas Wonokromo',
        condition_status: 'baik_lengkap',
        arrival_temp_c: 4.5,
        notes: 'Suhu perjalanan terverifikasi aman.',
        recipient_signature_data: validPngSignature,
        courier_signature_data: validPngSignature
      },
      puskesmasToken
    );
    assert.equal(bastResponse.status, 201);
    assert.ok(bastResponse.body.data.bast.bast_number.startsWith('BAST-'));

    const storedBast = context.db.prepare(`
      SELECT receiver_signature_data, courier_signature_data, arrival_temp_c
      FROM bast_records WHERE shipment_id = ?
    `).get(dispatch.body.data.id);
    assert.equal(storedBast.receiver_signature_data, validPngSignature);
    assert.equal(storedBast.courier_signature_data, validPngSignature);
    assert.equal(storedBast.arrival_temp_c, 4.5);

    const completedShipment = await context.api(
      'GET',
      `/shipments/${dispatch.body.data.id}`,
      null,
      puskesmasToken
    );
    assert.equal(completedShipment.status, 200);
    assert.equal(completedShipment.body.data.status, 'diterima_bast');
  } finally {
    await context.close();
  }
});
