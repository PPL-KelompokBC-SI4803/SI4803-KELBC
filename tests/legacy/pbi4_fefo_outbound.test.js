const fs = require('fs');
const path = require('path');
const http = require('http');
const { app } = require('./backend/server');
const { db } = require('./backend/config/database');
const { seedDatabase } = require('./backend/seeders/seed_initial_data');
const VaxChainFEFO = require('./public/js/modules/fefo');

const PORT = 3002;
const BASE_URL = `http://localhost:${PORT}/api`;

function request(method, routePath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const fullUrl = BASE_URL + (routePath.startsWith('/') ? routePath : '/' + routePath);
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

async function runTestSuite() {
  console.log('='.repeat(70));
  console.log('🧪 PBI 4 (PPLBC-4) TEST SUITE: FEFO OUTBOUND & MULTI-BATCH ALLOCATION');
  console.log('='.repeat(70));

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${message}`);
      failed++;
      process.exitCode = 1;
    }
  }

  // =========================================================================
  // [1/8] VERIFIKASI ELEMEN DOM & MODAL FEFO DI index.html
  // =========================================================================
  console.log('\n[1/8] Verifikasi Struktur Elemen DOM FEFO & Outbound Modal di index.html:');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

  const requiredDomIds = [
    'outboundFefoModal',
    'fefoVaccineSelect',
    'outboundDestinationFacility',
    'fefoQtyInput',
    'outboundNotesInput',
    'fefoRecommendationBox',
    'fefoRecommendationContent',
    'fefoQuarantineAlert',
    'fefoWaterfallTableContainer',
    'btnConfirmOutbound',
    'fefoTableBody',
    'outboundHistoryPanel',
    'outboundHistoryTable',
    'outboundHistoryTableBody',
    'outboundHistoryCount',
    'kpiTotalStok'
  ];

  for (const id of requiredDomIds) {
    const exists = html.includes(`id="${id}"`);
    assert(exists, `Elemen #${id} wajib ada pada DOM`);
  }

  // =========================================================================
  // [2/8] VERIFIKASI PURE FUNCTION ALGORITMA WATERFALL FEFO (fefo.js)
  // =========================================================================
  console.log('\n[2/8] Verifikasi Logika FEFO Waterfall & Date Parsing (public/js/modules/fefo.js):');

  const mockBatches = [
    { id: 1, batch_code: 'QUAR-01', vaccine_name: 'CoronaVac 0.5ml', expiry_date: '2026-05-10', quantity: 1000, status: 'Terkarantina' },
    { id: 2, batch_code: 'BATCH-A1', vaccine_name: 'CoronaVac 0.5ml', expiry_date: '2026-06-15', quantity: 2400, status: 'Tersedia' },
    { id: 3, batch_code: 'BATCH-A2', vaccine_name: 'CoronaVac 0.5ml', expiry_date: '2026-09-20', quantity: 3000, status: 'Tersedia' },
    { id: 4, batch_code: 'BATCH-A3', vaccine_name: 'CoronaVac 0.5ml', expiry_date: '2026-12-30', quantity: 1500, status: 'Tersedia' }
  ];

  // Test 2.1: Single-Batch Allocation
  const singleRes = VaxChainFEFO.calculateWaterfall(mockBatches, 'CoronaVac', 1000);
  assert(singleRes.isSufficient === true, 'Single-batch allocation mencukupi permintaan');
  assert(singleRes.isMultiBatch === false, 'Single-batch allocation bukan multi-batch');
  assert(singleRes.allocations.length === 1, 'Hanya 1 batch yang dialokasikan');
  assert(singleRes.allocations[0].batchCode === 'BATCH-A1', 'Batch A1 prioritas utama FEFO');
  assert(singleRes.allocations[0].allocatedQuantity === 1000, 'Dosis dialokasikan tepat 1000');
  assert(singleRes.allocations[0].remainingQuantity === 1400, 'Sisa kuota batch A1 adalah 1400');

  // Test 2.2: Multi-Batch Waterfall Split
  const multiRes = VaxChainFEFO.calculateWaterfall(mockBatches, 'CoronaVac', 3500);
  assert(multiRes.isSufficient === true, 'Multi-batch waterfall mencukupi permintaan 3500');
  assert(multiRes.isMultiBatch === true, 'Permintaan 3500 terdeteksi sebagai multi-batch');
  assert(multiRes.allocations.length === 2, 'Dialokasikan ke tepat 2 batch (A1 dan A2)');
  assert(multiRes.allocations[0].batchCode === 'BATCH-A1' && multiRes.allocations[0].allocatedQuantity === 2400, 'Batch A1 dihabiskan 2400 dosis');
  assert(multiRes.allocations[1].batchCode === 'BATCH-A2' && multiRes.allocations[1].allocatedQuantity === 1100, 'Sisa 1100 dosis diambil dari Batch A2');
  assert(multiRes.allocations[1].remainingQuantity === 1900, 'Sisa kuota Batch A2 adalah 1900');

  // Test 2.3: Pemblokiran Mutlak Batch Terkarantina
  assert(multiRes.quarantinedSkipped.length === 1, 'Batch terkarantina terdeteksi dan dilewati');
  assert(multiRes.quarantinedSkipped[0].batchCode === 'QUAR-01', 'Batch QUAR-01 dilewati dari waterfall');
  assert(!multiRes.allocations.some(a => a.batchCode === 'QUAR-01'), 'QUAR-01 tidak masuk daftar alokasi');

  // Test 2.4: Insufficient Stock
  const overRes = VaxChainFEFO.calculateWaterfall(mockBatches, 'CoronaVac', 10000);
  assert(overRes.isSufficient === false, 'Permintaan 10000 dosis ditandai isSufficient = false');
  assert(overRes.unallocatedQuantity === 3100, 'Kekurangan kuota terhitung tepat 3100');

  // Test 2.5: Parsing Tanggal Format Indonesia (Mei, Okt, Des)
  const indoBatches = [
    { batchCode: 'B-DES', vaccineName: 'Polio', expiryDate: '19 Des 2027', quantity: 500, status: 'Tersedia' },
    { batchCode: 'B-MEI', vaccineName: 'Polio', expiryDate: '10 Mei 2026', quantity: 500, status: 'Tersedia' },
    { batchCode: 'B-OKT', vaccineName: 'Polio', expiryDate: '15 Okt 2026', quantity: 500, status: 'Tersedia' }
  ];
  const indoRes = VaxChainFEFO.calculateWaterfall(indoBatches, 'Polio', 600);
  assert(indoRes.allocations.length === 2, 'Waterfall alokasi format tanggal Indonesia membagi ke 2 batch');
  assert(indoRes.allocations[0].batchCode === 'B-MEI', 'Batch Mei 2026 diprioritaskan pertama');
  assert(indoRes.allocations[1].batchCode === 'B-OKT', 'Batch Okt 2026 diprioritaskan kedua');

  // Test 2.6: Input invalid (kuota 0 atau negatif)
  const invalidRes = VaxChainFEFO.calculateWaterfall(mockBatches, 'CoronaVac', 0);
  assert(invalidRes.allocations.length === 0, 'Permintaan 0 dosis menghasilkan 0 alokasi');
  assert(invalidRes.isSufficient === false, 'Permintaan 0 dosis ditandai isSufficient = false');

  // =========================================================================
  // SETUP TEST SERVER & AUTHENTICATION
  // =========================================================================
  console.log('\n[3/8] Setup Test Server & Verifikasi RoleGuard RBAC:');
  seedDatabase();
  db.exec('DELETE FROM outbound_items; DELETE FROM outbound_transactions;');

  const server = await new Promise(resolve => {
    const s = app.listen(PORT, () => resolve(s));
  });

  // Login gudang
  const loginGudang = await request('POST', '/auth/login', {
    email: 'petugas@gudang.id',
    password: 'Password123!'
  });
  const gudangToken = loginGudang.body.token;

  // Login dinkes
  const loginDinkes = await request('POST', '/auth/login', {
    email: 'admin@dinkes.go.id',
    password: 'Password123!'
  });
  const dinkesToken = loginDinkes.body.token;

  // Login puskesmas (role 3)
  const loginPuskesmas = await request('POST', '/auth/login', {
    email: 'faskes@puskesmas.id',
    password: 'Password123!'
  });
  const puskesmasToken = loginPuskesmas.body.token;

  // RoleGuard Check
  const blockedRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 500,
    destinationFacility: 'Puskesmas Wonokromo'
  }, { 'Authorization': `Bearer ${puskesmasToken}` });

  assert(blockedRes.status === 403, 'Role puskesmas diblokir (403 Forbidden) dari alokasi outbound');

  const unauthRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 500,
    destinationFacility: 'Puskesmas Wonokromo'
  });
  assert(unauthRes.status === 401, 'Request tanpa Bearer token ditolak (401 Unauthorized)');

  // Verifikasi role dinkes juga memiliki akses
  const dinkesPreview = await request('POST', '/outbound/preview', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 500
  }, { 'Authorization': `Bearer ${dinkesToken}` });
  assert(dinkesPreview.status === 200, 'Role dinkes diizinkan mengakses preview outbound (200 OK)');

  // =========================================================================
  // [4/8] VERIFIKASI ENDPOINT PREVIEW ALLOCATION (/api/outbound/preview)
  // =========================================================================
  console.log('\n[4/8] Verifikasi Endpoint Preview Alokasi FEFO (POST /api/outbound/preview):');
  const previewRes = await request('POST', '/outbound/preview', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 3500
  }, { 'Authorization': `Bearer ${gudangToken}` });

  assert(previewRes.status === 200, 'POST /api/outbound/preview mengembalikan 200 OK');
  assert(previewRes.body.data.isMultiBatch === true, 'Preview mendeteksi kebutuhan multi-batch');
  assert(previewRes.body.data.allocations.length >= 2, 'Preview mengembalikan minimal 2 rincian batch');
  assert(previewRes.body.data.quarantinedBatchesIgnored.length >= 1, 'Preview mencatat batch terkarantina yang diabaikan');

  // Input Validation Rejections on Preview
  const badQtyPreview = await request('POST', '/outbound/preview', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: -50
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(badQtyPreview.status === 400, 'Preview dengan kuota negatif ditolak (400 Bad Request)');

  const floatQtyPreview = await request('POST', '/outbound/preview', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 10.5
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(floatQtyPreview.status === 400, 'Preview dengan kuota pecahan desimal ditolak (400 Bad Request)');

  const emptyVaxPreview = await request('POST', '/outbound/preview', {
    vaccineName: '   ',
    requestedQuantity: 500
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(emptyVaxPreview.status === 400, 'Preview dengan nama vaksin kosong ditolak (400 Bad Request)');

  // Wildcard injection protection check
  const wildcardPreview = await request('POST', '/outbound/preview', {
    vaccineName: '%',
    requestedQuantity: 100
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(wildcardPreview.status === 200 && wildcardPreview.body.data.allocations.length === 0, 'Karakter wildcard % tidak membocorkan seluruh isi database');

  // =========================================================================
  // [5/8] VERIFIKASI PEMBLOKIRAN MUTLAK BATCH TERKARANTINA (HTTP 422)
  // =========================================================================
  console.log('\n[5/8] Verifikasi Pemblokiran Mutlak Batch Terkarantina (HTTP 422 Unprocessable Entity):');
  const quarBatch = db.prepare("SELECT id, batch_code, status, quantity FROM batches WHERE status = 'Terkarantina' LIMIT 1").get();
  assert(!!quarBatch, `Ditemukan batch terkarantina di DB: ${quarBatch ? quarBatch.batch_code : 'none'}`);

  if (quarBatch) {
    const badAllocRes = await request('POST', '/outbound/allocate', {
      vaccineName: 'CoronaVac 0.5ml',
      requestedQuantity: 500,
      destinationFacility: 'Puskesmas Wonokromo Surabaya',
      notes: 'Uji injeksi batch terkarantina',
      allocations: [
        {
          batchId: quarBatch.id,
          batchCode: quarBatch.batch_code,
          allocatedQuantity: 500
        }
      ]
    }, { 'Authorization': `Bearer ${gudangToken}` });

    assert(badAllocRes.status === 422, 'Alokasi batch terkarantina DITOLAK dengan status HTTP 422 Unprocessable Entity');
    assert(badAllocRes.body.error_code === 'ERR_QUARANTINED_BATCH_BLOCKED', 'Error code ERR_QUARANTINED_BATCH_BLOCKED dikembalikan');

    // Verifikasi kuota batch terkarantina TIDAK berkurang (Rollback)
    const checkQuarAfter = db.prepare('SELECT quantity FROM batches WHERE id = ?').get(quarBatch.id);
    assert(checkQuarAfter.quantity === quarBatch.quantity, 'Stok batch terkarantina utuh (ACID Rollback berhasil)');
  }

  // =========================================================================
  // [6/8] VERIFIKASI ACID TRANSACTION ALLOCATION & PEMOTONGAN REAL-TIME
  // =========================================================================
  console.log('\n[6/8] Verifikasi Eksekusi ACID Allocation & Pencatatan Relasional:');
  const batch1Before = db.prepare("SELECT id, batch_code, quantity FROM batches WHERE batch_code = 'VAC-COR-2026-A1'").get();
  const batch2Before = db.prepare("SELECT id, batch_code, quantity FROM batches WHERE batch_code = 'VAC-COR-2026-A2'").get();

  assert(batch1Before.quantity === 2400, 'Stok awal VAC-COR-2026-A1 adalah 2400');
  assert(batch2Before.quantity === 3000, 'Stok awal VAC-COR-2026-A2 adalah 3000');

  const execRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 3500,
    destinationFacility: 'Puskesmas Wonokromo Surabaya',
    notes: 'Distribusi PBI 4 FEFO Multi-Batch'
  }, { 'Authorization': `Bearer ${gudangToken}` });

  assert(execRes.status === 201, 'POST /api/outbound/allocate sukses dengan status 201 Created');
  assert(execRes.body.data && execRes.body.data.outboundCode.startsWith('OUT-'), 'Nomor referensi OUT-YYYYMMDD-XXXX terbuat');

  // Verifikasi pemotongan stok pada tabel batches
  const batch1After = db.prepare("SELECT quantity FROM batches WHERE batch_code = 'VAC-COR-2026-A1'").get();
  const batch2After = db.prepare("SELECT quantity FROM batches WHERE batch_code = 'VAC-COR-2026-A2'").get();

  assert(batch1After.quantity === 0, 'Stok batch 1 terpotong penuh menjadi 0 vial (habis)');
  assert(batch2After.quantity === 1900, 'Stok batch 2 terpotong 1100 menjadi 1900 vial');

  // Verifikasi persistensi outbound_transactions & outbound_items
  const txRecord = db.prepare('SELECT * FROM outbound_transactions WHERE outbound_code = ?').get(execRes.body.data.outboundCode);
  assert(!!txRecord, 'Record master tersimpan di outbound_transactions');
  assert(txRecord.total_quantity === 3500, 'Total kuota transaksi master adalah 3500');

  const itemRecords = db.prepare('SELECT * FROM outbound_items WHERE outbound_id = ?').all(txRecord.id);
  assert(itemRecords.length === 2, 'Tepat 2 item relasional tersimpan di outbound_items');

  // =========================================================================
  // [7/8] VERIFIKASI BOUNDARIES & DEFENSIVE VALIDATION (PBI 4 ROBUSTNESS)
  // =========================================================================
  console.log('\n[7/8] Verifikasi Defensive Validation (Duplicate Batch, Vaccine Mismatch, Quantity Mismatch):');

  // 7.1: Duplicate batch ID injection
  const dupRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 1000,
    destinationFacility: 'Puskesmas Wonokromo',
    allocations: [
      { batchCode: 'VAC-COR-2026-A2', allocatedQuantity: 500 },
      { batchCode: 'VAC-COR-2026-A2', allocatedQuantity: 500 }
    ]
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(dupRes.status === 400, 'Pengiriman batch duplikat dalam satu transaksi ditolak (400 Bad Request)');

  // 7.2: Vaccine product mismatch
  const mismatchRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'BCG (Bacillus Calmette-Guérin)',
    requestedQuantity: 500,
    destinationFacility: 'Puskesmas Wonokromo',
    allocations: [
      { batchCode: 'VAC-COR-2026-A2', allocatedQuantity: 500 }
    ]
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(mismatchRes.status === 400, 'Alokasi batch yang tidak sesuai dengan jenis vaksin ditolak (400 Bad Request)');

  // 7.3: Quantity mismatch
  const qtyMismatchRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 1000,
    destinationFacility: 'Puskesmas Wonokromo',
    allocations: [
      { batchCode: 'VAC-COR-2026-A2', allocatedQuantity: 500 }
    ]
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(qtyMismatchRes.status === 400, 'Alokasi dengan total kuota tidak sama dengan permintaan ditolak (400 Bad Request)');

  // 7.4: Insufficient remaining stock
  const overAllocRes = await request('POST', '/outbound/allocate', {
    vaccineName: 'CoronaVac 0.5ml',
    requestedQuantity: 50000,
    destinationFacility: 'Puskesmas Wonokromo'
  }, { 'Authorization': `Bearer ${gudangToken}` });
  assert(overAllocRes.status === 400, 'Permintaan melebihi sisa stok total ditolak (400 Bad Request)');

  // =========================================================================
  // [8/8] VERIFIKASI OUTBOUND RACE CONDITION (CONCURRENT ALLOCATIONS) & HISTORY
  // =========================================================================
  console.log('\n[8/8] Verifikasi Transaksi Konkuren & Endpoint Riwayat Outbound:');

  // Set kuota batch khusus untuk race condition
  db.prepare("UPDATE batches SET quantity = 1000 WHERE batch_code = 'LOT-BCG-2402-B'").run();

  // Dua petugas meminta alokasi 800 dosis secara simultan pada batch kuota 1000
  const req1Promise = request('POST', '/outbound/allocate', {
    vaccineName: 'BCG (Bacillus Calmette-Guérin)',
    requestedQuantity: 800,
    destinationFacility: 'Puskesmas A',
    allocations: [{ batchCode: 'LOT-BCG-2402-B', allocatedQuantity: 800 }]
  }, { 'Authorization': `Bearer ${gudangToken}` });

  const req2Promise = request('POST', '/outbound/allocate', {
    vaccineName: 'BCG (Bacillus Calmette-Guérin)',
    requestedQuantity: 800,
    destinationFacility: 'Puskesmas B',
    allocations: [{ batchCode: 'LOT-BCG-2402-B', allocatedQuantity: 800 }]
  }, { 'Authorization': `Bearer ${gudangToken}` });

  const [raceRes1, raceRes2] = await Promise.all([req1Promise, req2Promise]);

  const successCount = (raceRes1.status === 201 ? 1 : 0) + (raceRes2.status === 201 ? 1 : 0);
  const failureCount = (raceRes1.status === 400 ? 1 : 0) + (raceRes2.status === 400 ? 1 : 0);

  assert(successCount === 1, 'Tepat 1 permintaan alokasi konkuren yang berhasil dieksekusi (201)');
  assert(failureCount === 1, 'Tepat 1 permintaan alokasi konkuren yang ditolak karena sisa stok tidak cukup (400)');

  const finalBcgBatch = db.prepare("SELECT quantity FROM batches WHERE batch_code = 'LOT-BCG-2402-B'").get();
  assert(finalBcgBatch.quantity === 200, 'Sisa stok batch tepat 200 vial (tidak pernah negatif / over-allocated)');

  // Verifikasi endpoint history
  const historyRes = await request('GET', '/outbound/history', null, { 'Authorization': `Bearer ${gudangToken}` });
  assert(historyRes.status === 200, 'GET /api/outbound/history mengembalikan status 200 OK');
  assert(historyRes.body.data.length >= 2, 'Data riwayat outbound memiliki minimal 2 transaksi tercatat');
  assert(historyRes.body.data[0].items.length >= 1, 'Riwayat menyertakan rincian batch items');

  // Tutup server pengujian
  await new Promise(resolve => server.close(resolve));

  console.log('\n' + '='.repeat(70));
  console.log(`HASIL TEST SUITE PBI 4: ${passed} PASSED, ${failed} FAILED`);
  console.log('='.repeat(70));

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  runTestSuite().catch(err => {
    console.error('Unhandled Test Error:', err);
    process.exit(1);
  });
}

module.exports = { runTestSuite };
