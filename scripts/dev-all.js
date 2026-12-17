const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const { getRuntimeSecret } = require('../backend/config/runtimeSecrets');

const ROOT = path.resolve(__dirname, '..');
const sharedEnv = {
  ...process.env,
  JWT_SECRET: getRuntimeSecret('JWT_SECRET', { sharedDev: true }),
  SIMULATOR_API_KEY: getRuntimeSecret('SIMULATOR_API_KEY', { sharedDev: true })
};

const services = [
  { name: 'BACKEND', script: path.join(ROOT, 'backend', 'server.js'), color: '\x1b[36m' },
  { name: 'FRONTEND', script: path.join(ROOT, 'frontend', 'server.js'), color: '\x1b[32m' },
  { name: 'SIMULATOR', script: path.join(ROOT, 'simulator', 'server.js'), color: '\x1b[33m' }
];

const enableDbViewer =
  process.env.ENABLE_DB_VIEWER === '1' ||
  (process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'production' && process.env.DISABLE_DB_VIEWER !== '1');

if (enableDbViewer) {
  services.push({ name: 'DB-VIEWER', script: path.join(ROOT, 'db-viewer', 'server.js'), color: '\x1b[35m' });
}

const resetColor = '\x1b[0m';
const children = [];
let isShuttingDown = false;

function isChildAlive(c) {
  return c && c.exitCode === null && c.signalCode === null;
}

function forceKillSync() {
  const taskkillBin = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  for (const c of children) {
    if (!isChildAlive(c)) continue;
    try {
      c.kill();
    } catch {
      /* ignore kill failure on already-exited child */
    }
    if (process.platform === 'win32' && c.pid) {
      try {
        execFileSync(taskkillBin, ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        /* ignore taskkill failure on already-exited child */
      }
    }
  }
}

function shutdown(exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  const live = children.filter(isChildAlive);
  if (live.length === 0) {
    process.exit(exitCode);
    return;
  }

  const exitPromises = live.map(
    (c) =>
      new Promise((resolve) => {
        c.once('exit', resolve);
        try {
          if (c.connected) {
            c.send('shutdown', () => {});
          } else {
            c.kill();
          }
        } catch {
          try {
            c.kill();
          } catch {
            /* ignore fallback kill failure on already-exited child */
          }
        }
      })
  );

  const timeout = new Promise((resolve) => {
    setTimeout(() => {
      forceKillSync();
      resolve();
    }, 1500);
  });

  Promise.race([Promise.all(exitPromises), timeout]).finally(() => {
    forceKillSync();
    process.exit(exitCode);
  });
}

for (const svc of services) {
  const child = spawn(process.execPath, [svc.script], {
    cwd: ROOT,
    env: sharedEnv,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });

  const prefix = `${svc.color}[${svc.name}]${resetColor}`;
  child.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) console.log(`${prefix} ${line}`);
    }
  });
  child.stderr.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) console.error(`${prefix} ${line}`);
    }
  });
  child.on('error', () => {});
  child.on('exit', (code, signal) => {
    if (!isShuttingDown && (code !== 0 || signal !== null)) {
      console.error(`${prefix} exited unexpectedly (code=${code}, signal=${signal}); shutting down sibling services...`);
      shutdown(typeof code === 'number' && code !== 0 ? code : 1);
    }
  });
  children.push(child);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('SIGBREAK', () => shutdown(0));
process.on('SIGHUP', () => shutdown(0));
process.on('message', (msg) => {
  if (msg === 'shutdown') shutdown(0);
});
process.on('exit', forceKillSync);
