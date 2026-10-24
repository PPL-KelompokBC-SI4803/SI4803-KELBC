# 🏃 Sprint 1 & Jira Backlog Mapping (sprint_1_jira.md)

Dokumen ini memetakan 7 User Story utama pada **Sprint 1** yang siap diimpor atau disinkronkan ke Atlassian Jira Software menggunakan script `jira_sync.py` atau file `jira_sprint_1_import.csv`.

---

| Issue Key | Ringkasan Story | Estimasi | PIC | Acceptance Criteria Utama |
| :---: | :--- | :---: | :---: | :--- |
| **VAX-1** | [PBI 1] Manajemen Pengguna & Akses Multi-Peran | 40 Jam | **Galih** | Form login aman, session token, redirect otomatis per role, middleware protect route. |
| **VAX-2** | [PBI 2] Pengelolaan Hak Akses Dinamis (RBAC Matrix) | 24 Jam | **Hanafi** | Matriks permission (CRUD), isolasi data per wilayah kerja, update realtime. |
| **VAX-3** | [PBI 11] Formulir Permohonan Pasokan Vaksin Puskesmas | 32 Jam | **Ardian** | Form jenis vaksin, kuota dosis, justifikasi, validasi batas faskes, status review. |
| **VAX-4** | [PBI 12] Review & Persetujuan Kuota Alokasi Vaksin | 24 Jam | **Maulana** | Feed permohonan faskes terpusat, aksi approve/adjust/reject, trigger status ke faskes. |
| **VAX-5** | [PBI 3] Pencatatan Penerimaan Batch Vaksin Inbound | 32 Jam | **Aron** | Form lot number, produsen, expiry date, suhu tiba fisik (+2°C s.d +8°C), log audit. |
| **VAX-6** | [PBI 5] Pemindaian Barcode Kemasan Vaksin Cepat | 24 Jam | **Dania** | Camera/scanner input standard GS1, autofill lot number, notifikasi jika barcode tidak valid. |
| **VAX-7** | [PBI 7] Pairing ID Sensor Telemetri IoT Thermo-Box | 24 Jam | **Zafir** | Antarmuka pairing BLE/IoT, binding sensor ID ke box & batch, status active tracking. |

Total Sprint 1: **200 Jam** &bull; 7 Story Inti &bull; 7 Pengembang.
