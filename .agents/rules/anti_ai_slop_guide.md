# 🚫 Anti "AI Slop" Design Guide (Cara Menghindari Desain Jelek Bawaan AI)

Dokumen ini menjelaskan ciri-ciri desain "bawaan AI" yang dinilai berantakan dan jelek oleh Project Manager, serta aturan cara memperbaikinya menjadi antarmuka yang bersih, minimalis, dan profesional.

---

## 🛑 5 Gejala Desain "AI Slop" yang Dilarang

| Gejala AI Slop | Contoh Jelek | Solusi Bersih & Minimalis |
| :--- | :--- | :--- |
| **1. Banjir Emoji di Semua Tempat** | Kartu berisi `💉 Total Stok`, `🌡️ Suhu`, `🏭 Pabrik`, `❄️ Logo` | Ganti dengan **Lucide/Heroicons SVG inline** tipis 16x16px berwarna `--primary` atau `--text-muted`. Bersih dan elegan. |
| **2. Badge Meta Norak & Tak Berguna** | Badge seperti `Theme: Clinical Emerald`, `PBI 11 & 12`, `Update: 30 Detik` di navbar | **Hapus badge yang tidak ada gunanya untuk user nyata**. Tampilkan hanya status operasional esensial (misal: status rantai pendingin stabil). |
| **3. Animasi Berlebihan (Pulsing Dots)** | Lingkaran berdenyut tiada henti dengan shadow tebal di setiap sudut layar | Gunakan titik warna statis (`6px`) atau transisi CSS halus `0.15s` tanpa looping animasi yang bikin pusing. |
| **4. Tata Letak Menumpuk Tanpa Hirarki** | 4 widget stat + 4 sensor + 2 tabel berdampingan + 1 tabel bawah dipaksa tampil sekaligus | Gunakan **Subnavigasi / Segmented Tabs** (`Semua Modul`, `Suhu IoT`, `Stok FEFO`, `Permintaan Faskes`). Berikan whitespace 20px antar-elemen. |
| **5. Warna Badge Tabrakan (Clashing Colors)** | Badge merah muda menyala bertuliskan "Urutan 1 Keluarkan Sekarang" di tabel hijau | Gunakan tone badge bernuansa netral lembut atau monokrom merah soft (`#fef2f2`, border `#fecaca`, text `#b91c1c`). |

---

## ✅ Template Kalimat Anti-AI-Slop untuk Ditambahkan ke Chat AI

Saat kamu menyuruh AI membuat atau memodifikasi komponen HTML/CSS, **selalu sertakan kalimat sakti ini di akhir prompt-mu**:

> *"Tolong buat desainnya bersih, simpel, dan minimalis ala Linear/Stripe. JANGAN gunakan emoji acak sebagai ikon, JANGAN tambahkan badge norak seperti label PBI atau label nama tema. Gunakan SVG inline tipis, pertahankan whitespace yang lega, dan gunakan palet Clinical Emerald sesuai `.agents/rules/design_system.md`."*
