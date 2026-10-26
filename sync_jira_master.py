import json
import base64
import urllib.request
import urllib.error
import openpyxl

# 1. Load Credentials
with open(r'C:\Users\galih\.gemini\config\mcp_config.json') as f:
    cfg = json.load(f)

jira_env = cfg['mcpServers']['jira']['env']
base_url = jira_env['JIRA_BASE_URL'].rstrip('/')
email = jira_env['JIRA_EMAIL']
token = jira_env['JIRA_API_TOKEN']

raw_auth = f"{email}:{token}".encode("utf-8")
encoded = base64.b64encode(raw_auth).decode("utf-8")
headers = {
    "Authorization": f"Basic {encoded}",
    "Content-Type": "application/json",
    "Accept": "application/json"
}

def api_request(endpoint, method="GET", body=None):
    url = f"{base_url}/{endpoint.lstrip('/')}"
    data = json.dumps(body).encode('utf-8') if body else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            content = resp.read().decode('utf-8')
            return json.loads(content) if content else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode('utf-8')
        print(f"[ERROR] {method} {url} -> {e.code}: {err_body}")
        raise e

# Team Member Account IDs
MEMBERS = {
    "Galih": "712020:ac266ede-bbbc-482a-8762-27952fbbe525",
    "Hanafi": "712020:ce3d5db1-942a-432f-8541-63b9171efd66",
    "Aron": "712020:bcfe5b8d-aead-4670-836c-9a7ff3575c35",
    "Dania": "712020:157275f1-9e15-49a4-b2c4-1070fd702de8",
    "Zafir": "712020:1dabe2c7-cb5d-4272-8c44-3fd65a2ab787",
    "Ardian": "712020:278974b0-9036-4c2c-b1aa-f1d88f0f53e8",
    "Maulana": "712020:932a8e4f-384a-4aab-b250-61d53bbc04e9",
}

# 2. Epics to create or verify
EPICS = {
    "Manajemen Pengguna dan Akses": "PPLBC-2", # Already created
    "Manajemen Stok dan Inventaris": None,
    "Pemantauan Suhu & IoT (Cold Chain)": None,
    "Manajemen Permintaan & Distribusi": None,
    "Pencatatan dan Pelaporan Faskes": None,
    "Manajemen Pengadaan & Distribusi": None,
}

print("=== 1. VERIFYING & CREATING EPICS ===")
for epic_name, existing_key in EPICS.items():
    if existing_key:
        print(f"  [EXISTS] Epic: {epic_name} -> {existing_key}")
        continue
    body = {
        "fields": {
            "project": {"key": "PPLBC"},
            "summary": epic_name,
            "description": f"Epic untuk modul {epic_name} - Sistem Informasi VaxChain ID.",
            "issuetype": {"id": "10015"} # Epic
        }
    }
    res = api_request("rest/api/2/issue", method="POST", body=body)
    EPICS[epic_name] = res["key"]
    print(f"  [CREATED] Epic: {epic_name} -> {res['key']}")

