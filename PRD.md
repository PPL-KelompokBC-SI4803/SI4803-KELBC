# Product Requirements Document (PRD): VaxChain ID Production & Cold-Storage Simulation Platform

**Document Version:** 2.0 (As-Built Production Specification — Synced with `main`)  
**Target Workspace:** `d:\Lenovo - Kuliah Moment Semester 5\SEMESTER 5\PPL - Proyek Perangkat Lunak\TUBES`  
**Prepared For:** Engineering, QA & Product Governance (`PPLBC`)  
**Scope Status:** Implemented & Verified As-Built Specification (`PBI 1–18`)

---

## 1. Executive Overview, Target Architecture & Scope Boundaries (R1)

### 1.1 Purpose & Vision
VaxChain ID is a **production-grade vaccine cold-storage and e-commerce-style supply chain management system** paired with a **standalone Cold-Storage Shipment Temperature Simulation web application** running on a separate port. The system tracks vaccine inventory from manufacturer procurement (`Produsen Vaksin`), through regional pharmaceutical warehouses (`Petugas Gudang`), to community health centers (`Petugas Kesehatan / Puskesmas`), under province-wide oversight and approval by the Health Office (`Admin Dinas Kesehatan`).

Every physical transport and storage unit follows a strict **multi-vaccine cold-box model**:
- A single **Cold Box (`Kotak Pendingin`)** can hold **one or multiple distinct vaccine products and batches** simultaneously (e.g., 1,000 doses of BCG + 500 doses of Polio Oral inside `BOX-SBY-01`).
- **Temperature is tracked per cold box**, evaluated against the effective safe temperature intersection of all vaccines currently inside that box (defaulting to `+2.0°C` to `+8.0°C` for standard vaccines, or narrower/custom per-vaccine thresholds defined in the vaccine catalog).

### 1.2 Target Multi-Service Architecture
The legacy monolithic prototype has been rebuilt into three cleanly separated, modular runtime units inside the repository:

| Service | Default Port | Technology & Directory | Responsibility |
|---|---|---|---|
| **1. Main Backend API & Real-Time Hub** | `3000` (`BACKEND_PORT`) | Node.js `v24+`, Express 5, `node:sqlite` (24-table relational schema), SSE (`/api/events/stream`) in `backend/` | Single source of truth for auth, RBAC, regional/entity isolation, e-commerce order/PO/shipment/fleet-schedule/BAST/facility-usage workflows, FEFO picking, cold-box packing, sensor pairing, simulator ingestion, immutable temperature logs, alarms, and targeted notifications. |
| **2. Main Operational Web Frontend** | `5173` (`FRONTEND_PORT`) | Modular native ES-module SPA served by Express in `frontend/` (with `/vendor/html5-qrcode.min.js`) | Role-tailored, jargon-free Indonesian operational UI for `dinkes`, `gudang`, `puskesmas`, and `produsen`. Hydrates 100% of state from Main Backend API + SSE stream. |
| **3. Cold-Storage Temperature Simulator Web App** | `5174` (`SIMULATOR_PORT`) | Independent standalone frontend + static server in `simulator/` | Dedicated operator interface running on a separate port (`http://localhost:5174`) to inspect active cold boxes (and their contained vaccines) and inject real-world temperature changes via authenticated REST API calls to Main Backend (`http://localhost:3000`). |

#### Windows Networking & Port Binding Requirement
During workspace auditing on Windows, `127.0.0.1:3000` was observed mapped via `netsh interface portproxy` to an unreachable NAT address (`172.17.0.2:3000`), causing `127.0.0.1:3000` requests to hang while `http://localhost:3000` resolved via IPv6 `::1`. Therefore:
1. Main Backend (`backend/server.js`) MUST bind dual-stack (`::` / `0.0.0.0` fallback) and log the exact reachable URLs on startup.
2. Frontend (`frontend/`) and Simulator (`simulator/`) MUST default `API_BASE_URL` to `http://localhost:3000/api` (configurable via environment/runtime config, never hardcoded `127.0.0.1` only).
3. Root `package.json` MUST expose clean startup scripts: `npm run backend`, `npm run frontend`, `npm run simulator`, and `npm run dev:all` (launching all three concurrently).

### 1.3 In-Scope vs. Out-of-Scope Boundaries

#### In-Scope
1. Full **24-table** relational database schema for regions, warehouses, health facilities (`puskesmas`), manufacturers, vaccine catalog (with min/max temperature thresholds), users, fleet vehicles, batches, multi-vaccine cold boxes (with sensor pairing metadata), box items, manufacturer purchase orders (PO), puskesmas orders/requisitions, shipments, multi-drop route stops, digital handover certificates (BAST with receiver & courier signatures), daily facility usage & wastage records, temperature logs, temperature alarms, and user notifications.
2. E-commerce-grade operational flows: catalog ordering with cart/checkout UX, Admin Dinkes approval, manufacturer PO demand summary, acceptance, capacity-checked dispatch (`Surat Jalan`), regional warehouse receiving with GS1 barcode scanning & temperature verification, FEFO batch picking, multi-vaccine cold-box packing with temperature-compatibility validation, multi-drop fleet scheduling (`Surat Tugas`), Jawa Timur map & timeline shipment tracking (including `terlambat`), digital BAST signing, daily Puskesmas usage/wastage logging, and quarantine/resolution workflows on temperature breach.
3. Strict 4-role multi-account RBAC (`dinkes`, `gudang`, `puskesmas`, `produsen`) with server-side regional, warehouse, facility, and manufacturer isolation on every endpoint, plus complete DOM omission of unauthorized menus and Admin-only buttons.
4. Separate-port Cold-Storage Temperature Simulator web app (`http://localhost:5174`) connected to Main Backend (`http://localhost:3000`) via API, triggering all 4 alarm behaviors (visual alert, pre-unlocked repeating audible alarm, immutable box temperature event history log, and targeted real-time notifications).
5. Ergonomic, low-cognitive-load layout and a strictly jargon-free Indonesian microcopy system tailored for ~40-year-old non-technical staff.

