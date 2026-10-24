# 🔍 Pull Review: Inisialisasi Repositori, Redesain UI Minimalis SaaS HealthTech, & Framework AI Agent (.agents)

**Target Branch**: `main` &larr; **Source Branch**: `galih`  
**Author**: Kadek Galih Mahotama (Project Manager / Kelompok B-C SI4803)  
**Status**: Ready for PM Review & Merge to `main`

---

## 📌 Ringkasan Eksekutif Perubahan

Pull review ini merangkum penyelesaian integrasi repositori GitHub `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git` pada branch `galih`, perbaikan mendasar antarmuka pengguna (`index.html`) dari tampilan berantakan bawaan AI (*AI slop*) menjadi desain minimalis modern ala Linear/Stripe, serta penyusunan framework AI Agent lengkap di folder `.agents/`.

### 1. Redesain Antarmuka Minimalis (`index.html`)
- **Penghapusan Total Elemen "AI Slop"**: Menghilangkan tata letak padat bertumpuk (yang sebelumnya memaksakan 4 modul dan 2 tabel terjepit berdampingan dalam satu layar sempit), menghapus badge norak, dan menghilangkan animasi pulsing yang mengganggu.
- **Arsitektur Multi-View Bersih (6 Modul Operasional)**:
  1. **Dashboard Utama (`overview`)**: KPI eksekutif (Total Stok, Rata-rata Suhu, Permintaan Pending, PO Aktif), ringkasan status sensor terkini, dan antrean persetujuan permohonan faskes.
  2. **Telemetri Suhu IoT (`telemetry`)**: 4 kartu pemantauan sensor thermo-box/cold room (+2.0°C s.d +8.0°C), simulator ping fluktuasi suhu live, dan log audit ekskursi suhu standar WHO/Kemenkes.
  3. **Inventaris & FEFO (`fefo`)**: Tabel inventaris batch vaksin dengan sorting masa kedaluwarsa otomatis, modal pencatatan stok masuk (inbound), dan modal alokasi pengeluaran FEFO yang memotong stok otomatis dari batch terdekat expiry.
  4. **Permintaan Faskes (`faskes`)**: Manajemen permohonan pasokan dari Puskesmas, modal pengajuan permohonan baru, serta tombol persetujuan kuota yang langsung memperbarui status dan menghitung mundur KPI antrean pending.
  5. **Pengadaan Produsen (`procurement`)**: Rekapitulasi Purchase Order (PO) ke Bio Farma, Kimia Farma, dan Sanofi, modal penerbitan PO baru yang menambah baris secara reaktif ke tabel, dan aksi penerbitan surat jalan (dispatch notice).
  6. **Pelacakan Armada GPS (`gps`)**: Kartu monitoring 3 armada truk logistik thermo-box (rute, progress bar perjalanan, kecepatan, suhu muatan, ETA) dan visualisasi peta rute koridor logistik Jawa Timur.
- **Role Switcher Interaktif**: Dropdown di topbar untuk menguji sudut pandang 4 aktor utama (Admin Dinkes, Pengelola Gudang, Petugas Puskesmas, Produsen Bio Farma).
- **Palet Warna Resmi Terjaga 100% (Clinical Emerald)**: Menggunakan token CSS resmi (`--primary: #0d9488`, `--sidebar-bg: #0c1e1c`, `--bg-page: #f8fafc`, `--temp-safe: #059669`).
- **Live Search Bar**: Menemukan batch vaksin, nama faskes, atau nomor PO secara instan di semua tabel.

---

### 2. Framework AI Agent Lengkap (`.agents/`)
Dirancang khusus agar anggota tim yang pemula (*newbie*) dalam *vibe coding* dapat bekerja mandiri dengan hasil yang seragam dan berstandar industri:
- **Aturan & Standar (`.agents/rules/`)**:
  * `system_rules.md`: Aturan dasar coding AI & integritas data cold chain (+2°C s.d +8°C).
  * `design_system.md`: Spesifikasi lengkap warna HEX, tipografi Plus Jakarta Sans, ukuran spacing, dan radius.
  * `anti_ai_slop_guide.md`: 5 panduan menghindari desain jelek bawaan AI.
  * `git_workflow.md`: Panduan alur percabangan dan konvensi commit.
- **Konteks Proyek (`.agents/context/`)**:
  * `project_overview.md`: Latar belakang VaxChain ID, SDG 3 & SDG 9, serta toleransi suhu.
  * `user_roles.md`: 4 Peran pengguna (Admin Dinkes, Gudang, Puskesmas, Produsen).
  * `pbi_master_catalog.md`: 18 PBI lengkap dengan prioritas, estimasi (total 424 jam), dan user story.
  * `team_roster_matrix.md`: Pembagian kerja 7 anggota tim (~72 jam per orang).
  * `sprint_1_jira.md`: Pemetaan 7 User Story Sprint 1 untuk impor Atlassian Jira.
- **Template Prompt Siap Pakai (`.agents/prompts/`)**:
  * Cheatsheet cara prompting untuk pemula.
  * 7 file template prompt khusus per anggota tim (Galih, Hanafi, Aron, Dania, Zafir, Ardian, Maulana). Anggota tinggal *copy-paste* langsung ke Cursor/ChatGPT/Windsurf.

---

### 3. Konfigurasi Git & Editor
- `.gitignore`: Mengabaikan file sampah sistem dan lock Excel temporary, namun **memastikan folder `.agents/` dipantau dan tidak diabaikan**.
- `.cursorrules`: Mengarahkan Cursor / Windsurf / Antigravity untuk otomatis mematuhi aturan `.agents/`.
- Percabangan Git: Branch lokal `main` telah disiapkan dan branch `galih` aktif terhubung ke `origin/galih`.

---

## 🧪 Catatan Pengujian & Verifikasi

- **Verifikasi Sintaks HTML/CSS/JS**:
  * Struktur tag HTML: 226/226 tag `div` berpasangan, 6/6 `section`, 46/46 `button`, 6/6 `table`, 28/28 `tr`, 144/144 `td`.
  * Seluruh 40 pemanggilan `getElementById` pada JavaScript terverifikasi 100% memiliki elemen DOM pasangannya di HTML.
  * Sintaks JavaScript divalidasi via Node.js runtime tanpa runtime syntax error.
  * Simulasi DOM headless memverifikasi navigasi multi-view, role switcher, alokasi FEFO, approval permohonan faskes, penambahan PO, dan fluktuasi sensor telemetri berjalan mulus tanpa pengecualian (*zero runtime exceptions*).
- **Verifikasi Git**:
  * Remote origin berhasil terhubung: `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git`.
  * Direktori `.agents/` terverifikasi aktif di-track (`git check-ignore -v .agents/` &rarr; `!.agents/**`).
  * Branch lokal `main` dan `galih` sinkron.

---

## 🚀 Langkah Selanjutnya (Untuk PM / Galih)

Setelah meninjau perubahan di branch `galih`:
1. Buka repositori di browser: https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC
2. Untuk menggabungkan branch `galih` ke `main` dan mempublikasikannya:
   ```bash
   git checkout main
   git merge galih
   git push -u origin main
   ```
3. Bagikan folder `.agents/prompts/` kepada teman-teman kelompok agar langsung dapat melakukan *vibe coding* dengan standar UI Clinical Emerald yang konsisten.
