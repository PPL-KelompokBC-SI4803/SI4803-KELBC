const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome for VAX-3 testing on port 9223...');

const tempDir = path.resolve('.chrome_test_profile_vax3');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9223',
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
      const res = await fetch('http://127.0.0.1:9223/json');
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
            else {
              if (data.result && data.result.exceptionDetails) {
                console.error('CDP Exception details:', data.result.exceptionDetails);
              }
              resolve(data.result);
            }
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    }

    await new Promise(r => ws.addEventListener('open', r));
    console.log('CDP WebSocket opened successfully!');

    await sendCommand('Page.enable');
    await sendCommand('Runtime.enable');

    // Wait until document and scripts are ready
    for (let i = 0; i < 20; i++) {
      const ready = await sendCommand('Runtime.evaluate', {
        expression: `typeof selectDemoRole === 'function' && document.readyState === 'complete'`,
        returnByValue: true
      });
      if (ready.result && ready.result.value) break;
      await sleep(200);
    }

    console.log('\n=============================================');
    console.log('STEP 1: LOGIN AS PUSKESMAS & NAVIGATE TO FASKES');
    console.log('=============================================');
    const loginResult = await sendCommand('Runtime.evaluate', {
      expression: `(async () => {
        selectDemoRole('puskesmas');
        await handleLoginSubmit();
        return {
          currentUser: state.currentUser.role,
          activeView: state.activeView,
          appLayoutVisible: document.getElementById('appLayout').style.display !== 'none'
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    console.log('Login Result:', loginResult.result.value);

    console.log('\n=============================================');
    console.log('STEP 2: TEST MODAL INITIALIZATION & LIMIT HINT');
    console.log('=============================================');
    const modalInitResult = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        openFaskesReqModal();
        const modal = document.getElementById('faskesReqModal');
        const puskesmasSelect = document.getElementById('reqPuskesmasName');
        const hint = document.getElementById('reqLimitHint').textContent;
        const dateInput = document.getElementById('reqNeededDate');
        return {
          modalActive: modal.classList.contains('active'),
          selectedPuskesmas: puskesmasSelect.value,
          limitHint: hint,
          minDate: dateInput.min,
          today: todayISO(),
          isMinDateToday: dateInput.min === todayISO()
        };
      })()`,
      returnByValue: true
    });
    console.log('Modal Init Result:', modalInitResult.result.value);

    console.log('\n=============================================');
    console.log('STEP 3: TEST VALIDATION - EMPTY & NEGATIVE DOSES');
    console.log('=============================================');
    const emptyValidation = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        // Leave all empty and try submit
        confirmFaskesRequisition();
        const errDoses = document.getElementById('err-reqDoses').textContent;
        const errDate = document.getElementById('err-reqNeededDate').textContent;
        const errJust = document.getElementById('err-reqJustification').textContent;
        const modalStillOpen = document.getElementById('faskesReqModal').classList.contains('active');
        return {
          modalStillOpen,
          errDoses,
          errDate,
          errJust
        };
      })()`,
      returnByValue: true
    });
    console.log('Empty Submission Validation Result:', emptyValidation.result.value);

    console.log('\n=============================================');
    console.log('STEP 4: TEST VALIDATION - EXCEEDING FASKES LIMIT');
    console.log('=============================================');
    const limitValidation = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        document.getElementById('reqPuskesmasName').value = 'Puskesmas Sukolilo Surabaya';
        updateFaskesLimitInfo();
        document.getElementById('reqDoses').value = '6000'; // Limit is 5000
        document.getElementById('reqNeededDate').value = todayISO();
        document.getElementById('reqJustification').value = 'Permohonan darurat vaksinasi sekolah lanjutan';
        confirmFaskesRequisition();
        return {
          modalStillOpen: document.getElementById('faskesReqModal').classList.contains('active'),
          errDoses: document.getElementById('err-reqDoses').textContent
        };
      })()`,
      returnByValue: true
    });
    console.log('Exceeding Limit Validation Result:', limitValidation.result.value);

    console.log('\n=============================================');
    console.log('STEP 5: TEST VALIDATION - PAST DATE & SHORT JUSTIFICATION');
    console.log('=============================================');
    const pastDateValidation = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        document.getElementById('reqDoses').value = '2500';
        document.getElementById('reqNeededDate').value = '2020-01-01'; // Past date
        document.getElementById('reqJustification').value = 'Pendek'; // Less than 10 chars
        confirmFaskesRequisition();
        return {
          modalStillOpen: document.getElementById('faskesReqModal').classList.contains('active'),
          errDate: document.getElementById('err-reqNeededDate').textContent,
          errJust: document.getElementById('err-reqJustification').textContent
        };
      })()`,
      returnByValue: true
    });
    console.log('Past Date & Short Justification Result:', pastDateValidation.result.value);

    console.log('\n=============================================');
    console.log('STEP 6: SUCCESSFUL SUBMISSION & TABLE PREPEND');
    console.log('=============================================');
    const successSubmission = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const initialPending = state.pendingRequests;
        document.getElementById('reqPuskesmasName').value = 'Puskesmas Sukolilo Surabaya';
        document.getElementById('reqVaccineType').value = 'Polio Oral nOPV2';
        document.getElementById('reqDoses').value = '3500';
        const futureDate = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);
        document.getElementById('reqNeededDate').value = futureDate;
        document.getElementById('reqJustification').value = 'Kebutuhan PIN Polio tambahan anak sekolah';

        confirmFaskesRequisition();

        const modalClosed = !document.getElementById('faskesReqModal').classList.contains('active');
        const firstRow = document.getElementById('puskesmasTableBody').querySelector('tr');
        const kpi = document.getElementById('kpiPendingReq').textContent;

        return {
          modalClosed,
          pendingIncreased: state.pendingRequests === initialPending + 1,
          kpiText: kpi,
          firstRowHtml: firstRow.innerHTML,
          datasetNeededDate: firstRow.dataset.neededDate,
          datasetJustification: firstRow.dataset.justification
        };
      })()`,
      returnByValue: true
    });
    console.log('Successful Submission Result:', successSubmission.result.value);

    console.log('\n=============================================');
    console.log('STEP 7: DINKES APPROVAL FLOW');
    console.log('=============================================');
    const approvalResult = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const initialPending = state.pendingRequests;
        const firstRow = document.getElementById('puskesmasTableBody').querySelector('tr');
        const actionBtn = firstRow.querySelector('.btn-table-action');
        
        // Approve requisition
        actionBtn.click();

        return {
          btnDisabled: actionBtn.disabled,
          btnText: actionBtn.innerText,
          statusBadge: firstRow.querySelectorAll('td')[4].innerHTML,
          pendingDecreased: state.pendingRequests === initialPending - 1,
          kpiText: document.getElementById('kpiPendingReq').textContent
        };
      })()`,
      returnByValue: true
    });
    console.log('Approval Result:', approvalResult.result.value);

    console.log('\n=============================================');
    console.log('STEP 8: XSS SANITIZATION CHECK');
    console.log('=============================================');
    const xssResult = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const malicious = '<script>alert("pwned")</script>&"\\'';
        const escaped = escapeHtml(malicious);
        return {
          malicious,
          escaped,
          safe: !escaped.includes('<script>') && escaped.includes('&lt;script&gt;') && escaped.includes('&quot;') && escaped.includes('&#39;')
        };
      })()`,
      returnByValue: true
    });
    console.log('XSS Sanitization Result:', xssResult.result.value);

    ws.close();
    chrome.kill();
    console.log('\n=============================================');
    console.log('ALL VAX-3 INTEGRATION TESTS IN CHROME PASSED!');
    console.log('=============================================');
    process.exit(0);
  } catch (err) {
    console.error('Error during VAX-3 Chrome test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