#### Out-of-Scope (Explicitly Excluded)
1. **Retirement of legacy `kurir` role**: The legacy prototype included a 5th role `kurir`. Production supports **exactly 4 user roles** (`dinkes`, `gudang`, `puskesmas`, `produsen`). The `kurir` role is retired from authentication, seeding, UI menus, and permissions; courier metadata (`courier_name`, `vehicle_plate`, `driver_phone`) and `fleet_vehicles` assignments are recorded on `shipments` rather than as a separate login role.
2. **Physical IoT MQTT/LoRa hardware drivers & live GPS hardware integration**: Temperature inputs come from the separate-port Temperature Simulator web app and manual receiving checks (while cold-box sensor pairing binds simulated `sensor_id`, battery, and signal metadata on `cold_boxes`); shipment tracking uses an interactive Jawa Timur SVG map + persisted shipment milestones (`siap_kirim` → `dalam_perjalanan` → `terlambat` → `tiba` → `diterima_bast` / `terkarantina`) rather than live hardware GPS transponders.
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

9. **`cold_boxes`** (Physical reusable or transit cold-storage boxes, each tracking its own temperature and optional paired sensor)
   - `id` INTEGER PRIMARY KEY AUTOINCREMENT
   - `box_code` VARCHAR(40) NOT NULL UNIQUE (e.g., `'BOX-SBY-01'`, `'BOX-MLG-01'`, `'BOX-JBR-01'`, `'BOX-MFG-01'`)
   - `label` VARCHAR(120) NOT NULL (e.g., `'Kotak Pendingin Surabaya 01'`)
   - `box_category` VARCHAR(32) NOT NULL (`'transit_pabrik'`, `'transit_puskesmas'`, `'penyimpanan_gudang'`)
   - `custody_type` VARCHAR(24) NOT NULL (`'manufacturer'`, `'warehouse'`, `'facility'`, `'in_transit'`)
   - `region_id` INTEGER NOT NULL REFERENCES `regions(id)`
   - `warehouse_id` INTEGER REFERENCES `warehouses(id)`
   - `facility_id` INTEGER REFERENCES `facilities(id)`
   - `manufacturer_id` INTEGER REFERENCES `manufacturers(id)`
   - `active_shipment_id` INTEGER REFERENCES `shipments(id)` *(DDL ordering note: `shipments` is created before `cold_boxes`)*
   - `current_temp_c` REAL NOT NULL DEFAULT 4.5
   - `min_safe_temp_c` REAL NOT NULL DEFAULT 2.0
   - `max_safe_temp_c` REAL NOT NULL DEFAULT 8.0
   - `health_status` VARCHAR(24) NOT NULL DEFAULT `'normal'` (`'normal'`, `'peringatan'`, `'bahaya'`, `'terkarantina'`)
   - `sensor_id` TEXT (paired sensor identifier, e.g., `'SENS-IOT-101'`)
   - `sensor_status` TEXT NOT NULL DEFAULT `'Not Paired'` (`'Not Paired'`, `'Active'`)
   - `battery_pct` INTEGER
   - `signal_dbm` INTEGER
   - `paired_at` DATETIME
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

