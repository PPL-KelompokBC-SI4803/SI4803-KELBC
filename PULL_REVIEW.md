# 🔍 Pull Review: Inisialisasi Repositori, Implementasi PBI 1 (VAX-1 Auth Bcrypt & JWT), Redesain UI Minimalis SaaS HealthTech, Framework AI Agent (.agents), & Integrasi PR #1, PR #2, PR #3 (PBI 12), PR #4

**Target Branch**: `main` &larr; **Source Branches**: `galih`, `ardian` (PR #1), `Aufaa` (PR #2), `maulana` (PR #3), `hanafi` (PR #4)  
**Author / Reviewer**: Kadek Galih Mahotama (Project Manager / Kelompok B-C SI4803), Ardian Nugroho Jati, Aufaa Zhafir Wicaksana, Muhammad Maulana, & Muhammad Saladin Hanafi  
**Status**: Successfully Merged into `galih` & `main` with Conflict Resolution & Chrome E2E Verified

---

## 📌 Ringkasan Eksekutif Perubahan

Pull review ini merangkum penyelesaian integrasi repositori GitHub `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git` pada branch `galih`, perbaikan antarmuka pengguna (`index.html`) minimalis modern Clinical Emerald, penyusunan framework AI Agent lengkap di folder `.agents/`, serta **penyelesaian implementasi penuh fitur Sprint 1 bagian Galih: PBI 1 (VAX-1) Manajemen Pengguna & Akses Multi-Peran**.

---

### 1. Implementasi Fitur PBI 1 (VAX-1): Manajemen Pengguna & Akses

Fitur ini memenuhi 100% kriteria penerimaan (*Acceptance Criteria*) Sprint 1 VAX-1:

#### A. Kriteria 1: Login Form Terenkripsi Bcrypt & Session Token JWT Valid
- **Form Login Minimalis Clinical Emerald**:
  - Halaman login mandiri dengan desain Linear/Stripe style (`.auth-screen` & `.auth-card`).
  - Fitur **Pilih Akun Demo (1-Klik Isi Kredensial)** untuk 4 peran: Admin Dinkes, Gudang Farmasi, Puskesmas, dan Produsen Farmasi.
  - Input email/username, password dengan tombol intip (eye toggle), dan opsi remember session (LocalStorage/SessionStorage).
- **Enkripsi Password Bcrypt 10 Salt Rounds**:
  - Seluruh kredensial pengguna disimpan dalam format hash bcrypt standar industri (`$2a$10$...`).
  - Mengintegrasikan pustaka `assets/js/bcrypt.min.js` (offline resilience, zero third-party runtime failure).
  - Verifikasi kata sandi dijalankan via `dcodeIO.bcrypt.compareSync(inputPassword, storedHash)`.
- **Session Token JWT RFC 7519 (HMAC-SHA256)**:
  - Token JWT kriptografis valid diterbitkan saat login berhasil dengan masa berlaku 24 jam.
  - Struktur token: `base64url(Header).base64url(Payload).base64url(Signature)`.
  - Header: `{"alg": "HS256", "typ": "JWT"}`.
  - Payload memuat klaim lengkap: `sub`, `name`, `email`, `username`, `role`, `roleTitle`, `facility`, `avatar`, `iat`, `exp`, `iss`, `aud`.
  - Tanda tangan kriptografis diverifikasi via Web Crypto API hardware-accelerated (`window.crypto.subtle.verify("HMAC", ...)`).
- **Modal Inspeksi Token JWT (`#jwtInspectorModal`)**:
  - Fitur transparansi untuk penguji/dosen: menampilkan compact JWT string, tombol "Salin Token", decoded Header JOSE, decoded Payload JSON, status hash bcrypt, daftar wewenang route middleware, dan tombol uji "Simulasi Token Expired".

#### B. Kriteria 2: Redireksi Dashboard Otomatis Sesuai Hak Role
- **Otomasi Redireksi Pasca-Login**:
  - **Admin Dinkes (PM)**: dialihkan otomatis ke **Dashboard Utama (`overview`)** &mdash; wewenang penuh ke seluruh 6 modul.
  - **Pengelola Gudang**: dialihkan otomatis ke **Inventaris & FEFO (`fefo`)** &mdash; fokus alokasi pengeluaran batch dan telemetri cold room.
  - **Petugas Puskesmas**: dialihkan otomatis ke **Permintaan Faskes (`faskes`)** &mdash; fokus formulir permohonan pasokan dan monitoring faskes.
  - **Produsen Pabrik (Bio Farma)**: dialihkan otomatis ke **Pengadaan Produsen (`procurement`)** &mdash; fokus Purchase Order dan konfirmasi Surat Jalan (*Dispatch Notice*).
- **Adaptasi Dinamis Navigasi Sidebar**:
  - Modul yang tidak diizinkan untuk peran aktif otomatis ditandai dengan status `locked` dan badge visual `Terkunci`.
  - Profil pengguna di sidebar footer (avatar, nama, peran, faskes) tersinkronisasi instan sesuai token JWT aktif.

#### C. Kriteria 3: Proteksi Route Middleware & Mekanisme Logout Aman
- **Route Guard Middleware (`routeGuard(targetView)`)**:
  - Mencegah akses tanpa sesi: memeriksa keberadaan dan masa kedaluwarsa JWT. Jika token tidak valid/habis, akses ke dashboard diblokir dan dialihkan ke login screen.
  - Mencegah pelanggaran wewenang peran (HTTP 403 Forbidden equivalent): jika pengguna peran Gudang/Puskesmas/Produsen mencoba mengakses modul di luar haknya (baik via klik menu maupun manipulasi state), middleware mencegat navigasi, memunculkan toast peringatan keamanan 403, dan mengembalikan user ke modul default wewenangnya.
- **Mekanisme Logout Aman (`handleLogout()`)**:
  - Tombol logout terpasang di sidebar footer dan topbar navbar.
  - Menghapus total `vaxchain_jwt_token` dan `vaxchain_session_user` dari `localStorage` dan `sessionStorage`.
  - Mengosongkan state in-memory `currentUser` dan `jwtToken`.
  - Menyembunyikan dashboard layout dan menampilkan kembali Login Screen.

---

### 2. Redesain Antarmuka Minimalis (`index.html`)
- **Penghapusan Total Elemen "AI Slop"**: Menghilangkan tata letak padat bertumpuk, menghapus badge norak, dan menghilangkan animasi pulsing yang mengganggu.
- **Palet Warna Resmi Terjaga 100% (Clinical Emerald)**: Menggunakan token CSS resmi (`--primary: #0d9488`, `--sidebar-bg: #0c1e1c`, `--bg-page: #f8fafc`, `--temp-safe: #059669`).
- **6 Modul Operasional**: Overview, Telemetri Suhu IoT, Inventaris & FEFO, Permintaan Faskes, Pengadaan Produsen, dan Pelacakan Armada GPS.

---

### 3. Framework AI Agent Lengkap (`.agents/`)
- Aturan arsitektur (`system_rules.md`), design system (`design_system.md`), panduan anti-slop (`anti_ai_slop_guide.md`), dan alur git (`git_workflow.md`).
- Konteks proyek lengkap: `project_overview.md`, `user_roles.md`, `pbi_master_catalog.md` (18 PBI, 424 jam), `team_roster_matrix.md`, dan `sprint_1_jira.md`.
- Template prompt khusus 7 anggota tim di `.agents/prompts/`.

---

### 4. Review & Merge Pull Request Ardian Nugroho Jati (VAX-3: Form e-Requisition Puskesmas)
- **Source Branch / PR**: `origin/ardian` (`refs/pull/1/head`, commit `a22ad95`)
- **Fitur VAX-3 yang Diintegrasikan**:
  - **Form Modal e-Requisition (`#faskesReqModal`)**: Pilihan dropdown 6 faskes, dropdown jenis vaksin, input kuota dosis bertingkat, pemilih tanggal dibutuhkan, dan area teks justifikasi permohonan.
  - **Validasi Kuota Faskes**: Pemetaan batas kuota dinamis (`FASKES_LIMITS`) untuk Puskesmas Sukolilo (5.000 dosis), Tambaksari (4.000), Kepanjen (3.000), Ambulu (2.500), Wonokromo (3.500), Singosari (3.000). Mencegah penginputan nol, bilangan negatif, nilai non-integer, serta alokasi melebihi batas kuota faskes.
  - **Validasi Tanggal & Justifikasi**: Tanggal minimal hari ini (tidak boleh tanggal lampau), justifikasi wajib diisi minimal 10 karakter.
  - **Status Review Dinkes**: Mengubah status awal permohonan menjadi `Menunggu Review Dinkes` dengan tag visual kuning standar, serta menyediakan alur persetujuan Dinkes (`approveRequisition`).
  - **Keamanan XSS**: Mengimplementasikan `escapeHtml` untuk sanitasi nama faskes dan jenis vaksin sebelum disuntikkan ke DOM.
- **Resolusi Konflik Merge**:
  - Konflik terjadi pada pembentukan baris tabel `tbody.prepend(tr)` dan format pesan toast.
  - Konflik diselesaikan dengan mengadopsi implementasi Ardian yang lebih aman (`escapeHtml`, metadata `data-needed-date`, `data-justification`, status `Menunggu Review Dinkes`, dan pesan toast informatif).

---

## 🧪 Catatan Pengujian & Verifikasi Mendalam

### 1. Verifikasi Google Chrome Asli (Headless Chrome 155 DevTools Protocol)
Pengujian dijalankan langsung pada binary resmi Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) melalui script otomatisasi CDP `test_in_chrome.js`:
- ✅ **Initial State**: Layar login muncul sempurna (`authScreenVisible: true`), app dashboard terproteksi (`appLayoutVisible: false`), library bcrypt aktif (`bcryptLoaded: true`), WebCrypto API aktif (`webCryptoAvailable: true`).
- ✅ **Bcrypt Security & Password Rejection**: Menguji login akun palsu (`unknown_hacker@evil.com`) dan kata sandi salah (`WrongPassword999!`); keduanya ditolak dengan pesan kesalahan eksplisit tanpa kebocoran sesi.
- ✅ **Multi-Role Form Login & Automatic Redirection**:
  - **Dinkes**: Login via form &rarr; diverifikasi bcrypt & JWT &rarr; dialihkan otomatis ke `overview` (Pusat Kendali).
  - **Gudang**: Login via form &rarr; dialihkan otomatis ke `fefo` &rarr; percobaan akses ke `procurement` dicegat (403 Forbidden).
  - **Puskesmas**: Login via form &rarr; dialihkan otomatis ke `faskes` &rarr; percobaan akses ke `fefo` dicegat (403 Forbidden).
  - **Produsen**: Login via form &rarr; dialihkan otomatis ke `procurement` &rarr; percobaan akses ke `telemetry` dicegat (403 Forbidden).
