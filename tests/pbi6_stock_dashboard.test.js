const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { getLocalTodayIso } = require('../backend/services/boxService');
const { createPbiBrowserContext, sleep } = require('./helpers/pbiBrowserContext');

let ctx = null;

describe('PBI 6 - Ringkasan Visual & Grafik Kondisi Stok Harian', () => {
  before(async () => {
    ctx = await createPbiBrowserContext('pbi6');
  });

  after(async () => {
    if (ctx) await ctx.close();
  });

  test('Happy path API: returns scoped stock dashboard batches & location options for Dinkes, Gudang, and Puskesmas', async () => {
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');
    const gudangSbyToken = await ctx.login('gudang.surabaya@farmasi.id');
    const pkmWnkToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');

    const dinkesAll = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=all', null, dinkesToken);
    assert.equal(dinkesAll.status, 200);
    assert.equal(dinkesAll.body.data.location.id, 'all');
    assert.equal(dinkesAll.body.data.location.type, 'warehouse');
    assert.ok(dinkesAll.body.data.locations.some((loc) => loc.id === 'all'));
    assert.ok(dinkesAll.body.data.locations.some((loc) => loc.type === 'warehouse' && loc.id === 1));
    assert.ok(dinkesAll.body.data.locations.some((loc) => loc.type === 'facility' && loc.id === 1));
    assert.ok(dinkesAll.body.data.batches.length > 0);

    const gudangDefault = await ctx.api('GET', '/stock-dashboard?location_type=warehouse', null, gudangSbyToken);
    assert.equal(gudangDefault.status, 200);
    assert.equal(gudangDefault.body.data.location.id, 1);
    assert.equal(gudangDefault.body.data.locations.length, 1);
    assert.equal(gudangDefault.body.data.batches.every((b) => b.warehouse_id === 1), true);

    const pkmDefault = await ctx.api('GET', '/stock-dashboard?location_type=facility', null, pkmWnkToken);
    assert.equal(pkmDefault.status, 200);
    assert.equal(pkmDefault.body.data.location.id, 1);
    assert.equal(pkmDefault.body.data.locations.length, 1);
    assert.ok(Array.isArray(pkmDefault.body.data.batches));
  });

  test('Happy path UI: renders 5 metric cards, antigen breakdown bar chart, and Dinkes location filter', async (t) => {
    if (!ctx.hasBrowser) {
      t.skip('Chromium executable not found');
      return;
    }

    const dinkesPage = await ctx.openPage();
    try {
      await dinkesPage.setViewport(1280, 800);
      await dinkesPage.uiLogin('admin.dinkes@jatimprov.go.id');
      await dinkesPage.evalJs("document.querySelector('#sidebarNav .nav-item[data-view=\"view-stok\"]').click()");
      await dinkesPage.waitForSelector('#view-stok .stock-metric-card');

      const initialUi = await dinkesPage.evalJs(`({
        cardLabels: Array.from(document.querySelectorAll('.stock-metric-card .stock-metric-label')).map((el) => el.innerText.trim()),
        breakdownRows: document.querySelectorAll('.stock-breakdown-row').length,
        barSegments: document.querySelectorAll('.stock-bar-segment').length,
        locationName: document.querySelector('.stock-location-name')?.innerText?.trim(),
        selectedVal: document.getElementById('stockLocationSelect')?.value
      })`);
      assert.deepEqual(initialUi.cardLabels, [
        'Stok Aman',
        'Perlu Perhatian',
        'Mendekati Expiry',
        'ED ≤ 30 Hari',
        'Karantina'
      ]);
      assert.ok(initialUi.breakdownRows > 0, 'Antigen breakdown rows must render');
      assert.ok(initialUi.barSegments > 0, 'Antigen breakdown bar segments must render');
      assert.equal(initialUi.selectedVal, 'warehouse:all');
      assert.equal(initialUi.locationName, 'Semua Gudang');

      await dinkesPage.evalJs(`(function() {
        const sel = document.getElementById('stockLocationSelect');
        sel.value = 'warehouse:1';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(350);

      const sbyUi = await dinkesPage.evalJs(`({
        locationName: document.querySelector('.stock-location-name')?.innerText?.trim(),
        selectedVal: document.getElementById('stockLocationSelect')?.value,
        summaryText: document.querySelector('.stock-location-summary')?.innerText
      })`);
      assert.equal(sbyUi.selectedVal, 'warehouse:1');
      assert.match(sbyUi.locationName, /UPTD Gudang Farmasi Surabaya/);
      assert.match(sbyUi.summaryText, /dosis tercatat/);
    } finally {
      await dinkesPage.close();
    }

    const gudangPage = await ctx.openPage();
    try {
      await gudangPage.setViewport(1280, 800);
      await gudangPage.uiLogin('gudang.surabaya@farmasi.id');
      await gudangPage.evalJs("document.querySelector('#sidebarNav .nav-item[data-view=\"view-stok\"]').click()");
      await gudangPage.waitForSelector('#view-stok .stock-metric-card');

      const gdgOptions = await gudangPage.evalJs(
        "Array.from(document.querySelectorAll('#stockLocationSelect option')).map((o) => o.value)"
      );
      assert.deepEqual(gdgOptions, ['warehouse:1']);
    } finally {
      await gudangPage.close();
    }
  });

  test('Negative cases: invalid location_type, invalid/missing location_id, and nonexistent entity return 400/404', async () => {
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');
    const gudangToken = await ctx.login('gudang.surabaya@farmasi.id');

    const badTypes = [
      '/stock-dashboard',
      '/stock-dashboard?location_type=',
      '/stock-dashboard?location_type=manufacturer&location_id=1'
    ];
    for (const url of badTypes) {
      const res = await ctx.api('GET', url, null, dinkesToken);
      assert.equal(res.status, 400, `Expected 400 for ${url}`);
      assert.equal(res.body.error_code, 'ERR_INVALID_INPUT');
    }

    const badIds = [
      { url: '/stock-dashboard?location_type=warehouse', token: dinkesToken },
      { url: '/stock-dashboard?location_type=warehouse&location_id=abc', token: dinkesToken },
      { url: '/stock-dashboard?location_type=warehouse&location_id=0', token: dinkesToken },
      { url: '/stock-dashboard?location_type=warehouse&location_id=-2', token: dinkesToken },
      { url: '/stock-dashboard?location_type=warehouse&location_id=1.5', token: dinkesToken },
      { url: '/stock-dashboard?location_type=facility&location_id=all', token: dinkesToken },
      { url: '/stock-dashboard?location_type=warehouse&location_id=all', token: gudangToken }
    ];
    for (const { url, token } of badIds) {
      const res = await ctx.api('GET', url, null, token);
      assert.equal(res.status, 400, `Expected 400 for ${url}`);
      assert.equal(res.body.error_code, 'ERR_INVALID_INPUT');
    }

    const notFoundWh = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=99999', null, dinkesToken);
    assert.equal(notFoundWh.status, 404);
    assert.equal(notFoundWh.body.error_code, 'ERR_NOT_FOUND');

    const notFoundFac = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=99999', null, dinkesToken);
    assert.equal(notFoundFac.status, 404);
    assert.equal(notFoundFac.body.error_code, 'ERR_NOT_FOUND');
  });

  test('Boundary cases: exact expiry day cutoffs (30/31, 90/91, 180/181), habis vs terkarantina, and empty facility', async (t) => {
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');

    ctx.db.prepare(`
      INSERT INTO warehouses (id, code, name, region_id, address, capacity_doses, is_active)
      VALUES (99, 'GF-BND', 'Gudang Uji Batas PBI 6', 2, 'Jl. Uji Batas', 50000, 1)
    `).run();
    ctx.db.prepare(`
      INSERT INTO facilities (id, code, name, region_id, default_warehouse_id, address, phone, max_order_doses)
      VALUES (99, 'PKM-EMPTY', 'Puskesmas Tanpa Stok', 2, 99, 'Jl. Kosong', '031-000000', 5000)
    `).run();

    const insertBatch = ctx.db.prepare(`
      INSERT INTO batches (
        batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        source_po_id, initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, ?, 1, 99, 2, NULL, ?, ?, 0, ?, 4.2, 'Rak Batas', ?)
    `);

    insertBatch.run('BND-CRIT-30', 1, 100, 100, getLocalTodayIso(30), 'tersedia');
    insertBatch.run('BND-EXP-STAT', 1, 50, 50, getLocalTodayIso(200), 'kedaluwarsa');
    insertBatch.run('BND-NEAR-31', 2, 200, 200, getLocalTodayIso(31), 'tersedia');
    insertBatch.run('BND-NEAR-90', 2, 300, 300, getLocalTodayIso(90), 'tersedia');
    insertBatch.run('BND-WATCH-91', 3, 400, 400, getLocalTodayIso(91), 'tersedia');
    insertBatch.run('BND-WATCH-180', 3, 500, 500, getLocalTodayIso(180), 'tersedia');
    insertBatch.run('BND-SAFE-181', 4, 600, 600, getLocalTodayIso(181), 'tersedia');
    insertBatch.run('BND-QUAR-1', 5, 70, 70, getLocalTodayIso(200), 'terkarantina');
    insertBatch.run('BND-QUAR-2', 5, 30, 0, getLocalTodayIso(200), 'terkarantina');
    insertBatch.run('BND-HABIS', 4, 500, 0, getLocalTodayIso(200), 'habis');

    const apiWh = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=99', null, dinkesToken);
    assert.equal(apiWh.status, 200);
    const batchCodes = apiWh.body.data.batches.map((b) => b.batch_code);
    assert.equal(batchCodes.includes('BND-HABIS'), false, 'Depleted batch (habis, 0 qty) must be excluded');
    assert.equal(batchCodes.includes('BND-QUAR-2'), true, 'Quarantined batch must remain listed');

    const emptyFac = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=99', null, dinkesToken);
    assert.equal(emptyFac.status, 200);
    assert.equal(emptyFac.body.data.batches.length, 0);

    if (ctx.hasBrowser) {
      const page = await ctx.openPage();
      try {
        await page.setViewport(1280, 800);
        await page.uiLogin('admin.dinkes@jatimprov.go.id');
        await page.evalJs("document.querySelector('#sidebarNav .nav-item[data-view=\"view-stok\"]').click()");
        await page.waitForSelector('#stockLocationSelect');

        await page.evalJs(`(function() {
          const sel = document.getElementById('stockLocationSelect');
          sel.value = 'warehouse:99';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await page.waitForSelector('.stock-breakdown-row');

        const boundaryUi = await page.evalJs(`({
          summary: document.querySelector('.stock-location-summary')?.innerText,
          cards: Array.from(document.querySelectorAll('.stock-metric-card')).map((el) => ({
            label: el.querySelector('.stock-metric-label')?.innerText?.trim(),
            value: el.querySelector('.stock-metric-value')?.innerText?.trim()
          }))
        })`);
        assert.deepEqual(boundaryUi.cards, [
          { label: 'Stok Aman', value: '600 dosis' },
          { label: 'Perlu Perhatian', value: '900 dosis' },
          { label: 'Mendekati Expiry', value: '500 dosis' },
          { label: 'ED ≤ 30 Hari', value: '150 dosis' },
          { label: 'Karantina', value: '2' }
        ]);
        assert.match(boundaryUi.summary, /2\.220 dosis tercatat/);

        await page.evalJs(`(function() {
          const sel = document.getElementById('stockLocationSelect');
          sel.value = 'facility:99';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await sleep(300);

        const emptyUi = await page.evalJs(`({
          summary: document.querySelector('.stock-location-summary')?.innerText,
          emptyText: document.querySelector('.stock-breakdown-list .empty-state')?.innerText
        })`);
        assert.match(emptyUi.summary, /0 dosis tercatat/);
        assert.match(emptyUi.emptyText, /Belum ada data stok/);
      } finally {
        await page.close();
      }
    } else {
      t.diagnostic('Chromium not found; skipping UI boundary check');
    }
  });

  test('RBAC & scope isolation: rejects unauthenticated, produsen, and cross-location queries + DOM omission', async (t) => {
    const gudangSbyToken = await ctx.login('gudang.surabaya@farmasi.id');
    const pkmWnkToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const prodToken = await ctx.login('supplychain@biofarma.co.id');

    const unauth = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=1');
    assert.equal(unauth.status, 401);

    const prodDenied = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=1', null, prodToken);
    assert.equal(prodDenied.status, 403);
    assert.equal(prodDenied.body.error_code, 'ERR_FORBIDDEN_SCOPE');

    const gdgOtherWh = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=2', null, gudangSbyToken);
    assert.equal(gdgOtherWh.status, 403);

    const gdgFacility = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, gudangSbyToken);
    assert.equal(gdgFacility.status, 403);

    const pkmOtherFac = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=2', null, pkmWnkToken);
    assert.equal(pkmOtherFac.status, 403);

    const pkmWarehouse = await ctx.api('GET', '/stock-dashboard?location_type=warehouse&location_id=1', null, pkmWnkToken);
    assert.equal(pkmWarehouse.status, 403);

    if (ctx.hasBrowser) {
      const prodPage = await ctx.openPage();
      try {
        await prodPage.setViewport(1280, 800);
        await prodPage.uiLogin('supplychain@biofarma.co.id');
        const prodNav = await prodPage.evalJs(
          "Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map((el) => el.dataset.view)"
        );
        assert.equal(prodNav.includes('view-stok'), false, 'Produsen must not see view-stok menu in DOM');
      } finally {
        await prodPage.close();
      }
    } else {
      t.diagnostic('Chromium not found; skipping UI RBAC check');
    }
  });
});