11. **`purchase_orders`** (Admin Dinkes procurement orders to `Produsen Vaksin`)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `po_number` VARCHAR(40) NOT NULL UNIQUE (`'PO-2026-0001'`)
    - `manufacturer_id` INTEGER NOT NULL REFERENCES `manufacturers(id)`
    - `target_warehouse_id` INTEGER NOT NULL REFERENCES `warehouses(id)`
    - `target_region_id` INTEGER NOT NULL REFERENCES `regions(id)`
    - `created_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `status` VARCHAR(32) NOT NULL DEFAULT `'menunggu_konfirmasi'` (`'menunggu_konfirmasi'`, `'diproses_pabrik'`, `'siap_kirim'`, `'dalam_perjalanan'`, `'diterima_gudang'`, `'ditolak'`)
    - `estimated_ready_date` TEXT
    - `target_fulfillment_date` TEXT
    - `demand_summary_json` TEXT (JSON snapshot of aggregated regional demand at PO creation)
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
    - `requester_name` VARCHAR(150)
    - `requester_phone` VARCHAR(32)
    - `needed_date` DATE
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
    - `physical_stock_doses` INTEGER NOT NULL DEFAULT 0 CHECK(`physical_stock_doses` >= 0)
    - `need_reason` VARCHAR(32)
    - `approved_doses` INTEGER
    - `allocated_doses` INTEGER NOT NULL DEFAULT 0

15. **`requisition_allocations`** (FEFO batch audit trail per requisition item)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `requisition_item_id` INTEGER NOT NULL REFERENCES `requisition_items(id)` ON DELETE CASCADE
    - `batch_id` INTEGER NOT NULL REFERENCES `batches(id)`
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `allocated_doses` INTEGER NOT NULL CHECK(`allocated_doses` > 0)
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

16. **`fleet_vehicles`** (Regional cold-chain fleet master for PBI 13 scheduling)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `code` VARCHAR(32) NOT NULL UNIQUE (e.g., `'ARM-SBY-01'`, `'ARM-SBY-02'`, `'ARM-MLG-01'`, `'ARM-JBR-01'`)
    - `name` VARCHAR(120) NOT NULL
    - `vehicle_plate` VARCHAR(32) NOT NULL
    - `default_driver_name` VARCHAR(120) NOT NULL
    - `default_driver_phone` VARCHAR(32) NOT NULL
    - `cooling_type` VARCHAR(80) NOT NULL DEFAULT `'Kotak Gel Pendingin (12 Jam)'`
    - `cooling_durability_hours` REAL NOT NULL DEFAULT 12.0
    - `warehouse_id` INTEGER REFERENCES `warehouses(id)`
    - `is_active` INTEGER NOT NULL DEFAULT 1

17. **`shipments`** (Covers both `pabrik_ke_gudang` and `gudang_ke_puskesmas`)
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
    - `fleet_vehicle_id` INTEGER REFERENCES `fleet_vehicles(id)`
    - `fleet_name` VARCHAR(120)
    - `courier_name` VARCHAR(120) NOT NULL
    - `vehicle_plate` VARCHAR(32) NOT NULL
    - `driver_phone` VARCHAR(32) NOT NULL
    - `status` VARCHAR(32) NOT NULL DEFAULT `'siap_kirim'` (`'siap_kirim'`, `'dalam_perjalanan'`, `'terlambat'`, `'tiba'`, `'diterima_bast'`, `'terkarantina'`)
    - `departure_at` DATETIME
    - `dispatched_at` DATETIME
    - `eta_date` TEXT NOT NULL
    - `eta_time` TEXT
    - `target_arrival_at` DATETIME
    - `travel_duration_minutes` INTEGER
    - `route_distance_km` REAL
    - `cooling_type` VARCHAR(80)
    - `cooling_durability_hours` REAL
    - `schedule_notes` TEXT
    - `arrived_at` DATETIME
    - `created_by_user_id` INTEGER NOT NULL REFERENCES `users(id)`
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

18. **`shipment_route_stops`** (Multi-drop route stop sequence for scheduled shipments)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `shipment_id` INTEGER NOT NULL REFERENCES `shipments(id)` ON DELETE CASCADE
    - `stop_order` INTEGER NOT NULL
    - `facility_id` INTEGER REFERENCES `facilities(id)`
    - `requisition_id` INTEGER REFERENCES `requisitions(id)`
    - `stop_name` VARCHAR(150) NOT NULL
    - `stop_address` TEXT
    - `distance_km` REAL NOT NULL DEFAULT 0
    - `eta_minutes_from_start` INTEGER NOT NULL DEFAULT 0
    - `estimated_arrival_at` DATETIME
    - `status` VARCHAR(24) NOT NULL DEFAULT `'terjadwal'`

19. **`shipment_boxes`**
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `shipment_id` INTEGER NOT NULL REFERENCES `shipments(id)` ON DELETE CASCADE
    - `box_id` INTEGER NOT NULL REFERENCES `cold_boxes(id)`
    - `UNIQUE (shipment_id, box_id)`

20. **`bast_records`** (Digital Handover Record with Canvas Signatures)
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
    - `receiver_signature_data` TEXT (Base64 PNG data URI from digital signature canvas)
    - `courier_signature_data` TEXT (Base64 PNG data URI from courier signature canvas)
    - `signed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP

21. **`facility_usage_records`** (Daily Puskesmas immunization administration & wastage logs)
    - `id` INTEGER PRIMARY KEY AUTOINCREMENT
    - `facility_id` INTEGER NOT NULL REFERENCES `facilities(id)`
    - `batch_id` INTEGER NOT NULL REFERENCES `batches(id)`
    - `immunization_date` TEXT NOT NULL (`YYYY-MM-DD`)
    - `administered_doses` INTEGER NOT NULL CHECK(`administered_doses` >= 0)
    - `wasted_doses` INTEGER NOT NULL CHECK(`wasted_doses` >= 0)
    - `wastage_reason` VARCHAR(64) (`'vial_pecah'`, `'sisa_vial_lewat_batas_waktu_vvm_berubah'`, `'suhu_kulkas_puskesmas_drop'`, required iff `wasted_doses > 0`)
    - `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    - `CHECK(administered_doses + wasted_doses > 0)`
    - `UNIQUE(facility_id, batch_id, immunization_date)`

22. **`temperature_logs`** (Immutable per-box time-series)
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

23. **`temperature_alarms`** (Active and historical breach incidents per box)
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

24. **`notifications`** (Targeted per-user alert & workflow feed)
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

#### Flow A: Puskesmas Vaccine Ordering & Daily Usage Tracking (E-Commerce Cart & Wastage)
1. **Catalog Browse (`Puskesmas`)**: Staff sees available vaccine products (`vaccines`) alongside real-time regional warehouse stock availability (`SUM(available_quantity)` in their `facility.default_warehouse_id` where `status = 'tersedia'`), safe temperature info, and unit packaging (`vial` / `dosis`).
2. **Cart & Order Submission**: Staff adds 1..N vaccine lines (multi-item cart) with `physical_stock_doses` and `need_reason`, selects urgency (`Biasa` / `Mendesak`), fills `requester_name`, `requester_phone`, `needed_date`, optional notes, and clicks **"Kirim Pesanan Vaksin"**.
   - Backend creates `requisitions` (`status = 'menunggu_persetujuan'`) + `requisition_items`, and sends `pesanan_baru` notifications to all `dinkes` accounts.
3. **Dinkes Review & Approval (`Admin Dinas Kesehatan`)**:
   - Admin views all pending Puskesmas orders across all regions, adjusts approved quantities if needed, and clicks **"Setujui Pesanan"** (transition: `'disetujui_dinkes'`) or **"Tolak Pesanan"** (with mandatory reason, transition: `'ditolak'`).
   - Backend notifies the requesting `puskesmas` user(s) AND the assigned regional `gudang` staff (`warehouse_id`).
4. **Daily Immunization Usage & Wastage (`Puskesmas`, PBI 16)**:
   - On `Pemakaian & Dosis Rusak` (`#facility-usage`), Puskesmas staff records daily `administered_doses` and `wasted_doses` (with mandatory `wastage_reason` in `'vial_pecah'`, `'sisa_vial_lewat_batas_waktu_vvm_berubah'`, or `'suhu_kulkas_puskesmas_drop'`) per batch/date (`facility_usage_records`).
   - Net available facility stock on `Dashboard Stok` (`#view-stok`) automatically reflects `BAST baik_lengkap` receipts minus recorded `facility_usage_records` and quarantined items.