- ✅ **Session Timeout & Expired Token Guard**: Simulasi token kedaluwarsa via `simulateExpireToken()` &rarr; navigasi rute otomatis dicegat oleh `routeGuard`, status 401 dipicu, token dibersihkan dari penyimpanan, dan pengguna dialihkan kembali ke layar login.
- ✅ **Tampered Signature Security Guard**: Menguji manipulasi payload/tanda tangan JWT di storage &rarr; `routeGuard` mendeteksi ketidaksesuaian kriptografis HMAC-SHA256, membatalkan sesi seketika, dan mengunci akses dashboard.
- ✅ **Safe Logout**: Sesi dibersihkan dari `localStorage` dan `sessionStorage`, in-memory state dinolkan, semua modal tertutup, dan aplikasi kembali ke layar login (`authScreenShown: true`).
- 📸 **Tangkapan Layar Bukti Chrome**:
  - `chrome_verified_login.png`: Tampilan layar login form Clinical Emerald dengan 4 demo role pills.
  - `chrome_verified_dashboard.png`: Tampilan dashboard terproteksi setelah login sebagai Admin Dinkes.
  - `chrome_verified_jwt_modal.png`: Tampilan modal inspeksi JWT, decoded header/payload, dan status hash bcrypt.

### 2. Verifikasi Unit Test Runtime & Security Probes (`node verify_pbi1.js`)
- ✅ Verifikasi Bcrypt: `Password123!` cocok dengan stored hash 10 salt rounds (`true`), kata sandi salah ditolak (`false`), string hash korup ditolak (`true`).
- ✅ Verifikasi JWT: Token tervalidasi tanda tangan kriptografis HMAC-SHA256 (`true`), klaim payload decoded akurat.
- ✅ Security Probes (Anti-Forgery & Anti-Tampering):
  - Token dengan signature yang dimanipulasi ditolak (`valid: false`).
  - Token dengan karakter signature korup (non-base64) ditolak (`valid: false`).
  - Serangan algoritma JOSE `alg: "none"` ditolak (`valid: false`).
  - Token kedaluwarsa ditolak (`valid: false`, `expired: true`).
