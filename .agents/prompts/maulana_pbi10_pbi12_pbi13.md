# 📌 Prompt Templates: Maulana — PBI 10, PBI 12 & PBI 13

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 10 — Temperature Incident Report & Automated Quarantine Lock

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 10:

[PBI 10 - Kebutuhan Fungsional]
Sebagai Petugas Puskesmas atau Pengelola Gudang, saya ingin melaporkan insiden kerusakan suhu dan mengunci batch menjadi terkarantina agar vaksin yang rusak tidak terdistribusi atau digunakan.

Spesifikasi Teknis:
1. Buat modal "Laporan Insiden Suhu & Tindakan Karantina Batch":
   - Pilih Batch Vaksin yang mengalami insiden (misal `LOT-JBR-02` / `LOT-BCG-2401-A`).
   - Riwayat Pelanggaran Suhu: Suhu tertinggi tercatat, lama durasi di luar batas aman (+2°C s.d +8°C).
   - Input Deskripsi Kronologi Kejadian (contoh: mesin pendingin mobil mogok selama 40 menit di jalur Jember).
   - Tindakan Petugas: Radio button "Karantina Sementara untuk Uji Laboratorium Dinkes" atau "Pemusnahan Batch Rusak Total".
2. Eksekusi Penguncian Karantina:
   - Ketika dikonfirmasi, sistem secara otomatis mengubah status batch menjadi "TERKARANTINA".
   - Kunci batch tersebut agar TIDAK BISA dipilih dalam alokasi FEFO maupun pengiriman ke faskes.
   - Perbarui tampilan badge di tabel inventaris menjadi tag merah soft "TERKARANTINA - DILARANG DISTRIBUSI".
   - Tampilkan toast sukses mitigasi insiden.

[Batasan Desain Wajib]
- Gaya formulir tegas, bersih, dan rapi.
- Indikator status karantina menggunakan warna soft crimson (#dc2626, background #fef2f2, border #fecaca).
- Hindari badge berkedip norak sesuai panduan `.agents/rules/anti_ai_slop_guide.md`.
```

---

### 🟢 Prompt 2: PBI 12 — Dinkes Regional Vaccine Quota Review & Approval Workflow

```text
Kamu adalah Senior Fullstack Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 12:

[PBI 12 - Kebutuhan Fungsional]
Sebagai Admin Dinkes/Pusat, saya ingin meninjau dan menyetujui kuota alokasi vaksin regional agar distribusi stok antar-wilayah tetap proporsional dan terencana.

Spesifikasi Teknis:
1. Buat modal / view detail peninjauan permohonan puskesmas (ketika tombol "Review" pada baris puskesmas diklik):
   - Informasi Profil Puskesmas Pemohon (Target sasaran balita, kapasitas cold room lokal, sisa stok berjalan).
   - Form Penyesuaian Kuota:
     * Dosis yang Diajukan (misal: 3.000 dosis)
     * Dosis yang Disetujui Dinkes (input angka yang dapat disesuaikan Dinkes, misal: disetujui 2.500 dosis sesuai proporsi kuota regional).
   - Catatan / Disposisi Resmi Dinkes.
   - Pilihan Keputusan: Tombol "Setujui Alokasi", "Sesuaikan Kuota", atau "Tolak / Tunda".
2. Integrasi ke Dashboard:
   - Baris tabel di dashboard utama otomatis terupdate statusnya menjadi "Disetujui Dinkes" dengan tag hijau mint.
   - Hitung ulang total akumulasi kuota dosis yang siap diagregasikan ke PO Produsen.

[Batasan Desain Wajib]
- Desain minimalis profesional, input angka proporsional dengan satuan "Dosis".
- Tombol aksi primary #0d9488 dan outline #e2e8f0.
- Mengikuti panduan `.agents/rules/design_system.md`.
```

---

### 🟢 Prompt 3: PBI 13 — Delivery Scheduling, Fleet Assignment & Cold-Retention Timer

```text
Kamu adalah Logistics & Frontend Specialist di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 13:

[PBI 13 - Kebutuhan Fungsional]
Sebagai Admin Dinkes/Pusat, saya ingin menyusun jadwal pengiriman, penugasan armada, dan estimasi rute logistik agar vaksin tiba sesuai target waktu sebelum batas ketahanan pendingin habis.

Spesifikasi Teknis:
1. Buat modal "Penjadwalan Pengiriman & Penugasan Armada Logistik":
   - Pilih Permintaan Vaksin yang sudah berstatus "Disetujui Dinkes".
   - Pilih Gudang Asal Pengirim & Puskesmas Tujuan.
   - Penugasan Armada Truk Pendingin (Pilihan: Truk Pendingin Box 01 / Box 02 / Mobil Vaksin Lapangan).
   - Nama Pengemudi (Driver) & Nomor Kontak.
   - Tanggal & Jam Keberangkatan.
   - Estimasi Waktu Tempuh Perjalanan (misal: 2 Jam 15 Menit).
   - Indikator Ketahanan Cold Box (Ice Pack / Active Chiller):
     * Tampilkan batas aman ketahanan es (misal: "Ketahanan Pendingin Maksimal: 8 Jam").
     * Timer countdown atau status kalkulasi: "Aman &mdash; Selisih Waktu Cadangan 5 Jam 45 Menit".
2. Konfirmasi & Cetak Surat Tugas Distribusi:
   - Tombol simpan yang otomatis menerbitkan jadwal dan memunculkan toast konfirmasi.

[Batasan Desain Wajib]
- Tata letak bersih, timeline rute yang rapi dengan garis tipis #e2e8f0.
- Indikator waktu dan ketahanan pendingin yang tenang, tidak berkedip norak.
- Konsisten dengan palet Clinical Emerald dan font Plus Jakarta Sans.
```
