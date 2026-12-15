import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from copy import copy

EXCEL_PATH = 'Product Backlog.xlsx'
SHEET_SPRINT_2 = 'Sprint 2'
FONT_JAKARTA = 'Plus Jakarta Sans'
FONT_ARIAL = 'Arial'
ALIGN_CENTER = 'center'
FILL_SOLID = 'solid'
BORDER_COLOR = 'E2E8F0'
COLOR_WHITE = 'FFFFFF'
STATUS_TODO = 'To Do'
HEALTH_READY = '🟢 Ready'
EPIC_INVENTORY = 'Manajemen Stok dan Inventaris'
EPIC_COLD_CHAIN = 'Pemantauan Suhu & IoT (Cold Chain)'

wb = openpyxl.load_workbook(EXCEL_PATH)
ws_bc = wb['B-C']
ws_bc.cell(38, 6).value = '=SUM(F20:F37)'
ws_bc.cell(40, 6).value = '=IF(F38<F39,"KURANG","OK")'

# Remove existing Sprint 2 sheet if any
if SHEET_SPRINT_2 in wb.sheetnames:
    del wb[SHEET_SPRINT_2]

ws_s1 = wb['Sprint 1']
ws_s2 = wb.create_sheet(SHEET_SPRINT_2)

# Copy column dimensions
for col in ['A','B','C','D','E','F','G','H','I','J','K','L','M','N']:
    if col in ws_s1.column_dimensions:
        ws_s2.column_dimensions[col].width = ws_s1.column_dimensions[col].width

thin_border = Border(
    left=Side(style='thin', color=BORDER_COLOR),
    right=Side(style='thin', color=BORDER_COLOR),
    top=Side(style='thin', color=BORDER_COLOR),
    bottom=Side(style='thin', color=BORDER_COLOR)
)

header_fill = PatternFill(start_color='0D9488', end_color='0D9488', fill_type=FILL_SOLID)
table_a_fill = PatternFill(start_color='115E59', end_color='115E59', fill_type=FILL_SOLID)
table_b_fill = PatternFill(start_color='0F766E', end_color='0F766E', fill_type=FILL_SOLID)
sum_fill = PatternFill(start_color='E0F2FE', end_color='E0F2FE', fill_type=FILL_SOLID)
white_fill = PatternFill(start_color=COLOR_WHITE, end_color=COLOR_WHITE, fill_type=FILL_SOLID)
alt_fill = PatternFill(start_color='F8FAFC', end_color='F8FAFC', fill_type=FILL_SOLID)
todo_fill = PatternFill(start_color='F1F5F9', end_color='F1F5F9', fill_type=FILL_SOLID)
ready_fill = PatternFill(start_color='DCFCE7', end_color='DCFCE7', fill_type=FILL_SOLID)

center_align = Alignment(horizontal=ALIGN_CENTER, vertical=ALIGN_CENTER)

# Title rows
ws_s2.merge_cells('B2:L2')
ws_s2.merge_cells('B3:L3')

cell_b2 = ws_s2['B2']
cell_b2.value = 'SPRINT 2 BACKLOG & WORKLOAD TRACKING'
cell_b2.font = Font(name=FONT_JAKARTA, size=14, bold=True, color=COLOR_WHITE)
cell_b2.fill = header_fill
cell_b2.alignment = center_align

cell_b3 = ws_s2['B3']
cell_b3.value = 'Sistem Informasi Manajemen Logistik & Rantai Pendingin (Cold Chain) Vaksin | Kelompok B-C'
cell_b3.font = Font(name=FONT_JAKARTA, size=10, bold=False, color=COLOR_WHITE)
cell_b3.fill = header_fill
cell_b3.alignment = center_align