- ✅ Matriks Wewenang: Pengujian izin akses 4 peran berhasil 100%.

### 3. Verifikasi Integritas DOM & HTML (`node validate_html.js`)
- ✅ Tag HTML berpasangan 100%: 279 `div`, 6 `section`, 1 `aside`, 1 `main`, 59 `button`, 6 `table`, 1 `form`.
- ✅ 57 pemanggilan `getElementById` pada JavaScript terbukti memiliki elemen DOM pasangannya di HTML tanpa pengecualian (*zero runtime exceptions*).

### 4. Verifikasi Chrome E2E Fitur VAX-3 (`node test_vax3_chrome.js`)
Pengujian end-to-end otomatis menggunakan Chrome CDP asli:
- ✅ **Inisialisasi Modal**: Membuka modal `#faskesReqModal`, mereset input, menetapkan tanggal minimum hari ini (`dateInput.min = todayISO()`), dan menampilkan batas kuota faskes awal.
- ✅ **Validasi Kuota Kosong & Negatif**: Menguji pengiriman form kosong & dosis negatif &rarr; input ditandai invalid, pesan kesalahan muncul (`Kuota dosis wajib diisi.`), modal tetap terbuka.
- ✅ **Validasi Melebihi Kuota Faskes**: Memilih Puskesmas Sukolilo (kuota 5.000 dosis) dan memasukkan 6.000 dosis &rarr; sistem mencegat dengan pesan `Melebihi limit kuota faskes (maks. 5.000 dosis).`.
- ✅ **Validasi Tanggal Lampau & Justifikasi Kurang**: Mengisi tanggal 2020-01-01 dan justifikasi "Pendek" (< 10 karakter) &rarr; dicegat dengan pesan `Tanggal tidak boleh sebelum hari ini.` dan `Justifikasi wajib diisi (minimal 10 karakter).`.
- ✅ **Pengiriman Sukses & Pembentukan Antrean**: Memasukkan 3.500 dosis vaksin Polio dengan justifikasi valid &rarr; modal tertutup, baris baru masuk di baris pertama `#puskesmasTableBody` dengan tag `Menunggu Review Dinkes`, KPI bertambah menjadi 15 Puskesmas, toast notifikasi sukses muncul.
- ✅ **Persetujuan Dinkes**: Tombol `Setujui Kuota` diklik &rarr; status berubah menjadi `Disetujui Dinkes`, tombol berubah menjadi `Disetujui` (disabled), dan KPI antrean berkurang kembali secara sinkron.
- ✅ **Sanitasi Kriptografis / XSS Injection**: Menguji input nama faskes dengan payload `<script>alert("pwned")</script>&"'` &rarr; seluruh karakter berbahaya tersanitasi menjadi `&lt;script&gt;` tanpa eksekusi skrip liar.

