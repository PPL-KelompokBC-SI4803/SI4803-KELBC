const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { createPbiBrowserContext, sleep } = require('./helpers/pbiBrowserContext');

const VALID_PNG_SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';
let ctx = null;

function getJakartaDateOffset(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function deliverBatchToWonokromo({ vaccineId, doses, conditionStatus = 'baik_lengkap', arrivalTemp = 4.3 }) {
  const pkmToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
  const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');
  const gudangToken = await ctx.login('gudang.surabaya@farmasi.id');

  const reqRes = await ctx.api('POST', '/requisitions', {
    urgency: 'biasa',
    notes: `Pengiriman uji PBI 16 (${doses} dosis)`,
    items: [{ vaccine_id: vaccineId, requested_doses: doses }]
  }, pkmToken);
  assert.equal(reqRes.status, 201);
  const reqId = reqRes.body.data.id;
  const reqItemId = reqRes.body.data.items[0].id;

  const approveRes = await ctx.api('PATCH', `/requisitions/${reqId}/review`, { decision: 'approve' }, dinkesToken);
  assert.equal(approveRes.status, 200);

  const batch = ctx.db.prepare(`
    SELECT id FROM batches
    WHERE warehouse_id = 1 AND vaccine_id = ? AND status = 'tersedia'
      AND available_quantity >= ? AND expiry_date >= date('now', 'localtime')
    ORDER BY expiry_date ASC, id ASC LIMIT 1
  `).get(vaccineId, doses);
  assert.ok(batch, `Expected available batch for vaccine ${vaccineId}`);

  const boxRes = await ctx.api('POST', '/cold-boxes', {
    box_code: `BOX-PBI16-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    label: 'Kotak Uji PBI 16',
    box_category: 'transit_puskesmas'
  }, gudangToken);
  assert.equal(boxRes.status, 201);

  const dispatchRes = await ctx.api('POST', `/requisitions/${reqId}/pack-and-dispatch`, {
    box_allocations: [{
      box_id: boxRes.body.data.id,
      items: [{ requisition_item_id: reqItemId, batch_id: batch.id, quantity_doses: doses }]
    }],
    courier_name: 'Kurir Uji PBI 16',
    vehicle_plate: 'L 1616 TEST',
    driver_phone: '081234567890',
    eta_date: getJakartaDateOffset(1)
  }, gudangToken);
  assert.equal(dispatchRes.status, 201);

  const bastRes = await ctx.api('POST', `/shipments/${dispatchRes.body.data.id}/bast`, {
    receiver_name: 'Sri Wahyuni',
    condition_status: conditionStatus,
    arrival_temp_c: arrivalTemp,
    notes: 'Penerimaan uji PBI 16',
    recipient_signature_data: VALID_PNG_SIGNATURE,
    courier_signature_data: VALID_PNG_SIGNATURE
  }, pkmToken);
  assert.equal(bastRes.status, 201);

  return batch.id;
}

describe('PBI 16 - Pencatatan Pemakaian Harian & Wastage Faskes', () => {
  let primaryBatchId = null;
  let secondaryBatchId = null;
  let uiBatchId = null;
  let rejectedBastBatchId = null;

  before(async () => {
    ctx = await createPbiBrowserContext('pbi16');
    primaryBatchId = await deliverBatchToWonokromo({ vaccineId: 1, doses: 50 });
    secondaryBatchId = await deliverBatchToWonokromo({ vaccineId: 2, doses: 100 });
    uiBatchId = await deliverBatchToWonokromo({ vaccineId: 3, doses: 40 });
    rejectedBastBatchId = await deliverBatchToWonokromo({
      vaccineId: 4,
      doses: 20,
      conditionStatus: 'suhu_bermasalah',
      arrivalTemp: 11.5
    });
  });

  after(async () => {
    if (ctx) await ctx.close();
  });

  test('Happy path API: records usage & wastage reasons, upserts same day without double-counting, and syncs stock dashboard', async () => {
    const pkmToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const today = getJakartaDateOffset(0);
    const yesterday = getJakartaDateOffset(-1);

    const listBefore = await ctx.api('GET', `/facility-usage?date=${today}`, null, pkmToken);
    assert.equal(listBefore.status, 200);
    const targetBatch = listBefore.body.data.batches.find((b) => b.batch_id === primaryBatchId);
    assert.ok(targetBatch, 'Received batch must appear in facility-usage');
    assert.equal(targetBatch.available_doses, 50);

    const createRes = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: primaryBatchId,
      administered_doses: 9,
      wasted_doses: 1,
      wastage_reason: 'vial_pecah'
    }, pkmToken);
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.data.total_opened_doses, 10);
    assert.equal(createRes.body.data.wastage_rate, 10);
    assert.equal(createRes.body.data.wastage_reason, 'vial_pecah');

    const dashMid = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, pkmToken);
    assert.equal(dashMid.status, 200);
    const dashBatchMid = dashMid.body.data.batches.find((b) => b.id === primaryBatchId);
    assert.equal(dashBatchMid.quantity_doses, 40);

    const updateRes = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: primaryBatchId,
      administered_doses: 15,
      wasted_doses: 5,
      wastage_reason: 'sisa_vial_lewat_batas_waktu_vvm_berubah'
    }, pkmToken);
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.total_opened_doses, 20);
    assert.equal(updateRes.body.data.wastage_rate, 25);

    const listAfterUpdate = await ctx.api('GET', `/facility-usage?date=${today}`, null, pkmToken);
    assert.equal(
      listAfterUpdate.body.data.records.filter((r) => r.batch_id === primaryBatchId).length,
      1,
      'Same-day update must replace existing row without duplicates'
    );
    assert.equal(
      listAfterUpdate.body.data.batches.find((b) => b.batch_id === primaryBatchId).available_doses,
      30
    );

    const pastRes = await ctx.api('POST', '/facility-usage', {
      immunization_date: yesterday,
      batch_id: primaryBatchId,
      administered_doses: 8,
      wasted_doses: 2,
      wastage_reason: 'suhu_kulkas_puskesmas_drop'
    }, pkmToken);
    assert.equal(pastRes.status, 201);
    assert.equal(pastRes.body.data.wastage_rate, 20);

    const dashEnd = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, pkmToken);
    const dashBatchEnd = dashEnd.body.data.batches.find((b) => b.id === primaryBatchId);
    assert.equal(dashBatchEnd.quantity_doses, 20);
  });

  test('Happy path & boundary UI: wastage preview, >10% warning threshold, edit without duplicate, and stock sync', async (t) => {
    if (!ctx.hasBrowser) {
      t.skip('Chromium executable not found');
      return;
    }

    const page = await ctx.openPage();
    try {
      await page.setViewport(1280, 800);
      await page.uiLogin('puskesmas.wonokromo@surabaya.go.id');
      await page.evalJs("document.querySelector('#sidebarNav .nav-item[data-view=\"facility-usage\"]').click()");
      await page.waitForSelector('#facilityUsageForm');

      const atTenPct = await page.evalJs(`(function() {
        const sel = document.getElementById('usageBatch');
        sel.value = ${JSON.stringify(String(uiBatchId))};
        sel.dispatchEvent(new Event('change'));
        document.getElementById('administeredDoses').value = '9';
        document.getElementById('administeredDoses').dispatchEvent(new Event('input'));
        document.getElementById('wastedDoses').value = '1';
        document.getElementById('wastedDoses').dispatchEvent(new Event('input'));
        return {
          total: document.getElementById('totalOpenedDoses').innerText,
          rate: document.getElementById('wastageRate').innerText,
          balance: document.getElementById('batchBalance').innerText,
          warningHidden: document.getElementById('wastageWarning').classList.contains('hidden'),
          reasonHidden: document.getElementById('wastageReasonGroup').classList.contains('hidden')
        };
      })()`);
      assert.equal(atTenPct.total, '10 dosis');
      assert.equal(atTenPct.rate, '10.00%');
      assert.equal(atTenPct.balance, '30 dosis');
      assert.equal(atTenPct.warningHidden, true, 'Soft warning must remain hidden at exact 10.00%');
      assert.equal(atTenPct.reasonHidden, false, 'Wastage reason must show when wasted_doses > 0');

      const aboveTenPct = await page.evalJs(`(function() {
        document.getElementById('administeredDoses').value = '8';
        document.getElementById('administeredDoses').dispatchEvent(new Event('input'));
        document.getElementById('wastedDoses').value = '2';
        document.getElementById('wastedDoses').dispatchEvent(new Event('input'));
        return {
          rate: document.getElementById('wastageRate').innerText,
          warningHidden: document.getElementById('wastageWarning').classList.contains('hidden')
        };
      })()`);
      assert.equal(aboveTenPct.rate, '20.00%');
      assert.equal(aboveTenPct.warningHidden, false, 'Soft warning must show when wastage_rate > 10%');

      await page.evalJs("document.getElementById('saveFacilityUsageBtn').click()");
      await page.waitForSelector('#toastContainer .toast.peringatan');
      const invalidToast = await page.evalJs("document.querySelector('#toastContainer .toast.peringatan .toast-title')?.innerText");
      assert.equal(invalidToast, 'Data Belum Valid');

      await page.evalJs(`(function() {
        document.getElementById('wastageReason').value = 'vial_pecah';
        document.getElementById('saveFacilityUsageBtn').click();
      })()`);
      await page.waitForSelector(`[data-edit-batch="${uiBatchId}"]`);

      await page.evalJs(`(function() {
        document.querySelector('[data-edit-batch="${uiBatchId}"]').click();
        document.getElementById('administeredDoses').value = '18';
        document.getElementById('administeredDoses').dispatchEvent(new Event('input'));
        document.getElementById('saveFacilityUsageBtn').click();
      })()`);
      await sleep(500);

      const tableAudit = await page.evalJs(`({
        editBtnCount: document.querySelectorAll('[data-edit-batch="${uiBatchId}"]').length,
        rowText: document.querySelector('[data-edit-batch="${uiBatchId}"]')?.closest('tr')?.innerText || ''
      })`);
      assert.equal(tableAudit.editBtnCount, 1);
      assert.ok(tableAudit.rowText.includes('10.00%'));
      assert.ok(tableAudit.rowText.includes('Vial pecah'));

      await page.evalJs("document.querySelector('#sidebarNav .nav-item[data-view=\"view-stok\"]').click()");
      await page.waitForSelector('#view-stok .stock-breakdown-row');
      const vaxMrText = await page.evalJs("document.querySelector('#view-stok')?.innerText || ''");
      assert.ok(vaxMrText.includes('Vaksin Campak-Rubella (MR)'));
    } finally {
      await page.close();
    }
  });

  test('Negative API: rejects invalid dates, future dates, missing/bad batch IDs, invalid doses, and missing wastage reason', async () => {
    const pkmToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const today = getJakartaDateOffset(0);
    const tomorrow = getJakartaDateOffset(1);

    for (const badGetUrl of [
      '/facility-usage?date=',
      '/facility-usage?date=2026-02-30',
      '/facility-usage?date=not-a-date',
      `/facility-usage?date=${tomorrow}`,
      '/facility-usage?date=2999-12-31'
    ]) {
      const res = await ctx.api('GET', badGetUrl, null, pkmToken);
      assert.equal(res.status, 400, `Expected 400 for ${badGetUrl}`);
      assert.equal(res.body.error_code, 'ERR_BAD_REQUEST');
    }

    const badPosts = [
      { payload: { batch_id: secondaryBatchId, administered_doses: 1, wasted_doses: 0 }, desc: 'missing date' },
      { payload: { immunization_date: '2026-02-30', batch_id: secondaryBatchId, administered_doses: 1, wasted_doses: 0 }, desc: 'Feb 30' },
      { payload: { immunization_date: tomorrow, batch_id: secondaryBatchId, administered_doses: 1, wasted_doses: 0 }, desc: 'tomorrow date' },
      { payload: { immunization_date: today, batch_id: null, administered_doses: 1, wasted_doses: 0 }, desc: 'null batch_id' },
      { payload: { immunization_date: today, batch_id: true, administered_doses: 1, wasted_doses: 0 }, desc: 'boolean batch_id' },
      { payload: { immunization_date: today, batch_id: 0, administered_doses: 1, wasted_doses: 0 }, desc: 'zero batch_id' },
      { payload: { immunization_date: today, batch_id: 1.5, administered_doses: 1, wasted_doses: 0 }, desc: 'float batch_id' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: -1, wasted_doses: 0 }, desc: 'negative administered' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: 1, wasted_doses: -1, wastage_reason: 'vial_pecah' }, desc: 'negative wasted' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: 1.5, wasted_doses: 0 }, desc: 'float doses' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: true, wasted_doses: 0 }, desc: 'boolean doses' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: 0, wasted_doses: 0 }, desc: 'zero total opened' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: 5, wasted_doses: 1 }, desc: 'missing wastage_reason' },
      { payload: { immunization_date: today, batch_id: secondaryBatchId, administered_doses: 5, wasted_doses: 1, wastage_reason: 'alasan_lain' }, desc: 'invalid wastage_reason' }
    ];

    for (const { payload, desc } of badPosts) {
      const res = await ctx.api('POST', '/facility-usage', payload, pkmToken);
      assert.equal(res.status, 400, `Expected 400 for ${desc}, got ${res.status}`);
      assert.equal(res.body.error_code, 'ERR_BAD_REQUEST');
    }

    const notFoundBatch = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: 999999,
      administered_doses: 1,
      wasted_doses: 0
    }, pkmToken);
    assert.equal(notFoundBatch.status, 404);
    assert.equal(notFoundBatch.body.error_code, 'ERR_NOT_FOUND');
  });

  test('Boundary cases: min 1 dose, zero-waste reason clearing, exact max balance vs +1 overflow (422)', async () => {
    const pkmToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const today = getJakartaDateOffset(0);
    const yesterday = getJakartaDateOffset(-1);

    const minAdmin = await ctx.api('POST', '/facility-usage', {
      immunization_date: yesterday,
      batch_id: secondaryBatchId,
      administered_doses: 1,
      wasted_doses: 0,
      wastage_reason: 'vial_pecah'
    }, pkmToken);
    assert.equal(minAdmin.status, 201);
    assert.equal(minAdmin.body.data.wastage_rate, 0);
    assert.equal(minAdmin.body.data.wastage_reason, null);

    const overflow = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: secondaryBatchId,
      administered_doses: 100,
      wasted_doses: 0
    }, pkmToken);
    assert.equal(overflow.status, 422);
    assert.equal(overflow.body.error_code, 'ERR_INSUFFICIENT_STOCK');

    const exactMax = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: secondaryBatchId,
      administered_doses: 0,
      wasted_doses: 99,
      wastage_reason: 'suhu_kulkas_puskesmas_drop'
    }, pkmToken);
    assert.equal(exactMax.status, 201);
    assert.equal(exactMax.body.data.total_opened_doses, 99);
    assert.equal(exactMax.body.data.wastage_rate, 100);

    const dashAfterExhaust = await ctx.api('GET', '/stock-dashboard?location_type=facility&location_id=1', null, pkmToken);
    assert.equal(dashAfterExhaust.body.data.batches.some((b) => b.id === secondaryBatchId), false);
  });

  test('RBAC & scope isolation: puskesmas-only access, cross-facility denial, and quarantined BAST rejection', async (t) => {
    const dinkesToken = await ctx.login('admin.dinkes@jatimprov.go.id');
    const gudangToken = await ctx.login('gudang.surabaya@farmasi.id');
    const prodToken = await ctx.login('supplychain@biofarma.co.id');
    const pkmTbsToken = await ctx.login('puskesmas.tambaksari@surabaya.go.id');
    const pkmWnkToken = await ctx.login('puskesmas.wonokromo@surabaya.go.id');
    const today = getJakartaDateOffset(0);

    const unauth = await ctx.api('GET', `/facility-usage?date=${today}`);
    assert.equal(unauth.status, 401);

    for (const deniedToken of [dinkesToken, gudangToken, prodToken]) {
      assert.equal((await ctx.api('GET', `/facility-usage?date=${today}`, null, deniedToken)).status, 403);
      assert.equal((await ctx.api('POST', '/facility-usage', {
        immunization_date: today,
        batch_id: primaryBatchId,
        administered_doses: 1,
        wasted_doses: 0
      }, deniedToken)).status, 403);
    }

    const crossFacility = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: primaryBatchId,
      administered_doses: 1,
      wasted_doses: 0
    }, pkmTbsToken);
    assert.equal(crossFacility.status, 403);
    assert.equal(crossFacility.body.error_code, 'ERR_FORBIDDEN_SCOPE');

    const quarantinedUsage = await ctx.api('POST', '/facility-usage', {
      immunization_date: today,
      batch_id: rejectedBastBatchId,
      administered_doses: 1,
      wasted_doses: 0
    }, pkmWnkToken);
    assert.equal(quarantinedUsage.status, 403);
    assert.equal(quarantinedUsage.body.error_code, 'ERR_FORBIDDEN_SCOPE');

    if (ctx.hasBrowser) {
      for (const email of [
        'admin.dinkes@jatimprov.go.id',
        'gudang.surabaya@farmasi.id',
        'supplychain@biofarma.co.id'
      ]) {
        const page = await ctx.openPage();
        try {
          await page.setViewport(1280, 800);
          await page.uiLogin(email);
          const navViews = await page.evalJs(
            "Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map((el) => el.dataset.view)"
          );
          assert.equal(navViews.includes('facility-usage'), false, `${email} must not see facility-usage menu`);
        } finally {
          await page.close();
        }
      }
    } else {
      t.diagnostic('Chromium not found; skipping UI RBAC check');
    }
  });
});
