const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome for Role Lock Verification on port 9227...');

const tempDir = path.resolve('.chrome_test_profile_role');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9227',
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
      const res = await fetch('http://127.0.0.1:9227/json');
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

    console.log('\n=============================================');
    console.log('TEST 1: ROLE SELECTION & IDENTIFIER MATCHING ON LOGIN SCREEN');
    console.log('=============================================');

    // 1A: Check initial login screen state
    await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        if (typeof handleLogout === 'function' && (state.currentUser || localStorage.getItem('vaxchain_jwt_token'))) {
          handleLogout();
        } else {
          localStorage.clear();
          sessionStorage.clear();
        }
      })()`
    });

    const loginRoleCheck = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const dinkesPill = document.getElementById('demoPill-dinkes');
        const emailInput = document.getElementById('loginEmail');
        return {
          dinkesActive: dinkesPill ? dinkesPill.classList.contains('active') : false,
          emailValue: emailInput ? emailInput.value : null
        };
      })()`,
      returnByValue: true
    });
    console.log('Initial login role state:', loginRoleCheck.result.value);

    // 1B: Switch role on login screen via selectDemoRole, short names, and syncLoginRolePill
    const switchOnLoginCheck = await sendCommand('Runtime.evaluate', {
      expression: `(async function() {
        // Step i: Switch to gudang via selectDemoRole
        const selGudangOk = selectDemoRole('gudang');
        const gudangPill = document.getElementById('demoPill-gudang');
        const emailGudang = document.getElementById('loginEmail').value;
        const isGudangActive = gudangPill.classList.contains('active');

        // Step ii: Switch to puskesmas by typing short name 'puskesmas' in loginEmail
        const emailInput = document.getElementById('loginEmail');
        emailInput.value = 'puskesmas';
        syncLoginRolePill(emailInput.value);
        const puskesmasPill = document.getElementById('demoPill-puskesmas');
        const isPuskesmasActive = puskesmasPill.classList.contains('active');
        const isGudangCleared = !gudangPill.classList.contains('active');

        // Step iii: Switch via switchUserRole('produsen') while on login screen
        const switchSuccess = await switchUserRole('produsen');
        const produsenPill = document.getElementById('demoPill-produsen');
        const emailProdusen = document.getElementById('loginEmail').value;
        const isProdusenActive = produsenPill.classList.contains('active');

        // Step iv: Match user with short identifier 'gudang'
        const matchedGudang = findUserByIdentifier('gudang');
        const matchedPuskesmas = findUserByIdentifier('puskesmas');
        const matchedDinkes = findUserByIdentifier('dinkes');
        const matchedProdusen = findUserByIdentifier('produsen');

        return {
          gudangSelected: selGudangOk && isGudangActive && (emailGudang === 'gudang@vaxchain.go.id' || emailGudang === 'gudang.surabaya@farmasi.id'),
          puskesmasTypedSync: isPuskesmasActive && isGudangCleared,
          switchProdusenAllowedOnLogin: switchSuccess === true,
          produsenActive: isProdusenActive && (emailProdusen === 'produsen@biofarma.co.id' || emailProdusen === 'supplychain@biofarma.co.id'),
          identifiersMatched: !!(matchedGudang && matchedPuskesmas && matchedDinkes && matchedProdusen)
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Role switching on login screen result:', switchOnLoginCheck.result.value);

    if (!switchOnLoginCheck.result.value.gudangSelected ||
        !switchOnLoginCheck.result.value.puskesmasTypedSync ||
        !switchOnLoginCheck.result.value.switchProdusenAllowedOnLogin ||
        !switchOnLoginCheck.result.value.produsenActive ||
        !switchOnLoginCheck.result.value.identifiersMatched) {
      throw new Error('Role switching on login screen failed!');
    }

    console.log('\n=============================================');
    console.log('TEST 2: LOGIN AS GUDANG & VERIFY LOCKED ROLE UI & ONCLICK INFO');
    console.log('=============================================');

    const loginGudangEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('gudang');
        await handleLoginSubmit();

        const roleSelectorSelect = document.querySelector('select.role-switcher-select');
        const userRoleBadge = document.getElementById('userRoleBadge');
        const userRoleBadgeText = document.getElementById('userRoleBadgeText');

        // Trigger onclick info
        let toastTitle = null;
        const originalShowToast = window.showToast;
        window.showToast = (title, msg, type) => {
          toastTitle = title;
          originalShowToast(title, msg, type);
        };
        if (userRoleBadge) userRoleBadge.click();
        window.showToast = originalShowToast;

        return {
          currentUser: state.currentUser ? state.currentUser.role : null,
          roleTitle: state.currentUser ? state.currentUser.roleTitle : null,
          activeView: state.activeView,
          hasRoleSelectorSelectDropdown: roleSelectorSelect !== null,
          userRoleBadgeExists: userRoleBadge !== null,
          badgeText: userRoleBadgeText ? userRoleBadgeText.innerText : null,
          badgeClickToast: toastTitle
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Login Gudang & UI State:', loginGudangEval.result.value);

    if (loginGudangEval.result.value.hasRoleSelectorSelectDropdown) {
      throw new Error('FAIL: select.role-switcher-select dropdown is still present in the DOM!');
    }
    if (!loginGudangEval.result.value.userRoleBadgeExists) {
      throw new Error('FAIL: userRoleBadge element is missing!');
    }
    if (!loginGudangEval.result.value.badgeText.includes('Gudang')) {
      throw new Error('FAIL: userRoleBadgeText does not display Gudang role!');
    }
    if (!loginGudangEval.result.value.badgeClickToast || !loginGudangEval.result.value.badgeClickToast.includes('Terkunci')) {
      throw new Error('FAIL: userRoleBadge click did not display locked role notice!');
    }

    console.log('\n=============================================');
    console.log('TEST 3: ATTACK PROBES WHILE LOGGED IN (MUST ALL BE BLOCKED)');
    console.log('=============================================');

    const attackProbesEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        const originalUser = state.currentUser.role;
        const originalToken = state.jwtToken;

        // Attack 1: Attempt switchUserRole('dinkes') while logged in
        const switchResult = await switchUserRole('dinkes');

        // Attack 2: Attempt selectDemoRole('produsen') while logged in
        const selectDemoResult = selectDemoRole('produsen');

        // Attack 3: Attempt handleLoginSubmit() while logged in
        const submitResult = await handleLoginSubmit();

        // Attack 4: In-memory mutation attack on state.currentUser
        let mutationThrew = false;
        try {
          state.currentUser.role = 'dinkes';
        } catch (e) {
          mutationThrew = true;
        }
        const mutationBlocked = (state.currentUser.role === originalUser);

        // Attack 5: In-memory mutation attack on USER_DATABASE
        let catalogMutationThrew = false;
        try {
          USER_DATABASE['gudang@vaxchain.go.id'].role = 'dinkes';
        } catch (e) {
          catalogMutationThrew = true;
        }
        const catalogBlocked = (USER_DATABASE['gudang@vaxchain.go.id'].role === 'gudang');

        // Attack 6: Check route guard integrity on forbidden views
        const canAccessProcurement = await routeGuard('procurement');

        return {
          switchReturnedFalse: switchResult === false,
          selectDemoReturnedFalse: selectDemoResult === false,
          submitReturnedFalse: submitResult === false,
          mutationBlocked,
          catalogBlocked,
          userRemainedSame: state.currentUser.role === originalUser,
          tokenUnchanged: state.jwtToken === originalToken,
          cannotAccessForbiddenRoute: canAccessProcurement === false,
          currentActiveView: state.activeView
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Attack probes result while logged in:', attackProbesEval.result.value);

    if (!attackProbesEval.result.value.switchReturnedFalse ||
        !attackProbesEval.result.value.selectDemoReturnedFalse ||
        !attackProbesEval.result.value.submitReturnedFalse ||
        !attackProbesEval.result.value.mutationBlocked ||
        !attackProbesEval.result.value.catalogBlocked ||
        !attackProbesEval.result.value.userRemainedSame ||
        !attackProbesEval.result.value.tokenUnchanged ||
        !attackProbesEval.result.value.cannotAccessForbiddenRoute) {
      throw new Error('FAIL: Security guard attack probes failed! Role switching or memory mutation succeeded while logged in!');
    }

    console.log('\n=============================================');
    console.log('TEST 4: ROLE CHANGE ONLY PERMITTED VIA LOGOUT -> LOGIN SCREEN');
    console.log('=============================================');

    const logoutAndSwitchEval = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        // Logout
        handleLogout();
        const loggedOut = state.currentUser === null && state.jwtToken === null;
        const authShown = document.getElementById('authScreen').style.display === 'flex';
        const storageClean = !localStorage.getItem('vaxchain_jwt_token') && !sessionStorage.getItem('vaxchain_jwt_token');

        // Now on login screen, select Puskesmas
        const puskesmasSelectOk = selectDemoRole('puskesmas');
        await handleLoginSubmit();

        const badgeText = document.getElementById('userRoleBadgeText').innerText;
        const canAccessFaskes = await routeGuard('faskes');
        const canAccessFefo = await routeGuard('fefo');

        return {
          loggedOutSuccessfully: loggedOut && authShown && storageClean,
          puskesmasSelectOk,
          newRole: state.currentUser ? state.currentUser.role : null,
          newActiveView: state.activeView,
          badgeTextUpdated: badgeText,
          canAccessFaskes,
          canAccessFefo
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Logout and new login as Puskesmas:', logoutAndSwitchEval.result.value);

    if (!logoutAndSwitchEval.result.value.loggedOutSuccessfully ||
        !logoutAndSwitchEval.result.value.puskesmasSelectOk ||
        logoutAndSwitchEval.result.value.newRole !== 'puskesmas' ||
        !logoutAndSwitchEval.result.value.badgeTextUpdated.includes('Puskesmas') ||
        !logoutAndSwitchEval.result.value.canAccessFaskes ||
        logoutAndSwitchEval.result.value.canAccessFefo !== false) {
      throw new Error('FAIL: Switching role via logout -> login screen failed or permissions incorrect!');
    }

    // Clean up
    await sendCommand('Runtime.evaluate', { expression: 'handleLogout();' });

    ws.close();
    chrome.kill();
    console.log('\n=============================================');
    console.log('ALL ROLE LOCK VERIFICATION TESTS PASSED SUCCESSFULLY IN REAL CHROME!');
    console.log('=============================================');
    process.exit(0);
  } catch (err) {
    console.error('Error during test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