#### Flow B: Warehouse Receiving (GS1 Scan), FEFO Picking, Multi-Vaccine Box Packing & Fleet Scheduling
1. **Inbound & GS1 Barcode Scanning (`Petugas Gudang`)**:
   - Warehouse staff records inbound batches (`POST /api/batches/inbound`) with optional GS1 barcode scanning (`BarcodeDetector` native / `html5-qrcode` fallback / USB paste) that auto-fills vaccine product, batch code, and expiry date, while validating arrival temperature against vaccine thresholds (`422`) and preventing duplicate codes (`409`).
   - Staff can also pair sensor metadata (`sensor_id`, `battery_pct`, `signal_dbm`) to warehouse `cold_boxes` via `POST /api/cold-boxes/:id/pair-sensor`.
2. **Approved Order Queue & FEFO Allocation (`Petugas Gudang`)**:
   - Warehouse staff sees ONLY `'disetujui_dinkes'` orders assigned to their `warehouse_id` (`region_id`).
   - Backend computes FEFO waterfall strictly ordered by `expiry_date ASC, id ASC` from `batches` where `warehouse_id = user.warehouse_id AND status = 'tersedia' AND available_quantity > 0`.
   - **Rule**: Even if the client submits manual batch selections, the backend validates that no later-expiring available batch is used before an earlier-expiring available batch of the same `vaccine_id` in that warehouse (`HTTP 422 ERR_FEFO_VIOLATION` if violated).
3. **Multi-Vaccine Box Packing & Dispatch (`Petugas Gudang`)**:
   - Staff selects one or more `cold_boxes` belonging to their warehouse (or creates/selects an available `'transit_puskesmas'` box) and packs multiple different vaccines/batches inside one or more cold boxes, with `Ganti Armada` rotation support and strict vaccine temperature-compatibility validation (`422 ERR_INCOMPATIBLE_VACCINE_TEMP`).
   - Backend executes inside an ACID `db.transaction()`: deducts `available_quantity`, inserts `requisition_allocations` and `box_items`, sets `cold_boxes.min_safe_temp_c` / `max_safe_temp_c`, creates `shipments` (`status = 'dalam_perjalanan'`) + `shipment_boxes`, updates `cold_boxes.custody_type = 'in_transit'`, and notifies `dinkes` + destination `puskesmas`.
4. **Multi-Drop Fleet Scheduling (`Admin Dinas Kesehatan`, PBI 13)**:
   - Admin can schedule or update fleet routes (`POST /api/shipments/schedule`, `PATCH /api/shipments/:id/schedule`) selecting from `fleet_vehicles`, defining ordered `shipment_route_stops`, calculating distance/duration vs `cooling_durability_hours`, and printing `Surat Tugas`. Transitioning a scheduled shipment to `'dalam_perjalanan'` is guarded until at least one cold box is packed.

#### Flow C: Jawa Timur Map Tracking, Digital Handover (BAST) & Quarantine Resolution
1. **Live Map, Timeline & Delayed Status (`Status Pengiriman`, PBI 14)**:
   - Users track shipments within their scope on an interactive **Jawa Timur SVG map** with regional hubs (`Surabaya`, `Malang`, `Jember`), zoom controls, status filters, and persistent milestone stepper (`siap_kirim` → `dalam_perjalanan` → `terlambat` → `tiba` → `diterima_bast` / `terkarantina`).
   - Authorized dispatchers/`dinkes` can mark delays (`Tandai Terlambat`), revert to smooth transit (`Kembali Lancar`), or contact driver metadata (`Hubungi Pengantar`).
2. **Digital Handover (BAST, PBI 15)**:
   - When shipment status is `'dalam_perjalanan'`, `'terlambat'`, or `'tiba'`, receiving staff inspects the arrived box(es), enters arrival temperature check, condition (`Baik & Lengkap` / `Suhu Bermasalah` / `Jumlah Kurang`), and draws **dual digital signatures** (`receiver_signature_data` & `courier_signature_data`), then clicks **"Konfirmasi Terima & Cetak Bukti"**.
   - On multi-drop routes (`shipment_route_stops`), continuation stops (`titik ke-2+`) render a read-only BAST guard where appropriate, while final handover records `bast_records`, marks `shipments.status = 'diterima_bast'`, unpacks `box_items` (`status = 'diterima'`), and triggers `window.print()` via `bastPrint.js`.
   - If condition is `'suhu_bermasalah'`, backend automatically triggers quarantine (`temperature_alarms`) and offers 1-click **"Ajukan Pengiriman Pengganti"** (`replacement_for_order_id`).
3. **Quarantine Resolution (`PBI 10`)**:
   - Quarantined boxes/batches can be resolved via `POST /api/cold-boxes/:id/release-quarantine` (`restore_items` once box temperature is back in safe range, or `dispose_items`) and `POST /api/batches/:id/resolve-quarantine` (`restore` or `dispose`).

#### Flow D: Admin Dinkes Procurement PO -> Manufacturer Fulfillment -> Capacity-Checked Warehouse Receiving
1. **PO Creation with Demand Summary (`Admin Dinas Kesehatan`, PBI 17)**:
   - Admin inspects aggregated facility demand (`GET /api/purchase-orders/demand-summary`), selects target `manufacturer_id`, target regional `warehouse_id`, `target_fulfillment_date`, and 1..N vaccine SKUs + quantities, then clicks **"Kirim Pesanan ke Pabrik"**.
   - Backend creates `purchase_orders` (`status = 'menunggu_konfirmasi'`, `demand_summary_json`) + `purchase_order_items` and notifies the target `produsen` account(s) ONLY, with printable PO (`poPrint.js`).
2. **PO Validation (`Produsen Vaksin`)**:
   - Manufacturer sees ONLY POs where `manufacturer_id = user.manufacturer_id`, and clicks **"Terima Pesanan"** (sets `estimated_ready_date`, transitions to `'diproses_pabrik'`) or **"Tolak Pesanan"** (mandatory reason).