# Meta info
meta_rows = [
    (5, 'Nama Sprint', 'Sprint 2: FEFO Outbound, IoT Telemetry Breach, Fleet GPS & Producer PO', 'Durasi Sprint', '2 Minggu (10 Hari Kerja Efektif)'),
    (6, 'Sprint Goal', 'Mewujudkan rantai distribusi aktif: pengeluaran FEFO gudang, pemantauan grafik & alarm batas aman suhu (+2°C s.d +8°C), laporan karantina insiden, pelacakan live GPS armada kurir, serta agregasi PO produsen farmasi.', 'Status Sprint', 'READY / TO DO (Next Sprint)'),
    (7, 'Target Velocity', '204.0 Jam (7 PBI Prioritas Terdistribusi Merata ke 7 Anggota)', 'Integrasi Jira', 'Ready (Tiket PPLBC-4, 8, 9, 6, 10, 14, 17 Siap Dikerjakan)')
]

for r, label1, val1, label2, val2 in meta_rows:
    ws_s2.cell(r, 2).value = label1
    ws_s2.cell(r, 2).font = Font(name=FONT_JAKARTA, size=9, bold=True)
    ws_s2.cell(r, 3).value = val1
    ws_s2.cell(r, 3).font = Font(name=FONT_JAKARTA, size=9, bold=False)
    ws_s2.merge_cells(start_row=r, start_column=3, end_row=r, end_column=7)

    ws_s2.cell(r, 8).value = label2
    ws_s2.cell(r, 8).font = Font(name=FONT_JAKARTA, size=9, bold=True)
    ws_s2.cell(r, 9).value = val2
    ws_s2.cell(r, 9).font = Font(name=FONT_JAKARTA, size=9, bold=False)
    ws_s2.merge_cells(start_row=r, start_column=9, end_row=r, end_column=12)

# Section A
ws_s2.cell(10, 2).value = 'A. DAFTAR TUGAS SPRINT 2 (SPRINT BACKLOG ITEMS - TERURUT BY PRIORITY)'
ws_s2.cell(10, 2).font = Font(name=FONT_JAKARTA, size=11, bold=True)

headers_a = [
    'No', 'PBI Ref', 'Jira Key', 'Epic', 'User Story / Sprint Deliverables',
    'Acceptance Criteria (Definition of Done)', 'Priority', 'Est (Hours)', 'PIC (Assignee)',
    'Status', 'Progress', 'Catatan PM / Blocker'
]

for idx, h in enumerate(headers_a, start=2):
    cell = ws_s2.cell(11, idx)
    cell.value = h
    cell.font = Font(name=FONT_JAKARTA, size=10, bold=True, color=COLOR_WHITE)
    cell.fill = table_a_fill
    cell.alignment = Alignment(horizontal=ALIGN_CENTER, vertical=ALIGN_CENTER, wrap_text=True)

