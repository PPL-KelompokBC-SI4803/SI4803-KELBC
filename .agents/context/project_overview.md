# 🌐 Konteks Proyek: VaxChain ID (project_overview.md)

## 1. Identitas Proyek
- **Nama Sistem**: **VaxChain ID** (Sistem Informasi Manajemen Logistik & Rantai Pendingin Vaksin)
- **Mata Kuliah**: Proyek Perangkat Lunak (PPL) - Kelas SI4803 - Kelompok B-C
- **Target SDG**:
  - **SDG 3**: *Kehidupan Sehat dan Sejahtera (Good Health and Well-being)* &mdash; Menjamin ketersediaan vaksin bermutu tinggi dan tidak rusak karena suhu ekstrem demi keberhasilan program imunisasi nasional.
  - **SDG 9**: *Industri, Inovasi, dan Infrastruktur (Industry, Innovation, and Infrastructure)* &mdash; Pemanfaatan teknologi IoT sensor telemetri, pelacakan armada berbasis GPS, serta otomasi inventaris FEFO untuk memodernisasi rantai pasok kesehatan.

---

## 2. Masalah yang Diselesaikan (Problem Statement)
Vaksin merupakan produk biologis aktif (*biologics*) yang sangat sensitif terhadap fluktuasi temperatur. Apabila suhu penyimpanan menyimpang dari rentang aman (+2°C hingga +8°C) selama proses transportasi atau penyimpanan di gudang, potensi kerusakan potensi vaksin (*loss of potency*) meningkat drastis. 

Masalah utama di lapangan meliputi:
1. **Pencatatan Suhu Manual**: Petugas masih mencatat suhu thermo-box secara kertas/manual sehingga keterlambatan deteksi kerusakan sering terjadi.
2. **Distribusi Tidak Efisien (FIFO vs FEFO)**: Sering kali batch baru dipakai duluan sementara batch lama kedaluwarsa di gudang.
3. **Kesenjangan Informasi antar Faskes dan Produsen**: Dinkes kesulitan mengagregasi kebutuhan dari puluhan puskesmas untuk diterbitkan ke produsen vaksin nasional (PT Bio Farma, Kimia Farma).

---

## 3. Batasan Teknis Cold Chain
- **Rentang Suhu Aman Wajib**: `+2.0°C` s.d `+8.0°C`.
- **Status Peringatan (Warning)**: Suhu berada di antara `+7.5°C` hingga `+8.0°C` atau mendekati batas bawah `+2.0°C`.
- **Status Kritis (Excursion / Breach)**: Suhu melampaui `+8.0°C` atau turun di bawah `+2.0°C` selama lebih dari ambang batas toleransi (misal 15 menit). Batch harus otomatis berstatus **TERKARANTINA (Quarantined)** untuk mencegah penyuntikan vaksin rusak ke pasien.
- **Prinsip Alokasi Stok**: **FEFO (First-Expired, First-Out)** &mdash; vaksin dengan *expiry date* terdekat WAJIB dialokasikan pertama kali saat pengeluaran barang (outbound).
