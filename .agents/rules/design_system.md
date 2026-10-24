# 🎨 Design System: Clinical Emerald & Minimalist Neutral

Panduan resmi gaya desain antarmuka (UI/UX) untuk aplikasi **VaxChain ID**.

---

## 1. Palet Warna Resmi (Color Tokens)

Semua komponen WAJIB menggunakan variabel CSS berikut:

```css
:root {
  /* Brand / Clinical Emerald */
  --primary: #0d9488;          /* Teal-600: Tombol utama, aksen aktif, link penting */
  --primary-hover: #0f766e;    /* Teal-700: State hover tombol utama */
  --primary-dark: #115e59;     /* Teal-800: Teks aksen kontras tinggi */
  --primary-light: #ccfbf1;    /* Teal-100: Background badge & highlight */
  --primary-subtle: #f0fdfa;   /* Teal-50: Background panel aktif atau baris terpilih */
  --accent: #14b8a6;           /* Teal-500: Ikon sekunder & elemen grafis */
  --accent-glow: rgba(13, 148, 136, 0.12); /* Subtle glow untuk fokus input */

  /* Neutral Canvas & Surface */
  --bg-page: #f8fafc;          /* Slate-50: Warna dasar canvas aplikasi */
  --bg-surface: #ffffff;       /* Putih bersih: Kartu, panel, modal */
  --bg-subtle: #f1f5f9;        /* Slate-100: Background header tabel & input disabled */
  
  /* Borders */
  --border-color: #e2e8f0;     /* Slate-200: Garis pembatas kartu & baris tabel */
  --border-light: #f1f5f9;     /* Slate-100: Garis pembatas internal halus */
  --border-focus: #0d9488;     /* Border saat input/tombol dalam kondisi fokus */

  /* Tipografi */
  --text-main: #0f172a;        /* Slate-900: Judul, angka KPI, teks utama */
  --text-body: #334155;        /* Slate-700: Teks paragraf, isi tabel */
  --text-muted: #64748b;       /* Slate-500: Label, teks sekunder, petunjuk */
  --text-soft: #94a3b8;        /* Slate-400: Placeholder, meta data, timestamp */

  /* Sidebar Theme (Deep Botanical Charcoal) */
  --sidebar-bg: #0c1e1c;       /* Sangat gelap kehijauan: Modern & elegan */
  --sidebar-hover: #132d2a;    /* Hover item navigasi sidebar */
  --sidebar-active: #0d9488;   /* Item menu aktif */
  --sidebar-text: #f0fdfa;     /* Teks putih-mint di sidebar */
  --sidebar-muted: #80aba6;    /* Teks redup di sidebar */
  --sidebar-border: rgba(255, 255, 255, 0.07);

  /* Status Indikator Suhu Cold Chain */
  --temp-safe: #059669;        /* Emerald-600: +2.0°C s.d +8.0°C */
  --temp-safe-bg: #ecfdf5;     /* Emerald-50 */
  --temp-safe-border: #a7f3d0; /* Emerald-200 */

  --temp-warning: #d97706;     /* Amber-600: Menjelang batas +8°C atau &lt;+2.5°C */
  --temp-warning-bg: #fffbeb;  /* Amber-50 */
  --temp-warning-border: #fde68a;

  --temp-danger: #dc2626;      /* Red-600: Diluar batas aman (ekskursi / rusak) */
  --temp-danger-bg: #fef2f2;   /* Red-50 */
  --temp-danger-border: #fecaca;
}
```

---

## 2. Tipografi (Typography)

- **Font Family**: `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`.
- **Bobot (Font Weights)**:
  - `400` (Regular): Deskripsi panjang, keterangan pembantu.
  - `500` (Medium): Label form, item tabel standar.
  - `600` (Semi-bold): Tombol, judul kolom tabel, teks sub-header.
  - `700` (Bold): Judul modul, angka KPI, nomor batch lot.
- **Skala Ukuran**:
  - Judul Halaman / View: `18px` ~ `20px` (letter-spacing: `-0.3px`)
  - Sub-header Panel: `14px` ~ `15px`
  - Body & Tabel: `12.5px` ~ `13px`
  - Label & Meta: `11px` ~ `12px`
  - Angka Nilai KPI: `24px` ~ `28px` (letter-spacing: `-0.5px`)

---

## 3. Komponen Antarmuka (UI Components)

### A. Kartu Metrik (Metric Cards)
- Border: `1px solid var(--border-color)`
- Radius: `10px`
- Padding: `16px`
- Background: `#ffffff`
- Struktur: Label di atas bersanding dengan ikon SVG kecil (16x16px), angka besar di tengah, keterangan status tipis di bawah.

### B. Tabel Data (Data Tables)
- Header (`th`): Background `var(--bg-page)`, padding `10px 16px`, uppercase `11.5px`, teks muted.
- Baris (`td`): Padding `12px 16px`, border-bottom `1px solid var(--border-color)`, hover subtle `#fafbfc`.
- Kolom Batch/Kode: Selalu gunakan format mono (`<span class="batch-code">LOT-XYZ</span>`).

### C. Status Pills / Badges
- Jangan gunakan badge ukuran raksasa dengan warna neon.
- Gunakan pill ramping: font `11px`, weight `600`, padding `3px 8px`, border tipis (`1px solid`).
- Contoh kelas: `.tag-success`, `.tag-warning`, `.tag-teal`, `.tag-neutral`.

### D. Tombol Aksi (Buttons)
- **Primary**: Background `var(--primary)`, teks putih, padding `7px 14px`, radius `6px`.
- **Secondary / Outline**: Background putih, border `1px solid var(--border-color)`, teks gelap.
- **Table Action**: Tombol mini di dalam tabel (`padding: 4px 8px; font-size: 11.5px`).

---

## 4. Layout & Spacing Rules

- **Sistem Grid**:
  - Baris KPI Metrik: `grid-template-columns: repeat(4, 1fr)` (responsif menjadi 2 kolom di tablet).
  - Telemetri Sensor: `grid-template-columns: repeat(4, 1fr)`.
  - Workflow Operasional: `grid-template-columns: 1.15fr 0.85fr`.
- **Spacing Scale**:
  - Antar kartu / section: `16px` ~ `20px`.
  - Padding container utama: `24px`.
  - Tinggi navbar atas (topbar): `60px`.
  - Lebar sidebar: `250px`.
