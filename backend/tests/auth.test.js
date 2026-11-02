const http = require('http');
const { app } = require('../server');
const { seedDatabase } = require('../seeders/seed_initial_data');

let server;
const PORT = 3001; // Use separate port for tests to avoid collision
const BASE_URL = `http://localhost:${PORT}/api`;

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const fullUrl = BASE_URL + (path.startsWith('/') ? path : '/' + path);
    const url = new URL(fullUrl);
    const reqHeaders = {
      'Content-Type': 'application/json',
      ...headers
    };

    const req = http.request(url, {
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json;
        try {
          json = JSON.parse(data);
        } catch (e) {
          json = data;
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: json
        });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('='.repeat(65));
  console.log('🧪 VAXCHAIN ID - BACKEND REST API & RBAC TEST SUITE');
  console.log('='.repeat(65));

  // Ensure DB has fresh seed
  seedDatabase();

  await new Promise((resolve) => {
    server = app.listen(PORT, resolve);
  });
  console.log(`[Test Server] Running on ${BASE_URL}\n`);

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${message}`);
      failed++;
    }
  }

  try {
    // 1. Healthcheck
    console.log('[1/7] Testing Health Check Endpoint...');
    const healthRes = await request('GET', '/health');
    assert(healthRes.status === 200, 'GET /api/health returns 200 OK');
    assert(healthRes.body.status === 'ok', 'Health status is "ok"');

    // 2. Login with required default users
    console.log('\n[2/7] Testing Authentication with Default RBAC Seed Users...');
    const testAccounts = [
      { email: 'admin@dinkes.go.id', expectedRole: 'dinkes' },
      { email: 'petugas@gudang.id', expectedRole: 'gudang' },
      { email: 'faskes@puskesmas.id', expectedRole: 'puskesmas' },
      { email: 'kurir@logistik.id', expectedRole: 'kurir' }
    ];

    const tokens = {};

    for (const acc of testAccounts) {
      const loginRes = await request('POST', '/auth/login', {
        email: acc.email,
        password: 'Password123!'
      });
      assert(loginRes.status === 200, `Login ${acc.email} returns 200 OK`);
      assert(loginRes.body.success === true, `Login ${acc.email} success is true`);
      assert(loginRes.body.user.role === acc.expectedRole, `User role is ${acc.expectedRole}`);
      assert(typeof loginRes.body.user.roleTitle === 'string' && loginRes.body.user.roleTitle.length > 5, `Role title returned: "${loginRes.body.user.roleTitle}"`);
      assert(typeof loginRes.body.token === 'string' && loginRes.body.token.length > 20, `Valid JWT returned for ${acc.email}`);
      tokens[acc.expectedRole] = loginRes.body.token;
    }

    // 3. Login Failure cases & edge inputs
    console.log('\n[3/8] Testing Login Rejections (Security Boundaries & Type Safety)...');
    const wrongPassRes = await request('POST', '/auth/login', {
      email: 'admin@dinkes.go.id',
      password: 'WrongPassword999!'
    });
    assert(wrongPassRes.status === 401, 'Wrong password returns 401 Unauthorized');
    assert(wrongPassRes.body.success === false, 'Wrong password success is false');

    const unknownUserRes = await request('POST', '/auth/login', {
      email: 'hacker@unknown.org',
      password: 'Password123!'
    });
    assert(unknownUserRes.status === 401, 'Unknown user returns 401 Unauthorized');

    const emptyLoginRes = await request('POST', '/auth/login', {});
    assert(emptyLoginRes.status === 400, 'Empty login payload returns 400 Bad Request');

    const nonStringPassRes = await request('POST', '/auth/login', {
      email: 'admin@dinkes.go.id',
      password: 12345
    });
    assert(nonStringPassRes.status === 400, 'Non-string password returns 400 Bad Request');

    // 4. GET /api/auth/me
    console.log('\n[4/8] Testing /api/auth/me with Bearer Token...');
    const meRes = await request('GET', '/auth/me', null, {
      'Authorization': `Bearer ${tokens['dinkes']}`
    });
    assert(meRes.status === 200, 'GET /api/auth/me with valid token returns 200 OK');
    assert(meRes.body.user.email === 'admin@dinkes.go.id', 'Profile email matches authenticated user');
    assert(typeof meRes.body.user.roleTitle === 'string', 'Profile contains valid roleTitle');

    const meUnauthorizedRes = await request('GET', '/auth/me');
    assert(meUnauthorizedRes.status === 401, 'GET /api/auth/me without token returns 401 Unauthorized');

    // 5. Protected Inventory FEFO & RoleGuard
    console.log('\n[5/8] Testing FEFO Inventory & RoleGuard Protection...');
    const fefoGudangRes = await request('GET', '/inventory/batches', null, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(fefoGudangRes.status === 200, 'Gudang role can access /api/inventory/batches');
    assert(Array.isArray(fefoGudangRes.body.data) && fefoGudangRes.body.data.length > 0, 'FEFO batches list returned');

    // Puskesmas should NOT be able to access warehouse inventory
    const fefoPuskesmasRes = await request('GET', '/inventory/batches', null, {
      'Authorization': `Bearer ${tokens['puskesmas']}`
    });
    assert(fefoPuskesmasRes.status === 403, 'Puskesmas role is blocked (403 Forbidden) from warehouse FEFO inventory');

    // 6. Inbound Batch Registration (PBI 3) & Boundaries
    console.log('\n[6/8] Testing Inbound Batch Receipt (PBI 3) & Cold Chain Boundaries...');
    const testBatchCode = 'TEST-INB-' + Date.now();
    const validInboundRes = await request('POST', '/inbound/batch', {
      batchCode: testBatchCode,
      vaccineName: 'CoronaVac 0.5ml Test',
      manufacturer: 'PT Bio Farma',
      quantity: 1500,
      expiryDate: '2026-12-31',
      arrivalTemp: 4.5,
      chamber: 'Cold Room A (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(validInboundRes.status === 201, 'Valid batch with temp 4.5°C registered successfully (201 Created)');

    // Cold chain lower boundary: exact 2.0°C (safe)
    const lowerBoundaryRes = await request('POST', '/inbound/batch', {
      batchCode: testBatchCode + '-LOW',
      vaccineName: 'Polio Oral',
      manufacturer: 'PT Bio Farma',
      quantity: 800,
      expiryDate: '2026-10-15',
      arrivalTemp: 2.0,
      chamber: 'Cold Room A (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(lowerBoundaryRes.status === 201, 'Exact lower boundary (2.0°C) accepted with 201 Created');

    // Cold chain upper boundary: exact 8.0°C (safe)
    const upperBoundaryRes = await request('POST', '/inbound/batch', {
      batchCode: testBatchCode + '-HIGH',
      vaccineName: 'Hepatitis B',
      manufacturer: 'PT Bio Farma',
      quantity: 1200,
      expiryDate: '2027-01-20',
      arrivalTemp: 8.0,
      chamber: 'Cold Room B (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(upperBoundaryRes.status === 201, 'Exact upper boundary (8.0°C) accepted with 201 Created');

    // Duplicate batch code rejection
    const duplicateRes = await request('POST', '/inbound/batch', {
      batchCode: testBatchCode,
      vaccineName: 'Duplicate Test',
      manufacturer: 'PT Bio Farma',
      quantity: 100,
      expiryDate: '2026-12-31',
      arrivalTemp: 5.0,
      chamber: 'Cold Room A (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(duplicateRes.status === 409, 'Duplicate batch code rejected with 409 Conflict');

    // 7. Unsafe Cold Chain Temp Rejections & Validation Boundaries
    console.log('\n[7/8] Testing Cold Chain Breach & Input Validation Rejections...');
    const breachedLowRes = await request('POST', '/inbound/batch', {
      batchCode: 'BREACH-LOW-' + Date.now(),
      vaccineName: 'CoronaVac 0.5ml',
      manufacturer: 'PT Bio Farma',
      quantity: 500,
      expiryDate: '2026-12-31',
      arrivalTemp: 1.9, // Unsafe! Under 2.0°C
      chamber: 'Cold Room A (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(breachedLowRes.status === 400, 'Sub-threshold temperature (1.9°C) rejected with 400 Bad Request');

    const breachedHighRes = await request('POST', '/inbound/batch', {
      batchCode: 'BREACH-HIGH-' + Date.now(),
      vaccineName: 'CoronaVac 0.5ml',
      manufacturer: 'PT Bio Farma',
      quantity: 500,
      expiryDate: '2026-12-31',
      arrivalTemp: 8.1, // Unsafe! Over 8.0°C
      chamber: 'Cold Room A (2-8°C)'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(breachedHighRes.status === 400, 'Over-threshold temperature (8.1°C) rejected with 400 Bad Request');

    const invalidDateRes = await request('POST', '/inbound/batch', {
      batchCode: 'INVALID-DATE-' + Date.now(),
      vaccineName: 'CoronaVac',
      manufacturer: 'PT Bio Farma',
      quantity: 500,
      expiryDate: 'invalid-date-format',
      arrivalTemp: 4.0,
      chamber: 'Cold Room A'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(invalidDateRes.status === 400, 'Invalid expiry date format rejected with 400 Bad Request');

    const invalidQtyRes = await request('POST', '/inbound/batch', {
      batchCode: 'INVALID-QTY-' + Date.now(),
      vaccineName: 'CoronaVac',
      manufacturer: 'PT Bio Farma',
      quantity: -50,
      expiryDate: '2026-12-31',
      arrivalTemp: 4.0,
      chamber: 'Cold Room A'
    }, {
      'Authorization': `Bearer ${tokens['gudang']}`
    });
    assert(invalidQtyRes.status === 400, 'Negative quantity rejected with 400 Bad Request');

    const forbiddenInboundRes = await request('POST', '/inbound/batch', {
      batchCode: 'FORBIDDEN-' + Date.now(),
      vaccineName: 'CoronaVac',
      manufacturer: 'PT Bio Farma',
      quantity: 500,
      expiryDate: '2026-12-31',
      arrivalTemp: 4.0,
      chamber: 'Cold Room A'
    }, {
      'Authorization': `Bearer ${tokens['puskesmas']}`
    });
    assert(forbiddenInboundRes.status === 403, 'Puskesmas role blocked (403 Forbidden) from registering inbound warehouse batches');

    // 8. High Concurrency Load Test on SQLite WAL Mode
    console.log('\n[8/8] Testing Concurrent SQLite Writes (WAL Mode & Busy Timeout)...');
    const concurrentCount = 10;
    const concurrentPromises = [];
    const baseCode = 'CONCUR-' + Date.now() + '-';

    for (let i = 0; i < concurrentCount; i++) {
      concurrentPromises.push(
        request('POST', '/inbound/batch', {
          batchCode: `${baseCode}${i}`,
          vaccineName: `Concurrency Vaccine ${i}`,
          manufacturer: 'PT Bio Farma',
          quantity: 100 * (i + 1),
          expiryDate: '2027-06-30',
          arrivalTemp: 4.0 + (i * 0.1),
          chamber: 'Cold Room A (2-8°C)'
        }, {
          'Authorization': `Bearer ${tokens['gudang']}`
        })
      );
    }

    const concurrentResults = await Promise.all(concurrentPromises);
    const all201 = concurrentResults.every(r => r.status === 201);
    assert(all201, `All ${concurrentCount} concurrent batch writes succeeded with 201 Created without SQLITE_BUSY lock errors`);

  } catch (err) {
    console.error('Unexpected test error:', err);
    failed++;
  } finally {
    server.close();
  }

  console.log('\n' + '='.repeat(65));
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(65));

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  runTests();
}

module.exports = { runTests };
