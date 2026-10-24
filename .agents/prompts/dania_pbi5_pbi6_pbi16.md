# 📌 Prompt Templates: Dania — PBI 5, PBI 6 & PBI 16

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 5 — Barcode Scanner Inbound & Outbound Validation

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 5:

[PBI 5 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang atau Petugas Puskesmas, saya ingin memindai barcode kemasan vaksin agar validasi penerimaan dan pengeluaran barang fisik berlangsung cepat dan bebas salah ketik.

Spesifikasi Teknis:
1. Buat modal "Pemindai Barcode Vaksin (Barcode & QR Scanner)":
   - Tampilkan viewfinder scanner interaktif dengan garis laser pemindai visual minimalis (menggunakan HTML5 video webcam atau simulator input barcode).
   - Fitur Quick Scan Simulator: tombol cepat untuk mensimulasikan scan barcode batch yang ada (misal `LOT-BCG-2401-A`, `LOT-POL-2403-B`).
2. Setelah barcode terdeteksi:
   - Tampilkan kartu data batch: Nama Vaksin, Produsen, Tanggal Kedaluwarsa, Jumlah Vial per Box, dan Status Kelayakan Suhu.
   - Pilihan Aksi: "Validasi Penerimaan Masuk" atau "Validasi Pengeluaran Keluar".
3. Validasi otomatis: jika batch sudah kedaluwarsa atau terkarantina, munculkan indikator peringatan merah soft.

[Batasan Desain Wajib]
- Desain viewfinder bersih dan futuristik minimalis (border tipis #0d9488, animasi laser subtle).
- Typography rapi Plus Jakarta Sans.
- Hindari badge berlebihan sesuai panduan `.agents/rules/anti_ai_slop_guide.md`.
```

---

### 🟢 Prompt 2: PBI 6 — Daily Stock Condition Visual Dashboard & Charts

```text
Kamu adalah UI/UX & Frontend Specialist di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 6:

[PBI 6 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang dan Petugas Puskesmas, saya ingin melihat ringkasan visual dan grafik kondisi stok harian agar ketersediaan serta status kelayakan vaksin di fasilitas terpantau jelas.

Spesifikasi Teknis:
1. Buat section atau tab "Kondisi Stok Harian & Distribusi":
   - Visualisasi Breakdown Stok per Jenis Vaksin (BCG, Polio, Campak-Rubella, Pentavalen) menggunakan horizontal progress bar minimalis atau chart donat/bar ringan (menggunakan SVG atau Chart.js).
   - Indikator Status Kelayakan Stok:
     * Stok Aman (Masa kedaluwarsa &gt; 6 bulan): Hijau Mint
     * Stok Mendekati Expiry (&lt; 3 bulan): Amber
     * Stok Kritis / Karatina: Soft Red
2. Filter lokasi fasilitas: Dropdown untuk memilih Gudang Surabaya, Malang, Jember, atau Faskes terkait.

[Batasan Desain Wajib]
- Gaya visual sangat bersih ala Dashboard Stripe/Vercel.
- Warna: Clinical Emerald (#0d9488), mint (#059669), amber (#d97706), crimson (#dc2626).
- JANGAN gunakan chart yang penuh warna pelangi atau elemen 3D.
```

---

### 🟢 Prompt 3: PBI 16 — Daily Puskesmas Usage & Wastage (Spoilage) Recording

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 16:

[PBI 16 - Kebutuhan Fungsional]
Sebagai Petugas Puskesmas/Klinik, saya ingin mencatat jumlah pemakaian vaksin harian dan sisa dosis rusak (wastage) agar data inventaris faskes selalu sinkron dengan kondisi fisik riil di lapangan.

Spesifikasi Teknis:
1. Buat formulir minimalis "Pencatatan Pemakaian & Dosis Rusak (Wastage)":
   - Pilihan Tanggal Imunisasi.
   - Pilihan Batch Vaksin yang dibuka hari ini.
   - Input: Jumlah Dosis Berhasil Disuntikkan.
   - Input: Jumlah Dosis Rusak / Terbuang (Wastage).
   - Dropdown Alasan Kerusakan (Vial pecah, sisa buka vial lewat batas waktu/VVM berubah, suhu kulkas puskesmas drop).
2. Perhitungan Otomatis:
   - Hitung "Wastage Rate (%)" secara otomatis = (Dosis Rusak / Total Dosis Dibuka) * 100.
   - Jika wastage rate &gt; 10%, berikan tanda peringatan kuning soft.
3. Simpan dan perbarui rekap data harian faskes.

[Batasan Desain Wajib]
- Form input rapi, kalkulasi angka instan (real-time).
- Mengikuti palet Clinical Emerald dan aturan di `.agents/rules/design_system.md`.
```
