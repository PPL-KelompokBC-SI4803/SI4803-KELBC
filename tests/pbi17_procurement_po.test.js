const assert = require('node:assert/strict');
const { createHybridSuiteContext, sleep } = require('./helpers/hybridPbiHarness');

async function run() {
  const ctx = await createHybridSuiteContext({
    prefix: 'pbi17',
    title: 'VAXCHAIN ID - PBI 17 (HANAFI): DEMAND AGGREGATION, OFFICIAL PO & VALIDATION E2E'
  });
  const { runCase, api, apiLogin, runPhase2Browser, finish } = ctx;

  try {
    console.log('\n[PHASE 1] Backend API & Database Verification (PBI 17)');

    const dinkesToken = (await apiLogin('admin.dinkes@jatimprov.go.id')).token;
    const gudangSbyToken = (await apiLogin('gudang.surabaya@farmasi.id')).token;
    const pkmWnkToken = (await apiLogin('puskesmas.wonokromo@surabaya.go.id')).token;
    const prodBioToken = (await apiLogin('supplychain@biofarma.co.id')).token;

    await runCase('PBI 17', 'Demand summary aggregates active Puskesmas orders & enforces Dinkes role', async () => {
      for (const deniedToken of [gudangSbyToken, pkmWnkToken, prodBioToken]) {
        const res = await api('GET', '/purchase-orders/demand-summary?warehouse_id=1&manufacturer_id=1', null, deniedToken);
        assert.equal(res.status, 403);
      }

      const badWh = await api('GET', '/purchase-orders/demand-summary?warehouse_id=abc', null, dinkesToken);
      assert.equal(badWh.status, 400);
      assert.equal(badWh.body.error_code, 'ERR_BAD_REQUEST');

      const badMfg = await api('GET', '/purchase-orders/demand-summary?manufacturer_id=0', null, dinkesToken);
      assert.equal(badMfg.status, 400);

      const summary = await api('GET', '/purchase-orders/demand-summary?warehouse_id=1&manufacturer_id=1', null, dinkesToken);
      assert.equal(summary.status, 200);
      const items = summary.body.data.items;
      assert.ok(Array.isArray(items) && items.length > 0);
      const bcg = items.find((i) => i.vaccine_id === 1);
      assert.ok(bcg && bcg.total_requested_doses >= 700);
      assert.equal(typeof bcg.shortfall_doses, 'number');
      assert.ok(bcg.facilities.some((f) => f.facility_name.includes('Wonokromo')));
    });

    await runCase('PBI 17', 'Create PO validates date/manufacturer, hydrates official_notice & notifies Produsen', async () => {
      const invalidDate = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-02-30',
          items: [{ vaccine_id: 1, requested_doses: 500 }]
        },
        dinkesToken
      );
      assert.equal(invalidDate.status, 400);
      assert.equal(invalidDate.body.error_code, 'ERR_BAD_REQUEST');

      const crossMfg = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-12-28',
          items: [{ vaccine_id: 5, requested_doses: 500 }]
        },
        dinkesToken
      );
      assert.equal(crossMfg.status, 422);
      assert.equal(crossMfg.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const nullItemPo = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          items: [null]
        },
        dinkesToken
      );
      assert.equal(nullItemPo.status, 400);

      const boolQtyPo = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          items: [{ vaccine_id: 1, requested_doses: true }]
        },
        dinkesToken
      );
      assert.equal(boolQtyPo.status, 400);

      const pastTargetPo = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2020-01-01',
          items: [{ vaccine_id: 1, requested_doses: 500 }]
        },
        dinkesToken
      );
      assert.equal(pastTargetPo.status, 400);

      const overCapPo = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          items: [{ vaccine_id: 1, requested_doses: 999999 }]
        },
        dinkesToken
      );
      assert.equal(overCapPo.status, 422);
      assert.equal(overCapPo.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const createPo = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-12-28',
          notes: 'Pengadaan resmi uji PBI 17',
          items: [{ vaccine_id: 1, requested_doses: 1000 }]
        },
        dinkesToken
      );
      assert.equal(createPo.status, 201);
      const po = createPo.body.data;
      assert.equal(po.target_fulfillment_date, '2026-12-28');
      assert.equal(po.official_notice.recipient_email, po.manufacturer_email);
      assert.ok(po.official_notice.subject.includes(po.po_number));
      assert.ok(Array.isArray(po.demand_summary) && po.demand_summary.length === 1);

      const prodNotifs = await api('GET', '/notifications', null, prodBioToken);
      assert.ok(prodNotifs.body.data.some((n) => n.reference_type === 'purchase_order' && n.reference_id === po.id));

      const acceptRes = await api(
        'PATCH',
        `/purchase-orders/${po.id}/validate`,
        { decision: 'accept', estimated_ready_date: '2026-12-22' },
        prodBioToken
      );
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.body.data.status, 'diproses_pabrik');

      const repeatValidate = await api(
        'PATCH',
        `/purchase-orders/${po.id}/validate`,
        { decision: 'reject', rejection_reason: 'Terlambat' },
        prodBioToken
      );
      assert.equal(repeatValidate.status, 422);
      assert.equal(repeatValidate.body.error_code, 'ERR_DOMAIN_VALIDATION');
    });

    await runCase('PBI 17', 'Manufacturer rejection requires reason (400) & notifies Dinkes on valid reject (200)', async () => {
      const po2Res = await api(
        'POST',
        '/purchase-orders',
        {
          manufacturer_id: 1,
          target_warehouse_id: 1,
          target_fulfillment_date: '2026-12-29',
          items: [{ vaccine_id: 2, requested_doses: 800 }]
        },
        dinkesToken
      );
      assert.equal(po2Res.status, 201);
      const po2 = po2Res.body.data;

      const missingReason = await api(
        'PATCH',
        `/purchase-orders/${po2.id}/validate`,
        { decision: 'reject', rejection_reason: '   ' },
        prodBioToken
      );
      assert.equal(missingReason.status, 400);
      assert.equal(missingReason.body.error_code, 'ERR_BAD_REQUEST');

      const rejectRes = await api(
        'PATCH',
        `/purchase-orders/${po2.id}/validate`,
        { decision: 'reject', rejection_reason: 'Lini produksi sedang pemeliharaan rutin' },
        prodBioToken
      );
      assert.equal(rejectRes.status, 200);
      assert.equal(rejectRes.body.data.status, 'ditolak');
      assert.equal(rejectRes.body.data.rejection_reason, 'Lini produksi sedang pemeliharaan rutin');

      const dinkesNotifs = await api('GET', '/notifications', null, dinkesToken);
      assert.ok(
        dinkesNotifs.body.data.some(
          (n) => n.reference_type === 'purchase_order' && n.reference_id === po2.id && n.title.includes('Ditolak')
        )
      );
    });

    await runPhase2Browser('PBI 17 Headless CDP', async (cdp, frontendUrl) => {
      await runCase('UI PBI 17', 'Dinkes creates PO from demand -> Produsen opens notification, prints & rejects/accepts PO', async () => {
        const dinkesPage = await cdp.openPage(frontendUrl);
        await dinkesPage.setViewport(1280, 800);
        await dinkesPage.uiLogin('admin.dinkes@jatimprov.go.id');
        await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
        await dinkesPage.waitForSelector('#openCreatePoBtn');
        await dinkesPage.evalJs(`document.getElementById('openCreatePoBtn').click()`);
        await dinkesPage.waitForSelector('#poDemandSummaryBox .po-demand-item');

        await dinkesPage.evalJs(`(function() {
          document.getElementById('poLoadDemandBtn').click();
          document.getElementById('poTargetFulfillmentDate').value = '2026-12-30';
          document.querySelector('.po-vax-check').checked = true;
          document.getElementById('poCreateSubmitBtn').click();
        })()`);
        await sleep(700);
        await dinkesPage.close();

        const prodPage = await cdp.openPage(frontendUrl);
        await prodPage.setViewport(1280, 800);
        await prodPage.uiLogin('supplychain@biofarma.co.id');
        await prodPage.waitForSelector('#notifBellBtn');
        await prodPage.evalJs(`document.getElementById('notifBellBtn').click()`);
        await prodPage.waitForSelector('.notif-item[data-ref-type="purchase_order"]');
        await prodPage.evalJs(`document.querySelector('.notif-item[data-ref-type="purchase_order"]').click()`);
        await prodPage.waitForSelector('#poPrintBtn');
        await sleep(250);

        const poPrintAudit = await prodPage.evalJs(`(function() {
          window.__printed = false;
          window.print = function() { window.__printed = true; };
          document.getElementById('poPrintBtn').click();
          return {
            printed: window.__printed,
            modalText: document.getElementById('modalHost')?.innerText || '',
            printText: document.getElementById('printDocumentContainer')?.innerText || ''
          };
        })()`);
        assert.equal(poPrintAudit.printed, true);
        assert.ok(poPrintAudit.modalText.includes('SURAT PESANAN VAKSIN RESMI'));
        assert.ok(poPrintAudit.printText.includes('SURAT PESANAN VAKSIN RESMI'));

        await prodPage.waitForSelector('#poRejectReasonInput');
        await prodPage.evalJs(`(function() {
          document.getElementById('poRejectReasonInput').value = 'Jadwal produksi penuh akhir tahun';
          document.getElementById('poRejectBtn').click();
        })()`);
        await sleep(600);
        await prodPage.reload();
        const rejectedPresent = await prodPage.evalJs(`document.body.innerText.includes('Ditolak Pabrik')`);
        assert.equal(rejectedPresent, true, 'Rejected PO status must persist after reload');

        await prodPage.waitForSelector('#viewContainer tbody tr .btn-open-po-detail');
        await prodPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('PO-2026-0001'));
          row.querySelector('.btn-open-po-detail').click();
        })()`);
        await prodPage.waitForSelector('#poAcceptBtn');
        await prodPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
        await sleep(600);
        await prodPage.reload();
        const acceptedRowText = await prodPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes('PO-2026-0001'));
          return row ? row.innerText : '';
        })()`);
        assert.ok(acceptedRowText.includes('Sedang Disiapkan Pabrik'), 'Accepted PO status must persist after reload');
        await prodPage.close();
      });
    });
  } finally {
    await finish('PBI 17 (HANAFI) TEST RESULT');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