3. **Manufacturer Packing, Capacity Check & Dispatch Notice (`Produsen Vaksin`, PBI 18)**:
   - Manufacturer creates batch codes + expiry dates, packs vaccines into `'transit_pabrik'` `cold_boxes`, enters `delivery_note_number` (`SJ-...`) + courier info + `eta_date` + `eta_time`, and clicks **"Kirim Barang & Surat Jalan"**.
   - Backend enforces target warehouse cold-room remaining capacity via `capacityService.js` (`HTTP 422` if `totalDispatchDoses > remaining_capacity_doses`), creates `shipments` (`pabrik_ke_gudang`), updates `purchase_orders.status = 'dalam_perjalanan'`, notifies `dinkes` + target `gudang`, and renders printable `Surat Jalan` (`suratJalanPrint.js`).
4. **Warehouse Receiving (`Petugas Gudang`)**:
   - Target `warehouse_id` staff sees an incoming capacity readiness banner (`gudangIncomingCapacityBanner`), verifies arrival temperature (`receivePurchaseOrder`), assigns `storage_location`, and inserts verified `batches` + `bast_records`.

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
| `GET /api/auth/regions` | Public | None | — | `200` list of regions for registration |
| `GET /api/auth/me` | Any authenticated | Own `req.user.id` | — | `200` fresh DB user profile |
| `GET /api/master/catalog` | Any authenticated | Global read-only master data | — | `200` `{ regions, warehouses, facilities, manufacturers, vaccines, fleets, warehouse_stock }` |
| `GET /api/overview` | `dinkes` ONLY | Global | — | `200` provincial summary, warehouse capacity metrics & boxes |
| `GET /api/stock-dashboard` | `dinkes`, `gudang`, `puskesmas` | `gudang`: own `warehouse_id`; `puskesmas`: own `facility_id` | `?location_type=warehouse\|facility&location_id=` | `200` 5-category stock counts, antigen breakdown & net facility batches |
| `GET /api/users` | `dinkes` | Global | `?status=pending\|approved\|rejected` | `200` user list with region/entity names |
| `PATCH /api/users/:id/approval` | `dinkes` | Global (cannot reject/deactivate self -> `422`) | `{ status: 'approved'\|'rejected', region_id, warehouse_id, facility_id, manufacturer_id }` | `200` updated user + `syncUserStream` |
| `GET /api/batches` | `dinkes`, `gudang` | `dinkes`: all or `?warehouse_id`; `gudang`: forced `WHERE warehouse_id = req.user.warehouse_id` | `?status=&vaccine_id=&search=` | `200` FEFO-sorted (`expiry_date ASC`) batches + totals |
| `GET /api/batches/:id` | `dinkes`, `gudang` | `gudang`: `batch.warehouse_id === req.user.warehouse_id` (`403` otherwise) | — | `200` batch details |
| `POST /api/batches/inbound` | `dinkes`, `gudang` | `gudang`: forced `warehouse_id = req.user.warehouse_id`; `dinkes`: must pass valid `warehouse_id` | `{ batch_code, vaccine_id, manufacturer_id, warehouse_id, quantity, expiry_date, arrival_temp_c, storage_location }` | `201` created batch (`409` duplicate, `422` temp out of vaccine range) |
| `POST /api/batches/:id/resolve-quarantine` | `dinkes`, `gudang` | `gudang`: `batch.warehouse_id === req.user.warehouse_id` | `{ action: 'restore'\|'dispose', notes? }` | `200` restores or disposes quarantined batch |
| `GET /api/cold-boxes` | `dinkes`, `gudang`, `puskesmas`, `produsen` | `dinkes`: global; `gudang`: `warehouse_id` or `region_id`; `puskesmas`: boxes on active shipments for `facility_id`; `produsen`: `manufacturer_id` | `?status=&box_category=` | `200` boxes with nested `items[]`, effective min/max temp, active alarm, sensor info |
| `GET /api/cold-boxes/sensors/available` | `gudang` ONLY | Global sensor catalog excluding already-paired `sensor_id`s | — | `200` available simulated sensors |
| `GET /api/cold-boxes/:id` | All 4 roles | Same ownership check -> `403` on mismatch | — | `200` box detail, `items[]`, recent `temperature_logs[]`, `alarms[]` |
| `POST /api/cold-boxes` | `dinkes`, `gudang`, `produsen` | Scoped to user's `warehouse_id` or `manufacturer_id` | `{ box_code, label, box_category, warehouse_id?, manufacturer_id? }` | `201` new cold box |
| `POST /api/cold-boxes/:id/pair-sensor` | `gudang` ONLY | Own warehouse box not currently in transit | `{ sensor_id }` | `200` pairs `sensor_id`, `battery_pct`, `signal_dbm`, `paired_at` |
| `POST /api/cold-boxes/:id/pack` | `dinkes`, `gudang`, `produsen` | Must own box & source batches (`403` if cross-warehouse/manufacturer) | `{ items: [{ batch_id, quantity_doses }] }` | `200` updated box with recalculated `min_safe_temp_c`/`max_safe_temp_c` (`422` if incompatible or quarantined) |
| `POST /api/cold-boxes/:id/release-quarantine` | `dinkes`, `gudang` | `gudang`: `box.warehouse_id === req.user.warehouse_id` | `{ action: 'restore_items'\|'dispose_items', notes? }` | `200` resolves box quarantine (`422` if restoring while temp still out of range) |
| `GET /api/requisitions` | `dinkes`, `gudang`, `puskesmas` | `dinkes`: global; `gudang`: `warehouse_id = req.user.warehouse_id` & status != `menunggu_persetujuan`; `puskesmas`: `facility_id = req.user.facility_id` | `?status=&region_id=` | `200` orders with `items[]` & shipment summary |
| `GET /api/requisitions/:id` | `dinkes`, `gudang`, `puskesmas` | Strict scope check (`403` on mismatch) | — | `200` requisition details |
| `POST /api/requisitions` | `puskesmas`, `dinkes` | `puskesmas`: forced `facility_id = req.user.facility_id` | `{ urgency, notes, requester_name?, requester_phone?, needed_date?, items: [{ vaccine_id, requested_doses, physical_stock_doses?, need_reason? }], replacement_for_order_id? }` | `201` created order + notifies all `dinkes` |
| `PATCH /api/requisitions/:id/review` | `dinkes` ONLY | Global | `{ decision: 'approve'\|'reject', approved_items?: [{ item_id, approved_doses }], rejection_reason? }` | `200` updated order + notifies `puskesmas` & `gudang` |
| `POST /api/requisitions/:id/fefo-preview` | `dinkes`, `gudang` | `gudang`: must match `requisition.warehouse_id` | — | `200` FEFO waterfall allocation plan (`422` if insufficient non-quarantined stock) |
| `POST /api/requisitions/:id/pack-and-dispatch` | `dinkes`, `gudang` | `gudang`: must match `requisition.warehouse_id` & boxes | `{ box_allocations: [{ box_id, items: [{ requisition_item_id, batch_id, quantity_doses }] }], courier_name, vehicle_plate, driver_phone, delivery_note_number, eta_date }` | `201` atomic FEFO deduction + multi-vaccine box packing + shipment creation (`422` on FEFO violation, quarantined batch, or incompatible box temp) |
| `GET /api/purchase-orders` | `dinkes`, `produsen`, `gudang` | `dinkes`: global; `produsen`: `manufacturer_id = req.user.manufacturer_id`; `gudang`: `target_warehouse_id = req.user.warehouse_id` | `?status=` | `200` PO list with `items[]` & `target_warehouse_capacity` |
| `GET /api/purchase-orders/demand-summary` | `dinkes` ONLY | Global | — | `200` aggregated regional vaccine demand & stock gap summary |
| `GET /api/purchase-orders/:id` | `dinkes`, `produsen`, `gudang` | Strict entity scope (`403` on mismatch) | — | `200` PO detail |
| `POST /api/purchase-orders` | `dinkes` ONLY | Global | `{ manufacturer_id, target_warehouse_id, target_fulfillment_date?, demand_summary_json?, notes, items: [{ vaccine_id, requested_doses }] }` | `201` created PO + notifies target `produsen` |
| `PATCH /api/purchase-orders/:id/validate` | `produsen` ONLY | `po.manufacturer_id === req.user.manufacturer_id` | `{ decision: 'accept'\|'reject', estimated_ready_date?, rejection_reason? }` | `200` updated PO + notifies `dinkes` |
| `POST /api/purchase-orders/:id/dispatch` | `produsen` ONLY | `po.manufacturer_id === req.user.manufacturer_id` | `{ box_id, box_label?, delivery_note_number, courier_name, vehicle_plate, driver_phone, eta_date, eta_time?, items: [{ vaccine_id, batch_code, expiry_date, quantity_doses }] }` | `201` creates packed transit box + shipment (`pabrik_ke_gudang`), checks warehouse capacity (`422`), notifies `dinkes` & target `gudang` |
| `POST /api/purchase-orders/:id/receive` | `gudang`, `dinkes` | `gudang`: `po.target_warehouse_id === req.user.warehouse_id` | `{ arrival_temp_c, storage_location, condition_status, notes }` | `201` creates warehouse `batches` (or quarantines on temp breach) + BAST |
| `GET /api/shipments` | All 4 roles | Strict entity scope per role (`403` on `/:id` mismatch) | `?status=&shipment_type=` | `200` shipments with `boxes[]`, `items[]`, `route_stops[]`, and `bast` |
| `GET /api/shipments/:id` | All 4 roles | Strict entity scope per role (`403` on mismatch) | — | `200` shipment detail |
| `POST /api/shipments/schedule` | `dinkes` ONLY | Global | `{ warehouse_id, fleet_vehicle_id, requisition_id?, stops: [...], departure_at, eta_date, ... }` | `201` creates scheduled shipment (`siap_kirim`) + `shipment_route_stops` |
| `PATCH /api/shipments/:id/schedule` | `dinkes` ONLY | Global | Updated fleet/route/schedule payload | `200` updates shipment schedule & stops |
| `PATCH /api/shipments/:id/status` | `dinkes`, `gudang`, `produsen` | Owning dispatcher or `dinkes` | `{ status: 'dalam_perjalanan'\|'terlambat'\|'tiba' }` | `200` updated shipment (`422` if no boxes packed yet) + notifies destination |
| `POST /api/shipments/:id/bast` | `puskesmas`, `gudang`, `dinkes` | `puskesmas` for `gudang_ke_puskesmas` matching `facility_id`; `gudang` for `pabrik_ke_gudang` matching `warehouse_id` | `{ receiver_name, condition_status, arrival_temp_c, notes, receiver_signature_data?, courier_signature_data? }` | `201` immutable BAST record + closes shipment/order |
| `GET /api/facility-usage` | `puskesmas` ONLY | `facility_id = req.user.facility_id` | `?date=` | `200` daily immunization usage & wastage records + available facility batches |
| `POST /api/facility-usage` | `puskesmas` ONLY | `facility_id = req.user.facility_id` | `{ batch_id, immunization_date, administered_doses, wasted_doses, wastage_reason? }` | `201` upserts daily usage record (`422` if exceeds net available facility stock or missing reason) |
| `GET /api/temperature-logs` | All 4 roles | Filtered by role's accessible `box_id`s | `?box_id=&breach_only=true&limit=100` | `200` chronological readings |
| `GET /api/alarms` | All 4 roles | `dinkes`: all; `gudang`: `warehouse_id`/`region_id`; `puskesmas`: `facility_id`; `produsen`: `manufacturer_id` | `?status=aktif\|diketahui\|dikarantina` | `200` alarms with box & vaccine snapshot |
| `PATCH /api/alarms/:id/acknowledge` | All 4 roles | Must have scope over `alarm` (`403` otherwise) | `{ note? }` | `200` updates alarm status `'diketahui'` |
| `PATCH /api/alarms/:id/mitigate` | `dinkes`, `gudang` | Must have scope over `alarm` (`403` otherwise) | `{ resolution_action, resolution_notes }` | `200` records mitigation action |
| `POST /api/alarms/:id/quarantine` | `dinkes`, `gudang`, `puskesmas` | Must have scope over `alarm` (`403` otherwise) | `{ cause, exposure_duration_text, resolution_notes }` | `200` atomically quarantines box, all active `box_items`, and linked `batches`/shipment (`403` if out of scope) |
| `POST /api/alarms/simulate-excursion` | `dinkes`, `gudang` | Scoped to accessible box | `{ box_id, temperature_c, note? }` | `200` records excursion via simulator pipeline |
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
| **Menu: Ringkasan Wilayah** (`overview`) | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
| **Menu: Dashboard Stok** (`view-stok`) | **Visible** (all warehouses & facilities) | **Visible** (own warehouse) | **Visible** (own facility net stock) | **OMITTED** |
| **Menu: Pemakaian & Dosis Rusak** (`facility-usage`) | **OMITTED** | **OMITTED** | **Visible** (own facility) | **OMITTED** |
| **Menu: Pantau Suhu Kotak** (`temperature`) | **Visible** (all boxes) | **Visible** (own warehouse/shipments) | **Visible** (inbound boxes only) | **Visible** (own factory shipments) |
| **Menu: Stok & Kemas Kotak** (`inventory`) | **Visible** (all warehouses) | **Visible** (own warehouse — Home) | **OMITTED** | **OMITTED** |
| **Menu: Pesan Vaksin** (`order`) | **OMITTED** (views via Persetujuan) | **OMITTED** | **Visible** (own facility — Home) | **OMITTED** |
| **Menu: Persetujuan Pesanan** (`approvals`) | **Visible** (Home / Primary) | **OMITTED** | **OMITTED** | **OMITTED** |
| **Menu: Pesanan ke Pabrik** (`procurement`) | **Visible** (create & monitor factory orders) | **Visible** (receive incoming factory orders & capacity banner) | **OMITTED** | **Visible** (own factory orders — Home) |
| **Menu: Status Pengiriman** (`shipments`) | **Visible** (incl. fleet schedule & Surat Tugas) | **Visible** (own outbound/inbound) | **Visible** (own inbound + BAST) | **Visible** (own outbound to warehouse) |
| **Menu: Kelola Akun Pengguna** (`users`) | **Visible** | **OMITTED** | **OMITTED** | **OMITTED** |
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

