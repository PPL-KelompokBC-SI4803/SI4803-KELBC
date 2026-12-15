const assert = require('node:assert/strict');
const { createHybridSuiteContext, sleep } = require('./helpers/hybridPbiHarness');

async function run() {
  const ctx = await createHybridSuiteContext({
    prefix: 'pbi1',
    title: 'VAXCHAIN ID - PBI 1 (GALIH): AUTHENTICATION, REGISTRATION & SESSION E2E'
  });
  const { db, runCase, api, apiLogin, runPhase2Browser, finish } = ctx;

  try {
    console.log('\n[PHASE 1] Backend API & Database Verification (PBI 1)');
    const tokens = {};

    await runCase('PBI 1', '4 active roles authenticate via email/username & reject kurir/wrong password', async () => {
      const roles = db.prepare('SELECT role_name FROM roles').all().map((r) => r.role_name);
      assert.deepEqual(roles.sort(), ['dinkes', 'gudang', 'produsen', 'puskesmas']);

      const seedLogins = [
        ['dinkes', 'admin.dinkes@jatimprov.go.id', 'dinkes'],
        ['gudangSby', 'gudang.surabaya@farmasi.id', 'gudang'],
        ['gudangMlg', 'gudang.malang@farmasi.id', 'gudang'],
        ['gudangJbr', 'gudang.jember@farmasi.id', 'gudang'],
        ['pkmWnk', 'puskesmas.wonokromo@surabaya.go.id', 'puskesmas'],
        ['pkmTbs', 'puskesmas.tambaksari@surabaya.go.id', 'puskesmas'],
        ['pkmAmb', 'puskesmas.ambulu@jember.go.id', 'puskesmas'],
        ['prodBio', 'supplychain@biofarma.co.id', 'produsen'],
        ['prodKf', 'supplychain@kimiafarma.co.id', 'produsen']
      ];

      for (const [key, email, expectedRole] of seedLogins) {
        const res = await apiLogin(email);
        assert.equal(res.user.role, expectedRole);
        assert.ok(res.token);
        tokens[key] = res.token;
      }

      const byUsername = await apiLogin('gudang.surabaya');
      assert.equal(byUsername.user.role, 'gudang');

      const missingCreds = await api('POST', '/auth/login', { identifier: '', password: '' });
      assert.equal(missingCreds.status, 400);
      assert.equal(missingCreds.body.error_code, 'ERR_BAD_REQUEST');

      const badPass = await api('POST', '/auth/login', {
        identifier: 'admin.dinkes@jatimprov.go.id',
        password: 'WrongPassword!'
      });
      assert.equal(badPass.status, 401);
      assert.equal(badPass.body.error_code, 'ERR_UNAUTHORIZED');

      const kurirLogin = await api('POST', '/auth/login', {
        identifier: 'kurir@logistik.id',
        password: 'Password123!'
      });
      assert.equal(kurirLogin.status, 401);
      assert.equal(kurirLogin.body.error_code, 'ERR_UNAUTHORIZED');
    });

    await runCase('PBI 1', 'GET /auth/regions & GET /auth/me enforce public/protected boundaries', async () => {
      const regRes = await api('GET', '/auth/regions');
      assert.equal(regRes.status, 200);
      assert.ok(Array.isArray(regRes.body.data) && regRes.body.data.length >= 4);
      const codes = regRes.body.data.map((r) => r.code);
      assert.ok(codes.includes('JTM-PROV') && codes.includes('SBY'));
      assert.equal('password_hash' in regRes.body.data[0], false);

      const unauthMe = await api('GET', '/auth/me');
      assert.equal(unauthMe.status, 401);

      const pkmMe = await api('GET', '/auth/me', null, tokens.pkmWnk);
      assert.equal(pkmMe.status, 200);
      assert.equal(pkmMe.body.user.facility_id, 1);

      const gdgMe = await api('GET', '/auth/me', null, tokens.gudangSby);
      assert.equal(gdgMe.status, 200);
      assert.equal(gdgMe.body.user.warehouse_id, 1);

      const prodMe = await api('GET', '/auth/me', null, tokens.prodBio);
      assert.equal(prodMe.status, 200);
      assert.equal(prodMe.body.user.manufacturer_id, 1);
    });

    await runCase('PBI 1', 'POST /auth/register validates role, region, password & duplicate email', async () => {
      const pkmProv = await api('POST', '/auth/register', {
        name: 'Calon Puskesmas Prov',
        email: `pkm.prov.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 1,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(pkmProv.status, 400);
      assert.equal(pkmProv.body.error_code, 'ERR_BAD_REQUEST');

      const gdgProv = await api('POST', '/auth/register', {
        name: 'Calon Gudang Prov',
        email: `gdg.prov.${Date.now()}@test.id`,
        role: 'gudang',
        region_id: 1,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(gdgProv.status, 400);

      for (const forbiddenRole of ['dinkes', 'kurir']) {
        const badRole = await api('POST', '/auth/register', {
          name: 'Calon Terlarang',
          email: `role.${forbiddenRole}.${Date.now()}@test.id`,
          role: forbiddenRole,
          region_id: 2,
          password: 'Password123!',
          confirmPassword: 'Password123!'
        });
        assert.equal(badRole.status, 400);
        assert.equal(badRole.body.error_code, 'ERR_BAD_REQUEST');
      }

      const shortPass = await api('POST', '/auth/register', {
        name: 'Sandi Pendek',
        email: `short.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 2,
        password: '123',
        confirmPassword: '123'
      });
      assert.equal(shortPass.status, 400);

      const mismatchPass = await api('POST', '/auth/register', {
        name: 'Sandi Beda',
        email: `mismatch.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 2,
        password: 'Password123!',
        confirmPassword: 'Password999!'
      });
      assert.equal(mismatchPass.status, 400);

      const dupEmail = await api('POST', '/auth/register', {
        name: 'Duplikat Email',
        email: 'gudang.surabaya@farmasi.id',
        role: 'gudang',
        region_id: 2,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(dupEmail.status, 409);
      assert.equal(dupEmail.body.error_code, 'ERR_CONFLICT');

      const spacePass = await api('POST', '/auth/register', {
        name: 'Sandi Spasi',
        email: `space.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 2,
        password: '      ',
        confirmPassword: '      '
      });
      assert.equal(spacePass.status, 400);
      assert.equal(spacePass.body.error_code, 'ERR_BAD_REQUEST');

      const longPass = await api('POST', '/auth/register', {
        name: 'Sandi Panjang',
        email: `longpw.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 2,
        password: 'A'.repeat(73),
        confirmPassword: 'A'.repeat(73)
      });
      assert.equal(longPass.status, 400);
      assert.equal(longPass.body.error_code, 'ERR_BAD_REQUEST');

      const boolRegion = await api('POST', '/auth/register', {
        name: 'Wilayah Boolean',
        email: `boolreg.${Date.now()}@test.id`,
        role: 'produsen',
        region_id: true,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(boolRegion.status, 400);

      const longName = await api('POST', '/auth/register', {
        name: 'N'.repeat(121),
        email: `longname.${Date.now()}@test.id`,
        role: 'puskesmas',
        region_id: 2,
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(longName.status, 400);
    });

    await runCase('PBI 1', 'Pending & inactive accounts are blocked with 403 ERR_FORBIDDEN_SCOPE on login', async () => {
      const regEmail = `staf.pbi1.${Date.now()}@farmasi.id`;
      const regRes = await api('POST', '/auth/register', {
        name: 'Staf Uji PBI 1',
        email: regEmail,
        role: 'gudang',
        region_id: 3,
        requested_facility_note: 'UPTD Gudang Farmasi Malang',
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.body.data.status, 'pending');

      const pendingLogin = await api('POST', '/auth/login', {
        identifier: regEmail,
        password: 'Password123!'
      });
      assert.equal(pendingLogin.status, 403);
      assert.equal(pendingLogin.body.error_code, 'ERR_FORBIDDEN_SCOPE');

      const userId = regRes.body.data.id;
      const inactivateRes = await api(
        'PATCH',
        `/users/${userId}/approval`,
        { status: 'inactive' },
        tokens.dinkes
      );
      assert.equal(inactivateRes.status, 200);

      const inactiveLogin = await api('POST', '/auth/login', {
        identifier: regEmail,
        password: 'Password123!'
      });
      assert.equal(inactiveLogin.status, 403);
      assert.equal(inactiveLogin.body.error_code, 'ERR_FORBIDDEN_SCOPE');
    });

    await runPhase2Browser('PBI 1 Headless CDP', async (cdp, frontendUrl) => {
      await runCase('UI PBI 1', 'Password toggle & invalid credentials show inline alert on login form', async () => {
        const page = await cdp.openPage(frontendUrl);
        await page.setViewport(1280, 800);

        await page.evalJs(`document.getElementById('toggleLoginPassBtn').click()`);
        assert.equal(await page.evalJs(`document.getElementById('loginPassword').type`), 'text');
        await page.evalJs(`document.getElementById('toggleLoginPassBtn').click()`);
        assert.equal(await page.evalJs(`document.getElementById('loginPassword').type`), 'password');

        await page.evalJs(`(function() {
          document.getElementById('loginIdentifier').value = 'admin.dinkes@jatimprov.go.id';
          document.getElementById('loginPassword').value = 'SalahBanget!';
          document.getElementById('loginSubmitBtn').click();
        })()`);
        await page.waitForSelector('#authAlertBox:not(.hidden)');
        const alertText = await page.evalJs(`document.getElementById('authAlertBox').innerText`);
        assert.ok(alertText.toLowerCase().includes('tidak sesuai'));
        await page.close();
      });

      await runCase('UI PBI 1', 'Registration UI submits new user & shows pending approval notice', async () => {
        const page = await cdp.openPage(frontendUrl);
        await page.setViewport(1280, 800);
        const uiEmail = `ui.pbi1.${Date.now()}@farmasi.id`;

        await page.evalJs(`document.getElementById('tabRegisterBtn').click()`);
        await page.waitForSelector('#registerForm:not(.hidden)');
        await page.waitForSelector('#regRegion option[value="2"]');

        await page.evalJs(`(function() {
          document.getElementById('regName').value = 'Petugas Uji UI PBI 1';
          document.getElementById('regEmail').value = ${JSON.stringify(uiEmail)};
          document.getElementById('regRole').value = 'gudang';
          document.getElementById('regRole').dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('regRegion').value = '2';
          document.getElementById('regFacilityNote').value = 'Gudang Farmasi Surabaya';
          document.getElementById('regPassword').value = 'Password123!';
          document.getElementById('regConfirmPassword').value = 'Password123!';
          document.getElementById('registerSubmitBtn').click();
        })()`);
        await page.waitForSelector('#authAlertBox.sukses');
        const msg = await page.evalJs(`document.getElementById('authAlertBox').innerText`);
        assert.ok(msg.includes('Menunggu Persetujuan'));
        await page.close();
      });

      await runCase('UI PBI 1', 'Role login, route guard, sidebar toggle & logout session cleanup', async () => {
        const page = await cdp.openPage(frontendUrl);
        await page.setViewport(1280, 800);

        await page.uiLogin('puskesmas.wonokromo@surabaya.go.id');
        assert.equal(await page.evalJs(`window.location.hash`), '#order');
        const sidebarSummary = await page.evalJs(`document.getElementById('sidebarRoleSummary')?.innerText || ''`);
        assert.ok(sidebarSummary.includes('Puskesmas Wonokromo'));

        await page.evalJs(`window.location.hash = '#users'`);
        await sleep(300);
        assert.equal(await page.evalJs(`window.location.hash`), '#order');

        await page.evalJs(`document.getElementById('mobileMenuBtn').click()`);
        assert.equal(
          await page.evalJs(`document.getElementById('appShell').classList.contains('sidebar-collapsed')`),
          true
        );
        await page.evalJs(`document.getElementById('mobileMenuBtn').click()`);
        assert.equal(
          await page.evalJs(`document.getElementById('appShell').classList.contains('sidebar-collapsed')`),
          false
        );

        await page.evalJs(`document.querySelector('#sidebar #logoutBtn').click()`);
        await sleep(250);
        assert.equal(await page.evalJs(`sessionStorage.getItem('vaxchain_session_token')`), null);
        assert.equal(await page.evalJs(`document.getElementById('loginIdentifier').value`), '');
        assert.equal(await page.evalJs(`document.getElementById('loginPassword').value`), '');
        await page.close();
      });
    });
  } finally {
    await finish('PBI 1 (GALIH) TEST RESULT');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
