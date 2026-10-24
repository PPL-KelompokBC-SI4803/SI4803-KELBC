# 📌 Prompt Templates: Hanafi — PBI 2, PBI 17 & PBI 18

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 2 — Dynamic RBAC Matrix & Permission Config

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 2:

[PBI 2 - Kebutuhan Fungsional]
Sebagai Administrator Sistem, saya ingin mengelola hak akses dan konfigurasi peran secara dinamis (RBAC matrix) agar batasan wewenang pengguna di tiap wilayah kerja dapat dikontrol dengan fleksibel.

Spesifikasi Teknis:
1. Buat modal / view minimalis "Matriks Hak Akses & Peran (RBAC Matrix)":
   - Tampilkan tabel matriks dengan baris: Modul/Fitur (Alokasi Kuota, Inbound Gudang, Outbound FEFO, Telemetri Suhu, BAST Digital, PO Produsen).
   - Kolom matriks: 4 Peran (Admin Dinkes, Pengelola Gudang, Petugas Puskesmas, Produsen Farmasi).
   - Checkbox / Toggle interaktif untuk mengatur izin (Lihat / Edit / Hapus / Setujui).
2. Filter wewenang wilayah kerja:
   - Pengaturan dropdown wilayah kerja dinamis (Regional Surabaya, Regional Malang, Regional Jember, Regional Kediri).
3. Tombol simpan perubahan yang memperbarui matriks izin di state JavaScript dan memunculkan toast konfirmasi.

[Batasan Desain Wajib]
- Desain minimalis profesional, tabel bersih dengan baris zebra subtle (#fafbfc) dan checkbox custom berwarna #0d9488.
- JANGAN gunakan warna neon atau emoji berlebih. Ikuti panduan `.agents/rules/design_system.md`.
```

---

### 🟢 Prompt 2: PBI 17 — Produsen Farmasi: Notifikasi Email Agregasi PO & Konfirmasi Pesanan

```text
Kamu adalah Senior Software Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 17:

[PBI 17 - Kebutuhan Fungsional]
Sebagai Produsen Farmasi (contoh: PT Bio Farma / Kimia Farma), saya ingin menerima notifikasi email resmi berisi rekapitulasi agregasi kebutuhan vaksin dari Dinkes beserta tautan konfirmasi pesanan agar saya dapat memvalidasi permintaan dan menjadwalkan produksi batch vaksin sesuai kuota wilayah.

Spesifikasi Teknis:
1. Buat komponen pratinjau (modal/view) "Surat Pesanan Resmi (Purchase Order) Agregasi":
   - Nomor PO otomatis (contoh: PO-2026-VK-091).
   - Ringkasan kebutuhan teragregasi dari seluruh Puskesmas (nama vaksin, total dosis, target tanggal pemenuhan, gudang penerima).
2. Tampilan interaktif sisi Produsen:
   - Tombol "Validasi & Terima Pesanan" yang mengubah status PO menjadi "Dalam Antrean Produksi".
   - Input estimasi tanggal batch selesai diproduksi.
3. Sinkronisasikan dengan panel "Pengadaan Produsen (PO)" di dashboard utama.

[Batasan Desain Wajib]
- Layout dokumen resmi yang rapi dan elegan, tipografi tajam Plus Jakarta Sans.
- Palet Clinical Emerald (#0d9488), status tag hijau lembut (#ecfdf5, border #a7f3d0).
- Desain bebas dari AI slop sesuai `.agents/rules/anti_ai_slop_guide.md`.
```

---

### 🟢 Prompt 3: PBI 18 — Produsen Farmasi: Dispatch Notice (Surat Jalan) & Cold Storage Reservation

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 18:

[PBI 18 - Kebutuhan Fungsional]
Sebagai Produsen Farmasi, saya ingin mengirimkan notifikasi konfirmasi kesiapan barang dan jadwal rencana pengiriman (dispatch notice/surat jalan) ke titik Gudang Farmasi regional tujuan agar pihak gudang dapat mempersiapkan kapasitas cold storage sebelum vaksin tiba.

Spesifikasi Teknis:
1. Buat modal form "Kirim Dispatch Notice / Surat Jalan Pengiriman":
   - Pilih Nomor PO yang sudah selesai produksi.
   - Input nomor surat jalan (DO/Surat Jalan ID).
   - Pilihan armada logistik pendingin (Nomor Plat Truk Pendingin & ID Driver).
   - Estimasi Tanggal & Jam Kedatangan (ETA).
   - Indikator kapasitas cold storage di gudang tujuan (misal: "Gudang SBY Chamber 1: Kapasitas Tersedia 45.000 Dosis").
2. Tombol "Kirim Notifikasi & Reservasi Cold Storage":
   - Mengirimkan update ke tabel pengadaan produsen dan memunculkan toast konfirmasi.

[Batasan Desain Wajib]
- Form input rapi dan ringkas, font label 12px, border halus #e2e8f0.
- Tombol aksi primary #0d9488 dengan efek hover #0f766e.
```
