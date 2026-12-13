const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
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
const { SIMULATOR_API_KEY } = require('../backend/middlewares/simulatorAuth');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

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

async function drawSignaturePair(page, receiverCanvasId, courierCanvasId) {
  const result = await page.evalJs(`(function() {
    for (const [index, id] of ${JSON.stringify([receiverCanvasId, courierCanvasId])}.entries()) {
      const canvas = document.getElementById(id);
      if (!canvas) return { missingCanvas: id };
      canvas.setPointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const options = {
        bubbles: true,
        pointerId: index + 1,
        pointerType: 'mouse',
        clientX: rect.left + 20,
        clientY: rect.top + 30
      };
      canvas.dispatchEvent(new PointerEvent('pointerdown', options));
      canvas.dispatchEvent(new PointerEvent('pointermove', {
        ...options,
        clientX: rect.left + 90,
        clientY: rect.top + 70
      }));
      canvas.dispatchEvent(new PointerEvent('pointerup', options));
    }
    return { missingCanvas: null };
  })()`);
  assert.equal(result.missingCanvas, null, `Signature canvas not found: ${result.missingCanvas}`);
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
        const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception';
        pageErrors.push(desc);
      });
      on('Network.responseReceived', (p) => {
        if (p.response && (p.response.status === 404 || p.response.status >= 500)) {
          badNetworkStatuses.push(`${p.response.status} ${p.response.url}`);
        }
      });

      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      await send('Network.enable', {}, sessionId);
      for (let w = 0; w < 40; w++) {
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
      await sleep(300);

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
          await sleep(300);
          for (let w = 0; w < 40; w++) {
            try {
              const r = await send(
                'Runtime.evaluate',
                {
                  expression: `document.readyState === 'complete' && (!sessionStorage.getItem('vaxchain_session_token') || (!document.getElementById('appShell')?.classList.contains('hidden') && !/^Memuat\\b/.test(document.getElementById('viewContainer')?.innerText.trim() || '')))`,
                  returnByValue: true
                },
                sessionId
              );
              if (r.result?.value) break;
            } catch (_) {}
            await sleep(150);
          }
          await sleep(250);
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

async function loginPage(page, email) {
  await waitForSelector(page, '#loginIdentifier', 8000);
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

    if (viewId === 'view-stok') {
      await waitForSelector(page, '#view-stok .stock-metrics-grid');
      const stockDashboardCheck = await page.evalJs(`(function() {
        const selector = document.getElementById('stockLocationSelect');
        return {
          options: selector ? selector.options.length : 0,
          hasBreakdown: document.body.innerText.includes('Breakdown Stok per Jenis Vaksin'),
          hasMetrics: document.querySelectorAll('.stock-metric-card').length === 5
        };
      })()`);
      assert.ok(stockDashboardCheck.options > 0, 'Stock dashboard must offer an accessible location filter');
      assert.equal(stockDashboardCheck.hasBreakdown, true, 'Stock dashboard must render the vaccine breakdown');
      assert.equal(stockDashboardCheck.hasMetrics, true, 'Stock dashboard must render all five condition metrics');
    }

    if (role === 'gudang' && viewId === 'inventory') {
      await page.evalJs(`(function() {
        if (!navigator.mediaDevices) {
          Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: { getUserMedia: () => Promise.resolve(new MediaStream()), enumerateDevices: () => Promise.resolve([]) }
          });
        }
        Object.defineProperty(window, 'BarcodeDetector', { configurable: true, value: undefined });
        window.__unsupportedDetectorStream = document.createElement('canvas').captureStream();
        window.__unsupportedDetectorTrack = window.__unsupportedDetectorStream.getTracks()[0];
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true,
          value: () => Promise.resolve(window.__unsupportedDetectorStream)
        });
        document.getElementById('openInboundModalBtn').click();
      })()`);
      await waitForSelector(page, '#inbScanBarcodeBtn');
      await page.evalJs(`(function() {
        document.getElementById('inbBarcodeVideo').play = () => Promise.resolve();
        document.getElementById('inbScanBarcodeBtn').click();
      })()`);
      await waitForSelector(page, '#inbBarcodeFallbackReader:not(.hidden) video, #inbBarcodeVideo:not(.hidden)');
      const unsupportedDetector = await page.evalJs(`(function() {
        const fallbackReader = document.getElementById('inbBarcodeFallbackReader');
        const fallbackVideo = fallbackReader?.querySelector('video');
        const mainVideo = document.getElementById('inbBarcodeVideo');
        return {
          fallbackActive: Boolean(fallbackReader && !fallbackReader.classList.contains('hidden') && fallbackVideo),
          attachedFallback: fallbackVideo?.srcObject === window.__unsupportedDetectorStream,
          attachedMain: mainVideo?.srcObject === window.__unsupportedDetectorStream,
          hasHtml5Qrcode: typeof window.Html5Qrcode === 'function',
          status: document.getElementById('inbBarcodeScanStatus').innerText
        };
      })()`);
      assert.equal(unsupportedDetector.hasHtml5Qrcode, true, 'Fallback scanner library must load from /vendor/html5-qrcode.min.js');
      assert.equal(
        unsupportedDetector.attachedFallback || unsupportedDetector.attachedMain,
        true,
        'Camera preview must remain visible without BarcodeDetector'
      );
      if (unsupportedDetector.fallbackActive) {
        assert.match(unsupportedDetector.status, /Arahkan kamera ke barcode kemasan/);
      } else {
        assert.match(unsupportedDetector.status, /Deteksi otomatis barcode tidak tersedia.*input tempel/);
      }
      await page.evalJs(`document.getElementById('inbStopBarcodeBtn').click()`);
      await sleep(150);
      const stoppedUnsupportedStream = await page.evalJs(`({
        hiddenVideo: document.getElementById('inbBarcodeVideo').classList.contains('hidden'),
        hiddenFallback: document.getElementById('inbBarcodeFallbackReader').classList.contains('hidden'),
        trackState: window.__unsupportedDetectorTrack?.readyState
      })`);
      assert.equal(stoppedUnsupportedStream.hiddenVideo, true, 'Stopping the scanner must hide its video preview');
      assert.equal(stoppedUnsupportedStream.hiddenFallback, true, 'Stopping the scanner must hide fallback reader');
      assert.equal(stoppedUnsupportedStream.trackState, 'ended', 'Stopping the scanner must stop camera tracks');

      await page.evalJs(`(function() {
        document.getElementById('inbBarcodeInput').value = 'not-a-valid-gs1-code';
        document.getElementById('inbApplyBarcodeBtn').click();
      })()`);
      await waitForSelector(page, '#toastContainer .toast.bahaya');
      const invalidBarcodeMessage = await page.evalJs(`document.querySelector('#toastContainer .toast.bahaya .toast-title')?.innerText`);
      assert.equal(invalidBarcodeMessage, 'Barcode Tidak Valid', 'Invalid GS1 input must show an error notification');

      await page.evalJs(`(function() {
        document.getElementById('inbBarcodeInput').value = ']C101095060001343521727063010LOT-BCG-2401-A';
        document.getElementById('inbApplyBarcodeBtn').click();
      })()`);
      const parsedBarcodeFields = await page.evalJs(`({
        lot: document.getElementById('inbBatchCode').value,
        expiry: document.getElementById('inbExpiry').value
      })`);
      assert.equal(parsedBarcodeFields.lot, 'LOT-BCG-2401-A', 'GS1 AI 10 must fill the batch number');
      assert.equal(parsedBarcodeFields.expiry, '2027-06-30', 'GS1 AI 17 must fill the expiry date');

      await page.evalJs(`(function() {
        document.getElementById('inbBarcodeInput').value = '(01)09506000134352(17)270630(10)LOT-POL-2403-B';
        document.getElementById('inbApplyBarcodeBtn').click();
      })()`);
      const humanReadableBarcodeFields = await page.evalJs(`({
        lot: document.getElementById('inbBatchCode').value,
        expiry: document.getElementById('inbExpiry').value
      })`);
      assert.equal(humanReadableBarcodeFields.lot, 'LOT-POL-2403-B', 'Parenthesized AI 10 must fill the batch number');
      assert.equal(humanReadableBarcodeFields.expiry, '2027-06-30', 'Parenthesized AI 17 must fill the expiry date');

      await page.evalJs(`(function() {
        window.__detectCalls = 0;
        Object.defineProperty(window, 'BarcodeDetector', {
          configurable: true,
          value: class {
            static getSupportedFormats() {
              return Promise.resolve(['code_128']);
            }
            async detect(video) {
              window.__detectedVideoElement = video === document.getElementById('inbBarcodeVideo');
              window.__detectCalls += 1;
              return window.__detectCalls > 1
                ? [{ rawValue: ']C101095060001343521727063010LOT-CAM-2401-A' }]
                : [];
            }
          }
        });
        window.__mockCameraStream = new MediaStream();
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true,
          value: (constraints) => {
            window.__cameraConstraints = constraints;
            return Promise.resolve(window.__mockCameraStream);
          }
        });
        document.getElementById('inbBarcodeVideo').play = () => Promise.resolve();
        document.getElementById('inbScanBarcodeBtn').click();
      })()`);
      await waitForSelector(page, '#inbBarcodeVideo:not(.hidden)');
      const livePreview = await page.evalJs(`({
        attached: document.getElementById('inbBarcodeVideo').srcObject === window.__mockCameraStream,
        videoFacingMode: window.__cameraConstraints?.video?.facingMode?.ideal,
        detectedVideo: window.__detectedVideoElement
      })`);
      assert.equal(livePreview.attached, true, 'Camera stream must be attached to the live video preview');
      assert.equal(livePreview.videoFacingMode, 'environment', 'Camera must prefer the environment camera without requiring it');
      assert.equal(livePreview.detectedVideo, true, 'Barcode detection must process the live video element');
      await sleep(350);
      const realtimeScan = await page.evalJs(`({
        calls: window.__detectCalls,
        lot: document.getElementById('inbBatchCode').value
      })`);
      assert.ok(realtimeScan.calls > 1, 'Barcode detection must continue across video frames');
      assert.equal(realtimeScan.lot, 'LOT-CAM-2401-A', 'Real-time camera detection must fill the batch number');

      await page.evalJs(`(function() {
        Object.defineProperty(window, 'BarcodeDetector', {
          configurable: true,
          value: class {
            static getSupportedFormats() {
              return Promise.resolve(['code_128']);
            }
          }
        });
        window.__cameraConstraintAttempts = [];
        Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
          configurable: true,
          value: () => Promise.resolve([{ kind: 'videoinput', deviceId: 'laptop-webcam' }])
        });
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true,
          value: (constraints) => {
            window.__cameraConstraintAttempts.push(constraints);
            if (window.__cameraConstraintAttempts.length === 1) {
              return Promise.reject(Object.assign(new Error('Constraint unavailable'), { name: 'OverconstrainedError' }));
            }
            if (window.__cameraConstraintAttempts.length === 2) {
              return Promise.reject(Object.assign(new Error('No default camera'), { name: 'NotFoundError' }));
            }
            return Promise.reject(Object.assign(new Error('Webcam is busy'), { name: 'NotReadableError' }));
          }
        });
        document.getElementById('inbScanBarcodeBtn').click();
      })()`);
      await sleep(100);
      const nativeCameraError = await page.evalJs(`({
        status: document.getElementById('inbBarcodeScanStatus').innerText,
        attempts: window.__cameraConstraintAttempts
      })`);
      assert.match(nativeCameraError.status, /Kamera sedang dipakai aplikasi lain \(tutup Meet\/Zoom\)/);
      assert.doesNotMatch(nativeCameraError.status, /Detail tidak tersedia/);
      assert.equal(nativeCameraError.attempts.length, 3, 'Camera acquisition must try both generic constraints and the first camera device');
      assert.equal(nativeCameraError.attempts[0].video.facingMode.ideal, 'environment');
      assert.equal(nativeCameraError.attempts[1].video, true);
      assert.equal(nativeCameraError.attempts[2].video.deviceId.exact, 'laptop-webcam');
      await page.evalJs(`document.getElementById('inbCancelBtn').click()`);
    }

    if (role === 'dinkes' && viewId === 'temperature') {
      await waitForSelector(page, '#temperatureTelemetryChart .telemetry-chart-svg');
      const telemetryCheck = await page.evalJs(`(function() {
        const selector = document.getElementById('temperatureSensorSelect');
        const chart = document.querySelector('#temperatureTelemetryChart .telemetry-chart-svg');
        return {
          options: selector ? selector.options.length : 0,
          selected: selector ? selector.value : '',
          points: chart ? chart.querySelectorAll('.telemetry-data-point').length : 0,
          safeZone: Boolean(chart?.querySelector('.telemetry-safe-zone')),
          upperLimit: Boolean(chart?.querySelector('.telemetry-limit-high')),
          lowerLimit: Boolean(chart?.querySelector('.telemetry-limit-low')),
          exportDisabled: document.getElementById('exportTemperatureCsvBtn')?.disabled
        };
      })()`);
      assert.ok(telemetryCheck.options > 0, 'Temperature view must list accessible sensor boxes');
      assert.ok(telemetryCheck.selected, 'Temperature view must select a sensor box');
      assert.ok(telemetryCheck.points > 0, 'Temperature chart must render recorded data points');
      assert.equal(telemetryCheck.safeZone, true, 'Temperature chart must show the safe range');
      assert.equal(telemetryCheck.upperLimit, true, 'Temperature chart must show the upper threshold');
      assert.equal(telemetryCheck.lowerLimit, true, 'Temperature chart must show the lower threshold');
      assert.equal(telemetryCheck.exportDisabled, false, 'Temperature history export must be available');

      const csvExport = await page.evalJs(`(async function() {
        const originalCreateObjectURL = URL.createObjectURL;
        const originalRevokeObjectURL = URL.revokeObjectURL;
        let captured;
        URL.createObjectURL = (blob) => {
          window.__temperatureCsvBytes = blob.arrayBuffer().then((buffer) => Array.from(new Uint8Array(buffer)));
          return 'blob:temperature-test';
        };
        URL.revokeObjectURL = () => {};
        document.getElementById('exportTemperatureCsvBtn').click();
        captured = await window.__temperatureCsvBytes;
        URL.createObjectURL = originalCreateObjectURL;
        URL.revokeObjectURL = originalRevokeObjectURL;
        delete window.__temperatureCsvBytes;
        return {
          bytes: captured.slice(0, 3),
          text: new TextDecoder().decode(new Uint8Array(captured))
        };
      })()`);
      assert.deepEqual(csvExport.bytes, [0xef, 0xbb, 0xbf], 'Temperature export must include an Excel-friendly UTF-8 BOM');
      assert.ok(csvExport.text.includes('"Waktu","Kode Kotak","Suhu (°C)"'), 'Temperature export must include audit headers');

      if (telemetryCheck.options > 1) {
        const nextSensor = await page.evalJs(`(function() {
          const selector = document.getElementById('temperatureSensorSelect');
          const option = Array.from(selector.options).find((item) => item.value !== selector.value);
          if (!option) return null;
          selector.value = option.value;
          selector.dispatchEvent(new Event('change', { bubbles: true }));
          return option.value;
        })()`);
        assert.ok(nextSensor, 'Temperature sensor selector must offer another accessible box');
        await waitForSelector(page, '#temperatureTelemetryChart');
        await sleep(250);
        const selectedSensor = await page.evalJs(`document.getElementById('temperatureSensorSelect')?.value`);
        assert.equal(selectedSensor, nextSensor, 'Selecting a sensor must load its own chart');
      }
    }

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
          const sidebarRoleEl = document.querySelector('#sidebar #sidebarRoleSummary');
          const sidebarRoleText = sidebarRoleEl?.textContent || '';
          const sidebarLogoutBtn = document.querySelector('#sidebar #logoutBtn');
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            text: document.body.innerText,
            tooShort,
            hasSidebarRoleSummary: sidebarRoleText.includes('Masuk sebagai:'),
            hasSidebarLogoutBtn: Boolean(sidebarLogoutBtn),
            sidebarRoleBottom: sidebarRoleEl ? sidebarRoleEl.getBoundingClientRect().bottom : 0,
            sidebarLogoutBottom: sidebarLogoutBtn ? sidebarLogoutBtn.getBoundingClientRect().bottom : 0,
            hasTopbarLogoutBtn: Boolean(document.querySelector('#topbar #logoutBtn')),
            hasTopbarIdentityBadge: Boolean(document.querySelector('#topbar #userIdentityBadge'))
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
        assert.equal(metrics.hasSidebarRoleSummary, true, `#sidebar #sidebarRoleSummary must contain "Masuk sebagai:" for ${role}:${viewId} at ${w}x${h}`);
        assert.equal(metrics.hasSidebarLogoutBtn, true, `#sidebar #logoutBtn must exist inside #sidebar for ${role}:${viewId} at ${w}x${h}`);
        if (w === 1280) {
          assert.ok(
            metrics.sidebarRoleBottom > 0 && metrics.sidebarRoleBottom <= metrics.innerHeight,
            `#sidebarRoleSummary must stay pinned inside 1280x800 viewport for ${role}:${viewId} (bottom=${metrics.sidebarRoleBottom}, innerHeight=${metrics.innerHeight})`
          );
          assert.ok(
            metrics.sidebarLogoutBottom > 0 && metrics.sidebarLogoutBottom <= metrics.innerHeight,
            `#logoutBtn must stay pinned inside 1280x800 viewport for ${role}:${viewId} (bottom=${metrics.sidebarLogoutBottom}, innerHeight=${metrics.innerHeight})`
          );
        }
        assert.equal(metrics.hasTopbarLogoutBtn, false, `#logoutBtn must be removed from #topbar for ${role}:${viewId}`);
        assert.equal(metrics.hasTopbarIdentityBadge, false, `#userIdentityBadge must be removed from #topbar for ${role}:${viewId}`);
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

  const profileDir = path.join(os.tmpdir(), `vaxchain_chrome_ui_${Date.now()}`);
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
        `--user-data-dir=${profileDir}`,
        'about:blank'
      ],
      { stdio: 'ignore' }
    );

    const wsUrl = await waitForCdpWs(profileDir);
    cdp = await createCdpClient(wsUrl);

    // 1. Audit Auth Screen (Login + Register tab + Produsen JTM-PROV option) + Simulator UI (responsive + zero jargon + zero 404/500)
    const authPage = await cdp.openContextPage(frontendUrl);
    for (const tabSelector of ['#tabLoginBtn', '#tabRegisterBtn']) {
      await authPage.evalJs(`document.querySelector(${JSON.stringify(tabSelector)}).click()`);
      await sleep(250);
      for (const [w, h] of [[1280, 800], [1280, 600], [768, 900]]) {
        await authPage.setViewport(w, h);
        const m = await authPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, t: document.body.innerText })`);
        assert.ok(m.sw <= m.iw, `Auth screen (${tabSelector}) overflow at ${w}x${h}`);
        scanBannedText(m.t, `authScreen:${tabSelector}:${w}`);
      }
    }
    await authPage.evalJs(`document.querySelector('#tabLoginBtn').click()`);
    await authPage.setViewport(1280, 600);
    const foldCheck = await authPage.evalJs(`({
      btnBottom: document.getElementById('loginSubmitBtn')?.getBoundingClientRect().bottom || 9999,
      ih: window.innerHeight
    })`);
    assert.ok(foldCheck.btnBottom <= foldCheck.ih, `Primary login button must fit above the fold at 600px height (${foldCheck.btnBottom} > ${foldCheck.ih})`);
    const regProvinceCheck = await authPage.evalJs(`(function() {
      const roleEl = document.getElementById('regRole');
      roleEl.value = 'puskesmas';
      roleEl.dispatchEvent(new Event('change'));
      const pkmOpts = Array.from(document.querySelectorAll('#regRegion option')).map(o => o.innerText);
      roleEl.value = 'produsen';
      roleEl.dispatchEvent(new Event('change'));
      const prodOpts = Array.from(document.querySelectorAll('#regRegion option')).map(o => o.innerText);
      return { pkmHasProv: pkmOpts.some(t => t.includes('Provinsi Jawa Timur')), prodHasProv: prodOpts.some(t => t.includes('Provinsi Jawa Timur')) };
    })()`);
    assert.equal(regProvinceCheck.pkmHasProv, false, 'Puskesmas registration must NOT show Provinsi Jawa Timur');
    assert.equal(regProvinceCheck.prodHasProv, true, 'Produsen registration must allow Provinsi Jawa Timur (JTM-PROV)');

    await authPage.evalJs(`document.querySelector('#tabLoginBtn').click()`);
    assert.equal(authPage.badNetworkStatuses.length, 0, `HTTP errors on auth: ${authPage.badNetworkStatuses}`);

    // Direct path route guard test: non-admin navigating to /users redirects away
    const pathGuardPage = await cdp.openContextPage(`${frontendUrl}/users`);
    await pathGuardPage.setViewport(1280, 800);
    await loginPage(pathGuardPage, 'gudang.surabaya@farmasi.id');
    const pathGuardHash = await pathGuardPage.evalJs(`window.location.hash`);
    assert.equal(pathGuardHash, '#inventory', 'Direct /users path must redirect gudang user to #inventory');

    const simPage = await cdp.openContextPage(simulatorUrl);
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
          'Dashboard Stok',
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
          'Dashboard Stok',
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
          'Dashboard Stok',
          'Pemakaian & Dosis Rusak',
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
      const p = await cdp.openContextPage(frontendUrl);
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
    const pkmPage = await cdp.openContextPage(frontendUrl);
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
    await waitForSelector(pkmPage, '[data-order-tab="track"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(pkmPage, '#orderTabBody .card');
    const pkmPersisted = await pkmPage.evalJs(`document.body.innerText.includes('ORD-2026-')`);
    assert.equal(pkmPersisted, true, 'Puskesmas submitted order must persist after reload');

    // 3B. Dinkes approves the new order AND creates a factory PO
    const dinkesPage = await cdp.openContextPage(frontendUrl);
    await dinkesPage.setViewport(1280, 800);
    await loginPage(dinkesPage, 'admin.dinkes@jatimprov.go.id');
    await waitForSelector(dinkesPage, '.btn-review-order');
    await dinkesPage.evalJs(`document.querySelector('.btn-review-order').click()`);
    await waitForSelector(dinkesPage, '#modalApproveOrderBtn');
    await dinkesPage.evalJs(`document.getElementById('modalApproveOrderBtn').click()`);
    await sleep(700);
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="users"]').click()`);
    await waitForSelector(dinkesPage, '#usersRegionFilter');
    await dinkesPage.evalJs(`(function() {
      const tabAll = document.querySelector('[data-user-tab="all"]');
      if (tabAll) tabAll.click();
    })()`);
    await sleep(350);
    await dinkesPage.evalJs(`(function() {
      const sel = document.getElementById('usersRegionFilter');
      sel.value = '2';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(450);
    const regionFilterAudit = await dinkesPage.evalJs(`({
      selectedVal: document.getElementById('usersRegionFilter')?.value,
      rowsText: Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)
    })`);
    assert.equal(regionFilterAudit.selectedVal, '2');
    assert.ok(regionFilterAudit.rowsText.length > 0, 'Surabaya region filter must show Surabaya accounts');
    assert.ok(regionFilterAudit.rowsText.every((t) => t.includes('Surabaya')), 'All rows under Surabaya filter must belong to Surabaya');
    await dinkesPage.evalJs(`(function() {
      const sel = document.getElementById('usersRegionFilter');
      sel.value = 'all';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(300);

    await dinkesPage.evalJs(`document.querySelector('[data-user-tab="roles"]').click()`);
    await sleep(300);
    const rolesTabCheck = await dinkesPage.evalJs(`({
      rowCount: document.querySelectorAll('#viewContainer tbody tr').length,
      text: document.getElementById('viewContainer').innerText
    })`);
    assert.equal(rolesTabCheck.rowCount, 4, 'Ringkasan Wewenang Peran must show 4 active roles');
    scanBannedText(rolesTabCheck.text, 'users:rolesTab');

    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await waitForSelector(dinkesPage, '#openCreatePoBtn');
    await dinkesPage.evalJs(`document.getElementById('openCreatePoBtn').click()`);
    await waitForSelector(dinkesPage, '#poCreateSubmitBtn');
    await waitForSelector(dinkesPage, '#poDemandSummaryBox .po-demand-item');
    const createPoAudit = await dinkesPage.evalJs(`({
      demandText: document.getElementById('poDemandSummaryBox')?.innerText || '',
      hasTargetDate: Boolean(document.getElementById('poTargetFulfillmentDate')),
      loadDisabled: document.getElementById('poLoadDemandBtn')?.disabled,
      modalText: document.getElementById('modalHost')?.innerText || ''
    })`);
    assert.equal(createPoAudit.hasTargetDate, true, 'Create PO modal must include #poTargetFulfillmentDate');
    assert.equal(createPoAudit.loadDisabled, false, '#poLoadDemandBtn must be enabled when Puskesmas demand exists');
    assert.ok(createPoAudit.demandText.includes('Puskesmas'), 'Demand summary box must display Puskesmas requests');
    scanBannedText(createPoAudit.modalText, 'createPoModal');

    await dinkesPage.evalJs(`(function() {
      document.getElementById('poLoadDemandBtn').click();
      document.getElementById('poTargetFulfillmentDate').value = '2026-12-30';
      document.querySelector('.po-vax-check').checked = true;
      document.getElementById('poCreateSubmitBtn').click();
    })()`);
    await sleep(700);
    await dinkesPage.reload();
    await waitForSelector(dinkesPage, '.btn-open-po-detail');
    const dinkesPoCount = await dinkesPage.evalJs(`document.querySelectorAll('.btn-open-po-detail').length`);
    assert.ok(dinkesPoCount >= 4, 'Created PO must persist after reload');

    // 3C. Produsen Bio Farma clicks PO notification -> auto-opens Surat Pesanan Resmi + prints -> accepts & dispatches PO-2026-0001
    const prodPage = await cdp.openContextPage(frontendUrl);
    await prodPage.setViewport(1280, 800);
    await loginPage(prodPage, 'supplychain@biofarma.co.id');
    await waitForSelector(prodPage, '#notifBellBtn');
    await prodPage.evalJs(`document.getElementById('notifBellBtn').click()`);
    await waitForSelector(prodPage, '.notif-item[data-ref-type="purchase_order"]');
    await prodPage.evalJs(`document.querySelector('.notif-item[data-ref-type="purchase_order"]').click()`);
    await waitForSelector(prodPage, '#poPrintBtn');
    await sleep(250);
    const poModalAudit = await prodPage.evalJs(`(function() {
      window.__poPrintCalled = false;
      window.print = function() { window.__poPrintCalled = true; };
      const modalText = document.getElementById('modalHost')?.innerText || '';
      document.getElementById('poPrintBtn').click();
      return {
        modalText,
        printed: window.__poPrintCalled,
        lastPrintedPo: window.__lastPrintedPo,
        printActive: document.getElementById('printDocumentContainer')?.classList.contains('print-active'),
        printText: document.getElementById('printDocumentContainer')?.innerText || ''
      };
    })()`);
    assert.ok(poModalAudit.modalText.includes('SURAT PESANAN VAKSIN RESMI'), 'Notification deep-link must auto-open official PO sheet');
    assert.ok(poModalAudit.modalText.includes('Sumber Kebutuhan Puskesmas Tercatat'), 'Newly created PO from demand summary must render Puskesmas source breakdown');
    assert.ok(poModalAudit.modalText.includes('Pratinjau Pemberitahuan Resmi ke Email Produsen'));
    assert.equal(poModalAudit.printed, true, '#poPrintBtn must trigger window.print()');
    assert.equal(poModalAudit.lastPrintedPo, 'PO-2026-0004', 'window.__lastPrintedPo must match the newest clicked PO notification');
    assert.equal(poModalAudit.printActive, true, '#printDocumentContainer must have .print-active when printing PO');
    assert.ok(poModalAudit.printText.includes('SURAT PESANAN VAKSIN RESMI'));
    scanBannedText(poModalAudit.modalText, 'poOfficialModal');
    scanBannedText(poModalAudit.printText, 'poOfficialPrint');
    await prodPage.evalJs(`document.getElementById('modalCloseBtn')?.click()`);
    await sleep(200);

    await waitForSelector(prodPage, 'tbody tr .btn-open-po-detail');
    await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      targetRow.querySelector('.btn-open-po-detail').click();
    })()`);
    await waitForSelector(prodPage, '#poAcceptBtn');
    await prodPage.evalJs(`document.getElementById('poAcceptBtn').click()`);
    await sleep(700);
    await waitForSelector(prodPage, 'tbody tr .btn-open-po-detail');
    await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      targetRow.querySelector('.btn-open-po-detail').click();
    })()`);
    await waitForSelector(prodPage, '#poDispSubmitBtn');
    const pbi18DispatchAudit = await prodPage.evalJs(`(function() {
      const capBox = document.getElementById('poCapacityStatusBox');
      const etaTimeEl = document.getElementById('poDispEtaTime');
      const qtyInput = document.querySelector('.po-disp-qty');
      const originalQty = qtyInput ? qtyInput.value : '';
      const infoClass = capBox ? capBox.className : '';
      const infoText = capBox ? capBox.innerText : '';
      if (qtyInput) {
        qtyInput.value = '9999999';
        qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const dangerClass = capBox ? capBox.className : '';
      const dangerText = capBox ? capBox.innerText : '';
      if (qtyInput) {
        qtyInput.value = originalQty;
        qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (etaTimeEl) {
        etaTimeEl.value = '14:30';
      }
      return {
        hasCapBox: Boolean(capBox),
        hasEtaTime: Boolean(etaTimeEl),
        infoClass,
        infoText,
        dangerClass,
        dangerText,
        modalText: document.getElementById('modalHost')?.innerText || ''
      };
    })()`);
    assert.equal(pbi18DispatchAudit.hasCapBox, true, 'Dispatch modal must render #poCapacityStatusBox');
    assert.equal(pbi18DispatchAudit.hasEtaTime, true, 'Dispatch modal must render #poDispEtaTime');
    assert.ok(pbi18DispatchAudit.infoClass.includes('info'), `Expected info class on #poCapacityStatusBox, got: ${pbi18DispatchAudit.infoClass}`);
    assert.ok(pbi18DispatchAudit.dangerClass.includes('danger'), `Expected danger class when exceeding capacity, got: ${pbi18DispatchAudit.dangerClass}`);
    assert.ok(pbi18DispatchAudit.dangerText.includes('Melebihi Sisa Kapasitas'));
    scanBannedText(pbi18DispatchAudit.modalText, 'poDispatchCapacityModal');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await prodPage.setViewport(w, h);
      const dispOverflow = await prodPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
      assert.ok(dispOverflow.sw <= dispOverflow.iw, `PO dispatch modal overflow at ${w}x${h}`);
    }
    await prodPage.setViewport(1280, 800);

    await prodPage.evalJs(`document.getElementById('poDispSubmitBtn').click()`);
    await sleep(800);
    await prodPage.reload();
    await waitForSelector(prodPage, 'tbody tr');
    const prodDispatched = await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      return targetRow && targetRow.innerText.includes('Sedang Dikirim');
    })()`);
    assert.equal(prodDispatched, true, 'Produsen PO dispatch status must persist after reload');

    // Verify PO-2026-0001 detail modal shows eta_time & #poPrintSjBtn -> prints Surat Jalan Resmi
    await prodPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const targetRow = rows.find(r => r.innerText.includes('PO-2026-0001'));
      targetRow.querySelector('.btn-open-po-detail').click();
    })()`);
    await waitForSelector(prodPage, '#poPrintSjBtn');
    const sjPrintAudit = await prodPage.evalJs(`(function() {
      window.__sjPrintCalled = false;
      window.print = function() { window.__sjPrintCalled = true; };
      const modalText = document.getElementById('modalHost')?.innerText || '';
      document.getElementById('poPrintSjBtn').click();
      return {
        modalText,
        printed: window.__sjPrintCalled,
        lastSj: window.__lastPrintedSuratJalan,
        printActive: document.getElementById('printDocumentContainer')?.classList.contains('print-active'),
        printText: document.getElementById('printDocumentContainer')?.innerText || ''
      };
    })()`);
    assert.ok(sjPrintAudit.modalText.includes('14:30'), 'Dispatched PO modal must display eta_time');
    assert.equal(sjPrintAudit.printed, true, '#poPrintSjBtn must invoke window.print()');
    assert.ok(sjPrintAudit.lastSj && sjPrintAudit.lastSj.startsWith('SJ-'), `Expected window.__lastPrintedSuratJalan, got: ${sjPrintAudit.lastSj}`);
    assert.equal(sjPrintAudit.printActive, true, '#printDocumentContainer must have .print-active for Surat Jalan');
    assert.ok(sjPrintAudit.printText.includes('SURAT JALAN PENGIRIMAN VAKSIN RESMI'));
    assert.ok(sjPrintAudit.printText.includes('14:30'));
    scanBannedText(sjPrintAudit.printText, 'suratJalanPrint');
    await prodPage.evalJs(`document.getElementById('poDetailCloseBtn')?.click()`);
    await sleep(200);

    // 3D. Gudang Surabaya sees incoming capacity banner, checks Status Pengiriman Surat Jalan, receives PO-2026-0001 + packs & dispatches an approved order
    const gudangPage = await cdp.openContextPage(frontendUrl);
    await gudangPage.setViewport(1280, 800);
    await loginPage(gudangPage, 'gudang.surabaya@farmasi.id');
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await waitForSelector(gudangPage, '#gudangIncomingCapacityBanner');
    const gudangBannerAudit = await gudangPage.evalJs(`document.getElementById('gudangIncomingCapacityBanner')?.innerText || ''`);
    assert.ok(gudangBannerAudit.includes('kapasitas terpesan'), `Expected reserved capacity banner for gudang, got: ${gudangBannerAudit}`);
    scanBannedText(gudangBannerAudit, 'gudangIncomingCapacityBanner');

    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await waitForSelector(gudangPage, 'tbody tr .btn-ship-detail');
    await gudangPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const sjRow = rows.find((r) => r.innerText.includes('14:30 WIB')) || rows[0];
      sjRow.querySelector('.btn-ship-detail').click();
    })()`);
    await waitForSelector(gudangPage, '#shipDetPrintSjBtn');
    const shipSjAudit = await gudangPage.evalJs(`(function() {
      window.__shipSjPrint = false;
      window.print = function() { window.__shipSjPrint = true; };
      const modalText = document.getElementById('modalHost')?.innerText || '';
      document.getElementById('shipDetPrintSjBtn').click();
      return {
        modalText,
        printed: window.__shipSjPrint,
        lastSj: window.__lastPrintedSuratJalan
      };
    })()`);
    assert.ok(shipSjAudit.modalText.includes('14:30 WIB'), 'Shipment detail modal must display eta_time WIB');
    assert.equal(shipSjAudit.printed, true, '#shipDetPrintSjBtn must invoke window.print()');
    assert.ok(shipSjAudit.lastSj, 'window.__lastPrintedSuratJalan must be set from shipment modal');
    scanBannedText(shipSjAudit.modalText, 'shipmentDetailModal');
    await gudangPage.evalJs(`document.getElementById('shipDetCloseBtn')?.click()`);
    await sleep(200);

    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await waitForSelector(gudangPage, '.btn-receive-po');
    await gudangPage.evalJs(`(function() {
      window.print = function() { window.__gudangPrintCalled = true; };
      document.querySelector('.btn-receive-po').click();
    })()`);
    await waitForSelector(gudangPage, '#recPoSubmitBtn');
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
    await waitForSelector(gudangPage, 'tbody tr');
    const shipVisible = await gudangPage.evalJs(`document.body.innerText.includes('Sedang Dikirim')`);
    assert.equal(shipVisible, true, 'Gudang packed & dispatched shipment must appear in Status Pengiriman');

    // 3E. Puskesmas BAST Modal (Normal print + Temperature Monitor SVG Chart + Suhu Bermasalah -> 1-click Replacement)
    await pkmPage.reload();
    await waitForSelector(pkmPage, '[data-order-tab="track"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(pkmPage, '.btn-track-bast');
    await pkmPage.evalJs(`(function() {
      window.__printInvoked = false;
      window.print = function() { window.__printInvoked = true; };
      document.querySelector('.btn-track-bast').click();
    })()`);
    await waitForSelector(pkmPage, '#bastConfirmBtn');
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

    // 3E-PBI16. Puskesmas Daily Usage & Wastage Recording + Stock Dashboard Sync
    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="view-stok"]').click()`);
    await waitForSelector(pkmPage, '#view-stok .stock-metrics-grid');
    const stockBeforeUsage = await pkmPage.evalJs(`document.querySelector('.stock-location-summary')?.innerText || ''`);
    const matchBefore = stockBeforeUsage.match(/([\d.]+)\s+dosis tercatat/);
    assert.ok(matchBefore, `Expected received doses on Puskesmas stock dashboard, got: ${stockBeforeUsage}`);
    const dosesBeforeUsage = Number(matchBefore[1].replace(/\./g, ''));
    assert.ok(dosesBeforeUsage >= 20, `Expected at least 20 received doses before usage, got ${dosesBeforeUsage}`);

    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="facility-usage"]').click()`);
    await waitForSelector(pkmPage, '#facilityUsageForm');
    const highWastagePreview = await pkmPage.evalJs(`(function() {
      const batchSel = document.getElementById('usageBatch');
      const opt = Array.from(batchSel.options).find((o) => o.value);
      batchSel.value = opt.value;
      batchSel.dispatchEvent(new Event('change'));
      const adm = document.getElementById('administeredDoses');
      const wst = document.getElementById('wastedDoses');
      adm.value = '8';
      adm.dispatchEvent(new Event('input'));
      wst.value = '2';
      wst.dispatchEvent(new Event('input'));
      return {
        rate: document.getElementById('wastageRate').innerText,
        warningHidden: document.getElementById('wastageWarning').classList.contains('hidden'),
        reasonHidden: document.getElementById('wastageReasonGroup').classList.contains('hidden')
      };
    })()`);
    assert.equal(highWastagePreview.rate, '20.00%');
    assert.equal(highWastagePreview.warningHidden, false, 'Wastage > 10% must show soft warning');
    assert.equal(highWastagePreview.reasonHidden, false, 'Wastage > 0 must require wastage reason');

    await pkmPage.evalJs(`(function() {
      document.getElementById('wastageReason').value = 'vial_pecah';
      document.getElementById('saveFacilityUsageBtn').click();
    })()`);
    await waitForSelector(pkmPage, '[data-edit-batch]');

    await pkmPage.evalJs(`(function() {
      document.querySelector('[data-edit-batch]').click();
      const adm = document.getElementById('administeredDoses');
      adm.value = '18';
      adm.dispatchEvent(new Event('input'));
      document.getElementById('saveFacilityUsageBtn').click();
    })()`);
    await sleep(600);
    const updatedUsageCheck = await pkmPage.evalJs(`({
      rowCount: document.querySelectorAll('.data-table tbody tr').length,
      tableText: document.querySelector('.data-table tbody')?.innerText || ''
    })`);
    assert.equal(updatedUsageCheck.rowCount, 1, 'Updating same batch + date must replace without duplicate row');
    assert.ok(updatedUsageCheck.tableText.includes('10.00%'), `Expected updated 10.00% rate, got: ${updatedUsageCheck.tableText}`);

    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="view-stok"]').click()`);
    await waitForSelector(pkmPage, '#view-stok .stock-metrics-grid');
    const stockAfterUsage = await pkmPage.evalJs(`document.querySelector('.stock-location-summary')?.innerText || ''`);
    const matchAfter = stockAfterUsage.match(/([\d.]+)\s+dosis tercatat/);
    assert.ok(matchAfter, `Expected updated doses on Puskesmas stock dashboard, got: ${stockAfterUsage}`);
    const dosesAfterUsage = Number(matchAfter[1].replace(/\./g, ''));
    assert.equal(dosesAfterUsage, dosesBeforeUsage - 20, 'Dashboard Stok must sync with recorded PBI 16 usage');

    // Test Puskesmas Kepanjen BAST with suhu_bermasalah -> quarantine + 1-click replacement order
    const kpjPage = await cdp.openContextPage(frontendUrl);
    await kpjPage.setViewport(1280, 800);
    await loginPage(kpjPage, 'puskesmas.kepanjen@malang.go.id');
    await waitForSelector(kpjPage, '[data-order-tab="track"]');
    await kpjPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(kpjPage, '.btn-track-bast');
    await kpjPage.evalJs(`(function() {
      window.print = function() {};
      document.querySelector('.btn-track-bast').click();
    })()`);
    await waitForSelector(kpjPage, '#bastArrivalTemp');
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

    // 3F. Temperature Monitor Box History Modal & SVG Chart + Direct Pack Compat Banner + Batch Quarantine Resolution UI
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
    await gudangPage.evalJs(`document.getElementById('boxHistCloseBtn')?.click()`);
    await sleep(200);

    // Check openCreateBoxModal + openDirectPackBoxModal live compatibility banner (#dpCompatBanner) & #dpSaveBtn pack persistence
    await gudangPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="inventory"]').click()`);
    await waitForSelector(gudangPage, '#openNewBoxModalBtn');
    await gudangPage.evalJs(`document.getElementById('openNewBoxModalBtn').click()`);
    await waitForSelector(gudangPage, '#newBoxSaveBtn');
    const dpTestBoxCode = `BOX-SBY-DP-${Date.now().toString().slice(-3)}`;
    await gudangPage.evalJs(`(function() {
      document.getElementById('newBoxCode').value = ${JSON.stringify(dpTestBoxCode)};
      document.getElementById('newBoxLabel').value = 'Kotak Uji Kemas Langsung';
      document.getElementById('newBoxSaveBtn').click();
    })()`);
    await sleep(600);

    await waitForSelector(gudangPage, '[data-inv-tab="boxes"]');
    await gudangPage.evalJs(`document.querySelector('[data-inv-tab="boxes"]').click()`);
    await waitForSelector(gudangPage, '.btn-pack-box-direct');
    await gudangPage.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.cold-box-card'));
      const emptyCard = cards.find(c => c.innerText.includes(${JSON.stringify(dpTestBoxCode)})) || cards.find(c => c.innerText.includes('BOX-SBY-04')) || cards[0];
      emptyCard.querySelector('.btn-pack-box-direct').click();
    })()`);
    await waitForSelector(gudangPage, '#dpCompatBanner');
    const dpCompatText = await gudangPage.evalJs(`(function() {
      const checks = Array.from(document.querySelectorAll('.direct-pack-check'));
      const bcgChk = checks.find(el => el.closest('tr').innerText.includes('Vaksin BCG'));
      const pfzChk = checks.find(el => el.closest('tr').innerText.includes('Comirnaty'));
      if (bcgChk && pfzChk) {
        bcgChk.checked = true;
        bcgChk.dispatchEvent(new Event('change'));
        pfzChk.checked = true;
        pfzChk.dispatchEvent(new Event('change'));
      }
      return {
        cls: document.getElementById('dpCompatBanner')?.className || '',
        text: document.getElementById('dpCompatBanner')?.innerText || '',
        saveDisabled: Boolean(document.getElementById('dpSaveBtn')?.disabled),
        modalText: document.getElementById('modalHost')?.innerText || ''
      };
    })()`);
    assert.ok(dpCompatText.cls.includes('danger'), `Direct pack compat banner must warn on mixed-temp selection: ${dpCompatText.cls}`);
    assert.equal(dpCompatText.saveDisabled, true, '#dpSaveBtn must be disabled during temperature compatibility conflict');
    scanBannedText(dpCompatText.modalText, 'openDirectPackBoxModal');
    // Uncheck Comirnaty, confirm #dpCompatBanner turns green ('sukses'), and submit via #dpSaveBtn (verifying in-flight disable & persistence)
    const dpSaveState = await gudangPage.evalJs(`(function() {
      const checks = Array.from(document.querySelectorAll('.direct-pack-check'));
      const pfzChk = checks.find(el => el.closest('tr').innerText.includes('Comirnaty'));
      if (pfzChk) {
        pfzChk.checked = false;
        pfzChk.dispatchEvent(new Event('change'));
      }
      const okCls = document.getElementById('dpCompatBanner')?.className || '';
      const btn = document.getElementById('dpSaveBtn');
      btn.click();
      return { okCls, disabledInFlight: btn.disabled };
    })()`);
    assert.ok(dpSaveState.okCls.includes('sukses'), `Direct pack compat banner must turn sukses for compatible BCG, got: ${dpSaveState.okCls}`);
    assert.equal(dpSaveState.disabledInFlight, true, '#dpSaveBtn must disable while request is in flight');
    await sleep(600);
    const dpPackedCard = await gudangPage.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('.cold-box-card'));
      const c = cards.find(x => x.innerText.includes(${JSON.stringify(dpTestBoxCode)}));
      return c ? c.innerText : '';
    })()`);
    assert.ok(dpPackedCard.includes('Vaksin BCG'), `Direct packed box ${dpTestBoxCode} must show Vaksin BCG, got: ${dpPackedCard}`);

    // Resolve quarantined batch LOT-QUAR-SBY-01 (dispose -> 'Dimusnahkan') AND verify restore flow on a second quarantined batch
    const restoreBatchCode = `LOT-REST-UI-${Date.now().toString().slice(-4)}`;
    db.prepare(`
      INSERT INTO batches (
        batch_code, vaccine_id, manufacturer_id, warehouse_id, region_id,
        source_po_id, initial_quantity, available_quantity, reserved_quantity,
        expiry_date, arrival_temp_c, storage_location, status
      ) VALUES (?, 1, 1, 1, 2, NULL, 300, 300, 0, '2027-08-01', 9.5, 'Area Karantina — Lemari Uji Pulih', 'terkarantina')
    `).run(restoreBatchCode);

    await gudangPage.evalJs(`document.querySelector('[data-inv-tab="stock"]').click()`);
    await waitForSelector(gudangPage, '.btn-resolve-batch-quar');
    // Search-filter check on inventory.js Daftar Stok Vaksin by localized batch status 'Terkarantina'
    const invTotalRowsBefore = await gudangPage.evalJs(`document.querySelectorAll('#viewContainer tbody tr').length`);
    await gudangPage.evalJs(`(function() {
      const inp = document.getElementById('globalSearchInput');
      inp.value = 'Terkarantina';
      inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(450);
    const invSearchCheck = await gudangPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText);
      const inp = document.getElementById('globalSearchInput');
      inp.value = '';
      inp.dispatchEvent(new Event('input'));
      return { count: rows.length, rows };
    })()`);
    assert.ok(invSearchCheck.count >= 2 && invSearchCheck.count < invTotalRowsBefore, `Expected Terkarantina filter to narrow rows (${invSearchCheck.count} vs ${invTotalRowsBefore})`);
    assert.ok(invSearchCheck.rows.every((t) => t.includes('Terkarantina')), `Every filtered row must have Terkarantina status: ${JSON.stringify(invSearchCheck.rows)}`);
    assert.ok(invSearchCheck.rows.some((t) => t.includes('LOT-QUAR-SBY-01')), 'LOT-QUAR-SBY-01 must match Terkarantina search');
    await sleep(450);
    await waitForSelector(gudangPage, '.btn-resolve-batch-quar');
    await gudangPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const restRow = rows.find(r => r.innerText.includes(${JSON.stringify(restoreBatchCode)}));
      restRow.querySelector('.btn-resolve-batch-quar').click();
    })()`);
    await waitForSelector(gudangPage, '#resBatchAction');
    const restoreModalCheck = await gudangPage.evalJs(`(function() {
      const sel = document.getElementById('resBatchAction');
      sel.value = 'restore';
      sel.dispatchEvent(new Event('change'));
      const locWrapVisible = !document.getElementById('resBatchLocWrap').classList.contains('hidden');
      const locInput = document.getElementById('resBatchLocation');
      const defaultLoc = locInput.value;
      locInput.value = 'Lemari Pulih UI';
      document.getElementById('resBatchNotes').value = 'Lulus pemeriksaan mutu';
      document.getElementById('resBatchSubmitBtn').click();
      return { locWrapVisible, defaultLoc };
    })()`);
    assert.equal(restoreModalCheck.locWrapVisible, true, '#resBatchLocWrap must become visible when action is restore');
    assert.equal(restoreModalCheck.defaultLoc, 'Lemari Uji Pulih', 'Default restore location must strip Area Karantina prefix');
    await sleep(600);

    await gudangPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const quarRow = rows.find(r => r.innerText.includes('LOT-QUAR-SBY-01'));
      quarRow.querySelector('.btn-resolve-batch-quar').click();
    })()`);
    await waitForSelector(gudangPage, '#resBatchSubmitBtn');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await gudangPage.setViewport(w, h);
      const qm = await gudangPage.evalJs(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, t: document.getElementById('modalHost').innerText })`);
      assert.ok(qm.sw <= qm.iw, `Batch quarantine modal overflow at ${w}x${h}`);
      scanBannedText(qm.t, `batchQuarModal:${w}`);
    }
    await gudangPage.evalJs(`(function() {
      document.getElementById('resBatchAction').value = 'dispose';
      document.getElementById('resBatchNotes').value = 'Dimusnahkan saat audit UI';
      document.getElementById('resBatchSubmitBtn').click();
    })()`);
    await sleep(700);
    await gudangPage.reload();
    await gudangPage.evalJs(`document.querySelector('[data-inv-tab="stock"]').click()`);
    await sleep(400);
    const batchResolutionTexts = await gudangPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const d = rows.find(x => x.innerText.includes('LOT-QUAR-SBY-01'));
      const r = rows.find(x => x.innerText.includes(${JSON.stringify(restoreBatchCode)}));
      return {
        disposed: d ? d.innerText : '',
        restored: r ? r.innerText : ''
      };
    })()`);
    assert.ok(batchResolutionTexts.disposed.includes('Dimusnahkan'), `LOT-QUAR-SBY-01 must persist status Dimusnahkan after reload, got: ${batchResolutionTexts.disposed}`);
    assert.ok(batchResolutionTexts.restored.includes('Siap Dipakai') && batchResolutionTexts.restored.includes('Lemari Pulih UI'), `Restored batch must persist Siap Dipakai at Lemari Pulih UI after reload, got: ${batchResolutionTexts.restored}`);

    // 3G. Registration -> Dinkes Entity-Assigned Approval (with Malang region filtering!) -> New User Login
    const regPage = await cdp.openContextPage(frontendUrl);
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
    // Put BOX-MFG-02 temporarily into bahaya to verify procurement.js excludes bahaya boxes from readyBoxes, then restore it
    const mfgBox2Id = db.prepare("SELECT id FROM cold_boxes WHERE box_code = 'BOX-MFG-02'").get().id;
    await fetch(`${apiBaseUrl}/simulator/boxes/${mfgBox2Id}/temperature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': SIMULATOR_API_KEY },
      body: JSON.stringify({ temperature_c: 14.0, note: 'Tes exclusion bahaya produsen' })
    });

    const prodKfPage = await cdp.openContextPage(frontendUrl);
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
      const mainBoxOpts = Array.from(document.querySelectorAll('#poDispBoxSelect option')).map((o) => o.innerText);
      const itemSelects = Array.from(document.querySelectorAll('.po-disp-item-box'));
      const boxChoices = itemSelects.map((s) => s.value);
      const okBannerCls = document.getElementById('poDispCompatBanner')?.className || '';
      const pfzSel = itemSelects[1] || itemSelects[0];
      const prevVal = pfzSel.value;
      pfzSel.value = '__default__';
      pfzSel.dispatchEvent(new Event('change'));
      const conflictBannerCls = document.getElementById('poDispCompatBanner')?.className || '';
      const conflictBannerText = document.getElementById('poDispCompatBanner')?.innerText || '';
      pfzSel.value = prevVal;
      pfzSel.dispatchEvent(new Event('change'));
      return { modalText, mainBoxOpts, boxChoices, okBannerCls, conflictBannerCls, conflictBannerText };
    })()`);
    assert.equal(kfDispInfo.mainBoxOpts.some((t) => t.includes('BOX-MFG-02')), false, 'Bahaya box BOX-MFG-02 must be excluded from readyBoxes dropdown');
    assert.ok(kfDispInfo.boxChoices.includes('__new_alt__'), 'Mixed-temp PO dispatch must auto-select separate frozen box');
    assert.ok(kfDispInfo.okBannerCls.includes('sukses'), `Expected sukses compatibility banner on split PO boxes, got: ${kfDispInfo.okBannerCls}`);
    assert.ok(kfDispInfo.conflictBannerCls.includes('danger'), `Expected danger compatibility banner when mixing PO items into 1 box, got: ${kfDispInfo.conflictBannerCls}`);
    scanBannedText(kfDispInfo.modalText, 'prodKfDispatchMixedModal');
    // Restore BOX-MFG-02 back to normal 4.2°C for later tests
    await fetch(`${apiBaseUrl}/simulator/boxes/${mfgBox2Id}/temperature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulator-Key': SIMULATOR_API_KEY },
      body: JSON.stringify({ temperature_c: 4.2, note: 'Pulih normal pabrik' })
    });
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

    // Verify Lacak Pesanan Saya preserves historical BAST arrival temp (-20.0°C) even after box reset to standby +4.5°C
    await pkmPage.reload();
    await waitForSelector(pkmPage, '[data-order-tab="track"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await sleep(500);
    const trackHistCheck = await pkmPage.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('#orderTabBody .card'));
      const c = cards.find((x) => x.innerText.includes(${JSON.stringify(mixOrd1)}));
      return c ? c.innerText : '';
    })()`);
    assert.ok(trackHistCheck.includes('Tiba: -20.0°C'), `Lacak Pesanan Saya must preserve historical BAST arrival temp -20.0°C, got: ${trackHistCheck}`);

    // Verify BAST Reprint ("Cetak Bukti") in Status Pengiriman after reload preserves both boxes' temperatures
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

    // Verify openShipmentDetailModal displays s.bast summary + on-screen "Pratinjau & Cetak Bukti" modal
    await pkmPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('tbody tr'));
      const target = rows.find((r) => r.innerText.includes('Selesai Diterima') && r.innerText.includes('-20.0°C'));
      target.querySelector('.btn-ship-detail').click();
    })()`);
    await waitForSelector(pkmPage, '#shipDetPreviewBastBtn');
    const shipDetCheck = await pkmPage.evalJs(`document.getElementById('modalHost').innerText`);
    assert.ok(shipDetCheck.includes('Ringkasan Bukti Serah Terima') && shipDetCheck.includes('-20.0°C'), 'Shipment detail modal must display BAST summary and arrival temps');
    scanBannedText(shipDetCheck, 'shipmentDetailWithBast');
    await pkmPage.evalJs(`document.getElementById('shipDetPreviewBastBtn').click()`);
    await waitForSelector(pkmPage, '#bastPreviewContent');
    for (const [w, h] of [[768, 900], [1280, 800]]) {
      await pkmPage.setViewport(w, h);
      const prevCheck = await pkmPage.evalJs(`({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        t: document.getElementById('modalHost').innerText
      })`);
      assert.ok(prevCheck.t.includes('BUKTI SERAH TERIMA (BAST) VAKSIN') && prevCheck.t.includes('-20.0°C'));
      assert.ok(prevCheck.sw <= prevCheck.iw, `BAST preview modal overflow at ${w}x${h}`);
      scanBannedText(prevCheck.t, `bastPreviewModal:${w}`);
    }
    await pkmPage.evalJs(`document.getElementById('bastPrevCloseBtn').click()`);
    await sleep(200);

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
    await drawSignaturePair(pkmPage, 'sBastReceiverSignature', 'sBastCourierSignature');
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
    await drawSignaturePair(gudangPage, 'sBastReceiverSignature', 'sBastCourierSignature');
    await gudangPage.evalJs(`(function() {
      document.getElementById('sBastLocation').value = 'Lemari Pendingin Status Pengiriman';
      document.getElementById('sBastConfirmBtn').click();
    })()`);
    await sleep(800);
    const factoryShipBastResult = await gudangPage.evalJs(`({
      printed: window.__factoryShipBastPrint,
      lastBast: window.__lastPrintedBast,
      printText: document.getElementById('printBastContainer').innerText,
      signatureImages: Array.from(
        document.querySelectorAll('#printBastContainer img[alt^="Tanda tangan digital"]'),
        (image) => image.getAttribute('src')
      ),
      bodyText: document.body.innerText
    })`);
    assert.equal(factoryShipBastResult.printed, true, 'pabrik_ke_gudang BAST sign via Status Pengiriman must print');
    assert.ok(factoryShipBastResult.printText.includes('-20.0°C'), 'pabrik_ke_gudang BAST print must show -20.0°C');
    assert.ok(factoryShipBastResult.bodyText.includes('Selesai Diterima'));
    const savedFactorySignatures = db
      .prepare('SELECT receiver_signature_data, courier_signature_data FROM bast_records WHERE bast_number = ?')
      .get(factoryShipBastResult.lastBast);
    assert.ok(savedFactorySignatures.receiver_signature_data.startsWith('data:image/png;base64,'));
    assert.ok(savedFactorySignatures.courier_signature_data.startsWith('data:image/png;base64,'));
    assert.equal(factoryShipBastResult.signatureImages.length, 2);
    assert.equal(factoryShipBastResult.signatureImages[0], savedFactorySignatures.courier_signature_data);
    assert.equal(factoryShipBastResult.signatureImages[1], savedFactorySignatures.receiver_signature_data);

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

    // 3I. Global Search Filter Verification across approvals.js, orderVaccines.js, and procurement.js
    async function applyGlobalSearch(page, query) {
      await page.evalJs(`(function() {
        const inp = document.getElementById('globalSearchInput');
        inp.value = ${JSON.stringify(query)};
        inp.dispatchEvent(new Event('input'));
      })()`);
      await sleep(450);
    }

    // 3I-1: approvals.js search by vaccine name ('Comirnaty')
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="approvals"]').click()`);
    await waitForSelector(dinkesPage, '#viewContainer tbody tr .btn-review-order');
    const approvalsUnfiltered = await dinkesPage.evalJs(`document.querySelectorAll('#viewContainer tbody tr').length`);
    await applyGlobalSearch(dinkesPage, 'Comirnaty');
    const approvalsFiltered = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.ok(approvalsFiltered.length >= 2 && approvalsFiltered.length < approvalsUnfiltered, `Approvals search by Comirnaty should narrow rows (${approvalsFiltered.length} vs ${approvalsUnfiltered})`);
    assert.ok(approvalsFiltered.every((t) => t.includes('Comirnaty')), `All filtered approvals rows must match Comirnaty: ${JSON.stringify(approvalsFiltered)}`);
    await applyGlobalSearch(dinkesPage, '');

    // 3I-2: procurement.js search by localized PO status ('Sudah Diterima Gudang') + box code / BAST / Surat Jalan
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="procurement"]').click()`);
    await waitForSelector(dinkesPage, '#viewContainer tbody tr .btn-open-po-detail');
    const procUnfilteredInfo = await dinkesPage.evalJs(`(function() {
      const rows = Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText);
      const recvRow = rows.find((t) => t.includes('Sudah Diterima Gudang') && t.includes('BAST-')) || '';
      const bastMatch = recvRow.match(/BAST-\\d{4}-\\d{4}/);
      return { total: rows.length, bastNum: bastMatch ? bastMatch[0] : '' };
    })()`);
    assert.ok(procUnfilteredInfo.bastNum, 'Expected a received PO row displaying BAST number');
    await applyGlobalSearch(dinkesPage, 'Sudah Diterima Gudang');
    const procByStatus = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.ok(procByStatus.length >= 1 && procByStatus.length < procUnfilteredInfo.total, `Procurement status search should narrow rows (${procByStatus.length} vs ${procUnfilteredInfo.total})`);
    assert.ok(procByStatus.every((t) => t.includes('Sudah Diterima Gudang')), `All filtered PO rows must have Sudah Diterima Gudang: ${JSON.stringify(procByStatus)}`);
    await applyGlobalSearch(dinkesPage, procUnfilteredInfo.bastNum);
    const procByBast = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.equal(procByBast.length, 1, `Procurement search by BAST ${procUnfilteredInfo.bastNum} should isolate 1 row`);
    assert.ok(procByBast[0].includes(procUnfilteredInfo.bastNum));
    await applyGlobalSearch(dinkesPage, 'BOX-MFG-01');
    const procByBox = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.ok(procByBox.length >= 1 && procByBox.length < procUnfilteredInfo.total, `Procurement search by BOX-MFG-01 should narrow rows (${procByBox.length} vs ${procUnfilteredInfo.total})`);
    assert.ok(procByBox.some((t) => t.includes('PO-2026-0001')), `PO-2026-0001 dispatched via BOX-MFG-01 must match BOX-MFG-01 search, got: ${JSON.stringify(procByBox)}`);
    await applyGlobalSearch(dinkesPage, '');

    // 3I-3: orderVaccines.js search in catalog AND Lacak Pesanan Saya (localized status, box code, BAST number)
    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="order"]').click()`);
    await waitForSelector(pkmPage, '[data-order-tab="catalog"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="catalog"]').click()`);
    await waitForSelector(pkmPage, '.vaccine-card');
    const catTotal = await pkmPage.evalJs(`document.querySelectorAll('.vaccine-card').length`);
    await applyGlobalSearch(pkmPage, 'Comirnaty');
    const catFiltered = await pkmPage.evalJs(`Array.from(document.querySelectorAll('.vaccine-card')).map((c) => c.innerText)`);
    assert.equal(catFiltered.length, 1);
    assert.ok(catFiltered[0].includes('Comirnaty') && catTotal > 1);
    await applyGlobalSearch(pkmPage, '');

    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(pkmPage, '#orderTabBody .card');
    const trackMeta = await pkmPage.evalJs(`(function() {
      const cards = Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText);
      const target = cards.find((t) => t.includes(${JSON.stringify(mixOrd1)})) || '';
      const boxMatch = target.match(/BOX-[A-Z0-9-]+/);
      const bastMatch = target.match(/BAST-\\d{4}-\\d{4}/);
      return { total: cards.length, boxCode: boxMatch ? boxMatch[0] : '', bastNum: bastMatch ? bastMatch[0] : '' };
    })()`);
    assert.ok(trackMeta.boxCode && trackMeta.bastNum, `Expected mixOrd1 card to contain boxCode & bastNum, got: ${JSON.stringify(trackMeta)}`);

    await applyGlobalSearch(pkmPage, 'Selesai Diterima');
    const trackByStatus = await pkmPage.evalJs(`Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText)`);
    assert.ok(trackByStatus.length >= 1 && trackByStatus.length < trackMeta.total, `Track status search should exclude quarantined/pending orders (${trackByStatus.length} vs ${trackMeta.total})`);
    assert.ok(trackByStatus.every((t) => t.includes('Selesai Diterima')));
    assert.ok(trackByStatus.some((t) => t.includes(mixOrd1)));

    await applyGlobalSearch(pkmPage, trackMeta.boxCode);
    const trackByBox = await pkmPage.evalJs(`Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText)`);
    assert.ok(
      trackByBox.length >= 1 &&
        trackByBox.every((t) => t.includes(trackMeta.boxCode)) &&
        trackByBox.some((t) => t.includes(mixOrd1)),
      `Track search by box ${trackMeta.boxCode} must isolate matching orders`
    );

    await applyGlobalSearch(pkmPage, trackMeta.bastNum);
    const trackByBast = await pkmPage.evalJs(`Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText)`);
    assert.equal(trackByBast.length, 1);
    assert.ok(trackByBast[0].includes(mixOrd1) && trackByBast[0].includes(trackMeta.bastNum));
    await applyGlobalSearch(pkmPage, '');

    // 3J. PBI 11 e-Requisition form -> persisted request, live Dinkes table/KPI, and review details
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="approvals"]').click()`);
    await waitForSelector(dinkesPage, '#viewContainer .stats-grid .stat-value');
    const pendingBeforePbi11 = await dinkesPage.evalJs(
      `Number(document.querySelector('#viewContainer .stats-grid .stat-value').innerText)`
    );

    await pkmPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="order"]').click()`);
    await waitForSelector(pkmPage, '#openRequisitionModalBtn');
    await pkmPage.evalJs(`document.getElementById('openRequisitionModalBtn').click()`);
    await waitForSelector(pkmPage, '#requisitionForm');
    const formDefaults = await pkmPage.evalJs(`({
      facility: document.getElementById('requisitionFacilityName').value,
      officer: document.getElementById('requisitionOfficerName').value,
      phone: document.getElementById('requisitionPhone').value,
      warehouse: document.getElementById('requisitionWarehouse').value
    })`);
    assert.ok(formDefaults.facility.includes('Wonokromo'));
    assert.ok(formDefaults.officer.length > 0);
    assert.ok(formDefaults.phone.length > 0, 'Facility contact phone should be prefilled');
    assert.equal(formDefaults.warehouse, '1', 'Puskesmas should default to its regional supplier warehouse');
    for (const [width, height] of [[768, 900], [1280, 800]]) {
      await pkmPage.setViewport(width, height);
      const modalViewport = await pkmPage.evalJs(
        `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`
      );
      assert.ok(
        modalViewport.scrollWidth <= modalViewport.innerWidth,
        `PBI 11 modal should not overflow at ${width}px`
      );
    }
    await pkmPage.setViewport(1280, 800);

    await pkmPage.evalJs(`document.getElementById('addRequisitionItemBtn').click()`);
    const addedItemCount = await pkmPage.evalJs(
      `document.querySelectorAll('#requisitionItemsBody tr').length`
    );
    assert.equal(addedItemCount, 2, 'Tambah Vaksin should append a request row');
    await pkmPage.evalJs(`document.querySelectorAll('.requisition-remove-row')[1].click()`);
    assert.equal(
      await pkmPage.evalJs(`document.querySelectorAll('#requisitionItemsBody tr').length`),
      1,
      'Removing an additional row should leave the first row intact'
    );
    await pkmPage.evalJs(`document.querySelector('.requisition-remove-row').click()`);
    assert.equal(
      await pkmPage.evalJs(`document.querySelectorAll('#requisitionItemsBody tr').length`),
      0,
      'The final item row should also be removable'
    );
    await pkmPage.evalJs(`document.getElementById('requisitionForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))`);
    const emptyItemsGuard = await pkmPage.evalJs(
      `document.getElementById('requisitionFormError').innerText`
    );
    assert.ok(emptyItemsGuard.includes('minimal satu jenis vaksin'));
    await pkmPage.evalJs(`document.getElementById('addRequisitionItemBtn').click()`);

    const pbi11NeededDate = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await pkmPage.evalJs(`(function() {
      document.getElementById('requisitionOfficerName').value = 'Petugas Uji PBI 11';
      document.getElementById('requisitionNeededDate').value = ${JSON.stringify(pbi11NeededDate)};
      const row = document.querySelector('#requisitionItemsBody tr');
      row.querySelector('.requisition-vaccine').value = '1';
      row.querySelector('.requisition-physical-stock').value = '35';
      row.querySelector('.requisition-dose').value = '0';
      row.querySelector('.requisition-reason').value = 'Stok Menipis';
      document.getElementById('requisitionForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    const zeroDoseGuard = await pkmPage.evalJs(`({
      open: !document.getElementById('modalHost').classList.contains('hidden'),
      error: document.getElementById('requisitionFormError').innerText
    })`);
    assert.equal(zeroDoseGuard.open, true, 'Zero-dose request must keep the modal open');
    assert.ok(zeroDoseGuard.error.includes('dosis lebih dari 0'));

    await pkmPage.evalJs(`(function() {
      document.querySelector('.requisition-dose').value = '300';
      document.querySelector('.requisition-physical-stock').value = '';
      document.getElementById('requisitionForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    const emptyStockGuard = await pkmPage.evalJs(`({
      open: !document.getElementById('modalHost').classList.contains('hidden'),
      error: document.getElementById('requisitionFormError').innerText
    })`);
    assert.equal(emptyStockGuard.open, true, 'Empty physical stock must keep the modal open');
    assert.ok(emptyStockGuard.error.includes('stok fisik 0 atau lebih'));

    await pkmPage.evalJs(`(function() {
      document.querySelector('.requisition-physical-stock').value = '35';
      document.getElementById('requisitionForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    await waitForSelector(pkmPage, '#orderTabBody .card');
    await sleep(400);

    const pbi11Order = db.prepare(`
      SELECT r.order_number, r.requester_name, r.requester_phone, r.needed_date,
             r.warehouse_id, r.status, ri.requested_doses, ri.physical_stock_doses, ri.need_reason
      FROM requisitions r
      JOIN requisition_items ri ON ri.requisition_id = r.id
      WHERE r.requester_name = 'Petugas Uji PBI 11'
      ORDER BY r.id DESC
      LIMIT 1
    `).get();
    assert.ok(pbi11Order, 'Valid PBI 11 modal submission must persist to the database');
    assert.equal(pbi11Order.needed_date, pbi11NeededDate);
    assert.equal(pbi11Order.warehouse_id, 1);
    assert.equal(pbi11Order.requested_doses, 300);
    assert.equal(pbi11Order.physical_stock_doses, 35);
    assert.equal(pbi11Order.need_reason, 'Stok Menipis');
    assert.equal(pbi11Order.status, 'menunggu_persetujuan');

    const pbi11TrackCard = await pkmPage.evalJs(`(function() {
      const card = Array.from(document.querySelectorAll('#orderTabBody .card'))
        .find((el) => el.innerText.includes(${JSON.stringify(pbi11Order.order_number)}));
      return card ? card.innerText : '';
    })()`);
    assert.ok(pbi11TrackCard.includes('Menunggu Persetujuan'));
    assert.ok(pbi11TrackCard.includes('Stok Menipis'));
    assert.ok(pbi11TrackCard.includes('35 dosis'));
    assert.ok(pbi11TrackCard.includes('Diharapkan tiba:'));
    await pkmPage.reload();
    await waitForSelector(pkmPage, '[data-order-tab="track"]');
    await pkmPage.evalJs(`document.querySelector('[data-order-tab="track"]').click()`);
    await waitForSelector(pkmPage, '#orderTabBody .card');
    const pbi11PersistedCard = await pkmPage.evalJs(`(function() {
      const card = Array.from(document.querySelectorAll('#orderTabBody .card'))
        .find((el) => el.innerText.includes(${JSON.stringify(pbi11Order.order_number)}));
      return card ? card.innerText : '';
    })()`);
    assert.ok(pbi11PersistedCard.includes('Stok Menipis'));
    assert.ok(pbi11PersistedCard.includes('35 dosis'));

    // PBI 11 global search filter on Puskesmas Track tab (by requester_name and need_reason)
    const trackBeforePbi11Search = await pkmPage.evalJs(`document.querySelectorAll('#orderTabBody .card').length`);
    await applyGlobalSearch(pkmPage, 'Petugas Uji PBI 11');
    const trackByRequester = await pkmPage.evalJs(`Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText)`);
    assert.ok(trackByRequester.length >= 1 && trackByRequester.length < trackBeforePbi11Search);
    assert.ok(trackByRequester.every((t) => t.includes('Petugas Uji PBI 11')));
    assert.ok(trackByRequester.some((t) => t.includes(pbi11Order.order_number)));

    await applyGlobalSearch(pkmPage, 'Stok Menipis');
    const trackByReason = await pkmPage.evalJs(`Array.from(document.querySelectorAll('#orderTabBody .card')).map((c) => c.innerText)`);
    assert.ok(trackByReason.length >= 1 && trackByReason.length < trackBeforePbi11Search);
    assert.ok(trackByReason.every((t) => t.includes('Stok Menipis')));
    assert.ok(trackByReason.some((t) => t.includes(pbi11Order.order_number)));
    await applyGlobalSearch(pkmPage, '');

    let pbi11DinkesRow = { text: '', pending: pendingBeforePbi11 };
    for (let attempt = 0; attempt < 20; attempt++) {
      pbi11DinkesRow = await dinkesPage.evalJs(`(function() {
        const row = Array.from(document.querySelectorAll('#viewContainer tbody tr'))
          .find((el) => el.innerText.includes(${JSON.stringify(pbi11Order.order_number)}));
        return {
          text: row ? row.innerText : '',
          pending: Number(document.querySelector('#viewContainer .stats-grid .stat-value').innerText)
        };
      })()`);
      if (pbi11DinkesRow.text) break;
      await sleep(150);
    }
    assert.ok(pbi11DinkesRow.text.includes('Petugas Uji PBI 11'));
    assert.ok(pbi11DinkesRow.text.includes('Stok Menipis'));
    assert.ok(pbi11DinkesRow.text.includes('35 dosis'));
    assert.ok(pbi11DinkesRow.text.includes('Dibutuhkan:'));
    assert.equal(pbi11DinkesRow.pending, pendingBeforePbi11 + 1, 'Dinkes pending KPI should update after a new form submission');
    await dinkesPage.evalJs(`(function() {
      const row = Array.from(document.querySelectorAll('#viewContainer tbody tr'))
        .find((el) => el.innerText.includes(${JSON.stringify(pbi11Order.order_number)}));
      row.querySelector('.btn-review-order').click();
    })()`);
    await waitForSelector(dinkesPage, '#modalApproveOrderBtn');
    const pbi11ReviewDetails = await dinkesPage.evalJs(`document.getElementById('modalHost').innerText`);
    assert.ok(pbi11ReviewDetails.includes('Petugas Uji PBI 11'));
    assert.ok(pbi11ReviewDetails.includes(pbi11Order.requester_phone));
    assert.ok(pbi11ReviewDetails.includes('Stok Menipis'));
    assert.ok(pbi11ReviewDetails.includes('35 dosis'));
    assert.ok(pbi11ReviewDetails.includes('Tanggal Kebutuhan:'));
    await dinkesPage.evalJs(`document.getElementById('modalCloseBtn').click()`);
    // PBI 11 global search filter on Dinkes approvals view (by requester_name and need_reason)
    const approvalsBeforePbi11Search = await dinkesPage.evalJs(`document.querySelectorAll('#viewContainer tbody tr').length`);
    await applyGlobalSearch(dinkesPage, 'Petugas Uji PBI 11');
    const approvalsByRequester = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.ok(approvalsByRequester.length >= 1 && approvalsByRequester.length < approvalsBeforePbi11Search);
    assert.ok(approvalsByRequester.every((t) => t.includes('Petugas Uji PBI 11')));
    assert.ok(approvalsByRequester.some((t) => t.includes(pbi11Order.order_number)));

    await applyGlobalSearch(dinkesPage, 'Stok Menipis');
    const approvalsByReason = await dinkesPage.evalJs(`Array.from(document.querySelectorAll('#viewContainer tbody tr')).map((r) => r.innerText)`);
    assert.ok(approvalsByReason.length >= 1 && approvalsByReason.length < approvalsBeforePbi11Search);
    assert.ok(approvalsByReason.every((t) => t.includes('Stok Menipis')));
    assert.ok(approvalsByReason.some((t) => t.includes(pbi11Order.order_number)));
    await applyGlobalSearch(dinkesPage, '');

    // 3J. PBI 13 (PPLBC-13): Dinkes Delivery Scheduling, Fleet Assignment, Multi-Drop Route & Cooling Durability
    await dinkesPage.evalJs(`document.querySelector('#sidebarNav .nav-item[data-view="shipments"]').click()`);
    await waitForSelector(dinkesPage, '#openScheduleModalBtn');
    await dinkesPage.evalJs(`document.getElementById('openScheduleModalBtn').click()`);
    await waitForSelector(dinkesPage, '#shipmentScheduleForm');

    const modalScheduleText = await dinkesPage.evalJs(`document.getElementById('modalHost').innerText`);
    scanBannedText(modalScheduleText, 'shipmentScheduleModal');

    // Add second drop-off stop & test cooling durability exceeds guard
    await dinkesPage.evalJs(`document.getElementById('schedAddStopBtn').click()`);
    await sleep(150);
    const stopCountAfterAdd = await dinkesPage.evalJs(`document.querySelectorAll('.stop-builder-row').length`);
    assert.equal(stopCountAfterAdd, 2, 'Adding a drop-off stop should render 2 route stop rows');

    await dinkesPage.evalJs(`(function() {
      const ch = document.getElementById('schedCoolingHours');
      ch.value = '1';
      ch.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    const coolingExceedState = await dinkesPage.evalJs(`({
      disabled: document.getElementById('schedSubmitBtn').disabled,
      boxText: document.getElementById('schedRetentionBox').innerText
    })`);
    assert.equal(coolingExceedState.disabled, true, 'Submit button must disable when travel duration exceeds cooling durability');
    assert.ok(coolingExceedState.boxText.includes('Melebihi Batas Pendingin'));

    await dinkesPage.evalJs(`(function() {
      const ch = document.getElementById('schedCoolingHours');
      ch.value = '24';
      ch.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('schedNotes').value = 'Jadwal uji rute dua puskesmas';
      document.getElementById('schedSubmitBtn').click();
    })()`);
    await sleep(700);

    const shipsAfterSchedule = await dinkesPage.evalJs(`document.getElementById('viewContainer').innerText`);
    scanBannedText(shipsAfterSchedule, 'shipmentsAfterSchedule');
    assert.ok(shipsAfterSchedule.includes('Aman Sebelum Habis'));
    assert.ok(shipsAfterSchedule.includes('Menunggu pengemasan gudang'));
    assert.ok(shipsAfterSchedule.includes('Truk Pendingin Box 01') || shipsAfterSchedule.includes('L 8821 AB'));

    await dinkesPage.reload();
    await waitForSelector(dinkesPage, '#openScheduleModalBtn');
    await dinkesPage.evalJs(`document.querySelector('.btn-ship-detail').click()`);
    await waitForSelector(dinkesPage, '#shipDetDispatchDocBtn');
    const detailScheduleText = await dinkesPage.evalJs(`document.getElementById('modalHost').innerText`);
    scanBannedText(detailScheduleText, 'shipmentDetailPbi13');
    assert.ok(detailScheduleText.includes('Rute Logistik & Urutan Titik Pemberhentian'));
    assert.ok(detailScheduleText.includes('Status Ketahanan Pendingin'));
    await dinkesPage.evalJs(`document.getElementById('shipDetDispatchDocBtn').click()`);
    await waitForSelector(dinkesPage, '#dispPrevPrintBtn');
    const dispatchDocText = await dinkesPage.evalJs(`document.getElementById('dispatchPreviewContent').innerText`);
    scanBannedText(dispatchDocText, 'dispatchPreviewDocument');
    assert.ok(dispatchDocText.includes('SURAT TUGAS PENGIRIMAN'));
    await dinkesPage.evalJs(`document.getElementById('dispPrevCloseBtn').click()`);
    await sleep(150);
    await dinkesPage.setViewport(768, 900);
    await sleep(250);
    const shipOverflow768 = await dinkesPage.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);
    assert.equal(shipOverflow768, false, 'Shipments view must have zero horizontal overflow at 768px');
    await dinkesPage.setViewport(1280, 800);

    // 4. Logout cleanup & icon-emoji regression check
    const logoutTestPage = await cdp.openContextPage(frontendUrl);
    await logoutTestPage.setViewport(1280, 800);
    await waitForSelector(logoutTestPage, '#loginIdentifier');
    await logoutTestPage.evalJs(`(function() {
      document.getElementById('toggleLoginPassBtn').click();
      document.getElementById('loginIdentifier').value = 'admin.dinkes@jatimprov.go.id';
      document.getElementById('loginPassword').value = 'Password123!';
      document.getElementById('loginSubmitBtn').click();
    })()`);
    await waitForSelector(logoutTestPage, '#sidebarNav .nav-item');
    await logoutTestPage.evalJs(`window.location.hash = '#approvals'`);
    await sleep(350);
    const uiIconEmojiCheck = await logoutTestPage.evalJs(`({
      bellText: document.getElementById('notifBellBtn')?.innerText || '',
      menuText: document.getElementById('mobileMenuBtn')?.innerText || '',
      bellSvg: Boolean(document.querySelector('#notifBellBtn svg')),
      menuSvg: Boolean(document.querySelector('#mobileMenuBtn svg')),
      sidebarRoleText: document.querySelector('#sidebar #sidebarRoleSummary')?.innerText || '',
      hasSidebarLogout: Boolean(document.querySelector('#sidebar #logoutBtn')),
      hasTopbarLogout: Boolean(document.querySelector('#topbar #logoutBtn')),
      hasTopbarBadge: Boolean(document.querySelector('#topbar #userIdentityBadge')),
      logoutHeight: document.querySelector('#sidebar #logoutBtn')?.getBoundingClientRect().height || 0,
      logoutBottom: document.querySelector('#sidebar #logoutBtn')?.getBoundingClientRect().bottom || 0,
      roleSummaryBottom: document.querySelector('#sidebar #sidebarRoleSummary')?.getBoundingClientRect().bottom || 0,
      innerHeight: window.innerHeight
    })`);
    assert.equal(uiIconEmojiCheck.bellSvg, true, '#notifBellBtn must render inline SVG icon');
    assert.equal(uiIconEmojiCheck.menuSvg, true, '#mobileMenuBtn must render inline SVG icon');
    assert.equal(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(uiIconEmojiCheck.bellText + uiIconEmojiCheck.menuText), false, 'Topbar buttons must not contain emojis');
    assert.ok(uiIconEmojiCheck.sidebarRoleText.includes('Masuk sebagai:'), 'Sidebar footer must show "Masuk sebagai:"');
    assert.equal(uiIconEmojiCheck.hasSidebarLogout, true, '#logoutBtn must be inside #sidebar');
    assert.equal(uiIconEmojiCheck.hasTopbarLogout, false, '#logoutBtn must not exist in #topbar');
    assert.equal(uiIconEmojiCheck.hasTopbarBadge, false, '#userIdentityBadge must not exist in #topbar');
    assert.ok(uiIconEmojiCheck.logoutHeight >= 44, `#logoutBtn must have >= 44px height (got ${uiIconEmojiCheck.logoutHeight})`);
    assert.ok(uiIconEmojiCheck.roleSummaryBottom <= uiIconEmojiCheck.innerHeight, `#sidebarRoleSummary must be inside viewport height (${uiIconEmojiCheck.roleSummaryBottom} <= ${uiIconEmojiCheck.innerHeight})`);
    assert.ok(uiIconEmojiCheck.logoutBottom <= uiIconEmojiCheck.innerHeight, `#logoutBtn must be inside viewport height (${uiIconEmojiCheck.logoutBottom} <= ${uiIconEmojiCheck.innerHeight})`);

    // Desktop 1280x800 sidebar collapse/expand toggle via #mobileMenuBtn
    const desktopInitial = await logoutTestPage.evalJs(`({
      sidebarWidth: Math.round(document.getElementById('sidebar').getBoundingClientRect().width),
      collapsed: document.getElementById('appShell').classList.contains('sidebar-collapsed'),
      ariaExpanded: document.getElementById('mobileMenuBtn').getAttribute('aria-expanded'),
      labelDisplay: getComputedStyle(document.querySelector('#mobileMenuBtn .menu-btn-label')).display,
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth
    })`);
    assert.equal(desktopInitial.sidebarWidth, 260, 'Desktop sidebar must start expanded at 260px');
    assert.equal(desktopInitial.collapsed, false, 'Desktop appShell must not start collapsed');
    assert.equal(desktopInitial.ariaExpanded, 'true', 'Desktop #mobileMenuBtn aria-expanded must start true');
    assert.notEqual(desktopInitial.labelDisplay, 'none', 'Menu label must be visible when desktop sidebar is expanded');
    assert.ok(desktopInitial.sw <= desktopInitial.iw, 'Desktop initial state must have zero horizontal overflow');

    await logoutTestPage.evalJs(`document.getElementById('mobileMenuBtn').click()`);
    await sleep(300);
    const desktopCollapsed = await logoutTestPage.evalJs(`({
      sidebarWidth: Math.round(document.getElementById('sidebar').getBoundingClientRect().width),
      collapsed: document.getElementById('appShell').classList.contains('sidebar-collapsed'),
      inert: document.getElementById('sidebar').inert,
      ariaExpanded: document.getElementById('mobileMenuBtn').getAttribute('aria-expanded'),
      labelDisplay: getComputedStyle(document.querySelector('#mobileMenuBtn .menu-btn-label')).display,
      svgWidth: document.querySelector('#mobileMenuBtn svg').getBoundingClientRect().width,
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth
    })`);
    assert.equal(desktopCollapsed.collapsed, true, 'Clicking #mobileMenuBtn on desktop must collapse sidebar');
    assert.equal(desktopCollapsed.sidebarWidth, 0, 'Collapsed desktop sidebar width must be 0');
    assert.equal(desktopCollapsed.inert, true, 'Collapsed desktop sidebar must be inert');
    assert.equal(desktopCollapsed.ariaExpanded, 'false', 'Collapsed #mobileMenuBtn aria-expanded must be false');
    assert.equal(desktopCollapsed.labelDisplay, 'none', 'Menu label must be hidden when collapsed on desktop');
    assert.ok(desktopCollapsed.svgWidth > 0, 'Hamburger SVG must remain visible when collapsed');
    assert.ok(desktopCollapsed.sw <= desktopCollapsed.iw, 'Desktop collapsed state must have zero horizontal overflow');

    await logoutTestPage.evalJs(`document.getElementById('mobileMenuBtn').click()`);
    await sleep(300);
    const desktopReexpanded = await logoutTestPage.evalJs(`({
      sidebarWidth: Math.round(document.getElementById('sidebar').getBoundingClientRect().width),
      collapsed: document.getElementById('appShell').classList.contains('sidebar-collapsed'),
      inert: document.getElementById('sidebar').inert,
      ariaExpanded: document.getElementById('mobileMenuBtn').getAttribute('aria-expanded'),
      labelDisplay: getComputedStyle(document.querySelector('#mobileMenuBtn .menu-btn-label')).display,
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth
    })`);
    assert.equal(desktopReexpanded.collapsed, false, 'Clicking hamburger button again must re-expand desktop sidebar');
    assert.equal(desktopReexpanded.sidebarWidth, 260, 'Re-expanded desktop sidebar width must return to 260px');
    assert.equal(desktopReexpanded.inert, false, 'Re-expanded desktop sidebar must not be inert');
    assert.equal(desktopReexpanded.ariaExpanded, 'true', 'Re-expanded #mobileMenuBtn aria-expanded must be true');
    assert.notEqual(desktopReexpanded.labelDisplay, 'none', 'Menu label must reappear when desktop sidebar re-expands');
    assert.ok(desktopReexpanded.sw <= desktopReexpanded.iw, 'Desktop re-expanded state must have zero horizontal overflow');

    // Mobile/tablet 768x900 drawer open/close check
    await logoutTestPage.setViewport(768, 900);
    await sleep(250);
    await logoutTestPage.evalJs(`document.getElementById('mobileMenuBtn').click()`);
    await sleep(300);
    const mobileDrawerOpen = await logoutTestPage.evalJs(`({
      isOpen: document.getElementById('sidebar').classList.contains('open'),
      backdropHidden: document.getElementById('sidebarBackdrop').classList.contains('hidden'),
      ariaExpanded: document.getElementById('mobileMenuBtn').getAttribute('aria-expanded'),
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth
    })`);
    assert.equal(mobileDrawerOpen.isOpen, true, 'Clicking #mobileMenuBtn at 768x900 must open mobile drawer');
    assert.equal(mobileDrawerOpen.backdropHidden, false, 'Opening mobile drawer must show #sidebarBackdrop');
    assert.equal(mobileDrawerOpen.ariaExpanded, 'true', 'Open mobile drawer must set aria-expanded="true"');
    assert.ok(mobileDrawerOpen.sw <= mobileDrawerOpen.iw, 'Mobile open drawer must have zero horizontal overflow');

    await logoutTestPage.evalJs(`document.getElementById('sidebarCloseBtn').click()`);
    await sleep(300);
    const mobileDrawerClosed = await logoutTestPage.evalJs(`({
      isOpen: document.getElementById('sidebar').classList.contains('open'),
      backdropHidden: document.getElementById('sidebarBackdrop').classList.contains('hidden'),
      ariaExpanded: document.getElementById('mobileMenuBtn').getAttribute('aria-expanded'),
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth
    })`);
    assert.equal(mobileDrawerClosed.isOpen, false, 'Clicking #sidebarCloseBtn must close mobile drawer');
    assert.equal(mobileDrawerClosed.backdropHidden, true, 'Closing mobile drawer must hide #sidebarBackdrop');
    assert.equal(mobileDrawerClosed.ariaExpanded, 'false', 'Closed mobile drawer must set aria-expanded="false"');
    assert.ok(mobileDrawerClosed.sw <= mobileDrawerClosed.iw, 'Mobile closed drawer must have zero horizontal overflow');

    await logoutTestPage.setViewport(1280, 800);
    await sleep(250);

    await logoutTestPage.evalJs(`document.querySelector('#sidebar #logoutBtn').click()`);
    await sleep(300);
    const afterLogout = await logoutTestPage.evalJs(`({
      idVal: document.getElementById('loginIdentifier')?.value,
      passVal: document.getElementById('loginPassword')?.value,
      passType: document.getElementById('loginPassword')?.type,
      toggleTxt: document.getElementById('toggleLoginPassBtn')?.innerText.trim(),
      hash: window.location.hash,
      viewHtml: document.getElementById('viewContainer')?.innerHTML.trim()
    })`);
    assert.equal(afterLogout.idVal, '', 'Logout must clear loginIdentifier');
    assert.equal(afterLogout.passVal, '', 'Logout must clear loginPassword');
    assert.equal(afterLogout.passType, 'password', 'Logout must reset password input type to password');
    assert.equal(afterLogout.toggleTxt, 'Lihat Sandi', 'Logout must reset password toggle button label');
    assert.equal(afterLogout.hash, '', 'Logout must clear URL hash');
    assert.equal(afterLogout.viewHtml, '', 'Logout must clear hidden viewContainer DOM');

    await loginPage(logoutTestPage, 'puskesmas.wonokromo@surabaya.go.id');
    const nextUserHash = await logoutTestPage.evalJs(`window.location.hash`);
    assert.equal(nextUserHash, '#order', 'New user logging in after logout must land on their own role home');

    assert.equal(prodKfPage.consoleErrors.length, 0, `Console errors on prodKf: ${prodKfPage.consoleErrors}`);
    assert.equal(prodKfPage.pageErrors.length, 0, `Page errors on prodKf: ${prodKfPage.pageErrors}`);
    assert.equal(prodKfPage.badNetworkStatuses.length, 0, `HTTP 404/500 on prodKf: ${prodKfPage.badNetworkStatuses}`);
    for (const [label, pg] of [['pkmPage', pkmPage], ['dinkesPage', dinkesPage], ['gudangPage', gudangPage]]) {
      assert.equal(pg.consoleErrors.length, 0, `Console errors on ${label}: ${pg.consoleErrors}`);
      assert.equal(pg.pageErrors.length, 0, `Page errors on ${label}: ${pg.pageErrors}`);
      assert.equal(pg.badNetworkStatuses.length, 0, `HTTP 404/500 on ${label}: ${pg.badNetworkStatuses}`);
    }

    console.log('  PASS: End-to-end UI workflows (Register -> Approve -> PBI 11 Requisition -> Dinkes Review -> Cart -> PO -> Dispatch -> Receive -> Pack & Ship -> BAST -> Multi-Box) persisted across reload!');
    console.log('='.repeat(70));
    console.log('UI AUDIT, RESPONSIVE & ZERO-JARGON CHECK: ALL PASSED!');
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
  console.error('UI AUDIT FAILED:', err);
  process.exit(1);
});
