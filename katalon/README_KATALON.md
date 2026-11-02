# 🧪 Panduan Otomasi Pengujian Katalon Studio — VaxChain ID

Repositori ini telah dilengkapi dengan proyek pengujian otomatis berbasis **Katalon Studio** (`VaxChain-Testing.prj`) untuk memverifikasi fitur aplikasi web VaxChain ID (PPL SI4803 Kelompok B-C).

---

## 📁 Struktur Folder Proyek Katalon

```text
katalon/
├── VaxChain-Testing.prj              # Definisi proyek utama Katalon Studio
├── .project & .classpath             # Metadata Eclipse/Katalon IDE
├── Profiles/
│   └── default.glbl                  # Variabel global (BASE_URL, Kredensial, Timeout)
├── Object Repository/                # Elemen UI yang dipetakan (XPath & CSS Selector)
│   ├── Page_Login/                   # Elemen layar login (email, password, submit, demo pills)
│   ├── Page_Dashboard/               # Elemen navigasi sidebar, role badge, logout
│   └── Page_Inbound/                 # Elemen modal form & tabel stok FEFO (PBI 3 Aron)
├── Test Cases/Sprint1/               # Kasus uji terstruktur
│   ├── TC01_Login_Admin_Dinkes       # Verifikasi login positif & wewenang penuh Dinkes
│   ├── TC02_Login_Gudang_Redirect    # Verifikasi redireksi otomatis ke modul FEFO
│   ├── TC03_Login_Invalid_Password   # Uji negatif penolakan kata sandi salah (bcrypt)
│   ├── TC04_Inbound_Batch_Reg_PBI3   # Uji input batch vaksin baru & tabel FEFO (Aron)
│   └── TC05_RouteGuard_Unauthorized  # Uji proteksi rute 403 Forbidden (RBAC Guard)
├── Scripts/Sprint1/                  # Script eksekusi logika pengujian dalam bahasa Groovy
└── Test Suites/                      # Kumpulan skenario pengujian regression
    ├── TS_Sprint1_Regression.ts      # Seluruh kasus uji Sprint 1 (5 Test Cases)
    └── TS_Authentication.ts          # Khusus pengujian modul autentikasi & sesi
```

---

## 🚀 Cara Menjalankan di Katalon Studio (GUI)

1. Buka aplikasi **Katalon Studio** dari komputer kamu:
   - Path aplikasi: `C:\Users\Aron Siregar\.katalon\packages\KS-11.1.2\katalon.exe`
2. Pada menu bar Katalon Studio, klik **File** &rarr; **Open Project**.
3. Arahkan dan pilih file:
   `D:\GIT PUSH\SI4803-KELBC\katalon\VaxChain-Testing.prj`
4. Di panel kiri (*Tests Explorer*):
   - Buka folder `Test Suites` &rarr; klik ganda pada `TS_Sprint1_Regression`.
   - Pastikan server lokal aplikasi berjalan (`npm start` atau `file:///` aktif).
   - Klik tombol **Run** hijau (pilih browser **Chrome**) di pojok kanan atas.
5. Katalon Studio akan secara otomatis membuka Google Chrome, mengeksekusi semua langkah pengujian, dan menampilkan laporan log sukses/gagal di tab *Log Viewer*.

---

## ⚡ Cara Menjalankan via Terminal / CLI

Kamu juga bisa mengeksekusi pengujian secara otomatis tanpa membuka UI Katalon:

```cmd
# Menggunakan file batch:
run_katalon_tests.bat

# Atau via npm:
npm run test:katalon
```

Laporan hasil pengujian akan disimpan di folder `katalon/Reports/`.