# 7 Items sorted strictly by Priority
items_a = [
    (
        'S2-01', 'PBI 4', 'PPLBC-4', EPIC_INVENTORY,
        'Sebagai Pengelola Gudang Farmasi, saya ingin mencatat pengeluaran stok vaksin (outbound) berbasis urutan FEFO agar vaksin dengan masa simpan paling dekat dialokasikan lebih dahulu.',
        '1. Modal alokasi pengeluaran outbound otomatis mengurutkan batch ready berdasarkan tanggal kedaluwarsa terdekat (FEFO).\n2. Sistem merekomendasikan nomor batch prioritas pertama & pemecahan multi-batch jika alokasi dosis besar.\n3. Validasi otomatis memblokir alokasi batch terkarantina & stok fisik gudang terpotong real-time.',
        4, 32, 'Galih', STATUS_TODO, '0%', 'Algoritma FEFO & Eksekusi Outbound Gudang'
    ),
    (
        'S2-02', 'PBI 8', 'PPLBC-8', EPIC_COLD_CHAIN,
        'Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin memantau grafik suhu thermo-box secara real-time agar stabilitas rentang aman (+2°C hingga +8°C) dapat terus dipastikan selama perjalanan.',
        '1. Visualisasi grafik telemetri time-series interaktif (Chart.js / SVG) dengan safe zone hijau (+2.0°C s.d +8.0°C).\n2. Indikator ambang batas kritis atas (+8.0°C) dan bawah (+2.0°C) dengan garis penanda batas horizontal.\n3. Update grafik telemetri dinamis per stream data sensor thermo-box selama transit pengiriman.',
        5, 40, 'Ardian', STATUS_TODO, '0%', 'Grafik Suhu Real-Time & Stream Telemetri'
    ),
    (
        'S2-03', 'PBI 9', 'PPLBC-9', EPIC_COLD_CHAIN,
        'Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin menerima notifikasi alarm otomatis saat suhu keluar dari batas aman agar langkah mitigasi darurat dapat segera dilakukan.',
        '1. Trigger banner alarm seketika & visual pulsing saat suhu melampaui > +8°C atau anjlok < +2°C.\n2. Pencatatan durasi insiden deviasi suhu (excursion timer) dan akumulasi deviasi derajat Celcius.\n3. Emergency Drawer terintegrasi untuk tindakan mitigasi darurat (penggantian ice-pack / redirect rute).',
        7, 24, 'Zafir', STATUS_TODO, '0%', 'Sistem Trigger Alarm Suhu & Emergency Drawer'
    ),
    (
        'S2-04', 'PBI 6', 'PPLBC-6', EPIC_INVENTORY,
        'Sebagai Pengelola Gudang dan Petugas Puskesmas, saya ingin melihat ringkasan visual dan grafik kondisi stok harian agar ketersediaan serta status kelayakan vaksin di fasilitas terpantau jelas.',
        '1. Kartu metrik ringkasan (Total Dosis Aman, Stok Kritis Menipis, Mendekati ED < 30 Hari, dan Terkarantina).\n2. Grafik batang/donat proporsi ketersediaan stok vaksin per kategori antigen di fasilitas.\n3. Filter visual inventaris berdasarkan lokasi fasilitas kerja (Gudang Regional vs Puskesmas).',
        10, 24, 'Dania', STATUS_TODO, '0%', 'Dashboard Visual Kondisi Stok & Analytic Cards'
    ),
    (
        'S2-05', 'PBI 10', 'PPLBC-10', EPIC_COLD_CHAIN,
        'Sebagai Petugas Puskesmas atau Pengelola Gudang, saya ingin melaporkan insiden kerusakan suhu dan mengunci batch menjadi terkarantina agar vaksin yang rusak tidak terdistribusi atau digunakan.',
        '1. Form pelaporan insiden suhu (penyebab, suhu ekstrem tercatat, durasi paparan, bukti foto/catatan lapangan).\n2. Tombol aksi Lock Batch yang seketika mengubah status inventaris batch menjadi "Terkarantina" (Quarantined).\n3. Pemblokiran otomatis seluruh transaksi pemakaian/distribusi atas batch yang sedang terkarantina.',
        11, 20, 'Maulana', STATUS_TODO, '0%', 'Laporan Insiden Suhu & Lock Karantina Batch'
    ),
    (
        'S2-06', 'PBI 14', 'PPLBC-14', 'Manajemen Permintaan & Distribusi',
        'Sebagai Admin Dinkes, Pengelola Gudang, dan Kurir Logistik, saya ingin melacak posisi koordinat GPS armada secara real-time pada peta interaktif dan menyediakan portal driver untuk pembaruan status perjalanan.',
        '1. Tampilan peta live tracking (Leaflet / OpenStreetMap / Vector Map) dengan pin lokasi GPS armada logistik bergerak.\n2. Portal antarmuka khusus Driver/Kurir: tombol update status ("Menuju Lokasi", "Tiba di Tujuan") & simulasikan koordinat GPS.\n3. Panel status info armada: nomor pelat, identitas kurir, thermo-box terikat, dan estimasi waktu tiba (ETA).',
        14, 40, 'Aron', STATUS_TODO, '0%', 'Peta GPS Armada Real-Time & Portal Driver/Kurir'
    ),
    (
        'S2-07', 'PBI 17', 'PPLBC-17', 'Manajemen Pengadaan & Distribusi',
        'Sebagai Produsen Farmasi, saya ingin menerima notifikasi email resmi berisi rekapitulasi agregasi kebutuhan vaksin dari Dinkes beserta tautan konfirmasi pesanan agar saya dapat memvalidasi permintaan dan menjadwalkan produksi batch vaksin sesuai kuota wilayah.',
        '1. Agregasi otomatis permohonan pasokan dari seluruh faskes Dinkes menjadi satu Purchase Order (PO) Produsen.\n2. Notifikasi email resmi / portal inbox produsen berisi nomor PO resmi dan rincian alokasi kuota per wilayah.\n3. Antarmuka portal produsen dengan aksi "Konfirmasi & Jadwalkan Produksi" yang memperbarui status PO real-time.',
        17, 24, 'Hanafi', STATUS_TODO, '0%', 'Agregasi Rekap PO & Notifikasi Portal Produsen'
    )
]

