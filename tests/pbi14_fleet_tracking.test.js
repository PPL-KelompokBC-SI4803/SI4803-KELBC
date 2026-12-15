const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_pbi14_visual_${Date.now()}.sqlite`);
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

async function visualStep(label, fn) {
  console.log(`  ▶ ${label}...`);
  await fn();
  await sleep(STEP_DELAY_MS);
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID — AUTOMATED VISUAL TEST: PBI 14 (PELACAKAN PETA ARMADA)');
  console.log(`Mode Layar: ${HEADLESS ? 'Headless' : 'Terbuka di Layar (Visible)'}`);
  console.log('='.repeat(70));

  const profileDir = path.join(os.tmpdir(), `vaxchain_pbi14_prof_${Date.now()}`);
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

    await visualStep('Masuk sebagai Admin Dinas Kesehatan lewat Akun Contoh Pengujian', async () => {
      await waitFor(page, "document.querySelector('#demoAccountsDrawer')", 'Drawer akun demo');
      await page.evalJs(`(function() {
        document.getElementById('demoAccountsDrawer').open = true;
        document.querySelector('.demo-fill-btn[data-email="admin.dinkes@jatimprov.go.id"]').click();
        document.getElementById('loginSubmitBtn').click();
      })()`);
      await waitFor(
        page,
        "document.querySelector('#sidebarNav .nav-item[data-view=\"shipments\"]')",
        'Menu Status Pengiriman tersedia'
      );
    });

    await visualStep('Buka halaman Status Pengiriman & cek Peta Rute Jawa Timur', async () => {
      await page.evalJs('document.querySelector(\'#sidebarNav .nav-item[data-view="shipments"]\').click()');
      await waitFor(page, "document.getElementById('shipmentLiveMapSvg')", 'Peta SVG Jawa Timur');
      await waitFor(page, "document.querySelectorAll('.ship-map-marker').length > 0", 'Marker truk pengiriman');
    });

    await visualStep('Uji Zoom (+ / Reset) dan Geser (Drag-to-Pan) pada Peta', async () => {
      await page.evalJs("document.getElementById('mapZoomInBtn').click()");
      await sleep(250);
      await page.evalJs("document.getElementById('mapZoomInBtn').click()");
      await waitFor(page, "document.getElementById('mapZoomLabel')?.innerText === '130%'", 'Zoom peta menjadi 130%');

      await page.evalJs(`(function() {
        const wrap = document.getElementById('shipMapCanvasWrap');
        const rect = wrap.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        wrap.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: cx, clientY: cy }));
        wrap.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: cx - 75, clientY: cy + 35 }));
        wrap.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: cx - 75, clientY: cy + 35 }));
      })()`);
      await sleep(300);

      const transformAfterDrag = await page.evalJs("document.getElementById('shipmentLiveMapSvg').style.transform");
      assert.ok(transformAfterDrag.includes('translate(-75px, 35px)'), `Peta harus bergeser setelah drag: ${transformAfterDrag}`);

      await page.evalJs("document.getElementById('mapZoomResetBtn').click()");
      await waitFor(page, "document.getElementById('mapZoomLabel')?.innerText === '100%'", 'Reset zoom ke 100%');
    });
    console.log('  ✓ AC 1 (Zoom & Geser Peta Interaktif): OK');

    await visualStep('Klik lokasi Gudang Malang di peta & cek panel informasi lokasi', async () => {
      await sleep(150);
      await page.evalJs(`(function() {
        const hub = document.querySelector('.ship-map-hub[data-hub-key="wh_2"]');
        hub.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      })()`);
      await waitFor(page, "document.getElementById('mapLocationPanel')", 'Panel info lokasi Gudang Malang muncul');
      const hubText = await page.evalJs("document.getElementById('mapLocationPanel').innerText");
      assert.ok(hubText.includes('UPTD Gudang Farmasi Malang'), 'Panel lokasi harus menampilkan nama lengkap gudang');
      await sleep(350);
      await page.evalJs("document.getElementById('closeLocationPanelBtn').click()");
    });

    await visualStep('Klik penanda truk aktif (KRM-2026-0001) & cek linimasa + suhu kotak + sisa waktu', async () => {
      await page.evalJs(`(function() {
        const markers = Array.from(document.querySelectorAll('.ship-map-marker'));
        const activeMarker = markers.find((el) => el.textContent.includes('KRM-2026-0001')) || markers[0];
        activeMarker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      })()`);
      await waitFor(page, "document.getElementById('shipmentTrackerPanel')", 'Panel pelacakan pengiriman di kanan');
      await waitFor(page, "document.querySelector('.btn-toggle-delay')", 'Tombol status Tandai Terlambat');

      const trackerCheck = await page.evalJs(`({
        hasSteps: document.querySelectorAll('.ship-step-item').length === 4,
        hasTimeline: document.querySelectorAll('.ship-timeline-item').length >= 2,
        hasPackages: document.querySelectorAll('.ship-package-box').length >= 1,
        text: document.getElementById('shipmentTrackerPanel').innerText
      })`);
      assert.equal(trackerCheck.hasSteps, true, 'Harus memiliki 4 langkah milestone pelacakan');
      assert.equal(trackerCheck.hasTimeline, true, 'Harus menampilkan linimasa riwayat perjalanan');
      assert.equal(trackerCheck.hasPackages, true, 'Harus menampilkan rincian isi kotak & suhu');
      assert.match(trackerCheck.text, /Sisa waktu/i);
    });
    console.log('  ✓ AC 1 & AC 3 (Klik Lokasi & Truk, Linimasa, ETA & Suhu Kotak): OK');

    await visualStep('Uji Pembaruan Posisi GPS, Auto-Track 5d & modal Hubungi Pengantar', async () => {
      await page.evalJs("document.getElementById('refreshGpsPosBtn').click()");
      await waitFor(
        page,
        "document.getElementById('toastContainer')?.innerText?.includes('Posisi Diperbarui')",
        'Toast Posisi Diperbarui'
      );

      await waitFor(page, "document.getElementById('toggleAutoTrackBtn')", 'Tombol Pembaruan Otomatis siap');
      await page.evalJs("document.getElementById('toggleAutoTrackBtn').click()");
      await waitFor(
        page,
        "document.getElementById('toggleAutoTrackBtn')?.innerText?.includes('Aktif (5d)')",
        'Pembaruan otomatis 5 detik aktif'
      );
      await sleep(250);
      await page.evalJs("document.getElementById('toggleAutoTrackBtn').click()");
      await waitFor(
        page,
        "document.getElementById('toggleAutoTrackBtn')?.innerText?.includes('Nonaktif')",
        'Pembaruan otomatis dimatikan kembali'
      );

      await waitFor(page, "document.querySelector('.btn-contact-driver')", 'Tombol Hubungi Pengantar siap');
      await page.evalJs("document.querySelector('.btn-contact-driver').click()");
      await waitFor(page, "document.getElementById('drvCoordsInput')", 'Modal Hubungi Pengantar');
      assert.match(await page.evalJs("document.getElementById('drvCoordsInput').value"), /^-?\d+\.\d+,\s*-?\d+\.\d+$/);
      await sleep(350);
      await page.evalJs("document.getElementById('drvAlertBtn').click()");
      await waitFor(page, "!document.getElementById('drvCoordsInput')", 'Modal pengantar tertutup');
    });

    await visualStep('Uji status Terlambat -> Filter Terlambat -> Kembali Lancar', async () => {
      await waitFor(page, "document.querySelector('.btn-toggle-delay')", 'Tombol Tandai Terlambat siap');
      await page.evalJs("document.querySelector('.btn-toggle-delay').click()");
      await waitFor(
        page,
        "document.querySelector('.ship-filter-btn[data-ship-filter=\"terlambat\"]')?.innerText?.includes('(1)')",
        'Filter Terlambat bertambah menjadi 1'
      );

      await waitFor(page, "document.querySelector('.ship-filter-btn[data-ship-filter=\"terlambat\"]')", 'Tab filter Terlambat siap');
      await page.evalJs("document.querySelector('.ship-filter-btn[data-ship-filter=\"terlambat\"]').click()");
      await waitFor(
        page,
        "document.querySelector('.btn-toggle-delay')?.innerText?.includes('Kembali Lancar')",
        'Tombol Kembali Lancar muncul pada kiriman terlambat'
      );
      await sleep(350);

      await page.evalJs("document.querySelector('.btn-toggle-delay').click()");
      await waitFor(
        page,
        "document.querySelector('.ship-filter-btn[data-ship-filter=\"terlambat\"]')?.innerText?.includes('(0)')",
        'Status kembali lancar dan hitungan Terlambat kembali 0'
      );
    });
    console.log('  ✓ AC 2 & AC 3 (Perbarui Posisi, Auto-Track, Hubungi Pengantar & Terlambat): OK');

    assert.equal(page.consoleErrors.length, 0, `Console errors: ${page.consoleErrors.join('; ')}`);
    assert.equal(page.pageErrors.length, 0, `Page errors: ${page.pageErrors.join('; ')}`);
    assert.equal(page.unexpectedServerErrors.length, 0, `HTTP 404/500: ${page.unexpectedServerErrors.join('; ')}`);

    console.log('\n' + '='.repeat(70));
    console.log('✅ PBI 14 FLEET TRACKING AUTOMATED VISUAL TEST: ALL PASSED (0 ERRORS)');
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
  console.error('\n❌ PBI 14 VISUAL TEST FAILED:', err);
  process.exit(1);
});
