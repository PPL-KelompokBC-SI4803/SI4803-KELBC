# 🏃 Sprint 2 & Jira Backlog Mapping (sprint_2_jira.md)

Dokumen ini memetakan 7 User Story utama pada **Sprint 2** yang siap dikerjakan dan disinkronkan ke Atlassian Jira Software menggunakan tiket `PPLBC-4`, `PPLBC-8`, `PPLBC-9`, `PPLBC-6`, `PPLBC-10`, `PPLBC-14`, dan `PPLBC-17`.

Semua item telah diurutkan berdasarkan **Priority** (dari prioritas paling mendesak/tinggi ke rendah) serta terdistribusi merata kepada seluruh 7 anggota tim (1 PBI per anggota).

---

## 📊 Matriks Ringkasan Sprint 2 (Terurut by Priority)

| Urutan | Issue Key | PBI Ref | Epic | Priority | Ringkasan Story | Estimasi | PIC | Acceptance Criteria Utama |
| :---: | :---: | :---: | :--- | :---: | :--- | :---: | :---: | :--- |
| **1** | **PPLBC-4** | PBI 4 | Manajemen Stok dan Inventaris | **4** | Pengeluaran Stok Vaksin Berbasis FEFO | 32 Jam | **Galih (PM)** | Modal alokasi FEFO urutkan expired terdekat, rekomendasi batch 1 & multi-batch, blokir batch karantina. |
| **2** | **PPLBC-8** | PBI 8 | Pemantauan Suhu & IoT (Cold Chain) | **5** | Pemantauan Grafik Suhu Real-Time (+2°C s.d +8°C) | 40 Jam | **Ardian** | Visualisasi time-series interaktif, area aman hijau (+2°C s.d +8°C), garis batas ambang, stream dinamis. |
| **3** | **PPLBC-9** | PBI 9 | Pemantauan Suhu & IoT (Cold Chain) | **7** | Notifikasi Alarm Otomatis Pelanggaran Suhu | 24 Jam | **Zafir** | Banner alarm audio/visual saat excursion (< +2°C atau > +8°C), timer deviasi, drawer aksi mitigasi darurat. |
| **4** | **PPLBC-6** | PBI 6 | Manajemen Stok dan Inventaris | **10** | Ringkasan Visual & Grafik Kondisi Stok Harian | 24 Jam | **Dania** | Kartu metrik stok (Aman, Menipis, ED < 30 hr, Karantina), grafik proporsi antigen, filter per fasilitas. |
| **5** | **PPLBC-10** | PBI 10 | Pemantauan Suhu & IoT (Cold Chain) | **11** | Pelaporan Insiden Suhu & Lock Karantina Batch | 20 Jam | **Maulana** | Form lapor insiden suhu & upload bukti, tombol aksi Lock Batch seketika, pemblokiran transaksi batch rusak. |
| **6** | **PPLBC-14** | PBI 14 | Manajemen Permintaan & Distribusi | **14** | Pelacakan Posisi GPS Armada & Portal Kurir | 40 Jam | **Aron** | Peta interaktif marker armada bergerak, portal Driver/Kurir update status perjalanan, info plat, box & ETA. |
| **7** | **PPLBC-17** | PBI 17 | Manajemen Pengadaan & Distribusi | **17** | Agregasi Rekap Dinkes & Pesanan Produsen Farmasi | 24 Jam | **Hanafi** | Agregasi otomatis permintaan faskes jadi PO resmi, notifikasi email/inbox produsen, aksi konfirmasi produksi. |

**Total Beban Kerja Sprint 2**: **204 Jam** &bull; 7 Story Terdistribusi Merata &bull; 7 Pengembang.

---

## 📌 Alokasi Backlog untuk Sprint 3 (Sisa 4 PBI / 104 Jam)
Fitur lanjutan yang dijadwalkan pada Sprint 3 sebagai penyelesaian akhir seluruh 18 PBI:
1. **PPLBC-13 (PBI 13)** &bull; Priority 13 &bull; Maulana &bull; 32 Jam &bull; Penyusunan Jadwal Pengiriman, Penugasan Armada & Rute Logistik
2. **PPLBC-15 (PBI 15)** &bull; Priority 15 &bull; Zafir &bull; 24 Jam &bull; Verifikasi Histori Suhu Perjalanan & Tanda Tangan BAST Digital Faskes
3. **PPLBC-16 (PBI 16)** &bull; Priority 16 &bull; Dania &bull; 24 Jam &bull; Pencatatan Pemakaian Vaksin Harian & Sisa Dosis Rusak (Wastage)
4. **PPLBC-18 (PBI 18)** &bull; Priority 18 &bull; Hanafi &bull; 24 Jam &bull; Notifikasi Kesiapan Barang & Surat Jalan (Dispatch Notice) Produsen
