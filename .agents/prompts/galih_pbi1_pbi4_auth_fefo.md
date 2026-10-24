# 📌 Prompt Templates: Galih (PM) — PBI 1 & PBI 4

Salin (copy) salah satu prompt di bawah ini lalu tempel (paste) ke AI chat kamu (Cursor / Windsurf / ChatGPT / Claude).

---

### 🟢 Prompt 1: PBI 1 — Multi-Role Login & Session Authentication

```text
Kamu adalah Senior Fullstack Engineer yang bekerja pada proyek VaxChain ID (Sistem Manajemen Logistik dan Rantai Pendingin Vaksin). Tolong bantu saya mengimplementasikan PBI 1:

[PBI 1 - Kebutuhan Fungsional]
Sebagai pengguna sistem (Admin Dinkes, Pengelola Gudang Farmasi, Petugas Puskesmas/Klinik, dan Produsen Farmasi), saya ingin masuk ke aplikasi sesuai kredensial dan peran saya agar dapat mengakses modul kerja sesuai wewenang.

Spesifikasi Teknis:
1. Buat modal login atau halaman login minimalis dengan selector peran (Role Dropdown atau Switcher):
   - Admin Dinkes / Pusat (Akses penuh: alokasi, PO agregasi, fleet dispatch)
   - Pengelola Gudang Farmasi (Akses: inbound, FEFO outbound, cold room telemetry)
   - Petugas Puskesmas / Klinik (Akses: formulir permohonan pasokan, verifikasi BAST digital, pemakaian & wastage)
   - Produsen Farmasi (Akses: konfirmasi PO agregasi, kirim surat jalan / dispatch notice)
2. Simpan session user saat ini (nama user, role, avatar, wilayah/lokasi) di JavaScript state/localStorage, dan perbarui tampilan sidebar profil (nama & peran) secara dinamis sesuai user yang login.
3. Batasi tombol dan menu navigasi sesuai peran yang sedang aktif.

[Batasan Desain Wajib]
- Ikuti panduan `.agents/rules/design_system.md` dan `.agents/rules/anti_ai_slop_guide.md`.
- Gunakan palet Clinical Emerald: primary #0d9488, sidebar #0c1e1c, canvas #f8fafc.
- JANGAN gunakan emoji berlebihan atau badge norak. Buat layout bersih, form input rapi, dengan label font 12px dan tombol minimalis.
- Tulis kode yang langsung menyatu dengan `index.html` dan script yang ada.
```

---

### 🟢 Prompt 2: PBI 4 — Outbound FEFO (First-Expired, First-Out) Allocation

```text
Kamu adalah Senior Frontend Engineer di proyek VaxChain ID. Tolong bantu saya mengimplementasikan PBI 4:

[PBI 4 - Kebutuhan Fungsional]
Sebagai Pengelola Gudang Farmasi, saya ingin mencatat pengeluaran stok vaksin (outbound) berbasis urutan FEFO agar vaksin dengan masa simpan paling dekat dialokasikan lebih dahulu.

Spesifikasi Teknis:
1. Buat modal interaktif "Pengeluaran Vaksin (Outbound FEFO)":
   - Pilihan jenis vaksin (misal: BCG, Polio nOPV2, Campak-Rubella, Pentavalen).
   - Input jumlah dosis yang dibutuhkan oleh faskes pemohon.
2. Logika Algoritma FEFO (First-Expired, First-Out):
   - Sistem secara otomatis mengurutkan batch vaksin yang tersedia berdasarkan tanggal kedaluwarsa terdekat (`expiry_date` ascending).
   - Tampilkan rekomendasi nomor batch yang harus dikeluarkan terlebih dahulu beserta jumlah vial yang diambil dari masing-masing batch jika permintaan melebihi 1 batch.
   - Cegah batch yang berstatus "Terkarantina" dari alokasi FEFO.
3. Perbarui tabel inventaris FEFO di dashboard secara realtime setelah konfirmasi pengeluaran stok dilakukan.
4. Tampilkan konfirmasi pengeluaran sukses menggunakan toast notifikasi minimalis.

[Batasan Desain Wajib]
- Gaya minimalis dan bersih ala Linear/Stripe.
- Tag urutan FEFO harus elegan: gunakan tag halus bernuansa merah-soft (#fef2f2, border #fecaca, text #b91c1c) untuk prioritas 1, dan tag netral untuk batch berikutnya.
- Hindari badge pink menyala yang mengganggu visual.
- Konsisten dengan palet Clinical Emerald dan font Plus Jakarta Sans.
```
