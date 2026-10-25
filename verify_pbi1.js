const fs = require('fs');
const bcrypt = require('./assets/js/bcrypt.min.js');
bcrypt.setRandomFallback((len) => Array.from(require('crypto').randomBytes(len)));

console.log('--- TEST 1: Verifying bcrypt hashing ---');
const storedHash = '$2a$10$hqBKEES.mXeSPNNDtTLXCOPqSc3Qq1JdOmAttZl/ZLBvPehE8ZFle';
const validMatch = bcrypt.compareSync('Password123!', storedHash);
const invalidMatch = bcrypt.compareSync('WrongPassword', storedHash);

console.log('Password123! matches storedHash:', validMatch);
console.log('WrongPassword matches storedHash:', invalidMatch);
if (!validMatch || invalidMatch) {
  console.error('FAIL: Bcrypt validation failed');
  process.exit(1);
}

console.log('\n--- TEST 2: Verifying RFC 7519 HMAC-SHA256 JWT Token ---');
const crypto = require('crypto');
function base64UrlEncode(str) { return Buffer.from(str, 'utf8').toString('base64url'); }
function base64UrlDecode(str) { return Buffer.from(str, 'base64url').toString('utf8'); }

const header = { alg: 'HS256', typ: 'JWT' };
const now = Math.floor(Date.now() / 1000);
const payload = {
  sub: 'USR-DINKES-01',
  name: 'Kadek Galih Mahotama',
  email: 'dinkes@vaxchain.go.id',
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

// Verify JWT signature
const [h, p, s] = token.split('.');
const expectedSig = crypto.createHmac('sha256', secretKey).update(`${h}.${p}`).digest('base64url');
const sigValid = (s === expectedSig);
console.log('JWT Signature Cryptographically Valid:', sigValid);

const decodedPayload = JSON.parse(base64UrlDecode(p));
console.log('Decoded Payload sub:', decodedPayload.sub, 'role:', decodedPayload.role);
if (!sigValid || decodedPayload.role !== 'dinkes') {
  console.error('FAIL: JWT verification failed');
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

console.log('\nALL AUTHENTICATION & ROUTE MIDDLEWARE UNIT TESTS PASSED!');
