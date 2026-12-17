# VaxChain ID

Sistem pengelolaan rantai pendingin vaksin (*cold-chain*), distribusi berbasis **FEFO** (*First Expired, First Out*), pemantauan telemetri suhu *real-time* (SSE), serta simulator suhu kotak pendingin IoT.

---

## 1. Arsitektur & Daftar Service

Proyek ini terdiri dari **4 service Node.js** (3 service inti + 1 SQLite Web Viewer untuk development) dan **1 database SQLite lokal**:

| Komponen | Direktori / Entry Point | Port Default | URL Akses |
| :--- | :--- | :--- | :--- |
| **Backend API & SSE Hub** | `backend/server.js` | `3000` | `http://localhost:3000` (`GET /api/health`) |
| **Frontend Web App** | `frontend/server.js` | `5173` | `http://localhost:5173` |
| **Simulator Suhu IoT** | `simulator/server.js` | `5174` | `http://localhost:5174` |
| **SQLite Web Viewer (Dev)** | `db-viewer/server.js` | `5175` | `http://localhost:5175` |
| **Database SQLite** | `backend/db/vaxchain.sqlite` | — | File lokal (`node:sqlite`, 24 tabel) |

---

## 2. Prasyarat

- **Node.js `v24+`** (wajib mendukung modul bawaan `node:sqlite` / `DatabaseSync`; terverifikasi di `v24.12.0`).
- **npm** (termasuk dalam instalasi Node.js).

Cek versi Node.js Anda terlebih dahulu:

```bash
node -v
npm -v
```

---

## 3. Instalasi & Konfigurasi Awal

1. **Clone repositori dan masuk ke direktori proyek:**

   ```bash
   git clone https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git
   cd SI4803-KELBC
   ```

2. **Install seluruh dependensi:**

   ```bash
   npm install
   ```

3. **Konfigurasi environment (opsional untuk development):**

   Salin `.env.example` menjadi `.env` jika ingin mengubah port default atau path database:

   ```bash
   cp .env.example .env
   ```

   > **Catatan:** Pada mode development tanpa `.env`, aplikasi otomatis membuat `JWT_SECRET` dan `SIMULATOR_API_KEY` sementara di direktori temp OS (`backend/config/runtimeSecrets.js`). Pada mode `NODE_ENV=production`, kedua variabel tersebut wajib diisi di `.env`.

---

## 4. Menjalankan Semua Service

### Opsi A — Satu Perintah untuk Semua Service (Disarankan)

Menjalankan **Backend (`:3000`)**, **Frontend (`:5173`)**, **Simulator (`:5174`)**, dan **SQLite Web Viewer (`:5175`)** sekaligus dalam satu terminal:

```bash
npm run dev:all
```

Perintah ini menjalankan `node scripts/dev-all.js` dan secara otomatis menginisialisasi serta mengisi (*seed*) database SQLite jika database belum ada atau masih kosong.

Untuk menghentikan seluruh service sekaligus (baik dari terminal yang sama dengan `Ctrl + C` maupun dari terminal lain tanpa perlu mencari PID):

```bash
npm run stop:all
```

### Opsi B — Menjalankan Per Service di Terminal Terpisah

Jika ingin menjalankan secara terpisah:

```bash
# Terminal 1 - Backend API
npm run backend        # atau `npm run backend:dev` untuk auto-reload (node --watch)

# Terminal 2 - Frontend Web App
npm run frontend

# Terminal 3 - Simulator Suhu Kotak Pendingin
npm run simulator

# Terminal 4 - SQLite Web Viewer (opsional)
npm run db:ui
```

### URL Setelah Berjalan

- **Aplikasi Utama (Frontend):** `http://localhost:5173`
- **Simulator Suhu Kotak Pendingin:** `http://localhost:5174`
- **SQLite Web Viewer (ala phpMyAdmin):** `http://localhost:5175`
- **Healthcheck Backend API:** `http://localhost:3000/api/health`

---

## 5. Akun Demo Login (Data Awal)

Saat login di `http://localhost:5173`, tersedia panel **Akun Contoh Pengujian** untuk mengisi email secara otomatis. Kata sandi default seluruh akun *seed* adalah:

```text
Password123!
```

Daftar akun per peran aktif (4 peran):

