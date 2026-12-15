const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { createPbiBrowserContext, sleep } = require('./helpers/pbiBrowserContext');

let ctx = null;

async function openInboundModalAsGudang() {
  const page = await ctx.openPage();
  await page.setViewport(1280, 800);
  await page.uiLogin('gudang.surabaya@farmasi.id');
  await page.waitForSelector('#openInboundModalBtn');
  await page.evalJs("document.getElementById('openInboundModalBtn').click()");
  await page.waitForSelector('#inbBatchCode');
  return page;
}

describe('PBI 5 - Scan Barcode Kemasan Vaksin & Validasi Inbound', () => {
  before(async () => {
    ctx = await createPbiBrowserContext('pbi5');
  });

  after(async () => {
    if (ctx) await ctx.close();
  });

  test('Happy path: inbound API creates batch, normalizes code, and returns FEFO-sorted warehouse stock', async () => {
    const gudangToken = await ctx.login('gudang.surabaya@farmasi.id');
    const batchCode = `lot-pbi5-api-${Date.now()}`;

    const createRes = await ctx.api('POST', '/batches/inbound', {
      batch_code: `  ${batchCode}  `,
      vaccine_id: 1,
      manufacturer_id: 1,
      quantity: 250,
      expiry_date: '2027-09-15',
      arrival_temp_c: 4.5,
      storage_location: 'Lemari Pendingin Uji PBI 5'
    }, gudangToken);

    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.success, true);
    assert.equal(createRes.body.data.batch_code, batchCode.toUpperCase());
    assert.equal(createRes.body.data.available_quantity, 250);
    assert.equal(createRes.body.data.status, 'tersedia');

    const listRes = await ctx.api('GET', `/batches?search=${encodeURIComponent(batchCode)}`, null, gudangToken);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].batch_code, batchCode.toUpperCase());

    const allBatchesRes = await ctx.api('GET', '/batches', null, gudangToken);
    assert.equal(allBatchesRes.status, 200);
    const dates = allBatchesRes.body.data.map((b) => b.expiry_date);
    const sorted = [...dates].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(dates, sorted, 'GET /batches must remain sorted by expiry_date ASC (FEFO)');
  });

  test('Happy path UI: GS1 raw, parenthesized (Enter), and BarcodeDetector camera scans autofill & save inbound batch', async (t) => {
    if (!ctx.hasBrowser) {
      t.skip('Chromium executable not found');
      return;
    }

    const page = await openInboundModalAsGudang();
    try {
      const lotRaw = `LOT-PBI5-RAW-${Date.now().toString().slice(-4)}`;
      await page.evalJs(`(function() {
        document.getElementById('inbScanBarcodeBtn').click();
        document.getElementById('inbBarcodeInput').value = ']C101095060001343521727081510${lotRaw}';
        document.getElementById('inbApplyBarcodeBtn').click();
      })()`);
      await page.waitForSelector('#toastContainer .toast.sukses');

      const rawResult = await page.evalJs(`({
        lot: document.getElementById('inbBatchCode').value,
        expiry: document.getElementById('inbExpiry').value,
        panelHidden: document.getElementById('inbBarcodeScanPanel').classList.contains('hidden'),
        toastTitle: document.querySelector('#toastContainer .toast.sukses .toast-title')?.innerText
      })`);
      assert.equal(rawResult.lot, lotRaw);
      assert.equal(rawResult.expiry, '2027-08-15');
      assert.equal(rawResult.panelHidden, true);
      assert.equal(rawResult.toastTitle, 'Barcode Berhasil Dipindai');

      const lotParen = `LOT-PBI5-PAR-${Date.now().toString().slice(-4)}`;
      await page.evalJs(`(function() {
        const panel = document.getElementById('inbBarcodeScanPanel');
        panel.classList.remove('hidden');
        const input = document.getElementById('inbBarcodeInput');
        input.value = '(01)09506000134352(17)271120(10)${lotParen}';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      })()`);

      const parenResult = await page.evalJs(`({
        lot: document.getElementById('inbBatchCode').value,
        expiry: document.getElementById('inbExpiry').value
      })`);
      assert.equal(parenResult.lot, lotParen);
      assert.equal(parenResult.expiry, '2027-11-20');

      await page.evalJs(`(function() {
        document.getElementById('inbQuantity').value = '300';
        document.getElementById('inbTemp').value = '4.2';
        document.getElementById('inbLocation').value = 'Lemari Barcode PBI 5';
        document.getElementById('inbSubmitBtn').click();
      })()`);
      await page.waitForSelector('#modalHost.hidden');

      const savedRow = ctx.db.prepare('SELECT batch_code, available_quantity, expiry_date FROM batches WHERE batch_code = ?').get(lotParen);
      assert.ok(savedRow, 'Scanned inbound batch must be persisted in SQLite');
      assert.equal(savedRow.available_quantity, 300);
      assert.equal(savedRow.expiry_date, '2027-11-20');

      await page.evalJs("document.querySelector('[data-inv-tab=\"stock\"]').click()");
      await page.waitForSelector('#inventoryTabContent table');
      const stockText = await page.evalJs("document.getElementById('inventoryTabContent').innerText");
      assert.ok(stockText.includes(lotParen));

      await page.evalJs(`(function() {
        Object.defineProperty(window, 'BarcodeDetector', {
          configurable: true,
          value: class {
            static getSupportedFormats() { return Promise.resolve(['code_128']); }
            async detect() { return [{ rawValue: ']C101095060001343521728011010LOT-PBI5-CAM' }]; }
          }
        });
        window.__mockStreamTrackStopped = false;
        const mockStream = new MediaStream();
        mockStream.getTracks = () => [{ stop: () => { window.__mockStreamTrackStopped = true; } }];
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true,
          value: () => Promise.resolve(mockStream)
        });
        document.getElementById('openInboundModalBtn').click();
      })()`);
      await page.waitForSelector('#inbScanBarcodeBtn');
      await page.evalJs(`(function() {
        document.getElementById('inbBarcodeVideo').play = () => Promise.resolve();
        document.getElementById('inbScanBarcodeBtn').click();
      })()`);
      await sleep(300);

      const camResult = await page.evalJs(`({
        lot: document.getElementById('inbBatchCode').value,
        expiry: document.getElementById('inbExpiry').value,
        trackStopped: window.__mockStreamTrackStopped
      })`);
      assert.equal(camResult.lot, 'LOT-PBI5-CAM');
      assert.equal(camResult.expiry, '2028-01-10');
      assert.equal(camResult.trackStopped, true);
    } finally {
      await page.close();
    }
  });

  test('Negative UI: invalid, empty, corrupted GTIN, missing lot/expiry, and invalid date barcodes show visual errors', async (t) => {
    if (!ctx.hasBrowser) {
      t.skip('Chromium executable not found');
      return;
    }

    const page = await openInboundModalAsGudang();
    try {
      await page.evalJs(`(function() {
        document.getElementById('inbBatchCode').value = 'LOT-KEEP-ME';
        document.getElementById('inbExpiry').value = '2027-05-05';
        document.getElementById('inbBarcodeScanPanel').classList.remove('hidden');
      })()`);

      const invalidCases = [
        { code: '', expectedStatus: /Barcode kosong/ },
        { code: 'RANDOM-TEXT-123', expectedStatus: /Kode produk pada barcode tidak ditemukan/ },
        { code: '01095060001343591727063010LOT-BADGTIN', expectedStatus: /Kode produk pada barcode tidak ditemukan/ },
        { code: '(01)09506000134352(17)270630', expectedStatus: /Nomor lot tidak ditemukan/ },
        { code: '(01)09506000134352(10)LOT-NOEXP', expectedStatus: /Tanggal kedaluwarsa tidak ditemukan/ },
        { code: '(01)09506000134352(17)270230(10)LOT-BADDATE', expectedStatus: /Format tanggal kedaluwarsa pada barcode tidak valid/ },
        { code: '(01)09506000134352(17)271301(10)LOT-BADMONTH', expectedStatus: /Format tanggal kedaluwarsa pada barcode tidak valid/ }
      ];

      for (const item of invalidCases) {
        await page.evalJs(`(function() {
          document.getElementById('toastContainer').innerHTML = '';
          document.getElementById('inbBarcodeInput').value = ${JSON.stringify(item.code)};
          document.getElementById('inbApplyBarcodeBtn').click();
        })()`);
        await page.waitForSelector('#toastContainer .toast.bahaya');

        const stateAfter = await page.evalJs(`({
          toastTitle: document.querySelector('#toastContainer .toast.bahaya .toast-title')?.innerText,
          statusText: document.getElementById('inbBarcodeScanStatus').innerText,
          lot: document.getElementById('inbBatchCode').value,
          expiry: document.getElementById('inbExpiry').value
        })`);
        assert.equal(stateAfter.toastTitle, 'Barcode Tidak Valid');
        assert.match(stateAfter.statusText, item.expectedStatus);
        assert.equal(stateAfter.lot, 'LOT-KEEP-ME', 'Failed scan must not overwrite existing batch code');
        assert.equal(stateAfter.expiry, '2027-05-05', 'Failed scan must not overwrite existing expiry date');
      }
    } finally {
      await page.close();
    }
  });

  test('Negative API: missing required fields, bad types, unknown entities, and duplicate batch codes are rejected', async () => {
    const gudangToken = await ctx.login('gudang.surabaya@farmasi.id');
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');

    const badPayloads = [
      { payload: {}, desc: 'empty body' },
      { payload: { batch_code: '', vaccine_id: 1, quantity: 10, expiry_date: '2027-06-30', arrival_temp_c: 4.0, storage_location: 'Rak 1' }, desc: 'empty batch_code' },
      { payload: { batch_code: 'LOT-MISS-LOC', vaccine_id: 1, quantity: 10, expiry_date: '2027-06-30', arrival_temp_c: 4.0, storage_location: '   ' }, desc: 'blank storage_location' },
      { payload: { batch_code: 'LOT-ZERO-QTY', vaccine_id: 1, quantity: 0, expiry_date: '2027-06-30', arrival_temp_c: 4.0, storage_location: 'Rak 1' }, desc: 'zero quantity' },
      { payload: { batch_code: 'LOT-NEG-QTY', vaccine_id: 1, quantity: -10, expiry_date: '2027-06-30', arrival_temp_c: 4.0, storage_location: 'Rak 1' }, desc: 'negative quantity' },
      { payload: { batch_code: 'LOT-FLOAT-QTY', vaccine_id: 1, quantity: 10.5, expiry_date: '2027-06-30', arrival_temp_c: 4.0, storage_location: 'Rak 1' }, desc: 'fractional quantity' },
      { payload: { batch_code: 'LOT-BAD-DATE', vaccine_id: 1, quantity: 10, expiry_date: '30-06-2027', arrival_temp_c: 4.0, storage_location: 'Rak 1' }, desc: 'non-ISO expiry date' },
      { payload: { batch_code: 'LOT-NULL-TEMP', vaccine_id: 1, quantity: 10, expiry_date: '2027-06-30', arrival_temp_c: null, storage_location: 'Rak 1' }, desc: 'null arrival_temp_c' },
      { payload: { batch_code: 'LOT-BOOL-TEMP', vaccine_id: 1, quantity: 10, expiry_date: '2027-06-30', arrival_temp_c: true, storage_location: 'Rak 1' }, desc: 'boolean arrival_temp_c' }
    ];

    for (const { payload, desc } of badPayloads) {
      const res = await ctx.api('POST', '/batches/inbound', payload, gudangToken);
      assert.equal(res.status, 400, `Expected 400 for ${desc}, got ${res.status}`);
      assert.equal(res.body.error_code, 'ERR_BAD_REQUEST');
    }

    const dinkesMissingWh = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-DINKES-NOWH',
      vaccine_id: 1,
      quantity: 50,
      expiry_date: '2027-06-30',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    }, dinkesToken);
    assert.equal(dinkesMissingWh.status, 400);

    const unknownVaccine = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-NO-VAX',
      vaccine_id: 99999,
      quantity: 50,
      expiry_date: '2027-06-30',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    }, gudangToken);
    assert.equal(unknownVaccine.status, 404);
    assert.equal(unknownVaccine.body.error_code, 'ERR_NOT_FOUND');

    const unknownWarehouse = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-NO-WH',
      vaccine_id: 1,
      warehouse_id: 99999,
      quantity: 50,
      expiry_date: '2027-06-30',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    }, dinkesToken);
    assert.equal(unknownWarehouse.status, 404);

    const unknownManufacturer = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-NO-MFG',
      vaccine_id: 1,
      manufacturer_id: 99999,
      quantity: 50,
      expiry_date: '2027-06-30',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    }, gudangToken);
    assert.equal(unknownManufacturer.status, 404);

    const dupRes = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'lot-bcg-sby-01',
      vaccine_id: 1,
      quantity: 100,
      expiry_date: '2027-06-30',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    }, gudangToken);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error_code, 'ERR_CONFLICT');
  });

  test('Boundary cases: GS1 day-00/leap-year parsing and API quantity/temperature exact bounds', async (t) => {
    if (ctx.hasBrowser) {
      const page = await openInboundModalAsGudang();
      try {
        await page.evalJs(`(function() {
          document.getElementById('inbBarcodeScanPanel').classList.remove('hidden');
          document.getElementById('inbBarcodeInput').value = ']d2010950600013435217270200\\u001d10LOT-EOM-27';
          document.getElementById('inbApplyBarcodeBtn').click();
        })()`);
        const feb27 = await page.evalJs(`({
          lot: document.getElementById('inbBatchCode').value,
          expiry: document.getElementById('inbExpiry').value
        })`);
        assert.equal(feb27.lot, 'LOT-EOM-27');
        assert.equal(feb27.expiry, '2027-02-28');

        await page.evalJs(`(function() {
          document.getElementById('inbBarcodeScanPanel').classList.remove('hidden');
          document.getElementById('inbBarcodeInput').value = '(01)09506000134352(17)280200(10)LOT-LEAP-28';
          document.getElementById('inbApplyBarcodeBtn').click();
        })()`);
        const feb28 = await page.evalJs(`({
          lot: document.getElementById('inbBatchCode').value,
          expiry: document.getElementById('inbExpiry').value
        })`);
        assert.equal(feb28.lot, 'LOT-LEAP-28');
        assert.equal(feb28.expiry, '2028-02-29');
      } finally {
        await page.close();
      }
    } else {
      t.diagnostic('Chromium not found; skipping UI GS1 boundary check');
    }

    const gudangSbyToken = await ctx.login('gudang.surabaya@farmasi.id');
    const gudangMlgToken = await ctx.login('gudang.malang@farmasi.id');

    const minStdOk = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-BND-MIN-STD',
      vaccine_id: 1,
      quantity: 1,
      expiry_date: '2027-12-31',
      arrival_temp_c: 2.0,
      storage_location: 'Rak Batas Bawah'
    }, gudangSbyToken);
    assert.equal(minStdOk.status, 201);
    assert.equal(minStdOk.body.data.available_quantity, 1);

    const maxStdOk = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-BND-MAX-STD',
      vaccine_id: 1,
      quantity: 1,
      expiry_date: '2027-12-31',
      arrival_temp_c: 8.0,
      storage_location: 'Rak Batas Atas'
    }, gudangSbyToken);
    assert.equal(maxStdOk.status, 201);

    for (const outTemp of [1.9, 8.1]) {
      const outRes = await ctx.api('POST', '/batches/inbound', {
        batch_code: `LOT-BND-OUT-${outTemp}`,
        vaccine_id: 1,
        quantity: 10,
        expiry_date: '2027-12-31',
        arrival_temp_c: outTemp,
        storage_location: 'Rak Gagal'
      }, gudangSbyToken);
      assert.equal(outRes.status, 422);
      assert.equal(outRes.body.error_code, 'ERR_DOMAIN_VALIDATION');
    }

    for (const okTemp of [-25.0, -15.0]) {
      const okPfz = await ctx.api('POST', '/batches/inbound', {
        batch_code: `LOT-PFZ-OK-${okTemp}`,
        vaccine_id: 6,
        quantity: 6,
        expiry_date: '2027-12-31',
        arrival_temp_c: okTemp,
        storage_location: 'Freezer Khusus'
      }, gudangSbyToken);
      assert.equal(okPfz.status, 201);
    }

    for (const badTemp of [-25.1, -14.9]) {
      const badPfz = await ctx.api('POST', '/batches/inbound', {
        batch_code: `LOT-PFZ-BAD-${badTemp}`,
        vaccine_id: 6,
        quantity: 6,
        expiry_date: '2027-12-31',
        arrival_temp_c: badTemp,
        storage_location: 'Freezer Khusus'
      }, gudangSbyToken);
      assert.equal(badPfz.status, 422);
      assert.equal(badPfz.body.error_code, 'ERR_DOMAIN_VALIDATION');
    }

    const crossWhSameCode = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-BCG-SBY-01',
      vaccine_id: 1,
      quantity: 50,
      expiry_date: '2027-12-31',
      arrival_temp_c: 4.0,
      storage_location: 'Rak Malang'
    }, gudangMlgToken);
    assert.equal(crossWhSameCode.status, 201);
  });

  test('RBAC & scope isolation: rejects unauthenticated, non-warehouse roles, and cross-warehouse inbound', async (t) => {
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');
    const gudangSbyToken = await ctx.login('gudang.surabaya@farmasi.id');
    const pkmToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const prodToken = await ctx.login('supplychain@biofarma.co.id');

    const unauth = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-UNAUTH',
      vaccine_id: 1,
      quantity: 10,
      expiry_date: '2027-12-31',
      arrival_temp_c: 4.0,
      storage_location: 'Rak 1'
    });
    assert.equal(unauth.status, 401);

    for (const deniedToken of [pkmToken, prodToken]) {
      const postRes = await ctx.api('POST', '/batches/inbound', {
        batch_code: 'LOT-FORBIDDEN',
        vaccine_id: 1,
        warehouse_id: 1,
        quantity: 10,
        expiry_date: '2027-12-31',
        arrival_temp_c: 4.0,
        storage_location: 'Rak 1'
      }, deniedToken);
      assert.equal(postRes.status, 403);
      assert.equal(postRes.body.error_code, 'ERR_FORBIDDEN_SCOPE');

      const getRes = await ctx.api('GET', '/batches', null, deniedToken);
      assert.equal(getRes.status, 403);
    }

    const crossWh = await ctx.api('POST', '/batches/inbound', {
      batch_code: 'LOT-CROSS-WH',
      vaccine_id: 1,
      warehouse_id: 2,
      quantity: 10,
      expiry_date: '2027-12-31',
      arrival_temp_c: 4.0,
      storage_location: 'Rak Malang'
    }, gudangSbyToken);
    assert.equal(crossWh.status, 403);
    assert.equal(crossWh.body.error_code, 'ERR_FORBIDDEN_SCOPE');

    const dinkesOk = await ctx.api('POST', '/batches/inbound', {
      batch_code: `LOT-DINKES-MLG-${Date.now()}`,
      vaccine_id: 1,
      warehouse_id: 2,
      quantity: 100,
      expiry_date: '2027-12-31',
      arrival_temp_c: 5.0,
      storage_location: 'Lemari Malang 2'
    }, dinkesToken);
    assert.equal(dinkesOk.status, 201);
    assert.equal(dinkesOk.body.data.warehouse_id, 2);

    if (ctx.hasBrowser) {
      for (const email of ['puskesmas.wonokromo@surabaya.go.id', 'supplychain@biofarma.co.id']) {
        const page = await ctx.openPage();
        try {
          await page.setViewport(1280, 800);
          await page.uiLogin(email);
          const navViews = await page.evalJs(
            "Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map((el) => el.dataset.view)"
          );
          assert.equal(navViews.includes('inventory'), false, `${email} must not see inventory menu`);
          assert.equal(await page.evalJs("document.getElementById('openInboundModalBtn') === null"), true);
        } finally {
          await page.close();
        }
      }
    } else {
      t.diagnostic('Chromium not found; skipping UI RBAC check');
    }
  });
});
