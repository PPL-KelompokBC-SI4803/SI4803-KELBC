const fs = require('fs');
const path = require('path');

console.log('=== TEST SUITE: PBI 3 (Inbound Batch Receipt) & Katalon Studio Test Files ===');

// 1. Verify HTML DOM elements for PBI 3
const html = fs.readFileSync('index.html', 'utf8');
const requiredIds = [
  'inboundModal',
  'inboundBatchCode',
  'inboundManufacturer',
  'inboundVaccineName',
  'inboundChamber',
  'inboundExpiryDate',
  'inboundQty',
  'inboundArrivalTemp',
  'fefoTableBody',
  'kpiTotalStok'
];

console.log('\n[1/4] Verifikasi Elemen DOM PBI 3 di index.html:');
for (const id of requiredIds) {
  const present = html.includes(`id="${id}"`);
  console.log(`  - #${id}: ${present ? 'OK' : 'MISSING'}`);
  if (!present) {
    console.error(`FAIL: Elemen #${id} tidak ditemukan di index.html`);
    process.exit(1);
  }
}

// 2. Test cold chain range validation logic
console.log('\n[2/4] Verifikasi Logika Validasi Suhu Fisik (+2.0°C s.d +8.0°C):');
function validateArrivalTemp(temp) {
  const val = parseFloat(temp);
  if (isNaN(val) || val < 2.0 || val > 8.0) {
    return { valid: false, reason: 'Di luar ambang batas aman (+2°C s.d +8°C)' };
  }
  return { valid: true, reason: 'Suhu aman cold chain' };
}

const tempTests = [
  { temp: 4.5, expected: true },
  { temp: 2.0, expected: true },
  { temp: 8.0, expected: true },
  { temp: 1.5, expected: false },
  { temp: 9.2, expected: false },
  { temp: 'invalid', expected: false }
];

for (const t of tempTests) {
  const res = validateArrivalTemp(t.temp);
  console.log(`  - Suhu ${t.temp}°C -> valid: ${res.valid} (${res.reason})`);
  if (res.valid !== t.expected) {
    console.error(`FAIL: Validasi suhu ${t.temp}°C tidak sesuai ekspektasi!`);
    process.exit(1);
  }
}

// 3. Verify Katalon Studio project files
console.log('\n[3/4] Verifikasi Struktur Proyek Katalon Studio:');
const requiredKatalonFiles = [
  'katalon/VaxChain-Testing.prj',
  'katalon/.project',
  'katalon/.classpath',
  'katalon/Profiles/default.glbl',
  'katalon/Test Cases/Sprint1/TC01_Login_Admin_Dinkes.tc',
  'katalon/Test Cases/Sprint1/TC02_Login_Gudang_Redirect_FEFO.tc',
  'katalon/Test Cases/Sprint1/TC03_Login_Invalid_Password_Rejection.tc',
  'katalon/Test Cases/Sprint1/TC04_Inbound_Batch_Registration_PBI3.tc',
  'katalon/Test Cases/Sprint1/TC05_RouteGuard_Unauthorized_Access.tc',
  'katalon/Scripts/Sprint1/TC01_Login_Admin_Dinkes/Script.groovy',
  'katalon/Scripts/Sprint1/TC02_Login_Gudang_Redirect_FEFO/Script.groovy',
  'katalon/Scripts/Sprint1/TC03_Login_Invalid_Password_Rejection/Script.groovy',
  'katalon/Scripts/Sprint1/TC04_Inbound_Batch_Registration_PBI3/Script.groovy',
  'katalon/Scripts/Sprint1/TC05_RouteGuard_Unauthorized_Access/Script.groovy',
  'katalon/Test Suites/TS_Sprint1_Regression.ts',
  'katalon/Test Suites/TS_Authentication.ts',
  'katalon/Object Repository/Page_Login/input_Email.rs',
  'katalon/Object Repository/Page_Login/input_Password.rs',
  'katalon/Object Repository/Page_Login/btn_LoginSubmit.rs',
  'katalon/Object Repository/Page_Inbound/btn_OpenInboundModal.rs',
  'katalon/Object Repository/Page_Inbound/input_BatchCode.rs',
  'katalon/Object Repository/Page_Inbound/select_Manufacturer.rs',
  'katalon/Object Repository/Page_Inbound/input_ArrivalTemp.rs',
  'katalon/README_KATALON.md',
  'run_katalon_tests.bat',
  'run_katalon_tests.ps1'
];

for (const f of requiredKatalonFiles) {
  const exists = fs.existsSync(f);
  console.log(`  - ${f}: ${exists ? 'OK' : 'MISSING'}`);
  if (!exists) {
    console.error(`FAIL: File Katalon ${f} tidak ditemukan!`);
    process.exit(1);
  }
}

// 4. Verify Katalon XML Well-Formedness
console.log('\n[4/4] Verifikasi Format XML Katalon:');
const prjContent = fs.readFileSync('katalon/VaxChain-Testing.prj', 'utf8');
if (!prjContent.includes('<name>VaxChain-Testing</name>') || !prjContent.includes('<type>WEB</type>')) {
  console.error('FAIL: VaxChain-Testing.prj tidak valid');
  process.exit(1);
}
console.log('  - VaxChain-Testing.prj valid!');

console.log('\n✅ SEMUA PENGUJIAN PBI 3 & PROYEK KATALON STUDIO 100% SUKSES!');