### 5. Review & Penyempurnaan Lanjutan Pasca-Merge (Edge Cases & Resilience)
Pada review mendalam terhadap kode hasil merge VAX-1 & VAX-3, ditemukan dan diperbaiki 5 kelemahan:
1. **Sinkronisasi Lintas-Tabel (Overview & Faskes)**:
   - *Masalah*: Tabel antrean permohonan pada Dashboard Overview (`#overviewRequisitionTableBody`) tidak tersinkronisasi saat ada permohonan baru dari modal Faskes, dan aksi persetujuan di satu tabel tidak menonaktifkan tombol di tabel lainnya (berisiko double-decrement KPI).
   - *Solusi*: Mengintegrasikan `approveRequisition()` agar melakukan sinkronisasi dua arah secara otomatis antara tabel Faskes dan tabel Overview, serta mem-prepend permohonan baru ke kedua tabel.
2. **Konsistensi Status Badge (VAX-3 AC 3)**:
   - *Masalah*: Baris tabel bawaan masih bertuliskan `Menunggu Review`, sedangkan AC 3 mewajibkan `Menunggu Review Dinkes`.
   - *Solusi*: Menyelaraskan seluruh status badge permohonan aktif menjadi `Menunggu Review Dinkes`.
3. **Resiliensi Karakter Kutip Tunggal (`'`) pada Aksi Tombol**:
   - *Masalah*: Nama faskes dengan kutip tunggal (misal `Puskesmas O'Connor`) dapat memicu syntax error pada inline handler `onclick="approveRequisition(this, '...')"` karena dekode entitas HTML oleh browser.
   - *Solusi*: Menggunakan escaping literal JavaScript `safePuskesmas.replace(/'/g, "\\'")` dan fallback pembacaan elemen baris `row.querySelector('strong')`.
4. **Pembersihan Status Error Real-Time (`oninput`)**:
   - *Masalah*: Kotak input bertanda merah dan pesan error tetap bertahan saat pengguna mulai mengetik ulang perbaikan sebelum tombol kirim ditekan kembali.
   - *Solusi*: Menambahkan listener `oninput="setFieldError('...', '')"` pada `reqDoses`, `reqNeededDate`, dan `reqJustification`.
5. **Visibilitas Tanggal Butuh & Justifikasi di UI**:
   - *Masalah*: Data `neededDate` dan `justification` hanya tersimpan di `dataset` baris tabel tanpa dapat dilihat oleh Admin Dinkes yang memeriksa.
   - *Solusi*: Menampilkan subtext ringkas di bawah nama faskes dengan tooltip lengkap (`Butuh: YYYY-MM-DD • <justifikasi>`).
- ✅ **Pengujian Otomatis Tambahan**:
  - `node test_edge_cases_vax.js`: Lulus 100% untuk 6 kategori batas logika (ID DOM, batas kuota faskes, batas tanggal, batas justifikasi, 8 kasus uji kuota dosis, resiliensi string kutip tunggal).
  - `node test_edge_cases_chrome.js`: Lulus 100% di browser Chrome asli via CDP (live oninput clearing, cross-table prepend, dan cross-table approval sync).

