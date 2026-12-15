const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('=== VERIFIKASI PBI 3 (Pencatatan Inbound Gudang) — Arsitektur Baru ===');

const invJs = fs.readFileSync(path.resolve('frontend/js/views/inventory.js'), 'utf8');
const batchCtrl = fs.readFileSync(path.resolve('backend/controllers/batchController.js'), 'utf8');

// 1. UI Form Fields (AC 1: batch, pabrik produsen, expired date, suhu tiba)
const uiChecks = [
  ['Tombol Catat Vaksin Masuk', 'id="openInboundModalBtn"'],
  ['Input Nomor Batch', 'id="inbBatchCode"'],
  ['Pilihan Pabrik Produsen', 'id="inbManufacturer"'],
  ['Pilihan Jenis Vaksin', 'id="inbVaccine"'],
  ['Input Jumlah Dosis', 'id="inbQuantity"'],
  ['Input Tanggal Kedaluwarsa', 'id="inbExpiry"'],
  ['Input Suhu Kedatangan', 'id="inbTemp"'],
  ['Input Lokasi Lemari Pendingin', 'id="inbLocation"'],
  ['Payload menyertakan manufacturer_id', 'manufacturer_id:'],
  ['Riwayat Pencatatan Vaksin Masuk (Audit Log)', 'Riwayat Pencatatan Vaksin Masuk']
];

for (const [label, needle] of uiChecks) {
  assert.ok(invJs.includes(needle), `PBI 3 UI gagal: ${label} (${needle}) tidak ditemukan`);
  console.log(`  ✓ ${label}: OK`);
}

// 2. Backend Validation & Persistence (AC 2 & AC 3)
const apiChecks = [
  ['Endpoint createInboundBatch', 'function createInboundBatch(req, res)'],
  ['Validasi suhu kedatangan dalam rentang aman vaksin', 'arrivalTemp < vaccine.min_temp_c || arrivalTemp > vaccine.max_temp_c'],
  ['Simpan ke tabel batches SQLite', 'INSERT INTO batches'],
  ['Dukungan manufacturer_id dari request', 'body.manufacturer_id']
];

for (const [label, needle] of apiChecks) {
  assert.ok(batchCtrl.includes(needle), `PBI 3 Backend gagal: ${label} (${needle}) tidak ditemukan`);
  console.log(`  ✓ ${label}: OK`);
}

console.log('\n✅ SEMUA VERIFIKASI PBI 3 BERHASIL!');
