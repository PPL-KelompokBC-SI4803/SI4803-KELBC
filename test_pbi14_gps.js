const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

console.log('=== VERIFIKASI PBI 14 (Pelacakan Posisi GPS Live Armada pada Peta) — Arsitektur Baru ===');

const shipJs = fs.readFileSync(path.resolve('frontend/js/views/shipments.js'), 'utf8');
const shipCtrl = fs.readFileSync(path.resolve('backend/controllers/shipmentController.js'), 'utf8');
const copyJs = fs.readFileSync(path.resolve('frontend/js/copy.js'), 'utf8');
const auditJs = fs.readFileSync(path.resolve('tests/ui_audit_responsive_jargon.test.js'), 'utf8');

// 1. Peta Interaktif & Koordinat (AC 1)
const ac1Checks = [
  ['Peta Vektor Interaktif Rute Jawa Timur', 'id="shipmentLiveMapSvg"'],
  ['Marker Armada Interaktif', 'class="ship-map-marker"'],
  ['Kontrol Perbesar/Perkecil/Reset Peta', 'id="mapZoomInBtn"'],
  ['Koordinat Gudang Surabaya (-7.2575, 112.7521)', '-7.2575'],
  ['Koordinat Gudang Malang (-7.9666, 112.6326)', '-7.9666'],
  ['Koordinat Gudang Jember (-8.1724, 113.7007)', '-8.1724'],
  ['Tombol Perbarui Posisi Pengiriman', 'id="refreshGpsPosBtn"'],
  ['Tombol Pembaruan Otomatis 5 Detik', 'id="toggleAutoTrackBtn"']
];

for (const [label, needle] of ac1Checks) {
  assert.ok(shipJs.includes(needle), `PBI 14 AC1 gagal: ${label}`);
  console.log(`  ✓ ${label}: OK`);
}

// 2. Status Perjalanan: Sedang Dikirim (On Route), Sudah Tiba (Arrived), Terlambat (Delayed) (AC 2)
assert.ok(copyJs.includes("dalam_perjalanan: { label: 'Sedang Dikirim'"), 'Status Sedang Dikirim tidak ada');
assert.ok(copyJs.includes("terlambat: { label: 'Terlambat'"), 'Status Terlambat tidak ada');
assert.ok(copyJs.includes("tiba: { label: 'Sudah Tiba'"), 'Status Sudah Tiba tidak ada');
assert.ok(shipCtrl.includes("['dalam_perjalanan', 'terlambat', 'tiba']"), 'Backend belum mendukung status terlambat');
assert.ok(shipJs.includes('data-ship-filter='), 'Toolbar filter status perjalanan tidak ditemukan');
assert.ok(shipJs.includes('btn-toggle-delay'), 'Tombol Tandai Terlambat tidak ditemukan');
console.log('  ✓ Status Perjalanan (Sedang Dikirim, Terlambat, Sudah Tiba) & Filter: OK');

// 3. Estimasi Sisa Waktu & Suhu Kotak Aktif + Kontak Pengantar + Pelacakan Detail ala Shopee/Tokopedia (AC 3)
assert.ok(shipJs.includes('Sisa Waktu'), 'Kolom/label Sisa Waktu tidak ditemukan');
assert.ok(shipJs.includes('openDriverContactModal'), 'Modal Hubungi Pengantar tidak ditemukan');
assert.ok(shipJs.includes('current_temp_c'), 'Suhu kotak pendingin aktif tidak ditampilkan');
assert.ok(shipJs.includes('ship-step-track'), '4-Step milestone pelacakan tidak ditemukan');
assert.ok(shipJs.includes('ship-timeline-list'), 'Linimasa riwayat perjalanan detail tidak ditemukan');
assert.ok(shipJs.includes('ship-package-box'), 'Rincian isi paket & suhu kotak tidak ditemukan');
assert.ok(shipJs.includes('Pulau Madura') && shipJs.includes('Tol Trans-Jawa'), 'Detail geografis peta Jawa Timur tidak ditemukan');
assert.ok(shipJs.includes('class="ship-map-hub"') && shipJs.includes('id="mapLocationPanel"'), 'Interaksi klik lokasi di peta belum ada');
console.log('  ✓ Peta Geografis Jawa Timur, Klik Lokasi Interaktif, Linimasa Detail, Sisa Waktu, Suhu Kotak & Rincian Paket: OK');

// 4. Audit Anti-Jargon (Memastikan lolos BANNED_JARGON_REGEXES di tests/ui_audit_responsive_jargon.test.js)
const regexMatches = auditJs.match(/const BANNED_JARGON_REGEXES = \[([\s\S]*?)\];/);
assert.ok(regexMatches, 'BANNED_JARGON_REGEXES tidak ditemukan di ui_audit_responsive_jargon.test.js');
const bannedList = eval(`[${regexMatches[1]}]`); // eslint-disable-line no-eval

// Extract HTML template sections inside backticks (`...`) excluding API URL paths and JS expressions ${...}
const invJs = fs.readFileSync(path.resolve('frontend/js/views/inventory.js'), 'utf8');
const procJs = fs.readFileSync(path.resolve('frontend/js/views/procurement.js'), 'utf8');
for (const [fname, content] of [['shipments.js', shipJs], ['inventory.js', invJs], ['procurement.js', procJs], ['copy.js', copyJs]]) {
  const htmlSnippets = (content.match(/`[\s\S]*?`/g) || []).filter((s) => s.includes('<') && s.includes('>'));
  for (const snippet of htmlSnippets) {
    const cleaned = snippet
      .replace(/\$\{[\s\S]*?\}/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;/gi, ' ');
    for (const rx of bannedList) {
      const m = cleaned.match(rx);
      if (m) {
        throw new Error(`Jargon terlarang ditemukan di ${fname}: ${rx.toString()} -> "${m[0]}" dalam "${cleaned.slice(0, 120)}"`);
      }
    }
  }
}
console.log('  ✓ Audit Anti-Jargon (shipments.js, inventory.js, copy.js): 0 jargon terlarang!');

console.log('\n✅ SEMUA VERIFIKASI PBI 14 BERHASIL!');
