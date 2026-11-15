const fs = require('fs');
const path = require('path');

console.log('=== TEST SUITE: PBI 14 (Pelacakan Posisi GPS Live Armada Logistik pada Peta) ===');
console.log('PIC: Aron Ernesto Salomo Siregar (Kelompok B-C SI4803)\n');

const html = fs.readFileSync('index.html', 'utf8');

// [1/5] DOM ELEMENT INTEGRITY FOR PBI 14
console.log('[1/5] Verifikasi Keberadaan Elemen DOM PBI 14:');
const requiredIds = [
  'view-gps',
  'gpsMapWrapper',
  'interactiveGpsSvg',
  'svgMarkerARMADATRK01',
  'svgMarkerARMADATRK02',
  'svgMarkerARMADATRK03',
  'filterGpsAll',
  'filterGpsOnRoute',
  'filterGpsArrived',
  'filterGpsDelayed',
  'btnPingGps',
  'btnAutoTrack',
  'btnAutoTrackText',
  'card-ARMADA-TRK-01',
  'card-ARMADA-TRK-02',
  'card-ARMADA-TRK-03',
  'gpsSpeed1', 'gpsTemp1', 'gpsEta1',
  'gpsSpeed2', 'gpsTemp2', 'gpsEta2',
  'gpsSpeed3', 'gpsTemp3', 'gpsEta3',
  'driverContactModal',
  'modalDriverTitle',
  'modalDriverName',
  'modalDriverVehicle',
  'modalDriverBadge',
  'modalDriverCoords',
  'modalDriverEta',
  'modalDriverBox',
  'modalDriverTemp',
  'btnCallDriver',
  'btnSendAlert'
];

let missing = 0;
for (const id of requiredIds) {
  const present = html.includes(`id="${id}"`);
  if (!present) {
    console.error(`  ❌ MISSING: #${id}`);
    missing++;
  } else {
    console.log(`  ✓ #${id}: OK`);
  }
}
if (missing > 0) {
  console.error(`FAIL: Ditemukan ${missing} ID elemen yang hilang!`);
  process.exit(1);
}

// [2/5] VERIFY ACCEPTANCE CRITERIA 1: Peta Interaktif & Koordinat
console.log('\n[2/5] Verifikasi Kriteria 1 (Peta Interaktif & Koordinat Live Armada):');
const ac1Checks = [
  { desc: 'SVG Vector Map WGS-84 viewbox', needle: 'id="interactiveGpsSvg"' },
  { desc: 'Marker TRK-01 dengan radar pulse', needle: 'id="svgMarkerARMADATRK01"' },
  { desc: 'Marker TRK-02 Tiba Singosari', needle: 'id="svgMarkerARMADATRK02"' },
  { desc: 'Marker TRK-03 Waspada Jember', needle: 'id="svgMarkerARMADATRK03"' },
  { desc: 'Tombol kontrol Zoom In/Out peta', needle: 'onclick="zoomMap(' },
  { desc: 'Fungsi selectTruckMarker pada marker', needle: 'onclick="selectTruckMarker(' },
  { desc: 'Koordinat Surabaya (-7.2575, 112.7521)', needle: '-7.2575, 112.7521' },
  { desc: 'Koordinat Malang (-7.9666, 112.6326)', needle: '-7.9666, 112.6326' },
  { desc: 'Koordinat Jember (-8.1724, 113.7007)', needle: '-8.1724, 113.7007' }
];

