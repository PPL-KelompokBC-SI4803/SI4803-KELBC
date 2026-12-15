const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Launching Chrome CDP for Hardened PBI Review Verification on port 9226...');

const tempDir = path.resolve('.chrome_test_profile_hardened');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9226',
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
      const res = await fetch('http://127.0.0.1:9226/json');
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

    await new Promise(resolve => ws.addEventListener('open', resolve));
    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');

    async function evaluate(expression) {
      const res = await sendCommand('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
      }
      return res.result ? res.result.value : undefined;
    }

    await sleep(1000);

    // Login as Gudang
    await evaluate(`
      (async function() {
        selectDemoRole('gudang');
        await handleLoginSubmit();
      })()
    `);

    console.log('\n=============================================');
    console.log('TEST 1: PBI 7 THERMO-BOX CONFLICT & TELEMETRY LIVE UPDATES');
    console.log('=============================================');

    // Pair first sensor SENS-IOT-092 with TBX-SBY-2026-08
    const pair1 = await evaluate(`
      (function() {
        openPairingSensorModal();
        document.getElementById('pairSensorSelect').value = 'SENS-IOT-092';
        document.getElementById('pairThermoBoxSelect').value = 'TBX-SBY-2026-08';
        document.getElementById('pairBatchSelect').value = 'LOT-BCG-2401-A';
        handlePairBatchChange();
        confirmPairingSensor();
        return {
          cardExists: !!document.getElementById('sensorBox-SENS_IOT_092'),
          rowExists: !!document.getElementById('pair-row-SENS_IOT_092')
        };
      })()
    `);
    console.log('Pair Sensor 1 Result:', pair1);
    if (!pair1.cardExists || !pair1.rowExists) throw new Error('Pairing 1 failed');

    // Attempt to pair DIFFERENT sensor SENS-IOT-104 to SAME thermo-box TBX-SBY-2026-08
    const pairConflict = await evaluate(`
      (function() {
        openPairingSensorModal();
        document.getElementById('pairSensorSelect').value = 'SENS-IOT-104';
        document.getElementById('pairThermoBoxSelect').value = 'TBX-SBY-2026-08';
        confirmPairingSensor();
        return {
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Thermo-Box Conflict Guard Result:', pairConflict);
    if (pairConflict.toastTitle !== 'Thermo-Box Sedang Digunakan') {
      throw new Error('Failed to block duplicate thermo-box assignment');
    }

    // Test simulateTempFluctuation updates the paired sensor
    const telemetryUpdate = await evaluate(`
      (function() {
        const initialVal = document.getElementById('sensorVal_SENS_IOT_092').innerText;
        simulateTempFluctuation();
        const newVal = document.getElementById('sensorVal_SENS_IOT_092').innerText;
        const ovVal = document.getElementById('ovTemp_SENS_IOT_092') ? document.getElementById('ovTemp_SENS_IOT_092').innerText : null;
        return {
          initialVal,
          newVal,
          ovVal,
          updated: !!newVal
        };
      })()
    `);
    console.log('Paired Sensor Telemetry Fluctuation Result:', telemetryUpdate);
    if (!telemetryUpdate.updated) throw new Error('Paired sensor did not update in telemetry simulation');

    console.log('\n=============================================');
    console.log('TEST 2: PBI 9 FREEZE EXCURSION & INCIDENT AUDIT TRAIL LOGGING');
    console.log('=============================================');

    // Trigger Cold/Freeze Excursion on BOX-MLG-04 (+1.2°C < 2.0°C)
    const coldAlarm = await evaluate(`
      (function() {
        triggerTempExcursion('BOX-MLG-04', 1.2);
        const banner = document.getElementById('tempAlarmBanner');
        const heading = document.getElementById('alarmBannerHeading').innerText;
        const severity = document.getElementById('alarmSeverityBadge').innerText;
        const tempText = document.getElementById('alarmTempRecorded').innerText;
        const logTable = document.getElementById('incidentLogTableBody');
        const firstLog = logTable ? logTable.querySelector('tr') : null;
        return {
          bannerShown: banner.style.display === 'flex',
          heading,
          severity,
          tempText,
          hasIncidentLog: !!firstLog,
          logSensor: firstLog ? firstLog.children[1].innerText.trim() : null,
          logTemp: firstLog ? firstLog.children[3].innerText.trim() : null,
          logStatus: firstLog ? firstLog.children[4].innerText.trim() : null
        };
      })()
    `);
    console.log('Freeze Excursion Result:', coldAlarm);
    if (!coldAlarm.heading.includes('Beku')) throw new Error('Cold excursion was mislabeled as heat');
    if (!coldAlarm.severity.includes('KRITIS')) throw new Error('Severity badge did not indicate KRITIS');
    if (coldAlarm.logSensor !== 'BOX-MLG-04') throw new Error('Incident log did not record correct sensor');

    // Quarantine the cold batch
    const quarantineCold = await evaluate(`
      (function() {
        quarantineAffectedBatch();
        const logTable = document.getElementById('incidentLogTableBody');
        const firstLog = logTable ? logTable.querySelector('tr') : null;
        return {
          logStatusAfter: firstLog ? firstLog.children[4].innerText.trim() : null,
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Quarantine Cold Batch Result:', quarantineCold);
    if (!quarantineCold.logStatusAfter.includes('Terkarantina')) {
      throw new Error('Incident log status did not update to Terkarantina');
    }

    console.log('\n=============================================');
    console.log('TEST 3: PBI 15 BAST SIGNATURE VALIDATION & PRINT/DYNAMIC ROUTING');
    console.log('=============================================');

    // Switch to Puskesmas user
    await evaluate(`
      (async function() {
        handleLogout();
        selectDemoRole('puskesmas');
        await handleLoginSubmit();
      })()
    `);

    // Open BAST Modal with empty signatures and try to confirm
    const emptySigRejection = await evaluate(`
      (function() {
        openBastModal();
        clearCanvasSignature('sigCanvasPuskesmas', true);
        clearCanvasSignature('sigCanvasDriver', true);
        const confirmSuccess = confirmAndPrintBast();
        const modal = document.getElementById('bastDigitalModal');
        return {
          confirmSuccess,
          modalStillOpen: modal.classList.contains('active'),
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Empty Signature Rejection Result:', emptySigRejection);
    if (emptySigRejection.confirmSuccess !== false || !emptySigRejection.modalStillOpen) {
      throw new Error('BAST accepted empty signatures');
    }
    if (emptySigRejection.toastTitle !== 'Tanda Tangan Belum Lengkap') {
      throw new Error('Expected "Tanda Tangan Belum Lengkap" error toast');
    }

    // Test Save Signature button on Petugas canvas
    const saveSigTest = await evaluate(`
      (function() {
        // Try saving empty
        const saveEmpty = saveSignature('sigCanvasPuskesmas');
        const toastEmpty = document.getElementById('toastTitle').innerText;

        // Draw demo signatures
        simulateDemoSignature();
        const saveSigned = saveSignature('sigCanvasPuskesmas');
        const badge = document.getElementById('puskSigSavedBadge');
        const toastSigned = document.getElementById('toastTitle').innerText;

        return {
          saveEmpty,
          toastEmpty,
          saveSigned,
          badgeVisible: badge ? badge.style.display !== 'none' : false,
          badgeText: badge ? badge.innerText : null,
          toastSigned
        };
      })()
    `);
    console.log('Save Signature Action Result:', saveSigTest);
    if (saveSigTest.saveEmpty !== false || saveSigTest.toastEmpty !== 'Tanda Tangan Kosong') {
      throw new Error('Save signature did not reject empty canvas');
    }
    if (saveSigTest.saveSigned !== true || !saveSigTest.badgeVisible) {
      throw new Error('Save signature did not activate saved badge');
    }

    // Verify Print Button exists
    const printBtnTest = await evaluate(`
      (function() {
        const btn = document.getElementById('btnPrintBast');
        return {
          exists: !!btn,
          text: btn ? btn.innerText.trim() : null
        };
      })()
    `);
    console.log('Print BAST Button Check:', printBtnTest);
    if (!printBtnTest.exists) throw new Error('Print BAST button missing');

    // Confirm BAST for dynamic sensor Singosari
    const dynamicBastConfirm = await evaluate(`
      (function() {
        openBastModalForSensor('BOX-MLG-04', 'TBX-MLG-04', 'Campak-Rubella (3.500 vial)', 'LOT-CR-2402-C', 'Gudang Regional Malang', 'Puskesmas Singosari');
        simulateDemoSignature();
        confirmAndPrintBast();
        return {
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Dynamic Sensor BAST Confirmation Result:', dynamicBastConfirm);
    if (!dynamicBastConfirm.toastMsg.includes('Puskesmas Singosari') || !dynamicBastConfirm.toastMsg.includes('Campak-Rubella')) {
      throw new Error('Dynamic BAST did not reflect Singosari destination in confirmation');
    }

    console.log('\n=============================================');
    console.log('ALL HARDENED PBI 7, 9, 15 TESTS PASSED SUCCESSFULLY!');
    console.log('=============================================');

    ws.close();
    chrome.kill();
    process.exit(0);

  } catch (err) {
    console.error('Test execution failed:', err);
    if (chrome) chrome.kill();
    process.exit(1);
  }
}

run();
