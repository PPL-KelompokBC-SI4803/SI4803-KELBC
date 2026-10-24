# 🌿 Git Branching & Pull Review Workflow (git_workflow.md)

Panduan alur kolaborasi Git untuk seluruh anggota tim Kelompok B-C SI4803.

---

## 1. Aturan Percabangan (Branching Strategy)

- **Branch `main`**: Branch produksi utama. Hanya Project Manager (Galih) yang berhak melakukan merge atau push langsung ke `main` setelah seluruh review selesai.
- **Branch Fitur Anggota**: Setiap anggota tim bekerja di branch masing-masing, tidak boleh langsung push ke `main`.
  - Format nama branch: `nama/fitur` atau nama anggota, misalnya:
    - `galih` (branch inisiasi & core PM)
    - `hanafi/rbac-produsen`
    - `aron/inbound-gps`
    - `dania/barcode-reporting`
    - `zafir/iot-bast`
    - `ardian/telemetry-requisition`
    - `maulana/incident-routing`

---

## 2. Alur Kerja Pull Review

1. **Buat Branch Baru**:
   ```bash
   git checkout -b <nama-branch>
   ```

2. **Kerjakan Fitur & Commit Perubahan**:
   ```bash
   git add .
   git commit -m "feat(pbi-X): deskripsi singkat perubahan fitur"
   ```

3. **Push ke GitHub**:
   ```bash
   git push -u origin <nama-branch>
   ```

4. **Lakukan Pull Request & Review**:
   - Buka repositori di GitHub: `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC`
   - Buka menu **Pull requests** > **New pull request**.
   - Pilih *base*: `main` &larr; *compare*: branch kamu (misal: `galih`).
   - Sertakan rangkuman perubahan:
     - Nomor PBI yang dikerjakan.
     - Apa saja yang diuji (verifikasi fungsional).
     - Tangkapan layar tampilan UI.
   - Minta Project Manager (Galih) untuk melakukan **Review**.
   - Setelah disetujui, PM akan me-merge ke `main`.

---

## 3. Konvensi Pesan Commit (Conventional Commits)

Gunakan format standar berikut:
- `feat(pbi-1): implementasi multi-role login dan session`
- `fix(telemetry): perbaiki toleransi peringatan batas suhu 8 derajat`
- `style(ui): perapian layout minimalis dan whitespace tabel FEFO`
- `docs(agents): update katalog PBI dan prompt template`
