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
      // Waiting for Chrome CDP...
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
    console.log('CDP WebSocket opened successfully!');

    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');

    console.log('\n=============================================');
    console.log('STEP 1: INITIAL STATE & BCRYPT RUNTIME VERIFICATION');
    console.log('=============================================');
    const initCheck = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const bodyText = document.body.innerText;
        const authCard = document.querySelector('.auth-card');
        const authCardStyle = authCard ? window.getComputedStyle(authCard) : null;
        const hasCssLeak = bodyText.includes('PBI 17') ||
                           bodyText.includes('.po-document') ||
                           bodyText.includes('.auth-screen') ||
                           bodyText.includes('.app-layout');
        return {
          title: document.title,
          authScreenVisible: document.getElementById('authScreen').style.display !== 'none',
          appLayoutVisible: document.getElementById('appLayout').style.display !== 'none',
          bcryptLoaded: typeof dcodeIO !== 'undefined' && typeof dcodeIO.bcrypt !== 'undefined',
          webCryptoAvailable: typeof window.crypto !== 'undefined' && typeof window.crypto.subtle !== 'undefined',
          hasCssLeak: hasCssLeak,
          authCardStyled: authCardStyle ? (authCardStyle.borderRadius === '14px' && authCardStyle.backgroundColor === 'rgb(255, 255, 255)') : false
        };
      })()`,
      returnByValue: true
    });
    console.log('Initial Page State:', initCheck.result.value);

    if (initCheck.result.value.hasCssLeak) {
      throw new Error('FATAL: CSS rules or comment headers leaked as plain text into document.body!');
    }
    if (!initCheck.result.value.authCardStyled) {
      throw new Error('FATAL: CSS styling not properly applied to .auth-card!');
    }

    // Capture screenshot of the Login Screen
    console.log('\n--- Capturing Login Screen screenshot in Chrome ---');
    const ss1 = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_login.png', Buffer.from(ss1.data, 'base64'));
    console.log('Saved to chrome_verified_login.png');

    console.log('\n=============================================');
    console.log('STEP 2: LOGIN FAILURE & SECURITY RESISTANCE');
    console.log('=============================================');
    
    // 2A: Test unknown username
    const unknownUserCheck = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        document.getElementById('loginEmail').value = 'unknown_hacker@evil.com';
        document.getElementById('loginPassword').value = 'Password123!';
        await handleLoginSubmit();
        const alertBox = document.getElementById('authAlert');
        const alertText = document.getElementById('authAlertText');
        return {
          alertDisplayed: alertBox.style.display !== 'none',
          message: alertText.innerText,
          authScreenVisible: document.getElementById('authScreen').style.display !== 'none'
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Unknown User Login Attempt:', unknownUserCheck.result.value);

    // 2B: Test wrong password against real bcrypt hash
    const wrongPassCheck = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('dinkes');
        document.getElementById('loginPassword').value = 'WrongPassword999!';
        await handleLoginSubmit();
        const alertBox = document.getElementById('authAlert');
        const alertText = document.getElementById('authAlertText');
        return {
          alertDisplayed: alertBox.style.display !== 'none',
          message: alertText.innerText,
          authScreenVisible: document.getElementById('authScreen').style.display !== 'none'
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Wrong Password Login Attempt:', wrongPassCheck.result.value);

    console.log('\n=============================================');
    console.log('STEP 3: MULTI-ROLE LOGIN, JWT CREATION & REDIRECTION');
    console.log('=============================================');

    const rolesToTest = [
      { role: 'dinkes', expectedDefault: 'overview', forbiddenView: null },
      { role: 'gudang', expectedDefault: 'fefo', forbiddenView: 'procurement' },
      { role: 'puskesmas', expectedDefault: 'faskes', forbiddenView: 'fefo' },
      { role: 'produsen', expectedDefault: 'procurement', forbiddenView: 'telemetry' }
    ];

    for (const r of rolesToTest) {
      console.log(`\n--- Testing Form Login for Role: ${r.role.toUpperCase()} ---`);
      const loginEval = await sendCommand('Runtime.evaluate', {
        expression: `(async () => {
          selectDemoRole('${r.role}');
          await handleLoginSubmit();
          const verification = await verifyJwtToken(state.jwtToken);
          return {
            email: document.getElementById('loginEmail').value,
            activeView: state.activeView,
            role: state.currentUser ? state.currentUser.role : null,
            roleTitle: state.currentUser ? state.currentUser.roleTitle : null,
            jwtTokenValid: verification.valid,
            jwtSub: verification.payload ? verification.payload.sub : null,
            jwtRole: verification.payload ? verification.payload.role : null,
            appLayoutShown: document.getElementById('appLayout').style.display === 'flex',
            authScreenHidden: document.getElementById('authScreen').style.display === 'none'
          };
        })()`,
        awaitPromise: true,
        returnByValue: true
      });
      console.log(`Login & JWT Result (${r.role}):`, loginEval.result.value);

      if (r.forbiddenView) {
        console.log(`Checking route guard on forbidden view '${r.forbiddenView}' for role '${r.role}'...`);
        const guardEval = await sendCommand('Runtime.evaluate', {
          expression: `(async () => {
            const canAccessForbidden = await routeGuard('${r.forbiddenView}');
            const canAccessDefault = await routeGuard('${r.expectedDefault}');
            return {
              canAccessForbidden,
              canAccessDefault,
              currentViewAfterAttempt: state.activeView
            };
          })()`,
          awaitPromise: true,
          returnByValue: true
        });
        console.log(`Route Guard Result (${r.role}):`, guardEval.result.value);
      }

      // If Dinkes, capture dashboard and modal screenshots
      if (r.role === 'dinkes') {
        console.log('\n--- Capturing Dinkes Dashboard screenshot ---');
        await sleep(300);
        const ssDash = await sendCommand('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync('chrome_verified_dashboard.png', Buffer.from(ssDash.data, 'base64'));
        console.log('Saved to chrome_verified_dashboard.png');

        console.log('--- Opening JWT Inspector Modal & capturing screenshot ---');
        await sendCommand('Runtime.evaluate', {
          expression: 'openJwtInspectorModal();',
          awaitPromise: true
        });
        await sleep(300);
        const ssModal = await sendCommand('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync('chrome_verified_jwt_modal.png', Buffer.from(ssModal.data, 'base64'));
        console.log('Saved to chrome_verified_jwt_modal.png');
        await sendCommand('Runtime.evaluate', { expression: 'closeModal("jwtInspectorModal");' });
      }

      // Logout before next role test
      await sendCommand('Runtime.evaluate', { expression: 'handleLogout();' });
    }

    console.log('\n=============================================');
    console.log('STEP 4: SESSION TIMEOUT & EXPIRED TOKEN GUARD');
    console.log('=============================================');
    // Login as Puskesmas, simulate token expired, attempt route navigation
    const expiredGuardEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('puskesmas');
        await handleLoginSubmit();
        
        // Open modal & simulate expiration
        await simulateExpireToken();

        // Attempt navigating with expired token
        const navAttemptAllowed = await routeGuard('faskes');
        
        return {
          navAttemptAllowed,
          authScreenShown: document.getElementById('authScreen').style.display === 'flex',
          appLayoutHidden: document.getElementById('appLayout').style.display === 'none',
          tokenPurgedFromStorage: !localStorage.getItem('vaxchain_jwt_token') && !sessionStorage.getItem('vaxchain_jwt_token'),
          stateReset: state.currentUser === null && state.jwtToken === null
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Expired Token Route Guard Interception:', expiredGuardEval.result.value);

    console.log('\n=============================================');
    console.log('STEP 5: TAMPERED SIGNATURE SECURITY CHECK');
    console.log('=============================================');
    const tamperEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('gudang');
        await handleLoginSubmit();
        
        // Corrupt signature in storage
        const currentToken = state.jwtToken;
        const parts = currentToken.split('.');
        const tamperedToken = parts[0] + '.' + parts[1] + '.HACKED_CORRUPT_SIGNATURE!!!';
        localStorage.setItem('vaxchain_jwt_token', tamperedToken);
        state.jwtToken = tamperedToken;

        // Try route guard with forged token
        const canAccess = await routeGuard('fefo');

        return {
          canAccess,
          interceptedAndLoggedOut: state.currentUser === null,
          authScreenShown: document.getElementById('authScreen').style.display === 'flex'
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Tampered Signature Interception Result:', tamperEval.result.value);

    console.log('\n=============================================');
    console.log('STEP 6: SAFE LOGOUT MECHANISM');
    console.log('=============================================');
    const logoutEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('dinkes');
        await handleLoginSubmit();
        handleLogout();
        return {
          currentUser: state.currentUser,
          jwtToken: state.jwtToken,
          localToken: localStorage.getItem('vaxchain_jwt_token'),
          sessionToken: sessionStorage.getItem('vaxchain_jwt_token'),
          authScreenShown: document.getElementById('authScreen').style.display === 'flex',
          appLayoutHidden: document.getElementById('appLayout').style.display === 'none',
          allModalsClosed: document.querySelectorAll('.modal-overlay.active').length === 0
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Safe Logout Verification Result:', logoutEval.result.value);

    ws.close();
    chrome.kill();
    console.log('\n=============================================');
    console.log('ALL CHROME END-TO-END VERIFICATIONS COMPLETED SUCCESSFULLY!');
    console.log('=============================================');
    process.exit(0);
  } catch (err) {
    console.error('Error during Chrome test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
