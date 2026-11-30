# Product Requirements Document (PRD): VaxChain ID Production Rebuild & Cold-Storage Simulation Platform

**Document Version:** 1.0 (Execution-Ready Specification)  
**Target Workspace:** `d:\Lenovo - Kuliah Moment Semester 5\SEMESTER 5\PPL - Proyek Perangkat Lunak\TUBES`  
**Prepared For:** AI Implementation & QA Agents  
**Scope Status:** Complete, Unambiguous, Zero-`TBD` Production Specification

---

## 1. Executive Overview, Target Architecture & Scope Boundaries (R1)

### 1.1 Purpose & Vision
VaxChain ID is a **production-grade vaccine cold-storage and e-commerce-style supply chain management system** paired with a **standalone Cold-Storage Shipment Temperature Simulation web application** running on a separate port. The system tracks vaccine inventory from manufacturer procurement (`Produsen Vaksin`), through regional pharmaceutical warehouses (`Petugas Gudang`), to community health centers (`Petugas Kesehatan / Puskesmas`), under province-wide oversight and approval by the Health Office (`Admin Dinas Kesehatan`).

Every physical transport and storage unit follows a strict **multi-vaccine cold-box model**:
- A single **Cold Box (`Kotak Pendingin`)** can hold **one or multiple distinct vaccine products and batches** simultaneously (e.g., 1,000 doses of BCG + 500 doses of Polio Oral inside `BOX-SBY-01`).
- **Temperature is tracked per cold box**, evaluated against the effective safe temperature intersection of all vaccines currently inside that box (defaulting to `+2.0°C` to `+8.0°C` for standard vaccines, or narrower/custom per-vaccine thresholds defined in the vaccine catalog).

### 1.2 Target Multi-Service Architecture
The existing 10,032-line monolithic `index.html` prototype (`dev-server.js` on port `5173`) and partial Express/SQLite prototype (`backend/server.js` on port `3000`) MUST be rebuilt/refactored into three cleanly separated, modular runtime units inside the repository:

| Service | Default Port | Technology & Directory | Responsibility |
|---|---|---|---|
| **1. Main Backend API & Real-Time Hub** | `3000` (`BACKEND_PORT`) | Node.js `v24+`, Express 5, `node:sqlite` (with PostgreSQL-compatible ANSI SQL schema), SSE (`/api/events/stream`) in `backend/` | Single source of truth for auth, RBAC, regional/entity isolation, e-commerce order/PO/shipment/BAST workflows, FEFO picking, cold-box packing, simulator ingestion, immutable temperature logs, alarms, and targeted notifications. |
| **2. Main Operational Web Frontend** | `5173` (`FRONTEND_PORT`) | Modular ES-module / Vite (or modular Express/HTTP static ES-module SPA with zero monolith) in `frontend/` (replacing root `index.html`) | Role-tailored, jargon-free Indonesian operational UI for `dinkes`, `gudang`, `puskesmas`, and `produsen`. Hydrates 100% of state from Main Backend API + SSE stream. |
| **3. Cold-Storage Temperature Simulator Web App** | `5174` (`SIMULATOR_PORT`) | Independent standalone frontend + static server in `simulator/` | Dedicated operator interface running on a separate port (`http://localhost:5174`) to inspect active cold boxes (and their contained vaccines) and inject real-world temperature changes via authenticated REST API calls to Main Backend (`http://localhost:3000`). |

#### Windows Networking & Port Binding Requirement
During workspace auditing on Windows, `127.0.0.1:3000` was observed mapped via `netsh interface portproxy` to an unreachable NAT address (`172.17.0.2:3000`), causing `127.0.0.1:3000` requests to hang while `http://localhost:3000` resolved via IPv6 `::1`. Therefore:
1. Main Backend (`backend/server.js`) MUST bind dual-stack (`::` / `0.0.0.0` fallback) and log the exact reachable URLs on startup.
2. Frontend (`frontend/`) and Simulator (`simulator/`) MUST default `API_BASE_URL` to `http://localhost:3000/api` (configurable via environment/runtime config, never hardcoded `127.0.0.1` only).
3. Root `package.json` MUST expose clean startup scripts: `npm run backend`, `npm run frontend`, `npm run simulator`, and `npm run dev:all` (launching all three concurrently).

### 1.3 In-Scope vs. Out-of-Scope Boundaries

#### In-Scope
1. Full relational database schema for regions, warehouses, health facilities (`puskesmas`), manufacturers, vaccine catalog (with min/max temperature thresholds), users, batches, multi-vaccine cold boxes, box items, manufacturer purchase orders (PO), puskesmas orders/requisitions, shipments, digital handover certificates (BAST), temperature logs, temperature alarms, and user notifications.
2. E-commerce-grade operational flows: catalog ordering with cart/checkout UX, Admin Dinkes approval, manufacturer PO acceptance and shipment dispatch, regional warehouse receiving with temperature verification, FEFO batch picking, multi-vaccine cold-box packing with temperature-compatibility validation, shipment tracking, digital BAST signing, and quarantine/replacement workflows on temperature breach.
3. Strict 4-role multi-account RBAC (`dinkes`, `gudang`, `puskesmas`, `produsen`) with server-side regional, warehouse, facility, and manufacturer isolation on every endpoint, plus complete DOM omission of unauthorized menus and Admin-only buttons.
4. Separate-port Cold-Storage Temperature Simulator web app (`http://localhost:5174`) connected to Main Backend (`http://localhost:3000`) via API, triggering all 4 alarm behaviors (visual alert, pre-unlocked repeating audible alarm, immutable box temperature event history log, and targeted real-time notifications).
5. Ergonomic, low-cognitive-load layout and a strictly jargon-free Indonesian microcopy system tailored for ~40-year-old non-technical staff.

#### Out-of-Scope (Explicitly Excluded)
1. **Retirement of legacy `kurir` role**: The existing prototype includes a 5th role `kurir` (`roles.id = 4`, `kurir@logistik.id`). Per R2, the production system supports **exactly 4 user roles** (`dinkes`, `gudang`, `puskesmas`, `produsen`). The `kurir` role MUST be retired from authentication, seeding, UI menus, and permissions; courier metadata (`courier_name`, `vehicle_plate`, `driver_phone`) is recorded as attributes on `shipments` rather than as a separate login role.
2. **Physical IoT MQTT/LoRa hardware drivers & live GPS hardware integration**: Temperature inputs come from the separate-port Temperature Simulator web app and manual receiving checks; shipment route progress uses persisted shipment milestones (`siap_kirim` → `dalam_perjalanan` → `tiba` → `diterima_bast`) rather than live hardware GPS transponders.
3. **Developer/Debug Modals in Operational UI**: `RBAC Matrix` and `Token JWT` inspection modals from the prototype are removed completely from operational screens.
4. **Offline Mock Login / Client-Side `localStorage` Operational State**: The offline `USER_DATABASE` fallback, `Password123!` bypass, client-side `JWT_SECRET`, and `localStorage`-only requisitions (`vaxchain_alokasi_v1`) are eliminated.

---

## 2. Core Domain Model & E-Commerce-Grade Supply Chain Flows (R1)

### 2.1 Relational Database Schema (SQLite / PostgreSQL-Compatible)
All operational data MUST reside in SQLite (`backend/db/vaxchain.sqlite` via `node:sqlite`, using standard ANSI types and foreign keys compatible with PostgreSQL migration). `PRAGMA foreign_keys = ON;` MUST be enforced on every connection.

#### Table Definitions

1. **`roles`**
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `role_name` VARCHAR(32) NOT NULL UNIQUE (`'dinkes'`, `'gudang'`, `'puskesmas'`, `'produsen'`)

2. **`regions`**
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `code` VARCHAR(16) NOT NULL UNIQUE (`'JTM-PROV'`, `'SBY'`, `'MLG'`, `'JBR'`)
   - `region_name` VARCHAR(100) NOT NULL UNIQUE (`'Provinsi Jawa Timur'`, `'Kota Surabaya'`, `'Kota Malang'`, `'Kabupaten Jember'`)

3. **`warehouses`**
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `code` VARCHAR(32) NOT NULL UNIQUE (`'GF-SBY'`, `'GF-MLG'`, `'GF-JBR'`)
   - `name` VARCHAR(150) NOT NULL
   - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
   - `address` TEXT NOT NULL
   - `capacity_doses` INTEGER NOT NULL DEFAULT 100000
   - `is_active` INTEGER NOT NULL DEFAULT 1

4. **`facilities`** (Puskesmas / Faskes)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `code` VARCHAR(32) NOT NULL UNIQUE (`'PKM-WNK'`, `'PKM-TBS'`, `'PKM-KPJ'`, `'PKM-AMB'`)
   - `name` VARCHAR(150) NOT NULL
   - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
   - `default_warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
   - `address` TEXT NOT NULL
   - `phone` VARCHAR(32) NOT NULL

5. **`manufacturers`** (Produsen Vaksin)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `code` VARCHAR(32) NOT NULL UNIQUE (`'MFG-BIOFARMA'`, `'MFG-KIMIAFARMA'`)
   - `name` VARCHAR(150) NOT NULL UNIQUE (`'PT Bio Farma (Persero)'`, `'PT Kimia Farma Tbk'`)
   - `city` VARCHAR(100) NOT NULL
   - `contact_email` VARCHAR(120) NOT NULL
   - `is_active` INTEGER NOT NULL DEFAULT 1

6. **`vaccines`** (Canonical Product Catalog — resolves prototype naming mismatches)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `sku_code` VARCHAR(32) NOT NULL UNIQUE (`'VAX-BCG'`, `'VAX-POL-NOPV2'`, `'VAX-MR'`, `'VAX-PNT'`, `'VAX-COR'`, `'VAX-PFZ'`)
   - `name` VARCHAR(120) NOT NULL UNIQUE (e.g., `'Vaksin BCG'`, `'Vaksin Polio Tetes (nOPV2)'`, `'Vaksin Campak-Rubella (MR)'`, `'Vaksin Pentavalen (DPT-HB-Hib)'`, `'Vaksin CoronaVac 0.5 ml'`, `'Vaksin Comirnaty (Pfizer)'`)
   - `manufacturer_id` INTEGER NOT NULL REFERENCES `manufacturers(id)`
   - `doses_per_vial` INTEGER NOT NULL DEFAULT 10
   - `min_temp_c` REAL NOT NULL DEFAULT 2.0
   - `max_temp_c` REAL NOT NULL DEFAULT 8.0
   - `description_id` TEXT NOT NULL (plain-Indonesian explanation for Puskesmas catalog)
   - `is_active` INTEGER NOT NULL DEFAULT 1

7. **`users`**
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `username` VARCHAR(100) NOT NULL UNIQUE
   - `email` VARCHAR(120) NOT NULL UNIQUE
   - `password_hash` VARCHAR(255) NOT NULL (`bcryptjs` cost 10)
   - `role_id` INTEGER NOT NULL REFERENCES `roles(id)`
   - `region_id` INTEGER REFERENCES `regions(id)` (NULL allowed ONLY for global `dinkes` or `produsen`; REQUIRED NOT NULL for `gudang` and `puskesmas`)
   - `warehouse_id` INTEGER REFERENCES `warehouses(id)` (REQUIRED NOT NULL iff role is `gudang`)
   - `facility_id` INTEGER REFERENCES `facilities(id)` (REQUIRED NOT NULL iff role is `puskesmas`)
   - `manufacturer_id` INTEGER REFERENCES `manufacturers(id)` (REQUIRED NOT NULL iff role is `produsen`)
   - `name` VARCHAR(150) NOT NULL
   - `role_title` VARCHAR(150) NOT NULL
   - `requested_facility_note` VARCHAR(200) (free-text fallback note from registration form before Admin assignment)
   - `avatar` VARCHAR(8) NOT NULL
   - `status` VARCHAR(20) NOT NULL DEFAULT `'pending'` (`'pending'`, `'approved'`, `'rejected'`, `'inactive'`)
   - `approved_by` INTEGER REFERENCES `users(id)`
   - `approved_at` DATETIME
   - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

8. **`batches`** (Warehouse-scoped lot inventory)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `batch_code` VARCHAR(64) NOT NULL
   - `vaccine_id` INTEGER NOT NULL REFERENCES `vaccines(id)`
   - `manufacturer_id` INTEGER NOT NULL REFERENCES `manufacturers(id)`
   - `warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
   - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
   - `source_po_id` INTEGER REFERENCES `purchase_orders(id)`
   - `initial_quantity` INTEGER NOT NULL CHECK(`initial_quantity` >= 0)
   - `available_quantity` INTEGER NOT NULL CHECK(`available_quantity` >= 0)
   - `reserved_quantity` INTEGER NOT NULL DEFAULT 0 CHECK(`reserved_quantity` >= 0)
   - `expiry_date` TEXT NOT NULL (`YYYY-MM-DD`)
   - `arrival_temp_c` REAL NOT NULL
   - `storage_location` VARCHAR(100) NOT NULL (e.g., `'Lemari Pendingin Utama 1'`)
   - `status` VARCHAR(32) NOT NULL DEFAULT `'tersedia'` (`'tersedia'`, `'terkarantina'`, `'habis'`, `'kedaluwarsa'`)
   - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
   - `UNIQUE(batch_code, warehouse_id)`