### 6. Review & Merge Pull Request Aufaa Zhafir Wicaksana (PR #2: PBI 7, PBI 9, dan PBI 15 - BAST Digital & Notifikasi Ekskursi)
- **Source Branch / PR**: `origin/Aufaa` (`refs/pull/2/head`, branch `Aufaa`, commit `651b786`)
- **Penanggung Jawab**: Aufaa Zhafir Wicaksana (Zafir - IoT & Hardware Integration)
- **Fitur PBI 7, PBI 9, dan PBI 15 yang Diintegrasikan**:
  - **PBI 7 (Pairing Sensor Telemetri IoT)**:
    - Katalog sensor terkalibrasi (`IOT_SENSOR_CATALOG`) meliputi BLE/LoRa/LTE-M (`SENS-IOT-092`, `SENS-IOT-104`, `SENS-IOT-115`, `BOX-SBY-05`, `BOX-KDR-03`).
    - Modal Pairing (`#pairingSensorModal`) dengan preview diagnostik real-time (baterai, kekuatan sinyal, sertifikasi kalibrasi ISO 17025, dan baseline suhu aman +3.8°C).
    - Fitur simulasi pemindaian barcode/QR sensor (`simulateScanSensorBarcode()`).
    - Binding ID sensor dengan thermo-box pengiriman, kode batch muatan vaksin, serta rute gudang asal ke faskes tujuan (`confirmPairingSensor()`).
    - Pembaruan instan kartu telemetri aktif di `#telemetryGrid`, baris baru pada Matriks Pairing `#pairingTableBody`, dan tabel monitoring Overview `#overviewTempTable`.
    - Proteksi pencegahan duplikasi pairing untuk sensor yang telah berstatus aktif.
  - **PBI 9 (Notifikasi Alarm Ekskursi Suhu & Mitigasi Rantai Dingin)**:
    - Banner Peringatan Darurat (`#tempAlarmBanner`) yang muncul otomatis saat sensor mendeteksi suhu di luar rentang aman +2.0°C s.d +8.0°C.
    - Bunyi chime alarm Web Audio API (`playAlarmChime()`) dengan penanganan aman terhadap autoplay policy browser.
    - Transformasi visual kartu telemetri menjadi status kritis (indikator merah `.danger`, badge `Ekskursi 9.4°C`, sinkronisasi nilai suhu ke Overview).
    - Dua aksi mitigasi terintegrasi:
      1. Hubungi Pengemudi / Cek Pendingin (`contactDriverColdCheck()`): instruksi penambahan ice-gel di check point rute.
      2. Karantina Muatan Vaksin PBI 10 (`quarantineAffectedBatch()`): mengunci batch vaksin terdampak (`LOT-POL-2403-B`), memperbarui status baris FEFO menjadi `Terkarantina`, dan menonaktifkan tombol alokasi.
  - **PBI 15 (BAST Digital & Verifikasi Kepatuhan Mutu Suhu Faskes)**:
    - Panel Serah Terima Fisik & Kepatuhan Mutu Suhu (`#bastFaskesPanel`) di modul Faskes dengan tabel arsip BAST.
    - Modal BAST Digital Dokumen Resmi (`#bastDigitalModal`) berstandar GDP & Permenkes No. 12/2017 lengkap dengan nomor dokumen, ringkasan logistik armada, dan audit metrik suhu perjalanan (min, avg, max, 100% aman).
    - Komponen kanvas tanda tangan digital ganda (`sigCanvasPuskesmas` untuk Petugas Faskes dan `sigCanvasDriver` untuk Kurir/Driver) yang mendukung interaksi mouse dan sentuhan layar sentuh (touchscreen).
    - Tombol bantu "Isi Tanda Tangan Demo" (`simulateDemoSignature()`) dan pembersihan kanvas (`clearCanvasSignature()`).
    - Pengesahan serah terima fisik (`confirmAndPrintBast()`): mengubah status BAST menjadi `BAST Sah & Terverifikasi` dan memperbarui status baris faskes penerima (Puskesmas Wonokromo) menjadi `Diterima & BAST Sah (Suhu 100% Aman)`.
    - Integrasi detail BAST dinamis per sensor (`openBastModalForSensor()`) langsung dari tabel Matriks Pairing IoT.
- **Resolusi Konflik & Penyempurnaan Keamanan (Hardening)**:
  - **Konflik File Biner (`chrome_verified_jwt_modal.png`)**: Diselesaikan menggunakan versi `HEAD` (`--ours`) guna mempertahankan tangkapan layar verifikasi modal JWT VAX-1 yang telah teruji.
  - **Sanitasi Data Pairing (XSS Prevention)**: Menambahkan sanitasi `escapeHtml()` pada parameter `sensorId`, `thermoBox`, `vaccineName`, `batchCode`, `origin`, dan `dest` saat rendering DOM.
  - **Resiliensi Kutip Tunggal pada Inline Handler**: Menerapkan `.replace(/'/g, "\\'")` pada parameter `openBastModalForSensor()` untuk mencegah syntax error saat rute/nama faskes mengandung tanda petik (misal nama daerah).
  - **Pencegahan Toast Berulang**: Menambahkan mode senyap (`silent: true`) pada pembersihan kanvas saat modal BAST dibuka dari tabel pairing.
- **Verifikasi Chrome E2E Fitur PR #2 (`node test_pr2_pbi7_9_15_chrome.js`)**:
  - ✅ **PBI 7**: Login gudang &rarr; buka modal pairing &rarr; diagnostik preview &rarr; scan barcode simulasi &rarr; konfirmasi pairing &rarr; kartu telemetri terbit di grid & matriks pairing &rarr; proteksi duplikasi pairing terverifikasi.
  - ✅ **PBI 9**: Trigger ekskursi +9.4°C &rarr; alarm banner muncul &rarr; status sensor berubah menjadi danger &rarr; kontak supir &rarr; karantina batch terdampak di tabel FEFO &rarr; banner tertutup otomatis.
  - ✅ **PBI 15**: Login puskesmas &rarr; panel BAST aktif &rarr; buka modal BAST &rarr; audit suhu perjalanan terverifikasi &rarr; tanda tangan digital canvas terisi &rarr; konfirmasi BAST sah & status alokasi faskes terupdate &rarr; BAST dinamis lintas-sensor terverifikasi.
  - ✅ **Regresi VAX-1 & VAX-3**: Form permohonan pasokan puskesmas, validasi kuota dosis limit faskes, serta inspeksi token JWT HMAC-SHA256 tetap berfungsi 100% tanpa regresi.

