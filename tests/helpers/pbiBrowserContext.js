const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findBrowserExecutable, sleep } = require('./hybridPbiHarness');

async function waitForDevToolsWs(userDataDir) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  for (let i = 0; i < 40; i += 1) {
    try {
      if (fs.existsSync(portFile)) {
        const [portLine] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
        const port = Number(portLine);
        if (Number.isInteger(port) && port > 0) {
          const res = await fetch(`http://127.0.0.1:${port}/json/version`);
          if (res.ok) {
            const info = await res.json();
            if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
          }
        }
      }
    } catch {
      // Browser CDP endpoint is not ready yet; retry until timeout
    }
    await sleep(150);
  }
  throw new Error('Browser CDP debugger did not start in time.');
}

function createCdpSender(ws) {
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
    const result = await send(
      'Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (result.exceptionDetails) {
      throw new Error(`Browser JS exception: ${JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result ? result.result.value : undefined;
  }

  async function waitForSelector(selector, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
      await sleep(100);
    }
    throw new Error(`Timeout waiting for selector: ${selector}`);
  }

  async function setViewport(width, height) {
    await send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: width < 800 },
      sessionId
    );
    await sleep(150);
  }

  async function uiLogin(email, password = 'Password123!') {
    await waitForSelector('#loginIdentifier');
    await evalJs(`(function() {
      document.getElementById('loginIdentifier').value = ${JSON.stringify(email)};
      document.getElementById('loginPassword').value = ${JSON.stringify(password)};
      document.getElementById('loginSubmitBtn').click();
    })()`);
    await waitForSelector('#appShell:not(.hidden)');
    await sleep(350);
  }

  async function close() {
    try {
      await send('Target.closeTarget', { targetId });
    } catch {
      // Target may already be closed
    }
  }

  return { evalJs, waitForSelector, setViewport, uiLogin, close };
}

async function launchCleanCdp(prefix) {
  const executablePath = findBrowserExecutable();
  if (!executablePath) return null;

  const userDataDir = path.join(os.tmpdir(), `vaxchain_cdp_${prefix}_${process.pid}_${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const proc = spawn(
    executablePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  const wsUrl = await waitForDevToolsWs(userDataDir);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  const send = createCdpSender(ws);

  async function openPage(url) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url, browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);

    for (let i = 0; i < 40; i += 1) {
      const ready = await send(
        'Runtime.evaluate',
        { expression: "document.readyState === 'complete' && document.body !== null", returnByValue: true },
        sessionId
      ).catch(() => null);
      if (ready?.result?.value) break;
      await sleep(100);
    }
    await sleep(200);
    return createPageHandle(send, sessionId, targetId);
  }

  async function close() {
    try {
      await Promise.race([send('Browser.close'), sleep(800)]);
    } catch {
      // Browser may already be closing
    }
    try {
      ws.close();
    } catch {
      // Socket already closed
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill();
      } catch {
        // Ignore already exited
      }
      await Promise.race([
        new Promise((resolve) => proc.once('exit', resolve)),
        sleep(1000)
      ]);
      if (process.platform === 'win32' && proc.exitCode === null && proc.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          // Ignore already exited
        }
      }
    }
    proc.unref();
    await sleep(100);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore locked temp profile cleanup
    }
  }

  return { openPage, close };
}

async function createPbiBrowserContext(prefix) {
  const dbPath = path.join(os.tmpdir(), `vaxchain_${prefix}_${process.pid}_${Date.now()}.sqlite`);
  process.env.VAXCHAIN_DB_PATH = dbPath;
  process.env.NODE_ENV = 'test';

  const { seedDatabase } = require('../../backend/seeders/seed_initial_data');
  const { startBackendServer } = require('../../backend/server');
  const { startFrontendServer } = require('../../frontend/server');
  const { db } = require('../../backend/config/database');
  const sseHub = require('../../backend/services/sseHub');

  seedDatabase({ reset: true });
  const backendServer = await startBackendServer(0);
  const baseApiUrl = `http://127.0.0.1:${backendServer.address().port}/api`;
  const frontendServer = await startFrontendServer(0, { apiBaseUrl: baseApiUrl });
  const frontendUrl = `http://127.0.0.1:${frontendServer.address().port}`;
  const cdp = await launchCleanCdp(prefix);

  async function api(method, urlPath, body = null, token = null, extraHeaders = {}) {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${baseApiUrl}${urlPath}`, {
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body)
    });

    let responseBody = null;
    try {
      responseBody = await response.json();
    } catch {
      responseBody = null;
    }
    return { status: response.status, body: responseBody };
  }

  async function login(identifier) {
    const result = await api('POST', '/auth/login', {
      identifier,
      password: 'Password123!'
    });
    assert.equal(result.status, 200, `Login failed for ${identifier}: ${JSON.stringify(result.body)}`);
    return result.body.token;
  }

  async function openPage() {
    assert.ok(cdp, 'Chromium executable is required for UI verification');
    return cdp.openPage(frontendUrl);
  }

  async function close() {
    sseHub.closeAllClients();
    if (cdp) await cdp.close();
    frontendServer.closeAllConnections?.();
    await new Promise((resolve) => frontendServer.close(resolve));
    backendServer.closeAllConnections?.();
    await new Promise((resolve) => backendServer.close(resolve));
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(dbPath + suffix);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  return {
    db,
    baseApiUrl,
    frontendUrl,
    hasBrowser: Boolean(cdp),
    api,
    login,
    openPage,
    close
  };
}

module.exports = { createPbiBrowserContext, sleep };
