const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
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

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9231;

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

async function loginTab(tab, email) {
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

  seedDatabase({ reset: true });
  const backendServer = await startBackendServer(3000);
  const frontendServer = await startFrontendServer(5173);
  const simulatorServer = await startSimulatorServer(5174);

  const profileDir = path.join(os.tmpdir(), `vaxchain_chrome_e2e_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const chrome = spawn(
    CHROME_PATH,
    [
      `--remote-debugging-port=${CDP_PORT}`,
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

  let cdp;
  try {
    const wsUrl = await waitForCdpWs();
    cdp = await createCdpClient(wsUrl);

    // Open 3 isolated main app sessions + 1 simulator tab
    const tabDinkes = await cdp.openIsolatedTab('http://localhost:5173');
    const tabMalang = await cdp.openIsolatedTab('http://localhost:5173');
    const tabSurabaya = await cdp.openIsolatedTab('http://localhost:5173');
    const tabSimulator = await cdp.openIsolatedTab('http://localhost:5174');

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

    // Click Acknowledge ("Tandai Sudah Diketahui") and verify audible loop stops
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

    console.log('='.repeat(70));
    console.log('E2E SIMULATOR & 4-ALARM VERIFICATION: ALL CHECKS PASSED!');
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
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
