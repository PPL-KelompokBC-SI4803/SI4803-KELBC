const assert = require('node:assert/strict');
const { createHybridSuiteContext, sleep } = require('./helpers/hybridPbiHarness');

async function registerPendingAccount(api, { name, email, role, regionId, note }) {
  const res = await api('POST', '/auth/register', {
    name,
    email,
    role,
    region_id: regionId,
    requested_facility_note: note,
    password: 'Password123!',
    confirmPassword: 'Password123!'
  });
  assert.equal(res.status, 201, `Registration failed for ${email}: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

async function run() {
  const ctx = await createHybridSuiteContext({
    prefix: 'pbi2',
    title: 'VAXCHAIN ID - PBI 2 (HANAFI): DYNAMIC RBAC MATRIX, REGION FILTER & USER APPROVAL E2E'
  });
  const { db, runCase, api, apiLogin, runPhase2Browser, finish } = ctx;

  try {
    console.log('\n[PHASE 1] Backend API & Database Verification (PBI 2)');

    const dinkesToken = (await apiLogin('admin.dinkes@jatimprov.go.id')).token;
    const gudangSbyToken = (await apiLogin('gudang.surabaya@farmasi.id')).token;
    const pkmWnkToken = (await apiLogin('puskesmas.wonokromo@surabaya.go.id')).token;
    const prodBioToken = (await apiLogin('supplychain@biofarma.co.id')).token;

    await runCase('PBI 2', 'RBAC & IDOR isolation strictly enforces role & entity boundaries (403)', async () => {
      for (const nonDinkes of [gudangSbyToken, pkmWnkToken, prodBioToken]) {
        assert.equal((await api('GET', '/users', null, nonDinkes)).status, 403);
        assert.equal(
          (await api('PATCH', '/users/4/approval', { status: 'inactive' }, nonDinkes)).status,
          403
        );
      }

      const mlgBatch = db.prepare('SELECT id FROM batches WHERE warehouse_id = 2 LIMIT 1').get();
      assert.equal((await api('GET', `/batches/${mlgBatch.id}`, null, gudangSbyToken)).status, 403);
      assert.equal(
        (await api('GET', '/stock-dashboard?location_type=facility&location_id=2', null, pkmWnkToken)).status,
        403
      );

      const kfPo = db.prepare('SELECT id FROM purchase_orders WHERE manufacturer_id = 2 LIMIT 1').get();
      assert.equal((await api('GET', `/purchase-orders/${kfPo.id}`, null, prodBioToken)).status, 403);
      assert.equal(
        (await api('PATCH', `/purchase-orders/${kfPo.id}/validate`, { decision: 'accept' }, prodBioToken)).status,
        403
      );

      assert.equal((await api('GET', '/requisitions', null, prodBioToken)).status, 403);
      assert.equal((await api('GET', '/purchase-orders', null, pkmWnkToken)).status, 403);
    });

    await runCase('PBI 2', 'GET /users filters by region_id & status and rejects invalid region_id (400)', async () => {
      const sbyUsers = await api('GET', '/users?region_id=2', null, dinkesToken);
      assert.equal(sbyUsers.status, 200);
      assert.ok(sbyUsers.body.data.length > 0);
      assert.equal(sbyUsers.body.data.every((u) => u.region_id === 2), true);

      const pendingUsers = await api('GET', '/users?status=pending', null, dinkesToken);
      assert.equal(pendingUsers.status, 200);
      assert.equal(pendingUsers.body.data.every((u) => u.status === 'pending'), true);

      const mlgApproved = await api('GET', '/users?status=approved&region_id=3', null, dinkesToken);
      assert.equal(mlgApproved.status, 200);
      assert.ok(mlgApproved.body.data.length > 0);
      assert.equal(
        mlgApproved.body.data.every((u) => u.status === 'approved' && u.region_id === 3),
        true
      );

      const badRegion = await api('GET', '/users?region_id=invalid', null, dinkesToken);
      assert.equal(badRegion.status, 400);
      assert.equal(badRegion.body.error_code, 'ERR_BAD_REQUEST');

      const badStatus = await api('GET', '/users?status=unknown', null, dinkesToken);
      assert.equal(badStatus.status, 400);
      assert.equal(badStatus.body.error_code, 'ERR_BAD_REQUEST');
    });

    await runCase('PBI 2', 'Approval enforces entity placement (422), self-guard (422) & login unlock/lock', async () => {
      const stamp = Date.now();
      const pendingGdg = await registerPendingAccount(api, {
        name: 'Calon Gudang PBI2',
        email: `gdg.pbi2.${stamp}@farmasi.id`,
        role: 'gudang',
        regionId: 3,
        note: 'Gudang Farmasi Malang'
      });
      const pendingPkm = await registerPendingAccount(api, {
        name: 'Calon Puskesmas PBI2',
        email: `pkm.pbi2.${stamp}@surabaya.go.id`,
        role: 'puskesmas',
        regionId: 2,
        note: 'Puskesmas Wonokromo'
      });
      const pendingProd = await registerPendingAccount(api, {
        name: 'Calon Produsen PBI2',
        email: `prod.pbi2.${stamp}@biofarma.co.id`,
        role: 'produsen',
        regionId: 1,
        note: 'PT Bio Farma'
      });

      const missingWh = await api(
        'PATCH',
        `/users/${pendingGdg.id}/approval`,
        { status: 'approved', region_id: 3 },
        dinkesToken
      );
      assert.equal(missingWh.status, 422);
      assert.equal(missingWh.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const missingFac = await api(
        'PATCH',
        `/users/${pendingPkm.id}/approval`,
        { status: 'approved', region_id: 2 },
        dinkesToken
      );
      assert.equal(missingFac.status, 422);
      assert.equal(missingFac.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const missingMfg = await api(
        'PATCH',
        `/users/${pendingProd.id}/approval`,
        { status: 'approved', region_id: 1 },
        dinkesToken
      );
      assert.equal(missingMfg.status, 422);
      assert.equal(missingMfg.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const boolWh = await api(
        'PATCH',
        `/users/${pendingGdg.id}/approval`,
        { status: 'approved', region_id: 2, warehouse_id: true },
        dinkesToken
      );
      assert.equal(boolWh.status, 422);

      const crossRegionMismatch = await api(
        'PATCH',
        `/users/${pendingGdg.id}/approval`,
        { status: 'approved', region_id: 2, warehouse_id: 2 },
        dinkesToken
      );
      assert.equal(crossRegionMismatch.status, 422);
      assert.equal(crossRegionMismatch.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const meDinkes = await api('GET', '/auth/me', null, dinkesToken);
      const selfBlock = await api(
        'PATCH',
        `/users/${meDinkes.body.user.id}/approval`,
        { status: 'inactive' },
        dinkesToken
      );
      assert.equal(selfBlock.status, 422);
      assert.equal(selfBlock.body.error_code, 'ERR_DOMAIN_VALIDATION');

      const okApprove = await api(
        'PATCH',
        `/users/${pendingGdg.id}/approval`,
        { status: 'approved', region_id: 3, warehouse_id: 2 },
        dinkesToken
      );
      assert.equal(okApprove.status, 200);
      assert.equal(okApprove.body.data.status, 'approved');

      const approvedLogin = await apiLogin(pendingGdg.email);
      assert.equal(approvedLogin.user.warehouse_id, 2);

      const rejectPkm = await api(
        'PATCH',
        `/users/${pendingPkm.id}/approval`,
        { status: 'rejected' },
        dinkesToken
      );
      assert.equal(rejectPkm.status, 200);
      const rejectedLogin = await api('POST', '/auth/login', {
        identifier: pendingPkm.email,
        password: 'Password123!'
      });
      assert.equal(rejectedLogin.status, 403);

      const deactivateGdg = await api(
        'PATCH',
        `/users/${pendingGdg.id}/approval`,
        { status: 'inactive' },
        dinkesToken
      );
      assert.equal(deactivateGdg.status, 200);
      const inactiveMe = await api('GET', '/auth/me', null, approvedLogin.token);
      assert.equal(inactiveMe.status, 403);
    });

    await runPhase2Browser('PBI 2 Headless CDP', async (cdp, frontendUrl) => {
      await runCase('UI PBI 2', 'Dinkes inspects 4-role table, filters region, approves/rejects & verifies sidebar DOM omission', async () => {
        const stamp = Date.now();
        const approveEmail = `ui.appr.${stamp}@farmasi.id`;
        const rejectEmail = `ui.rej.${stamp}@surabaya.go.id`;

        await registerPendingAccount(api, {
          name: 'Petugas Disetujui UI',
          email: approveEmail,
          role: 'gudang',
          regionId: 2,
          note: 'Gudang Farmasi Surabaya'
        });
        await registerPendingAccount(api, {
          name: 'Petugas Ditolak UI',
          email: rejectEmail,
          role: 'puskesmas',
          regionId: 2,
          note: 'Puskesmas Tambaksari'
        });

        const dinkesPage = await cdp.openPage(frontendUrl);
        await dinkesPage.setViewport(1280, 800);
        await dinkesPage.uiLogin('admin.dinkes@jatimprov.go.id');
        assert.equal(
          await dinkesPage.evalJs(`Boolean(document.querySelector('#sidebarNav .nav-item[data-view="users"]'))`),
          true
        );

        await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="users"]').click()`);
        await dinkesPage.waitForSelector('#usersRegionFilter');

        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="roles"]').click()`);
        await sleep(250);
        const roleAudit = await dinkesPage.evalJs(`(function() {
          const rows = document.querySelectorAll('#viewContainer tbody tr');
          const txt = document.getElementById('viewContainer')?.innerText || '';
          return { count: rows.length, hasKurir: txt.toLowerCase().includes('kurir') };
        })()`);
        assert.equal(roleAudit.count, 4, 'Ringkasan Wewenang Peran must show 4 active roles');
        assert.equal(roleAudit.hasKurir, false);

        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="all"]').click()`);
        await sleep(250);
        await dinkesPage.evalJs(`(function() {
          const sel = document.getElementById('usersRegionFilter');
          sel.value = '2';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await sleep(350);
        const sbyRows = await dinkesPage.evalJs(
          `Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`
        );
        assert.ok(sbyRows.length > 0 && sbyRows.every((t) => t.includes('Surabaya')));

        await dinkesPage.evalJs(`(function() {
          const sel = document.getElementById('usersRegionFilter');
          sel.value = 'all';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await sleep(300);

        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="pending"]').click()`);
        await dinkesPage.waitForSelector('.btn-manage-user');
        await dinkesPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes(${JSON.stringify(approveEmail)}));
          row.querySelector('.btn-manage-user').click();
        })()`);
        await dinkesPage.waitForSelector('#apprApproveBtn');
        await dinkesPage.evalJs(`document.getElementById('apprApproveBtn').click()`);
        await sleep(600);
        await dinkesPage.reload();
        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="all"]').click()`);
        await sleep(300);
        const approvedRowText = await dinkesPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes(${JSON.stringify(approveEmail)}));
          return row ? row.innerText : '';
        })()`);
        assert.ok(approvedRowText.includes('Aktif'));

        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="pending"]').click()`);
        await dinkesPage.waitForSelector('.btn-manage-user');
        await dinkesPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes(${JSON.stringify(rejectEmail)}));
          row.querySelector('.btn-manage-user').click();
        })()`);
        await dinkesPage.waitForSelector('#apprRejectBtn');
        await dinkesPage.evalJs(`document.getElementById('apprRejectBtn').click()`);
        await sleep(600);
        await dinkesPage.reload();
        await dinkesPage.evalJs(`document.querySelector('[data-user-tab="all"]').click()`);
        await sleep(300);
        const rejectedRowText = await dinkesPage.evalJs(`(function() {
          const row = Array.from(document.querySelectorAll('#viewContainer tbody tr')).find((r) => r.innerText.includes(${JSON.stringify(rejectEmail)}));
          return row ? row.innerText : '';
        })()`);
        assert.ok(rejectedRowText.includes('Ditolak'));
        await dinkesPage.close();

        const pkmPage = await cdp.openPage(frontendUrl);
        await pkmPage.setViewport(1280, 800);
        await pkmPage.uiLogin('puskesmas.wonokromo@surabaya.go.id');
        const pkmNav = await pkmPage.evalJs(
          `Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map((el) => el.dataset.view)`
        );
        assert.equal(pkmNav.includes('users'), false);
        assert.equal(pkmNav.includes('procurement'), false);
        await pkmPage.close();

        const prodPage = await cdp.openPage(frontendUrl);
        await prodPage.setViewport(1280, 800);
        await prodPage.uiLogin('supplychain@biofarma.co.id');
        const prodNav = await prodPage.evalJs(
          `Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map((el) => el.dataset.view)`
        );
        assert.equal(prodNav.includes('users'), false);
        assert.equal(prodNav.includes('order'), false);
        await prodPage.close();
      });
    });
  } finally {
    await finish('PBI 2 (HANAFI) TEST RESULT');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