9. **`cold_boxes`** (Physical reusable or transit cold-storage boxes, each tracking its own temperature)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `box_code` VARCHAR(40) NOT NULL UNIQUE (e.g., `'BOX-SBY-01'`, `'BOX-MLG-01'`, `'BOX-JBR-01'`, `'BOX-MFG-01'`)
   - `label` VARCHAR(120) NOT NULL (e.g., `'Kotak Pendingin Surabaya 01'`)
   - `box_category` VARCHAR(32) NOT NULL (`'transit_pabrik'`, `'transit_puskesmas'`, `'penyimpanan_gudang'`)
   - `custody_type` VARCHAR(24) NOT NULL (`'manufacturer'`, `'warehouse'`, `'facility'`, `'in_transit'`)
   - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
   - `warehouse_id` INTEGER REFERENCES `warehouses(id)`
   - `facility_id` INTEGER REFERENCES `facilities(id)`
   - `manufacturer_id` INTEGER REFERENCES `manufacturers(id)`
   - `active_shipment_id` INTEGER REFERENCES `shipments(id)` *(DDL ordering note: for PostgreSQL or strict SQL validators, create `shipments` before `cold_boxes` or attach this FK via `ALTER TABLE cold_boxes` after `shipments` is created)*
   - `current_temp_c` REAL NOT NULL DEFAULT 4.5
   - `min_safe_temp_c` REAL NOT NULL DEFAULT 2.0
   - `max_safe_temp_c` REAL NOT NULL DEFAULT 8.0
   - `health_status` VARCHAR(24) NOT NULL DEFAULT `'normal'` (`'normal'`, `'peringatan'`, `'bahaya'`, `'terkarantina'`)
   - `last_temp_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
   - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

10. **`box_items`** (Multi-vaccine & multi-batch contents inside a single `cold_box`)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)` ON DELETE CASCADE
    - `batch_id` INTEGER NOT NULL REFERENCES `batches(id)`
    - `vaccine_id` INTEGER NOT NULL REFERENCES `vaccines(id)`
    - `quantity_doses` INTEGER NOT NULL CHECK(`quantity_doses` > 0)
    - `status` VARCHAR(24) NOT NULL DEFAULT `'di_dalam_kotak'` (`'di_dalam_kotak'`, `'diterima'`, `'terkarantina'`)
    - `packed_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `packed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `unpacked_at` DATETIME

11. **`purchase_orders`** (Admin Dinkes / Regional Warehouse procurement orders to `Produsen Vaksin`)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `po_number` VARCHAR(40) NOT NULL UNIQUE (`'PO-2026-0001'`)
    - `manufacturer_id` INTEGER NOT NULL REFERENCES `manufacturers(id)`
    - `target_warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
    - `target_region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `created_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `status` VARCHAR(32) NOT NULL DEFAULT `'menunggu_konfirmasi'` (`'menunggu_konfirmasi'`, `'diproses_pabrik'`, `'siap_kirim'`, `'dalam_perjalanan'`, `'diterima_gudang'`, `'ditolak'`)
    - `estimated_ready_date` TEXT
    - `rejection_reason` TEXT
    - `notes` TEXT
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

12. **`purchase_order_items`**
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `po_id` INTEGER NOT NULL REFERENCES `purchase_orders(id)` ON DELETE CASCADE
    - `vaccine_id` INTEGER NOT NULL REFERENCES `vaccines(id)`
    - `requested_doses` INTEGER NOT NULL CHECK(`requested_doses` > 0)
    - `packed_doses` INTEGER NOT NULL DEFAULT 0

13. **`requisitions`** (Puskesmas e-commerce-style vaccine orders)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `order_number` VARCHAR(40) NOT NULL UNIQUE (`'ORD-2026-0001'`)
    - `facility_id` INTEGER NOT NULL REFERENCES `facilities(id)`
    - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
    - `requested_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `urgency` VARCHAR(24) NOT NULL DEFAULT `'biasa'` (`'biasa'`, `'mendesak'`)
    - `status` VARCHAR(32) NOT NULL DEFAULT `'menunggu_persetujuan'` (`'menunggu_persetujuan'`, `'disetujui_dinkes'`, `'sedang_dikemas'`, `'dalam_perjalanan'`, `'tiba_di_puskesmas'`, `'selesai_bast'`, `'ditolak'`, `'terkarantina_pengiriman'`)
    - `notes` TEXT
    - `reviewed_by_user_id` INTEGER REFERENCES `users(id)`
    - `reviewed_at` DATETIME
    - `rejection_reason` TEXT
    - `replacement_for_order_id` INTEGER REFERENCES `requisitions(id)`
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

14. **`requisition_items`**
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `requisition_id` INTEGER NOT NULL REFERENCES `requisitions(id)` ON DELETE CASCADE
    - `vaccine_id` INTEGER NOT NULL REFERENCES `vaccines(id)`
    - `requested_doses` INTEGER NOT NULL CHECK(`requested_doses` > 0)
    - `approved_doses` INTEGER
    - `allocated_doses` INTEGER NOT NULL DEFAULT 0

15. **`requisition_allocations`** (FEFO batch audit trail per requisition item)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `requisition_item_id` INTEGER NOT NULL REFERENCES `requisition_items(id)` ON DELETE CASCADE
    - `batch_id` INTEGER NOT NULL REFERENCES `batches(id)`
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `allocated_doses` INTEGER NOT NULL CHECK(`allocated_doses` > 0)
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

16. **`shipments`** (Covers both `pabrik_ke_gudang` and `gudang_ke_puskesmas`)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `shipment_code` VARCHAR(40) NOT NULL UNIQUE (`'KRM-2026-0001'`)
    - `delivery_note_number` VARCHAR(60) NOT NULL UNIQUE (`'SJ-2026-0001'`)
    - `shipment_type` VARCHAR(32) NOT NULL (`'pabrik_ke_gudang'`, `'gudang_ke_puskesmas'`)
    - `po_id` INTEGER REFERENCES `purchase_orders(id)`
    - `requisition_id` INTEGER REFERENCES `requisitions(id)`
    - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `manufacturer_id` INTEGER REFERENCES `manufacturers(id)`
    - `warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
    - `facility_id` INTEGER REFERENCES `facilities(id)`
    - `courier_name` VARCHAR(120) NOT NULL
    - `vehicle_plate` VARCHAR(32) NOT NULL
    - `driver_phone` VARCHAR(32) NOT NULL
    - `status` VARCHAR(32) NOT NULL DEFAULT `'siap_kirim'` (`'siap_kirim'`, `'dalam_perjalanan'`, `'tiba'`, `'diterima_bast'`, `'terkarantina'`)
    - `dispatched_at` DATETIME
    - `eta_date` TEXT NOT NULL
    - `arrived_at` DATETIME
    - `created_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

17. **`shipment_boxes`**
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `shipment_id` INTEGER NOT NULL REFERENCES `shipments(id)` ON DELETE CASCADE
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `UNIQUE (shipment_id, box_id)`

18. **`bast_records`** (Digital Handover Record)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `bast_number` VARCHAR(48) NOT NULL UNIQUE (`'BAST-2026-0001'`)
    - `shipment_id` INTEGER NOT NULL UNIQUE REFERENCES `shipments(id)`
    - `requisition_id` INTEGER REFERENCES `requisitions(id)`
    - `po_id` INTEGER REFERENCES `purchase_orders(id)`
    - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
    - `facility_id` INTEGER REFERENCES `facilities(id)`
    - `received_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `receiver_name` VARCHAR(150) NOT NULL
    - `condition_status` VARCHAR(32) NOT NULL (`'baik_lengkap'`, `'suhu_bermasalah'`, `'jumlah_kurang'`)
    - `arrival_temp_c` REAL NOT NULL
    - `notes` TEXT
    - `signed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

19. **`temperature_logs`** (Immutable per-box time-series)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `shipment_id` INTEGER REFERENCES `shipments(id)`
    - `temperature_c` REAL NOT NULL
    - `min_safe_temp_c` REAL NOT NULL
    - `max_safe_temp_c` REAL NOT NULL
    - `is_breach` INTEGER NOT NULL DEFAULT 0
    - `breach_type` VARCHAR(24) NOT NULL DEFAULT `'normal'` (`'normal'`, `'terlalu_panas'`, `'terlalu_dingin'`)
    - `source` VARCHAR(24) NOT NULL (`'simulator'`, `'penerimaan'`, `'manual'`)
    - `recorded_by` VARCHAR(120) NOT NULL
    - `note` TEXT
    - `recorded_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

20. **`temperature_alarms`** (Active and historical breach incidents per box)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `shipment_id` INTEGER REFERENCES `shipments(id)`
    - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `warehouse_id` INTEGER REFERENCES `warehouses(id)`
    - `facility_id` INTEGER REFERENCES `facilities(id)`
    - `manufacturer_id` INTEGER REFERENCES `manufacturers(id)`
    - `breach_type` VARCHAR(24) NOT NULL (`'terlalu_panas'`, `'terlalu_dingin'`)
    - `trigger_temp_c` REAL NOT NULL
    - `extreme_temp_c` REAL NOT NULL
    - `threshold_min_c` REAL NOT NULL
    - `threshold_max_c` REAL NOT NULL
    - `contained_vaccines_json` TEXT NOT NULL (JSON snapshot of `[{ batch_code, vaccine_name, quantity_doses }]` at breach time)
    - `status` VARCHAR(24) NOT NULL DEFAULT `'aktif'` (`'aktif'`, `'diketahui'`, `'dikarantina'`, `'selesai_normal'`)
    - `triggered_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `acknowledged_by_user_id` INTEGER REFERENCES `users(id)`
    - `acknowledged_at` DATETIME
    - `resolution_action` VARCHAR(120)
    - `resolution_notes` TEXT
    - `resolved_by_user_id` INTEGER REFERENCES `users(id)`
    - `resolved_at` DATETIME

