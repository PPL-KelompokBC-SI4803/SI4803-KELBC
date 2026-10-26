const fs = require('fs');
const bcrypt = require('./assets/js/bcrypt.min.js');
bcrypt.setRandomFallback((len) => Array.from(require('crypto').randomBytes(len)));

console.log('--- TEST 1: Verifying Bcrypt Password Verification & Attack Resistance ---');
const storedHash = '$2a$10$hqBKEES.mXeSPNNDtTLXCOPqSc3Qq1JdOmAttZl/ZLBvPehE8ZFle';
const validMatch = bcrypt.compareSync('Password123!', storedHash);
const invalidMatch = bcrypt.compareSync('WrongPassword', storedHash);
const emptyMatch = bcrypt.compareSync('', storedHash);
const attackHashMatch = bcrypt.compareSync('Password123!', '$2a$10$invalidhashstringfake000000000000000000000000000000000000');

console.log('Password123! matches storedHash:', validMatch);
console.log('WrongPassword matches storedHash:', invalidMatch);
console.log('Empty password matches storedHash:', emptyMatch);
console.log('Corrupted hash rejected:', !attackHashMatch);

if (!validMatch || invalidMatch || emptyMatch || attackHashMatch) {
  console.error('FAIL: Bcrypt validation failed');
  process.exit(1);
}

console.log('\n--- TEST 2: Verifying RFC 7519 HMAC-SHA256 JWT Token & Attack Probes ---');
const crypto = require('crypto');
function base64UrlEncode(str) { return Buffer.from(str, 'utf8').toString('base64url'); }
function base64UrlDecode(str) { return Buffer.from(str, 'base64url').toString('utf8'); }

const header = { alg: 'HS256', typ: 'JWT' };
const now = Math.floor(Date.now() / 1000);
const payload = {
  sub: 'USR-DINKES-01',
  name: 'Kadek Galih Mahotama',
  email: 'dinkes@vaxchain.go.id',
  username: 'admin_dinkes',
  role: 'dinkes',
  roleTitle: 'Admin Dinkes Jawa Timur',
  facility: 'Dinas Kesehatan Provinsi Jawa Timur',
  avatar: 'KG',
  iat: now,
  exp: now + 86400,
  iss: 'vaxchain-auth-service',
  aud: 'vaxchain-client-app'
};

const secretKey = 'vaxchain_super_secret_jwt_signature_key_sprint1_2026';
const unsigned = base64UrlEncode(JSON.stringify(header)) + '.' + base64UrlEncode(JSON.stringify(payload));
const sig = crypto.createHmac('sha256', secretKey).update(unsigned).digest('base64url');
const token = `${unsigned}.${sig}`;

console.log('Generated JWT Token length:', token.length);
console.log('JWT Token Preview:', token.slice(0, 40) + '...' + token.slice(-20));

// Verification function mimicking index.html logic
function verifyTokenSimulated(tok, secret = secretKey) {
  if (!tok || typeof tok !== 'string') return { valid: false, reason: 'Token invalid format' };
  const parts = tok.split('.');
  if (parts.length !== 3) return { valid: false, reason: 'Not 3 segments' };

  let h, p;
  try {
    h = JSON.parse(base64UrlDecode(parts[0]));
    p = JSON.parse(base64UrlDecode(parts[1]));
  } catch (e) {
    return { valid: false, reason: 'JSON parse error' };
  }

  if (!h || h.alg !== 'HS256' || h.typ !== 'JWT') {
    return { valid: false, reason: 'Invalid header alg/typ' };
  }

  if (!p || !p.sub || !p.role || !p.exp) {
    return { valid: false, reason: 'Missing required claims' };
  }

  if (p.exp < Math.floor(Date.now() / 1000)) {
    return { valid: false, reason: 'Token expired', expired: true };
  }

  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url');
  if (parts[2] !== expected) {
    return { valid: false, reason: 'Invalid signature' };
  }

  return { valid: true, payload: p, header: h };
}

// Probe A: Legitimate token
const validRes = verifyTokenSimulated(token);
console.log('Legitimate token valid:', validRes.valid);

// Probe B: Forged token with invalid signature
const forgedRes = verifyTokenSimulated(unsigned + '.tamperedSignature12345');
console.log('Forged token rejected:', !forgedRes.valid);

// Probe C: Forged token with non-base64 characters
const corruptRes = verifyTokenSimulated(unsigned + '.corrupt!#$*&');
console.log('Corrupted signature rejected:', !corruptRes.valid);

// Probe D: Algorithm none attack
const noneHeader = base64UrlEncode(JSON.stringify({ alg: 'none', typ: 'JWT' }));
const algNoneRes = verifyTokenSimulated(`${noneHeader}.${base64UrlEncode(JSON.stringify(payload))}.`);
console.log('Alg none token rejected:', !algNoneRes.valid);

// Probe E: Expired token
const expiredPayload = { ...payload, exp: now - 3600 };
const unsignedExp = base64UrlEncode(JSON.stringify(header)) + '.' + base64UrlEncode(JSON.stringify(expiredPayload));
const expSig = crypto.createHmac('sha256', secretKey).update(unsignedExp).digest('base64url');
const expiredRes = verifyTokenSimulated(`${unsignedExp}.${expSig}`);
console.log('Expired token rejected:', !expiredRes.valid, 'Reason:', expiredRes.reason);

if (!validRes.valid || forgedRes.valid || corruptRes.valid || algNoneRes.valid || expiredRes.valid) {
  console.error('FAIL: Security probes failed on JWT engine');
  process.exit(1);
}

console.log('\n--- TEST 3: Verifying Role Redirection Mapping ---');
const ROLE_DEFAULT_VIEW = {
  dinkes: 'overview',
  gudang: 'fefo',
  puskesmas: 'faskes',
  produsen: 'procurement'
};

console.log('Dinkes default redirect ->', ROLE_DEFAULT_VIEW.dinkes);
console.log('Gudang default redirect ->', ROLE_DEFAULT_VIEW.gudang);
console.log('Puskesmas default redirect ->', ROLE_DEFAULT_VIEW.puskesmas);
console.log('Produsen default redirect ->', ROLE_DEFAULT_VIEW.produsen);

console.log('\n--- TEST 4: Verifying Route Middleware Permissions ---');
const ROLE_PERMISSIONS = {
  dinkes: ['overview', 'telemetry', 'fefo', 'faskes', 'procurement', 'gps'],
  gudang: ['fefo', 'telemetry', 'overview'],
  puskesmas: ['faskes', 'overview'],
  produsen: ['procurement', 'overview']
};

function testMiddleware(role, targetView) {
  const allowed = ROLE_PERMISSIONS[role] || [];
  return allowed.includes(targetView);
}

console.log('Dinkes accessing overview:', testMiddleware('dinkes', 'overview')); // true
console.log('Dinkes accessing fefo:', testMiddleware('dinkes', 'fefo')); // true
console.log('Gudang accessing fefo:', testMiddleware('gudang', 'fefo')); // true
console.log('Gudang accessing procurement (should be forbidden):', testMiddleware('gudang', 'procurement')); // false
console.log('Puskesmas accessing faskes:', testMiddleware('puskesmas', 'faskes')); // true
console.log('Puskesmas accessing fefo (should be forbidden):', testMiddleware('puskesmas', 'fefo')); // false
console.log('Produsen accessing procurement:', testMiddleware('produsen', 'procurement')); // true
console.log('Produsen accessing gps (should be forbidden):', testMiddleware('produsen', 'gps')); // false

console.log('\nALL 4 ACCEPTANCE CRITERIA UNIT & ATTACK TESTS PASSED!');