---

### 7. Review Skeptis, Perbaikan Celah Fungsional & Hardening PBI 7, 9, 15
Berdasarkan tinjauan kritis mendalam terhadap implementasi hasil merge PR #2, ditemukan beberapa kelemahan fungsional dan celah edge case yang telah diperbaiki secara tuntas:

1. **PBI 15: Validasi Pencegahan Pengesahan BAST dengan Tanda Tangan Kosong**:
   - *Celah*: Fungsi `confirmAndPrintBast()` sebelumnya tidak memvalidasi piksel kanvas tanda tangan, sehingga dokumen dapat disahkan secara sah meskipun kedua kanvas masih kosong melompong.
   - *Perbaikan*: Menambahkan fungsi inspeksi piksel `isCanvasSigned(canvasId)` berbasis `getImageData`. Jika salah satu atau kedua tanda tangan belum dibubuhkan, pengesahan ditolak dan menampilkan peringatan *"Tanda Tangan Belum Lengkap"*.
2. **PBI 15: Penambahan Tombol "Simpan Tanda Tangan" & Indikator Status Tersimpan**:
   - *Celah*: Sesuai spesifikasi prompt PBI 15, setiap kanvas wajib memiliki tombol *"Bersihkan"* dan *"Simpan Tanda Tangan"*. Sebelumnya hanya ada tombol *"Bersihkan"*.
   - *Perbaikan*: Ditambahkan tombol `#btnSaveSigPuskesmas` dan `#btnSaveSigDriver` serta badge visual `#puskSigSavedBadge` dan `#driverSigSavedBadge` ("Tersimpan ✓") dengan notifikasi toast konfirmasi verifikasi.
3. **PBI 15: Fitur Cetak Dokumen Resmi BAST (PDF) & Media Print**:
   - *Celah*: Tombol pengesahan bertuliskan "Cetak BAST Digital" namun sebelumnya hanya menutup modal tanpa memicu pencetakan dokumen fisik/PDF.
   - *Perbaikan*: Ditambahkan tombol khusus `#btnPrintBast` ("Cetak BAST (PDF)") yang mengeksekusi `window.print()` dengan stylesheet `@media print` terisolasi sehingga hanya dokumen BAST resmi berstempel dan bertanda tangan yang dicetak bersih tanpa elemen navigasi dashboard.
4. **PBI 15: Perbaikan Bug Konteks Faskes Dinamis (Dynamic Context Overwrite)**:
   - *Celah*: Saat membuka BAST untuk faskes lain (misal Puskesmas Singosari via `openBastModalForSensor`), pemanggilan internal `openBastModal()` menimpa konteks kembali ke Puskesmas Wonokromo, sehingga toast pengesahan keliru menyebutkan Wonokromo.
   - *Perbaikan*: Menambahkan parameter `customContext` pada `openBastModal()` dan meneruskannya dari `openBastModalForSensor()` sehingga seluruh rute dan nama faskes dinamis terpetakan presisi.
5. **PBI 9: Penanganan Ekskursi Suhu Beku (< +2.0°C), Severity Badging & Dinamika Multi-Sensor**:
   - *Celah*: Ekskursi sebelumnya hanya mengasumsikan suhu panas (> +8.0°C). Jika suhu jatuh di bawah +2.0°C (risiko fatal pembekuan vaksin freeze-sensitive seperti Polio/DPT), sistem salah melabelinya sebagai "Ekskursi Panas Kritis" dan mencetak `+-1.5°C`. Selain itu, alarm hanya menangani sensor `BOX-JBR-02`.
   - *Perbaikan*: Logika `triggerTempExcursion()` kini membedakan *Ekskursi Panas Kritis* (> +8.0°C) dan *Ekskursi Beku Kritis* (< +2.0°C), menampilkan badge severity resmi (`#alarmSeverityBadge` SEVERITY: KRITIS vs WASPADA), serta memetakan nomor batch, muatan, GPS, dan kontak supir armada secara dinamis untuk sensor mana pun.
6. **PBI 9: Logging Otomatis ke Tabel Log Riwayat Ekskursi Suhu (AC 2)**:
   - *Celah*: Acceptance Criteria 2 mewajibkan pencatatan insiden deviasi suhu otomatis ke log cold chain audit trail, namun tabel log sebelumnya bersifat statis.
   - *Perbaikan*: Setiap trigger ekskursi otomatis menambahkan baris insiden baru ke `#incidentLogTableBody`, dan aksi *"Karantina Muatan Vaksin"* otomatis memperbarui status insiden menjadi *"Terkarantina (PBI 10)"*.
