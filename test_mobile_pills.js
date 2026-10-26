const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const htmlPath = path.resolve('index.html');
const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

const tempDir = path.resolve('.chrome_test_profile_mobile');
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

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9230/json');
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

    // Set mobile viewport 360x640
    await sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 360,
      height: 640,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(500);

    const data360 = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const pills = Array.from(document.querySelectorAll('.auth-role-pill'));
        return pills.map(p => {
          const nameEl = p.querySelector('.role-pill-name');
          return {
            id: p.id,
            pillWidth: p.offsetWidth,
            textWidth: nameEl ? nameEl.scrollWidth : 0,
            clientWidth: nameEl ? nameEl.clientWidth : 0,
            isTruncated: nameEl ? nameEl.scrollWidth > nameEl.clientWidth : false,
            text: nameEl ? nameEl.innerText : ''
          };
        });
      })()`,
      returnByValue: true
    });
    console.log('Mobile 360px Pills:', JSON.stringify(data360.result.value, null, 2));

    const clipBox360 = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const el = document.querySelector('.auth-demo-section');
        const rect = el.getBoundingClientRect();
        return {
          x: Math.max(0, rect.x - 5),
          y: Math.max(0, rect.y - 5),
          width: rect.width + 10,
          height: rect.height + 10,
          scale: 1
        };
      })()`,
      returnByValue: true
    });

    const ss360 = await sendCommand('Page.captureScreenshot', {
      format: 'png',
      clip: clipBox360.result.value
    });
    fs.writeFileSync('mobile_360_card.png', Buffer.from(ss360.data, 'base64'));
    console.log('Saved mobile_360_card.png');

    // Set mobile viewport 320x568
    await sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 320,
      height: 568,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(500);

    const data320 = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const pills = Array.from(document.querySelectorAll('.auth-role-pill'));
        return pills.map(p => {
          const nameEl = p.querySelector('.role-pill-name');
          return {
            id: p.id,
            pillWidth: p.offsetWidth,
            textWidth: nameEl ? nameEl.scrollWidth : 0,
            clientWidth: nameEl ? nameEl.clientWidth : 0,
            isTruncated: nameEl ? nameEl.scrollWidth > nameEl.clientWidth : false,
            text: nameEl ? nameEl.innerText : ''
          };
        });
      })()`,
      returnByValue: true
    });
    console.log('Mobile 320px Pills:', JSON.stringify(data320.result.value, null, 2));

    const clipBox320 = await sendCommand('Runtime.evaluate', {
      expression: `(function() {
        const el = document.querySelector('.auth-demo-section');
        const rect = el.getBoundingClientRect();
        return {
          x: Math.max(0, rect.x - 5),
          y: Math.max(0, rect.y - 5),
          width: rect.width + 10,
          height: rect.height + 10,
          scale: 1
        };
      })()`,
      returnByValue: true
    });

    const ss320 = await sendCommand('Page.captureScreenshot', {
      format: 'png',
      clip: clipBox320.result.value
    });
    fs.writeFileSync('mobile_320_card.png', Buffer.from(ss320.data, 'base64'));
    console.log('Saved mobile_320_card.png');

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