# 3. Master PBIs Data
PBIS = [
    {
        "num": 1,
        "vax_code": "VAX-1",
        "epic": "Manajemen Pengguna dan Akses",
        "summary": "[PBI 1] [VAX-1] Manajemen Pengguna & Akses Multi-Peran",
        "story": "Sebagai pengguna sistem (Dinkes, Gudang, Puskesmas, Produsen), saya ingin masuk aplikasi sesuai kredensial & peran agar dapat mengakses modul kerja sesuai wewenang.",
        "ac": "1. Login form terenkripsi bcrypt & session token JWT valid.\n2. Redireksi dashboard otomatis sesuai hak role.\n3. Proteksi route middleware & mekanisme logout aman.",
        "pic": "Galih",
        "est_hours": 40,
        "story_points": 5,
        "sprint": 7,
        "existing_key": "PPLBC-3",
        "status": "Done"
    },
    {
        "num": 2,
        "vax_code": "VAX-2",
        "epic": "Manajemen Pengguna dan Akses",
        "summary": "[PBI 2] [VAX-2] Pengelolaan Hak Akses Dinamis (RBAC Matrix)",
        "story": "Sebagai Administrator Sistem, saya ingin mengelola hak akses dan konfigurasi peran secara dinamis (RBAC matrix) agar batasan wewenang pengguna di tiap wilayah kerja terkontrol.",
        "ac": "1. Antarmuka matriks permission (CRUD) per role.\n2. Data isolation per wilayah gudang & puskesmas.\n3. Perubahan hak akses terefleksi otomatis tanpa restart server.",
        "pic": "Hanafi",
        "est_hours": 24,
        "story_points": 3,
        "sprint": 7,
        "status": "In Progress"
    },
    {
        "num": 3,
        "vax_code": "VAX-5",
        "epic": "Manajemen Stok dan Inventaris",
        "summary": "[PBI 3] [VAX-5] Pencatatan Penerimaan Batch Vaksin Baru (Inbound) Gudang",
        "story": "Sebagai Pengelola Gudang Farmasi, saya ingin mencatat penerimaan batch vaksin baru (inbound) agar data inventaris, nomor batch, dan masa kedaluwarsa tercatat akurat di sistem.",
        "ac": "1. Form catat nomor batch/lot, pabrik produsen, expired date, & suhu tiba.\n2. Stok fisik otomatis bertambah pada master inventory gudang.\n3. Riwayat tercatat pada log audit penerimaan barang masuk.",
        "pic": "Aron",
        "est_hours": 32,
        "story_points": 5,
        "sprint": 7,
        "status": "To Do"
    },
    {
        "num": 4,
        "vax_code": None,
        "epic": "Manajemen Stok dan Inventaris",
        "summary": "[PBI 4] Pengeluaran Stok Vaksin Outbound Berbasis Algoritma FEFO",
        "story": "Sebagai Pengelola Gudang Farmasi, saya ingin mencatat pengeluaran stok vaksin (outbound) berbasis urutan FEFO agar vaksin dengan masa simpan paling dekat dialokasikan lebih dahulu.",
        "ac": "1. Modal pengeluaran vaksin dengan seleksi jenis vaksin dan kuota dosis.\n2. Algoritma otomatis rekomendasi batch dengan expiry date terdekat.\n3. Pencegahan alokasi dari batch berstatus karantina.\n4. Realtime update tabel inventaris FEFO.",
        "pic": "Galih",
        "est_hours": 32,
        "story_points": 5,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 5,
        "vax_code": "VAX-6",
        "epic": "Manajemen Stok dan Inventaris",
        "summary": "[PBI 5] [VAX-6] Pemindaian Barcode Kemasan Vaksin Cepat & Valid",
        "story": "Sebagai Pengelola Gudang atau Petugas Puskesmas, saya ingin memindai barcode kemasan vaksin agar validasi penerimaan dan pengeluaran barang fisik berlangsung cepat dan bebas typo.",
        "ac": "1. Input barcode kamera/scanner membaca format GS1 / standard vaksin.\n2. Autofill otomatis lot number & deskripsi vaksin saat scan sukses.\n3. Notifikasi visual jika barcode tidak terdaftar atau rusak.",
        "pic": "Dania",
        "est_hours": 24,
        "story_points": 3,
        "sprint": 7,
        "status": "To Do"
    },
    {
        "num": 6,
        "vax_code": None,
        "epic": "Manajemen Stok dan Inventaris",
        "summary": "[PBI 6] Ringkasan Visual & Grafik Kondisi Stok Harian Faskes",
        "story": "Sebagai Pengelola Gudang dan Petugas Puskesmas, saya ingin melihat ringkasan visual dan grafik kondisi stok harian agar ketersediaan serta status kelayakan vaksin di fasilitas terpantau jelas.",
        "ac": "1. Visual chart/grafik stok per jenis vaksin.\n2. Indikator stok aman, batas minimum, dan overstock.\n3. Filter visualisasi per fasilitas faskes & gudang.",
        "pic": "Dania",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 7,
        "vax_code": "VAX-7",
        "epic": "Pemantauan Suhu & IoT (Cold Chain)",
        "summary": "[PBI 7] [VAX-7] Pairing ID Sensor Telemetri IoT dengan Thermo-Box",
        "story": "Sebagai Pengelola Gudang Farmasi, saya ingin menghubungkan (pairing) ID sensor IoT dengan thermo-box pengiriman agar histori telemetri suhu terikat langsung dengan muatan vaksin.",
        "ac": "1. Antarmuka pairing mendeteksi ID sensor aktif (BLE / Telemetri).\n2. Binding ID sensor dengan ID thermo-box & kode batch muatan.\n3. Status sensor berubah menjadi 'Active Tracking' dengan suhu baseline.",
        "pic": "Zafir",
        "est_hours": 24,
        "story_points": 3,
        "sprint": 7,
        "status": "To Do"
    },
    {
        "num": 8,
        "vax_code": None,
        "epic": "Pemantauan Suhu & IoT (Cold Chain)",
        "summary": "[PBI 8] Monitoring Grafik Suhu Real-Time (+2°C s.d +8°C) Thermo-Box",
        "story": "Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin memantau grafik suhu thermo-box secara real-time agar stabilitas rentang aman (+2°C hingga +8°C) dapat terus dipastikan selama perjalanan.",
        "ac": "1. Grafik visual realtime time-series suhu thermo-box.\n2. Garis batas ambang kritis bawah (+2°C) dan atas (+8°C).\n3. Logging interval data logger per 5-15 menit.",
        "pic": "Ardian",
        "est_hours": 40,
        "story_points": 5,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 9,
        "vax_code": None,
        "epic": "Pemantauan Suhu & IoT (Cold Chain)",
        "summary": "[PBI 9] Notifikasi Alarm Otomatis Pelanggaran Batas Suhu Kritis",
        "story": "Sebagai Pengelola Gudang Farmasi dan Admin Dinkes, saya ingin menerima notifikasi alarm otomatis saat suhu keluar dari batas aman agar langkah mitigasi darurat dapat segera dilakukan.",
        "ac": "1. Pemicu alarm visual dan audio saat suhu < +2°C atau > +8°C.\n2. Logging otomatis insiden deviasi suhu ke log cold chain.\n3. Indikator severity level peringatan (Warning vs Critical).",
        "pic": "Zafir",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 10,
        "vax_code": None,
        "epic": "Pemantauan Suhu & IoT (Cold Chain)",
        "summary": "[PBI 10] Pelaporan Insiden Suhu & Penguncian Status Karantina Batch",
        "story": "Sebagai Petugas Puskesmas atau Pengelola Gudang, saya ingin melaporkan insiden kerusakan suhu dan mengunci batch menjadi terkarantina agar vaksin yang rusak tidak terdistribusi atau digunakan.",
        "ac": "1. Formulir pelaporan insiden suhu cold chain dengan bukti log.\n2. Aksi kunci status batch menjadi 'Terkarantina'.\n3. Pemblokiran otomatis batch terkarantina dari alokasi pengeluaran.",
        "pic": "Maulana",
        "est_hours": 20,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 11,
        "vax_code": "VAX-3",
        "epic": "Manajemen Permintaan & Distribusi",
        "summary": "[PBI 11] [VAX-3] Formulir Permohonan Pasokan Vaksin Puskesmas Online",
        "story": "Sebagai Petugas Puskesmas/Klinik, saya ingin mengajukan formulir permohonan pasokan vaksin secara online agar stok imunisasi faskes tetap aman dan tepat waktu.",
        "ac": "1. Form mencakup jenis vaksin, kuota dosis, tanggal butuh, & justifikasi.\n2. Validasi input cegah permohonan nol atau melebihi limit faskes.\n3. Status permohonan otomatis 'Menunggu Review Dinkes'.",
        "pic": "Ardian",
        "est_hours": 32,
        "story_points": 5,
        "sprint": 7,
        "status": "Done"
    },
    {
        "num": 12,
        "vax_code": "VAX-4",
        "epic": "Manajemen Permintaan & Distribusi",
        "summary": "[PBI 12] [VAX-4] Review & Persetujuan Kuota Alokasi Vaksin Regional",
        "story": "Sebagai Admin Dinkes/Pusat, saya ingin meninjau dan menyetujui kuota alokasi vaksin regional agar distribusi stok antar-wilayah tetap proporsional dan terencana.",
        "ac": "1. Dashboard Dinkes menampilkan feed permohonan faskes terpusat.\n2. Aksi Approve / Reject (dengan catatan) / Sesuaikan Kuota.\n3. Trigger status real-time ke akun puskesmas terkait.",
        "pic": "Maulana",
        "est_hours": 24,
        "story_points": 3,
        "sprint": 7,
        "status": "In Progress"
    },
    {
        "num": 13,
        "vax_code": None,
        "epic": "Manajemen Permintaan & Distribusi",
        "summary": "[PBI 13] Penjadwalan Rute Pengiriman Logistik & Penugasan Armada",
        "story": "Sebagai Admin Dinkes/Pusat, saya ingin menyusun jadwal pengiriman, penugasan armada, dan estimasi rute logistik agar vaksin tiba sesuai target waktu sebelum batas ketahanan pendingin habis.",
        "ac": "1. Jadwal dispatch armada logistik cold truck.\n2. Penugasan driver, nomor plat kendaraan, dan estimasi ETA.\n3. Urutan multi-drop point faskes tujuan.",
        "pic": "Maulana",
        "est_hours": 32,
        "story_points": 5,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 14,
        "vax_code": None,
        "epic": "Manajemen Permintaan & Distribusi",
        "summary": "[PBI 14] Pelacakan Posisi GPS Live Armada Logistik pada Peta",
        "story": "Sebagai Admin Dinkes dan Pengelola Gudang, saya ingin melacak posisi koordinat GPS armada logistik secara real-time pada peta agar estimasi waktu tiba dan rute perjalanan terpantau langsung.",
        "ac": "1. Peta interaktif koordinat live armada truk pengiriman.\n2. Informasi status perjalanan (On Route, Arrived, Delayed).\n3. Estimasi sisa waktu perjalanan (ETA) dan suhu box aktif.",
        "pic": "Aron",
        "est_hours": 40,
        "story_points": 5,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 15,
        "vax_code": None,
        "epic": "Manajemen Permintaan & Distribusi",
        "summary": "[PBI 15] Verifikasi Histori Suhu & Tanda Tangan BAST Digital Faskes",
        "story": "Sebagai Petugas Puskesmas/Klinik, saya ingin memverifikasi ringkasan histori suhu perjalanan dan menandatangani BAST digital saat barang tiba agar serah terima fisik vaksin sah dan mutunya terjamin.",
        "ac": "1. Lembar verifikasi histori suhu muatan selama perjalanan.\n2. Canvas tanda tangan digital Berita Acara Serah Terima (BAST).\n3. Penerbitan e-BAST PDF/bukti serah terima dengan stempel waktu.",
        "pic": "Zafir",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 16,
        "vax_code": None,
        "epic": "Pencatatan dan Pelaporan Faskes",
        "summary": "[PBI 16] Pencatatan Pemakaian Harian Vaksin & Sisa Dosis Rusak (Wastage)",
        "story": "Sebagai Petugas Puskesmas/Klinik, saya ingin mencatat jumlah pemakaian vaksin harian dan sisa dosis rusak (wastage) agar data inventaris faskes selalu sinkron dengan kondisi fisik riil di lapangan.",
        "ac": "1. Form input dosis terpakai pada kegiatan imunisasi harian.\n2. Pencatatan dosis rusak/terbuang (wastage rate) beserta alasan.\n3. Perhitungan otomatis sisa stok faskes.",
        "pic": "Dania",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 17,
        "vax_code": None,
        "epic": "Manajemen Pengadaan & Distribusi",
        "summary": "[PBI 17] Notifikasi Rekapitulasi Kebutuhan & Konfirmasi Pesanan Produsen",
        "story": "Sebagai Produsen Farmasi, saya ingin menerima notifikasi email resmi berisi rekapitulasi agregasi kebutuhan vaksin dari Dinkes beserta tautan konfirmasi pesanan agar saya dapat memvalidasi permintaan dan menjadwalkan produksi batch vaksin sesuai kuota wilayah.",
        "ac": "1. Tampilan rekapitulasi purchase order (PO) agregasi kebutuhan vaksin regional.\n2. Aksi konfirmasi penerimaan pesanan oleh Produsen (Bio Farma).\n3. Estimasi kesiapan batch produksi pabrik.",
        "pic": "Hanafi",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    },
    {
        "num": 18,
        "vax_code": None,
        "epic": "Manajemen Pengadaan & Distribusi",
        "summary": "[PBI 18] Konfirmasi Kesiapan Barang & Pengiriman Surat Jalan (Dispatch)",
        "story": "Sebagai Produsen Farmasi, saya ingin mengirimkan notifikasi konfirmasi kesiapan barang dan jadwal rencana pengiriman (dispatch notice/surat jalan) ke titik Gudang Farmasi regional tujuan agar pihak gudang dapat mempersiapkan kapasitas cold storage sebelum vaksin tiba.",
        "ac": "1. Form penerbitan Dispatch Notice / Surat Jalan pengiriman dari pabrik.\n2. Rincian nomor batch, volume muatan, dan estimasi waktu keberangkatan.\n3. Notifikasi kesiapan penerimaan otomatis ke gudang farmasi tujuan.",
        "pic": "Hanafi",
        "est_hours": 24,
        "story_points": 3,
        "sprint": None,
        "status": "To Do"
    }
]