for row_idx, item in enumerate(items_a, start=12):
    fill = white_fill if row_idx % 2 == 0 else alt_fill
    ws_s2.row_dimensions[row_idx].height = 45
    for col_idx, val in enumerate(item, start=2):
        cell = ws_s2.cell(row_idx, col_idx)
        cell.value = val
        cell.fill = fill
        cell.border = thin_border

        # Alignment & font customization
        if col_idx in (2, 3, 9, 10): # No, PBI Ref, Est, PIC
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=True)
            cell.alignment = center_align
        elif col_idx == 4: # Jira Key
            cell.font = Font(name=FONT_ARIAL, size=10, bold=True)
            cell.alignment = center_align
        elif col_idx in (5, 6, 7, 13): # Epic, Story, AC, Notes
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=False)
            cell.alignment = Alignment(horizontal='left', vertical=ALIGN_CENTER, wrap_text=True)
        elif col_idx in (8, 12): # Priority, Progress
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=False)
            cell.alignment = center_align
        elif col_idx == 11: # Status
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=True)
            cell.fill = todo_fill
            cell.alignment = center_align

# Total row Table A
ws_s2.cell(19, 6).value = 'TOTAL JAM SPRINT 2'
ws_s2.cell(19, 6).font = Font(name=FONT_JAKARTA, size=9, bold=True)
ws_s2.cell(19, 6).alignment = Alignment(horizontal='right', vertical=ALIGN_CENTER)

cell_sum_a = ws_s2.cell(19, 9)
cell_sum_a.value = '=SUM(I12:I18)'
cell_sum_a.font = Font(name=FONT_JAKARTA, size=9, bold=True)
cell_sum_a.fill = sum_fill
cell_sum_a.alignment = center_align
cell_sum_a.border = thin_border

# Section B
ws_s2.cell(21, 2).value = 'B. DASHBOARD MONITORING KERJA ANGGOTA TIM SPRINT 2 (UNTUK PM)'
ws_s2.cell(21, 2).font = Font(name=FONT_JAKARTA, size=11, bold=True)

headers_b = [
    'No', 'Nama Lengkap', 'Nama Panggilan', 'Peran Tim PPL', 'Tugas PBI Sprint 2',
    'Est Jam', 'Target Output Sprint 2', 'Status Kerja', 'Health Tracker'
]

for idx, h in enumerate(headers_b, start=2):
    cell = ws_s2.cell(22, idx)
    cell.value = h
    cell.font = Font(name=FONT_JAKARTA, size=10, bold=True, color=COLOR_WHITE)
    cell.fill = table_b_fill
    cell.alignment = center_align

