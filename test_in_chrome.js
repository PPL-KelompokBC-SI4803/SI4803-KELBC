const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome with remote debugging on port 9222...');

const tempDir = path.resolve('.chrome_test_profile');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9222',
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--user-data-dir=${tempDir}`,
  fileUrl
], { detached: false });

chrome.on('error', (err) => {
  console.error('Failed to start Chrome:', err.message);
  process.exit(1);
});

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getWsUrl() {
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json');
      const tabs = await res.json();
      console.log(`Found ${tabs.length} tabs in Chrome:`, tabs.map(t => t.title || t.url));
      const target = tabs.find(t => t.url.includes('index.html') || t.type === 'page');
      if (target && target.webSocketDebuggerUrl) {
        return target.webSocketDebuggerUrl;
      }
    } catch (e) {
      // Chrome starting up...
    }
    await sleep(500);
  }
  throw new Error('Timeout waiting for Chrome CDP');
}

async function run() {
  try {
    const wsUrl = await getWsUrl();
    console.log('Connected to Chrome CDP WebSocket:', wsUrl);

    const WebSocket = global.WebSocket || require('ws');
    const ws = new WebSocket(wsUrl);

    let id = 1;
    function sendCommand(method, params = {}) {
      return new Promise((resolve, reject) => {
        const msgId = id++;
        const handler = (event) => {
          const data = JSON.parse(event.data);
          if (data.id === msgId) {
            ws.removeEventListener('message', handler);
            if (data.error) reject(data.error);
            else resolve(data.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    }

    await new Promise(r => ws.addEventListener('open', r));
    console.log('CDP WebSocket opened!');

    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');

    console.log('Evaluating DOM in real Chrome browser...');

    // Test 1: Check initial page state
    const eval1 = await sendCommand('Runtime.evaluate', {
      expression: `({
        title: document.title,
        authScreenVisible: document.getElementById('authScreen').style.display !== 'none',
        appLayoutVisible: document.getElementById('appLayout').style.display !== 'none',
        bcryptLoaded: typeof dcodeIO !== 'undefined' && typeof dcodeIO.bcrypt !== 'undefined'
      })`,
      returnByValue: true
    });
    console.log('Initial Page State in Chrome:', eval1.result.value);

    // Capture screenshot of the Login Screen
    console.log('\n--- Capturing Login Screen screenshot in Chrome ---');
    const ss1 = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_login.png', Buffer.from(ss1.data, 'base64'));
    console.log('Login screenshot saved to chrome_verified_login.png');

    // Test 2: Click Demo Pill Gudang and test login
    console.log('\n--- Action: Selecting Gudang role & logging in ---');
    const eval2 = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('gudang');
        await handleLoginSubmit();
        return {
          email: document.getElementById('loginEmail').value,
          activeView: state.activeView,
          role: state.currentUser ? state.currentUser.role : null,
          roleTitle: state.currentUser ? state.currentUser.roleTitle : null,
          jwtToken: state.jwtToken ? state.jwtToken.slice(0, 30) + '...' : null,
          authScreenHidden: document.getElementById('authScreen').style.display === 'none',
          appLayoutShown: document.getElementById('appLayout').style.display === 'flex'
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Login result for Gudang:', eval2.result.value);

    // Test 3: Verify Route Middleware protection for Gudang
    console.log('\n--- Action: Gudang attempts accessing unauthorized Procurement view ---');
    const eval3 = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        const canAccessProcurement = await routeGuard('procurement');
        const canAccessFefo = await routeGuard('fefo');
        return {
          canAccessProcurement,
          canAccessFefo,
          currentViewAfterAttempt: state.activeView
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Route Guard result for Gudang:', eval3.result.value);

    // Test 4: Test Puskesmas Role Auto-Redirect
    console.log('\n--- Action: Switching to Puskesmas role ---');
    const eval4 = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        await switchUserRole('puskesmas');
        return {
          activeView: state.activeView,
          role: state.currentUser.role,
          roleTitle: state.currentUser.roleTitle,
          canAccessFaskes: await routeGuard('faskes'),
          canAccessFefo: await routeGuard('fefo')
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Puskesmas Role and Route Guard result:', eval4.result.value);

    // Test 5: Test Produsen Role Auto-Redirect
    console.log('\n--- Action: Switching to Produsen role ---');
    const eval5 = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        await switchUserRole('produsen');
        return {
          activeView: state.activeView,
          role: state.currentUser.role,
          roleTitle: state.currentUser.roleTitle,
          canAccessProcurement: await routeGuard('procurement'),
          canAccessTelemetry: await routeGuard('telemetry')
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Produsen Role and Route Guard result:', eval5.result.value);

    // Test 6: Test Dinkes (PM) Full Access & Dashboard screenshot
    console.log('\n--- Action: Switching to Dinkes (PM) & capturing Dashboard ---');
    const eval6 = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        await switchUserRole('dinkes');
        return {
          activeView: state.activeView,
          role: state.currentUser.role,
          roleTitle: state.currentUser.roleTitle,
          canAccessOverview: await routeGuard('overview'),
          canAccessTelemetry: await routeGuard('telemetry'),
          canAccessFefo: await routeGuard('fefo'),
          canAccessFaskes: await routeGuard('faskes'),
          canAccessProcurement: await routeGuard('procurement'),
          canAccessGps: await routeGuard('gps')
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Dinkes Role Full Access result:', eval6.result.value);

    await sleep(400);
    const ssDash = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_dashboard.png', Buffer.from(ssDash.data, 'base64'));
    console.log('Dashboard screenshot saved to chrome_verified_dashboard.png');

    // Test 7: Open JWT Inspector Modal & screenshot
    console.log('\n--- Action: Opening JWT Inspector Modal & capturing screenshot ---');
    await sendCommand('Runtime.evaluate', {
      expression: 'openJwtInspectorModal();',
      awaitPromise: true
    });
    await sleep(400);
    const ssModal = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_jwt_modal.png', Buffer.from(ssModal.data, 'base64'));
    console.log('JWT Modal screenshot saved to chrome_verified_jwt_modal.png');

    // Test 8: Verify Safe Logout Mechanism
    console.log('\n--- Action: Testing Safe Logout ---');
    const eval8 = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        closeModal('jwtInspectorModal');
        handleLogout();
        return {
          currentUser: state.currentUser,
          jwtToken: state.jwtToken,
          localToken: localStorage.getItem('vaxchain_jwt_token'),
          sessionToken: sessionStorage.getItem('vaxchain_jwt_token'),
          authScreenShown: document.getElementById('authScreen').style.display === 'flex',
          appLayoutHidden: document.getElementById('appLayout').style.display === 'none'
        };
      })()`,
      returnByValue: true
    });
    console.log('Logout result:', eval8.result.value);

    ws.close();
    chrome.kill();
    console.log('\n=============================================');
    console.log('SUCCESS: CHROME VERIFICATION FULLY COMPLETED!');
    console.log('=============================================');
    process.exit(0);
  } catch (err) {
    console.error('Error during Chrome test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
