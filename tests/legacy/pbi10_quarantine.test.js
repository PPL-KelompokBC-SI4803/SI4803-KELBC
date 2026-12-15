/*  *//**
 * Test Suite: PBI 10 / PPLBC-10 (S2-05)
 * Laporan Insiden Suhu & Lock Karantina Batch
 * 
 * Pengujian komprehensif 3 Kriteria Penerimaan (Acceptance Criteria):
 * 1. Form pelaporan insiden suhu (penyebab, suhu ekstrem tercatat, durasi paparan, bukti foto/catatan lapangan).
 * 2. Tombol aksi Lock Batch yang seketika mengubah status inventaris batch menjadi "Terkarantina" (Quarantined).
 * 3. Pemblokiran otomatis seluruh transaksi pemakaian/distribusi atas batch yang sedang terkarantina.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('========================================================================');
console.log('🧪 TEST SUITE: PBI 10 - LAPORAN INSIDEN SUHU & LOCK KARANTINA BATCH');
console.log('========================================================================\n');

let passCount = 0;
let failCount = 0;

function check(desc, condition, details = '') {
  if (condition) {
    console.log(`  ✅ PASS: ${desc}`);
    passCount++;
  } else {
    console.error(`  ❌ FAIL: ${desc} ${details ? `(${details})` : ''}`);
    failCount++;
  }
}

// -----------------------------------------------------------------------------
// [1/5] Verifikasi Elemen DOM di index.html (AC#1 & AC#2 UI Elements)
// -----------------------------------------------------------------------------
console.log('[1/5] Verifikasi Kelengkapan Elemen DOM PBI 10 di index.html:');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

const expectedIds = [
  // Modal & Form Container
  'incidentReportModal',
  'incidentBatchSelect',
  'incidentBatchStockInfo',
  'incidentCauseSelect',
  'incidentExtremeTemp',
  'incidentTempHint',
  'incidentExposureDuration',
  'incidentDurationUnit',
  // Bukti Foto & Lampiran
  'incidentPhotoInput',
  'btnUploadPhoto',
  'btnSamplePhoto',
  'incidentPhotoFileName',
  'incidentPhotoPreviewWrap',
  'incidentPhotoPreviewImg',
  'btnRemovePhoto',
  // Catatan & Metadata Pelapor
  'incidentNotes',
  'incidentReporterName',
  'incidentReporterRole',
  'incidentReporterFacility',
  'incidentReportTime',
  // Tombol Aksi Utama
  'btnConfirmLockQuarantine',
  'btnOpenIncidentReportFefo',
  'btnOpenIncidentReportTelemetry',
  'btnOpenIncidentReportFaskes',
  'btnConfirmOutboundFefo'
];

expectedIds.forEach(id => {
  const hasId = new RegExp(`id=["']${id}["']`).test(html);
  check(`Elemen #${id} terpasang di DOM`, hasId);
});

// -----------------------------------------------------------------------------
// [2/5] Verifikasi Logika Validasi Insiden Suhu Rantai Dingin (+2°C s.d +8°C)
// -----------------------------------------------------------------------------
console.log('\n[2/5] Verifikasi Logika Validasi Suhu Ekskursi Cold Chain:');
// Load frontend module directly
const incidentModulePath = path.join(__dirname, 'public', 'js', 'modules', 'incident.js');
check('Module public/js/modules/incident.js ada di filesystem', fs.existsSync(incidentModulePath));

const windowMock = {};
const moduleCode = fs.readFileSync(incidentModulePath, 'utf8');
const runInContext = new Function('window', moduleCode);
runInContext(windowMock);

const validator = windowMock.VaxChainIncident && windowMock.VaxChainIncident.validateIncidentData;
check('Function VaxChainIncident.validateIncidentData terdefinisi', typeof validator === 'function');

if (typeof validator === 'function') {
  // Test case A: Suhu aman (+4.5°C) -> Ditolak (Bukan insiden)
  const resSafe = validator({
    batchCode: 'LOT-POL-2403-B',
    cause: 'Kerusakan Kompresor',
    extremeTemp: 4.5,
    exposureDuration: '30 Menit',
    notes: 'Kondisi normal'
  });
  check('Suhu +4.5°C dalam batas aman ditolak dari pelaporan insiden', !resSafe.valid && resSafe.errors.some(e => e.includes('masih dalam batas aman')));

  // Test case B: Batas bawah aman (+2.0°C) -> Ditolak
  const resBorderLow = validator({
    batchCode: 'LOT-POL-2403-B',
    cause: 'Kerusakan Kompresor',
    extremeTemp: 2.0,
    exposureDuration: '10 Menit'
  });
  check('Suhu batas aman +2.0°C ditolak dari pelaporan insiden', !resBorderLow.valid);

  // Test case C: Batas atas aman (+8.0°C) -> Ditolak
  const resBorderHigh = validator({
    batchCode: 'LOT-POL-2403-B',
    cause: 'Kerusakan Kompresor',
    extremeTemp: 8.0,
    exposureDuration: '10 Menit'
  });
  check('Suhu batas aman +8.0°C ditolak dari pelaporan insiden', !resBorderHigh.valid);

  // Test case D: Ekskursi Panas (+9.4°C) -> Diterima sebagai insiden valid
  const resHeatExcursion = validator({
    batchCode: 'LOT-POL-2403-B',
    cause: 'Kerusakan Unit Kompresor Chiller',
    extremeTemp: 9.4,
    exposureDuration: '45 Menit',
    notes: 'Kompresor overheat, thermo-box mencapai 9.4°C'
  });
  check('Suhu ekskursi panas (+9.4°C) berhasil divalidasi sebagai insiden', resHeatExcursion.valid && resHeatExcursion.errors.length === 0);

  // Test case E: Ekskursi Pembekuan (+0.8°C) -> Diterima sebagai insiden valid (Freezing)
  const resFreezeExcursion = validator({
    batchCode: 'LOT-BCG-2401-A',
    cause: 'Kegagalan Thermostat',
    extremeTemp: 0.8,
    exposureDuration: '2 Jam',
    notes: 'Thermostat macet sehingga chiller mendingin berlebih mendekati beku'
  });
  check('Suhu ekskursi pembekuan (+0.8°C) berhasil divalidasi sebagai insiden', resFreezeExcursion.valid && resFreezeExcursion.errors.length === 0);

  // Test case F: Tanpa Batch Code -> Ditolak
  const resNoBatch = validator({
    batchCode: '',
    cause: 'Kerusakan Kompresor',
    extremeTemp: 10.5,
    exposureDuration: '30 Menit'
  });
  check('Validasi mewajibkan batch code ditentukan', !resNoBatch.valid && resNoBatch.errors.some(e => e.includes('batch vaksin')));

  // Test case G: Tanpa Akar Penyebab -> Ditolak
  const resNoCause = validator({
    batchCode: 'LOT-MR-2408-C',
    cause: '',
    extremeTemp: 11.2,
    exposureDuration: '30 Menit'
  });
  check('Validasi mewajibkan akar penyebab insiden dipilih', !resNoCause.valid && resNoCause.errors.some(e => e.includes('Penyebab insiden')));

  // Test case H: Tanpa Durasi Paparan -> Ditolak
  const resNoDuration = validator({
    batchCode: 'LOT-MR-2408-C',
    cause: 'Mati Listrik',
    extremeTemp: 11.2,
    exposureDuration: ''
  });
  check('Validasi mewajibkan durasi paparan diisi', !resNoDuration.valid && resNoDuration.errors.some(e => e.includes('Durasi paparan')));
}

// -----------------------------------------------------------------------------
// [3/5] Verifikasi Backend lockQuarantineBatch & Database Status (AC#2)
// -----------------------------------------------------------------------------
console.log('\n[3/5] Verifikasi Backend Controller & SQLite Persistence:');
const { db, initDb } = require('./backend/config/database');
initDb();

const inventoryController = require('./backend/controllers/inventoryController');
check('inventoryController.lockQuarantineBatch terdefinisi', typeof inventoryController.lockQuarantineBatch === 'function');
check('inventoryController.allocateOutbound terdefinisi', typeof inventoryController.allocateOutbound === 'function');
check('inventoryController.getIncidents terdefinisi', typeof inventoryController.getIncidents === 'function');

// Helper mock response
function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    }
  };
}

// Jalankan aksi Lock Batch pada LOT-POL-2403-B
const mockReqLock = {
  user: {
    id: 2,
    name: 'Petugas Gudang Farmasi',
    role: 'gudang',
    facility: 'UPTD Gudang Farmasi Surabaya'
  },
  body: {
    batchCode: 'LOT-POL-2403-B',
    cause: 'Kerusakan Unit Kompresor Chiller',
    extremeTemp: 9.4,
    exposureDuration: '45 Menit',
    notes: 'Uji otomatis PBI 10: kompresor rusak di perjalanan Surabaya-Jember',
    actionTaken: 'Karantina Sementara untuk Uji Laboratorium Dinkes',
    sensorId: 'BOX-JBR-02'
  }
};
const mockResLock = createMockRes();

inventoryController.lockQuarantineBatch(mockReqLock, mockResLock);
check('HTTP response 200 saat Lock Batch dijalankan', mockResLock.statusCode === 200);
check('Response message mengonfirmasi status TERKARANTINA', mockResLock.body && mockResLock.body.success === true && mockResLock.body.message.includes('TERKARANTINA'));

// Verifikasi langsung ke database SQLite
const batchInDb = db.prepare('SELECT * FROM batches WHERE UPPER(batch_code) = ?').get('LOT-POL-2403-B');
check('Batch LOT-POL-2403-B tercatat di database', !!batchInDb);
check('Status batch di SQLite berubah seketika menjadi "Terkarantina"', batchInDb && batchInDb.status === 'Terkarantina');

const incidentInDb = db.prepare('SELECT * FROM temperature_incidents WHERE UPPER(batch_code) = ? ORDER BY id DESC LIMIT 1').get('LOT-POL-2403-B');
check('Laporan insiden tersimpan di tabel temperature_incidents', !!incidentInDb);
check('Suhu ekstrem dan penyebab tercatat akurat di database', incidentInDb && incidentInDb.extreme_temp === 9.4 && incidentInDb.cause === 'Kerusakan Unit Kompresor Chiller');

// -----------------------------------------------------------------------------
// [4/5] Verifikasi Pemblokiran Otomatis Transaksi Distribusi (AC#3)
// -----------------------------------------------------------------------------
console.log('\n[4/5] Verifikasi Pemblokiran Otomatis Transaksi Distribusi (AC#3):');

// Percobaan 1: Upaya pengeluaran/alokasi atas batch yang sedang TERKARANTINA
const initialQty = batchInDb.quantity;
const mockReqOutbound = {
  user: { role: 'gudang' },
  body: {
    batchCode: 'LOT-POL-2403-B',
    quantity: 500
  }
};
const mockResOutbound = createMockRes();

inventoryController.allocateOutbound(mockReqOutbound, mockResOutbound);
check('HTTP response 400 saat mencoba mendistribusikan batch terkarantina', mockResOutbound.statusCode === 400);
check('Response sukses = false dan transaksi DITOLAK demi keselamatan pasien', mockResOutbound.body && mockResOutbound.body.success === false);
check('Pesan error mencantumkan status TERKARANTINA secara eksplisit', mockResOutbound.body && mockResOutbound.body.message.includes('TERKARANTINA'));

// Pastikan stok tidak berkurang sama sekali
const batchAfterAttempt = db.prepare('SELECT quantity FROM batches WHERE UPPER(batch_code) = ?').get('LOT-POL-2403-B');
check('Jumlah stok batch terlindungi (tidak berkurang) di database', batchAfterAttempt && batchAfterAttempt.quantity === initialQty);

// -----------------------------------------------------------------------------
// [5/5] Verifikasi Fungsi JavaScript Frontend di index.html
// -----------------------------------------------------------------------------
console.log('\n[5/5] Verifikasi Fungsi JavaScript Frontend di index.html:');

const expectedFunctions = [
  'isBatchQuarantined',
  'openIncidentReportModal',
  'syncIncidentBatchDropdown',
  'onIncidentBatchSelectChange',
  'validateIncidentTempInput',
  'handleIncidentPhotoUpload',
  'attachSampleIncidentPhoto',
  'removeIncidentPhoto',
  'confirmLockBatchAndQuarantine',
  'executeQuarantineBatch',
  'quarantineAffectedBatch',
  'confirmOutboundFefo',
  'updateFefoRecommendation',
  'quickAllocateFefo'
];

expectedFunctions.forEach(fn => {
  const hasFn = new RegExp(`function\\s+${fn}\\s*\\(`).test(html);
  check(`Function ${fn}() terdefinisi di index.html inline script`, hasFn);
});

// Verifikasi proteksi AC#3 di fungsi FEFO frontend
check('quickAllocateFefo memanggil isBatchQuarantined() untuk memblokir alokasi cepat', /function\s+quickAllocateFefo[\s\S]*?isBatchQuarantined\(/.test(html));
check('confirmOutboundFefo memanggil isBatchQuarantined() untuk memblokir modal FEFO', /function\s+confirmOutboundFefo[\s\S]*?isBatchQuarantined\(/.test(html));
check('updateFefoRecommendation memanggil isBatchQuarantined() untuk menonaktifkan tombol FEFO', /function\s+updateFefoRecommendation[\s\S]*?isBatchQuarantined\(/.test(html));

// -----------------------------------------------------------------------------
// REKAPITULASI HASIL
// -----------------------------------------------------------------------------
console.log('\n========================================================================');
console.log(`📊 REKAPITULASI PENGUJIAN PBI 10:`);
console.log(`   Total Pengujian: ${passCount + failCount}`);
console.log(`   Lulus (PASS)   : ${passCount}`);
console.log(`   Gagal (FAIL)   : ${failCount}`);
console.log('========================================================================');

if (failCount > 0) {
  console.error('\n❌ PENGUJIAN PBI 10 MENGALAMI KEGAGALAN.');
  process.exit(1);
} else {
  console.log('\n🎉 SEMUA KRITERIA PENERIMAAN PBI 10 BERHASIL TERPENUHI 100%!');
  process.exit(0);
}

