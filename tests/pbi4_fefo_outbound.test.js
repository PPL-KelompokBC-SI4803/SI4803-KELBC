const assert = require('node:assert/strict');
const { createHybridSuiteContext, sleep } = require('./helpers/hybridPbiHarness');

function insertTestBatch(db, { code, vaccineId, warehouseId, regionId, qty, expiryDate, status = 'tersedia' }) {
  return Number(
    db.prepare(`
      INSERT INTO batches (
        batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, ?, 1, ?, ?, ?, ?, 0, ?, 4.0, 'Rak Uji FEFO', ?)
    `).run(code, vaccineId, warehouseId, regionId, qty, qty, expiryDate, status).lastInsertRowid
  );
}

async function run() {
  const ctx = await createHybridSuiteContext({
    prefix: 'pbi4',
    title: 'VAXCHAIN ID - PBI 4 (GALIH): FEFO OUTBOUND ALLOCATION & PACK-DISPATCH E2E'
  });
  const { db, runCase, api, apiLogin, runPhase2Browser, finish } = ctx;

  try {
    console.log('\n[PHASE 1] Backend API & Database Verification (PBI 4)');

    const dinkesToken = (await apiLogin('admin.dinkes@jatimprov.go.id')).token;
    const gudangSbyToken = (await apiLogin('gudang.surabaya@farmasi.id')).token;
    const gudangJbrToken = (await apiLogin('gudang.jember@farmasi.id')).token;
    const pkmWnkToken = (await apiLogin('puskesmas.wonokromo@surabaya.go.id')).token;
    const pkmAmbToken = (await apiLogin('puskesmas.ambulu@jember.go.id')).token;

    await runCase('PBI 4', 'FEFO preview & pack exclude quarantined/expired batches (422)', async () => {
      const stamp = Date.now();
      const expBatchId = insertTestBatch(db, {
        code: `LOT-EXP-PBI4-${stamp}`,
        vaccineId: 2,
        warehouseId: 3,
        regionId: 4,
        qty: 400,
        expiryDate: '2020-01-01',
        status: 'tersedia'
      });
      const quarBatchId = insertTestBatch(db, {
        code: `LOT-QUAR-PBI4-${stamp}`,
        vaccineId: 2,
        warehouseId: 3,
        regionId: 4,
        qty: 400,
        expiryDate: '2028-01-01',
        status: 'terkarantina'
      });

      const jbrBox = (
        await api(
          'POST',
          '/cold-boxes',
          {
            box_code: `BOX-JBR-PBI4-${stamp.toString().slice(-4)}`,
            label: 'Kotak Uji FEFO Jember',
            box_category: 'transit_puskesmas'
          },
          gudangJbrToken
        )
      ).body.data;

      const packExp = await api(
        'POST',
        `/cold-boxes/${jbrBox.id}/pack`,
        { items: [{ batch_id: expBatchId, quantity_doses: 100 }] },
        gudangJbrToken
      );
      assert.equal(packExp.status, 422);
      assert.equal(packExp.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const packQuar = await api(
        'POST',
        `/cold-boxes/${jbrBox.id}/pack`,
        { items: [{ batch_id: quarBatchId, quantity_doses: 100 }] },
        gudangJbrToken
      );
      assert.equal(packQuar.status, 422);
      assert.equal(packQuar.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');

      const jbrOrd = (
        await api(
          'POST',
          '/requisitions',
          { urgency: 'biasa', items: [{ vaccine_id: 2, requested_doses: 100 }] },
          pkmAmbToken
        )
      ).body.data;
      await api('PATCH', `/requisitions/${jbrOrd.id}/review`, { decision: 'approve' }, dinkesToken);

      const previewRes = await api('POST', `/requisitions/${jbrOrd.id}/fefo-preview`, {}, gudangJbrToken);
      assert.equal(previewRes.status, 422);
      assert.equal(previewRes.body.error_code, 'ERR_INSUFFICIENT_STOCK');
      assert.ok(previewRes.body.data.plan_items[0].expired_skipped.some((e) => e.batch_id === expBatchId));
      assert.ok(previewRes.body.data.plan_items[0].quarantined_skipped.some((q) => q.batch_id === quarBatchId));

      const dispatchQuar = await api(
        'POST',
        `/requisitions/${jbrOrd.id}/pack-and-dispatch`,
        {
          box_allocations: [
            { box_id: jbrBox.id, items: [{ requisition_item_id: jbrOrd.items[0].id, batch_id: quarBatchId, quantity_doses: 100 }] }
          ],
          courier_name: 'Pengantar Uji',
          vehicle_plate: 'P 1111 AA',
          driver_phone: '0812345670',
          eta_date: '2027-01-15'
        },
        gudangJbrToken
      );
      assert.equal(dispatchQuar.status, 422);
      assert.equal(dispatchQuar.body.error_code, 'ERR_QUARANTINED_BATCH_BLOCKED');

      const tieDate = '2028-09-15';
      const tie1 = insertTestBatch(db, {
        code: `LOT-TIE1-${stamp}`,
        vaccineId: 2,
        warehouseId: 3,
        regionId: 4,
        qty: 250,
        expiryDate: tieDate
      });
      const tie2 = insertTestBatch(db, {
        code: `LOT-TIE2-${stamp}`,
        vaccineId: 2,
        warehouseId: 3,
        regionId: 4,
        qty: 250,
        expiryDate: tieDate
      });

      const tieViolation = await api(
        'POST',
        `/requisitions/${jbrOrd.id}/pack-and-dispatch`,
        {
          box_allocations: [
            { box_id: jbrBox.id, items: [{ requisition_item_id: jbrOrd.items[0].id, batch_id: tie2, quantity_doses: 100 }] }
          ],
          courier_name: 'Pengantar Tie',
          vehicle_plate: 'P 7777 AA',
          driver_phone: '081234567',
          eta_date: '2027-01-15'
        },
        gudangJbrToken
      );
      assert.equal(tieViolation.status, 422);
      assert.equal(tieViolation.body.error_code, 'ERR_FEFO_VIOLATION');

      const tieOk = await api(
        'POST',
        `/requisitions/${jbrOrd.id}/pack-and-dispatch`,
        {
          box_allocations: [
            { box_id: jbrBox.id, items: [{ requisition_item_id: jbrOrd.items[0].id, batch_id: tie1, quantity_doses: 100 }] }
          ],
          courier_name: 'Pengantar Tie',
          vehicle_plate: 'P 7777 AA',
          driver_phone: '081234567',
          eta_date: '2027-01-15'
        },
        gudangJbrToken
      );
      assert.equal(tieOk.status, 201);
      const tie1After = db.prepare('SELECT available_quantity FROM batches WHERE id = ?').get(tie1);
      assert.equal(tie1After.available_quantity, 150);
    });

    await runCase('PBI 4', 'Multi-batch split FEFO & exact dose / null-element payload validation', async () => {
      const stamp = Date.now();
      const split1 = insertTestBatch(db, {
        code: `LOT-SPL1-${stamp}`,
        vaccineId: 3,
        warehouseId: 3,
        regionId: 4,
        qty: 60,
        expiryDate: '2027-03-01'
      });
      const split2 = insertTestBatch(db, {
        code: `LOT-SPL2-${stamp}`,
        vaccineId: 3,
        warehouseId: 3,
        regionId: 4,
        qty: 100,
        expiryDate: '2027-06-01'
      });

      const splitBox = (
        await api(
          'POST',
          '/cold-boxes',
          {
            box_code: `BOX-SPL-${stamp.toString().slice(-4)}`,
            label: 'Kotak Uji Split FEFO',
            box_category: 'transit_puskesmas'
          },
          gudangJbrToken
        )
      ).body.data;

      const splitOrd = (
        await api(
          'POST',
          '/requisitions',
          { urgency: 'biasa', items: [{ vaccine_id: 3, requested_doses: 110 }] },
          pkmAmbToken
        )
      ).body.data;
      await api('PATCH', `/requisitions/${splitOrd.id}/review`, { decision: 'approve' }, dinkesToken);

      const previewRes = await api('POST', `/requisitions/${splitOrd.id}/fefo-preview`, {}, gudangJbrToken);
      assert.equal(previewRes.status, 200);
      const allocs = previewRes.body.data.plan_items[0].allocations;
      assert.equal(allocs.length, 2);
      assert.equal(allocs[0].batch_id, split1);
      assert.equal(allocs[0].quantity_doses, 60);
      assert.equal(allocs[1].batch_id, split2);
      assert.equal(allocs[1].quantity_doses, 50);

      const wrongDose = await api(
        'POST',
        `/requisitions/${splitOrd.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: splitBox.id,
              items: [{ requisition_item_id: splitOrd.items[0].id, batch_id: split1, quantity_doses: 60 }]
            }
          ],
          courier_name: 'Pengantar Split',
          vehicle_plate: 'P 8888 AA',
          driver_phone: '081234568',
          eta_date: '2027-01-16'
        },
        gudangJbrToken
      );
      assert.equal(wrongDose.status, 422);
      assert.equal(wrongDose.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const splitDispatch = await api(
        'POST',
        `/requisitions/${splitOrd.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: splitBox.id,
              items: [
                { requisition_item_id: splitOrd.items[0].id, batch_id: split1, quantity_doses: 60 },
                { requisition_item_id: splitOrd.items[0].id, batch_id: split2, quantity_doses: 50 }
              ]
            }
          ],
          courier_name: 'Pengantar Split',
          vehicle_plate: 'P 8888 AA',
          driver_phone: '081234568',
          eta_date: '2027-01-16'
        },
        gudangJbrToken
      );
      assert.equal(splitDispatch.status, 201);

      const b1After = db.prepare('SELECT available_quantity, status FROM batches WHERE id = ?').get(split1);
      const b2After = db.prepare('SELECT available_quantity, status FROM batches WHERE id = ?').get(split2);
      assert.equal(b1After.available_quantity, 0);
      assert.equal(b1After.status, 'habis');
      assert.equal(b2After.available_quantity, 50);
      assert.equal(b2After.status, 'tersedia');
    });

    await runCase('PBI 4', 'Surabaya FEFO rejects late batch (422), rejects [null] (400) & accepts earliest (201)', async () => {
      const ord = (
        await api(
          'POST',
          '/requisitions',
          { urgency: 'mendesak', notes: 'Uji FEFO Surabaya', items: [{ vaccine_id: 1, requested_doses: 200 }] },
          pkmWnkToken
        )
      ).body.data;
      await api('PATCH', `/requisitions/${ord.id}/review`, { decision: 'approve' }, dinkesToken);

      const sbyBox = (
        await api(
          'POST',
          '/cold-boxes',
          {
            box_code: `BOX-SBY-FEFO-${Date.now().toString().slice(-4)}`,
            label: 'Kotak Uji FEFO SBY',
            box_category: 'transit_puskesmas'
          },
          gudangSbyToken
        )
      ).body.data;

      const bcgEarly = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-01'").get();
      const bcgLate = db.prepare("SELECT id FROM batches WHERE batch_code = 'LOT-BCG-SBY-02'").get();

      const badFefo = await api(
        'POST',
        `/requisitions/${ord.id}/pack-and-dispatch`,
        {
          box_allocations: [
            { box_id: sbyBox.id, items: [{ requisition_item_id: ord.items[0].id, batch_id: bcgLate.id, quantity_doses: 200 }] }
          ],
          courier_name: 'Pengantar FEFO SBY',
          vehicle_plate: 'L 4444 FE',
          driver_phone: '081211112222',
          eta_date: '2026-12-20'
        },
        gudangSbyToken
      );
      assert.equal(badFefo.status, 422);
      assert.equal(badFefo.body.error_code, 'ERR_FEFO_VIOLATION');

      const nullPayload = await api(
        'POST',
        `/requisitions/${ord.id}/pack-and-dispatch`,
        {
          box_allocations: [null],
          courier_name: 'Pengantar FEFO SBY',
          vehicle_plate: 'L 4444 FE',
          driver_phone: '081211112222',
          eta_date: '2026-12-20'
        },
        gudangSbyToken
      );
      assert.equal(nullPayload.status, 400);

      const okFefo = await api(
        'POST',
        `/requisitions/${ord.id}/pack-and-dispatch`,
        {
          box_allocations: [
            { box_id: sbyBox.id, items: [{ requisition_item_id: ord.items[0].id, batch_id: bcgEarly.id, quantity_doses: 200 }] }
          ],
          courier_name: 'Pengantar FEFO SBY',
          vehicle_plate: 'L 4444 FE',
          driver_phone: '081211112222',
          eta_date: '2026-12-20'
        },
        gudangSbyToken
      );
      assert.equal(okFefo.status, 201);
    });

    await runCase('PBI 4', 'Box max_capacity_doses blocks overflow pack/dispatch (422), validates eta_date & supports multi-box split', async () => {
      const stamp = Date.now().toString().slice(-4);
      const customBox = (
        await api(
          'POST',
          '/cold-boxes',
          {
            box_code: `BOX-CAP1-${stamp}`,
            label: 'Kotak Kapasitas 1000 A',
            box_category: 'transit_puskesmas',
            max_capacity_doses: 1000
          },
          gudangSbyToken
        )
      ).body.data;
      assert.equal(customBox.max_capacity_doses, 1000);

      const secondBox = (
        await api(
          'POST',
          '/cold-boxes',
          {
            box_code: `BOX-CAP2-${stamp}`,
            label: 'Kotak Kapasitas 1000 B',
            box_category: 'transit_puskesmas',
            max_capacity_doses: 1000
          },
          gudangSbyToken
        )
      ).body.data;

      const bcgBatch = db.prepare("SELECT id, available_quantity FROM batches WHERE batch_code = 'LOT-BCG-SBY-01'").get();
      const overDirectPack = await api(
        'POST',
        `/cold-boxes/${customBox.id}/pack`,
        { items: [{ batch_id: bcgBatch.id, quantity_doses: 1001 }] },
        gudangSbyToken
      );
      assert.equal(overDirectPack.status, 422);
      assert.equal(overDirectPack.body.error_code, 'ERR_DOMAIN_VALIDATION');
      assert.equal(
        db.prepare('SELECT available_quantity FROM batches WHERE id = ?').get(bcgBatch.id).available_quantity,
        bcgBatch.available_quantity
      );

      const negPack = await api(
        'POST',
        `/cold-boxes/${customBox.id}/pack`,
        { items: [{ batch_id: bcgBatch.id, quantity_doses: -1 }] },
        gudangSbyToken
      );
      assert.equal(negPack.status, 400);

      const ordSplit = (
        await api(
          'POST',
          '/requisitions',
          { urgency: 'biasa', items: [{ vaccine_id: 1, requested_doses: 1500 }] },
          pkmWnkToken
        )
      ).body.data;
      await api('PATCH', `/requisitions/${ordSplit.id}/review`, { decision: 'approve' }, dinkesToken);

      const badCalendarEta = await api(
        'POST',
        `/requisitions/${ordSplit.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: customBox.id,
              items: [{ requisition_item_id: ordSplit.items[0].id, batch_id: bcgBatch.id, quantity_doses: 1500 }]
            }
          ],
          courier_name: 'Pengantar Cap',
          vehicle_plate: 'L 5555 CA',
          driver_phone: '081255556666',
          eta_date: '2026-02-30'
        },
        gudangSbyToken
      );
      assert.equal(badCalendarEta.status, 400);

      const pastEta = await api(
        'POST',
        `/requisitions/${ordSplit.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: customBox.id,
              items: [{ requisition_item_id: ordSplit.items[0].id, batch_id: bcgBatch.id, quantity_doses: 1500 }]
            }
          ],
          courier_name: 'Pengantar Cap',
          vehicle_plate: 'L 5555 CA',
          driver_phone: '081255556666',
          eta_date: '2020-01-01'
        },
        gudangSbyToken
      );
      assert.equal(pastEta.status, 400);

      const overBoxDispatch = await api(
        'POST',
        `/requisitions/${ordSplit.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: customBox.id,
              items: [{ requisition_item_id: ordSplit.items[0].id, batch_id: bcgBatch.id, quantity_doses: 1500 }]
            }
          ],
          courier_name: 'Pengantar Cap',
          vehicle_plate: 'L 5555 CA',
          driver_phone: '081255556666',
          eta_date: '2027-02-01'
        },
        gudangSbyToken
      );
      assert.equal(overBoxDispatch.status, 422);
      assert.equal(overBoxDispatch.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const splitOk = await api(
        'POST',
        `/requisitions/${ordSplit.id}/pack-and-dispatch`,
        {
          box_allocations: [
            {
              box_id: customBox.id,
              items: [{ requisition_item_id: ordSplit.items[0].id, batch_id: bcgBatch.id, quantity_doses: 1000 }]
            },
            {
              box_id: secondBox.id,
              items: [{ requisition_item_id: ordSplit.items[0].id, batch_id: bcgBatch.id, quantity_doses: 500 }]
            }
          ],
          courier_name: 'Pengantar Cap',
          vehicle_plate: 'L 5555 CA',
          driver_phone: '081255556666',
          eta_date: '2027-02-01'
        },
        gudangSbyToken
      );
      assert.equal(splitOk.status, 201);
    });

    await runPhase2Browser('PBI 4 Headless CDP', async (cdp, frontendUrl) => {
      await runCase('UI PBI 4', 'Gudang sees FEFO stock order, auto-packs ORD-2026-0002 & stock decrements', async () => {
        const page = await cdp.openPage(frontendUrl);
        await page.setViewport(1280, 800);
        await page.uiLogin('gudang.surabaya@farmasi.id');
        await page.waitForSelector('.btn-pack-dispatch');

        await page.evalJs(`document.querySelector('[data-inv-tab="stock"]').click()`);
        await sleep(250);
        const batchOrderOk = await page.evalJs(`(function() {
          const txt = document.getElementById('viewContainer')?.innerText || '';
          const i1 = txt.indexOf('LOT-BCG-SBY-01');
          const i2 = txt.indexOf('LOT-BCG-SBY-02');
          return i1 !== -1 && i2 !== -1 && i1 < i2 && txt.includes('2.500');
        })()`);
        assert.equal(batchOrderOk, true, 'LOT-BCG-SBY-01 (2.500) must appear before LOT-BCG-SBY-02');

        await page.evalJs(`document.querySelector('[data-inv-tab="queue"]').click()`);
        await page.waitForSelector('.btn-pack-dispatch');
        await page.evalJs(`document.querySelector('.btn-pack-dispatch').click()`);
        await page.waitForSelector('#packSubmitBtn');
        const wizardAudit = await page.evalJs(`document.getElementById('modalHost')?.innerText || ''`);
        assert.ok(wizardAudit.includes('LOT-BCG-SBY-01'), 'FEFO wizard must auto-select LOT-BCG-SBY-01');
        assert.ok(wizardAudit.includes('LOT-MR-SBY-01'), 'FEFO wizard must auto-select LOT-MR-SBY-01');

        await page.evalJs(`document.getElementById('packSubmitBtn').click()`);
        await sleep(700);
        await page.reload();
        await page.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
        await page.waitForSelector('tbody tr');
        const shippedPresent = await page.evalJs(`document.body.innerText.includes('Puskesmas Tambaksari')`);
        assert.equal(shippedPresent, true);

        await page.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
        await page.waitForSelector('[data-inv-tab="stock"]');
        await page.evalJs(`document.querySelector('[data-inv-tab="stock"]').click()`);
        await sleep(300);
        const stockAfterOk = await page.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('LOT-BCG-SBY-01'));
          return row ? row.innerText.includes('2.200') : false;
        })()`);
        assert.equal(stockAfterOk, true, 'LOT-BCG-SBY-01 available doses must decrease from 2.500 to 2.200');

        await page.evalJs(`document.querySelector('[data-inv-tab="boxes"]').click()`);
        await page.waitForSelector('.cold-box-card');
        const boxCapText = await page.evalJs(`document.getElementById('viewContainer')?.innerText || ''`);
        assert.ok(boxCapText.includes('Muatan:') && boxCapText.includes('2.000 dosis'), 'Cold box cards must display capacity usage');
        await page.close();
      });
    });
  } finally {
    await finish('PBI 4 (GALIH) TEST RESULT');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
