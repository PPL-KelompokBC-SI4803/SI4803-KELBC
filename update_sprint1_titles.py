import json
import base64
import urllib.request
import urllib.error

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

# Exactly the 7 items from user's table
ITEMS = [
    {
        "key": "PPLBC-3",
        "no": 1,
        "name": "KADEK GALIH MAHOTAMA",
        "nickname": "Galih (PM)",
        "role": "Project Manager & Fullstack",
        "task": "PBI 1 (Manajemen Akses & Login)",
        "summary": "PBI 1 (Manajemen Akses & Login)",
        "story": "Sebagai pengguna sistem (Dinkes, Gudang, Puskesmas, Produsen), saya ingin masuk aplikasi sesuai kredensial & peran agar dapat mengakses modul kerja sesuai wewenang.",
        "ac": "1. Login form terenkripsi bcrypt & session token JWT valid.\n2. Redireksi dashboard otomatis sesuai hak role.\n3. Proteksi route middleware & mekanisme logout aman."
    },
    {
        "key": "PPLBC-9",
        "no": 2,
        "name": "MUHAMMAD SALADIN HANAFI",
        "nickname": "Hanafi",
        "role": "Backend & Security Lead",
        "task": "PBI 2 (RBAC Permission Matrix)",
        "summary": "PBI 2 (RBAC Permission Matrix)",
        "story": "Sebagai Administrator Sistem, saya ingin mengelola hak akses dan konfigurasi peran secara dinamis (RBAC matrix) agar batasan wewenang pengguna di tiap wilayah kerja terkontrol.",
        "ac": "1. Antarmuka matriks permission (CRUD) per role.\n2. Data isolation per wilayah gudang & puskesmas.\n3. Perubahan hak akses terefleksi otomatis tanpa restart server."
    },
    {
        "key": "PPLBC-18",
        "no": 3,
        "name": "ARDIAN NUGROHO JATI",
        "nickname": "Ardian",
        "role": "Frontend & Faskes Integration",
        "task": "PBI 11 (Permohonan Pasokan Faskes)",
        "summary": "PBI 11 (Permohonan Pasokan Faskes)",
        "story": "Sebagai Petugas Puskesmas/Klinik, saya ingin mengajukan formulir permohonan pasokan vaksin secara online agar stok imunisasi faskes tetap aman dan tepat waktu.",
        "ac": "1. Form mencakup jenis vaksin, kuota dosis, tanggal butuh, & justifikasi.\n2. Validasi input cegah permohonan nol atau melebihi limit faskes.\n3. Status permohonan otomatis 'Menunggu Review Dinkes'."
    },
    {
        "key": "PPLBC-19",
        "no": 4,
        "name": "MUHAMMAD MAULANA",
        "nickname": "Maulana",
        "role": "Business Logic & Dinkes Flow",
        "task": "PBI 12 (Approval Kuota Alokasi Dinkes)",
        "summary": "PBI 12 (Approval Kuota Alokasi Dinkes)",
        "story": "Sebagai Admin Dinkes/Pusat, saya ingin meninjau dan menyetujui kuota alokasi vaksin regional agar distribusi stok antar-wilayah tetap proporsional dan terencana.",
        "ac": "1. Dashboard Dinkes menampilkan feed permohonan faskes terpusat.\n2. Aksi Approve / Reject (dengan catatan) / Sesuaikan Kuota.\n3. Trigger status real-time ke akun puskesmas terkait."
    },
    {
        "key": "PPLBC-10",
        "no": 5,
        "name": "ARON ERNESTO SALOMO SIREGAR",
        "nickname": "Aron",
        "role": "Database & Warehouse Logistics",
        "task": "PBI 3 (Pencatatan Inbound Gudang)",
        "summary": "PBI 3 (Pencatatan Inbound Gudang)",
        "story": "Sebagai Pengelola Gudang Farmasi, saya ingin mencatat penerimaan batch vaksin baru (inbound) agar data inventaris, nomor batch, dan masa kedaluwarsa tercatat akurat di sistem.",
        "ac": "1. Form catat nomor batch/lot, pabrik produsen, expired date, & suhu tiba.\n2. Stok fisik otomatis bertambah pada master inventory gudang.\n3. Riwayat tercatat pada log audit penerimaan barang masuk."
    },
    {
        "key": "PPLBC-12",
        "no": 6,
        "name": "DANIA SYAHLA WAHYUDI",
        "nickname": "Dania",
        "role": "UI/UX & Mobile / Web Scanner",
        "task": "PBI 5 (Scan Barcode Kemasan Vaksin)",
        "summary": "PBI 5 (Scan Barcode Kemasan Vaksin)",
        "story": "Sebagai Pengelola Gudang atau Petugas Puskesmas, saya ingin memindai barcode kemasan vaksin agar validasi penerimaan dan pengeluaran barang fisik berlangsung cepat dan bebas typo.",
        "ac": "1. Input barcode kamera/scanner membaca format GS1 / standard vaksin.\n2. Autofill otomatis lot number & deskripsi vaksin saat scan sukses.\n3. Notifikasi visual jika barcode tidak terdaftar atau rusak."
    },
    {
        "key": "PPLBC-14",
        "no": 7,
        "name": "AUFAA ZHAFIR WICAKSANA",
        "nickname": "Zafir",
        "role": "IoT & Hardware Integration",
        "task": "PBI 7 (Pairing Sensor Telemetri)",
        "summary": "PBI 7 (Pairing Sensor Telemetri)",
        "story": "Sebagai Pengelola Gudang Farmasi, saya ingin menghubungkan (pairing) ID sensor IoT dengan thermo-box pengiriman agar histori telemetri suhu terikat langsung dengan muatan vaksin.",
        "ac": "1. Antarmuka pairing mendeteksi ID sensor aktif (BLE / Telemetri).\n2. Binding ID sensor dengan ID thermo-box & kode batch muatan.\n3. Status sensor berubah menjadi 'Active Tracking' dengan suhu baseline."
    }
]

print("=== UPDATING 7 SPRINT 1 TICKETS TO EXACT SPECIFICATION ===")
for item in ITEMS:
    desc_text = (
        f"*Tugas Sprint 1:* {item['task']}\n"
        f"*Penanggung Jawab:* {item['name']} ({item['nickname']})\n"
        f"*Peran Tim PPL:* {item['role']}\n\n"
        f"*User Story:*\n{item['story']}\n\n"
        f"*Acceptance Criteria:*\n{item['ac']}"
    )
    body = {
        "fields": {
            "summary": item["summary"],
            "description": desc_text
        }
    }
    api_request(f"rest/api/2/issue/{item['key']}", method="PUT", body=body)
    print(f"  [UPDATED] {item['key']} -> {item['summary']} | {item['nickname']} ({item['role']})")

print("All 7 Sprint 1 tickets updated successfully!")
