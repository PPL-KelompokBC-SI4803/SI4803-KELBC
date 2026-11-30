const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_ui_audit_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { startFrontendServer } = require('../frontend/server');
const { startSimulatorServer } = require('../simulator/server');
const { db } = require('../backend/config/database');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9232;

const BANNED_JARGON_REGEXES = [
  /\bRBAC\b/i,
  /\bMatrix\b/i,
  /\bJWT\b/i,
  /\bRFC\s*7519\b/i,
  /\bJOSE\b/i,
  /\bBcrypt\b/i,
  /\bPayload Claims\b/i,
  /\bSub\b/,
  /\bExp\b/,
  /\bAPI\b/,
  /\bEndpoint\b/i,
  /\bJSON\b/i,
  /\bCSV\b/i,
  /\bDebug\b/i,
  /Simulasi frontend/i,
  /\bFEFO\b/i,
  /\bInbound\b/i,
  /\bOutbound\b/i,
  /\bPO Agregasi\b/i,
  /\bPurchase Order\b/i,
  /\bAgregasi\b/i,
  /\bDispatch\b/i,
  /\be-Requisition\b/i,
  /\bFeed\b/i,
  /\bMonitoring\b/i,
  /\bSeverity\b/i,
  /\bAcknowledge\b/i,
  /\bOn Route\b/i,
  /\bDelayed\b/i,
  /\bArrived\b/i,
  /\bETA\b/i,
  /\bWGS-84\b/i,
  /\bGS1\b/i,
  /\bGTIN-14\b/i,
  /\bAuto-Track\b/i,
  /\bPending\b/i,
  /\bSAFE\b/,
  /\bUNSAFE\b/,
  /\bLock\b/i,
  /\bUnlock\b/i,
  /\bCold Chain\b/i,
  /\bCold Storage\b/i,
  /\bMulti-Batch\b/i,
  /\bTelemetri\b/i,
  /\bIoT\b/i,
  /\bNode\b/i,
  /\bPing\b/i,
  /\bPairing\b/i,
  /\bThermo-Box\b/i,
  /\bEkskursi\b/i,
  /\bLoRa\b/i,
  /\b4G LTE\b/i,
  /\bBaseline Suhu\b/i,
  /\bPBI\b/i,
  /\bVAX-6\b/i,
  /\bTRK-03\b/i,
  /\bTERKUNCI\b/i
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForSelector(page, selector, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await page.evalJs(`document.querySelector(${JSON.stringify(selector)}) !== null`);
    if (found) return;
    await sleep(100);
  }
  const diag = await page.evalJs(`({
    toasts: document.getElementById('toastContainer')?.innerText || '',
    modal: document.getElementById('modalHost')?.innerText || '',
    hash: window.location.hash
  })`);
  throw new Error(`Timed out waiting for '${selector}'. ConsoleErrors=${JSON.stringify(page.consoleErrors)} PageErrors=${JSON.stringify(page.pageErrors)} Diag=${JSON.stringify(diag)}`);
}

function scanBannedText(text, contextLabel) {
  const hits = [];
  for (const rx of BANNED_JARGON_REGEXES) {
    const m = text.match(rx);
    if (m) {
      hits.push(`${rx.toString()} -> "${m[0]}"`);
    }
  }
  assert.equal(hits.length, 0, `Banned jargon found in ${contextLabel}: ${hits.join('; ')}`);
}

async function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  function send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  }

  return {
    send,
    on,
    close: () => ws.close(),
    async openContextPage(url) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url, browserContextId });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

      const consoleErrors = [];
      const pageErrors = [];
      const badNetworkStatuses = [];

      on('Runtime.consoleAPICalled', (p) => {
        if (p.type === 'error') consoleErrors.push(JSON.stringify(p.args));
      });
      on('Runtime.exceptionThrown', (p) => {
        pageErrors.push(p.exceptionDetails?.text || 'Uncaught exception');
      });
      on('Network.responseReceived', (p) => {
        if (p.response && (p.response.status === 404 || p.response.status >= 500)) {
          badNetworkStatuses.push(`${p.response.status} ${p.response.url}`);
        }
      });

      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      await send('Network.enable', {}, sessionId);
      await sleep(700);

      return {
        sessionId,
        consoleErrors,
        pageErrors,
        badNetworkStatuses,
        async setViewport(width, height) {
          await send(
            'Emulation.setDeviceMetricsOverride',
            { width, height, deviceScaleFactor: 1, mobile: width < 800 },
            sessionId
          );
          await sleep(250);
        },
        async evalJs(expr) {
          const r = await send(
            'Runtime.evaluate',
            { expression: expr, awaitPromise: true, returnByValue: true },
            sessionId
          );
          if (r.exceptionDetails) {
            throw new Error(`Browser JS exception: ${JSON.stringify(r.exceptionDetails)}`);
          }
          return r.result ? r.result.value : undefined;
        },
        async reload() {
          await send('Page.reload', {}, sessionId);
          await sleep(1000);
        }
      };
    }
  };
}

async function waitForCdpWs() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (res.ok) {
        const info = await res.json();
        return info.webSocketDebuggerUrl;
      }
    } catch (_) {}
    await sleep(300);
  }
  throw new Error('Timeout waiting for Chrome CDP');
}

async function loginPage(page, email) {
  await page.evalJs(`(function() {
    document.getElementById('loginIdentifier').value = ${JSON.stringify(email)};
    document.getElementById('loginPassword').value = 'Password123!';
    document.getElementById('loginSubmitBtn').click();
  })()`);
  for (let i = 0; i < 25; i++) {
    const ok = await page.evalJs(`!document.getElementById('appShell').classList.contains('hidden') && document.querySelectorAll('#sidebarNav .nav-item').length > 0`);
    if (ok) break;
    await sleep(200);
  }
  await sleep(400);
}

