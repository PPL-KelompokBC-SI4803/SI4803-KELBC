import json
import base64
import urllib.request
import urllib.error

UTF8_ENCODING = "utf-8"
MIME_JSON = "application/json"


def make_sprint1_item(key, no, name, nickname, role, title, story, ac):
    return {
        "key": key,
        "no": no,
        "name": name,
        "nickname": nickname,
        "role": role,
        "task": title,
        "summary": title,
        "story": story,
        "ac": ac,
    }


with open(r'C:\Users\galih\.gemini\config\mcp_config.json') as f:
    cfg = json.load(f)

jira_env = cfg['mcpServers']['jira']['env']
base_url = jira_env['JIRA_BASE_URL'].rstrip('/')
email = jira_env['JIRA_EMAIL']
token = jira_env['JIRA_API_TOKEN']

raw_auth = f"{email}:{token}".encode(UTF8_ENCODING)
encoded = base64.b64encode(raw_auth).decode(UTF8_ENCODING)
headers = {
    "Authorization": f"Basic {encoded}",
    "Content-Type": MIME_JSON,
    "Accept": MIME_JSON
}

def api_request(endpoint, method="GET", body=None):
    url = f"{base_url}/{endpoint.lstrip('/')}"
    data = json.dumps(body).encode(UTF8_ENCODING) if body else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            content = resp.read().decode(UTF8_ENCODING)
            return json.loads(content) if content else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode(UTF8_ENCODING)
        print(f"[ERROR] {method} {url} -> {e.code}: {err_body}")
        raise e

# Exactly the 7 items from user's table
ITEMS = [
    make_sprint1_item(
        "PPLBC-3", 1, "KADEK GALIH MAHOTAMA", "Galih (PM)", "Project Manager & Fullstack",
        "PBI 1 (Manajemen Akses & Login)",
        "Sebagai pengguna sistem (Dinkes, Gudang, Puskesmas, Produsen), saya ingin masuk aplikasi sesuai kredensial & peran agar dapat mengakses modul kerja sesuai wewenang.",
        "1. Login form terenkripsi bcrypt & session token JWT valid.\n2. Redireksi dashboard otomatis sesuai hak role.\n3. Proteksi route middleware & mekanisme logout aman."
    ),
    make_sprint1_item(
        "PPLBC-9", 2, "MUHAMMAD SALADIN HANAFI", "Hanafi", "Backend & Security Lead",
        "PBI 2 (RBAC Permission Matrix)",
        "Sebagai Administrator Sistem, saya ingin mengelola hak akses dan konfigurasi peran secara dinamis (RBAC matrix) agar batasan wewenang pengguna di tiap wilayah kerja terkontrol.",
        "1. Antarmuka matriks permission (CRUD) per role.\n2. Data isolation per wilayah gudang & puskesmas.\n3. Perubahan hak akses terefleksi otomatis tanpa restart server."
    ),
    make_sprint1_item(
        "PPLBC-18", 3, "ARDIAN NUGROHO JATI", "Ardian", "Frontend & Faskes Integration",
        "PBI 11 (Permohonan Pasokan Faskes)",
        "Sebagai Petugas Puskesmas/Klinik, saya ingin mengajukan formulir permohonan pasokan vaksin secara online agar stok imunisasi faskes tetap aman dan tepat waktu.",
        "1. Form mencakup jenis vaksin, kuota dosis, tanggal butuh, & justifikasi.\n2. Validasi input cegah permohonan nol atau melebihi limit faskes.\n3. Status permohonan otomatis 'Menunggu Review Dinkes'."
    ),
    make_sprint1_item(
        "PPLBC-19", 4, "MUHAMMAD MAULANA", "Maulana", "Business Logic & Dinkes Flow",
        "PBI 12 (Approval Kuota Alokasi Dinkes)",
        "Sebagai Admin Dinkes/Pusat, saya ingin meninjau dan menyetujui kuota alokasi vaksin regional agar distribusi stok antar-wilayah tetap proporsional dan terencana.",
        "1. Dashboard Dinkes menampilkan feed permohonan faskes terpusat.\n2. Aksi Approve / Reject (dengan catatan) / Sesuaikan Kuota.\n3. Trigger status real-time ke akun puskesmas terkait."
    ),
    make_sprint1_item(
        "PPLBC-10", 5, "ARON ERNESTO SALOMO SIREGAR", "Aron", "Database & Warehouse Logistics",
        "PBI 3 (Pencatatan Inbound Gudang)",
        "Sebagai Pengelola Gudang Farmasi, saya ingin mencatat penerimaan batch vaksin baru (inbound) agar data inventaris, nomor batch, dan masa kedaluwarsa tercatat akurat di sistem.",
        "1. Form catat nomor batch/lot, pabrik produsen, expired date, & suhu tiba.\n2. Stok fisik otomatis bertambah pada master inventory gudang.\n3. Riwayat tercatat pada log audit penerimaan barang masuk."
    ),
    make_sprint1_item(
        "PPLBC-12", 6, "DANIA SYAHLA WAHYUDI", "Dania", "UI/UX & Mobile / Web Scanner",
        "PBI 5 (Scan Barcode Kemasan Vaksin)",
        "Sebagai Pengelola Gudang atau Petugas Puskesmas, saya ingin memindai barcode kemasan vaksin agar validasi penerimaan dan pengeluaran barang fisik berlangsung cepat dan bebas typo.",
        "1. Input barcode kamera/scanner membaca format GS1 / standard vaksin.\n2. Autofill otomatis lot number & deskripsi vaksin saat scan sukses.\n3. Notifikasi visual jika barcode tidak terdaftar atau rusak."
    ),
    make_sprint1_item(
        "PPLBC-14", 7, "AUFAA ZHAFIR WICAKSANA", "Zafir", "IoT & Hardware Integration",
        "PBI 7 (Pairing Sensor Telemetri)",
        "Sebagai Pengelola Gudang Farmasi, saya ingin menghubungkan (pairing) ID sensor IoT dengan thermo-box pengiriman agar histori telemetri suhu terikat langsung dengan muatan vaksin.",
        "1. Antarmuka pairing mendeteksi ID sensor aktif (BLE / Telemetri).\n2. Binding ID sensor dengan ID thermo-box & kode batch muatan.\n3. Status sensor berubah menjadi 'Active Tracking' dengan suhu baseline."
    ),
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
