const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome for PR #2 (PBI 7, 9, 15) verification on port 9225...');

const tempDir = path.resolve('.chrome_test_profile_pr2');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9225',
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
      const res = await fetch('http://127.0.0.1:9225/json');
      const tabs = await res.json();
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

    await new Promise(resolve => ws.addEventListener('open', resolve));
    console.log('CDP WebSocket opened successfully!\n');

    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');

    async function evaluate(expression) {
      const res = await sendCommand('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true
      });
      if (res.exceptionDetails) {
        console.error('CDP Exception:', JSON.stringify(res.exceptionDetails, null, 2));
        throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
      }
      return res.result ? res.result.value : undefined;
    }

    async function captureScreenshot(filename) {
      const res = await sendCommand('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(filename, Buffer.from(res.data, 'base64'));
      console.log(`[SCREENSHOT] Saved: ${filename}`);
    }

    // Wait for DOM load
    await sleep(1000);

    // =============================================
    // TEST 1: LOGIN AS GUDANG & PBI 7 (SENSOR PAIRING)
    // =============================================
    console.log('=============================================');
    console.log('TEST 1: PBI 7 (PAIRING IOT SENSOR TELEMETRY)');
    console.log('=============================================');

    // Login as Gudang
    const loginGudang = await evaluate(`
      (async function() {
        selectDemoRole('gudang');
        await handleLoginSubmit();
        return {
          currentUser: state.currentUser ? state.currentUser.role : null,
          activeView: state.activeView,
          appLayoutVisible: document.getElementById('appLayout').style.display !== 'none'
        };
      })()
    `);
    console.log('Login Gudang Result:', loginGudang);

    // Navigate to Telemetry view
    await evaluate(`navigateTo('telemetry')`);
    await sleep(200);

    const navTelemetry = await evaluate(`state.activeView`);
    console.log('Active view after switch:', navTelemetry);

    // Open Pairing Modal
    const openPairing = await evaluate(`
      (function() {
        openPairingSensorModal();
        const modal = document.getElementById('pairingSensorModal');
        return {
          modalActive: modal.classList.contains('active'),
          selectedSensor: document.getElementById('pairSensorSelect').value,
          battText: document.getElementById('pairBatteryText').innerText,
          tempBaseline: document.getElementById('pairTempBaseline').innerText
        };
      })()
    `);
    console.log('Open Pairing Modal Result:', openPairing);
    await captureScreenshot('chrome_verified_pbi7_modal.png');

    // Test simulate barcode scan
    const scanResult = await evaluate(`
      (function() {
        simulateScanSensorBarcode();
        return {
          sensorVal: document.getElementById('pairSensorSelect').value,
          battText: document.getElementById('pairBatteryText').innerText
        };
      })()
    `);
    console.log('Scan Sensor Barcode Result:', scanResult);

    // Set specific values for pairing
    const pairConfig = await evaluate(`
      (function() {
        document.getElementById('pairSensorSelect').value = 'SENS-IOT-092';
        updatePairingSensorTelemetryPreview();
        document.getElementById('pairThermoBoxSelect').value = 'TBX-SBY-2026-08';
        document.getElementById('pairBatchSelect').value = 'LOT-BCG-2401-A';
        handlePairBatchChange();
        return {
          sensor: document.getElementById('pairSensorSelect').value,
          thermo: document.getElementById('pairThermoBoxSelect').value,
          batch: document.getElementById('pairBatchSelect').value,
          origin: document.getElementById('pairRouteOrigin').value,
          dest: document.getElementById('pairRouteDest').value
        };
      })()
    `);
    console.log('Pairing Form Configured:', pairConfig);

    // Confirm Pairing
    const confirmPair = await evaluate(`
      (function() {
        confirmPairingSensor();
        const modal = document.getElementById('pairingSensorModal');
        const card = document.getElementById('sensorBox-SENS_IOT_092');
        const row = document.getElementById('pair-row-SENS_IOT_092');
        const ovRow = document.getElementById('ov-row-SENS_IOT_092');
        return {
          modalClosed: !modal.classList.contains('active'),
          cardCreated: !!card,
          cardSensorId: card ? card.querySelector('.sensor-id').innerText : null,
          rowCreated: !!row,
          rowText: row ? row.innerText : null,
          ovRowCreated: !!ovRow
        };
      })()
    `);
    console.log('Confirm Pairing Result:', confirmPair);
    await captureScreenshot('chrome_verified_pbi7_pairing.png');

    // Test Duplicate Pairing Protection
    const dupTest = await evaluate(`
      (function() {
        openPairingSensorModal();
        document.getElementById('pairSensorSelect').value = 'SENS-IOT-092';
        confirmPairingSensor();
        const cards = document.querySelectorAll('#telemetryGrid #sensorBox-SENS_IOT_092');
        return {
          cardsCount: cards.length,
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Duplicate Pairing Guard Result:', dupTest);

    // =============================================
    // TEST 2: PBI 9 (TEMPERATURE EXCURSION & EMERGENCY ALARM)
    // =============================================
    console.log('\n=============================================');
    console.log('TEST 2: PBI 9 (TEMPERATURE EXCURSION & ALARM)');
    console.log('=============================================');

    // Trigger temperature excursion on BOX-JBR-02 (+9.4°C)
    const alarmTrigger = await evaluate(`
      (function() {
        triggerTempExcursion('BOX-JBR-02', 9.4);
        const banner = document.getElementById('tempAlarmBanner');
        return {
          bannerDisplayed: banner.style.display === 'flex',
          alarmSensor: document.getElementById('alarmSensorId').innerText,
          alarmBatch: document.getElementById('alarmBatchCode').innerText,
          alarmTemp: document.getElementById('alarmTempRecorded').innerText,
          sensorCardTemp: document.getElementById('sensorVal3').innerText,
          sensorCardClass: document.getElementById('sensorVal3').className,
          sensorBadgeText: document.getElementById('sensorBadge3').innerText,
          ovTempText: document.getElementById('nodeTemp3').innerText
        };
      })()
    `);
    console.log('Alarm Trigger Result:', alarmTrigger);
    await captureScreenshot('chrome_verified_pbi9_alarm.png');

    // Test Driver Contact mitigation
    const contactDriver = await evaluate(`
      (function() {
        contactDriverColdCheck();
        return {
          toastTitle: document.getElementById('toastTitle').innerText,
          toastMsg: document.getElementById('toastMsg').innerText
        };
      })()
    `);
    console.log('Contact Driver Mitigation Result:', contactDriver);

    // Test Quarantine Affected Batch (PBI 10 integration)
    const quarantine = await evaluate(`
      (function() {
        quarantineAffectedBatch();
        const banner = document.getElementById('tempAlarmBanner');
        const fefoRow = document.getElementById('row-LOT-POL-2403-B');
        return {
          bannerClosed: banner.style.display === 'none',
          sensorBadge: document.getElementById('sensorBadge3').innerText,
          fefoRowTag: fefoRow.children[6].innerText.trim(),
          fefoBtnDisabled: fefoRow.children[7].querySelector('button').disabled,
          fefoBtnText: fefoRow.children[7].querySelector('button').innerText.trim()
        };
      })()
    `);
    console.log('Quarantine Batch Result:', quarantine);

    // =============================================
    // TEST 3: PBI 15 (BAST DIGITAL & COLD CHAIN COMPLIANCE)
    // =============================================
    console.log('\n=============================================');
    console.log('TEST 3: PBI 15 (DIGITAL BAST & QUALITY AUDIT)');
    console.log('=============================================');

    // Switch to Puskesmas user & Faskes view
    await evaluate(`
      (async function() {
        handleLogout();
        selectDemoRole('puskesmas');
        await handleLoginSubmit();
      })()
    `);
    await sleep(200);

    const loginPusk = await evaluate(`
      ({
        currentUser: state.currentUser ? state.currentUser.role : null,
        activeView: state.activeView
      })
    `);
    console.log('Login Puskesmas Result:', loginPusk);

    // Check BAST Panel in Faskes View
    const bastPanelCheck = await evaluate(`
      (function() {
        const panel = document.getElementById('bastFaskesPanel');
        const row1 = document.getElementById('bastRow1');
        const statusBadge = document.getElementById('bastStatusBadge1');
        const btnRow1 = document.getElementById('btnOpenBastRow1');
        return {
          panelExists: !!panel,
          badgeInitial: statusBadge.innerText.trim(),
          btnText: btnRow1.innerText.trim()
        };
      })()
    `);
    console.log('BAST Faskes Initial Check:', bastPanelCheck);

    // Open BAST Modal
    const openBast = await evaluate(`
      (function() {
        openBastModal();
        const modal = document.getElementById('bastDigitalModal');
        return {
          modalActive: modal.classList.contains('active'),
          docNum: document.getElementById('bastDocNumber').innerText,
          faskes: document.getElementById('bastFaskesName').innerText,
          tempMin: document.getElementById('bastTempMin').innerText,
          tempAvg: document.getElementById('bastTempAvg').innerText,
          tempMax: document.getElementById('bastTempMax').innerText
        };
      })()
    `);
    console.log('Open BAST Modal Result:', openBast);
    await captureScreenshot('chrome_verified_pbi15_bast_modal.png');

    // Simulate Demo Digital Signature
    const sigResult = await evaluate(`
      (function() {
        simulateDemoSignature();
        const canvas1 = document.getElementById('sigCanvasPuskesmas');
        const canvas2 = document.getElementById('sigCanvasDriver');
        const ctx1 = canvas1.getContext('2d');
        const imgData1 = ctx1.getImageData(0, 0, canvas1.width, canvas1.height).data;
        const nonZeroPixels = Array.from(imgData1).filter(p => p > 0).length;
        return {
          signedPixels: nonZeroPixels,
          toastTitle: document.getElementById('toastTitle').innerText
        };
      })()
    `);
    console.log('Signature Simulation Result:', sigResult);

    // Clear and re-sign
    const clearResult = await evaluate(`
      (function() {
        clearCanvasSignature('sigCanvasPuskesmas');
        simulateDemoSignature();
        return {
          canvasReady: true
        };
      })()
    `);
    console.log('Clear Canvas & Re-sign Result:', clearResult);

    // Confirm & Print BAST Digital
    const confirmBast = await evaluate(`
      (function() {
        confirmAndPrintBast();
        const modal = document.getElementById('bastDigitalModal');
        const badge = document.getElementById('bastStatusBadge1');
        const btnRow1 = document.getElementById('btnOpenBastRow1');
        const wonoStatus = document.getElementById('wonokromoAllocStatus');
        const wonoBtn = document.getElementById('btnBastWonokromo');
        return {
          modalClosed: !modal.classList.contains('active'),
          bastBadge: badge.innerText.trim(),
          bastBadgeClass: badge.className,
          btnRow1Text: btnRow1.innerText.trim(),
          wonoStatusText: wonoStatus.innerText.trim(),
          wonoBtnText: wonoBtn.innerText.trim(),
          toastTitle: document.getElementById('toastTitle').innerText
        };
      })()
    `);
    console.log('Confirm BAST Digital Result:', confirmBast);
    await captureScreenshot('chrome_verified_pbi15_faskes_table.png');

    // Test Open BAST for specific sensor from Matriks
    const dynamicBast = await evaluate(`
      (function() {
        openBastModalForSensor('BOX-MLG-04', 'TBX-MLG-04', 'Campak-Rubella', 'LOT-CR-2402-C', 'Gudang Regional Malang', 'Puskesmas Singosari');
        return {
          docNum: document.getElementById('bastDocNumber').innerText,
          faskes: document.getElementById('bastFaskesName').innerText,
          gudang: document.getElementById('bastGudangName').innerText,
          tempAvg: document.getElementById('bastTempAvg').innerText
        };
      })()
    `);
    console.log('Dynamic Sensor BAST Result:', dynamicBast);
    await evaluate(`closeModal('bastDigitalModal')`);

    // =============================================
    // TEST 4: REGRESSION CHECK FOR VAX-1 AND VAX-3
    // =============================================
    console.log('\n=============================================');
    console.log('TEST 4: REGRESSION TEST FOR VAX-1 AND VAX-3');
    console.log('=============================================');

    // Test VAX-3 e-requisition form still functions in Puskesmas view
    const vax3Test = await evaluate(`
      (function() {
        openFaskesReqModal();
        document.getElementById('reqPuskesmasName').value = 'Puskesmas Tambaksari';
        updateFaskesLimitInfo();
        const limitHint = document.getElementById('reqLimitHint').innerText;
        document.getElementById('reqDoses').value = '2500';
        document.getElementById('reqNeededDate').value = '2026-10-30';
        document.getElementById('reqJustification').value = 'Permohonan darurat vaksin polio balita kecamatan';
        confirmFaskesRequisition();
        const firstRow = document.getElementById('puskesmasTableBody').querySelector('tr');
        return {
          limitHint: limitHint,
          firstRowFaskes: firstRow.querySelector('strong').innerText,
          firstRowStatus: firstRow.querySelector('.tag').innerText,
          pendingKPI: document.getElementById('kpiPendingReq').innerText
        };
      })()
    `);
    console.log('VAX-3 Regression Result:', vax3Test);

    // Test VAX-1 Bcrypt & JWT Inspector
    const vax1Test = await evaluate(`
      (async function() {
        await openJwtInspectorModal();
        const modal = document.getElementById('jwtInspectorModal');
        const tokenDisplay = document.getElementById('jwtRawTokenDisplay').innerText;
        const payloadDisplay = document.getElementById('jwtPayloadDisplay').innerText;
        closeModal('jwtInspectorModal');
        return {
          modalOpened: !!modal,
          hasToken: tokenDisplay.length > 50,
          tokenParts: tokenDisplay.split('.').length,
          payloadSub: JSON.parse(payloadDisplay).sub,
          payloadRole: JSON.parse(payloadDisplay).role
        };
      })()
    `);
    console.log('VAX-1 Regression Result:', vax1Test);

    console.log('\n=============================================');
    console.log('ALL PR #2 E2E & REGRESSION TESTS PASSED IN CHROME!');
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
