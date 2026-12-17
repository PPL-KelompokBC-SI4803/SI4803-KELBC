const { execFileSync } = require('node:child_process');
const path = require('node:path');

const TARGET_PATTERN =
  /(?:scripts[\\/]dev-all\.js|backend[\\/]server\.js|frontend[\\/]server\.js|simulator[\\/]server\.js|db-viewer[\\/]server\.js)\b/i;

function getServiceLabel(commandLine) {
  if (/dev-all\.js/i.test(commandLine)) return 'dev-all';
  if (/backend[\\/]server\.js/i.test(commandLine)) return 'backend';
  if (/frontend[\\/]server\.js/i.test(commandLine)) return 'frontend';
  if (/simulator[\\/]server\.js/i.test(commandLine)) return 'simulator';
  if (/db-viewer[\\/]server\.js/i.test(commandLine)) return 'db-viewer';
  return 'service';
}

function listNodeProcessesWindows() {
  const psBin = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  const psScript =
    "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress";
  const raw = execFileSync(psBin, ['-NoProfile', '-Command', psScript], {
    encoding: 'utf8',
    windowsHide: true
  }).trim();

  if (!raw) return [];
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((item) => item && Number.isInteger(Number(item.ProcessId)))
    .map((item) => ({
      pid: Number(item.ProcessId),
      commandLine: String(item.CommandLine || '')
    }));
}

function listNodeProcessesPosix() {
  const raw = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  const results = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\d+)\s+(.*)$/.exec(trimmed);
    if (!match) continue;
    results.push({
      pid: Number(match[1]),
      commandLine: match[2]
    });
  }
  return results;
}

function listNodeProcesses() {
  if (process.platform === 'win32') {
    return listNodeProcessesWindows();
  }
  return listNodeProcessesPosix();
}

function findTargetProcesses({ extraFilter = null } = {}) {
  return listNodeProcesses().filter((proc) => {
    if (!proc.pid || proc.pid === process.pid) return false;
    if (!TARGET_PATTERN.test(proc.commandLine)) return false;
    if (typeof extraFilter === 'function' && !extraFilter(proc)) return false;
    return true;
  });
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function terminateProcessWindows(pid) {
  const taskkillBin = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  try {
    execFileSync(taskkillBin, ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    });
    return true;
  } catch {
    try {
      process.kill(pid);
      return true;
    } catch {
      return !isPidAlive(pid);
    }
  }
}

function terminateProcessPosix(pid) {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return !isPidAlive(pid);
  }
  if (!isPidAlive(pid)) return true;
  try {
    process.kill(pid, 'SIGKILL');
    return true;
  } catch {
    return !isPidAlive(pid);
  }
}

function terminatePid(pid) {
  if (!isPidAlive(pid)) return false;
  if (process.platform === 'win32') {
    return terminateProcessWindows(pid);
  }
  return terminateProcessPosix(pid);
}

function stopAllServices({ extraFilter = null, quiet = false } = {}) {
  const targets = findTargetProcesses({ extraFilter });
  if (targets.length === 0) {
    if (!quiet) {
      console.log('[VaxChain] Tidak ada service VaxChain ID yang sedang berjalan.');
    }
    return { stopped: [] };
  }

  // Terminate dev-all parents first so child trees exit cleanly before inspecting remaining processes
  targets.sort((a, b) => {
    const aIsParent = /dev-all\.js/i.test(a.commandLine) ? 0 : 1;
    const bIsParent = /dev-all\.js/i.test(b.commandLine) ? 0 : 1;
    return aIsParent - bIsParent;
  });

  const stopped = [];
  for (const proc of targets) {
    const label = getServiceLabel(proc.commandLine);
    if (terminatePid(proc.pid)) {
      stopped.push({ pid: proc.pid, label });
      if (!quiet) {
        console.log(`[VaxChain] Menghentikan ${label} (PID ${proc.pid})`);
      }
    }
  }

  if (!quiet) {
    console.log(`[VaxChain] Selesai. ${stopped.length} proses service dihentikan.`);
  }
  return { stopped };
}

if (require.main === module) {
  stopAllServices();
}

module.exports = {
  findTargetProcesses,
  stopAllServices,
  getServiceLabel
};
