const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi3_visual_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { startFrontendServer } = require('../frontend/server');
const { db } = require('../backend/config/database');

const HEADLESS = process.argv.includes('--headless') || process.env.HEADLESS === '1';
const STEP_DELAY_MS = process.env.FAST === '1' ? 120 : 550;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findBrowserExecutable() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      : null
  ].filter(Boolean);

  for (const exe of candidates) {
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('Browser Chromium (Chrome / Edge / Brave) tidak ditemukan. Set env BROWSER_PATH jika perlu.');
}

async function waitForCdpWs(profileDir) {
  const devToolsFile = path.join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 40; i++) {
    try {
      if (fs.existsSync(devToolsFile)) {
        const lines = fs.readFileSync(devToolsFile, 'utf8').trim().split(/\r?\n/);
        const cdpPort = Number(lines[0]);
        if (Number.isInteger(cdpPort) && cdpPort > 0) {
          const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
          if (res.ok) {
            const info = await res.json();
            return { webSocketDebuggerUrl: info.webSocketDebuggerUrl, cdpPort };
          }
        }
      }
    } catch (_) {}
    await sleep(250);
  }
  throw new Error('Timeout menunggu DevToolsActivePort browser');
}

async function createCdpPage(wsUrl, cdpPort, initialUrl) {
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

  const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  const targets = await listRes.json();
  let targetId = targets.find((t) => t.type === 'page')?.id;
  if (!targetId) {
    targetId = (await send('Target.createTarget', { url: initialUrl })).targetId;
  }

  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Network.enable', {}, sessionId);
  await send('Target.activateTarget', { targetId });
  await send('Page.navigate', { url: initialUrl }, sessionId);

  const consoleErrors = [];
  const pageErrors = [];
  const unexpectedServerErrors = [];

  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') consoleErrors.push(JSON.stringify(p.args));
  });
  on('Runtime.exceptionThrown', (p) => {
    pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception');
  });
  on('Network.responseReceived', (p) => {
    if (p.response && (p.response.status === 404 || p.response.status >= 500)) {
      unexpectedServerErrors.push(`${p.response.status} ${p.response.url}`);
    }
  });

  for (let i = 0; i < 40; i++) {
    try {
      const r = await send(
        'Runtime.evaluate',
        { expression: "document.readyState === 'complete' && document.body !== null", returnByValue: true },
        sessionId
      );
      if (r.result?.value) break;
    } catch (_) {}
    await sleep(150);
  }

  return {
    consoleErrors,
    pageErrors,
    unexpectedServerErrors,
    closeWs: () => ws.close(),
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
    }
  };
}

async function stopBrowserCleanly(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    proc.kill();
  } catch (_) {}
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && proc.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch (_) {}
      }
      resolve();
    }, 1500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitFor(page, expr, label, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await page.evalJs(`Boolean(${expr})`)) return;
    await sleep(120);
  }
  throw new Error(`Timeout menunggu kondisi: ${label}`);
}