## 6. As-Built Audit Resolution & PBI 1–18 Traceability Matrix (R5)

Seluruh 16 temuan audit prototipe historis (`B-01` s.d. `B-16`: simulator terpisah `:5174`, skema 24 tabel relasional, isolasi IDOR server-side, pensiun role `kurir`, penghapusan auth bypass klien, JSON `400` handler, validasi FEFO `422`, pelarangan batch fiktif karantina, DOM omission 4 role, kontrol UI dinamis, hidrasi API 100%, toast/search/favicon, katalog vaksin kanonikal, AudioContext singleton + SSE, serta responsivitas & zero-jargon) **telah diselesaikan sepenuhnya** pada branch `main`.

### Riwayat Penyelesaian Sprint 1–3 (`As-Built`)
- **Sprint 1 (`26 Okt – 9 Nov 2026`, `Done`)**: PBI 1 (`PPLBC-3`), PBI 2 (`PPLBC-9`), PBI 3 (`PPLBC-10`), PBI 5 (`PPLBC-12`), PBI 7 (`PPLBC-14`), PBI 11 (`PPLBC-18`), PBI 12 (`PPLBC-19`).
- **Sprint 2 (`10 – 24 Nov 2026`, `Done`)**: PBI 4 (`PPLBC-11`), PBI 6 (`PPLBC-13`), PBI 8 (`PPLBC-15`), PBI 9 (`PPLBC-16`), PBI 10 (`PPLBC-17`), PBI 14 (`PPLBC-21`), PBI 17 (`PPLBC-24`).
- **Sprint 3 (`25 Nov – 7 Des 2026`, `Done` pada merge `b3693db`)**: PBI 13 (`PPLBC-20`), PBI 15 (`PPLBC-22`), PBI 16 (`PPLBC-23`), PBI 18 (`PPLBC-25`).