| Peran (`role`) | Email | Wilayah / Unit |
| :--- | :--- | :--- |
| **Admin Dinkes** (`dinkes`) | `admin.dinkes@jatimprov.go.id` | Dinas Kesehatan Provinsi Jawa Timur (Global) |
| **Petugas Gudang** (`gudang`) | `gudang.surabaya@farmasi.id` | UPTD Gudang Farmasi Surabaya (`GF-SBY`) |
| **Petugas Gudang** (`gudang`) | `gudang.malang@farmasi.id` | UPTD Gudang Farmasi Malang (`GF-MLG`) |
| **Petugas Gudang** (`gudang`) | `gudang.jember@farmasi.id` | UPTD Gudang Farmasi Jember (`GF-JBR`) |
| **Petugas Puskesmas** (`puskesmas`) | `puskesmas.wonokromo@surabaya.go.id` | Puskesmas Wonokromo (`PKM-WNK`) |
| **Petugas Puskesmas** (`puskesmas`) | `puskesmas.tambaksari@surabaya.go.id` | Puskesmas Tambaksari (`PKM-TBS`) |
| **Petugas Puskesmas** (`puskesmas`) | `puskesmas.kepanjen@malang.go.id` | Puskesmas Kepanjen (`PKM-KPJ`) |
| **Petugas Puskesmas** (`puskesmas`) | `puskesmas.ambulu@jember.go.id` | Puskesmas Ambulu (`PKM-AMB`) |
| **Produsen Vaksin** (`produsen`) | `supplychain@biofarma.co.id` | PT Bio Farma (Persero) (`MFG-BIOFARMA`) |
| **Produsen Vaksin** (`produsen`) | `supplychain@kimiafarma.co.id` | PT Kimia Farma Tbk (`MFG-KIMIAFARMA`) |

---

## 6. Lokasi & Cara Melihat Tampilan Database SQLite

### Lokasi File Database

- **Path default:** `backend/db/vaxchain.sqlite`
- File database di-ignore oleh Git (`.gitignore`) dan dibuat otomatis saat `backend/server.js` dijalankan pertama kali atau saat menjalankan `npm run seed`.
- Lokasi file dapat diubah melalui environment variable `VAXCHAIN_DB_PATH`.
- Database menggunakan mode `PRAGMA journal_mode = WAL`, sehingga file pendamping `vaxchain.sqlite-wal` dan `vaxchain.sqlite-shm` dapat muncul ketika server aktif.

### Reset & Seed Ulang Database

Untuk mengembalikan isi database ke data awal yang bersih:

```bash
npm run seed
```

### Cara 1 — SQLite Web Viewer Bawaan (ala phpMyAdmin) — Paling Mudah

Saat Anda menjalankan `npm run dev:all` (atau `npm run db:ui` secara terpisah), buka browser ke:

```text
http://localhost:5175
```

Fitur yang tersedia:
- **Sidebar 24 tabel** beserta jumlah baris dan pencarian nama tabel.
- **Jelajahi Data, Tambah, Edit, & Hapus Baris** langsung dari UI (dengan pencarian & pagination).
- **Struktur Tabel** (`PRAGMA table_info`, Foreign Keys, dan Indexes).
- **Konsol SQL** untuk menjalankan query baca/tulis secara langsung (`Ctrl + Enter`).
- *Catatan dialek:* Database menggunakan **SQLite** (bukan MySQL). Query standar (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) sama dengan MySQL, namun untuk cek daftar tabel/struktur gunakan `SELECT name FROM sqlite_master WHERE type='table';` atau `PRAGMA table_info(nama_tabel);` (bukan `SHOW TABLES` / `DESCRIBE`), dan untuk waktu saat ini gunakan `CURRENT_TIMESTAMP` / `datetime('now')` (bukan `NOW()`).

> **Keamanan:** SQLite Web Viewer otomatis nonaktif pada `NODE_ENV=production` kecuali `ALLOW_DB_VIEWER=1` disetel eksplisit.

### Cara 2 — Langsung via Terminal dengan `node:sqlite` (Tanpa Install Tool Tambahan)

Perintah berikut bekerja di **PowerShell (Windows)** maupun **Bash (macOS/Linux)** menggunakan Node.js yang sudah terpasang:

- **Lihat daftar seluruh 24 tabel:**

  ```bash
  node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('backend/db/vaxchain.sqlite'); console.table(db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE ? ORDER BY name').all('table', 'sqlite_%'));"
  ```

