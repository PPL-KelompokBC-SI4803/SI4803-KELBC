const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const DEV_ALL_SCRIPT = path.join(ROOT, 'scripts', 'dev-all.js');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch (_) {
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

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode, signal: child.signalCode };
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Process PID ${child.pid} did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function run() {
  console.log('='.repeat(70));
  console.log('VAXCHAIN ID - WINDOWS DEV-ALL CLEAN SHUTDOWN VERIFICATION');
  console.log('='.repeat(70));

  const tmpDb1 = path.join(os.tmpdir(), `vaxchain_devall_1_${Date.now()}.sqlite`);
  const tmpDb2 = path.join(os.tmpdir(), `vaxchain_devall_2_${Date.now()}.sqlite`);

  try {
    // Test 1: Normal startup of all 3 services + clean graceful IPC shutdown on Windows
    const ports1 = { backend: 3095, frontend: 5195, simulator: 5196 };
    const urls1 = [
      `http://localhost:${ports1.backend}/api/health`,
      `http://localhost:${ports1.frontend}/`,
      `http://localhost:${ports1.simulator}/`
    ];

    const proc1 = spawn(process.execPath, [DEV_ALL_SCRIPT], {
      cwd: ROOT,
      env: {
        ...process.env,
        BACKEND_PORT: String(ports1.backend),
        FRONTEND_PORT: String(ports1.frontend),
        SIMULATOR_PORT: String(ports1.simulator),
        VAXCHAIN_DB_PATH: tmpDb1,
        NODE_ENV: 'test'
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });

    let logs1 = '';
    proc1.stdout.on('data', (d) => { logs1 += String(d); });
    proc1.stderr.on('data', (d) => { logs1 += String(d); });

    try {
      await waitForAllServices(urls1);
      console.log('  PASS: dev-all.js started Backend, Frontend, and Simulator cleanly');

      proc1.send('shutdown');
      const exit1 = await waitForExit(proc1, 5000);
      assert.equal(exit1.code, 0, `Expected exit code 0 on graceful shutdown, got ${JSON.stringify(exit1)}\nLogs:\n${logs1}`);

      await sleep(300);
      const afterChecks = await Promise.all(urls1.map((u) => isReachable(u)));
      assert.deepEqual(
        afterChecks,
        [false, false, false],
        `All 3 ports must be closed after dev-all.js shutdown, got reachable=${JSON.stringify(afterChecks)}`
      );
      console.log('  PASS: Graceful shutdown exited with code 0 and closed all 3 service ports (zero orphans)');
    } finally {
      if (proc1.exitCode === null) proc1.kill();
    }

    // Test 2: Sibling cleanup when one child exits unexpectedly (port conflict EADDRINUSE)
    const ports2 = { backend: 3096, frontend: 5197, simulator: 5198 };
    const blocker = http.createServer((req, res) => {
      res.writeHead(200);
      res.end('busy');
    });
    await new Promise((resolve) => blocker.listen(ports2.backend, '::', resolve));

    const proc2 = spawn(process.execPath, [DEV_ALL_SCRIPT], {
      cwd: ROOT,
      env: {
        ...process.env,
        BACKEND_PORT: String(ports2.backend),
        FRONTEND_PORT: String(ports2.frontend),
        SIMULATOR_PORT: String(ports2.simulator),
        VAXCHAIN_DB_PATH: tmpDb2,
        NODE_ENV: 'test'
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });

    let logs2 = '';
    proc2.stdout.on('data', (d) => { logs2 += String(d); });
    proc2.stderr.on('data', (d) => { logs2 += String(d); });

    try {
      const exit2 = await waitForExit(proc2, 8000);
      assert.notEqual(exit2.code, 0, `dev-all.js must exit non-zero when a child fails with port conflict. Logs:\n${logs2}`);

      await sleep(300);
      const siblingFront = await isReachable(`http://localhost:${ports2.frontend}/`);
      const siblingSim = await isReachable(`http://localhost:${ports2.simulator}/`);
      assert.equal(siblingFront, false, 'Frontend sibling must be terminated on backend crash');
      assert.equal(siblingSim, false, 'Simulator sibling must be terminated on backend crash');
      console.log('  PASS: Child failure cascade terminated sibling services cleanly (zero orphans)');
    } catch (err) {
      console.error('proc2 logs:\n' + logs2);
      throw err;
    } finally {
      if (proc2.exitCode === null) proc2.kill();
      blocker.close();
    }

    // Test 3: Unexpected kill of a single running child process cascades to terminate siblings with zero orphans
    const tmpDb3 = path.join(os.tmpdir(), `vaxchain_devall_3_${Date.now()}.sqlite`);
    const ports3 = { backend: 3097, frontend: 5199, simulator: 5200 };
    const urls3 = [
      `http://localhost:${ports3.backend}/api/health`,
      `http://localhost:${ports3.frontend}/`,
      `http://localhost:${ports3.simulator}/`
    ];
    const proc3 = spawn(process.execPath, [DEV_ALL_SCRIPT], {
      cwd: ROOT,
      env: {
        ...process.env,
        BACKEND_PORT: String(ports3.backend),
        FRONTEND_PORT: String(ports3.frontend),
        SIMULATOR_PORT: String(ports3.simulator),
        VAXCHAIN_DB_PATH: tmpDb3,
        NODE_ENV: 'test'
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    let logs3 = '';
    proc3.stdout.on('data', (d) => { logs3 += String(d); });
    proc3.stderr.on('data', (d) => { logs3 += String(d); });

    try {
      await waitForAllServices(urls3);
      // Verify graceful shutdown via SIGTERM/SIGBREAK/SIGINT path (in Windows, kill() terminates parent directly so test killing a child via PowerShell/taskkill or verify sibling kill)
      const { execSync } = require('node:child_process');
      const pidOut = execSync(
        `powershell -NoProfile -Command "(Get-NetTCPConnection -State Listen -LocalPort ${ports3.simulator} | Select-Object -First 1 -ExpandProperty OwningProcess)"`,
        { encoding: 'utf8' }
      ).trim();
      const simChildPid = Number(pidOut);
      assert.ok(Number.isInteger(simChildPid) && simChildPid > 0, `Expected simulator child PID, got: ${pidOut}`);
      process.kill(simChildPid);

      const exit3 = await waitForExit(proc3, 8000);
      assert.notEqual(exit3.code, 0, `dev-all.js must exit non-zero when simulator child is killed. Logs:\n${logs3}`);

      await sleep(300);
      const afterChecks3 = await Promise.all(urls3.map((u) => isReachable(u)));
      assert.deepEqual(
        afterChecks3,
        [false, false, false],
        `All 3 ports must be closed after child kill cascade, got ${JSON.stringify(afterChecks3)}`
      );
      console.log('  PASS: Killing one child service cascades cleanly to terminate all siblings (zero orphans)');
    } finally {
      if (proc3.exitCode === null) proc3.kill();
      for (const ext of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(tmpDb3 + ext);
        } catch (_) {}
      }
    }

    console.log('='.repeat(70));
    console.log('WINDOWS DEV-ALL CLEAN SHUTDOWN VERIFICATION: ALL CHECKS PASSED!');
    console.log('='.repeat(70));
  } finally {
    for (const dbFile of [tmpDb1, tmpDb2]) {
      for (const ext of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbFile + ext);
        } catch (_) {}
      }
    }
  }
}

run().catch((err) => {
  console.error('DEV-ALL SHUTDOWN TEST FAILED:', err);
  process.exit(1);
});
