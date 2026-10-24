# 🔍 Pull Review: Inisialisasi Repositori, Redesain UI Minimalis, & Setup AI Agent (.agents)

**Target Branch**: `main` &larr; **Source Branch**: `galih`  
**Author**: Kadek Galih Mahotama (Project Manager / Kelompok B-C SI4803)  
**Status**: Ready for PM Review & Merge to `main`

---

## 📌 Ringkasan Eksekutif Perubahan

Pull request / pull review ini memuat fondasi lengkap sistem **VaxChain ID** (Sistem Manajemen Logistik & Rantai Pendingin Vaksin) yang menghubungkan repositori lokal dengan GitHub remote `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git`, meliputi:

1. **Redesain Antarmuka (`index.html`)**:
   - Menghapus tampilan berantakan bawaan AI (*AI slop*), seperti banjir emoji, badge norak bertuliskan nama tema atau label PBI, dan animasi berlebihan.
   - Mengubah layout menjadi **Minimalis Modern (SaaS HealthTech)** ala Linear/Stripe.
   - Tetap mempertahankan **100% palet warna resmi Clinical Emerald & Mint** (`#0d9488`, `#0c1e1c`, `#f8fafc`).
   - Menambahkan navigasi *Segmented Tabs* interaktif (`Semua Modul`, `Suhu IoT`, `Stok FEFO`, `Permintaan Faskes`), live search pada tabel, modal PO agregasi dinamis, dan toast notifikasi halus.

2. **Penyusunan Framework AI Agent Lengkap (`.agents/`)**:
   - Disusun khusus untuk anggota tim yang pemula (*newbie*) dalam *vibe coding* agar hasil AI konsisten dan berkualitas tinggi.
   - **Aturan & Standar (`.agents/rules/`)**:
     * `system_rules.md`: Aturan dasar coding AI & integritas data cold chain (+2°C s.d +8°C).
     * `design_system.md`: Spesifikasi lengkap warna HEX, tipografi Plus Jakarta Sans, ukuran spacing, dan radius.
     * `anti_ai_slop_guide.md`: 5 panduan menghindari desain jelek bawaan AI.
     * `git_workflow.md`: Panduan alur percabangan dan konvensi commit.
   - **Konteks Proyek (`.agents/context/`)**:
     * `project_overview.md`: Latar belakang VaxChain ID, SDG 3 & SDG 9, serta toleransi suhu.
     * `user_roles.md`: 4 Peran pengguna (Admin Dinkes, Gudang, Puskesmas, Produsen).
     * `pbi_master_catalog.md`: 18 PBI lengkap dengan prioritas, estimasi (total 424 jam), dan user story.
     * `team_roster_matrix.md`: Pembagian kerja 7 anggota tim (~72 jam per orang).
     * `sprint_1_jira.md`: Pemetaan 7 User Story Sprint 1 untuk impor Atlassian Jira.
   - **Template Prompt Siap Pakai (`.agents/prompts/`)**:
     * Cheatsheet cara prompting untuk pemula.
     * 7 file template prompt khusus per anggota tim (Galih, Hanafi, Aron, Dania, Zafir, Ardian, Maulana). Anggota tinggal *copy-paste* langsung ke AI.

3. **Konfigurasi Git & Editor**:
   - `.gitignore`: Mengabaikan file sampah sistem dan lock Excel temporary, namun **memastikan folder `.agents/` dipantau dan tidak diabaikan**.
   - `.cursorrules`: Mengarahkan Cursor / Windsurf / Antigravity untuk otomatis mematuhi aturan `.agents/`.

---

## 🧪 Catatan Pengujian & Verifikasi

- **Verifikasi Sintaks HTML/CSS/JS**:
  * Struktur tag HTML: 100/100 tag `div` berpasangan, 4/4 `section`, 19/19 `button`.
  * Sintaks JavaScript divalidasi via Node.js runtime tanpa runtime syntax error.
  * Fungsi interaktif (Tab Switching, Realtime Search Bar, Form Modal, Toast Alert) berjalan mulus.
- **Verifikasi Git**:
  * Remote origin berhasil terhubung: `https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC.git`.
  * Branch `galih` berhasil di-*push* ke remote GitHub.
  * Direktori `.agents/` terverifikasi aktif di-track (`git check-ignore -v .agents/` &rarr; `!.agents/**`).

---

## 🚀 Langkah Selanjutnya (Untuk PM / Galih)

Setelah meninjau perubahan di branch `galih`:
1. Buka repositori di browser: https://github.com/PPL-KelompokBC-SI4803/SI4803-KELBC
2. Lakukan merge branch `galih` ke `main` via GitHub PR atau perintah git lokal:
   ```bash
   git checkout -b main
   git merge galih
   git push -u origin main
   ```
