const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpDbPath = path.join(os.tmpdir(), `vaxchain_db_viewer_test_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = tmpDbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../backend/seeders/seed_initial_data');
const { startDbViewerServer } = require('../db-viewer/server');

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
  console.log('VAXCHAIN ID - SQLITE DB VIEWER TEST');
  console.log('='.repeat(70));

  seedDatabase({ reset: true });
  const server = await startDbViewerServer(0, { dbPath: tmpDbPath });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Static HTML & Meta
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.ok(htmlText.includes('Pengelola Database SQLite'));

    const metaRes = await fetch(`${base}/api/meta`);
    assert.equal(metaRes.status, 200);
    const metaJson = await metaRes.json();
    assert.equal(metaJson.data.exists, true);
    assert.equal(metaJson.data.tables.length, 24);
    console.log('  PASS: UI served & /api/meta returned 24 tables');

    // 2. Browse + Search + Structure
    const usersRes = await fetch(`${base}/api/tables/users?page=1&limit=10&search=dinkes`);
    assert.equal(usersRes.status, 200);
    const usersJson = await usersRes.json();
    assert.ok(usersJson.data.rows.length >= 1);
    assert.ok(usersJson.data.columns.some((c) => c.name === 'username'));

    // Table whitelist guard against SQL injection
    const badTableRes = await fetch(`${base}/api/tables/users;DROP%20TABLE%20users`);
    assert.equal(badTableRes.status, 404);
    console.log('  PASS: Browse, search, structure, and table-name validation');

    // 3. Row Insert, Update, Delete on regions
    const insRes = await fetch(`${base}/api/tables/regions/rows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { code: 'SDA', region_name: 'Kabupaten Sidoarjo' } })
    });
    assert.equal(insRes.status, 201);
    const insJson = await insRes.json();
    const newId = insJson.data.lastInsertRowid;
    assert.ok(newId > 0);

    const updRes = await fetch(`${base}/api/tables/regions/rows`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pk: { id: newId }, data: { region_name: 'Sidoarjo Updated' } })
    });
    assert.equal(updRes.status, 200);
    assert.equal((await updRes.json()).data.changes, 1);

    const delRes = await fetch(`${base}/api/tables/regions/rows`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pk: { id: newId } })
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).data.changes, 1);
    console.log('  PASS: Row CRUD (INSERT / PATCH / DELETE)');

    // 4. SQLite Console Query (SELECT, PRAGMA, UPDATE, Error)
    const selectRes = await fetch(`${base}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT id, code FROM regions ORDER BY id LIMIT 2;' })
    });
    assert.equal(selectRes.status, 200);
    const selectJson = await selectRes.json();
    assert.equal(selectJson.data.mode, 'rows');
    assert.equal(selectJson.data.rows.length, 2);

    const pragmaRes = await fetch(`${base}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'PRAGMA table_info(roles);' })
    });
    assert.equal(pragmaRes.status, 200);
    const pragmaJson = await pragmaRes.json();
    assert.equal(pragmaJson.data.mode, 'rows');
    assert.ok(pragmaJson.data.rows.some((r) => r.name === 'role_name'));

    const errRes = await fetch(`${base}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT * FROM tabel_fiktif;' })
    });
    assert.equal(errRes.status, 400);
    console.log('  PASS: SQL Console (SELECT, PRAGMA, invalid SQL error)');

    // 5. dev-all.js with ENABLE_DB_VIEWER=1 starts all 4 services and shuts down cleanly
    const tmpDbDevAll = path.join(os.tmpdir(), `vaxchain_devall_viewer_${Date.now()}.sqlite`);
    const ports = { backend: 3098, frontend: 5201, simulator: 5202, viewer: 5203 };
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
        VAXCHAIN_DB_PATH: tmpDbDevAll,
        ENABLE_DB_VIEWER: '1',
        NODE_ENV: 'test'
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    try {
      await waitForAllServices(urls);
      child.send('shutdown');
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Timed out waiting for dev-all exit')), 5000);
        child.once('exit', (code) => {
          clearTimeout(t);
          assert.equal(code, 0);
          resolve();
        });
      });
      await sleep(300);
      const after = await Promise.all(urls.map((u) => isReachable(u)));
      assert.deepEqual(after, [false, false, false, false]);
      console.log('  PASS: dev-all.js started all 4 services (including DB-VIEWER) and shut down cleanly');
    } finally {
      if (child.exitCode === null) child.kill();
      for (const ext of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(tmpDbDevAll + ext);
        } catch {
          // ignore cleanup
        }
      }
    }
  } finally {
    server.close();
    for (const ext of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(tmpDbPath + ext);
      } catch {
        // ignore cleanup
      }
    }
  }

  console.log('='.repeat(70));
  console.log('SQLITE DB VIEWER TEST: ALL CHECKS PASSED!');
  console.log('='.repeat(70));
}

run().catch((err) => {
  console.error('DB VIEWER TEST FAILED:', err);
  process.exit(1);
});