21. **`notifications`** (Targeted per-user alert & workflow feed)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `recipient_user_id` INTEGER NOT NULL REFERENCES `users(id)` ON DELETE CASCADE
    - `region_id` INTEGER REFERENCES `regions(id)`
    - `category` VARCHAR(32) NOT NULL (`'alarm_suhu'`, `'pesanan_baru'`, `'persetujuan_pesanan'`, `'pengiriman'`, `'akun_baru'`)
    - `severity` VARCHAR(16) NOT NULL (`'bahaya'`, `'peringatan'`, `'info'`, `'sukses'`)
    - `title` VARCHAR(160) NOT NULL
    - `message` TEXT NOT NULL
    - `reference_type` VARCHAR(32)
    - `reference_id` INTEGER
    - `is_read` INTEGER NOT NULL DEFAULT 0
    - `read_at` DATETIME
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

---

### 2.2 Multi-Vaccine Cold-Box Temperature & Compatibility Rules
1. **Effective Safe Range Calculation**:
   When a cold box (`cold_boxes`) contains active items (`box_items.status = 'di_dalam_kotak'`):
   $$\text{min\_safe\_temp\_c} = \max_{i \in \text{items}} (i.\text{vaccine}.\text{min\_temp\_c})$$
   $$\text{max\_safe\_temp\_c} = \min_{i \in \text{items}} (i.\text{vaccine}.\text{max\_temp\_c})$$
   - If the box is empty, `min_safe_temp_c = 2.0` and `max_safe_temp_c = 8.0`.
   - For standard vaccines (`min=2.0`, `max=8.0`), packing BCG + Polio Oral + MR + Pentavalen in one box produces `[2.0°C, 8.0°C]`.
2. **Compatibility Guard at Pack Time**:
   - Before inserting into `box_items`, the backend MUST compute the prospective `[new_min, new_max]`.
   - If `new_min > new_max` (for example, attempting to pack Comirnaty `-25.0°C..-15.0°C` together with BCG `+2.0°C..+8.0°C`), the backend MUST reject the operation with **HTTP `422`** (`error_code: 'ERR_INCOMPATIBLE_VACCINE_TEMP'`) and clear message: *"Vaksin tidak bisa dimasukkan ke kotak yang sama karena kebutuhan suhu penyimpanannya berbeda."*
3. **Quarantine Cascade on Box Breach**:
   - When a user clicks **"Karantina Isi Kotak"** on an active alarm for `box_id`:
     - All `box_items` currently `'di_dalam_kotak'` in that `box_id` transition to `'terkarantina'`.
     - Every linked `batches` row (or affected transit portion) is locked (`batches.status = 'terkarantina'` if stored in warehouse, or `shipment.status = 'terkarantina'` & `requisition.status = 'terkarantina_pengiriman'` if in transit).
     - Quarantined batches are **strictly blocked** from any future FEFO preview or outbound packing (`HTTP 422 ERR_QUARANTINED_BATCH_BLOCKED`).

---

### 2.3 End-to-End E-Commerce-Grade Supply Chain Flows

#### Flow A: Puskesmas Vaccine Ordering (E-Commerce Cart & Checkout)
1. **Catalog Browse (`Puskesmas`)**: Staff sees available vaccine products (`vaccines`) alongside real-time regional warehouse stock availability (`SUM(available_quantity)` in their `facility.default_warehouse_id` where `status = 'tersedia'`), safe temperature info, and unit packaging (`vial` / `dosis`).
2. **Cart & Order Submission**: Staff adds 1..N vaccine lines (multi-item cart!) to their order cart, selects urgency (`Biasa` / `Mendesak`), adds an optional reason note, and clicks **"Kirim Pesanan Vaksin"**.
   - Backend creates `requisitions` (`status = 'menunggu_persetujuan'`) + `requisition_items`, and sends `pesanan_baru` notifications to all `dinkes` accounts.
3. **Dinkes Review & Approval (`Admin Dinas Kesehatan`)**:
   - Admin views all pending Puskesmas orders across all regions, adjusts approved quantities if needed, and clicks **"Setujui Pesanan"** (transition: `'disetujui_dinkes'`) or **"Tolak Pesanan"** (with mandatory reason, transition: `'ditolak'`).
   - Backend notifies the requesting `puskesmas` user(s) AND the assigned regional `gudang` staff (`warehouse_id`).

#### Flow B: Warehouse FEFO Picking, Multi-Vaccine Box Packing & Dispatch
1. **Approved Order Queue (`Petugas Gudang`)**: Warehouse staff sees ONLY `'disetujui_dinkes'` orders assigned to their `warehouse_id` (`region_id`).
2. **FEFO Allocation (Mandatory Earliest-Expiry-First)**:
   - Staff clicks **"Siapkan & Masukkan ke Kotak Pendingin"** on an approved order.
   - Backend computes FEFO waterfall strictly ordered by `expiry_date ASC, id ASC` from `batches` where `warehouse_id = user.warehouse_id AND status = 'tersedia' AND available_quantity > 0`.
   - **Rule**: Even if the client submits manual batch selections, the backend MUST validate that no later-expiring available batch is used before an earlier-expiring available batch of the same `vaccine_id` in that warehouse (`HTTP 422 ERR_FEFO_VIOLATION` if violated).
3. **Multi-Vaccine Box Packing**:
   - Staff selects one or more `cold_boxes` belonging to their warehouse (or creates/selects an available `'transit_puskesmas'` box) and packs **multiple different vaccines/batches from the order (or across items in the order) into one or more cold boxes**.
   - Backend executes inside an ACID `db.transaction()`:
     - Validates vaccine temperature compatibility inside each target box.
     - Deducts `available_quantity` from `batches`, inserts `requisition_allocations` and `box_items`, sets `cold_boxes.min_safe_temp_c` / `max_safe_temp_c`, and transitions order to `'sedang_dikemas'`.
4. **Shipment Dispatch**:
   - Staff enters courier details (`courier_name`, `vehicle_plate`, `driver_phone`, `eta_date`), attaches the packed `box_id`s, and clicks **"Kirim Pesanan"**.
   - Backend generates `shipment_code` and `delivery_note_number` (`SJ-...`), creates `shipments` (`status = 'dalam_perjalanan'`) + `shipment_boxes`, updates `cold_boxes.custody_type = 'in_transit'` & `active_shipment_id`, transitions `requisition.status = 'dalam_perjalanan'`, and notifies `dinkes` + destination `puskesmas`.
   - Warehouse or Admin can update shipment progress to `'tiba'` when the vehicle reaches the Puskesmas.

#### Flow C: Puskesmas Order Tracking, Digital Handover (BAST) & Replacement
1. **Live Order Tracker**: Like e-commerce order tracking, Puskesmas sees a 5-step progress stepper on their order (`Menunggu Persetujuan` → `Disetujui Dinkes` → `Dikemas di Gudang` → `Sedang Dikirim` → `Tiba & Diterima`) plus the assigned `box_code`s and current box temperature(s).
2. **Digital Handover (BAST)**:
   - When shipment status is `'dalam_perjalanan'` or `'tiba'`, Puskesmas staff inspects the arrived box(es), enters arrival temperature check and condition (`Baik & Lengkap` / `Suhu Bermasalah` / `Jumlah Kurang`), and clicks **"Konfirmasi Terima & Cetak Bukti"**.
   - Backend records `bast_records`, marks `shipments.status = 'diterima_bast'`, `requisitions.status = 'selesai_bast'`, unpacks delivered `box_items` (`status = 'diterima'`), resets `cold_boxes` back to available warehouse/facility custody, and provides a printable BAST summary view (`window.print()` invoked automatically when confirmed).
   - If condition is `'suhu_bermasalah'`, backend automatically triggers quarantine on the box items (`temperature_alarms`) and offers 1-click **"Ajukan Pengiriman Pengganti"** (`replacement_for_order_id`).

#### Flow D: Admin Dinkes Procurement PO -> Manufacturer Fulfillment -> Warehouse Receiving
1. **PO Creation (`Admin Dinas Kesehatan`)**: Admin selects target `manufacturer_id`, target regional `warehouse_id`, and 1..N vaccine SKUs + quantities, then clicks **"Kirim Pesanan ke Pabrik"**.
   - Backend creates `purchase_orders` (`status = 'menunggu_konfirmasi'`) + `purchase_order_items` and notifies the target `produsen` account(s) ONLY.
2. **PO Validation (`Produsen Vaksin`)**:
   - Manufacturer logs in and sees ONLY POs where `manufacturer_id = user.manufacturer_id`.
   - Manufacturer opens PO detail and clicks **"Terima Pesanan"** (sets `estimated_ready_date`, transitions to `'diproses_pabrik'`) or **"Tolak Pesanan"** (mandatory reason).
   - *Fix from audit*: Role check MUST use `user.role === 'produsen'` (never `sidebarText.includes(...)`), and every action MUST bind dynamically to the selected `po_id` (never hardcoded `po-status-088`).
3. **Manufacturer Batch Packing & Dispatch Notice (`Produsen Vaksin`)**:
   - Manufacturer creates batch codes + expiry dates, packs multiple vaccines/batches into `'transit_pabrik'` `cold_boxes` owned by their `manufacturer_id`, enters `delivery_note_number` (`SJ-...`) + courier info + `eta_date`, and clicks **"Kirim Barang & Surat Jalan"**.
   - Backend creates `shipments` (`shipment_type = 'pabrik_ke_gudang'`, `status = 'dalam_perjalanan'`), updates `purchase_orders.status = 'dalam_perjalanan'`, links `shipment_boxes`, and notifies `dinkes` + target regional `gudang`.
4. **Warehouse Receiving (`Petugas Gudang`)**:
   - Target `warehouse_id` staff sees incoming factory shipments, verifies arrival temperature (`2.0°C–8.0°C` or per-vaccine range; rejects/quarantines if out of range!), assigns storage location (`Lemari Pendingin`), and confirms receipt.
   - Backend inserts verified `batches` rows scoped to `warehouse_id` & `region_id`, creates `bast_records`, marks PO `'diterima_gudang'` and shipment `'diterima_bast'`, and returns empty box ownership cleanly.

