const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

console.log('Target URL:', fileUrl);
console.log('Launching Chrome for PBI 12 verification on port 9230...');

const tempDir = path.resolve('.chrome_test_profile_pbi12');
fs.mkdirSync(tempDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9230',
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
      const res = await fetch('http://127.0.0.1:9230/json');
      const tabs = await res.json();
      console.log(`Found ${tabs.length} tabs in Chrome:`, tabs.map(t => t.title || t.url));
      const target = tabs.find(t => (t.url && t.url.includes('index.html')) || t.title.includes('VaxChain'));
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

    const ws = new WebSocket(wsUrl);
    await new Promise(r => ws.addEventListener('open', r));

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

    const evaluate = async (expr) => {
      const res = await sendCommand('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: true
      });
      if (res.exceptionDetails) {
        throw new Error(JSON.stringify(res.exceptionDetails));
      }
      return res.result.value;
    };

    await sleep(1000);

    // 1. Initial login as Dinkes & reset state for idempotent test
    console.log('\n--- STEP 1: Login as Dinkes & Initial Feed Verification ---');
    const loginResult = await evaluate(`
      (async () => {
        localStorage.removeItem(ALOKASI_KEY);
        applyAlokasiData(defaultAlokasi());
        selectDemoRole('dinkes');
        await handleLoginSubmit();
        navigateTo('faskes');
        renderAlokasi();
        return {
          role: state.role,
          activeView: state.currentView,
          alokTotal: parseInt(document.getElementById('alokTotal').innerText, 10),
          alokMenunggu: parseInt(document.getElementById('alokMenunggu').innerText, 10),
          alokDisetujui: parseInt(document.getElementById('alokDisetujui').innerText, 10),
          alokDitolak: parseInt(document.getElementById('alokDitolak').innerText, 10)
        };
      })()
    `);
    console.log('Login Dinkes Result:', loginResult);

    if (loginResult.role !== 'dinkes' || loginResult.alokTotal < 1) {
      throw new Error('Dinkes initial state invalid');
    }

    // 2. Filter Table Test
    console.log('\n--- STEP 2: Filter Feed by Status ---');
    const filterResult = await evaluate(`
      (() => {
        const sel = document.getElementById('filterStatusAlokasi');
        sel.value = 'menunggu';
        renderAlokasi();
        const rowsMenunggu = document.getElementById('puskesmasTableBody').querySelectorAll('tr').length;

        sel.value = 'disetujui';
        renderAlokasi();
        const rowsDisetujui = document.getElementById('puskesmasTableBody').querySelectorAll('tr').length;

        sel.value = 'semua';
        renderAlokasi();
        const rowsSemua = document.getElementById('puskesmasTableBody').querySelectorAll('tr').length;

        return { rowsMenunggu, rowsDisetujui, rowsSemua };
      })()
    `);
    console.log('Filter Result:', filterResult);

    // 3. Review Modal & Validation (Exceeding request & exceeding stock)
    console.log('\n--- STEP 3: Review Modal Open & Boundary Validation ---');
    const valResult = await evaluate(`
      (() => {
        openReviewModal('REQ-01');
        const modalActive = document.getElementById('reviewModal').classList.contains('active');
        const faskes = document.getElementById('rvFaskes').innerText;
        const vaksin = document.getElementById('rvVaksin').innerText;
        const requested = document.getElementById('rvDiminta').innerText;
        
        // Test submit exceeding requested qty
        document.getElementById('rvQty').value = 999999;
        submitReview('setuju');
        const errExceed = document.getElementById('rvError').innerText;

        // Test submit reject without note
        document.getElementById('rvNote').value = '';
        submitReview('tolak');
        const errRejectNoNote = document.getElementById('rvError').innerText;

        return { modalActive, faskes, vaksin, requested, errExceed, errRejectNoNote };
      })()
    `);
    console.log('Validation Result:', valResult);
    if (!valResult.errExceed || !valResult.errRejectNoNote) {
      throw new Error('Review modal validation failed');
    }

    // 4. Test Approval with Adjustment (Sesuaikan Kuota)
    console.log('\n--- STEP 4: Approve with Quota Adjustment ---');
    const adjustResult = await evaluate(`
      (() => {
        // Requested 3000 doses, adjust to 2500 doses with justification note
        document.getElementById('rvQty').value = 2500;
        document.getElementById('rvNote').value = 'Penyesuaian kuota alokasi tahap 1';
        submitReview('setuju');

        const modalClosed = !document.getElementById('reviewModal').classList.contains('active');
        const req01 = state.requests.find(r => r.id === 'REQ-01');
        const notifTop = state.notifications[0];

        return {
          modalClosed,
          status: req01.status,
          disetujui: req01.disetujui,
          catatan: req01.catatan,
          notifText: notifTop ? notifTop.html : ''
        };
      })()
    `);
    console.log('Adjust Result:', adjustResult);
    if (adjustResult.status !== 'disesuaikan' || adjustResult.disetujui !== 2500) {
      throw new Error('Quota adjustment failed');
    }

    // 5. Test Reject Requisition
    console.log('\n--- STEP 5: Reject Requisition with Reason ---');
    const rejectResult = await evaluate(`
      (() => {
        openReviewModal('REQ-02');
        document.getElementById('rvNote').value = 'Stok Puskesmas masih mencukupi hingga bulan depan';
        submitReview('tolak');

        const req02 = state.requests.find(r => r.id === 'REQ-02');
        return {
          status: req02.status,
          catatan: req02.catatan,
          alokDitolak: parseInt(document.getElementById('alokDitolak').innerText, 10)
        };
      })()
    `);
    console.log('Reject Result:', rejectResult);
    if (rejectResult.status !== 'ditolak') {
      throw new Error('Reject requisition failed');
    }

    // 6. Test Real-time Antar Tab Sync via Storage Event
    console.log('\n--- STEP 6: Cross-Tab Storage Event Synchronization ---');
    const syncResult = await evaluate(`
      (() => {
        const stored = JSON.parse(localStorage.getItem(ALOKASI_KEY));
        stored.requests.push({
          id: 'REQ-TAB-SYNC-99',
          faskes: 'Puskesmas Remote Test',
          vaksin: 'Polio Oral nOPV2',
          dosis: 500,
          tanggal: '26 Okt 2026',
          status: 'menunggu'
        });
        
        // Dispatch storage event
        window.dispatchEvent(new StorageEvent('storage', {
          key: ALOKASI_KEY,
          newValue: JSON.stringify(stored)
        }));

        const found = state.requests.some(r => r.id === 'REQ-TAB-SYNC-99');
        return { found };
      })()
    `);
    console.log('Storage Sync Result:', syncResult);
    if (!syncResult.found) {
      throw new Error('Storage event synchronization failed');
    }

    // 7. Capture Screenshot
    console.log('\n--- STEP 7: Capturing Screenshot of Dinkes Alokasi Dashboard ---');
    await sleep(400);
    const ss = await sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('chrome_verified_pbi12_alokasi.png', Buffer.from(ss.data, 'base64'));
    console.log('Saved chrome_verified_pbi12_alokasi.png');

    console.log('\n=============================================');
    console.log('ALL PBI 12 (VAX-4) E2E VERIFICATIONS PASSED IN REAL CHROME!');
    console.log('=============================================');

  } finally {
    chrome.kill();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {}
  }
}

run().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
