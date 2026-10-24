# 📌 Prompt Templates: Ardian — PBI 8 & PBI 11

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 8 — Real-Time Temperature Telemetry Graph (+2°C s.d +8°C Bands)

```text
Kamu adalah Data Visualization & Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 8:

[PBI 8 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin memantau grafik suhu thermo-box secara real-time agar stabilitas rentang aman (+2°C hingga +8°C) dapat terus dipastikan selama perjalanan.

Spesifikasi Teknis:
1. Buat modal / panel grafik interaktif "Grafik Telemetri Suhu Real-Time":
   - Tampilkan visualisasi grafik time-series (menggunakan Chart.js atau SVG path dinamis yang ringan dan responsif).
   - Zona Batas Aman: Buat area arsiran transparan hijau lembut di antara rentang suhu +2.0°C hingga +8.0°C.
   - Garis batas atas (+8°C) dan batas bawah (+2°C) ditandai dengan garis putus-putus berwarna amber/merah.
   - Garis kurva suhu sensor aktual berwarna Clinical Emerald (#0d9488) dengan titik data setiap interval waktu (misal 5 menit).
2. Selector Sensor: Dropdown untuk memilih grafik sensor (BOX-SBY-01, BOX-MLG-04, BOX-JBR-02, Cold Room SBY).
3. Tooltip interaktif yang menampilkan suhu presisi (misal: "14:25 WIB - 4.2°C - Suhu Optimal").
4. Tombol "Ekspor Data CSV/Excel" untuk rekap audit.

[Batasan Desain Wajib]
- Grafik bergaya modern minimalis (seperti grafik analitik di Stripe/Vercel/Linear).
- Grid line grafik harus sangat tipis dan halus (#f1f5f9 / #e2e8f0).
- JANGAN gunakan warna neon mencolok. Ikuti spesifikasi `.agents/rules/design_system.md`.
```

---

### 🟢 Prompt 2: PBI 11 — Puskesmas Online Vaccine Requisition Form

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 11:

[PBI 11 - Kebutuhan Fungsional]
Sebagai Petugas Puskesmas/Klinik, saya ingin mengajukan formulir permohonan pasokan vaksin secara online agar persediaan imunisasi faskes tetap aman dan terpenuhi tepat waktu.

Spesifikasi Teknis:
1. Buat modal / wizard formulir "Formulir Permohonan Pasokan Vaksin Faskes":
   - Data Pemohon: Nama Puskesmas (otomatis sesuai user login), Nama Petugas, Nomor Kontak.
   - Tabel Dinamis Item Permintaan:
     * Baris yang dapat ditambah/dihapus (+ Tambah Vaksin).
     * Kolom: Jenis Vaksin (BCG, Polio, Campak-Rubella, dll.), Sisa Stok Fisik Saat Ini di Puskesmas, Jumlah Dosis yang Diajukan, Alasan Kebutuhan (Imunisasi Rutin / Crash Program / Stok Menipis).
   - Target Gudang Penyuplai Regional terdekat.
   - Tanggal Kebutuhan Dosis Diharapkan Tiba.
2. Validasi input: Jumlah yang diajukan tidak boleh 0 atau negatif.
3. Setelah disubmit:
   - Tambahkan baris baru ke tabel "Permintaan Pasokan Faskes" di dashboard dengan status "Menunggu Review".
   - Perbarui angka KPI "Permintaan Faskes Pending".
   - Munculkan toast notifikasi sukses.

[Batasan Desain Wajib]
- Desain form 2 kolom bersih dan elegan, tombol "+ Tambah Item" minimalis.
- Palet Clinical Emerald (#0d9488), border halus #e2e8f0.
- Bebas dari AI slop sesuai aturan `.agents/rules/anti_ai_slop_guide.md`.
```