---

### 2.4 Complete REST API & Real-Time Event (SSE) Contracts
All API responses follow JSON envelope:
- Success: `{ "success": true, "message": "...", "data": ..., "meta": ... }`
- Error: `{ "success": false, "error_code": "ERR_...", "message": "Plain Indonesian error message" }`

#### Global Error Handling Rules
- Malformed JSON body (`SyntaxError` from `express.json()`) MUST return **HTTP `400`** (`ERR_INVALID_JSON`), NEVER `500`.
- Missing/expired/tampered JWT MUST return **HTTP `401`** (`ERR_UNAUTHORIZED`).
- Role mismatch OR cross-region/cross-warehouse/cross-facility/cross-manufacturer IDOR attempt MUST return **HTTP `403`** (`ERR_FORBIDDEN_SCOPE`).
- Missing record ID MUST return **HTTP `404`** (`ERR_NOT_FOUND`).
- Duplicate unique code (`batch_code`, `email`, `box_code`) MUST return **HTTP `409`** (`ERR_CONFLICT`).
- Domain rule violation (quarantined batch, incompatible multi-vaccine box temp, out-of-range arrival temp, FEFO order violation, non-numeric/invalid payload type) MUST return **HTTP `422`** (`ERR_DOMAIN_VALIDATION`) or **HTTP `400`** (`ERR_BAD_REQUEST`).

#### Endpoint Matrix

| Method & Path | Auth & Allowed Roles | Server-Side Scope Enforcement | Request / Query | Success Code & Output |
|---|---|---|---|---|
| `GET /api/health` | Public | None | — | `200` DB & service status |
| `POST /api/auth/login` | Public | Approved accounts only (`403` if pending/rejected) | `{ identifier, password }` | `200` `{ token, user }` (includes `role`, `region_id`, `warehouse_id`, `facility_id`, `manufacturer_id`) |
| `POST /api/auth/register` | Public | Forces `status='pending'` | `{ name, email, password, confirmPassword, role, region_id, requested_facility_note }` (`role` in `gudang\|puskesmas\|produsen`) | `201` pending confirmation |
| `GET /api/auth/me` | Any authenticated | Own `req.user.id` | — | `200` fresh DB user profile |
| `GET /api/master/catalog` | Any authenticated | Global read-only master data | — | `200` `{ regions, warehouses, facilities, manufacturers, vaccines }` (facilities/warehouses filtered or full depending on role) |
| `GET /api/users` | `dinkes` | Global | `?status=pending\|approved\|rejected` | `200` user list with region/entity names |
| `PATCH /api/users/:id/approval` | `dinkes` | Global (cannot reject/deactivate self -> `422`) | `{ status: 'approved'\|'rejected', region_id, warehouse_id, facility_id, manufacturer_id }` | `200` updated user |
| `GET /api/batches` | `dinkes`, `gudang` | `dinkes`: all or `?warehouse_id`; `gudang`: forced `WHERE warehouse_id = req.user.warehouse_id` | `?status=&vaccine_id=&search=` | `200` FEFO-sorted (`expiry_date ASC`) batches + totals |
| `POST /api/batches/inbound` | `dinkes`, `gudang` | `gudang`: forced `warehouse_id = req.user.warehouse_id`; `dinkes`: must pass valid `warehouse_id` | `{ batch_code, vaccine_id, manufacturer_id, warehouse_id, quantity, expiry_date, arrival_temp_c, storage_location }` | `201` created batch (`409` duplicate, `422` temp out of vaccine range) |
| `GET /api/cold-boxes` | `dinkes`, `gudang`, `puskesmas`, `produsen` | `dinkes`: global; `gudang`: `warehouse_id` or `region_id`; `puskesmas`: boxes on active shipments for `facility_id`; `produsen`: `manufacturer_id` | `?status=&box_category=` | `200` boxes with nested `items[]` (multi-vaccine contents), effective min/max temp, active alarm |
| `GET /api/cold-boxes/:id` | All 4 roles | Same ownership check -> `403` on mismatch | — | `200` box detail, `items[]`, recent `temperature_logs[]`, `alarms[]` |
| `POST /api/cold-boxes` | `dinkes`, `gudang`, `produsen` | Scoped to user's `warehouse_id` or `manufacturer_id` | `{ box_code, label, box_category, warehouse_id?, manufacturer_id? }` | `201` new cold box |
| `POST /api/cold-boxes/:id/pack` | `dinkes`, `gudang`, `produsen` | Must own box & source batches (`403` if cross-warehouse/manufacturer) | `{ items: [{ batch_id, quantity_doses }] }` | `200` updated box with recalculated `min_safe_temp_c`/`max_safe_temp_c` (`422` if incompatible or quarantined) |
| `GET /api/requisitions` | `dinkes`, `gudang`, `puskesmas` | `dinkes`: global; `gudang`: `warehouse_id = req.user.warehouse_id` & status != `menunggu_persetujuan`; `puskesmas`: `facility_id = req.user.facility_id` | `?status=&region_id=` | `200` orders with `items[]` & shipment summary |
| `POST /api/requisitions` | `puskesmas` (or `dinkes`) | `puskesmas`: forced `facility_id = req.user.facility_id` | `{ urgency, notes, items: [{ vaccine_id, requested_doses }], replacement_for_order_id? }` | `201` created order + notifies all `dinkes` |
| `PATCH /api/requisitions/:id/review` | `dinkes` ONLY | Global | `{ decision: 'approve'\|'reject', approved_items?: [{ item_id, approved_doses }], rejection_reason? }` | `200` updated order + notifies `puskesmas` & `gudang` |
| `POST /api/requisitions/:id/fefo-preview` | `dinkes`, `gudang` | `gudang`: must match `requisition.warehouse_id` | — | `200` FEFO waterfall allocation plan (`422` if insufficient non-quarantined stock) |
| `POST /api/requisitions/:id/pack-and-dispatch` | `dinkes`, `gudang` | `gudang`: must match `requisition.warehouse_id` & boxes | `{ box_allocations: [{ box_id, items: [{ requisition_item_id, batch_id, quantity_doses }] }], courier_name, vehicle_plate, driver_phone, delivery_note_number, eta_date }` | `201` atomic FEFO deduction + multi-vaccine box packing + shipment creation (`422` on FEFO violation, quarantined batch, or incompatible box temp) |
| `GET /api/purchase-orders` | `dinkes`, `produsen`, `gudang` | `dinkes`: global; `produsen`: `manufacturer_id = req.user.manufacturer_id`; `gudang`: `target_warehouse_id = req.user.warehouse_id` | `?status=` | `200` PO list with `items[]` |
| `POST /api/purchase-orders` | `dinkes` ONLY | Global | `{ manufacturer_id, target_warehouse_id, notes, items: [{ vaccine_id, requested_doses }] }` | `201` created PO + notifies target `produsen` |
| `PATCH /api/purchase-orders/:id/validate` | `produsen` ONLY | `po.manufacturer_id === req.user.manufacturer_id` | `{ decision: 'accept'\|'reject', estimated_ready_date?, rejection_reason? }` | `200` updated PO + notifies `dinkes` |
| `POST /api/purchase-orders/:id/dispatch` | `produsen` ONLY | `po.manufacturer_id === req.user.manufacturer_id` | `{ box_id, box_label?, delivery_note_number, courier_name, vehicle_plate, driver_phone, eta_date, items: [{ vaccine_id, batch_code, expiry_date, quantity_doses }] }` | `201` creates packed transit box + shipment (`pabrik_ke_gudang`) + notifies `dinkes` & target `gudang` |
| `POST /api/purchase-orders/:id/receive` | `gudang`, `dinkes` | `gudang`: `po.target_warehouse_id === req.user.warehouse_id` | `{ arrival_temp_c, storage_location, condition_status, notes }` | `201` creates warehouse `batches` (or quarantines on temp breach) + BAST |
| `GET /api/shipments` | All 4 roles | Strict entity scope per role (`403` on `/:id` mismatch) | `?status=&shipment_type=` | `200` shipments with `boxes[]`, `items[]`, and `bast` |
| `PATCH /api/shipments/:id/status` | `dinkes`, `gudang`, `produsen` | Owning dispatcher or `dinkes` | `{ status: 'dalam_perjalanan'\|'tiba' }` | `200` updated shipment + notifies destination |
| `POST /api/shipments/:id/bast` | `puskesmas`, `gudang`, `dinkes` | `puskesmas` for `gudang_ke_puskesmas` matching `facility_id`; `gudang` for `pabrik_ke_gudang` matching `warehouse_id` | `{ receiver_name, condition_status, arrival_temp_c, notes }` | `201` immutable BAST record + closes shipment/order |
| `GET /api/temperature-logs` | All 4 roles | Filtered by role's accessible `box_id`s | `?box_id=&breach_only=true&limit=100` | `200` chronological readings |
| `GET /api/alarms` | All 4 roles | `dinkes`: all; `gudang`: `warehouse_id`/`region_id`; `puskesmas`: `facility_id`; `produsen`: `manufacturer_id` | `?status=aktif\|diketahui\|dikarantina` | `200` alarms with box & vaccine snapshot |
| `PATCH /api/alarms/:id/acknowledge` | `dinkes`, `gudang`, `puskesmas`, `produsen` | Must have scope over `alarm` (`403` otherwise) | `{ note? }` | `200` updates alarm status `'diketahui'` |
| `POST /api/alarms/:id/quarantine` | `dinkes`, `gudang`, `puskesmas` | Must have scope over `alarm` (`403` otherwise) | `{ cause, exposure_duration_text, resolution_notes }` | `200` atomically quarantines box, all active `box_items`, and linked `batches`/shipment (`403` if out of scope) |
| `GET /api/notifications` | All 4 roles | `WHERE recipient_user_id = req.user.id` (strictly per-user!) | `?unread_only=true` | `200` notifications + `unread_count` |
| `PATCH /api/notifications/:id/read` | All 4 roles | `recipient_user_id = req.user.id` (`403` otherwise) | — | `200` marks read |
| `PATCH /api/notifications/read-all` | All 4 roles | `recipient_user_id = req.user.id` | — | `200` marks all read |
| `GET /api/events/stream` | All 4 roles | Query `?token=<jwt>` (EventSource standard); pushes ONLY events matching user's role & region/entity scope | — | `200` `text/event-stream` (`alarm_triggered`, `box_temp_updated`, `notification_created`, `order_updated`) |
| `GET /api/simulator/boxes` | Simulator Service Key (`X-Simulator-Key`) | Global read-only view of physical boxes for simulator operator | `?category=&region_id=` | `200` all active/monitorable `cold_boxes` with contained vaccines, route info, current temp, safe range |
| `POST /api/simulator/boxes/:boxId/temperature` | Simulator Service Key (`X-Simulator-Key`) | Valid `boxId` | `{ temperature_c, note? }` | `200` `{ box, log, alarm_triggered, alarm, notified_user_ids }` + broadcasts SSE |

---

## 3. Multi-Account RBAC, Global vs. Regional Isolation & UI Menu Visibility (R2)

