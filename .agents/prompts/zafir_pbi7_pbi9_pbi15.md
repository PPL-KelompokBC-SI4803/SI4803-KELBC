# 📌 Prompt Templates: Zafir — PBI 7, PBI 9 & PBI 15

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 7 — IoT Sensor Pairing to Thermo-Box & Cargo Association

```text
Kamu adalah Senior IoT & Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 7:

[PBI 7 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang Farmasi, saya ingin menghubungkan (pairing) ID sensor IoT dengan thermo-box pengiriman agar histori telemetri suhu terikat langsung dengan muatan vaksin.

Spesifikasi Teknis:
1. Buat modal / dialog minimalis "Hubungkan (Pairing) Sensor IoT Thermo-Box":
   - Dropdown / Scan Sensor ID IoT aktif (contoh: SENS-IOT-092, BOX-SBY-05).
   - Indikator Status Sensor (Daya Baterai, Kekuatan Sinyal Seluler/LoRa, Kalibrasi Terakhir).
   - Pilih Box Pengiriman / Nomor Thermo-Box.
   - Pilih Batch Muatan Vaksin yang dimasukkan ke dalam box tersebut.
2. Tombol "Kunci & Aktifkan Monitoring Rute":
   - Mengubah status sensor menjadi "Terkait & Aktif Merekam Suhu".
   - Menambahkan sensor baru ke grid telemetri di dashboard utama secara realtime.

[Batasan Desain Wajib]
- Tampilan dialog modern dengan visualisasi sinyal & baterai berupa bar SVG kecil.
- Warna: Clinical Emerald (#0d9488), background putih, border #e2e8f0.
- Hindari badge norak atau animasi kedip-kedip berlebihan.
```

---

### 🟢 Prompt 2: PBI 9 — Automatic Temperature Breach Alarm & Escalation Alert

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 9:

[PBI 9 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin menerima notifikasi alarm otomatis saat suhu keluar dari batas aman agar langkah mitigasi darurat dapat segera dilakukan.

Spesifikasi Teknis:
1. Buat mekanisme deteksi dan notifikasi alarm ekskursi suhu otomatis:
   - Batas aman adalah +2.0°C s.d +8.0°C.
   - Buat tombol simulasi "Uji Suhu Ekskursi (+9.4°C)" pada sensor BOX-JBR-02.
2. Ketika suhu melampaui batas aman (&gt; 8.0°C atau &lt; 2.0°C):
   - Munculkan Banner Peringatan Darurat di bagian atas layar (warna soft red #fef2f2, border #fecaca, text #dc2626).
   - Tampilkan informasi: ID Sensor, Nomor Batch Vaksin yang terdampak, Lokasi Armada GPS saat ini, dan waktu terjadi penyimpangan.
   - Dua tombol aksi mitigasi:
     * "Hubungi Pengemudi / Cek Pendingin"
     * "Karantina Muatan Vaksin" (mengarah ke alur PBI 10)
3. Audio alert chime (opsional dengan Web Audio API synth halus berbunyi sekali, tidak mengganggu).

[Batasan Desain Wajib]
- Desain peringatan harus tegas namun profesional dan bersih (bukan pop-up kasar `alert()`).
- Ikuti standar WCAG dan `.agents/rules/design_system.md`.
```

---

### 🟢 Prompt 3: PBI 15 — Digital BAST (Berita Acara) Signature & Trip Temperature Verification

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 15:

[PBI 15 - Kebutuhan Fungsional]
Sebagai Petugas Puskesmas/Klinik, saya ingin memverifikasi ringkasan histori suhu perjalanan dan menandatangani BAST digital saat barang tiba agar serah terima fisik vaksin sah dan mutunya terjamin.

Spesifikasi Teknis:
1. Buat modal dokumen "Serah Terima Vaksin & BAST Digital (Berita Acara Serah Terima)":
   - Ringkasan Perjalanan Logistik: Waktu keberangkatan gudang asal s.d waktu tiba faskes, total durasi perjalanan.
   - Verifikasi Kepatuhan Suhu Cold Chain:
     * Suhu Minimum Tercatat (+3.2°C)
     * Suhu Rata-rata (+4.5°C)
     * Suhu Maksimum Tercatat (+6.8°C)
     * Status Audit: "Lolos Uji Kepatuhan Mutu Suhu Cold Chain (100% Aman)"
2. Canvas Tanda Tangan Digital interaktif:
   - Area tanda tangan digital (touch/mouse HTML5 Canvas) untuk Petugas Puskesmas dan Driver Logistik.
   - Tombol "Bersihkan" dan "Simpan Tanda Tangan".
3. Tombol "Konfirmasi Penerimaan Fisik & Cetak BAST PDF/Struk".

[Batasan Desain Wajib]
- Tata letak dokumen resmi yang bersih, tipografi presisi.
- Warna: Clinical Emerald (#0d9488) dan netral slate.
- Sesuai panduan `.agents/rules/anti_ai_slop_guide.md`.
```
