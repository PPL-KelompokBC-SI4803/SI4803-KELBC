const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

const tempDir = path.resolve('.chrome_test_profile_pills');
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

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getWsUrl() {
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9228/json');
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
    await sendCommand('Runtime.enable');
    await sendCommand('Page.enable');
    await sleep(1000);

    // Extract text content of all pills
    const pillData = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const pills = Array.from(document.querySelectorAll('.auth-role-pill'));
        return pills.map(p => ({
          id: p.id,
          name: p.querySelector('.role-pill-name') ? p.querySelector('.role-pill-name').innerText.trim() : null,
          hasSub: !!p.querySelector('.role-pill-sub'),
          fullText: p.innerText.trim().replace(/\\s+/g, ' ')
        }));
      })()`,
      returnByValue: true
    });

    console.log('Pill Data:', JSON.stringify(pillData.result.value, null, 2));

    // Clip screenshot of .auth-card
    const clipBox = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const el = document.querySelector('.auth-demo-section');
        const rect = el.getBoundingClientRect();
        return {
          x: rect.x - 10,
          y: rect.y - 10,
          width: rect.width + 20,
          height: rect.height + 20,
          scale: 1
        };
      })()`,
      returnByValue: true
    });

    const screenshot = await sendCommand('Page.captureScreenshot', {
      format: 'png',
      clip: clipBox.result.value
    });

    fs.writeFileSync('verified_role_pills.png', Buffer.from(screenshot.data, 'base64'));
    console.log('Screenshot saved to verified_role_pills.png');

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