### 3.1 Role Definitions & Multi-Account Scope Rules

1. **`dinkes` (`Admin Dinas Kesehatan`)** — Multi-account, **Global Scope**:
   - Sees and manages ALL regions (`Surabaya`, `Malang`, `Jember`, `Provinsi`), ALL warehouses, ALL Puskesmas, ALL manufacturers, ALL cold boxes, ALL orders, ALL POs, ALL temperature alarms, and ALL user accounts.
   - Exclusive capabilities: Approve/reject new user registrations & assign their region/entity; approve/reject Puskesmas vaccine requisitions; issue Manufacturer Purchase Orders (`PO`).

2. **`gudang` (`Petugas Gudang`)** — Multi-account, **Strict `region_id` + `warehouse_id` Isolation**:
   - Sees ONLY batches, incoming PO deliveries, approved Puskesmas orders assigned to their `warehouse_id`, cold boxes assigned to their `warehouse_id` (or active outbound shipments originating from their `warehouse_id`), temperature alarms/history for those boxes, and their own notifications.
   - **Cannot** view or access batches, orders, shipments, or alarms of another warehouse (e.g., Surabaya warehouse user receives `403 Forbidden` when requesting a Malang warehouse batch/order/box by `:id`, and list endpoints omit non-matching rows completely).
   - **Cannot** approve Puskesmas requisitions, issue Manufacturer POs, or manage users.

