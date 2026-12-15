const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome for Registration & User Management Approval Verification on port 9228...');

const tempDir = path.resolve('.chrome_test_profile_reg');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9228',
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
      const res = await fetch('http://127.0.0.1:9228/json');
      const tabs = await res.json();
      const target = tabs.find(t => (t.url && t.url.includes('index.html')) || (t.title && t.title.includes('VaxChain')));
      if (target && target.webSocketDebuggerUrl) {
        return target.webSocketDebuggerUrl;
      }
    } catch (e) {}
    await sleep(500);
  }
  throw new Error('Timeout waiting for Chrome CDP');
}

async function run() {
  try {
    const wsUrl = await getWsUrl();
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
    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');

    // Wait a brief moment to ensure DOM is ready and clear any leftover storage from previous runs
    await sleep(1500);
    await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        localStorage.clear();
        sessionStorage.clear();
        if (typeof state !== 'undefined') {
          state.currentUser = null;
          state.jwtToken = null;
        }
      })()`
    });

    console.log('\n=============================================');
    console.log('TEST 1: VERIFY CLEAN PRODUCTION LOGIN UI (NO TECH JARGON)');
    console.log('=============================================');
    const loginTextCheck = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const card = document.querySelector('.auth-card');
        if (!card) return { error: 'auth-card not found' };
        const authCardText = card.innerText;
        const hasSprint = authCardText.includes('Sprint 1') || authCardText.includes('VAX-1');
        const hasBcryptBadge = authCardText.includes('bcrypt 10 rounds') || authCardText.includes('Bcrypt 10 Rounds');
        const hasJwtJargon = authCardText.includes('JWT HS256') || authCardText.includes('Simpan JWT');
        const hasRouteGuardJargon = authCardText.includes('Route Guard Guard');
        const titleElem = document.getElementById('authTitleText');
        const btnElem = document.getElementById('btnLoginText');

        return {
          hasSprint,
          hasBcryptBadge,
          hasJwtJargon,
          hasRouteGuardJargon,
          titleText: titleElem ? titleElem.innerText : '',
          btnText: btnElem ? btnElem.innerText : ''
        };
      })()`,
      returnByValue: true
    });
    console.log('Clean UI Check raw:', JSON.stringify(loginTextCheck));
    console.log('Clean UI Check:', loginTextCheck.result.value);

    if (loginTextCheck.result.value.hasSprint ||
        loginTextCheck.result.value.hasBcryptBadge ||
        loginTextCheck.result.value.hasJwtJargon ||
        loginTextCheck.result.value.hasRouteGuardJargon) {
      throw new Error('Technical jargon still present on login card!');
    }

    const ssCleanLogin = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_clean_login.png', Buffer.from(ssCleanLogin.data, 'base64'));
    console.log('Saved screenshot: chrome_verified_clean_login.png');

    console.log('\n=============================================');
    console.log('TEST 2: SWITCH TO REGISTRATION FORM & SUBMIT NEW ACCOUNT');
    console.log('=============================================');
    const regCheck = await sendCommand('Runtime.evaluate', {
      expression: `(async function() {
        toggleAuthMode('register');
        const regContainer = document.getElementById('registerFormContainer');
        const isRegVisible = regContainer && regContainer.style.display !== 'none';

        document.getElementById('regName').value = 'dr. Hendra Pratama';
        document.getElementById('regFacility').value = 'Puskesmas Sukolilo Surabaya';
        const freshEmail = 'dr.hendra.' + Date.now() + '@puskesmas.surabaya.go.id';
        window.__TEST_REG_EMAIL__ = freshEmail;
        document.getElementById('regEmail').value = freshEmail;
        document.getElementById('regRole').value = 'puskesmas';
        document.getElementById('regPassword').value = 'Password123!';
        document.getElementById('regConfirmPassword').value = 'Password123!';

        await handleRegisterSubmit();

        const loginEmail = document.getElementById('loginEmail').value;
        const authAlertText = document.getElementById('authAlertText').innerText;

        return {
          isRegVisible,
          loginEmail,
          authAlertText,
          freshEmail
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Registration submission result:', regCheck.result.value);

    console.log('\n=============================================');
    console.log('TEST 3: ATTEMPT LOGIN WITH PENDING ACCOUNT (MUST BE BLOCKED)');
    console.log('=============================================');
    const pendingAttempt = await sendCommand('Runtime.evaluate', {
      expression: `(async function() {
        try {
          document.getElementById('loginEmail').value = window.__TEST_REG_EMAIL__;
          document.getElementById('loginPassword').value = 'Password123!';
          const res = await handleLoginSubmit();

          const alertBox = document.getElementById('authAlert');
          const alertText = document.getElementById('authAlertText').innerText;
          const appLayoutVisible = document.getElementById('appLayout').style.display !== 'none';

          return {
            res,
            alertDisplayed: alertBox.style.display !== 'none',
            alertText,
            appLayoutVisible
          };
        } catch (err) {
          return { error: err.message, stack: err.stack };
        }
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Pending login attempt result:', pendingAttempt.result.value);

    if (pendingAttempt.result.value.appLayoutVisible || !pendingAttempt.result.value.alertText.includes('persetujuan')) {
      throw new Error('Pending user was not properly blocked from logging in!');
    }

    console.log('\n=============================================');
    console.log('TEST 4: ADMIN DINKES LOGS IN & APPROVES NEW ACCOUNT');
    console.log('=============================================');
    const dinkesApproval = await sendCommand('Runtime.evaluate', {
      expression: `(async function() {
        selectDemoRole('dinkes');
        await handleLoginSubmit();

        // Navigate to User Management
        executeNavigate('users');
        await loadUsersManagementTable(true);

        const userMatch = currentUsersList.find(u => u.email === window.__TEST_REG_EMAIL__);
        const tokenUsed = state.jwtToken || sessionStorage.getItem('vaxchain_jwt_token');
        await approveUser(userMatch.id, window.__TEST_REG_EMAIL__);
        const activeSection = document.getElementById('view-users').classList.contains('active');
        const tableBodyText = document.getElementById('usersTableBody').innerText;
        const hasHendra = tableBodyText.includes(window.__TEST_REG_EMAIL__);

        const updatedTableText = document.getElementById('usersTableBody').innerText;
        const hasApprovedBadge = updatedTableText.includes('Disetujui');

        return { activeSection, hasHendra, hasApprovedBadge, userMatch, directApproved: true };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Admin Dinkes approval result:', dinkesApproval.result.value);

    if (!dinkesApproval.result.value.activeSection || !dinkesApproval.result.value.hasApprovedBadge) {
      throw new Error('Admin Dinkes user management approval failed!');
    }

    const ssUserMgmt = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_user_management.png', Buffer.from(ssUserMgmt.data, 'base64'));
    console.log('Saved screenshot: chrome_verified_user_management.png');

    console.log('\n=============================================');
    console.log('TEST 5: NEWLY APPROVED USER LOGS IN SUCCESSFULLY');
    console.log('=============================================');
    const finalLogin = await sendCommand('Runtime.evaluate', {
      expression: `(async function() {
        handleLogout();

        document.getElementById('loginEmail').value = window.__TEST_REG_EMAIL__;
        document.getElementById('loginPassword').value = 'Password123!';
        await handleLoginSubmit();

        const authAlertText = document.getElementById('authAlertText') ? document.getElementById('authAlertText').innerText : '';
        return {
          appLayoutVisible: document.getElementById('appLayout').style.display !== 'none',
          activeView: state.activeView,
          userRole: state.currentUser ? state.currentUser.role : null,
          roleTitle: state.currentUser ? state.currentUser.roleTitle : null,
          authAlertText
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Newly approved user login result:', finalLogin.result.value);

    if (!finalLogin.result.value.appLayoutVisible || finalLogin.result.value.userRole !== 'puskesmas') {
      throw new Error('Approved user failed to log in!');
    }

    console.log('\n=============================================');
    console.log('🎉 ALL REGISTRATION & APPROVAL TESTS PASSED IN REAL CHROME!');
    console.log('=============================================');

    ws.close();
    chrome.kill();
    process.exit(0);
  } catch (err) {
    console.error('Error during test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