items_b = [
    (1, 'KADEK GALIH MAHOTAMA', 'Galih (PM)', 'Project Manager & Fullstack', 'PBI 4 (Pengeluaran Stok FEFO)', 32, 'Algoritma FEFO, Dialog Outbound, & Validasi Karantina', STATUS_TODO, HEALTH_READY),
    (2, 'ARDIAN NUGROHO JATI', 'Ardian', 'Frontend & Telemetry Stream', 'PBI 8 (Grafik Suhu Real-Time)', 40, 'Visualisasi Grafik Suhu Time-Series & Ambang Batas Aman', STATUS_TODO, HEALTH_READY),
    (3, 'AUFAA ZHAFIR WICAKSANA', 'Zafir', 'IoT & Hardware Integration', 'PBI 9 (Alarm Otomatis Pelanggaran Suhu)', 24, 'Alarm Breach Otomatis & Emergency Action Drawer', STATUS_TODO, HEALTH_READY),
    (4, 'DANIA SYAHLA WAHYUDI', 'Dania', 'UI/UX & Inventory Visuals', 'PBI 6 (Ringkasan Visual Kondisi Stok)', 24, 'Kartu Metrik Stok Harian & Grafik Proporsi Antigen', STATUS_TODO, HEALTH_READY),
    (5, 'MUHAMMAD MAULANA', 'Maulana', 'Business Logic & Quality Control', 'PBI 10 (Insiden Suhu & Lock Karantina)', 20, 'Form Laporan Insiden & Mekanisme Karantina Batch', STATUS_TODO, HEALTH_READY),
    (6, 'ARON ERNESTO SALOMO SIREGAR', 'Aron', 'Database, GIS & Fleet Logistics', 'PBI 14 (Pelacakan GPS Armada & Portal Kurir)', 40, 'Peta Interaktif GPS & Portal Khusus Kurir/Driver', STATUS_TODO, HEALTH_READY),
    (7, 'MUHAMMAD SALADIN HANAFI', 'Hanafi', 'Backend & Supply Chain Flow', 'PBI 17 (Rekap Agregasi & Portal Produsen)', 24, 'Agregasi Kebutuhan Dinkes & Konfirmasi PO Produsen', STATUS_TODO, HEALTH_READY)
]

for row_idx, item in enumerate(items_b, start=23):
    fill = white_fill if row_idx % 2 == 0 else alt_fill
    ws_s2.row_dimensions[row_idx].height = 24
    for col_idx, val in enumerate(item, start=2):
        cell = ws_s2.cell(row_idx, col_idx)
        cell.value = val
        cell.fill = fill
        cell.border = thin_border

        if col_idx in (2, 4, 7):
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=True)
            cell.alignment = center_align
        elif col_idx in (3, 5, 6, 8):
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=False)
            cell.alignment = Alignment(horizontal='left', vertical=ALIGN_CENTER)
        elif col_idx == 9:
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=False)
            cell.alignment = center_align
        elif col_idx == 10:
            cell.font = Font(name=FONT_JAKARTA, size=9, bold=True)
            cell.fill = ready_fill
            cell.alignment = center_align

# Total row Table B
ws_s2.cell(30, 6).value = 'TOTAL JAM KERJA SPRINT 2'
ws_s2.cell(30, 6).font = Font(name=FONT_JAKARTA, size=9, bold=True)
ws_s2.cell(30, 6).alignment = Alignment(horizontal='right', vertical=ALIGN_CENTER)

cell_sum_b = ws_s2.cell(30, 7)
cell_sum_b.value = '=SUM(G23:G29)'
cell_sum_b.font = Font(name=FONT_JAKARTA, size=9, bold=True)
cell_sum_b.fill = sum_fill
cell_sum_b.alignment = center_align
cell_sum_b.border = thin_border

wb.save(EXCEL_PATH)
print(f'{EXCEL_PATH} updated successfully with Sheet {SHEET_SPRINT_2} and Role 5 in B-C!')
