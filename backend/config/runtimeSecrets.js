const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
let envLoaded = false;

function loadDotEnvIfPresent() {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function getTempSecretsFilePath() {
  const workspaceHash = crypto.createHash('sha256').update(ROOT_DIR).digest('hex').slice(0, 12);
  return path.join(os.tmpdir(), `vaxchain_dev_secrets_${workspaceHash}.json`);
}

function readSharedDevSecrets() {
  const filePath = getTempSecretsFilePath();
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    // Non-fatal: corrupt or unreadable temp secret cache falls back to empty object
    return {};
  }
}

function writeSharedDevSecrets(secrets) {
  const filePath = getTempSecretsFilePath();
  try {
    fs.writeFileSync(filePath, JSON.stringify(secrets), { mode: 0o600 });
  } catch (_err) {
    // Non-fatal: fallback to in-process ephemeral key
  }
}

/**
 * Resolve a runtime secret from environment / .env, or generate an ephemeral
 * key outside the repository for local development & tests without hardcoded literals.
 */
function getRuntimeSecret(envName, { sharedDev = false } = {}) {
  loadDotEnvIfPresent();

  const existing = process.env[envName];
  if (existing && String(existing).trim()) {
    return String(existing).trim();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`[Security] Missing required environment secret: ${envName}`);
  }

  if (sharedDev && process.env.NODE_ENV !== 'test') {
    const store = readSharedDevSecrets();
    if (typeof store[envName] === 'string' && store[envName].length >= 32) {
      process.env[envName] = store[envName];
      return store[envName];
    }
    const generated = crypto.randomBytes(32).toString('hex');
    store[envName] = generated;
    writeSharedDevSecrets(store);
    process.env[envName] = generated;
    return generated;
  }

  const ephemeral = crypto.randomBytes(32).toString('hex');
  process.env[envName] = ephemeral;
  return ephemeral;
}

module.exports = {
  getRuntimeSecret,
  loadDotEnvIfPresent
};
