const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findBrowserExecutable() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      : null
  ].filter(Boolean);

  return candidates.find((exe) => fs.existsSync(exe)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForCdpWebSocket(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        const info = await res.json();
        if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
      }
    } catch {
      // Browser CDP endpoint is not ready yet; retry until timeout
    }
    await sleep(150);
  }
  throw new Error('Browser CDP debugger did not start in time.');
}

function createCdpMessenger(ws) {
  let nextId = 1;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  });

  return function send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  };
}

function createPageHandle(send, sessionId, targetId) {
  async function evalJs(expr) {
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

  async function waitForSelector(selector, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (found) return;
      await sleep(100);
    }
    const diag = await evalJs(
      `({ hash: window.location.hash, modalHidden: document.getElementById('modalHost')?.classList.contains('hidden'), modalTitle: document.querySelector('#modalHost .modal-title')?.innerText || '', rows: document.querySelectorAll('#viewContainer tbody tr').length, viewHead: (document.getElementById('viewContainer')?.innerText || '').slice(0, 140) })`
    ).catch(() => ({}));
    throw new Error(`Timeout waiting for selector: ${selector} | diag=${JSON.stringify(diag)}`);
  }

  async function setViewport(width, height) {
    await send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: width < 800 },
      sessionId
    );
    await sleep(200);
  }

  async function reload() {
    await send('Page.reload', {}, sessionId);
    await sleep(300);
    for (let w = 0; w < 40; w += 1) {
      const ready = await evalJs(
        `document.readyState === 'complete' && (!sessionStorage.getItem('vaxchain_session_token') || (!document.getElementById('appShell')?.classList.contains('hidden') && !/^Memuat\\b/.test(document.getElementById('viewContainer')?.innerText.trim() || '')))`
      ).catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    await sleep(200);
  }

  async function uiLogin(email, password = 'Password123!') {
    await waitForSelector('#loginIdentifier');
    await evalJs(`(function() {
      document.getElementById('loginIdentifier').value = ${JSON.stringify(email)};
      document.getElementById('loginPassword').value = ${JSON.stringify(password)};
      document.getElementById('loginSubmitBtn').click();
    })()`);
    await waitForSelector('#appShell:not(.hidden)');
    await sleep(400);
  }

  async function close() {
    try {
      await send('Target.closeTarget', { targetId });
    } catch {
      // Target may already be closed during teardown
    }
  }

  return { evalJs, waitForSelector, setViewport, reload, uiLogin, close };
}

function terminateBrowserProcess(proc) {
  try {
    if (process.platform === 'win32' && proc.pid) {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    } else if (proc.pid) {
      proc.kill('SIGKILL');
    }
  } catch {
    // Process already exited
  }
}

async function launchChromeCdp(prefix = 'pbi') {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('No Chromium executable (Chrome/Edge/Brave) found.');
  }

  const port = await getFreePort();
  const userDataDir = path.join(os.tmpdir(), `vaxchain_cdp_${prefix}_${process.pid}_${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const proc = spawn(
    executablePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  const wsUrl = await waitForCdpWebSocket(port);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  const send = createCdpMessenger(ws);

  async function openPage(url) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url, browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);

    for (let w = 0; w < 40; w += 1) {
      const loaded = await send(
        'Runtime.evaluate',
        { expression: "document.readyState === 'complete' && document.body !== null", returnByValue: true },
        sessionId
      ).catch(() => null);
      if (loaded?.result?.value) break;
      await sleep(150);
    }
    await sleep(250);
    return createPageHandle(send, sessionId, targetId);
  }

  async function close() {
    try {
      ws.close();
    } catch {
      // Ignore already-closed socket
    }
    terminateBrowserProcess(proc);
    await sleep(200);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore locked temp profile cleanup error
    }
  }

  return { openPage, close };
}

function cleanupTempDb(db, testDbPath) {
  try {
    db.close();
  } catch {
    // Ignore already-closed database
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${testDbPath}${suffix}`);
    } catch {
      // File may not exist
    }
  }
}

async function createHybridSuiteContext({ prefix, title, withFrontend = true }) {
  const testDbPath = path.join(os.tmpdir(), `vaxchain_${prefix}_${process.pid}_${Date.now()}.sqlite`);
  process.env.VAXCHAIN_DB_PATH = testDbPath;
  process.env.NODE_ENV = 'test';

  const { seedDatabase } = require('../../backend/seeders/seed_initial_data');
  const { startBackendServer } = require('../../backend/server');
  const { startFrontendServer } = require('../../frontend/server');
  const { db } = require('../../backend/config/database');

  console.log('='.repeat(74));
  console.log(title);
  console.log('='.repeat(74));

  seedDatabase({ reset: true });
  const backendServer = await startBackendServer(0);
  const backendPort = backendServer.address().port;
  const baseApiUrl = `http://localhost:${backendPort}/api`;

  const frontendServer = withFrontend
    ? await startFrontendServer(0, { apiBaseUrl: baseApiUrl })
    : null;
  const frontendUrl = frontendServer ? `http://localhost:${frontendServer.address().port}` : '';

  let passed = 0;
  let failed = 0;
  let activeCdp = null;

  async function runCase(group, name, fn) {
    try {
      await fn();
      console.log(`  PASS [${group}] ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  FAIL [${group}] ${name}\n   -> ${err.stack || err.message}`);
      failed += 1;
    }
  }

  async function api(method, urlPath, body = null, token = null, extraHeaders = {}) {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseApiUrl}${urlPath}`, {
      method,
      headers,
      body: body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, body: json };
  }

  async function apiLogin(identifier, password = 'Password123!') {
    const res = await api('POST', '/auth/login', { identifier, password });
    assert.equal(res.status, 200, `Login failed for ${identifier}: ${JSON.stringify(res.body)}`);
    return res.body;
  }

  function resetSeedForUi() {
    seedDatabase({ reset: true });
  }

  async function runPhase2Browser(label, fn) {
    const executable = findBrowserExecutable();
    if (!executable) {
      console.log(`\n[PHASE 2] SKIPPED (Chromium/Chrome/Edge/Brave executable not found)`);
      return;
    }
    console.log(`\n[PHASE 2] Real Browser UI E2E Verification (${label})`);
    resetSeedForUi();
    activeCdp = await launchChromeCdp(prefix);
    try {
      await fn(activeCdp, frontendUrl);
    } finally {
      await activeCdp.close();
      activeCdp = null;
    }
  }

  async function finish(summaryLabel) {
    if (activeCdp) {
      await activeCdp.close();
      activeCdp = null;
    }
    if (frontendServer) frontendServer.close();
    if (backendServer) backendServer.close();
    cleanupTempDb(db, testDbPath);

    console.log('\n' + '='.repeat(74));
    console.log(`${summaryLabel}: ${passed} PASSED, ${failed} FAILED`);
    console.log('='.repeat(74));
    if (failed > 0) process.exit(1);
  }

  return {
    db,
    baseApiUrl,
    frontendUrl,
    runCase,
    api,
    apiLogin,
    resetSeedForUi,
    runPhase2Browser,
    finish
  };
}

module.exports = {
  sleep,
  findBrowserExecutable,
  launchChromeCdp,
  createHybridSuiteContext
};