### Matriks Keterlacakan PBI 1–18 (Jira `PPLBC` ↔ Website `main`)

| PBI | Jira Key | PIC | Status | Modul Backend & DB Utama | Modul Frontend / Simulator Utama |
|---|---|---|---|---|---|
| **PBI 1** | `PPLBC-3` | Galih | `Done` | `authController.js`, `authMiddleware.js`, `users`, `roles` | `frontend/js/views/auth.js`, `state.js` |
| **PBI 2** | `PPLBC-9` | Hanafi | `Done` | `roleGuard.js`, `scopeService.js`, `userController.js` | `frontend/js/views/users.js`, `state.js` |
| **PBI 3** | `PPLBC-10` | Aron | `Done` | `batchController.js` (`createInboundBatch`), `batches` | `frontend/js/views/inventory.js` |
| **PBI 4** | `PPLBC-11` | Galih | `Done` | `requisitionController.js` (`fefoPreview`, `packAndDispatch`), `boxService.js`, `requisition_allocations` | `frontend/js/views/inventory.js` |
| **PBI 5** | `PPLBC-12` | Dania | `Done` | `batchController.js`, `vaccines` | `frontend/js/views/inventory.js` (`parseGs1VaccineBarcode`, `/vendor/html5-qrcode.min.js`) |
| **PBI 6** | `PPLBC-13` | Dania | `Done` | `masterController.js` (`getStockDashboard`) | `frontend/js/views/stockDashboard.js` (`#view-stok`) |
| **PBI 7** | `PPLBC-14` | Zafir | `Done` | `coldBoxController.js` (`pairSensor`, `getAvailableSensors`, `packColdBox`), `cold_boxes`, `box_items` | `frontend/js/views/inventory.js`, `simulator/` |
| **PBI 8** | `PPLBC-15` | Ardian | `Done` | `telemetryController.js`, `simulatorController.js`, `sseHub.js`, `temperature_logs` | `frontend/js/views/temperatureMonitor.js`, `simulator/js/simulator.js` |
| **PBI 9** | `PPLBC-16` | Zafir | `Done` | `simulatorController.js`, `notificationService.js`, `temperature_alarms`, `notifications` | `frontend/js/components/alarmBanner.js`, `audio.js`, `notifications.js`, `toast.js` |
| **PBI 10** | `PPLBC-17` | Maulana | `Done` | `telemetryController.js` (`quarantineAlarm`, `mitigateAlarm`), `coldBoxController.js` (`releaseBoxQuarantine`), `batchController.js` (`resolveBatchQuarantine`) | `frontend/js/components/quarantineModal.js`, `inventory.js` |
| **PBI 11** | `PPLBC-18` | Ardian | `Done` | `requisitionController.js` (`createRequisition`), `requisitions`, `requisition_items` | `frontend/js/views/orderVaccines.js` |
| **PBI 12** | `PPLBC-19` | Maulana | `Done` | `requisitionController.js` (`reviewRequisition`) | `frontend/js/views/approvals.js` |
| **PBI 13** | `PPLBC-20` | Maulana | `Done` | `shipmentController.js` (`scheduleShipment`, `updateShipmentSchedule`), `fleet_vehicles`, `shipment_route_stops` | `frontend/js/components/shipmentScheduleModal.js`, `shipments.js` |
| **PBI 14** | `PPLBC-21` | Aron | `Done` | `shipmentController.js` (`getShipments`, `updateShipmentStatus`), `shipments` | `frontend/js/views/shipments.js` (Peta Jawa Timur, linimasa, status `terlambat`) |
| **PBI 15** | `PPLBC-22` | Zafir | `Done` | `shipmentController.js` (`createBast`), `bast_records` | `frontend/js/views/shipments.js`, `frontend/js/components/bastPrint.js` |
| **PBI 16** | `PPLBC-23` | Dania | `Done` | `facilityUsageController.js`, `facility_usage_records` | `frontend/js/views/facilityUsage.js` (`#facility-usage`) |
| **PBI 17** | `PPLBC-24` | Hanafi | `Done` | `purchaseOrderController.js` (`getDemandSummary`, `createPurchaseOrder`, `validatePurchaseOrder`), `purchase_orders` | `frontend/js/views/procurement.js`, `frontend/js/components/poPrint.js` |
| **PBI 18** | `PPLBC-25` | Hanafi | `Done` | `purchaseOrderController.js` (`dispatchPurchaseOrder`, `receivePurchaseOrder`), `capacityService.js` | `frontend/js/views/procurement.js`, `frontend/js/components/suratJalanPrint.js` |