async function setInputValue(page, selector, value) {
  await page.evalJs(`(function() {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Elemen tidak ditemukan: ' + ${JSON.stringify(selector)});
    el.focus();
    el.value = ${JSON.stringify(String(value))};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function visualStep(label, fn) {
  console.log(`  ▶ ${label}...`);
  await fn();
  await sleep(STEP_DELAY_MS);
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID — AUTOMATED VISUAL TEST: PBI 3 (INBOUND VAKSIN GUDANG)');
  console.log(`Mode Layar: ${HEADLESS ? 'Headless' : 'Terbuka di Layar (Visible)'}`);
  console.log('='.repeat(70));

  const profileDir = path.join(os.tmpdir(), `vaxchain_pbi3_prof_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });

  let backendServer = null;
  let frontendServer = null;
  let browserProc = null;
  let page = null;

  try {
    seedDatabase({ reset: true });
    backendServer = await startBackendServer(0);
    const backendPort = backendServer.address().port;
    const apiBaseUrl = `http://localhost:${backendPort}/api`;
    frontendServer = await startFrontendServer(0, { apiBaseUrl });
    const frontendUrl = `http://localhost:${frontendServer.address().port}`;

    const browserExe = findBrowserExecutable();
    console.log(`Browser: ${browserExe}`);

    browserProc = spawn(
      browserExe,
      [
        '--remote-debugging-port=0',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1366,860',
        '--window-position=40,30',
        `--user-data-dir=${profileDir}`,
        ...(HEADLESS ? ['--headless=new', '--disable-gpu'] : []),
        frontendUrl
      ],
      { stdio: 'ignore' }
    );

    const { webSocketDebuggerUrl, cdpPort } = await waitForCdpWs(profileDir);
    page = await createCdpPage(webSocketDebuggerUrl, cdpPort, frontendUrl);

    await visualStep('Masuk sebagai Petugas Gudang Surabaya lewat Akun Contoh Pengujian', async () => {
      await waitFor(page, "document.querySelector('#demoAccountsDrawer')", 'Drawer akun demo');
      await page.evalJs(`(function() {
        document.getElementById('demoAccountsDrawer').open = true;
        document.querySelector('.demo-fill-btn[data-email="gudang.surabaya@farmasi.id"]').click();
        document.getElementById('loginSubmitBtn').click();
      })()`);
      await waitFor(
        page,
        "!document.getElementById('appShell').classList.contains('hidden') && document.querySelector('#openInboundModalBtn')",
        'Halaman Stok & Kemas Kotak terbuka'
      );
    });

    const newBatchCode = `LOT-PBI3-AUTO-${Date.now().toString().slice(-4)}`;

    await visualStep('Buka modal Catat Vaksin Masuk & uji penolakan suhu tidak aman (+15.0°C)', async () => {
      await page.evalJs("document.getElementById('openInboundModalBtn').click()");
      await waitFor(page, "document.getElementById('inbBatchCode')", 'Modal Catat Vaksin Masuk');

      await setInputValue(page, '#inbBatchCode', 'LOT-SUHU-BERMASALAH');
      await setInputValue(page, '#inbManufacturer', '1');
      await setInputValue(page, '#inbVaccine', '1');
      await setInputValue(page, '#inbQuantity', '500');
      await setInputValue(page, '#inbExpiry', '2027-09-30');
      await setInputValue(page, '#inbTemp', '15.0');
      await setInputValue(page, '#inbLocation', 'Lemari Pendingin Uji');
      await sleep(300);

      await page.evalJs("document.getElementById('inbSubmitBtn').click()");
      await waitFor(
        page,
        "document.getElementById('toastContainer')?.innerText?.includes('Gagal Mencatat Vaksin')",
        'Notifikasi penolakan suhu di luar rentang aman'
      );
      assert.equal(
        await page.evalJs("Boolean(document.getElementById('inbBatchCode'))"),
        true,
        'Modal harus tetap terbuka saat suhu di luar rentang aman'
      );
    });
    console.log('  ✓ AC 1 & Validasi Suhu: Suhu +15.0°C otomatis ditolak');

    await visualStep(`Simpan batch valid (${newBatchCode}) beserta pilihan pabrik produsen`, async () => {
      await setInputValue(page, '#inbBatchCode', newBatchCode);
      await setInputValue(page, '#inbManufacturer', '1');
      await setInputValue(page, '#inbVaccine', '1');
      await setInputValue(page, '#inbQuantity', '1200');
      await setInputValue(page, '#inbExpiry', '2027-10-15');
      await setInputValue(page, '#inbTemp', '4.4');
      await setInputValue(page, '#inbLocation', 'Lemari Pendingin Utama 2');
      await sleep(300);

      await page.evalJs("document.getElementById('inbSubmitBtn').click()");
      await waitFor(
        page,
        "document.getElementById('toastContainer')?.innerText?.includes('Vaksin Berhasil Dicatat') && !document.getElementById('inbBatchCode')",
        'Toast sukses pencatatan vaksin masuk'
      );
    });

    await visualStep('Periksa stok bertambah & log Riwayat Pencatatan Vaksin Masuk di UI dan DB', async () => {
      await waitFor(
        page,
        "document.querySelector('[data-inv-tab=\"stock\"]') && document.getElementById('inventoryTabContent')",
        'Tab Daftar Stok siap diklik'
      );
      await page.evalJs("document.querySelector('[data-inv-tab=\"stock\"]').click()");
      await waitFor(
        page,
        `document.getElementById('inventoryTabContent')?.innerText?.includes(${JSON.stringify(newBatchCode)})`,
        'Batch baru muncul di tabel stok dan riwayat inbound'
      );

      const uiText = await page.evalJs("document.getElementById('inventoryTabContent').innerText");
      assert.ok(uiText.includes(newBatchCode), 'Kode batch baru harus tampil di Daftar Stok & Riwayat');
      assert.ok(uiText.includes('Riwayat Pencatatan Vaksin Masuk'), 'Tabel riwayat audit inbound harus tampil');
      assert.ok(uiText.includes('PT Bio Farma (Persero)'), 'Nama pabrik produsen harus tampil');

      const dbBatch = db
        .prepare('SELECT batch_code, manufacturer_id, available_quantity, arrival_temp_c, status FROM batches WHERE batch_code = ?')
        .get(newBatchCode);
      assert.ok(dbBatch, 'Batch baru harus tersimpan di SQLite');
      assert.equal(dbBatch.manufacturer_id, 1);
      assert.equal(dbBatch.available_quantity, 1200);
      assert.equal(dbBatch.arrival_temp_c, 4.4);
      assert.equal(dbBatch.status, 'tersedia');
    });
    console.log(`  ✓ AC 2 & AC 3: Stok bertambah & riwayat audit inbound (${newBatchCode}) terverifikasi`);

    assert.equal(page.consoleErrors.length, 0, `Console errors: ${page.consoleErrors.join('; ')}`);
    assert.equal(page.pageErrors.length, 0, `Page errors: ${page.pageErrors.join('; ')}`);
    assert.equal(page.unexpectedServerErrors.length, 0, `HTTP 404/500: ${page.unexpectedServerErrors.join('; ')}`);

    console.log('\n' + '='.repeat(70));
    console.log('✅ PBI 3 INBOUND BATCH AUTOMATED VISUAL TEST: ALL PASSED (0 ERRORS)');
    console.log('='.repeat(70));
  } finally {
    if (page) {
      try {
        page.closeWs();
      } catch (_) {}
    }
    await stopBrowserCleanly(browserProc);
    if (frontendServer) {
      try {
        frontendServer.closeAllConnections?.();
        await new Promise((r) => frontendServer.close(r));
      } catch (_) {}
    }
    if (backendServer) {
      try {
        backendServer.closeAllConnections?.();
        await new Promise((r) => backendServer.close(r));
      } catch (_) {}
    }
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
  console.error('\n❌ PBI 3 VISUAL TEST FAILED:', err);
  process.exit(1);
});
