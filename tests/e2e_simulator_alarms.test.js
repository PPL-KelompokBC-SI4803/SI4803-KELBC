const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const testDbPath = path.join(os.tmpdir(), `vaxchain_e2e_test_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../backend/server');
const { startFrontendServer } = require('../frontend/server');
const { startSimulatorServer } = require('../simulator/server');
const { db } = require('../backend/config/database');
const { SIMULATOR_API_KEY } = require('../backend/middlewares/simulatorAuth');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

  return {
    send,
    close: () => ws.close(),
    async openIsolatedTab(url) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', {
        url,
        browserContextId
      });
      const { sessionId } = await send('Target.attachToTarget', {
        targetId,
        flatten: true
      });
      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      await send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false
      }, sessionId);
      await sleep(700);
      return {
        targetId,
        sessionId,
        browserContextId,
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
          await sleep(1200);
        }
      };
    }
  };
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
            return info.webSocketDebuggerUrl;
          }
        }
      }
    } catch (_) {}
    await sleep(250);
  }
  throw new Error('Timeout waiting for Chrome CDP DevToolsActivePort');
}

async function stopChromeCleanly(chromeProc) {
  if (!chromeProc || chromeProc.exitCode !== null || chromeProc.signalCode !== null) return;
  try {
    chromeProc.kill();
  } catch (_) {}
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && chromeProc.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(chromeProc.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch (_) {}
      }
      resolve();
    }, 1500);
    chromeProc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function loginTab(tab, email) {
  for (let i = 0; i < 40; i++) {
    try {
      const hasInput = await tab.evalJs(`document.getElementById('loginIdentifier') !== null`);
      if (hasInput) break;
    } catch (_) {}
    await sleep(150);
  }
  await tab.evalJs(`(function() {
    document.getElementById('loginIdentifier').value = ${JSON.stringify(email)};
    document.getElementById('loginPassword').value = 'Password123!';
    document.getElementById('loginSubmitBtn').click();
  })()`);

  for (let i = 0; i < 20; i++) {
    const ready = await tab.evalJs(`!document.getElementById('appShell').classList.contains('hidden')`);
    if (ready) break;
    await sleep(200);
  }
  const appVisible = await tab.evalJs(`!document.getElementById('appShell').classList.contains('hidden')`);
  assert.equal(appVisible, true, `Login failed in browser for ${email}`);
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - E2E MULTI-PORT SIMULATOR & 4-ALARM VERIFICATION');
  console.log('='.repeat(70));

  const profileDir = path.join(os.tmpdir(), `vaxchain_chrome_e2e_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });

  let backendServer = null;
  let frontendServer = null;
  let simulatorServer = null;
  let chrome = null;
  let cdp = null;

  try {
    seedDatabase({ reset: true });
    backendServer = await startBackendServer(0);
    const backendPort = backendServer.address().port;
    const apiBaseUrl = `http://localhost:${backendPort}/api`;
    frontendServer = await startFrontendServer(0, { apiBaseUrl });
    const frontendPort = frontendServer.address().port;
    simulatorServer = await startSimulatorServer(0, { apiBaseUrl });
    const simulatorPort = simulatorServer.address().port;

    const frontendUrl = `http://localhost:${frontendPort}`;
    const simulatorUrl = `http://localhost:${simulatorPort}`;

    chrome = spawn(
      CHROME_PATH,
      [
        '--remote-debugging-port=0',
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required',
        `--user-data-dir=${profileDir}`,
        'about:blank'
      ],
      { stdio: 'ignore' }
    );

    const wsUrl = await waitForCdpWs(profileDir);
    cdp = await createCdpClient(wsUrl);

    // Open 3 isolated main app sessions + 1 simulator tab
    const tabDinkes = await cdp.openIsolatedTab(frontendUrl);
    const tabMalang = await cdp.openIsolatedTab(frontendUrl);
    const tabSurabaya = await cdp.openIsolatedTab(frontendUrl);
    const tabSimulator = await cdp.openIsolatedTab(simulatorUrl);

    await loginTab(tabDinkes, 'admin.dinkes@jatimprov.go.id');
    await loginTab(tabMalang, 'gudang.malang@farmasi.id');
    await loginTab(tabSurabaya, 'gudang.surabaya@farmasi.id');

    // Verify AudioContext state is 'running' after login click interaction
    const audioDinkes = await tabDinkes.evalJs(`window.__vaxchainAudio.getState()`);
    const audioMalang = await tabMalang.evalJs(`window.__vaxchainAudio.getState()`);
    assert.equal(audioDinkes, 'running', 'AudioContext on Dinkes must be running after login interaction');
    assert.equal(audioMalang, 'running', 'AudioContext on Gudang Malang must be running after login interaction');
    console.log('  PASS: AudioContext unlocked to "running" upon user login gesture');

    // Wait for simulator to load boxes and select BOX-MLG-01 (contains >=2 vaccines)
    let simReady = false;
    for (let i = 0; i < 20; i++) {
      simReady = await tabSimulator.evalJs(`document.querySelectorAll('.box-card').length >= 6`);
      if (simReady) break;
      await sleep(250);
    }
    assert.equal(simReady, true, 'Simulator failed to load cold boxes');

    // Select BOX-MLG-01, choose +10.5°C scenario, click Send
    const simMeta = await tabSimulator.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.box-card'));
      const mlgCard = cards.find((c) => c.innerText.includes('BOX-MLG-01'));
      if (!mlgCard) return { found: false };
      mlgCard.click();
      const hotBtn = Array.from(document.querySelectorAll('.btn-scenario')).find((b) => b.dataset.temp === '10.5');
      hotBtn.click();
      const vaccinesCount = document.querySelectorAll('#selVaccinesList li').length;
      document.getElementById('sendTempBtn').click();
      return { found: true, vaccinesCount };
    })()`);
    assert.equal(simMeta.found, true, 'BOX-MLG-01 card not found in simulator');
    assert.ok(simMeta.vaccinesCount >= 2, 'BOX-MLG-01 should show >=2 contained vaccines');

    // Wait up to 3 seconds for SSE propagation across Dinkes & Malang
    let dinkesAlert = false;
    let malangAlert = false;
    for (let i = 0; i < 15; i++) {
      dinkesAlert = await tabDinkes.evalJs(`(function() {
        const b = document.getElementById('emergencyAlarmBanner');
        return b && !b.classList.contains('hidden') && b.innerText.includes('BOX-MLG-01') && b.innerText.includes('+10.5°C');
      })()`);
      malangAlert = await tabMalang.evalJs(`(function() {
        const b = document.getElementById('emergencyAlarmBanner');
        return b && !b.classList.contains('hidden') && b.innerText.includes('BOX-MLG-01') && b.innerText.includes('+10.5°C');
      })()`);
      if (dinkesAlert && malangAlert) break;
      await sleep(200);
    }

    assert.equal(dinkesAlert, true, 'Dinkes must receive emergency banner within < 3s');
    assert.equal(malangAlert, true, 'Gudang Malang must receive emergency banner within < 3s');
    console.log('  PASS: Behavior 1 — Emergency banner appeared on Dinkes & Gudang Malang in < 3s');

    // Verify red toast with danger severity + unread notification badge + repeating audio alarm
    const malangDetails = await tabMalang.evalJs(`(function() {
      const bannerText = document.getElementById('emergencyAlarmBanner').innerText;
      const dangerToast = document.querySelector('.toast.bahaya') !== null;
      const unreadBadge = document.getElementById('notifUnreadBadge').innerText;
      const audioLoop = window.__vaxchainAudio.isLoopRunning();
      const chimes = window.__vaxchainAudio.getChimeCount();
      return { bannerText, dangerToast, unreadBadge, audioLoop, chimes };
    })()`);
    assert.ok(malangDetails.bannerText.includes('Vaksin BCG') && malangDetails.bannerText.includes('Campak-Rubella'));
    assert.equal(malangDetails.dangerToast, true, 'Red danger toast must appear');
    assert.ok(Number(malangDetails.unreadBadge) >= 1, 'Unread notification badge must increment');
    assert.equal(malangDetails.audioLoop, true, 'Repeating alarm chime loop must be active');
    assert.ok(malangDetails.chimes >= 1, 'Alarm chime must have sounded');
    console.log('  PASS: Behavior 2 & 4 — Audible alarm loop active + red toast + targeted notification badge');

    // Verify Surabaya Gudang receives ZERO banner, ZERO toast, ZERO alarm notification
    await sleep(600);
    const sbyState = await tabSurabaya.evalJs(`(function() {
      const b = document.getElementById('emergencyAlarmBanner');
      const bannerHidden = !b || b.classList.contains('hidden');
      const dangerToastCount = document.querySelectorAll('.toast.bahaya').length;
      const notifTexts = Array.from(document.querySelectorAll('.notif-item')).map((el) => el.innerText).join(' ');
      const audioLoop = window.__vaxchainAudio.isLoopRunning();
      return { bannerHidden, dangerToastCount, hasMlgNotif: notifTexts.includes('BOX-MLG-01'), audioLoop };
    })()`);
    assert.equal(sbyState.bannerHidden, true, 'Gudang Surabaya must NOT receive emergency banner for Malang box');
    assert.equal(sbyState.dangerToastCount, 0, 'Gudang Surabaya must NOT receive danger toast');
    assert.equal(sbyState.hasMlgNotif, false, 'Gudang Surabaya must NOT receive BOX-MLG-01 notification');
    assert.equal(sbyState.audioLoop, false, 'Gudang Surabaya audio alarm must NOT trigger');
    console.log('  PASS: Zero Cross-Region Leakage — Gudang Surabaya received ZERO alarm/toast/notification');

    // Verify DB temperature_logs and temperature_alarms
    const dbLog = db.prepare('SELECT * FROM temperature_logs WHERE temperature_c = 10.5 ORDER BY id DESC LIMIT 1').get();
    const dbAlarm = db.prepare("SELECT * FROM temperature_alarms WHERE status = 'aktif' ORDER BY id DESC LIMIT 1").get();
    assert.ok(dbLog && dbLog.is_breach === 1, 'temperature_logs must persist breach reading');
    assert.ok(dbAlarm && dbAlarm.extreme_temp_c === 10.5, 'temperature_alarms must persist active alarm');
    const snapshot = JSON.parse(dbAlarm.contained_vaccines_json);
    assert.equal(snapshot.length, 2, 'Alarm snapshot must contain both vaccines inside BOX-MLG-01');
    console.log('  PASS: Behavior 3 — SQLite temperature_logs & temperature_alarms persisted both vaccines');

    // Reload Gudang Malang and confirm unacknowledged alarm & notifications persist from SQLite
    await tabMalang.reload();
    const afterReload = await tabMalang.evalJs(`(function() {
      const b = document.getElementById('emergencyAlarmBanner');
      const bannerVisible = b && !b.classList.contains('hidden') && b.innerText.includes('BOX-MLG-01');
      const unread = document.getElementById('notifUnreadBadge').innerText;
      return { bannerVisible, unread };
    })()`);
    assert.equal(afterReload.bannerVisible, true, 'Active alarm banner must persist across page reload');
    assert.ok(Number(afterReload.unread) >= 1, 'Unread notification count must persist across page reload');
    console.log('  PASS: Reload persistence verified for alarm banner and notification history');

    // Click Acknowledge ("Tandai Sudah Diketahui") and verify audible loop stops; also verify banner mute button + logout reset
    await tabDinkes.evalJs(`document.getElementById('bannerMuteBtn').click()`);
    await sleep(300);
    const dinkesMutedLabel = await tabDinkes.evalJs(`document.getElementById('audioStatusBtn')?.innerText || ''`);
    assert.ok(dinkesMutedLabel.includes('Dimatikan'), `Banner mute button must mute audio locally, got: ${dinkesMutedLabel}`);

    await tabMalang.evalJs(`document.getElementById('bannerAckBtn').click()`);
    await sleep(600);
    const afterAckLoop = await tabMalang.evalJs(`window.__vaxchainAudio.isLoopRunning()`);
    assert.equal(afterAckLoop, false, 'Audible alarm loop must stop after acknowledging alarm');
    console.log('  PASS: Acknowledge stopped repeating alarm chime cleanly');

    // Click "Karantina Isi Kotak" modal on Gudang Malang -> confirm quarantine -> verify DB & UI state
    await tabMalang.evalJs(`document.getElementById('bannerQuarantineBtn').click()`);
    await sleep(300);
    await tabMalang.evalJs(`(function() {
      document.getElementById('quarDuration').value = '15 menit selama perjalanan';
      document.getElementById('quarNotes').value = 'Dikarantina melalui tes UI';
      document.getElementById('quarSubmitBtn').click();
    })()`);
    await sleep(700);
    const afterQuar = await tabMalang.evalJs(`(function() {
      const b = document.getElementById('emergencyAlarmBanner');
      return { bannerHidden: !b || b.classList.contains('hidden') };
    })()`);
    assert.equal(afterQuar.bannerHidden, true, 'Emergency banner must close after quarantining the box');
    const quarBoxRow = db.prepare("SELECT health_status FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
    const quarShipRow = db.prepare('SELECT status FROM shipments WHERE id = 1').get();
    assert.equal(quarBoxRow.health_status, 'terkarantina');
    assert.equal(quarShipRow.status, 'terkarantina');
    console.log('  PASS: Quarantine UI modal locked BOX-MLG-01 and shipment across DB & UI');

    // Verify Dinkes overview.js renders quarantined BOX-MLG-01 with .quarantined class & (Terkarantina) item label
    await tabDinkes.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="overview"]').click()`);
    await sleep(500);
    const overviewQuarCheck = await tabDinkes.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.cold-box-card'));
      const mlgCard = cards.find((c) => c.innerText.includes('BOX-MLG-01'));
      return {
        found: Boolean(mlgCard),
        hasQuarClass: mlgCard ? mlgCard.classList.contains('quarantined') : false,
        text: mlgCard ? mlgCard.innerText : ''
      };
    })()`);
    assert.equal(overviewQuarCheck.found, true, 'Dinkes Overview must render quarantined BOX-MLG-01');
    assert.equal(overviewQuarCheck.hasQuarClass, true, 'Dinkes Overview card for BOX-MLG-01 must have .quarantined class');
    assert.ok(overviewQuarCheck.text.includes('Vaksin BCG') && overviewQuarCheck.text.includes('(Terkarantina)'), `Overview must display quarantined vaccines inside BOX-MLG-01, got: ${overviewQuarCheck.text}`);

    // Verify Gudang Malang inventory.js Kotak Pendingin Gudang hides "Isi Vaksin ke Kotak" on terkarantina & bahaya boxes and updates live via SSE
    await tabMalang.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
    await sleep(500);
    await tabMalang.evalJs(`document.querySelector('[data-inv-tab="boxes"]').click()`);
    await sleep(400);
    const invQuarCheck = await tabMalang.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.cold-box-card'));
      const mlg1 = cards.find((c) => c.innerText.includes('BOX-MLG-01'));
      const mlg2 = cards.find((c) => c.innerText.includes('BOX-MLG-02'));
      return {
        mlg1QuarClass: mlg1 ? mlg1.classList.contains('quarantined') : false,
        mlg1HasPack: mlg1 ? mlg1.querySelector('.btn-pack-box-direct') !== null : false,
        mlg1HasRelease: mlg1 ? mlg1.querySelector('.btn-release-box-quar') !== null : false,
        mlg1Text: mlg1 ? mlg1.innerText : '',
        mlg2HasPackBefore: mlg2 ? mlg2.querySelector('.btn-pack-box-direct') !== null : false
      };
    })()`);
    assert.equal(invQuarCheck.mlg1QuarClass, true, 'Inventory Boxes tab must mark BOX-MLG-01 with .quarantined');
    assert.equal(invQuarCheck.mlg1HasPack, false, 'Quarantined BOX-MLG-01 must NOT expose Isi Vaksin ke Kotak button');
    assert.equal(invQuarCheck.mlg1HasRelease, true, 'Quarantined BOX-MLG-01 must expose Selesaikan Karantina button');
    assert.ok(invQuarCheck.mlg1Text.includes('Terkarantina') && invQuarCheck.mlg1Text.includes('Vaksin BCG'));
    assert.equal(invQuarCheck.mlg2HasPackBefore, true, 'Healthy BOX-MLG-02 must expose Isi Vaksin ke Kotak');

    // Breach BOX-MLG-02 via simulator API and verify inventory tab refreshes via SSE and hides .btn-pack-box-direct on bahaya box
    const mlg2Id = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MLG-02'").get().id;
    await fetch(`${apiBaseUrl}/simulator/boxes/${mlg2Id}/temperature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': SIMULATOR_API_KEY },
      body: JSON.stringify({ temperature_c: 13.0, note: 'Tes bahaya blokir kemas' })
    });
    let mlg2DangerBlocked = false;
    for (let i = 0; i < 15; i++) {
      mlg2DangerBlocked = await tabMalang.evalJs(`(function() {
        const cards = Array.from(document.querySelectorAll('.cold-box-card'));
        const mlg2 = cards.find((c) => c.innerText.includes('BOX-MLG-02'));
        return Boolean(mlg2 && mlg2.classList.contains('danger') && mlg2.querySelector('.btn-pack-box-direct') === null);
      })()`);
      if (mlg2DangerBlocked) break;
      await sleep(200);
    }
    assert.equal(mlg2DangerBlocked, true, 'Inventory Boxes tab must update via SSE and hide Isi Vaksin ke Kotak on bahaya box');
    // Restore BOX-MLG-02 to safe temp 4.5°C and confirm normal state returns via SSE
    await fetch(`${apiBaseUrl}/simulator/boxes/${mlg2Id}/temperature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': SIMULATOR_API_KEY },
      body: JSON.stringify({ temperature_c: 4.5, note: 'Pulih suhu aman' })
    });
    await sleep(500);

    // Verify Simulator Terkarantina filter, quarantined item display, and breach logging on quarantined box
    await tabSimulator.evalJs(`document.getElementById('refreshBoxesBtn').click()`);
    await sleep(600);
    const simQuarCheck = await tabSimulator.evalJs(`(function() {
      const quarPill = document.querySelector('.pill-btn[data-filter="terkarantina"]');
      const normPill = document.querySelector('.pill-btn[data-filter="normal"]');
      if (!quarPill || !normPill) return { hasPills: false };

      normPill.click();
      const inNormalFilter = Array.from(document.querySelectorAll('.box-card')).some((c) => c.innerText.includes('BOX-MLG-01'));

      quarPill.click();
      const quarCards = Array.from(document.querySelectorAll('.box-card'));
      const mlgQuarCard = quarCards.find((c) => c.innerText.includes('BOX-MLG-01'));
      const mlgCardText = mlgQuarCard ? mlgQuarCard.innerText : '';
      if (mlgQuarCard) mlgQuarCard.click();

      const selText = document.getElementById('selVaccinesList')?.innerText || '';
      document.getElementById('tempInput').value = '12.0';
      document.getElementById('tempInput').dispatchEvent(new Event('input'));
      document.getElementById('sendTempBtn').click();
      return { hasPills: true, inNormalFilter, mlgCardText, selText };
    })()`);
    assert.equal(simQuarCheck.hasPills, true, 'Simulator must expose Terkarantina filter pill');
    assert.equal(simQuarCheck.inNormalFilter, false, 'Suhu Aman filter must NOT include quarantined BOX-MLG-01');
    assert.ok(simQuarCheck.mlgCardText.includes('Vaksin BCG') && simQuarCheck.mlgCardText.includes('Terkarantina'), 'Quarantined box card must still display contained vaccines with Terkarantina marker');
    assert.ok(simQuarCheck.selText.includes('Vaksin BCG') && simQuarCheck.selText.includes('Terkarantina'), 'Control panel must display quarantined vaccines');
    await sleep(600);

    const quarSendLog = await tabSimulator.evalJs(`(function() {
      const firstLog = document.querySelector('#transmissionLogList .log-entry');
      document.querySelector('.pill-btn[data-filter="semua"]').click();
      return firstLog ? firstLog.innerText : '';
    })()`);
    assert.ok(quarSendLog.includes('Suhu Di Luar Batas Aman (Kotak Terkarantina)'), `Expected quarantined breach status in Simulator log, got: ${quarSendLog}`);
    assert.equal(quarSendLog.includes('Tersimpan Normal'), false);
    assert.equal(quarSendLog.includes('Pemberitahuan dikirim ke'), false, `Quarantined box must NOT claim recipients notified: ${quarSendLog}`);

    // Verify Malang sees BOX-MLG-01 in Pantau Suhu Kotak and can release quarantine via UI modal
    await tabMalang.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="temperature"]').click()`);
    await sleep(600);
    const mlgMonCheck = await tabMalang.evalJs(`(function() {
      const card = document.querySelector('.cold-box-card[data-box-code="BOX-MLG-01"]');
      const hasBtn = card && card.querySelector('.btn-release-box-quar') !== null;
      return { text: card ? card.innerText : '', hasBtn };
    })()`);
    assert.ok(mlgMonCheck.text.includes('Vaksin BCG') && mlgMonCheck.text.includes('Terkarantina'), 'Pantau Suhu Kotak must display quarantined vaccines inside BOX-MLG-01');
    assert.equal(mlgMonCheck.hasBtn, true, 'Gudang Malang must see Selesaikan Karantina button on BOX-MLG-01');

    await tabMalang.evalJs(`document.querySelector('.cold-box-card[data-box-code="BOX-MLG-01"] .btn-release-box-quar').click()`);
    await sleep(300);

    // First attempt restore_items while BOX-MLG-01 is still at +12.0°C -> must show warning, return 422 error toast, keep modal open, and re-enable submit button!
    const restoreFailAttempt = await tabMalang.evalJs(`(function() {
      const sel = document.getElementById('relBoxAction');
      sel.value = 'restore_items';
      sel.dispatchEvent(new Event('change'));
      const warnVisible = !document.getElementById('relBoxTempWarn').classList.contains('hidden');
      document.getElementById('relBoxSubmitBtn').click();
      return { warnVisible };
    })()`);
    assert.equal(restoreFailAttempt.warnVisible, true, 'Warning alert #relBoxTempWarn must appear when restore_items is selected while out of range');
    await sleep(500);
    const afterFailedRestore = await tabMalang.evalJs(`(function() {
      const modalOpen = !document.getElementById('modalHost').classList.contains('hidden');
      const btn = document.getElementById('relBoxSubmitBtn');
      const dangerToast = document.querySelector('.toast.bahaya')?.innerText || '';
      return { modalOpen, btnDisabled: btn ? btn.disabled : true, dangerToast };
    })()`);
    assert.equal(afterFailedRestore.modalOpen, true, 'Modal must stay open when restore_items fails 422');
    assert.equal(afterFailedRestore.btnDisabled, false, 'Submit button must re-enable after failed restore_items');
    assert.ok(afterFailedRestore.dangerToast.includes('di luar batas aman'), `Expected out-of-range error toast, got: ${afterFailedRestore.dangerToast}`);

    // Now switch to dispose_items and complete release
    await tabMalang.evalJs(`(function() {
      const sel = document.getElementById('relBoxAction');
      sel.value = 'dispose_items';
      sel.dispatchEvent(new Event('change'));
      document.getElementById('relBoxNotes').value = 'Dibebaskan melalui verifikasi E2E';
      document.getElementById('relBoxSubmitBtn').click();
    })()`);
    await sleep(700);
    const afterUiRelease = db.prepare("SELECT health_status, current_temp_c, custody_type, facility_id, active_shipment_id FROM cold_boxes WHERE box_code = 'BOX-MLG-01'").get();
    assert.equal(afterUiRelease.health_status, 'normal');
    assert.equal(afterUiRelease.current_temp_c, 4.5);
    assert.equal(afterUiRelease.custody_type, 'warehouse');
    assert.equal(afterUiRelease.facility_id, null);
    assert.equal(afterUiRelease.active_shipment_id, null);
    console.log('  PASS: Simulator Terkarantina filter, quarantined breach logging, and UI quarantine release verified');

    // Verify logout resets local audio mute state cleanly AND repeat-gesture unlockAudio does not mutate pill needlessly
    await tabDinkes.evalJs(`(function() {
      document.getElementById('logoutBtn').click();
    })()`);
    await sleep(300);
    await loginTab(tabDinkes, 'admin.dinkes@jatimprov.go.id');
    const audioPillAfterRelogin = await tabDinkes.evalJs(`document.getElementById('audioStatusBtn')?.innerText || ''`);
    assert.equal(audioPillAfterRelogin.includes('Dimatikan'), false, 'Audio mute state must reset upon logout');
    const repeatUnlockCheck = await tabDinkes.evalJs(`(async function() {
      const pill = document.getElementById('audioStatusBtn');
      const marker = 'repeat-skip-check';
      pill.textContent = marker;
      await window.__vaxchainAudio.unlockAudio();
      const preserved = pill.textContent === marker;
      pill.textContent = 'Suara Alarm: Aktif';
      return { state: window.__vaxchainAudio.getState(), preserved };
    })()`);
    assert.equal(repeatUnlockCheck.state, 'running');
    assert.equal(repeatUnlockCheck.preserved, true, 'unlockAudio() must return early when AudioContext is already running without rewriting pill DOM');

    // Multi-tab SSE live verification: Puskesmas catalog cart preserved vs track tab refreshed + Dinkes Users view live refresh on akun_baru
    const tabPuskesmas = await cdp.openIsolatedTab(frontendUrl);
    await loginTab(tabPuskesmas, 'puskesmas.wonokromo@surabaya.go.id');
    await sleep(400);
    await tabPuskesmas.evalJs(`document.querySelector('.btn-add-cart[data-vax-id="1"]').click()`);
    for (let i = 0; i < 20; i++) {
      const ready = await tabPuskesmas.evalJs(`document.querySelectorAll('.btn-remove-cart').length > 0 && Boolean(document.getElementById('qtyInput-2')) && Boolean(document.getElementById('orderNotesInput'))`);
      if (ready) break;
      await sleep(150);
    }
    await tabPuskesmas.evalJs(`(function() {
      document.getElementById('qtyInput-2').value = '350';
      const notes = document.getElementById('orderNotesInput');
      notes.value = 'Catatan keranjang jangan hilang';
      notes.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await tabDinkes.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="users"]').click()`);
    await sleep(500);
    const liveRegEmail = `sse.baru.${Date.now()}@puskesmas.go.id`;
    await fetch(`${apiBaseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Petugas SSE Baru',
        email: liveRegEmail,
        role: 'puskesmas',
        region_id: 2,
        requested_facility_note: 'Puskesmas Tambaksari',
        password: 'Password123!',
        confirmPassword: 'Password123!'
      })
    });
    let usersLiveUpdated = false;
    for (let i = 0; i < 15; i++) {
      usersLiveUpdated = await tabDinkes.evalJs(`document.body.innerText.includes(${JSON.stringify(liveRegEmail)})`);
      if (usersLiveUpdated) break;
      await sleep(200);
    }
    assert.equal(usersLiveUpdated, true, 'Dinkes Kelola Akun Pengguna must live-refresh via notification_created (akun_baru) SSE');

    // Trigger box_temp_updated & order_updated while Puskesmas is on catalog tab -> cart & inputs MUST remain intact!
    const sby4Id = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-SBY-04'").get().id;
    await fetch(`${apiBaseUrl}/simulator/boxes/${sby4Id}/temperature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': SIMULATOR_API_KEY },
      body: JSON.stringify({ temperature_c: 4.4 })
    });
    await fetch(`${apiBaseUrl}/requisitions/1/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${await tabDinkes.evalJs('sessionStorage.getItem("vaxchain_session_token")')}`
      },
      body: JSON.stringify({ decision: 'approve' })
    });
    await sleep(600);
    const catalogPreserved = await tabPuskesmas.evalJs(`({
      qty2: document.getElementById('qtyInput-2')?.value,
      notes: document.getElementById('orderNotesInput')?.value,
      cartCount: document.querySelectorAll('.btn-remove-cart').length
    })`);
    assert.equal(catalogPreserved.qty2, '350', 'Catalog qty input must NOT be wiped by SSE while on catalog tab');
    assert.equal(catalogPreserved.notes, 'Catatan keranjang jangan hilang', 'Catalog notes must NOT be wiped by SSE while on catalog tab');
    assert.equal(catalogPreserved.cartCount, 1, 'Catalog cart items must be preserved');

    // Switch Puskesmas to track tab -> approve a new order -> track tab MUST auto-refresh via order_updated SSE
    const pkmToken = await tabPuskesmas.evalJs(`sessionStorage.getItem("vaxchain_session_token")`);
    const dinkesToken = await tabDinkes.evalJs(`sessionStorage.getItem("vaxchain_session_token")`);
    const liveOrdRes = await fetch(`${apiBaseUrl}/requisitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pkmToken}` },
      body: JSON.stringify({ urgency: 'biasa', notes: 'Uji SSE tab lacak', items: [{ vaccine_id: 1, requested_doses: 50 }] })
    });
    const liveOrd = (await liveOrdRes.json()).data;
    await tabPuskesmas.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await sleep(500);
    await fetch(`${apiBaseUrl}/requisitions/${liveOrd.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dinkesToken}` },
      body: JSON.stringify({ decision: 'approve' })
    });
    let trackLiveUpdated = false;
    for (let i = 0; i < 15; i++) {
      trackLiveUpdated = await tabPuskesmas.evalJs(`(function() {
        const cards = Array.from(document.querySelectorAll('#orderTabBody .card'));
        const c = cards.find((x) => x.innerText.includes(${JSON.stringify(liveOrd.order_number)}));
        return Boolean(c && c.innerText.includes('Disetujui Dinas'));
      })()`);
      if (trackLiveUpdated) break;
      await sleep(200);
    }
    assert.equal(trackLiveUpdated, true, 'Puskesmas Lacak Pesanan Saya tab must auto-refresh via order_updated SSE');
    console.log('  PASS: Overview/Inventory quarantine UI, restore_items error guard, repeat unlockAudio skip, and multi-tab SSE live updates verified');

    // Verify Simulator manual stepper controls, search/region filter, and 5-second Auto-Drift toggle
    const simControls = await tabSimulator.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.box-card'));
      const sbyCard = cards.find((c) => c.innerText.includes('BOX-SBY-01'));
      sbyCard.click();
      const baseVal = Number(document.getElementById('tempInput').value);
      document.getElementById('stepPlusBtn').click();
      const plusVal = Number(document.getElementById('tempInput').value);
      document.getElementById('stepMinusBtn').click();
      const backVal = Number(document.getElementById('tempInput').value);

      // Test search & region filter
      document.getElementById('boxSearchInput').value = 'BOX-SBY-01';
      document.getElementById('boxSearchInput').dispatchEvent(new Event('input'));
      const searchCount = document.querySelectorAll('.box-card').length;
      document.getElementById('boxSearchInput').value = '';
      document.getElementById('boxSearchInput').dispatchEvent(new Event('input'));

      // Toggle auto-drift ON and record current transmission log count
      const beforeDriftLogs = document.querySelectorAll('#transmissionLogList .log-entry').length;
      const chk = document.getElementById('autoDriftCheckbox');
      chk.checked = true;
      chk.dispatchEvent(new Event('change'));
      return { baseVal, plusVal, backVal, searchCount, beforeDriftLogs };
    })()`);
    assert.equal(simControls.plusVal, Number((simControls.baseVal + 0.5).toFixed(1)));
    assert.equal(simControls.backVal, simControls.baseVal);
    assert.equal(simControls.searchCount, 1);

    await sleep(5400);
    const afterDriftLogs = await tabSimulator.evalJs(`(function() {
      const chk = document.getElementById('autoDriftCheckbox');
      chk.checked = false;
      chk.dispatchEvent(new Event('change'));
      return document.querySelectorAll('#transmissionLogList .log-entry').length;
    })()`);
    assert.ok(afterDriftLogs > simControls.beforeDriftLogs, 'Auto-drift 5s interval must post temperature update to Main Backend');
    console.log('  PASS: Simulator steppers, search filter, and 5s auto-drift verified');

    // Verify Simulator UI log branch when alarm_triggered=true yet notified_recipients=[]
    for (const authTab of [tabDinkes, tabMalang, tabSurabaya, tabPuskesmas]) {
      try {
        await cdp.send('Target.closeTarget', { targetId: authTab.targetId });
      } catch (_) {}
    }
    const approvedIds = db.prepare("SELECT id FROM users WHERE status = 'approved'").all().map((r) => r.id);
    try {
      db.prepare("UPDATE users SET status = 'inactive' WHERE status = 'approved'").run();
      const emptyRecipSetup = await tabSimulator.evalJs(`(function() {
        const cards = Array.from(document.querySelectorAll('.box-card'));
        const jbrCard = cards.find((c) => c.innerText.includes('BOX-JBR-01'));
        if (!jbrCard) return { found: false };
        jbrCard.click();
        const beforeCount = document.querySelectorAll('#transmissionLogList .log-entry').length;
        const inp = document.getElementById('tempInput');
        inp.value = '12.5';
        inp.dispatchEvent(new Event('input'));
        document.getElementById('sendTempBtn').click();
        return { found: true, beforeCount };
      })()`);
      assert.equal(emptyRecipSetup.found, true, 'BOX-JBR-01 must exist in Simulator');
      let emptyRecipLog = '';
      for (let i = 0; i < 20; i++) {
        const cur = await tabSimulator.evalJs(`({
          count: document.querySelectorAll('#transmissionLogList .log-entry').length,
          firstText: document.querySelector('#transmissionLogList .log-entry')?.innerText || ''
        })`);
        if (cur.count > emptyRecipSetup.beforeCount) {
          emptyRecipLog = cur.firstText;
          break;
        }
        await sleep(150);
      }
      assert.ok(emptyRecipLog.includes('Peringatan Suhu Berbahaya Terpicu!'), `Expected breach status in log, got: ${emptyRecipLog}`);
      assert.ok(emptyRecipLog.includes('Peringatan suhu berbahaya (12.5°C) dikirim untuk BOX-JBR-01'), `Expected fallback response message in detail, got: ${emptyRecipLog}`);
      assert.equal(emptyRecipLog.includes('Pemberitahuan dikirim ke'), false, `Empty recipients must NOT say Pemberitahuan dikirim ke: ${emptyRecipLog}`);
      assert.equal(emptyRecipLog.includes('Tersimpan Normal'), false);
    } finally {
      const restoreUserStmt = db.prepare("UPDATE users SET status = 'approved' WHERE id = ?");
      for (const uid of approvedIds) {
        restoreUserStmt.run(uid);
      }
    }
    console.log('  PASS: Simulator empty notified_recipients branch when alarm_triggered=true verified');

    console.log('='.repeat(70));
    console.log('E2E SIMULATOR & 4-ALARM VERIFICATION: ALL CHECKS PASSED!');
    console.log('='.repeat(70));
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch (_) {}
    }
    await stopChromeCleanly(chrome);
    for (const srv of [backendServer, frontendServer, simulatorServer]) {
      if (!srv) continue;
      try {
        srv.closeAllConnections?.();
      } catch (_) {}
      await new Promise((resolve) => srv.close(() => resolve()));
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
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