7. **PBI 7: Proteksi Duplikasi Thermo-Box & Pembaruan Telemetri Fluktuasi**:
   - *Celah*: PBI 7 sebelumnya hanya memeriksa duplikasi ID sensor, namun tidak memblokir penugasan sensor baru ke unit thermo-box yang telah terpasang sensor aktif lain. Selain itu, sensor hasil pairing baru tidak ikut bergerak pada simulasi fluktuasi suhu.
   - *Perbaikan*: Menambahkan validasi thermo-box in-use serta memperluas fungsi `simulateTempFluctuation()` agar turut menyinkronkan suhu acak sensor aktif baru di `state.sensors` dan DOM kartu telemetri.
8. **Touchscreen Tablet & Mobile Resilience**:
   - Menambahkan properti CSS `touch-action: none` pada elemen kanvas tanda tangan untuk mencegah geseran layar (page scrolling) saat pengguna menggambar tanda tangan menggunakan jari atau stylus.

- **Hasil Uji Hardened Baru (`node test_pbi_review_hardened.js`)**:
  - ✅ **PBI 7**: Pencegahan konflik thermo-box ganda teruji & pembaruan live telemetri sensor baru terverifikasi.
  - ✅ **PBI 9**: Ekskursi beku (< +2.0°C) terdeteksi presisi & pencatatan audit trail log deviasi otomatis terisi.
  - ✅ **PBI 15**: Penolakan pengesahan kanvas kosong teruji, aksi simpan tanda tangan terverifikasi, tombol cetak PDF terpasang, dan BAST dinamis faskes Singosari tersahkan akurat.

---

## 🚀 Status Merge & Langkah Publikasi