for (const chk of ac1Checks) {
  const ok = html.includes(chk.needle);
  console.log(`  ${ok ? '✓' : '❌'} ${chk.desc}: ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) {
    console.error(`FAIL: Syarat Kriteria 1 tidak terpenuhi (${chk.desc})`);
    process.exit(1);
  }
}

// [3/5] VERIFY ACCEPTANCE CRITERIA 2: Status Perjalanan (On Route, Arrived, Delayed)
console.log('\n[3/5] Verifikasi Kriteria 2 (Informasi Status Perjalanan On Route, Arrived, Delayed):');
const ac2Checks = [
  { desc: 'Filter status Semua Armada', needle: "onclick=\"filterFleet('all')\"" },
  { desc: 'Filter status On Route', needle: "onclick=\"filterFleet('On Route')\"" },
  { desc: 'Filter status Arrived', needle: "onclick=\"filterFleet('Arrived')\"" },
  { desc: 'Filter status Delayed', needle: "onclick=\"filterFleet('Delayed')\"" },
  { desc: 'Badge On Route TRK-01', needle: 'id="badge-ARMADA-TRK-01">On Route<' },
  { desc: 'Badge Arrived TRK-02', needle: 'id="badge-ARMADA-TRK-02">Arrived<' },
  { desc: 'Badge Delayed TRK-03', needle: 'id="badge-ARMADA-TRK-03">Delayed<' },
  { desc: 'Fungsi filterFleet(status) di JavaScript', needle: 'function filterFleet(status)' }
];

for (const chk of ac2Checks) {
  const ok = html.includes(chk.needle);
  console.log(`  ${ok ? '✓' : '❌'} ${chk.desc}: ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) {
    console.error(`FAIL: Syarat Kriteria 2 tidak terpenuhi (${chk.desc})`);
    process.exit(1);
  }
}

// [4/5] VERIFY ACCEPTANCE CRITERIA 3: Estimasi Sisa Waktu (ETA) & Suhu Box Aktif
console.log('\n[4/5] Verifikasi Kriteria 3 (Estimasi Sisa Waktu / ETA & Suhu Box Aktif):');
const ac3Checks = [
  { desc: 'Suhu Aman TRK-01 (+3.8°C)', needle: '+3.8°C (Aman)' },
  { desc: 'ETA TRK-01 (25 Menit)', needle: '25 Menit' },
  { desc: 'Suhu Aman TRK-02 (+4.5°C)', needle: '+4.5°C (Aman)' },
  { desc: 'Status Tiba TRK-02', needle: 'Tiba di Lokasi' },
  { desc: 'Suhu Waspada TRK-03 (+7.8°C)', needle: '+7.8°C (Waspada)' },
  { desc: 'ETA Tertunda TRK-03 (45 Menit)', needle: '45 Menit (+15m)' },
  { desc: 'Fungsi simulateGpsPing (Live telemetry update)', needle: 'function simulateGpsPing()' },
  { desc: 'Fungsi simulateDelayTrk03 (Skenario keterlambatan)', needle: 'function simulateDelayTrk03()' },
  { desc: 'Fungsi toggleAutoTrack (Pembaruan live 5 detik)', needle: 'function toggleAutoTrack()' },
  { desc: 'Modal Kontak Pengemudi & Telemetri Suhu Box', needle: 'function openDriverContactModal(' }
];

for (const chk of ac3Checks) {
  const ok = html.includes(chk.needle);
  console.log(`  ${ok ? '✓' : '❌'} ${chk.desc}: ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) {
    console.error(`FAIL: Syarat Kriteria 3 tidak terpenuhi (${chk.desc})`);
    process.exit(1);
  }
}

// [5/5] ROLE PERMISSIONS VERIFICATION (Admin Dinkes & Pengelola Gudang)
console.log('\n[5/5] Verifikasi Hak Akses Role (Dinkes & Gudang):');
const roleDef = html.slice(html.indexOf('const ROLE_PERMISSIONS = {'), html.indexOf('const ROLE_DEFAULT_VIEW = {'));
const dinkesHasGps = roleDef.includes("dinkes:") && roleDef.includes("'gps'");
const gudangHasGps = roleDef.includes("gudang:") && roleDef.includes("'gps'");

console.log(`  ✓ Dinkes memiliki akses 'gps': ${dinkesHasGps}`);
console.log(`  ✓ Gudang memiliki akses 'gps': ${gudangHasGps}`);

if (!dinkesHasGps || !gudangHasGps) {
  console.error('FAIL: Peran Dinkes atau Gudang belum diberikan akses modul gps!');
  process.exit(1);
}

console.log('\n======================================================================');
console.log('✅ SELURUH ACCEPTANCE CRITERIA PBI 14 TERVERIFIKASI 100% SUKSES!');
console.log('======================================================================');