async function auditAllViewsAndViewports(page, role, expectedMenus) {
  // Check strict DOM omission of forbidden elements
  const leakCheck = await page.evalJs(`(function() {
    const navLabels = Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map(b => b.innerText.trim());
    const lockedCount = document.querySelectorAll('.locked').length;
    const html = document.body.innerText;
    return {
      navLabels,
      lockedCount,
      hasTerkunci: html.includes('TERKUNCI'),
      hasRbacMatrix: html.includes('RBAC Matrix'),
      hasTokenJwt: html.includes('Token JWT')
    };
  })()`);

  assert.deepEqual(leakCheck.navLabels, expectedMenus, `Unexpected nav menus for role ${role}`);
  assert.equal(leakCheck.lockedCount, 0, `.locked elements found for ${role}`);
  assert.equal(leakCheck.hasTerkunci, false, `TERKUNCI found for ${role}`);
  assert.equal(leakCheck.hasRbacMatrix, false, `RBAC Matrix found for ${role}`);
  assert.equal(leakCheck.hasTokenJwt, false, `Token JWT found for ${role}`);

  if (role !== 'dinkes') {
    const adminBtnCheck = await page.evalJs(`(function() {
      const t = document.body.innerText;
      return {
        hasSetujuiPesanan: t.includes('Setujui Pesanan'),
        hasBuatPo: t.includes('Buat Pesanan ke Pabrik'),
        hasKelolaAkun: t.includes('Kelola Akun Pengguna')
      };
    })()`);
    assert.equal(adminBtnCheck.hasSetujuiPesanan, false, `Admin button leaked to ${role}`);
    assert.equal(adminBtnCheck.hasBuatPo, false, `Admin PO button leaked to ${role}`);
    assert.equal(adminBtnCheck.hasKelolaAkun, false, `Admin User menu leaked to ${role}`);

    // Direct URL hash redirect guard
    await page.evalJs(`window.location.hash = '#users'`);
    await sleep(300);
    const activeAfterUnauthorized = await page.evalJs(`window.location.hash`);
    assert.notEqual(activeAfterUnauthorized, '#users', `Unauthorized route #users was not redirected for ${role}`);
  }

  const navButtons = await page.evalJs(`Array.from(document.querySelectorAll('#sidebarNav .nav-item')).map(b => b.dataset.view)`);
  for (const viewId of navButtons) {
    await page.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="' + ${JSON.stringify(viewId)} + '"]').click()`);
    await sleep(500);

    // Click all visible sub-tabs on this view so every tab is checked for overflow & jargon
    const tabCount = await page.evalJs(`document.querySelectorAll('.tab-btn').length`);
    const iterations = Math.max(1, tabCount);
    for (let tIdx = 0; tIdx < iterations; tIdx++) {
      if (tabCount > 0) {
        await page.evalJs(`document.querySelectorAll('.tab-btn')[${tIdx}].click()`);
        await sleep(350);
      }

      for (const [w, h] of [[1280, 800], [768, 900]]) {
        await page.setViewport(w, h);
        const metrics = await page.evalJs(`(function() {
          const tooShort = [];
          document.querySelectorAll('#sidebarNav .nav-item, .btn-primary').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && r.height < 44) {
              tooShort.push(el.innerText.trim() + ':' + r.height.toFixed(1) + 'px');
            }
          });
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            text: document.body.innerText,
            tooShort
          };
        })()`);
        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth,
          `Horizontal overflow for role=${role} view=${viewId} tab=${tIdx} at ${w}x${h}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
        );
        assert.equal(
          metrics.tooShort.length,
          0,
          `Buttons shorter than 44px for ${role}:${viewId} at ${w}x${h}: ${metrics.tooShort.join(', ')}`
        );
        scanBannedText(metrics.text, `${role}:${viewId}:tab${tIdx}`);
      }
    }
  }
  await page.setViewport(1280, 800);
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - UI VISIBILITY, CLICKABILITY, RESPONSIVE & JARGON AUDIT');
  console.log('='.repeat(70));

  seedDatabase({ reset: true });
  const backendServer = await startBackendServer(3000);
  const frontendServer = await startFrontendServer(5173);
  const simulatorServer = await startSimulatorServer(5174);

  const profileDir = path.join(os.tmpdir(), `vaxchain_chrome_ui_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const chrome = spawn(
    CHROME_PATH,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profileDir}`,
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  let cdp;
  try {
    const wsUrl = await waitForCdpWs();
    cdp = await createCdpClient(wsUrl);

    // 1. Audit Auth Screen (Login + Register tab) + Simulator UI (responsive + zero jargon + zero 404/500)
    const authPage = await cdp.openContextPage('http://localhost:5173');
    for (const tabSelector of ['#tabLoginBtn', '#tabRegisterBtn']) {
      await authPage.evalJs(`document.querySelector(${JSON.stringify(tabSelector)}).click()`);
      await sleep(250);
      for (const [w, h] of [[1280, 800], [768, 900]]) {
        await authPage.setViewport(w, h);
        const m = await authPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, t: document.body.innerText })`);
        assert.ok(m.sw <= m.iw, `Auth screen (${tabSelector}) overflow at ${w}x${h}`);
        scanBannedText(m.t, `authScreen:${tabSelector}:${w}`);
      }
    }
    await authPage.evalJs(`document.querySelector('#tabLoginBtn').click()`);
    assert.equal(authPage.badNetworkStatuses.length, 0, `HTTP errors on auth: ${authPage.badNetworkStatuses}`);

    // Direct path route guard test: non-admin navigating to /users redirects away
    const pathGuardPage = await cdp.openContextPage('http://localhost:5173/users');
    await pathGuardPage.setViewport(1280, 800);
    await loginPage(pathGuardPage, 'gudang.surabaya@farmasi.id');
    const pathGuardHash = await pathGuardPage.evalJs(`window.location.hash`);
    assert.equal(pathGuardHash, '#inventory', 'Direct /users path must redirect gudang user to #inventory');

    const simPage = await cdp.openContextPage('http://localhost:5174');
    await sleep(600);
    for (const [w, h] of [[1280, 800], [768, 900]]) {
      await simPage.setViewport(w, h);
      const m = await simPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, t: document.body.innerText })`);
      assert.ok(m.sw <= m.iw, `Simulator overflow at ${w}x${h}`);
      scanBannedText(m.t, `simulator:${w}`);
    }
    assert.equal(simPage.badNetworkStatuses.length, 0, `HTTP errors on simulator: ${simPage.badNetworkStatuses}`);
    console.log('  PASS: Auth screen & Simulator pass 768x900 + 1280x800 zero-overflow & zero-jargon checks');

    // 2. Audit all 4 roles (menus, DOM omission, responsive, jargon, zero errors)
    const rolesSpec = [
      {
        role: 'dinkes',
        email: 'admin.dinkes@jatimprov.go.id',
        menus: [
          'Persetujuan Pesanan',
          'Ringkasan Wilayah',
          'Stok & Kemas Kotak',
          'Pesanan ke Pabrik',
          'Pantau Suhu Kotak',
          'Status Pengiriman',
          'Kelola Akun Pengguna'
        ]
      },
      {
        role: 'gudang',
        email: 'gudang.surabaya@farmasi.id',
        menus: [
          'Stok & Kemas Kotak',
          'Pesanan ke Pabrik',
          'Pantau Suhu Kotak',
          'Status Pengiriman'
        ]
      },
      {
        role: 'puskesmas',
        email: 'puskesmas.wonokromo@surabaya.go.id',
        menus: [
          'Pesan Vaksin',
          'Pantau Suhu Kotak',
          'Status Pengiriman'
        ]
      },
      {
        role: 'produsen',
        email: 'supplychain@biofarma.co.id',
        menus: [
          'Pesanan ke Pabrik',
          'Pantau Suhu Kotak',
          'Status Pengiriman'
        ]
      }
    ];

    for (const spec of rolesSpec) {
      const p = await cdp.openContextPage('http://localhost:5173');
      await p.setViewport(1280, 800);
      await loginPage(p, spec.email);
      await auditAllViewsAndViewports(p, spec.role, spec.menus);
      assert.equal(p.consoleErrors.length, 0, `Console errors for ${spec.role}: ${p.consoleErrors}`);
      assert.equal(p.pageErrors.length, 0, `Uncaught page errors for ${spec.role}: ${p.pageErrors}`);
      assert.equal(p.badNetworkStatuses.length, 0, `HTTP 404/500 for ${spec.role}: ${p.badNetworkStatuses}`);
      console.log(`  PASS: Role '${spec.role}' passed DOM omission, responsive 768/1280, zero-jargon, zero-errors`);
    }

    // 3. Interactive End-to-End Clickability & Persistence across Page Reload
    // 3A. Puskesmas adds 2 vaccines to cart and submits order
    const pkmPage = await cdp.openContextPage('http://localhost:5173');
    await pkmPage.setViewport(1280, 800);
    await loginPage(pkmPage, 'puskesmas.wonokromo@surabaya.go.id');
    await pkmPage.evalJs(`(function() {
      const addBtns = document.querySelectorAll('.btn-add-cart');
      addBtns[0].click();
      addBtns[1].click();
    })()`);
    await sleep(300);
    await pkmPage.evalJs(`document.getElementById('submitCartBtn').click()`);
    await sleep(700);
    await pkmPage.reload();
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await sleep(500);
    const pkmPersisted = await pkmPage.evalJs(`document.body.innerText.includes('ORD-2026-')`);
    assert.equal(pkmPersisted, true, 'Puskesmas submitted order must persist after reload');

    // 3B. Dinkes approves the new order AND creates a factory PO
    const dinkesPage = await cdp.openContextPage('http://localhost:5173');
    await dinkesPage.setViewport(1280, 800);
    await loginPage(dinkesPage, 'admin.dinkes@jatimprov.go.id');
    await dinkesPage.evalJs(`document.querySelector('.btn-review-order').click()`);
    await sleep(300);
    await dinkesPage.evalJs(`document.getElementById('modalApproveOrderBtn').click()`);
    await sleep(700);
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await sleep(500);
    await dinkesPage.evalJs(`document.getElementById('openCreatePoBtn').click()`);
    await sleep(300);
    await dinkesPage.evalJs(`(function() {
      document.querySelector('.po-vax-check').checked = true;
      document.getElementById('poCreateSubmitBtn').click();
    })()`);
    await sleep(700);
    await dinkesPage.reload();
    const dinkesPoCount = await dinkesPage.evalJs(`document.querySelectorAll('.btn-open-po-detail').length`);
    assert.ok(dinkesPoCount >= 4, 'Created PO must persist after reload');

    // 3C. Produsen Bio Farma accepts and dispatches PO-2026-0001
    const prodPage = await cdp.openContextPage('http://localhost:5173');
    await prodPage.setViewport(1280, 800);
    await loginPage(prodPage, 'supplychain@biofarma.co.id');
    await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      targetRow.querySelector('.btn-open-po-detail').click();
    })()`);
    await sleep(300);
    await prodPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
    await sleep(700);
    await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      targetRow.querySelector('.btn-open-po-detail').click();
    })()`);
    await sleep(300);
    await prodPage.evalJs(`document.getElementById('poDispSubmitBtn').click()`);
    await sleep(800);
    await prodPage.reload();
    const prodDispatched = await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      return targetRow && targetRow.innerText.includes('Sedang Dikirim');
    })()`);
    assert.equal(prodDispatched, true, 'Produsen PO dispatch status must persist after reload');

    // 3D. Gudang Surabaya receives PO-2026-0001 via "Terima Kiriman Pabrik" UI modal + packs & dispatches an approved order
    const gudangPage = await cdp.openContextPage('http://localhost:5173');
    await gudangPage.setViewport(1280, 800);
    await loginPage(gudangPage, 'gudang.surabaya@farmasi.id');
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await sleep(500);
    await gudangPage.evalJs(`(function() {
      window.print = function() { window.__gudangPrintCalled = true; };
      document.querySelector('.btn-receive-po').click();
    })()`);
    await sleep(300);
    await gudangPage.evalJs(`document.getElementById('recPoSubmitBtn').click()`);
    await sleep(800);
    const poReceivedUi = await gudangPage.evalJs(`document.body.innerText.includes('Sudah Diterima Gudang')`);
    assert.equal(poReceivedUi, true, 'Gudang Receive Factory PO modal must update status to Sudah Diterima Gudang');

    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
    await waitForSelector(gudangPage, '.btn-pack-dispatch');
    await gudangPage.evalJs(`document.querySelector('.btn-pack-dispatch').click()`);
    await waitForSelector(gudangPage, '#packSubmitBtn');
    await gudangPage.evalJs(`document.getElementById('packSubmitBtn').click()`);
    await sleep(800);
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await sleep(600);
    const shipVisible = await gudangPage.evalJs(`document.body.innerText.includes('Sedang Dikirim')`);
    assert.equal(shipVisible, true, 'Gudang packed & dispatched shipment must appear in Status Pengiriman');

    // 3E. Puskesmas BAST Modal (Normal print + Temperature Monitor SVG Chart + Suhu Bermasalah -> 1-click Replacement)
    await pkmPage.reload();
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await sleep(500);
    await pkmPage.evalJs(`(function() {
      window.__printInvoked = false;
      window.print = function() { window.__printInvoked = true; };
      document.querySelector('.btn-track-bast').click();
    })()`);
    await sleep(400);
    await pkmPage.evalJs(`document.getElementById('bastConfirmBtn').click()`);
    await sleep(800);
    const bastCheck = await pkmPage.evalJs(`({
      printed: window.__printInvoked,
      lastBast: window.__lastPrintedBast,
      printHtml: document.getElementById('printBastContainer').innerText
    })`);
    assert.equal(bastCheck.printed, true, 'window.print() must be invoked on BAST confirmation');
    assert.ok(bastCheck.lastBast && bastCheck.lastBast.startsWith('BAST-'), 'BAST number must be recorded');
    assert.ok(bastCheck.printHtml.includes('BUKTI SERAH TERIMA (BAST) VAKSIN'));
    scanBannedText(bastCheck.printHtml, 'bastPrint');

    // Test Puskesmas Kepanjen BAST with suhu_bermasalah -> quarantine + 1-click replacement order
    const kpjPage = await cdp.openContextPage('http://localhost:5173');
    await kpjPage.setViewport(1280, 800);
    await loginPage(kpjPage, 'puskesmas.kepanjen@malang.go.id');
    await kpjPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await sleep(500);
    await kpjPage.evalJs(`(function() {
      window.print = function() {};
      document.querySelector('.btn-track-bast').click();
    })()`);
    await sleep(400);
    await kpjPage.evalJs(`(function() {
      document.getElementById('bastArrivalTemp').value = '11.5';
      document.getElementById('bastCondition').value = 'suhu_bermasalah';
      document.getElementById('bastNotes').value = 'Suhu tiba panas saat pemeriksaan';
      document.getElementById('bastConfirmBtn').click();
    })()`);
    await sleep(800);
    const hasReplaceBtn = await kpjPage.evalJs(`document.querySelector('.btn-request-replacement') !== null`);
    assert.equal(hasReplaceBtn, true, 'Suhu Bermasalah BAST must offer 1-click Ajukan Pengiriman Pengganti button');
    await kpjPage.evalJs(`document.querySelector('.btn-request-replacement').click()`);
    await sleep(700);
    const kpjOrderCount = await kpjPage.evalJs(`document.querySelectorAll('.btn-request-replacement').length`);
    assert.ok(kpjOrderCount >= 1);
    const replExists = db.prepare('SELECT id FROM requisitions WHERE replacement_for_order_id = 3').get();
    assert.ok(replExists, '1-click replacement order must persist in SQLite');

    // 3F. Temperature Monitor Box History Modal & SVG Chart
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="temperature"]').click()`);
    await sleep(500);
    await gudangPage.evalJs(`document.querySelector('.btn-box-history').click()`);
    await sleep(500);
    const svgCheck = await gudangPage.evalJs(`(function() {
      const modal = document.getElementById('modalHost');
      const hasSvg = modal && modal.querySelector('svg polyline') !== null;
      const modalText = modal ? modal.innerText : '';
      return { hasSvg, modalText };
    })()`);
    assert.equal(svgCheck.hasSvg, true, 'Box History modal must render temperature trend SVG chart');
    scanBannedText(svgCheck.modalText, 'boxHistoryModal');

    // 3G. Registration -> Dinkes Entity-Assigned Approval (with Malang region filtering!) -> New User Login
    const regPage = await cdp.openContextPage('http://localhost:5173');
    await regPage.setViewport(1280, 800);
    const newStaffEmail = `malang.baru.${Date.now()}@puskesmas.go.id`;
    await regPage.evalJs(`(function() {
      document.getElementById('tabRegisterBtn').click();
    })()`);
    await sleep(300);
    await regPage.evalJs(`(function() {
      document.getElementById('regName').value = 'dr. Ratna Malang';
      document.getElementById('regEmail').value = ${JSON.stringify(newStaffEmail)};
      document.getElementById('regRole').value = 'puskesmas';
      document.getElementById('regRegion').value = '3';
      document.getElementById('regFacilityNote').value = 'Puskesmas Kepanjen';
      document.getElementById('regPassword').value = 'Password123!';
      document.getElementById('regConfirmPassword').value = 'Password123!';
      document.getElementById('registerSubmitBtn').click();
    })()`);
    await sleep(700);

    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="users"]').click()`);
    await sleep(500);
    await dinkesPage.evalJs(`document.querySelector('.btn-manage-user').click()`);
    await sleep(300);
    const approvalDropdownInfo = await dinkesPage.evalJs(`(function() {
      const regVal = document.getElementById('apprRegionSelect').value;
      const facOpts = Array.from(document.querySelectorAll('#apprFacilitySelect option')).map(o => o.innerText);
      return { regVal, facOpts };
    })()`);
    assert.equal(approvalDropdownInfo.regVal, '3', 'Approval modal must preserve registrant region Kota Malang');
    assert.ok(
      approvalDropdownInfo.facOpts.length === 1 && approvalDropdownInfo.facOpts[0].includes('Kepanjen'),
      `Facility dropdown must filter by selected region Kota Malang, got: ${JSON.stringify(approvalDropdownInfo.facOpts)}`
    );
    await dinkesPage.evalJs(`document.getElementById('apprApproveBtn').click()`);
    await sleep(700);

    await loginPage(regPage, newStaffEmail);
    const regRoleHome = await regPage.evalJs(`window.location.hash`);
    assert.equal(regRoleHome, '#order', 'Newly approved Puskesmas user must authenticate and land on #order');

    // 3H. Multi-Box Mixed-Temperature Workflows in Chrome (Factory PO + Receive + Puskesmas Pack & Dispatch + BAST Track + BAST Shipments + Zero NaN Notification)
    // 3H-1: Dinkes creates mixed-temp Kimia Farma PO (CoronaVac +2..+8°C & Comirnaty -25..-15°C)
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await sleep(500);
    await dinkesPage.evalJs(`document.getElementById('openCreatePoBtn').click()`);
    await sleep(300);
    await dinkesPage.evalJs(`(function() {
      const mfgSel = document.getElementById('poMfgSelect');
      mfgSel.value = '2';
      mfgSel.dispatchEvent(new Event('change'));
    })()`);
    await sleep(200);
    await dinkesPage.evalJs(`(function() {
      document.querySelectorAll('.po-vax-check').forEach((chk) => { chk.checked = true; });
      document.getElementById('poCreateSubmitBtn').click();
    })()`);
    await sleep(800);

    // 3H-2: Produsen Kimia Farma accepts & dispatches mixed-temp PO across 2 boxes
    const prodKfPage = await cdp.openContextPage('http://localhost:5173');
    await prodKfPage.setViewport(1280, 800);
    await loginPage(prodKfPage, 'supplychain@kimiafarma.co.id');
    await prodKfPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Comirnaty') && r.innerText.includes('Menunggu Konfirmasi'));
      target.querySelector('.btn-open-po-detail').click();
    })()`);
    await sleep(300);
    await prodKfPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
    await sleep(800);
    await prodKfPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Comirnaty') && r.innerText.includes('Sedang Disiapkan'));
      target.querySelector('.btn-open-po-detail').click();
    })()`);
    await sleep(400);
    const kfDispInfo = await prodKfPage.evalJs(`(function() {
      const modalText = document.getElementById('modalHost').innerText;
      const boxChoices = Array.from(document.querySelectorAll('.po-disp-item-box')).map((s) => s.value);
      return { modalText, boxChoices };
    })()`);
    assert.ok(kfDispInfo.boxChoices.includes('__new_alt__'), 'Mixed-temp PO dispatch must auto-select separate frozen box');
    scanBannedText(kfDispInfo.modalText, 'prodKfDispatchMixedModal');
    await prodKfPage.evalJs(`document.getElementById('poDispSubmitBtn').click()`);
    await sleep(800);

    // 3H-3: Gudang Surabaya opens openReceivePoModal for mixed-temp PO -> verifies 2 per-box inputs, NO inverted safe range, zero jargon/overflow
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await sleep(600);
    await gudangPage.evalJs(`(function() {
      window.__mixedPoPrint = false;
      window.print = function() { window.__mixedPoPrint = true; };
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('PT Kimia Farma Tbk') && r.innerText.includes('Sedang Dikirim'));
      target.querySelector('.btn-receive-po').click();
    })()`);
    await sleep(400);
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await gudangPage.setViewport(w, h);
      const recvModalCheck = await gudangPage.evalJs(`(function() {
        const inputs = Array.from(document.querySelectorAll('.rec-po-box-temp')).map((el) => Number(el.value));
        const modalText = document.getElementById('modalHost').innerText;
        return {
          count: inputs.length,
          inputs,
          modalText,
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth
        };
      })()`);
      assert.equal(recvModalCheck.count, 2, 'openReceivePoModal must render 2 per-box temperature inputs');
      assert.equal(recvModalCheck.modalText.includes('+2.0°C s.d. -15.0°C'), false, 'openReceivePoModal must NEVER render inverted safe range');
      assert.ok(recvModalCheck.modalText.includes('+2.0°C s.d. +8.0°C') && recvModalCheck.modalText.includes('-25.0°C s.d. -15.0°C'));
      assert.ok(recvModalCheck.sw <= recvModalCheck.iw, `openReceivePoModal overflow at ${w}x${h}`);
      scanBannedText(recvModalCheck.modalText, `openReceivePoModalMixed:${w}`);
    }
    await gudangPage.evalJs(`document.getElementById('recPoSubmitBtn').click()`);
    await sleep(800);
    const mixedPoRecvPrint = await gudangPage.evalJs(`({
      printed: window.__mixedPoPrint,
      printText: document.getElementById('printBastContainer').innerText
    })`);
    assert.equal(mixedPoRecvPrint.printed, true, 'Mixed-temp PO receive must invoke window.print()');
    assert.ok(mixedPoRecvPrint.printText.includes('-20.0°C'), 'BAST print for mixed-temp PO must include frozen box temp');
    scanBannedText(mixedPoRecvPrint.printText, 'mixedPoBastPrint');

    // 3H-4: Puskesmas creates 2 mixed-temp orders (BCG + Comirnaty) -> Gudang packs across 2 boxes -> Track BAST & Shipments BAST
    async function placeMixedOrderInUi() {
      await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="order"]').click()`);
      await waitForSelector(pkmPage, '[data-order-tab="catalog"]');
      await pkmPage.evalJs(`document.querySelector('[data-order-tab="catalog"]').click()`);
      await waitForSelector(pkmPage, '.btn-add-cart[data-vax-id="1"]');
      await pkmPage.evalJs(`document.querySelector('.btn-add-cart[data-vax-id="1"]').click()`);
      await waitForSelector(pkmPage, '.btn-remove-cart[data-vax-id="1"]');
      await waitForSelector(pkmPage, '.btn-add-cart[data-vax-id="6"]');
      await pkmPage.evalJs(`document.querySelector('.btn-add-cart[data-vax-id="6"]').click()`);
      await waitForSelector(pkmPage, '.btn-remove-cart[data-vax-id="6"]');
      await waitForSelector(pkmPage, '#submitCartBtn:not([disabled])');
      await pkmPage.evalJs(`document.getElementById('submitCartBtn').click()`);
      await sleep(600);
      for (let i = 0; i < 20; i++) {
        const ordNum = await pkmPage.evalJs(`(function() {
          const cards = Array.from(document.querySelectorAll('#orderTabBody .card'));
          const target = cards.find((c) => c.innerText.includes('Comirnaty') && c.innerText.includes('Menunggu Persetujuan'));
          return target ? target.querySelector('.card-title').innerText.trim() : null;
        })()`);
        if (ordNum && ordNum.startsWith('ORD-')) return ordNum;
        await sleep(150);
      }
      throw new Error('Mixed order did not appear in Lacak Pesanan Saya');
    }

    async function approveAndPackMixedOrder(ordNum) {
      await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="approvals"]').click()`);
      await waitForSelector(dinkesPage, 'tbody tr .btn-review-order');
      await dinkesPage.evalJs(`(function() {
        const rows = Array.from(document.querySelectorAll('tbody tr'));
        const target = rows.find((r) => r.innerText.includes(${JSON.stringify(ordNum)}));
        target.querySelector('.btn-review-order').click();
      })()`);
      await waitForSelector(dinkesPage, '#modalApproveOrderBtn');
      await dinkesPage.evalJs(`document.getElementById('modalApproveOrderBtn').click()`);
      await sleep(700);

      await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
      await waitForSelector(gudangPage, '[data-inv-tab="queue"]');
      await gudangPage.evalJs(`document.querySelector('[data-inv-tab="queue"]').click()`);
      await waitForSelector(gudangPage, 'tbody tr .btn-pack-dispatch');
      await gudangPage.evalJs(`(function() {
        const rows = Array.from(document.querySelectorAll('tbody tr'));
        const target = rows.find((r) => r.innerText.includes(${JSON.stringify(ordNum)}));
        target.querySelector('.btn-pack-dispatch').click();
      })()`);
      await waitForSelector(gudangPage, '#packSubmitBtn');

      // If warehouse lacks enough separate boxes, use inline + Tambah Kotak Pendingin Transit Baru button
      const hasQuickAdd = await gudangPage.evalJs(`document.getElementById('packQuickAddBoxBtn') !== null`);
      if (hasQuickAdd) {
        await gudangPage.evalJs(`document.getElementById('packQuickAddBoxBtn').click()`);
        for (let w = 0; w < 20; w++) {
          const reopened = await gudangPage.evalJs(`document.getElementById('packQuickAddBoxBtn') === null && document.querySelectorAll('.pack-box-select').length === 2`);
          if (reopened) break;
          await sleep(150);
        }
      }

      const wizardCheck = await gudangPage.evalJs(`(function() {
        const selects = Array.from(document.querySelectorAll('.pack-box-select')).map((s) => s.value);
        const warnText = document.getElementById('packMixedTempWarning')?.innerText || '';
        const compatCls = document.getElementById('packCompatBanner')?.className || '';
        const modalText = document.getElementById('modalHost').innerText;
        return { selects, warnText, compatCls, modalText };
      })()`);
      assert.equal(wizardCheck.selects.length, 2, 'Mixed pack wizard must show 2 vaccine allocation rows');
      assert.notEqual(wizardCheck.selects[0], wizardCheck.selects[1], 'Mixed pack wizard must auto-split BCG & Comirnaty into distinct boxes');
      assert.ok(wizardCheck.compatCls.includes('sukses'), `Expected compatible box selection banner, got: ${wizardCheck.compatCls}`);
      scanBannedText(wizardCheck.modalText, 'openPackDispatchWizardMixed');
      for (const [w, h] of [[768, 900], [1280, 800]]) {
        await gudangPage.setViewport(w, h);
        const wizVp = await gudangPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
        assert.ok(wizVp.sw <= wizVp.iw, `openPackDispatchWizard overflow at ${w}x${h}`);
      }

      await gudangPage.evalJs(`document.getElementById('packSubmitBtn').click()`);
      await sleep(800);
    }

    // Order A: Normal multi-box BAST via openBastModalFromTrack (orderVaccines.js) + BAST Reprint check
    const mixOrd1 = await placeMixedOrderInUi();
    await approveAndPackMixedOrder(mixOrd1);

    await pkmPage.reload();
    await waitForSelector(pkmPage, '[data-order-tab="track"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(pkmPage, '.btn-track-bast');
    await pkmPage.evalJs(`(function() {
      window.__trackMixedPrint = false;
      window.print = function() { window.__trackMixedPrint = true; };
      const cards = Array.from(document.querySelectorAll('#orderTabBody .card'));
      const target = cards.find((c) => c.innerText.includes(${JSON.stringify(mixOrd1)}));
      target.querySelector('.btn-track-bast').click();
    })()`);
    await waitForSelector(pkmPage, '#bastConfirmBtn');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await pkmPage.setViewport(w, h);
      const trackBastCheck = await pkmPage.evalJs(`(function() {
        const inputs = Array.from(document.querySelectorAll('.track-bast-box-temp')).map((el) => Number(el.value));
        const modalText = document.getElementById('modalHost').innerText;
        return { count: inputs.length, inputs, modalText, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
      })()`);
      assert.equal(trackBastCheck.count, 2, 'openBastModalFromTrack must render 2 per-box temperature inputs');
      assert.equal(trackBastCheck.modalText.includes('+2.0°C s.d. -15.0°C'), false, 'openBastModalFromTrack must NEVER show inverted safe range');
      assert.ok(trackBastCheck.modalText.includes('+2.0°C s.d. +8.0°C') && trackBastCheck.modalText.includes('-25.0°C s.d. -15.0°C'));
      assert.ok(trackBastCheck.sw <= trackBastCheck.iw, `openBastModalFromTrack overflow at ${w}x${h}`);
      scanBannedText(trackBastCheck.modalText, `openBastModalFromTrackMixed:${w}`);
    }
    // Verify clearing one box temperature triggers client validation toast instead of submitting
    await pkmPage.evalJs(`(function() {
      const inputs = Array.from(document.querySelectorAll('.track-bast-box-temp'));
      const prev = inputs[1].value;
      inputs[1].dataset.savedPrev = prev;
      inputs[1].value = '';
      document.getElementById('bastConfirmBtn').click();
    })()`);
    await sleep(300);
    const emptyGuardTrack = await pkmPage.evalJs(`(function() {
      const modalOpen = !document.getElementById('modalHost').classList.contains('hidden');
      const toastText = document.getElementById('toastContainer')?.innerText || '';
      const inp = document.querySelectorAll('.track-bast-box-temp')[1];
      if (inp && inp.dataset.savedPrev) inp.value = inp.dataset.savedPrev;
      return { modalOpen, toastText };
    })()`);
    assert.equal(emptyGuardTrack.modalOpen, true, 'Empty box temp must keep BAST modal open');
    assert.ok(emptyGuardTrack.toastText.includes('Suhu Wajib Diisi'), 'Empty box temp must show validation toast');

    await pkmPage.evalJs(`document.getElementById('bastConfirmBtn').click()`);
    await sleep(800);
    const trackMixedResult = await pkmPage.evalJs(`({
      printed: window.__trackMixedPrint,
      printText: document.getElementById('printBastContainer').innerText,
      bodyText: document.body.innerText
    })`);
    assert.equal(trackMixedResult.printed, true);
    assert.ok(trackMixedResult.printText.includes('-20.0°C'));
    assert.ok(trackMixedResult.bodyText.includes('Selesai Diterima'));

    // Verify BAST Reprint ("Cetak Bukti") in Status Pengiriman after reload preserves both boxes' temperatures
    await pkmPage.reload();
    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await waitForSelector(pkmPage, '.btn-ship-reprint');
    await pkmPage.evalJs(`(function() {
      window.__reprintInvoked = false;
      window.print = function() { window.__reprintInvoked = true; };
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Selesai Diterima') && r.innerText.includes('-20.0°C'));
      target.querySelector('.btn-ship-reprint').click();
    })()`);
    await sleep(250);
    const reprintCheck = await pkmPage.evalJs(`({
      printed: window.__reprintInvoked,
      printText: document.getElementById('printBastContainer').innerText
    })`);
    assert.equal(reprintCheck.printed, true, 'Reprint button must invoke window.print()');
    assert.ok(reprintCheck.printText.includes('-20.0°C'), `Reprint BAST must include -20.0°C per-box temp, got: ${reprintCheck.printText}`);

    // Order B: Quarantine multi-box BAST via openBastSignModal (shipments.js) -> verifies NaN°C fix & live warning banner
    const mixOrd2 = await placeMixedOrderInUi();
    await approveAndPackMixedOrder(mixOrd2);

    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await waitForSelector(pkmPage, '.btn-ship-bast');
    await pkmPage.evalJs(`(function() {
      window.print = function() {};
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Sedang Dikirim'));
      target.querySelector('.btn-ship-bast').click();
    })()`);
    await waitForSelector(pkmPage, '#sBastConfirmBtn');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await pkmPage.setViewport(w, h);
      const shipBastCheck = await pkmPage.evalJs(`(function() {
        const inputs = Array.from(document.querySelectorAll('.s-bast-box-temp')).map((el) => Number(el.value));
        const modalText = document.getElementById('modalHost').innerText;
        return { count: inputs.length, inputs, modalText, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
      })()`);
      assert.equal(shipBastCheck.count, 2, 'openBastSignModal must render 2 per-box temperature inputs');
      assert.equal(shipBastCheck.modalText.includes('+2.0°C s.d. -15.0°C'), false, 'openBastSignModal must NEVER show inverted safe range');
      assert.ok(shipBastCheck.sw <= shipBastCheck.iw, `openBastSignModal overflow at ${w}x${h}`);
      scanBannedText(shipBastCheck.modalText, `openBastSignModalMixed:${w}`);
    }
    // Set frozen box input to -5.0°C (out of -25..-15 range) -> verify live inline warning #sBastTempWarn appears, then submit suhu_bermasalah
    await pkmPage.evalJs(`(function() {
      const inputs = Array.from(document.querySelectorAll('.s-bast-box-temp'));
      const frozenInp = inputs.find((el) => Number(el.value) < 0) || inputs[1];
      frozenInp.value = '-5.0';
      frozenInp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(150);
    const liveWarnVisible = await pkmPage.evalJs(`(function() {
      const w = document.getElementById('sBastTempWarn');
      return w && !w.classList.contains('hidden') && w.innerText.includes('-5.0°C');
    })()`);
    assert.equal(liveWarnVisible, true, 'Live out-of-range warning #sBastTempWarn must appear when entering -5.0°C');
    await pkmPage.evalJs(`(function() {
      document.getElementById('sBastCond').value = 'suhu_bermasalah';
      document.getElementById('sBastNotes').value = 'Kotak beku tiba melebihi batas suhu aman (-5.0°C)';
      document.getElementById('sBastConfirmBtn').click();
    })()`);
    await sleep(900);

    // 3H-5: Verify pabrik_ke_gudang multi-box mixed-temp BAST signing via Status Pengiriman (openBastSignModal) as gudang
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await waitForSelector(dinkesPage, '#openCreatePoBtn');
    await dinkesPage.evalJs(`document.getElementById('openCreatePoBtn').click()`);
    await waitForSelector(dinkesPage, '#poMfgSelect');
    await dinkesPage.evalJs(`(function() {
      const mfgSel = document.getElementById('poMfgSelect');
      mfgSel.value = '2';
      mfgSel.dispatchEvent(new Event('change'));
    })()`);
    await sleep(200);
    await dinkesPage.evalJs(`(function() {
      document.querySelectorAll('.po-vax-check').forEach((chk) => { chk.checked = true; });
      document.getElementById('poCreateSubmitBtn').click();
    })()`);
    await sleep(800);

    await prodKfPage.reload();
    await waitForSelector(prodKfPage, 'tbody tr .btn-open-po-detail');
    await prodKfPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Comirnaty') && r.innerText.includes('Menunggu Konfirmasi'));
      target.querySelector('.btn-open-po-detail').click();
    })()`);
    await waitForSelector(prodKfPage, '#poAcceptBtn');
    await prodKfPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
    await sleep(800);
    await prodKfPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Comirnaty') && r.innerText.includes('Sedang Disiapkan'));
      target.querySelector('.btn-open-po-detail').click();
    })()`);
    await waitForSelector(prodKfPage, '#poDispSubmitBtn');
    await prodKfPage.evalJs(`document.getElementById('poDispSubmitBtn').click()`);
    await sleep(800);

    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await waitForSelector(gudangPage, '.btn-ship-bast');
    await gudangPage.evalJs(`(function() {
      window.__factoryShipBastPrint = false;
      window.print = function() { window.__factoryShipBastPrint = true; };
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('PT Kimia Farma Tbk') && r.innerText.includes('Sedang Dikirim'));
      target.querySelector('.btn-ship-bast').click();
    })()`);
    await waitForSelector(gudangPage, '#sBastLocation');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await gudangPage.setViewport(w, h);
      const facBastCheck = await gudangPage.evalJs(`(function() {
        const inputs = Array.from(document.querySelectorAll('.s-bast-box-temp')).map((el) => Number(el.value));
        const hasLoc = document.getElementById('sBastLocation') !== null;
        const modalText = document.getElementById('modalHost').innerText;
        return { count: inputs.length, hasLoc, modalText, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
      })()`);
      assert.equal(facBastCheck.count, 2, 'pabrik_ke_gudang openBastSignModal must render 2 per-box inputs');
      assert.equal(facBastCheck.hasLoc, true, 'pabrik_ke_gudang openBastSignModal must render #sBastLocation');
      assert.ok(facBastCheck.sw <= facBastCheck.iw, `pabrik_ke_gudang openBastSignModal overflow at ${w}x${h}`);
      scanBannedText(facBastCheck.modalText, `factoryBastSignModal:${w}`);
    }
    await gudangPage.evalJs(`(function() {
      document.getElementById('sBastLocation').value = 'Lemari Pendingin Status Pengiriman';
      document.getElementById('sBastConfirmBtn').click();
    })()`);
    await sleep(800);
    const factoryShipBastResult = await gudangPage.evalJs(`({
      printed: window.__factoryShipBastPrint,
      printText: document.getElementById('printBastContainer').innerText,
      bodyText: document.body.innerText
    })`);
    assert.equal(factoryShipBastResult.printed, true, 'pabrik_ke_gudang BAST sign via Status Pengiriman must print');
    assert.ok(factoryShipBastResult.printText.includes('-20.0°C'), 'pabrik_ke_gudang BAST print must show -20.0°C');
    assert.ok(factoryShipBastResult.bodyText.includes('Selesai Diterima'));

    const facShipBatches = db
      .prepare("SELECT vaccine_id, arrival_temp_c, status FROM batches WHERE storage_location = 'Lemari Pendingin Status Pengiriman'")
      .all();
    assert.equal(facShipBatches.length, 2, 'pabrik_ke_gudang BAST via Status Pengiriman must activate 2 batches in SQLite');
    assert.ok(facShipBatches.every((b) => b.status === 'tersedia'));
    assert.ok(facShipBatches.some((b) => b.vaccine_id === 6 && b.arrival_temp_c === -20.0));

    // Verify Dinkes notification bell displays finite temperature (never NaN°C)
    await dinkesPage.reload();
    await dinkesPage.evalJs(`document.getElementById('notifBellBtn').click()`);
    await sleep(300);
    const dinkesNotifText = await dinkesPage.evalJs(`document.getElementById('notifListContainer').innerText`);
    assert.equal(dinkesNotifText.includes('NaN'), false, `Quarantine notification must NEVER contain NaN: ${dinkesNotifText}`);
    assert.ok(dinkesNotifText.includes('-5°C'), `Expected -5°C in Dinkes quarantine notification, got: ${dinkesNotifText}`);

    assert.equal(prodKfPage.consoleErrors.length, 0, `Console errors on prodKf: ${prodKfPage.consoleErrors}`);
    assert.equal(prodKfPage.pageErrors.length, 0, `Page errors on prodKf: ${prodKfPage.pageErrors}`);
    assert.equal(prodKfPage.badNetworkStatuses.length, 0, `HTTP 404/500 on prodKf: ${prodKfPage.badNetworkStatuses}`);
    for (const [label, pg] of [['pkmPage', pkmPage], ['dinkesPage', dinkesPage], ['gudangPage', gudangPage]]) {
      assert.equal(pg.consoleErrors.length, 0, `Console errors on ${label}: ${pg.consoleErrors}`);
      assert.equal(pg.pageErrors.length, 0, `Page errors on ${label}: ${pg.pageErrors}`);
      assert.equal(pg.badNetworkStatuses.length, 0, `HTTP 404/500 on ${label}: ${pg.badNetworkStatuses}`);
    }

    console.log('  PASS: End-to-end UI workflows (Register -> Approve -> Cart -> Approve -> PO -> Dispatch -> Receive -> Pack & Ship -> BAST Print & Replacement -> Temp Chart -> Multi-Box Mixed-Temp PO/Pack/BAST) persisted across reload!');
    console.log('='.repeat(70));
    console.log('UI AUDIT, RESPONSIVE & ZERO-JARGON CHECK: ALL PASSED!');
    console.log('='.repeat(70));
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
    backendServer.close();
    frontendServer.close();
    simulatorServer.close();
    try {
      db.close();
    } catch (_) {}
    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(testDbPath + ext);
      } catch (_) {}
    }
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

run().catch((err) => {
  console.error('UI AUDIT FAILED:', err);
  process.exit(1);
});
