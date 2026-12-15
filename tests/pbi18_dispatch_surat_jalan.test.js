const assert = require('node:assert/strict');
const { createHybridSuiteContext, sleep } = require('./helpers/hybridPbiHarness');

async function createAndAcceptPo(api, dinkesToken, prodBioToken, { warehouseId, doses, note }) {
  const poRes = await api(
    'POST',
    '/purchase-orders',
    {
      manufacturer_id: 1,
      target_warehouse_id: warehouseId,
      notes: note,
      items: [{ vaccine_id: 1, requested_doses: doses }]
    },
    dinkesToken
  );
  assert.equal(poRes.status, 201);
  const po = poRes.body.data;
  const valRes = await api(
    'PATCH',
    `/purchase-orders/${po.id}/validate`,
    { decision: 'accept', estimated_ready_date: '2026-12-23' },
    prodBioToken
  );
  assert.equal(valRes.status, 200);
  return po;
}

async function run() {
  const ctx = await createHybridSuiteContext({
    prefix: 'pbi18',
    title: 'VAXCHAIN ID - PBI 18 (HANAFI): CAPACITY RESERVATION, SURAT JALAN & RECEIVE E2E'
  });
  const { db, runCase, api, apiLogin, runPhase2Browser, finish } = ctx;

  try {
    console.log('\n[PHASE 1] Backend API & Database Verification (PBI 18)');

    const dinkesToken = (await apiLogin('admin.dinkes@jatimprov.go.id')).token;
    const gudangSbyToken = (await apiLogin('gudang.surabaya@farmasi.id')).token;
    const gudangMlgToken = (await apiLogin('gudang.malang@farmasi.id')).token;
    const prodBioToken = (await apiLogin('supplychain@biofarma.co.id')).token;

    await runCase('PBI 18', 'Dispatch validates eta_time (400), duplicate SJ/batch (409) & rolls back overflow (422)', async () => {
      const ovBefore = await api('GET', '/overview', null, dinkesToken);
      assert.equal(ovBefore.status, 200);
      const mlgBefore = ovBefore.body.data.warehouses.find((w) => w.id === 2);
      assert.ok(mlgBefore);
      assert.equal(
        mlgBefore.remaining_capacity_doses,
        Math.max(0, mlgBefore.capacity_doses - mlgBefore.used_doses - mlgBefore.reserved_doses)
      );

      const po = await createAndAcceptPo(api, dinkesToken, prodBioToken, {
        warehouseId: 2,
        doses: 1200,
        note: 'Uji PBI 18 validasi & rollback'
      });

      const stamp = Date.now().toString().slice(-4);
      const badEta = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: `BOX-BADETA-${stamp}`,
          courier_name: 'Armada PBI 18',
          vehicle_plate: 'N 1818 XX',
          driver_phone: '081218181818',
          eta_date: '2026-12-24',
          eta_time: '25:99',
          items: [{ vaccine_id: 1, batch_code: `MFG-BAD-${stamp}`, expiry_date: '2027-10-01', quantity_doses: 1200 }]
        },
        prodBioToken
      );
      assert.equal(badEta.status, 400);
      assert.equal(badEta.body.error_code, 'ERR_BAD_REQUEST');

      const dupSj = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: `BOX-DUPSJ-${stamp}`,
          delivery_note_number: 'SJ-2026-0001',
          courier_name: 'Armada PBI 18',
          vehicle_plate: 'N 1818 XX',
          driver_phone: '081218181818',
          eta_date: '2026-12-24',
          eta_time: '14:00',
          items: [{ vaccine_id: 1, batch_code: `MFG-DSJ-${stamp}`, expiry_date: '2027-10-01', quantity_doses: 1200 }]
        },
        prodBioToken
      );
      assert.equal(dupSj.status, 409);
      assert.equal(dupSj.body.error_code, 'ERR_CONFLICT');

      const dupBatch = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: `BOX-DUPB-${stamp}`,
          courier_name: 'Armada PBI 18',
          vehicle_plate: 'N 1818 XX',
          driver_phone: '081218181818',
          eta_date: '2026-12-24',
          eta_time: '14:00',
          items: [{ vaccine_id: 1, batch_code: 'LOT-BCG-MLG-01', expiry_date: '2027-10-01', quantity_doses: 1200 }]
        },
        prodBioToken
      );
      assert.equal(dupBatch.status, 409);
      assert.equal(dupBatch.body.error_code, 'ERR_CONFLICT');

      const overBoxCode = `BOX-OVER-${stamp}`;
      const overCap = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: overBoxCode,
          courier_name: 'Armada PBI 18',
          vehicle_plate: 'N 1818 XX',
          driver_phone: '081218181818',
          eta_date: '2026-12-24',
          eta_time: '14:30',
          items: [
            {
              vaccine_id: 1,
              batch_code: `MFG-OVER-${stamp}`,
              expiry_date: '2027-10-01',
              quantity_doses: mlgBefore.remaining_capacity_doses + 500
            }
          ]
        },
        prodBioToken
      );
      assert.equal(overCap.status, 422);
      assert.equal(overCap.body.error_code, 'ERR_DOMAIN_VALIDATION');
      assert.equal(db.prepare('SELECT id FROM cold_boxes WHERE box_code = ?').get(overBoxCode), undefined);

      const dispOk = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: `BOX-OK18-${stamp}`,
          courier_name: 'Armada PBI 18',
          vehicle_plate: 'N 1819 XX',
          driver_phone: '081218181819',
          eta_date: '2026-12-24',
          eta_time: '14:30',
          items: [{ vaccine_id: 1, batch_code: `MFG-OK18-${stamp}`, expiry_date: '2027-10-01', quantity_doses: 1200 }]
        },
        prodBioToken
      );
      assert.equal(dispOk.status, 201);
      assert.equal(dispOk.body.data.shipment.eta_time, '14:30');
      assert.ok(dispOk.body.data.shipment.delivery_note_number.startsWith('SJ-'));

      const poAfterDisp = await api('GET', `/purchase-orders/${po.id}`, null, gudangMlgToken);
      assert.equal(poAfterDisp.body.data.target_warehouse_capacity.reserved_doses, mlgBefore.reserved_doses + 1200);

      const mlgNotifs = await api('GET', '/notifications', null, gudangMlgToken);
      assert.ok(mlgNotifs.body.data.some((n) => n.reference_type === 'shipment' && n.message.includes('14:30 WIB')));

      const wrongWarehouse = await api(
        'POST',
        `/purchase-orders/${po.id}/receive`,
        {
          arrival_temp_c: 4.2,
          storage_location: 'Salah Gudang',
          condition_status: 'baik_lengkap'
        },
        gudangSbyToken
      );
      assert.equal(wrongWarehouse.status, 403);

      const recvOk = await api(
        'POST',
        `/purchase-orders/${po.id}/receive`,
        {
          arrival_temp_c: 4.2,
          storage_location: 'Lemari Pendingin Malang 1',
          condition_status: 'baik_lengkap',
          notes: 'Diterima baik uji PBI 18'
        },
        gudangMlgToken
      );
      assert.equal(recvOk.status, 201);
      assert.equal(recvOk.body.data.quarantined, false);

      const ovAfter = await api('GET', '/overview', null, dinkesToken);
      const mlgAfter = ovAfter.body.data.warehouses.find((w) => w.id === 2);
      assert.equal(mlgAfter.reserved_doses, mlgBefore.reserved_doses);
      assert.equal(mlgAfter.used_doses, mlgBefore.used_doses + 1200);
    });

    await runCase('PBI 18', 'Receive PO with out-of-range arrival temp quarantines batch & releases reservation', async () => {
      const po = await createAndAcceptPo(api, dinkesToken, prodBioToken, {
        warehouseId: 2,
        doses: 500,
        note: 'Uji PBI 18 karantina suhu tiba'
      });

      const stamp = Date.now().toString().slice(-4);
      const batchCode = `MFG-HOT-${stamp}`;
      const dispRes = await api(
        'POST',
        `/purchase-orders/${po.id}/dispatch`,
        {
          box_code: `BOX-HOT-${stamp}`,
          courier_name: 'Armada Suhu Panas',
          vehicle_plate: 'N 1820 XX',
          driver_phone: '081218181820',
          eta_date: '2026-12-25',
          eta_time: '10:15',
          items: [{ vaccine_id: 1, batch_code: batchCode, expiry_date: '2027-11-01', quantity_doses: 500 }]
        },
        prodBioToken
      );
      assert.equal(dispRes.status, 201);

      const ovDuring = await api('GET', '/overview', null, dinkesToken);
      const mlgDuring = ovDuring.body.data.warehouses.find((w) => w.id === 2);
      assert.ok(mlgDuring.reserved_doses >= 500);

      const unflaggedHot = await api(
        'POST',
        `/purchase-orders/${po.id}/receive`,
        {
          arrival_temp_c: 11.5,
          storage_location: 'Lemari Pendingin Malang 2',
          condition_status: 'baik_lengkap'
        },
        gudangMlgToken
      );
      assert.equal(unflaggedHot.status, 422);
      assert.equal(unflaggedHot.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const recvHot = await api(
        'POST',
        `/purchase-orders/${po.id}/receive`,
        {
          arrival_temp_c: 11.5,
          storage_location: 'Lemari Pendingin Malang 2',
          condition_status: 'suhu_bermasalah',
          notes: 'Suhu tiba 11.5C di atas batas aman'
        },
        gudangMlgToken
      );
      assert.equal(recvHot.status, 201);
      assert.equal(recvHot.body.data.quarantined, true);

      const batchRow = db.prepare('SELECT status, available_quantity FROM batches WHERE batch_code = ?').get(batchCode);
      assert.equal(batchRow.status, 'terkarantina');
      assert.equal(batchRow.available_quantity, 500);

      const alarmRow = db
        .prepare("SELECT status, breach_type FROM temperature_alarms WHERE shipment_id = ? AND status = 'dikarantina'")
        .get(dispRes.body.data.shipment.id);
      assert.ok(alarmRow);
      assert.equal(alarmRow.breach_type, 'terlalu_panas');

      const ovAfter = await api('GET', '/overview', null, dinkesToken);
      const mlgAfter = ovAfter.body.data.warehouses.find((w) => w.id === 2);
      assert.equal(mlgAfter.reserved_doses, mlgDuring.reserved_doses - 500);
    });

    await runCase('PBI 18', 'Dispatch enforces exact PO doses, future expiry_date, box capacity & shrunk warehouse capacity (422)', async () => {
      const ovNow = await api('GET', '/overview', null, dinkesToken);
      const mlgNow = ovNow.body.data.warehouses.find((w) => w.id === 2);
      const poLarge = await createAndAcceptPo(api, dinkesToken, prodBioToken, {
        warehouseId: 2,
        doses: 12000,
        note: 'Uji batas kotak 10000 & batas dispatch PBI 18'
      });

      const stamp = Date.now().toString().slice(-4);
      const nullLineRes = await api(
        'POST',
        `/purchase-orders/${poLarge.id}/dispatch`,
        {
          box_code: `BOX-NULL-${stamp}`,
          courier_name: 'Armada Null',
          vehicle_plate: 'N 1801 XX',
          driver_phone: '081218000001',
          eta_date: '2027-01-20',
          items: [null]
        },
        prodBioToken
      );
      assert.equal(nullLineRes.status, 400);

      const expiredBatchRes = await api(
        'POST',
        `/purchase-orders/${poLarge.id}/dispatch`,
        {
          box_code: `BOX-EXP-${stamp}`,
          courier_name: 'Armada Exp',
          vehicle_plate: 'N 1802 XX',
          driver_phone: '081218000002',
          eta_date: '2027-01-20',
          items: [{ vaccine_id: 1, batch_code: `MFG-EXP-${stamp}`, expiry_date: '2020-01-01', quantity_doses: 12000 }]
        },
        prodBioToken
      );
      assert.equal(expiredBatchRes.status, 422);
      assert.equal(expiredBatchRes.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const mismatchQtyRes = await api(
        'POST',
        `/purchase-orders/${poLarge.id}/dispatch`,
        {
          box_code: `BOX-MIS-${stamp}`,
          courier_name: 'Armada Mismatch',
          vehicle_plate: 'N 1803 XX',
          driver_phone: '081218000003',
          eta_date: '2027-01-20',
          items: [{ vaccine_id: 1, batch_code: `MFG-MIS-${stamp}`, expiry_date: '2027-11-01', quantity_doses: 1000 }]
        },
        prodBioToken
      );
      assert.equal(mismatchQtyRes.status, 422);
      assert.equal(mismatchQtyRes.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const overBoxCapRes = await api(
        'POST',
        `/purchase-orders/${poLarge.id}/dispatch`,
        {
          box_code: `BOX-BIG1-${stamp}`,
          courier_name: 'Armada OverBox',
          vehicle_plate: 'N 1804 XX',
          driver_phone: '081218000004',
          eta_date: '2027-01-20',
          items: [{ vaccine_id: 1, batch_code: `MFG-BIG1-${stamp}`, expiry_date: '2027-11-01', quantity_doses: 12000 }]
        },
        prodBioToken
      );
      assert.equal(overBoxCapRes.status, 422);
      assert.equal(overBoxCapRes.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const poShrunk = await createAndAcceptPo(api, dinkesToken, prodBioToken, {
        warehouseId: 2,
        doses: Math.min(2000, mlgNow.remaining_capacity_doses),
        note: 'Uji penyusutan kapasitas gudang sebelum dispatch'
      });
      db.prepare('UPDATE warehouses SET capacity_doses = ? WHERE id = 2').run(mlgNow.used_doses + mlgNow.reserved_doses + 100);
      const shrunkCapRes = await api(
        'POST',
        `/purchase-orders/${poShrunk.id}/dispatch`,
        {
          box_code: `BOX-SHRUNK-${stamp}`,
          courier_name: 'Armada Shrunk',
          vehicle_plate: 'N 1805 XX',
          driver_phone: '081218000005',
          eta_date: '2027-01-20',
          items: [{ vaccine_id: 1, batch_code: `MFG-SHRUNK-${stamp}`, expiry_date: '2027-11-01', quantity_doses: Math.min(2000, mlgNow.remaining_capacity_doses) }]
        },
        prodBioToken
      );
      assert.equal(shrunkCapRes.status, 422);
      assert.equal(shrunkCapRes.body.error_code, 'ERR_DOMAIN_VALIDATION');
      db.prepare('UPDATE warehouses SET capacity_doses = ? WHERE id = 2').run(mlgNow.capacity_doses);
    });

    await runPhase2Browser('PBI 18 Headless CDP', async (cdp, frontendUrl) => {
      await runCase('UI PBI 18', 'Produsen checks live capacity & prints Surat Jalan -> Gudang sees banner & receives PO', async () => {
        const prodPage = await cdp.openPage(frontendUrl);
        await prodPage.setViewport(1280, 800);
        await prodPage.uiLogin('supplychain@biofarma.co.id');
        await prodPage.waitForSelector('#viewContainer tbody tr .btn-open-po-detail');

        await prodPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('PO-2026-0001'));
          row.querySelector('.btn-open-po-detail').click();
        })()`);
        await prodPage.waitForSelector('#poAcceptBtn');
        await prodPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
        await sleep(600);

        await prodPage.waitForSelector('#viewContainer tbody tr .btn-open-po-detail');
        await prodPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('PO-2026-0001'));
          row.querySelector('.btn-open-po-detail').click();
        })()`);
        await prodPage.waitForSelector('#poDispSubmitBtn');

        const capAudit = await prodPage.evalJs(`(function() {
          const capBox = document.getElementById('poCapacityStatusBox');
          const qty = document.querySelector('.po-disp-qty');
          const orig = qty.value;
          qty.value = '9999999';
          qty.dispatchEvent(new Event('input', { bubbles: true }));
          const dangerCls = capBox.className;
          const dangerTxt = capBox.innerText;
          qty.value = orig;
          qty.dispatchEvent(new Event('input', { bubbles: true }));
          document.getElementById('poDispEtaTime').value = '14:30';
          return { dangerCls, dangerTxt };
        })()`);
        assert.ok(capAudit.dangerCls.includes('danger'));
        assert.ok(capAudit.dangerTxt.includes('Melebihi Sisa Kapasitas'));

        await prodPage.evalJs(`document.getElementById('poDispSubmitBtn').click()`);
        await sleep(700);

        await prodPage.waitForSelector('#viewContainer tbody tr .btn-open-po-detail');
        await prodPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('PO-2026-0001'));
          row.querySelector('.btn-open-po-detail').click();
        })()`);
        await prodPage.waitForSelector('#poPrintSjBtn');
        const sjAudit = await prodPage.evalJs(`(function() {
          window.__sjPrinted = false;
          window.print = function() { window.__sjPrinted = true; };
          document.getElementById('poPrintSjBtn').click();
          return {
            printed: window.__sjPrinted,
            lastSj: window.__lastPrintedSuratJalan,
            printText: document.getElementById('printDocumentContainer')?.innerText || ''
          };
        })()`);
        assert.equal(sjAudit.printed, true);
        assert.ok(sjAudit.lastSj && sjAudit.lastSj.startsWith('SJ-'));
        assert.ok(sjAudit.printText.includes('SURAT JALAN PENGIRIMAN VAKSIN RESMI'));
        await prodPage.close();

        const gudangPage = await cdp.openPage(frontendUrl);
        await gudangPage.setViewport(1280, 800);
        await gudangPage.uiLogin('gudang.surabaya@farmasi.id');
        await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
        await gudangPage.waitForSelector('#gudangIncomingCapacityBanner');
        const bannerText = await gudangPage.evalJs(`document.getElementById('gudangIncomingCapacityBanner').innerText`);
        assert.ok(bannerText.includes('kapasitas terpesan'));

        await gudangPage.evalJs(`document.querySelector('.btn-receive-po').click()`);
        await gudangPage.waitForSelector('#recPoSubmitBtn');
        await gudangPage.evalJs(`document.getElementById('recPoSubmitBtn').click()`);
        await sleep(700);
        assert.equal(await gudangPage.evalJs(`document.body.innerText.includes('Sudah Diterima Gudang')`), true);

        await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
        await gudangPage.waitForSelector('[data-inv-tab="stock"]');
        await gudangPage.evalJs(`document.querySelector('[data-inv-tab="stock"]').click()`);
        await sleep(300);
        const batchAdded = await gudangPage.evalJs(`document.getElementById('viewContainer')?.innerText.includes('MFG-0001-1')`);
        assert.equal(batchAdded, true, 'Received factory batch MFG-0001-1 must appear in Gudang stock');
        await gudangPage.close();
      });
    });
  } finally {
    await finish('PBI 18 (HANAFI) TEST RESULT');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