print("\n=== 2. CREATING ALL 18 PBIs ===")
pbi_key_map = {}

for pbi in PBIS:
    num = pbi["num"]
    existing_key = pbi.get("existing_key")
    if existing_key:
        print(f"  [EXISTS] PBI {num}: {existing_key} - {pbi['summary']}")
        pbi_key_map[num] = existing_key
        continue

    epic_key = EPICS[pbi["epic"]]
    pic_account_id = MEMBERS.get(pbi["pic"])

    desc_text = f"{pbi['story']}\n\n*Acceptance Criteria:*\n{pbi['ac']}\n\n*Estimasi:* {pbi['est_hours']} Jam ({pbi['story_points']} Story Points)\n*PIC:* {pbi['pic']}"
    
    fields = {
        "project": {"key": "PPLBC"},
        "summary": pbi["summary"],
        "description": desc_text,
        "issuetype": {"id": "10016"}, # Story
        "parent": {"key": epic_key},
        "customfield_10016": pbi["story_points"]
    }
    if pic_account_id:
        fields["assignee"] = {"accountId": pic_account_id}
    if pbi["sprint"]:
        fields["customfield_10020"] = pbi["sprint"]

    body = {"fields": fields}
    res = api_request("rest/api/2/issue", method="POST", body=body)
    new_key = res["key"]
    pbi_key_map[num] = new_key
    print(f"  [CREATED] PBI {num} -> {new_key}: {pbi['summary']} (Assignee: {pbi['pic']})")

    # Set status transitions
    if pbi["status"] == "Done":
        # Transition to Done (31)
        api_request(f"rest/api/2/issue/{new_key}/transitions", method="POST", body={"transition": {"id": "31"}})
        # Add comment
        api_request(f"rest/api/2/issue/{new_key}/comment", method="POST", body={
            "body": f"Tiket selesai diimplementasikan dan telah diverifikasi 100% pada Google Chrome via CDP. Dimerge ke branch main."
        })
        print(f"    -> Transitioned to Done & verification comment added")
    elif pbi["status"] == "In Progress":
        # Transition to In Progress (21)
        api_request(f"rest/api/2/issue/{new_key}/transitions", method="POST", body={"transition": {"id": "21"}})
        print(f"    -> Transitioned to In Progress")

