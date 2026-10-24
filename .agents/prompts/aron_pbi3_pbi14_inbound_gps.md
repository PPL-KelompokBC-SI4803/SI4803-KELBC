# 📌 Prompt Templates: Aron — PBI 3 & PBI 14

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 3 — Inbound Batch Receipt & Expiry Registration

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 3:

[PBI 3 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang Farmasi, saya ingin mencatat penerimaan batch vaksin baru (inbound) agar data inventaris, nomor batch, dan masa kedaluwarsa tercatat akurat di sistem.

Spesifikasi Teknis:
1. Buat modal form minimalis "Penerimaan Batch Vaksin Baru (Inbound)":
   - Pilihan Produsen Pengirim (Bio Farma / Kimia Farma / Sanofi).
   - Input Nomor Lot / Batch (misal: LOT-POL-2412-E).
   - Pilihan Jenis Vaksin (BCG, Polio nOPV2, Campak-Rubella, Pentavalen, dll.).
   - Input Jumlah Dosis / Vial.
   - Input Tanggal Kedaluwarsa (Expiry Date) dengan datepicker.
   - Pilihan Lokasi Cold Room (Chamber 1 / Chamber 2 / Chamber 3).
   - Validasi Suhu Fisik Saat Tiba (harus diisi, verifikasi apakah suhu berada di +2°C s.d +8°C).
2. Setelah form disubmit:
   - Tambahkan data secara dinamis ke tabel FEFO di `index.html`.
   - Data otomatis masuk ke antrean urutan FEFO sesuai tanggal kedaluwarsa.
   - Perbarui angka KPI "Total Stok Vaksin Aktif" di bagian atas dashboard.
   - Tampilkan toast sukses.

[Batasan Desain Wajib]
- Desain form 2 kolom yang bersih dan tidak sesak.
- Gunakan palet Clinical Emerald: primary #0d9488, background putih #ffffff, border #e2e8f0.
- Hindari emoji dan badge norak sesuai `.agents/rules/anti_ai_slop_guide.md`.
```

---

### 🟢 Prompt 2: PBI 14 — Fleet GPS Tracking Real-Time Map & Route ETA

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 14:

[PBI 14 - Kebutuhan Fungsional]
Sebagai Admin Dinkes dan Pengelola Gudang, saya ingin melacak posisi koordinat GPS armada logistik secara real-time pada peta agar estimasi waktu tiba dan rute perjalanan terpantau langsung.

Spesifikasi Teknis:
1. Buat modal / view interaktif "Pelacakan Armada Logistik GPS Real-Time":
   - Tampilkan peta minimalis (menggunakan Leaflet.js CDN atau Canvas/SVG map yang ringan dan modern dengan basemap terang).
   - Tampilkan marker armada truk aktif:
     * Truk 01: Rute Gudang SBY &rarr; Puskesmas Wonokromo (Status: Dalam Perjalanan, Kecepatan: 42 km/jam, ETA: 25 Menit).
     * Truk 02: Rute Gudang MLG &rarr; Puskesmas Singosari (Status: Tiba di Lokasi).
     * Truk 03: Rute Gudang JBR &rarr; Puskesmas Ambulu (Status: Peringatan Suhu Waspada 7.8°C).
2. Sidebar mini di sebelah peta yang menampilkan daftar armada, nama driver, nomor kontak, suhu thermo-box saat ini, dan tombol "Hubungi Driver".
3. Koordinat dummy di wilayah Jawa Timur (Surabaya, Malang, Jember) yang realistis.

[Batasan Desain Wajib]
- Tampilan peta bersih bergaya modern minimalis (CartoDB Positron / OpenStreetMap grayscale/clean).
- Marker armada berupa pill SVG modern dengan warna Clinical Emerald atau Amber jika ada peringatan.
- Bebas dari AI slop sesuai panduan di `.agents/rules/design_system.md`.
```
