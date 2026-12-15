const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Launching Chrome for Edge Cases & Cross-Table Sync Verification on port 9224...');

const tempDir = path.resolve('.chrome_test_profile_edge');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9224',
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
      const res = await fetch('http://127.0.0.1:9224/json');
      const tabs = await res.json();
      const target = tabs.find(t => t.url.includes('index.html') || t.type === 'page');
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
    console.log('Connected to Chrome CDP WebSocket successfully.');

    await sendCommand('Page.enable');
    await sendCommand('Runtime.enable');

    for (let i = 0; i < 20; i++) {
      const ready = await sendCommand('Runtime.evaluate', {
        expression: `typeof selectDemoRole === 'function' && document.readyState === 'complete'`,
        returnByValue: true
      });
      if (ready.result && ready.result.value) break;
      await sleep(200);
    }

    console.log('\n--- TEST A: Live oninput Error Clearing in Modal ---');
    const oninputTest = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        selectDemoRole('puskesmas');
        openFaskesReqModal();
        // Trigger validation errors
        confirmFaskesRequisition();
        const initialInvalid = document.getElementById('reqDoses').classList.contains('invalid');
        
        // Type into reqDoses
        const inputDoses = document.getElementById('reqDoses');
        inputDoses.value = '1000';
        inputDoses.dispatchEvent(new Event('input', { bubbles: true }));

        return {
          initialInvalid,
          clearedOnInput: !inputDoses.classList.contains('invalid'),
          errTextCleared: document.getElementById('err-reqDoses').textContent === ''
        };
      })()`,
      returnByValue: true
    });
    console.log('Result A (Live oninput error clearing):', oninputTest.result.value);
    if (!oninputTest.result.value.clearedOnInput) throw new Error('Live oninput did not clear error');

    console.log('\n--- TEST B: Cross-Table Prepend & Synchronization ---');
    const crossTableTest = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        // Submit valid requisition
        document.getElementById('reqPuskesmasName').value = 'Puskesmas Kepanjen';
        document.getElementById('reqVaccineType').value = 'BCG Freeze-Dried';
        document.getElementById('reqDoses').value = '2000';
        document.getElementById('reqNeededDate').value = todayISO();
        document.getElementById('reqJustification').value = 'Permohonan tambahan logistik terpadu';
        confirmFaskesRequisition();

        const faskesRow = document.getElementById('puskesmasTableBody').querySelector('tr');
        const overviewRow = document.getElementById('overviewRequisitionTableBody').querySelector('tr');

        const faskesStrong = faskesRow.querySelector('strong').innerText;
        const overviewStrong = overviewRow.querySelector('strong').innerText;
        const faskesSubtext = faskesRow.querySelector('.cell-subtext').innerText;

        return {
          faskesStrong,
          overviewStrong,
          bothHaveRow: faskesStrong === 'Puskesmas Kepanjen' && overviewStrong === 'Puskesmas Kepanjen',
          hasSubtext: faskesSubtext.includes('Butuh:')
        };
      })()`,
      returnByValue: true
    });
    console.log('Result B (Cross-Table Prepend):', crossTableTest.result.value);
    if (!crossTableTest.result.value.bothHaveRow) throw new Error('Prepend failed to sync across both tables');

    console.log('\n--- TEST C: Cross-Table Approval & Double-Decrement Prevention ---');
    const crossApprovalTest = await sendCommand('Runtime.evaluate', {
      expression: `(() => {
        const kpiBefore = state.pendingRequests;
        // Approve Puskesmas Kepanjen from Overview table
        const ovRow = document.getElementById('overviewRequisitionTableBody').querySelector('tr');
        const ovBtn = ovRow.querySelector('.btn-table-action');
        ovBtn.click();

        // Check if Faskes table row was synchronized and disabled
        const faskesRow = document.getElementById('puskesmasTableBody').querySelector('tr');
        const faskesBtn = faskesRow.querySelector('.btn-table-action');
        const faskesBadge = faskesRow.querySelectorAll('td')[4].innerHTML;

        const kpiAfter = state.pendingRequests;

        return {
          ovBtnDisabled: ovBtn.disabled,
          faskesBtnDisabled: faskesBtn.disabled,
          faskesBadge,
          pendingDecreasedOnce: kpiAfter === kpiBefore - 1
        };
      })()`,
      returnByValue: true
    });
    console.log('Result C (Cross-Table Approval Sync):', crossApprovalTest.result.value);
    if (!crossApprovalTest.result.value.faskesBtnDisabled) throw new Error('Cross-table approval sync failed');

    ws.close();
    chrome.kill();
    console.log('\n=============================================');
    console.log('ALL CHROME EDGE CASE TESTS PASSED!');
    console.log('=============================================');
    process.exit(0);
  } catch (err) {
    console.error('Error in Chrome Edge Cases test:', err);
    chrome.kill();
    process.exit(1);
  }
}

run();