---

## 7. Verification & Regression Test Suite

Seluruh verifikasi otomatis berikut dijalankan terhadap codebase produksi (`package.json`):

1. **Automated Backend & Isolation Test Suite (`npm run test:api`)**:
   - Memverifikasi malformed JSON (`400 ERR_INVALID_JSON`), pensiun role `kurir`, matriks isolasi IDOR lintas `gudang`/`puskesmas`/`produsen` (`403`), kompatibilitas suhu multi-vaksin cold box (`422`), aturan FEFO (`422`), karantina atomik, serta jadwal rute & kapasitas gudang.
2. **End-to-End Multi-Port Simulator & 4-Alarm Verification (`npm run test:e2e`)**:
   - Menjalankan Backend (`3000`), Main Frontend (`5173`), dan Simulator (`5174`) serta memverifikasi 4 perilaku alarm real-time (banner, audio singleton, histori DB, notifikasi terarah bebas bocor lintas wilayah).
3. **UI Visibility, Clickability, Responsive & Zero-Jargon Audit (`npm run test:ui`)**:
   - Memverifikasi DOM omission untuk semua 4 role, zero horizontal overflow di `768x900` & `1280x800`, serta nol kemunculan istilah terlarang pada Section 5.3 (`BANNED_JARGON_REGEXES` di `tests/ui_audit_responsive_jargon.test.js`).
4. **Domain & Lifecycle Checks**:
   - `npm run test:shutdown`: graceful shutdown `npm run dev:all`.
   - `node test_pbi3_inbound.js` & `node test_pbi14_gps.js`: regresi penerimaan inbound gudang, peta Jawa Timur, linimasa pengiriman, dan status `terlambat`.
   - `node .agents/scripts/check_memory_budget.mjs`: validasi integritas memori dan governance `.agents/`.

5. **Automated Test PBI 8 (`npm run test:pbi8`, file `tests/pbi8_telemetry_alarm.test.js`)**:
   - Memverifikasi pencatatan suhu simulator, pembentukan alarm, persistensi log, dan notifikasi terarah tanpa kebocoran lintas wilayah.
6. **Automated Test PBI 11 (`npm run test:pbi11`, file `tests/pbi11_requisition.test.js`)**:
   - Memverifikasi pengajuan requisition Puskesmas, validasi data, hak akses, serta alur persetujuan Dinkes.

Semua suite di atas dijalankan secara terintegrasi melalui `npm test`. GitHub Actions menjalankan test PBI 8 dan PBI 11 sebagai job terpisah pada setiap push dan pull request dengan Node.js 22.