- **Lihat jumlah baris di setiap tabel:**

  ```bash
  node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('backend/db/vaxchain.sqlite'); const tables = db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE ? ORDER BY name').all('table', 'sqlite_%'); console.table(tables.map(t => ({ table: t.name, rows: db.prepare('SELECT COUNT(*) AS c FROM ' + t.name).get().c })));"
  ```

- **Lihat isi tabel tertentu (contoh tabel `users`):**

  ```bash
  node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('backend/db/vaxchain.sqlite'); console.table(db.prepare('SELECT id, username, email, role_id, status FROM users').all());"
  ```

- **Lihat stok batch atau alarm suhu:**

  ```bash
  node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync('backend/db/vaxchain.sqlite'); console.table(db.prepare('SELECT id, batch_code, vaccine_id, warehouse_id, available_quantity, expiry_date, status FROM batches').all());"
  ```

### Cara 3 — Tampilan GUI Eksternal (Alternatif)

1. **VS Code Extension (*SQLite Viewer* / *SQLite*):**
   - Install extension **SQLite Viewer** (Florian Klampfer) di VS Code.
   - Klik file `backend/db/vaxchain.sqlite` di panel Explorer VS Code untuk membuka tabel secara interaktif.
2. **DB Browser for SQLite (Desktop GUI):**
   - Buka [DB Browser for SQLite](https://sqlitebrowser.org/).
   - Klik **Open Database** &rarr; pilih file `backend/db/vaxchain.sqlite` &rarr; buka tab **Browse Data**.
3. **DBeaver / DataGrip:**
   - Buat koneksi baru dengan driver **SQLite** dan arahkan ke `backend/db/vaxchain.sqlite`.

### Cara 4 — SQLite CLI (`sqlite3`)

Jika `sqlite3` sudah terpasang di sistem Anda:

```bash
sqlite3 backend/db/vaxchain.sqlite
```

Perintah dasar di dalam prompt `sqlite>`:

```sql
.tables
.headers on
.mode column
SELECT id, username, email, status FROM users;
.quit
```

---

## 7. Menjalankan Pengujian (Automated Tests)

Seluruh pengujian menggunakan database terisolasi (`VAXCHAIN_DB_PATH` sementara) sehingga tidak merusak data `backend/db/vaxchain.sqlite`:

```bash
# Jalankan seluruh rangkaian test utama
npm test

# Pengujian per kategori / modul
npm run test:api        # Uji isolasi API & RBAC backend
npm run test:e2e        # Uji multi-port simulator & 4-alarm E2E
npm run test:ui         # Audit visibilitas UI, responsivitas, dan bahasa
npm run test:shutdown   # Uji graceful shutdown skrip dev:all

# Pengujian per kelompok PBI
npm run test:pbi-galih
npm run test:pbi-hanafi
npm run test:pbi-zafir
```

---

## 8. Struktur Direktori Utama

```text
.
├── backend/
│   ├── config/          # Koneksi node:sqlite (24 tabel), migrasi, & runtime secrets
│   ├── controllers/     # Handler endpoint REST API
│   ├── db/              # Lokasi file database lokal (vaxchain.sqlite)
│   ├── middlewares/     # Autentikasi JWT, RBAC, & Simulator API Key
│   ├── routes/          # Definisi rute API Express
│   ├── seeders/         # Seeder data awal (seed_initial_data.js)
│   ├── services/        # Logika bisnis (FEFO, scope isolasi, SSE hub, kapasitas)
│   └── server.js        # Entry point server backend (:3000)
├── frontend/
│   ├── css/             # Token desain & stylesheet
│   ├── js/              # Modul API, state, komponen modal, & halaman per modul
│   ├── index.html       # Halaman utama aplikasi web
│   └── server.js        # Static server frontend (:5173)
├── simulator/
│   ├── index.html       # Antarmuka simulator suhu kotak pendingin
│   └── server.js        # Server simulator (:5174)
├── db-viewer/
│   ├── index.html       # Antarmuka SQLite Web Viewer ala phpMyAdmin
│   ├── css/viewer.css
│   ├── js/viewer.js
│   └── server.js        # Server SQLite Web Viewer (:5175)
├── scripts/
│   ├── dev-all.js       # Runner paralel Backend + Frontend + Simulator + DB Viewer
│   ├── stop-all.js      # Menghentikan seluruh service VaxChain ID sekaligus
│   └── serverLifecycle.js
├── tests/               # Pengujian E2E, UI audit, dan pengujian per PBI
├── .env.example         # Contoh konfigurasi environment
└── package.json         # Daftar script npm dan dependensi
```