print("\n=== 3. UPDATING EXCEL 'Product Backlog.xlsx' ===")
wb = openpyxl.load_workbook('Product Backlog.xlsx')

# Update Sheet 'B-C'
ws_bc = wb['B-C']
ws_bc.cell(18, 8, "Jira Key")
for r in range(19, 37):
    pbi_num = ws_bc.cell(r, 2).value
    if pbi_num in pbi_key_map:
        ws_bc.cell(r, 8, pbi_key_map[pbi_num])

# Update Sheet 'Sprint 1'
ws_s1 = wb['Sprint 1']
sprint_pbi_row_map = {
    1: 12, # S1-01 (PBI 1)
    2: 13, # S1-02 (PBI 2)
    11: 14, # S1-03 (PBI 11)
    12: 15, # S1-04 (PBI 12)
    3: 16, # S1-05 (PBI 3)
    5: 17, # S1-06 (PBI 5)
    7: 18, # S1-07 (PBI 7)
}
for pbi_num, row_idx in sprint_pbi_row_map.items():
    if pbi_num in pbi_key_map:
        ws_s1.cell(row_idx, 4, pbi_key_map[pbi_num])
        # Update status in Excel as well
        if pbi_num in [1, 11]:
            ws_s1.cell(row_idx, 11, "Done")
            ws_s1.cell(row_idx, 12, 1.0) # 100%
            ws_s1.cell(row_idx, 13, "Terverifikasi di Chrome CDP & Dimerge ke Main")
        elif pbi_num in [2, 12]:
            ws_s1.cell(row_idx, 11, "In Progress")
            ws_s1.cell(row_idx, 12, 0.5)

wb.save('Product Backlog.xlsx')
print("Product Backlog.xlsx updated successfully!")

# Also write JSON summary mapping
with open('jira_created_tickets.json', 'w') as f:
    json.dump({
        "sprint": {"id": 7, "name": "Sprint 1", "state": "active"},
        "epics": EPICS,
        "tickets": {f"PBI_{k}": v for k, v in pbi_key_map.items()}
    }, f, indent=2)

print("\n=== ALL JIRA TICKETS & SPRINT 1 SYNC COMPLETED SUCCESSFULLY! ===")
