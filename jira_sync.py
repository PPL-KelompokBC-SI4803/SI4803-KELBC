"""
Jira Cloud Automation & Sync Tool - VaxChain Project
Digunakan untuk sinkronisasi otomatis Sprint 1 & Product Backlog Item ke Jira Software.

Panduan Pemakaian:
1. Buat API Token gratis di https://id.atlassian.com/manage-profile/security/api-tokens
2. Jalankan:
   py jira_sync.py --url "https://domain-kamu.atlassian.net" --email "email-kamu@gmail.com" --token "ATLASSIAN_API_TOKEN" --project "KEY_PROYEK"
"""

import sys
import os
import argparse
import json
import base64
import urllib.request
import urllib.error
import openpyxl

def get_auth_header(email, token):
    raw_auth = f"{email}:{token}".encode("utf-8")
    encoded = base64.b64encode(raw_auth).decode("utf-8")
    return {"Authorization": f"Basic {encoded}", "Content-Type": "application/json", "Accept": "application/json"}

def test_connection(base_url, headers):
    url = f"{base_url.rstrip('/')}/rest/api/3/myself"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            print(f"[OK] Terhubung ke Jira sebagai: {data.get('displayName')} ({data.get('emailAddress')})")
            return True
    except urllib.error.HTTPError as e:
        print(f"[ERROR] Gagal terhubung: HTTP {e.code} - {e.reason}")
        return False
    except Exception as e:
        print(f"[ERROR] Kesalahan koneksi: {e}")
        return False

def get_project(base_url, headers, project_key):
    url = f"{base_url.rstrip('/')}/rest/api/3/project/{project_key}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except Exception as e:
        print(f"[WARN] Tidak dapat membaca project {project_key}: {e}")
        return None

def create_issue(base_url, headers, project_key, summary, description, priority="High"):
    url = f"{base_url.rstrip('/')}/rest/api/3/issue"
    payload = {
        "fields": {
            "project": {"key": project_key},
            "summary": summary,
            "description": {
                "type": "doc",
                "version": 1,
                "content": [
                    {
                        "type": "paragraph",
                        "content": [{"type": "text", "text": description}]
                    }
                ]
            },
            "issuetype": {"name": "Story"}
        }
    }
    data_bytes = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req) as resp:
            res = json.loads(resp.read().decode('utf-8'))
            print(f"  [+] Berhasil dibuat: {res.get('key')} - {summary[:50]}...")
            return res.get('key')
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode('utf-8')
        print(f"  [-] Gagal membuat '{summary[:30]}': {e.code} - {err_msg}")
        return None

def sync_sprint_1(base_url, headers, project_key):
    excel_path = "Product Backlog.xlsx"
    if not os.path.exists(excel_path):
        print(f"[ERROR] File {excel_path} tidak ditemukan!")
        return
    
    wb = openpyxl.load_workbook(excel_path)
    if 'Sprint 1' not in wb.sheetnames:
        print("[ERROR] Sheet 'Sprint 1' belum ada!")
        return
    
    ws = wb['Sprint 1']
    print(f"\n[INFO] Mulai mengunggah Sprint 1 ke Jira Project: {project_key}")
    
    created_keys = {}
    for r in range(12, 19):
        item_id = ws.cell(r, 2).value      # S1-01
        pbi_ref = ws.cell(r, 3).value      # PBI 1
        summary = f"[{item_id}] {ws.cell(r, 5).value} - {ws.cell(r, 6).value[:60]}..."
        story_desc = f"{ws.cell(r, 6).value}\n\nAcceptance Criteria:\n{ws.cell(r, 7).value}\n\nPIC: {ws.cell(r, 10).value}"
        pic = ws.cell(r, 10).value
        
        key = create_issue(base_url, headers, project_key, summary, story_desc)
        if key:
            ws.cell(r, 4, key) # Update Jira Key in column D
            created_keys[item_id] = key
    
    wb.save(excel_path)
    print(f"[SUKSES] Seluruh item Sprint 1 terdaftar di Jira dan key tersimpan kembali di {excel_path}!")

def main():
    parser = argparse.ArgumentParser(description="VaxChain Jira Sync CLI")
    parser.add_argument("--url", help="Jira base URL (contoh: https://your-team.atlassian.net)")
    parser.add_argument("--email", help="Email Atlassian akun kamu")
    parser.add_argument("--token", help="Atlassian API Token")
    parser.add_argument("--project", default="VAX", help="Jira Project Key (contoh: VAX)")
    parser.add_argument("--sync", action="store_true", help="Sync Sprint 1 items directly into Jira")
    
    args = parser.parse_args()
    
    if not args.url or not args.email or not args.token:
        print("="*65)
        print(" VAXCHAIN JIRA INTEGRATION ASSISTANT")
        print("="*65)
        print("Untuk menghubungkan Jira secara otomatis, siapkan 3 data:")
        print("1. URL Jira Cloud kamu (misal: https://kelompok-tubes.atlassian.net)")
        print("2. Email akun Atlassian kamu")
        print("3. Atlassian API Token (dapat dibuat di: https://id.atlassian.com/manage-profile/security/api-tokens)")
        print("\nContoh Perintah Eksekusi:")
        print('py jira_sync.py --url "https://myteam.atlassian.net" --email "galih@example.com" --token "ATLASSIAN_TOKEN" --project "VAX" --sync')
        print("="*65)
        return

    headers = get_auth_header(args.email, args.token)
    if test_connection(args.url, headers):
        proj = get_project(args.url, headers, args.project)
        if proj:
            print(f"[OK] Ditemukan Project: {proj.get('name')} [{proj.get('key')}]")
            if args.sync:
                sync_sprint_1(args.url, headers, args.project)
        else:
            print(f"[WARN] Project key '{args.project}' tidak ditemukan atau akses terbatas.")

if __name__ == "__main__":
    main()