3. **`puskesmas` (`Petugas Kesehatan / Puskesmas`)** — Multi-account, **Strict `region_id` + `facility_id` Isolation**:
   - Sees ONLY their own Puskesmas orders (`facility_id`), shipments destined to their `facility_id`, cold boxes currently in transit to or at their `facility_id`, temperature alarms affecting those boxes, BAST records for their `facility_id`, and aggregate available stock counts (NOT other facilities' orders) in their assigned regional warehouse so they know what can be ordered.
   - **Cannot** view another Puskesmas's orders/BAST/alarms (even within the same city—e.g., `Puskesmas Wonokromo` MUST NOT see `Puskesmas Tambaksari` orders!).
   - **Cannot** approve requisitions, allocate warehouse FEFO batches, issue Manufacturer POs, or manage users.

4. **`produsen` (`Produsen Vaksin`)** — Multi-account, **Strict `manufacturer_id` Isolation**:
   - Sees ONLY Purchase Orders (`purchase_orders`) addressed to their `manufacturer_id`, cold boxes & outbound `pabrik_ke_gudang` shipments owned by their `manufacturer_id`, temperature alarms while in manufacturer custody/transit (`pabrik_ke_gudang`), and their own notifications.
   - **Cannot** view Purchase Orders of competing manufacturers (e.g., `PT Bio Farma` cannot see `PT Kimia Farma Tbk` POs), cannot view warehouse-to-Puskesmas orders, cannot issue new POs, and cannot view regional warehouse internal stock.

### 3.2 Mandatory Multi-Region Seed Accounts Matrix
To make isolation verifiable out of the box, `backend/seeders/seed_initial_data.js` MUST seed multi-region accounts across all 4 roles (password for dev/demo seed accounts hashed with `bcrypt` cost 10: `Password123!`, verified ONLY via server-side `bcrypt.compareSync` — zero client bypass):

| Role | Email | Region | Assigned Entity (`warehouse` / `facility` / `manufacturer`) |
|---|---|---|---|
| `dinkes` | `admin.dinkes@jatimprov.go.id` | Provinsi Jawa Timur (`1`) | Global (`NULL` entity lock) |
| `dinkes` | `dinkes@vaxchain.go.id` | Provinsi Jawa Timur (`1`) | Global (`NULL` entity lock) |
| `dinkes` | `admin@dinkes.go.id` | Provinsi Jawa Timur (`1`) | Global (`NULL` entity lock) |
| `gudang` | `gudang.surabaya@farmasi.id` | Kota Surabaya (`2`) | `GF-SBY` (UPTD Gudang Farmasi Surabaya) |
| `gudang` | `gudang2.surabaya@farmasi.id` | Kota Surabaya (`2`) | `GF-SBY` (UPTD Gudang Farmasi Surabaya — 2nd staff account) |
| `gudang` | `gudang.malang@farmasi.id` | Kota Malang (`3`) | `GF-MLG` (UPTD Gudang Farmasi Malang) |
| `gudang` | `gudang.jember@farmasi.id` | Kabupaten Jember (`4`) | `GF-JBR` (UPTD Gudang Farmasi Jember) |
| `puskesmas` | `puskesmas.wonokromo@surabaya.go.id` | Kota Surabaya (`2`) | `PKM-WNK` (Puskesmas Wonokromo) |
| `puskesmas` | `puskesmas.tambaksari@surabaya.go.id` | Kota Surabaya (`2`) | `PKM-TBS` (Puskesmas Tambaksari — same region, different facility!) |
| `puskesmas` | `puskesmas.kepanjen@malang.go.id` | Kota Malang (`3`) | `PKM-KPJ` (Puskesmas Kepanjen) |
| `puskesmas` | `puskesmas.ambulu@jember.go.id` | Kabupaten Jember (`4`) | `PKM-AMB` (Puskesmas Ambulu) |
| `produsen` | `supplychain@biofarma.co.id` | Provinsi Jawa Timur (`1`) | `MFG-BIOFARMA` (PT Bio Farma (Persero)) |
| `produsen` | `supplychain@kimiafarma.co.id` | Provinsi Jawa Timur (`1`) | `MFG-KIMIAFARMA` (PT Kimia Farma Tbk) |

### 3.3 Authentication Security & Registration Approval Workflow
1. **Zero Client-Side Auth Bypass**: Delete `USER_DATABASE`, `JWT_SECRET`, and `if (plainPassword === 'Password123!') return true;` from frontend code completely. Every login MUST call `POST /api/auth/login`.
2. **Registration Form**: Collects Full Name, Email, Password + Confirmation, Requested Role (`Petugas Gudang` / `Petugas Puskesmas` / `Produsen Vaksin`), Region dropdown (`regions`), and Facility/Institution Note. New accounts ALWAYS enter `status = 'pending'`.
3. **Admin Approval & Scoping**: On `Kelola Akun Pengguna`, `Admin Dinas Kesehatan` sees pending accounts with a prominent badge, verifies/selects the exact `region_id` and `warehouse_id` / `facility_id` / `manufacturer_id` dropdowns, and clicks **"Setujui Akun"** (or **"Tolak Akun"**). Approval is rejected (`HTTP 422`) if the Admin fails to assign the required entity for a non-admin role.

### 3.4 Strict UI Menu & Action Button Visibility Matrix
**CRITICAL RULE:** Unauthorized navigation menus and Admin-only buttons MUST NOT be rendered in the DOM at all (no `.locked` class, no `"TERKUNCI"` badge, no disabled placeholder buttons). If a user navigates directly by URL hash/path to an unauthorized view, redirect immediately to their role's home view.

| UI Menu / Button | `dinkes` | `gudang` | `puskesmas` | `produsen` |
|---|---|---|---|---|
| **Menu: Ringkasan Wilayah** (Global Overview) | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
| **Menu: Pantau Suhu Kotak** (Temp & Alarms) | **Visible** (all boxes) | **Visible** (own warehouse/shipments) | **Visible** (inbound boxes only) | **Visible** (own factory shipments) |
| **Menu: Stok & Kemas Kotak** (Warehouse Stock & Packing) | **Visible** (all warehouses) | **Visible** (own warehouse — Home) | **OMITTED** | **OMITTED** |
| **Menu: Pesan Vaksin** (Puskesmas Catalog & Cart) | **OMITTED** (views via Persetujuan) | **OMITTED** | **Visible** (own facility — Home) | **OMITTED** |
| **Menu: Persetujuan Pesanan** | **Visible** (Home / Primary) | **OMITTED** | **OMITTED** | **OMITTED** |
| **Menu: Pesanan ke Pabrik** | **Visible** (create & monitor factory orders) | **Visible** (receive incoming factory orders only) | **OMITTED** | **Visible** (own factory orders — Home) |
| **Menu: Status Pengiriman & Bukti Terima** | **Visible** | **Visible** (own outbound/inbound) | **Visible** (own inbound + BAST) | **Visible** (own outbound to warehouse) |
| **Menu: Kelola Akun Pengguna** | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
| **Button: `Setujui Pesanan` / `Tolak Pesanan`** | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
| **Button: `Buat Pesanan ke Pabrik`** | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
| **Button: `Terima Pesanan` / `Kirim Barang & Surat Jalan`** | **OMITTED** | **OMITTED** | **OMITTED** | **Visible** (own factory orders only) |
| **Button: `Kemas & Kirim Pesanan`** (FEFO + Box Pack) | **Visible** | **Visible** (own warehouse) | **OMITTED** | **OMITTED** |
| **Button: `Konfirmasi Terima & Cetak Bukti`** (BAST) | **OMITTED** | **Visible** (factory PO receipt) | **Visible** (puskesmas receipt) | **OMITTED** |
| **Topbar: `RBAC Matrix` & `Token JWT`** | **REMOVED** | **REMOVED** | **REMOVED** | **REMOVED** |

---

## 4. Separate-Port Temperature Simulator Website & Main Website Alarming (R3)

### 4.1 Standalone Cold-Storage Temperature Simulator Website (`http://localhost:5174`)
The simulator MUST run as an **independent web application on port `5174`** (`simulator/`), separate from the Main Web Frontend (`5173`) and Main Backend (`3000`).

#### Simulator Capabilities & Controls
1. **Authentication & Security**:
   - Connects to `http://localhost:3000/api/simulator/*` using `X-Simulator-Key` header (configured in `.env` as `SIMULATOR_API_KEY`, defaulting in local dev to `'vaxchain-sim-dev-key-2026'`). Main Backend validates this key and enables CORS for `http://localhost:5174`.
2. **Cold-Box Selector Panel**:
   - Displays all trackable `cold_boxes` fetched from `GET /api/simulator/boxes` with search and filter by Region / Status (`Normal`, `Bahaya`, `Dalam Perjalanan`).
   - Each box card/row clearly displays:
     - Box Code & Label (`BOX-SBY-01 — Kotak Pendingin Surabaya 01`)
     - Current Custody / Route (e.g., `Dalam Perjalanan: Gudang Surabaya → Puskesmas Wonokromo`)
     - **Contained Vaccines List** (e.g., `Vaksin BCG (1.000 dosis, Batch LOT-BCG-2401-A)` + `Vaksin Polio Tetes (500 dosis, Batch LOT-POL-2403-B)`)
     - Current Temperature (`+4.2°C`) & Effective Safe Range (`+2.0°C s.d. +8.0°C`)
     - Current Health Badge (`Aman` / `Bahaya: Terlalu Panas` / `Bahaya: Terlalu Dingin`)
3. **Per-Box Temperature Control Panel**:
   - **Range Slider** (`-30.0°C` to `+25.0°C`, step `0.1°C`) + **Numeric Input Field** + **`-0.5°C` / `+0.5°C` Quick Stepper Buttons**.
   - **Quick Real-World Scenario Presets**:
     - `Kondisi Normal (+4.5°C)`
     - `Pintu Terbuka / Mesin Pendingin Mati (+10.5°C)`
     - `Pendingin Terlalu Beku (-1.0°C)`
     - `Suhu Ekstrem Panas (+15.0°C)`
   - **Optional Auto-Drift Mode** (per-box toggleable 5-second drift simulation that sends real `POST` updates to the backend, paused by default so manual tests are deterministic).
   - **Primary Action Button**: **"Kirim Suhu ke Sistem Utama"** -> calls `POST /api/simulator/boxes/:boxId/temperature`.
4. **Live Transmission Log**:
   - Displays timestamped responses from Main Backend (`200 OK` — Normal or Alarm Triggered, including list of regions/roles notified).

### 4.2 Safe Temperature Thresholds & Deterministic Alarm Triggering
- Standard vaccine safe range: **`+2.0°C` to `+8.0°C` inclusive** (`2.0 <= temp <= 8.0` is SAFE).
- Per-vaccine overrides: `vaccines.min_temp_c` and `vaccines.max_temp_c` (e.g., `Comirnaty (Pfizer)` frozen storage `-25.0°C` to `-15.0°C`, or thawed `2.0°C` to `8.0°C`).
- Box evaluation rule on `POST /api/simulator/boxes/:boxId/temperature`:
  1. Look up `cold_boxes` row (`min_safe_temp_c`, `max_safe_temp_c`) and active `box_items`.
  2. Insert immutable row into `temperature_logs`.
  3. Update `cold_boxes.current_temp_c` and `last_temp_at`.
  4. Evaluate breach:
     - If `temperature_c > max_safe_temp_c`: `breach_type = 'terlalu_panas'`, `health_status = 'bahaya'`.
     - If `temperature_c < min_safe_temp_c`: `breach_type = 'terlalu_dingin'`, `health_status = 'bahaya'`.
     - If within `[min_safe_temp_c, max_safe_temp_c]`: `breach_type = 'normal'`, `health_status = 'normal'` (and any open `'aktif'`/`'diketahui'` alarm on that box is updated or flagged ready for resolution note, without erasing historical alarm records).
  5. On breach, if no `'aktif'` alarm already exists for that `box_id`, create a new `temperature_alarms` record with `contained_vaccines_json` snapshot; if an `'aktif'` alarm already exists, update `extreme_temp_c` (max if hot, min if cold) and emit an updated SSE event.

### 4.3 Mandatory 4 Alarm Behaviors on the Main Website (`http://localhost:5173`)
When `POST /api/simulator/boxes/:boxId/temperature` triggers an out-of-range reading, the Main Website MUST immediately execute **all 4 behaviors** for every authorized connected user (via SSE `alarm_triggered` event, with 5-second polling fallback):

1. **Behavior 1 — Prominent On-Screen Visual Alert**:
   - Display a persistent, full-width emergency banner at the top of the workspace (`role="alert"`, `aria-live="assertive"`), clearly showing: Box Code & Name, Recorded Temperature vs. Safe Range, List of Vaccines Inside the Box, Shipment/Warehouse Location, and two clear Indonesian action buttons: **"Tandai Sudah Diketahui"** (`acknowledge`) and **"Karantina Isi Kotak"** (`quarantine`).
   - Highlight the affected box card in red (`border: 2px solid #dc2626`, badge `"Bahaya: Suhu Tidak Aman"`).
   - Display a toast alert using **correct severity styling** (`severity: 'bahaya'` renders a red warning icon, NEVER a green checkmark).

2. **Behavior 2 — Audible Alarm (Solving Browser Autoplay Block)**:
   - Maintain a **singleton `AudioContext` manager** across the entire Main App.
   - Automatically call `audioCtx.resume()` on the user's first interaction anywhere in the app (login submit button, any click/keydown) so the audio engine is unlocked before asynchronous SSE alarms arrive.
   - Display a visible, friendly audio status pill in the topbar (`"Suara Alarm: Aktif"` or `"Klik untuk Aktifkan Suara Alarm"` if still suspended by browser policy) with a **"Tes Suara"** action.
   - When an unacknowledged `'aktif'` alarm arrives for the user's scope, play a distinct **repeating two-tone alert chime** every `3.0` seconds until the user clicks **"Tandai Sudah Diketahui"**, **"Karantina Isi Kotak"**, or **"Matikan Suara Sementara"** (muting audio locally while keeping the visual banner active).

3. **Behavior 3 — Box Temperature Event History Logging**:
   - Every temperature update from the simulator is appended immutably to `temperature_logs`.
   - Every breach creates/updates a `temperature_alarms` entry recording: `box_id`, `breach_type`, `trigger_temp_c`, `extreme_temp_c`, `threshold_min_c..threshold_max_c`, `contained_vaccines_json`, `triggered_at`, `acknowledged_by_user_id`, `acknowledged_at`, `resolution_action`, and `resolved_at`.
   - Users within scope can inspect the full chronological temperature graph & event history table per box on `Pantau Suhu Kotak`.

4. **Behavior 4 — Targeted Real-Time Notifications**:
   - On alarm creation, the backend inserts rows into `notifications` (`category = 'alarm_suhu'`, `severity = 'bahaya'`) and pushes SSE events ONLY to:
     - **ALL** active (`status = 'approved'`) `Admin Dinas Kesehatan` (`dinkes`) users.
     - **ONLY** `Petugas Gudang` (`gudang`) users assigned to the box's `warehouse_id` / `region_id` (or shipping warehouse for `gudang_ke_puskesmas`).
     - **ONLY** `Petugas Kesehatan / Puskesmas` (`puskesmas`) users assigned to the destination `facility_id` if the box is on a `gudang_ke_puskesmas` shipment or currently at that facility.
     - **ONLY** `Produsen Vaksin` (`produsen`) users assigned to `manufacturer_id` if the box is on a `pabrik_ke_gudang` shipment or in manufacturer custody.
   - **Zero Cross-Region Leakage**: E.g., an alarm on `BOX-MLG-01` (Malang) MUST notify all `dinkes` accounts + Malang `gudang` (+ Kepanjen `puskesmas` if destined there), and MUST NOT appear in `gudang.surabaya@farmasi.id`, `puskesmas.wonokromo@surabaya.go.id`, or `puskesmas.ambulu@jember.go.id`.
   - Notifications appear in a topbar **Notification Bell (`Lonceng Notifikasi`)** with unread count badge + dropdown drawer showing clickable items that navigate straight to the affected box/alarm and mark the notification read.

---

## 5. User-Centered UI Layout & Simple Indonesian Copywriting for ~40yo Non-Technical Staff (R4)

### 5.1 Ergonomic Design & Responsive Standards
Target users are Indonesian health facility staff, warehouse clerks, and regional health administrators (~40 years old, everyday computer literacy, familiar with WhatsApp/e-commerce apps like Tokopedia/Shopee, unfamiliar with software/logistics jargon).

1. **Typography & Sizing**:
   - Body font: `15px–16px` (`Inter` / system sans-serif); table text `>=14px`; section headings `20px–24px`; metric numbers `28px–32px`.
   - Contrast ratio `>= 4.5:1` for all text, badges, and buttons.
2. **Touch & Click Comfort**:
   - Every primary button and sidebar nav item height `>= 44px`, horizontal padding `>= 16px`, minimum `8px` gap between adjacent buttons.
   - Maximum **1–2 primary action buttons** in any page header (never 6 stacked buttons as in prototype `view-telemetry`).
3. **Responsive Zero-Overflow Standard**:
   - Zero horizontal page overflow (`document.documentElement.scrollWidth <= window.innerWidth`) at `>= 768px` (tablet) and `>= 1280px` (desktop).
   - Data tables sit inside clean horizontal scroll wrappers only if needed, with **max 5–6 concise columns** per table and clear row action buttons (`Detail`, `Kemas`, `Terima`).
   - Topbar contains ONLY: Page Title, Search Input (for current table/view), Audio Alarm Status Pill, Notification Bell with unread count, User Name + Region/Facility badge, and **"Keluar Akun"**.

### 5.2 Core Screen Layout Structures

1. **Login & Registration Screen (`#authScreen`)**:
   - Centered single-card layout (`max-width: 480px`) with clear logo, greeting (*"Masuk ke Sistem Vaksin VaxChain"*), Email/Username + Password with **"Lihat Sandi"** toggle, and a single **"Masuk"** button (`48px` height).
   - Below the card (collapsible **"Daftar Akun Baru"** tab & optional clearly labeled **"Akun Contoh Pengujian"** collapsible drawer for QA/demo so primary login remains uncluttered above the fold at `600px` height).

2. **Role Home Layouts**:
   - **`Admin Dinas Kesehatan` Home (`Persetujuan Pesanan` primary + `Ringkasan Wilayah` overview)**:
     - Top Emergency Alarm Banner (when active) -> 4 large summary cards (`Pesanan Puskesmas Menunggu`, `Kotak Pendingin Bermasalah`, `Pengiriman Berjalan`, `Pendaftaran Akun Baru`) -> Direct action table of pending Puskesmas orders with 1-click **"Periksa & Setujui"** modal.
   - **`Petugas Gudang` Home (`Stok & Kemas Kotak`)**:
     - Top summary strip (`Total Vaksin Siap Kirim`, `Pesanan Perlu Dikemas`, `Kotak Pendingin Aktif`) -> Clear 2-tab layout: Tab 1 **"Pesanan Siap Dikemas"** (e-commerce fulfillment queue), Tab 2 **"Daftar Stok Vaksin"** (sorted earliest expiry first with human-readable label `"Kedaluwarsa Terdekat Didahulukan"`).
     - Clicking **"Kemas ke Kotak Pendingin"** opens a guided 3-step modal: *Langkah 1: Pilih Obat/Vaksin (Otomatis Terdekat Kedaluwarsa)* → *Langkah 2: Masukkan ke Kotak Pendingin (Bisa Campur Beberapa Vaksin)* → *Langkah 3: Isi Data Pengirim & Kirim*.
   - **`Petugas Kesehatan / Puskesmas` Home (`Pesan Vaksin`)**:
     - E-commerce layout: Left/Center grid of **Kartu Vaksin** showing vaccine name, short plain description, available stock in their regional warehouse, safe temperature badge (`+2°C s.d. +8°C`), quantity stepper + **"Tambah ke Keranjang"**.
     - Sticky Right **"Keranjang Pesanan"** card listing selected vaccines, urgency radio (`Biasa` / `Mendesak`), notes box, and **"Kirim Pesanan Vaksin"** button.
     - Below or Tab 2: **"Lacak Pesanan Saya"** with 5-step Shopee/Tokopedia-style progress bar and **"Konfirmasi Terima & Cetak Bukti"** button when arrived.
   - **`Produsen Vaksin` Home (`Pesanan dari Dinas`)**:
     - Summary cards (`Pesanan Baru`, `Sedang Disiapkan`, `Dalam Pengiriman`) -> Table of POs addressed strictly to their company -> Clicking **"Buka Rincian"** opens modal to accept (`"Terima Pesanan"`) or pack into cold boxes and send (`"Kirim Barang & Surat Jalan"`).

3. **Box Temperature & Alarm Monitor (`Pantau Suhu Kotak`)**:
   - Top status summary (`Semua Kotak Aman` vs `Ada Kotak Bermasalah`).
   - Grid of **Kotak Pendingin Cards**: each card shows Box Code, Location/Route, **List of Vaccines Inside**, large temperature readout (`+4.2°C`), Safe Range (`+2°C s.d. +8°C`), and status badge.
   - Clicking a box opens its **Riwayat Suhu & Kejadian** drawer/panel with trend chart and plain-Indonesian event table.

4. **Standalone Temperature Simulator (`http://localhost:5174`)**:
   - Clean 2-column layout: Left = **Daftar Kotak Pendingin** (selectable cards showing contained vaccines and current temp); Right = **Pengatur Suhu Kotak Terpilih** (big temperature display, slider, `-0.5°C` / `+0.5°C` buttons, 4 scenario buttons, **"Kirim Perubahan Suhu"** CTA, and bottom **Catatan Pengiriman ke Sistem Utama**).

---

### 5.3 Explicit Technical-Jargon Prohibition
User-facing UI text (labels, buttons, headings, tooltips, modals, alerts, emails/notifications) in BOTH the Main Website (`5173`) and Simulator Website (`5174`) MUST **NEVER** contain any of the following banned terms observed in the prototype audit:

- **Developer / Auth Jargon:** `RBAC`, `Matrix`, `JWT`, `Token JWT`, `RFC 7519`, `JOSE`, `Bcrypt`, `Payload Claims`, `Sub`, `Exp`, `API`, `Endpoint`, `JSON`, `CSV`, `Debug`, `Simulasi frontend`
- **Logistics / Technical Acronyms & English:** `FEFO`, `Inbound`, `Outbound`, `Outbound Logs`, `PO Agregasi`, `Purchase Order`, `Agregasi`, `Dispatch`, `Dispatch Notice`, `e-Requisition`, `Feed`, `Monitoring`, `Severity`, `Acknowledge`, `On Route`, `Delayed`, `Arrived`, `ETA`, `WGS-84`, `GS1`, `GTIN-14`, `Auto-Track`, `Pending`, `SAFE`, `UNSAFE`, `Lock`, `Unlock`, `Cold Chain`, `Cold Storage`, `Multi-Batch`
- **Hardware / Telemetry Jargon:** `Telemetri`, `IoT`, `Node`, `Ping`, `Pairing`, `Thermo-Box`, `Ekskursi`, `LoRa`, `4G LTE`, `Baseline Suhu`
- **Internal Project Tags:** `PBI`, `PBI 3`, `PBI 4`, `PBI 9`, `PBI 10`, `PBI 14`, `PBI 17`, `PBI 18`, `VAX-6`, `TRK-03`

*(Note: Standard Indonesian pharmaceutical terms familiar to clinic/warehouse staff such as `Batch`, `Vaksin`, `Dosis`, `Vial`, `Puskesmas`, `Dinas Kesehatan`, `Surat Jalan`, `Bukti Serah Terima (BAST)`, and `Karantina` ARE permitted and encouraged.)*

---

### 5.4 Complete Indonesian Microcopy Dictionary & Flow Examples

| UI Element / Concept | Banned Prototype Copy | Required Plain-Indonesian Production Copy |
|---|---|---|
| Topbar Role Badge | `Peran: Admin Dinkes (PM)` | `Masuk sebagai: Admin Dinas Kesehatan` |
| Logout Button | `Keluar` | `Keluar Akun` |
| Audio Status Pill | *(missing)* | `Suara Alarm: Aktif` / `Aktifkan Suara Alarm` |
| Notification Bell | *(missing)* | `Pemberitahuan` |
| Menu: Overview | `Dashboard Utama` | `Ringkasan Wilayah` |
| Menu: Telemetry | `Telemetri Suhu IoT` | `Pantau Suhu Kotak` |
| Menu: Inventory/FEFO | `Inventaris & FEFO` | `Stok & Kemas Kotak` |
| Menu: Puskesmas Order | `Permintaan Faskes` | `Pesan Vaksin` |
| Menu: Admin Approval | *(mixed into Overview/Faskes)* | `Persetujuan Pesanan` |
| Menu: Procurement | `Pengadaan Produsen` | `Pesanan ke Pabrik` |
| Menu: Tracking/BAST | `Pelacakan Armada GPS` | `Status Pengiriman` |
| Menu: Users | `Manajemen Pengguna` | `Kelola Akun Pengguna` |
| FEFO Subtitle | `Alokasi berbasis First-Expired, First-Out` | `Vaksin yang paling cepat kedaluwarsa otomatis didahulukan` |
| Inbound Button | `Catat Stok Masuk (Inbound)` | `Catat Vaksin Masuk` |
| Outbound Button | `Alokasikan Pengeluaran (FEFO)` | `Siapkan & Kemas Pesanan` |
| Create PO Button | `Terbitkan PO Agregasi` | `Buat Pesanan ke Pabrik` |
| Approve Order Button | `Setujui Kuota` | `Setujui Pesanan` |
| Dispatch Button | `Terima Surat Jalan (Dispatch)` | `Kirim Barang & Surat Jalan` |
| BAST Button | `Konfirmasi Penerimaan Fisik & Cetak BAST Digital` | `Konfirmasi Terima & Cetak Bukti` |
| Temperature Status Safe | `SAFE` / `Node Normal` | `Suhu Aman` |
| Temperature Status Hot | `Ekskursi Panas Kritis` / `SEVERITY: KRITIS` | `Bahaya: Suhu Terlalu Panas` |
| Temperature Status Cold | `Ekskursi Beku Kritis` | `Bahaya: Suhu Terlalu Dingin` |
| Acknowledge Button | `Acknowledge` | `Tandai Sudah Diketahui` |
| Quarantine Action | `Karantina Muatan Vaksin` / `Lock` | `Karantina Isi Kotak` |
| Shipment Statuses | `On Route` / `Delayed` / `Arrived` | `Sedang Dikirim` / `Terlambat` / `Sudah Tiba` |
| Order Statuses | `Pending` / `Approved` | `Menunggu Persetujuan` / `Disetujui Dinas` / `Sedang Dikemas` / `Selesai Diterima` |
| Empty Table State | *(blank or hardcoded fake rows)* | `Belum ada data pesanan saat ini.` |
| Malformed Input Error | `PAYLOAD_INVALID` | `Mohon periksa kembali isian formulir Anda, ada data yang belum lengkap.` |

#### Concrete Flow Microcopy Examples
- **Emergency Alarm Banner:**
  - Heading: **`PERINGATAN SUHU BERBAHAYA — Segera Periksa Kotak Pendingin!`**
  - Body: **`Kotak BOX-MLG-01 (Gudang Malang → Puskesmas Kepanjen) tercatat +10,5°C. Batas aman adalah +2,0°C s.d. +8,0°C. Isi kotak: Vaksin BCG (500 dosis) dan Vaksin Campak-Rubella (300 dosis).`**
  - Buttons: **`Tandai Sudah Diketahui`** | **`Karantina Isi Kotak`**
- **Multi-Vaccine Box Packing Helper Text:**
  - **`Anda dapat memasukkan lebih dari satu jenis vaksin ke dalam satu kotak pendingin selama suhu aman penyimpanannya sama (+2°C s.d. +8°C).`**
- **Quarantine Confirmation Prompt:**
  - **`Vaksin di dalam kotak ini terpapar suhu di luar batas aman. Jika dikarantina, seluruh vaksin di kotak ini tidak bisa dikirimkan sampai pemeriksaan selesai. Lanjutkan karantina?`**
- **Puskesmas Order Success Toast:**
  - **`Pesanan Berhasil Dikirim — Pesanan nomor ORD-2026-0014 telah diteruskan ke Admin Dinas Kesehatan untuk diperiksa.`**
- **Incompatible Box Temperature Error Toast:**
  - **`Gagal Memasukkan ke Kotak — Vaksin Comirnaty (-20°C) tidak dapat dicampur dengan Vaksin BCG (+2°C s.d. +8°C) dalam kotak yang sama.`**

---

## 6. Verified Codebase & Live UI Bug Audit Inventory + Fix-Scope Boundaries (R5)

Every item below was directly observed by workspace inspection, live headless Chrome UI testing of `http://localhost:5173`, and live HTTP API probes against `backend/server.js` and `index.html`.

| ID | Category | Verified Evidence (File, Line, Route) | Observed Broken Behavior | Required Production Behavior | Fix-Scope Boundary |
|---|---|---|---|---|---|
| **B-01** | Missing App (R3) | Workspace root, `package.json`, `dev-server.js` | No separate-port temperature simulator app exists anywhere in the repository. | Standalone Simulator web app running on `http://localhost:5174` calling Main API on `3000`. | **Rebuild (New App)** in `simulator/` |
| **B-02** | Schema / Domain (R1) | `backend/config/database.js:62-173`, `index.html:4791-4808, 8525-8543` | Only 9 tables exist; no `cold_boxes`, `box_items`, `warehouses`, `facilities`, `manufacturers`, `vaccines`, `purchase_orders`, `requisitions`, `shipments`, `bast_records`, `temperature_logs`, `temperature_alarms`, or `notifications`. UI enforces 1-to-1 box-to-batch lock. | Full 21-table relational schema supporting multiple vaccines/batches inside one cold box with per-box temperature tracking & effective safe-range calculation. | **Rebuild** `backend/config/database.js` & seeders |
| **B-03** | Security / IDOR (R2) | `backend/controllers/inventoryController.js:3-31, 150-164`, `outboundController.js:14-33, 388-442`, `inboundController.js:3-90` | Live probe: `gudang.surabaya@farmasi.id` received all **469 batches** across Surabaya, Malang, and Jember; `puskesmas.wonokromo@surabaya.go.id` received all **17 global incidents**. Zero `region_id`/`warehouse_id`/`facility_id`/`manufacturer_id` filtering exists. | Enforce strict server-side scope checks on every list, detail `/:id`, create, update, and action endpoint; return `403` on cross-entity/cross-region access. | **Rebuild** controllers & scope middleware |
| **B-04** | Role Scope & Legacy Role (R2) | `backend/seeders/seed_initial_data.js:11-17, 103-263`, `authController.js:19-26, 290` | `kurir` role still active; all seeded `gudang` & `puskesmas` accounts are in `region_id=2` (`Surabaya`) with zero Malang/Jember staff; `register()` hardcodes `region_id = 2`. | Retire `kurir` role; seed multi-region accounts across Surabaya, Malang, Jember + 2 manufacturers; require region selection on registration + Admin entity assignment on approval. | **Rebuild** seeder & `authController` |
| **B-05** | Security / Auth Bypass (R2) | `index.html:5564-5740, 5766, 5772` | Offline fallback `USER_DATABASE` contains hardcoded `JWT_SECRET` and `if (plainPassword === 'Password123!') return true;`. | Delete `USER_DATABASE`, `JWT_SECRET`, and password bypass from client JS completely; authenticate solely via `POST /api/auth/login`. | **Remove** completely in `frontend/` |
| **B-06** | Backend Error Handling (R5) | `backend/server.js:62-69` | Live probe: `POST /api/auth/login` with malformed JSON `{bad json` returned **HTTP `500`** instead of `400`. | Catch `err.type === 'entity.parse.failed'` / `SyntaxError` and return HTTP `400` (`ERR_INVALID_JSON`). | **Refactor** error middleware in `backend/server.js` |
| **B-07** | Backend Validation & FEFO (R5) | `backend/controllers/outboundController.js:24-28, 157, 203-260` | Live probe: `allocations: 'invalid'` returned `201 Created`; manual `allocations` skips FEFO expiry-order check; bidirectional `LIKE` vaccine matching risks cross-product collision. | Reject non-array `allocations` with `400`; enforce `expiry_date ASC` FEFO check on all allocations (`422`); match strictly by `vaccine_id`. | **Rebuild** outbound/packing service |
| **B-08** | Phantom Batch Fabrication (R5) | `backend/controllers/inventoryController.js:92-98` | `lockQuarantineBatch()` inserts a fabricated batch row (`'2027-12-31'`, `'Area Karantina'`) if `batchCode` does not exist. | Return `404 ERR_NOT_FOUND` if batch/box does not exist; never fabricate inventory during quarantine. | **Remove** auto-insert & **Refactor** quarantine |
| **B-09** | Missing Domain APIs (R1/R3) | `backend/server.js:56-59` | Live probe: `GET /api/boxes`, `/api/orders`, `/api/telemetry`, `/api/notifications`, `/api/procurement`, `/api/regions`, `/api/warehouses`, `/api/facilities` all returned `404`. | Implement complete REST & SSE endpoints listed in Section 2.4. | **Rebuild** backend routes & controllers |
| **B-10** | UI Role Leaks (R2) | `index.html:2877-2891, 2973, 3111-3123, 3757-3798, 3885, 6027-6054` | Non-admin users see `.locked` `"TERKUNCI"` sidebar items, `RBAC Matrix`, `Token JWT`, `Terbitkan PO Agregasi`, `Setujui Kuota`, `Tinjau`, and cross-facility/cross-manufacturer rows. | Omit unauthorized menus and Admin-only buttons from DOM completely; remove `RBAC Matrix` & `Token JWT`; hydrate scoped data only. | **Rebuild** modular UI & role guards |
| **B-11** | Broken / Hidden UI Controls (R5) | `index.html:3444` (`style="display:none"` on `openOutboundFefoModal()`), `index.html:9597-9606` (`openPoDetailModal` string check), `index.html:9574-9585` (`saveRbacMatrix` no-op), `index.html:9617, 9651-9662` (`validatePurchaseOrder` / `sendDispatchNotice` hardcoded `#po-status-088` & disables `Detail PO`), `index.html:9500-9563` (`confirmAndPrintBast` skips `window.print()`), `index.html:9080` (hardcoded `BOX-JBR-02`) | Outbound FEFO modal unreachable; Produsen PO validation hidden because `"Supply Chain Manager PT Bio Farma"` lacks `"Produsen"`; dispatch disables wrong button and updates wrong PO row; quarantine hardcodes `BOX-JBR-02`; BAST never invokes `window.print()`. | Wire every button to real ID-scoped backend API calls using `user.role`, dynamic row IDs, visible packing/outbound buttons, and real print trigger on BAST confirmation. | **Rebuild** in modular `frontend/` |
| **B-12** | Frontend-Backend Desync (R5) | `index.html:7038-7075, 7251, 7478-7496`, `public/js/modules/fefo.js:21`, `incident.js:101` | `#fefoTableBody` shows 8 hardcoded rows vs 469 DB rows; `loadOutboundHistory()` & `fetchIncidents()` never called; HTTP `409` on duplicate inbound ignored and UI shows success; dead code after `return;` at line `7478`. | Hydrate 100% of views from backend APIs; remove all static mock `<tr>` rows and `localStorage` operational state; surface HTTP `400/403/409/422` errors clearly. | **Rebuild** modular API-backed frontend |
| **B-13** | Toast, Search & Favicon Bugs (R5) | `index.html:8097-8107`, `6856-6869`, `dev-server.js` | `showToast(title, msg)` ignores 3rd `type` arg (alarm toast shows green checkmark); `handleSearch()` ignores `usersTable`, `bastTable`, `incidentLogTableBody`; `/favicon.ico` returns `404`. | Support `severity` (`sukses`, `info`, `peringatan`, `bahaya`) with distinct icons/colors; implement unified view-aware search; serve `favicon.svg`/`favicon.ico`. | **Rebuild** UI components & dev server |
| **B-14** | Seed Data Naming Mismatch (R1) | `seed_initial_data.js:322, 352, 382`, `index.html:3343, 3774, 4806, 8119` | DB uses `'BCG (Bacillus Calmette-Guérin)'`, `'Measles-Rubella (MR)'`, `'Campak-Rubella (MR)'`, `LOT-MR-2408-C`; UI uses `'BCG Freeze-Dried'`, `'Campak-Rubella'`, `LOT-CR-2402-C`. | Single canonical `vaccines` catalog table drives all dropdowns, batches, orders, and simulator displays. | **Rebuild** via `vaccines` FK |
| **B-15** | Fake Telemetry & Broken Audio Alarm (R3) | `index.html:7671-7765, 8618-8637` | `Math.random()` 5s client timer; `new AudioCtx()` fails `suspended` in headless/browser autoplay policy (`index.html:8622`) and plays only one 0.4s beep; zero DB persistence or cross-user notifications. | Real simulator API ingestion (`5174` -> `3000`), SSE broadcast, singleton pre-unlocked repeating Web Audio alarm with status toggle, DB history, and scoped notifications. | **Rebuild** telemetry & alarm pipeline |
| **B-16** | Responsive Overflow & Jargon (R4) | `index.html:2786-4348` (live `800px` & `1280px` viewport audit) | Topbar overflows at `800px` clipping logout/badges; `view-telemetry` (`909px`), `view-faskes` (`760px`), `view-fefo` (`624px`), `view-gps` (`541px`) overflow horizontally; `SEVERITY: KRITIS` overlaps subheading; heavy English/PBI/crypto jargon throughout. | Responsive flexbox/grid layout (`0px` overflow at `768px` & `1280px`), `>=44px` buttons, and strict compliance with Section 5.3 & 5.4 Indonesian microcopy. | **Rebuild** layout & copywriting |

---

## 7. Verification & Acceptance Test Plan for Rebuild Agents

Before marking the rebuild complete, AI implementation/QA agents MUST pass every check below with zero skipped or mocked assertions:

1. **Automated Backend & Isolation Test Suite (`npm run test:api`)**:
   - **Malformed JSON**: `POST /api/auth/login` with invalid JSON returns HTTP `400` (not `500`).
   - **Legacy `kurir` Retired**: Login or registration with `kurir` fails cleanly; only 4 roles exist in `roles`.
   - **Cross-Region / Cross-Entity IDOR Matrix**:
     - `gudang.surabaya@farmasi.id` (`GF-SBY`) receives ONLY Surabaya batches/orders/boxes; requesting a Malang (`GF-MLG`) or Jember (`GF-JBR`) batch/order/box by ID returns `403`.
     - `puskesmas.wonokromo@surabaya.go.id` (`PKM-WNK`) cannot see `PKM-TBS` or `PKM-KPJ` orders (`403` on detail/BAST).
     - `supplychain@biofarma.co.id` cannot see or validate `PT Kimia Farma Tbk` POs (`403`).
     - `admin.dinkes@jatimprov.go.id` and `dinkes@vaxchain.go.id` can inspect all regions, approve users with region/entity assignment, approve Puskesmas orders, and issue POs.
   - **Multi-Vaccine Cold Box & Compatibility**:
     - Packing `Vaksin BCG` (`+2..+8°C`) and `Vaksin Polio Tetes` (`+2..+8°C`) into one box succeeds (`200`), storing 2 `box_items` under 1 `box_id`.
     - Attempting to pack `Vaksin Comirnaty` (`-25..-15°C`) into the same box fails with `422`.
   - **FEFO & Quarantine Enforcement**:
     - Attempting to allocate a later-expiring batch before an earlier-expiring available batch in the same warehouse returns `422`.
     - Quarantining a box marks all its active items/batches `'terkarantina'` and blocks subsequent outbound packing (`422`).

2. **End-to-End Multi-Port Simulator & 4-Alarm Verification (`npm run test:e2e`)**:
   - Start Backend (`3000`), Main Frontend (`5173`), and Simulator (`5174`).
   - Log into Main Frontend in 3 separate browser contexts: (A) `admin.dinkes@jatimprov.go.id`, (B) `gudang.malang@farmasi.id`, (C) `gudang.surabaya@farmasi.id`.
   - On Simulator (`5174`), select a Malang cold box containing >=2 vaccines and send `+10.5°C` (`POST /api/simulator/boxes/:id/temperature`).
   - Verify simultaneously:
     1. Contexts A (`dinkes`) and B (`gudang.malang`) display the emergency red banner, red box card, and red-icon error toast within `< 3s`.
     2. Context C (`gudang.surabaya`) receives **ZERO** banner, **ZERO** toast, and **ZERO** notification.
     3. `AudioContext` state is `'running'` after login interaction and triggers repeating chime logic until acknowledged.
     4. `temperature_logs` and `temperature_alarms` contain the exact breach temperature and snapshot of both contained vaccines.
     5. Reloading Main Frontend still displays the active unacknowledged alarm and notification history from SQLite.

3. **UI Visibility, Clickability & Responsive Audit (`npm run test:ui`)**:
   - Log in as each of the 4 roles (`dinkes`, `gudang`, `puskesmas`, `produsen`):
     - Verify unauthorized sidebar menus, `.locked`/`TERKUNCI` badges, `RBAC Matrix`, `Token JWT`, and Admin-only buttons (`Setujui Pesanan`, `Buat Pesanan ke Pabrik`, `Kelola Akun Pengguna`) have `DOM count === 0` for non-admin roles.
     - Click every visible primary button, modal submit, and navigation item to verify zero console errors, zero uncaught exceptions, zero HTTP `404`/`500`, and real DB persistence after page reload.
     - Verify `document.documentElement.scrollWidth <= window.innerWidth` at both `768x900` and `1280x800` viewports across all views.

4. **Copywriting & Zero-Jargon Compliance Check**:
   - Run an automated text scan across all rendered UI views in `frontend/` and `simulator/` confirming **zero occurrences** of every banned term listed in Section 5.3 (`RBAC`, `JWT`, `FEFO`, `Inbound`, `Outbound`, `Ekskursi`, `Telemetri`, `IoT`, `Node`, `Ping`, `Pairing`, `Thermo-Box`, `Agregasi`, `Dispatch`, `Acknowledge`, `Severity`, `On Route`, `Delayed`, `Arrived`, `ETA`, `WGS-84`, `GS1`, `GTIN-14`, `PBI`).