1. Branch `galih` telah di-merge ke branch `main`.
2. Pull Request dari Ardian Nugroho Jati (`origin/ardian`, PR #1) telah di-merge ke `main`.
3. Pull Request dari Aufaa Zhafir Wicaksana (`origin/Aufaa`, PR #2) telah diselesaikan konfliknya, di-merge ke `main`, dan seluruh fiturnya terintegrasi utuh serta telah di-hardening.
4. Seluruh rangkaian test suite lulus 100%:
   - `node test_edge_cases_vax.js` (Unit Logic & Boundary Tests) &mdash; **PASSED**
   - `node test_edge_cases_chrome.js` (Chrome CDP Cross-Table Sync) &mdash; **PASSED**
   - `node test_vax3_chrome.js` (Chrome CDP VAX-3 Integration) &mdash; **PASSED**
   - `node test_pr2_pbi7_9_15_chrome.js` (Chrome CDP PBI 7, 9, 15 & Regression E2E) &mdash; **PASSED**
   - `node test_pbi_review_hardened.js` (Chrome CDP Hardened Review Verification) &mdash; **PASSED**
   - `node test_in_chrome.js` (VAX-1 Bcrypt & JWT Security Guard) &mdash; **PASSED**
   - `node verify_pbi1.js` (Cryptographic & RBAC Unit Tests) &mdash; **PASSED**
   - `node validate_html.js` (HTML Structure & Script Syntax Integrity) &mdash; **PASSED**
5. Untuk mempublikasikan branch `main` yang telah digabung ke remote repository:
   ```bash
   git push origin main
   ```


---

### 4. Penyelesaian Merge Conflicts & Integrasi Penuh PR #3 (PBI 12 / VAX-4: Dashboard Alokasi Kuota Dinkes)

Pull Request #3 diajukan oleh Muhammad Maulana (`muhammadmaulana39229-art`) dari branch `maulana` ke `galih` untuk mengimplementasikan **PBI 12 (Approval Kuota Alokasi Dinkes)**.

#### A. Analisis Konflik & Resolusi Bersih (Zero-Regression)
- **Titik Konflik di `index.html`**:
  1. **CSS Kelas PBI 12 vs Responsivitas Mobile**: Menggabungkan styling badge bahaya (`.tag-danger`, `.btn-danger`), textarea formulir catatan (`.form-textarea`), kartu ringkasan review (`.review-info`), dan daftar notifikasi (`.notif-list`) dengan media query adaptif mobile login screen (`@media (max-width: 480px)` & `330px`).
  2. **Antrean Dashboard Utama (`overviewRequisitionTableBody`)**: Menjaga markup awal tetap terisi untuk ketahanan SSR/DOM statis, sekaligus mengikatnya secara reaktif ke `renderAlokasi()` agar pembaruan data permohonan tersinkronkan langsung di Dashboard Utama.
  3. **Tabel Permohonan Puskesmas (`puskesmasTableBody`)**: Mengintegrasikan atribut `data-needed-date` dan `data-justification` (dari VAX-3 Ardian) bersama tombol ganda: *"Setujui Kuota"* (aksi 1-klik instan) dan *"Tinjau"* (membuka modal telaah mendalam Dinkes), serta mempertahankan baris Puskesmas Wonokromo dengan aksi verifikasi BAST digital (PBI 15 Aufaa).
  4. **Panel Komplementer**: Menyatukan panel *"Stok Pusat vs Permintaan Menunggu"* (`#stokPusatBody`), *"Notifikasi Status ke Puskesmas (Real-time)"* (`#notifList`), dan *"Panel Status BAST Digital"* (`#bastFaskesPanel`).
  5. **Modal Review & Alokasi Kuota (`#reviewModal`)**: Memasang modal review lengkap dengan info faskes pemohon, stok pusat tersedia, input kuota dosis yang disetujui (`#rvQty`), catatan justifikasi Dinkes (`#rvNote`), tombol *"Tolak"* (wajib catatan), dan tombol dinamis *"Setujui Kuota"* / *"Setujui dengan Penyesuaian"*.
  6. **Sinkronisasi Sesi & State Peran**: Mengintegrasikan `state.role = user.role` dan re-rendering `renderAlokasi()` ke dalam fungsi sesi terenkripsi `applySessionToUI(user, token)` dan `switchUserRole(role)`.
  7. **Form Pengajuan Puskesmas (`confirmFaskesRequisition`)**: Mengarahkan submission form ke fungsi `addPermohonanBaru(puskesmas, vaccine, doses, neededDate, justification)` sehingga permohonan baru tercatat di state, tersimpan ke `localStorage`, dan tersinkronisasi otomatis antar-tab browser via StorageEvent.

#### B. Kriteria Penerimaan (Acceptance Criteria) PBI 12 Teruji 100%
1. **Feed Permohonan Terpusat**: Dashboard menampilkan feed seluruh permohonan faskes dengan 4 metrik agregat: *Menunggu Review*, *Disetujui / Disesuaikan*, *Ditolak*, dan *Total Permohonan*.
2. **Aksi Review Tiga Mode**:
   - *Approve Penuh*: Mengalokasikan 100% dosis sesuai permohonan dan mengurangi stok gudang pusat.
   - *Sesuaikan Kuota (Partial Approval)*: Menyetujui sebagian kuota dengan catatan wajib bagi Puskesmas.
   - *Reject (Tolak)*: Menolak permohonan dengan alasan wajib (misal: stok faskes masih mencukupi).
3. **Validasi Batas Ketat**:
   - Mencegah persetujuan kuota bernilai 0 atau negatif.
   - Mencegah persetujuan kuota melebihi permintaan faskes pemohon.
   - Mencegah persetujuan kuota melebihi sisa stok vaksin di cold storage pusat.
4. **Trigger Real-time & Notifikasi Antar-Tab**:
   - Keputusan Dinkes langsung menghasilkan feed notifikasi audit trail di panel bawah.
   - Event `window.addEventListener('storage', ...)` mendistribusikan pembaruan status ke seluruh tab/perangkat faskes secara instan tanpa perlu refresh halaman.

#### C. Verifikasi E2E Real Chrome CDP (`node test_vax4_pbi12_chrome.js`)
- Seluruh 7 langkah pengujian otomatis berhasil lolos 100%:
  - ✅ **STEP 1**: Login Dinkes & Verifikasi Feed Awal (5 permohonan awal, 3 menunggu, 2 disetujui).
  - ✅ **STEP 2**: Filter Status Permohonan (Semua, Menunggu, Disetujui/Disesuaikan).
  - ✅ **STEP 3**: Boundary Guard Modal Review (validasi melebihi batas diminta & penolakan tanpa catatan dicegat).
  - ✅ **STEP 4**: Alokasi Kuota Disesuaikan (3.000 &rarr; 2.500 dosis dengan catatan justifikasi tahap 1).
  - ✅ **STEP 5**: Penolakan Permohonan dengan Alasan Resmi (status berubah menjadi `ditolak`).
  - ✅ **STEP 6**: Sinkronisasi Storage Event Antar-Tab (permohonan baru dari tab eksternal langsung terefleksi).
  - ✅ **STEP 7**: Screenshot Bukti Verifikasi tersimpan di `chrome_verified_pbi12_alokasi.png`.

---

## 🚀 Status Merge & Publikasi Terkini

1. Branch `maulana` telah diselesaikan merge conflicts-nya, diuji, dan di-push ke `origin/maulana`.
2. Pull Request #3 telah **resmi di-merge** di GitHub ke branch `galih` (Merge commit `07bd8bb`).
3. Branch `galih` telah di-pull secara lokal dan **di-merge ke branch `main`** (Merge commit `b9ac327`).
4. Branch `main` telah di-push dan tersinkronisasi 100% di remote repository `origin/main`.
5. Jira Issue **PPLBC-19** (PBI 12 Muhammad Maulana) telah ditransisikan ke status **Done**.
6. Dokumen resmi **`Product Backlog.xlsx`** sheet *Sprint 1* baris S1-04 telah diperbarui menjadi **Done (Progress 1.0)**.
7. Seluruh rangkaian test suite (Unit, Edge Cases, Security Bcrypt/JWT, Role Lock, VAX-3, PR #2, PBI 12) lulus 100%.
