# 🛡️ VaxChain ID — AI Agent & Developer Framework (.agents)

Selamat datang di direktori konfigurasi **`.agents`** untuk tim pengembang **VaxChain ID** (Sistem Informasi Manajemen Logistik & Rantai Pendingin Vaksin - PPL Kelompok B-C SI4803).

Direktori ini dirancang khusus agar seluruh anggota tim yang merupakan **pemula (newbie) dalam vibe coding / AI-assisted programming** dapat menghasilkan kode, fitur, dan tampilan antarmuka (UI) yang:
1. **Konsisten 100%**: Mengikuti standar palet warna *Clinical Emerald & Minimalist Neutral*.
2. **Bebas Desain "AI Slop"**: Menghindari tampilan berantakan, badge norak, atau emoji berlebihan yang sering dihasilkan AI secara default.
3. **Praktis & Instan**: Setiap anggota tinggal *copy-paste* prompt spesifik sesuai PBI masing-masing ke Cursor, Windsurf, Copilot, ChatGPT, atau Claude Code.

---

## 📁 Struktur Folder `.agents`

```text
.agents/
├── README.md                           # Panduan utama ini
├── rules/
│   ├── system_rules.md                 # Aturan utama (core coding & prompt rules)
│   ├── design_system.md                # Spesifikasi lengkap warna, font, layout, & komponen
│   ├── anti_ai_slop_guide.md           # Panduan menghindari desain jelek bawaan AI
│   └── git_workflow.md                 # Alur branching, pull review, & commit
├── context/
│   ├── project_overview.md             # Gambaran sistem VaxChain, cold chain (+2°C s/d +8°C), & SDG 3 & 9
│   ├── user_roles.md                   # 4 Aktor: Dinkes, Gudang, Puskesmas, Produsen
│   ├── pbi_master_catalog.md           # Katalog lengkap 18 PBI, kriteria penerimaan, & estimasi jam
│   └── team_roster_matrix.md           # Roster 7 anggota tim & pembagian fitur
└── prompts/
    ├── 00_prompting_guide_for_team.md  # Cara cepat menggunakan prompt untuk pemula
    ├── galih_pbi1_pbi4_auth_fefo.md    # Prompt Galih (PBI 1 & PBI 4)
    ├── hanafi_pbi2_pbi17_pbi18.md      # Prompt Hanafi (PBI 2, PBI 17, PBI 18)
    ├── aron_pbi3_pbi14_inbound_gps.md  # Prompt Aron (PBI 3 & PBI 14)
    ├── dania_pbi5_pbi6_pbi16.md        # Prompt Dania (PBI 5, PBI 6, PBI 16)
    ├── zafir_pbi7_pbi9_pbi15.md        # Prompt Zafir (PBI 7, PBI 9, PBI 15)
    ├── ardian_pbi8_pbi11.md            # Prompt Ardian (PBI 8 & PBI 11)
    └── maulana_pbi10_pbi12_pbi13.md    # Prompt Maulana (PBI 10, PBI 12, PBI 13)
```

---

## 🚀 Panduan Cepat untuk Anggota Tim (3 Langkah Mudah)

Jika kamu ingin mengerjakan fiturmu menggunakan AI (Cursor, Windsurf, ChatGPT, dll.):

1. **Buka file prompt kamu** di folder `.agents/prompts/` (contoh: jika namamu Aron, buka `aron_pbi3_pbi14_inbound_gps.md`).
2. **Salin (copy)** teks template prompt untuk PBI yang ingin kamu kerjakan.
3. **Tempel (paste)** ke AI chat kamu. Prompt tersebut sudah mencakup konteks proyek, batasan desain *Clinical Emerald*, dan kriteria penerimaan sehingga AI akan langsung membuat kode yang rapi dan sesuai standar tanpa perlu kamu jelaskan panjang lebar!

---

## ⚠️ Aturan Penting Git

- **JANGAN masukkan folder `.agents` ke `.gitignore`!** Folder ini wajib ada di remote repository GitHub agar seluruh anggota tim selalu memiliki acuan yang sama.
- Selalu buat branch fitur kamu sendiri (misal: `galih`, `hanafi/rbac`, `aron/gps`) sebelum membuat perubahan, lalu lakukan pull review sebelum digabung ke branch `main`.
