# ⚙️ Master Agent Rules (system_rules.md)

Dokumen ini merupakan aturan wajib bagi setiap AI Coding Assistant (Cursor, Windsurf, Claude Code, Copilot, Antigravity) yang bekerja pada proyek **VaxChain ID**.

---

## 1. Prinsip Utama Pengembangan (Core Directives)

1. **Anti "AI Slop" Design**:
   - DILARANG membuat layout padat bertumpuk dengan badge mencolok, emoji norak (misal `💉`, `🌡️`, `❄️` sebagai ikon utama), atau efek animasi berlebihan (pulsing neon, glowing borders).
   - Terapkan gaya **Minimalis Modern (SaaS HealthTech)** seperti Linear, Stripe, atau Tailwind UI.
   - Pertahankan whitespace yang cukup, hirarki tipografi yang tenang, dan pembagian area kerja yang rapi.

2. **Konsistensi Palet Warna Wajib (Clinical Emerald)**:
   - Warna dasar dan aksen WAJIB menggunakan variabel CSS `:root` yang didefinisikan dalam `design_system.md`.
   - Warna Primer: Emerald Teal (`#0d9488`, `#0f766e`, `#115e59`).
   - Warna Latar: Putih bersih (`#ffffff`) dan Abu-abu lembut (`#f8fafc`, `#f1f5f9`).
   - Warna Sidebar: Deep Botanical Charcoal (`#0c1e1c`).
   - Rentang Suhu Aman Cold Chain (+2°C s.d +8°C): Hijau Mint Lembut (`#059669`, bg: `#ecfdf5`).
   - Peringatan / Limit Suhu: Amber (`#d97706`, bg: `#fffbeb`).
   - Bahaya / Suhu Rusak / Karantina: Soft Crimson (`#dc2626`, bg: `#fef2f2`).

3. **Domain Spesifik Cold Chain**:
   - Sistem ini mengelola vaksin yang sensitif terhadap temperatur. Standar vaksin umum (BCG, Polio, Campak-Rubella, DPT-HB-Hib) harus berada di rentang **+2.0°C hingga +8.0°C**.
   - Setiap fitur yang berhubungan dengan inventaris harus mengutamakan prinsip **FEFO (First-Expired, First-Out)**, di mana batch dengan masa kedaluwarsa paling awal harus diprioritaskan untuk didistribusikan lebih dulu.

4. **Arsitektur Kode & Keterbacaan**:
   - Gunakan kode yang bersih (clean code), modular, dan terstruktur.
   - Hindari dependensi pihak ketiga yang terlalu berat jika bisa diselesaikan dengan native HTML5, modern CSS, dan Vanilla JavaScript.
   - Pastikan setiap fungsi JavaScript memiliki nama yang deskriptif dan menangani validasi input/error handling secara ramah pengguna (misalnya melalui modal minimalis atau toast halus, bukan `window.alert()`).

5. **Responsif & Accessible**:
   - Tampilan harus rapi pada layar desktop standar (1280px ke atas) maupun laptop (1024px) serta tablet.
   - Elemen interaktif (tombol, input form, link) harus memiliki area sentuh dan kontras warna yang memenuhi standar WCAG AA.
