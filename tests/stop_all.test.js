const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { findTargetProcesses, stopAllServices, getServiceLabel } = require('../scripts/stop-all');

const ROOT = path.resolve(__dirname, '..');
const DEV_ALL_SCRIPT = path.join(ROOT, 'scripts', 'dev-all.js');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForAllServices(urls, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const checks = await Promise.all(urls.map((u) => isReachable(u)));
    if (checks.every(Boolean)) return true;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for services: ${urls.join(', ')}`);
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - STOP-ALL VERIFICATION');
  console.log('='.repeat(70));

  assert.equal(getServiceLabel('node scripts/dev-all.js'), 'dev-all');
  assert.equal(getServiceLabel('node backend\\server.js'), 'backend');
  assert.equal(getServiceLabel('node frontend/server.js'), 'frontend');
  assert.equal(getServiceLabel('node simulator/server.js'), 'simulator');
  assert.equal(getServiceLabel('node db-viewer/server.js'), 'db-viewer');

  const tmpDb = path.join(os.tmpdir(), `vaxchain_stopall_${Date.now()}.sqlite`);
  const ports = { backend: 3099, frontend: 5204, simulator: 5205, viewer: 5206 };
  const urls = [
    `http://localhost:${ports.backend}/api/health`,
    `http://localhost:${ports.frontend}/`,
    `http://localhost:${ports.simulator}/`,
    `http://localhost:${ports.viewer}/api/meta`
  ];

  const child = spawn(process.execPath, [DEV_ALL_SCRIPT], {
    cwd: ROOT,
    env: {
      ...process.env,
      BACKEND_PORT: String(ports.backend),
      FRONTEND_PORT: String(ports.frontend),
      SIMULATOR_PORT: String(ports.simulator),
      DB_VIEWER_PORT: String(ports.viewer),
      VAXCHAIN_DB_PATH: tmpDb,
      ENABLE_DB_VIEWER: '1',
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForAllServices(urls);
    const detected = findTargetProcesses({ extraFilter: (p) => p.pid === child.pid });
    assert.equal(detected.length, 1, 'Expected dev-all test process to be detected');

    const { stopped } = stopAllServices({
      extraFilter: (p) => p.pid === child.pid,
      quiet: true
    });
    assert.equal(stopped.length, 1);
    assert.equal(stopped[0].label, 'dev-all');

    await sleep(400);
    const afterChecks = await Promise.all(urls.map((u) => isReachable(u)));
    assert.deepEqual(
      afterChecks,
      [false, false, false, false],
      `All 4 test ports must be closed after stopAllServices, got ${JSON.stringify(afterChecks)}`
    );
    console.log('  PASS: stopAllServices stopped dev-all + all 4 child service ports cleanly');
  } finally {
    if (child.exitCode === null) child.kill();
    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(tmpDb + ext);
      } catch {
        // ignore cleanup
      }
    }
  }

  console.log('='.repeat(70));
  console.log('STOP-ALL VERIFICATION: ALL CHECKS PASSED!');
  console.log('='.repeat(70));
}

run().catch((err) => {
  console.error('STOP-ALL TEST FAILED:', err);
  process.exit(1);
});
