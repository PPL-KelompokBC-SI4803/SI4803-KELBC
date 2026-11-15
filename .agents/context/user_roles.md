# 👥 Daftar Peran Pengguna & Wewenang (user_roles.md)

Sistem VaxChain ID melayani 5 peran pengguna utama dalam ekosistem distribusi vaksin:

---

### 1. Admin Dinkes / Pusat (Dinas Kesehatan Regional)
- **Tanggung Jawab**:
  - Mengawasi keseluruhan pergerakan vaksin di wilayah provinsi / kabupaten.
  - Meninjau, menyetujui, atau menyesuaikan kuota permohonan vaksin dari Puskesmas (PBI 12).
  - Melakukan agregasi kebutuhan vaksin regional dan menerbitkan Purchase Order (PO) resmi ke Produsen Farmasi (PBI 17).
  - Mengatur jadwal pengiriman logistik, penugasan armada, dan estimasi waktu rute perjalanan (PBI 13).
  - Memantau armada pengiriman secara live melalui peta GPS (PBI 14).
  - Mengelola peran dan matriks hak akses sistem (RBAC) (PBI 2).

### 2. Pengelola Gudang Farmasi (Regional Storage & Cold Room)
- **Tanggung Jawab**:
  - Mencatat penerimaan batch vaksin baru (inbound) dari produsen (PBI 3).
  - Melakukan pemindaian barcode fisik vaksin saat barang masuk dan keluar (PBI 5).
  - Mengelola alokasi pengeluaran vaksin berdasarkan urutan **FEFO** (First-Expired, First-Out) (PBI 4).
  - Menghubungkan (*pairing*) sensor IoT thermo-box dengan nomor batch pengiriman (PBI 7).
  - Memantau telemetri suhu real-time pada cold room dan thermo-box (PBI 8 & 9).
  - Mengunci batch menjadi status **Karantina** jika terdeteksi insiden suhu rusak (PBI 10).

### 3. Petugas Puskesmas / Klinik (Fasilitas Pelayanan Kesehatan)
- **Tanggung Jawab**:
  - Mengajukan formulir permohonan pasokan vaksin bulanan/darurat secara online (PBI 11).
  - Memverifikasi riwayat suhu thermo-box saat armada tiba dan menandatangani Berita Acara Serah Terima (BAST) digital (PBI 15).
  - Mencatat pemakaian harian vaksin dan dosis rusak (*wastage*) di faskes (PBI 16).
  - Melihat ringkasan grafik stok dan status kelayakan vaksin di fasilitasnya (PBI 6).

### 4. Produsen Farmasi (PT Bio Farma, Kimia Farma, dll.)
- **Tanggung Jawab**:
  - Menerima notifikasi email rekapitulasi PO agregasi kebutuhan vaksin dari Dinkes (PBI 17).
  - Mengonfirmasi penerimaan pesanan dan menjadwalkan produksi batch pabrik (PBI 17).
  - Mengirimkan *Dispatch Notice* (Surat Jalan pengiriman) dan estimasi jadwal kedatangan ke gudang farmasi regional agar kapasitas cold storage dapat disiapkan (PBI 18).

### 5. Kurir / Driver Armada Logistik (Petugas Pengantaran Vaksin)
- **Tanggung Jawab**:
  - Mengakses portal driver ramah seluler untuk melihat manifes pengiriman dan rute tujuan faskes (PBI 14).
  - Memperbarui status transit perjalanan secara berkala (*Standby*, *Menuju Lokasi Faskes*, *Tiba di Tujuan*) (PBI 14).
  - Mengirimkan koordinat posisi GPS armada secara berkala agar dapat dipantau oleh Dinkes dan Gudang Farmasi (PBI 14).
  - Melakukan serah terima fisik thermo-box bersama petugas puskesmas saat barang sampai (PBI 15).
