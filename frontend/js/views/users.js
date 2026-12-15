import { apiRequest } from '../api.js';
import { state } from '../state.js';
import { escapeHtml, ROLE_LABELS, formatDateTimeId } from '../copy.js';
import { openModal, closeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';

let activeUsersTab = 'pending';
let activeRegionFilter = 'all';

const ROLE_AUTHORITY_SUMMARY = [
  {
    roleLabel: 'Admin Dinas Kesehatan',
    regionScope: 'Seluruh Provinsi Jawa Timur (Lintas Wilayah)',
    menus: 'Persetujuan Pesanan, Ringkasan Wilayah, Stok & Kemas Kotak, Pesanan ke Pabrik, Pantau Suhu Kotak, Status Pengiriman, Kelola Akun Pengguna',
    actions: 'Menyetujui atau menolak pesanan Puskesmas, menerbitkan surat pesanan vaksin ke produsen, serta memeriksa dan menyetujui pendaftaran akun petugas baru.'
  },
  {
    roleLabel: 'Petugas Gudang Farmasi',
    regionScope: 'Terbatas pada satu kota/kabupaten dan satu gudang farmasi tempat bertugas',
    menus: 'Stok & Kemas Kotak, Pesanan ke Pabrik, Pantau Suhu Kotak, Status Pengiriman',
    actions: 'Menerima kiriman batch vaksin dari pabrik, mengemas vaksin ke kotak pendingin sesuai urutan kedaluwarsa terdekat, mengirim ke Puskesmas, serta menindaklanjuti peringatan suhu.'
  },
  {
    roleLabel: 'Petugas Puskesmas',
    regionScope: 'Terbatas pada satu kota/kabupaten dan satu Puskesmas tempat bertugas',
    menus: 'Pesan Vaksin, Pantau Suhu Kotak, Status Pengiriman',
    actions: 'Mengajukan pesanan vaksin baru, memantau perjalanan kotak pendingin menuju Puskesmas, serta menandatangani Bukti Serah Terima (BAST) saat kiriman tiba.'
  },
  {
    roleLabel: 'Produsen Vaksin',
    regionScope: 'Terbatas pada perusahaan produsen dan surat pesanan pabrik miliknya sendiri',
    menus: 'Pesanan ke Pabrik, Pantau Suhu Kotak, Status Pengiriman',
    actions: 'Menerima atau menolak surat pesanan dari Dinas Kesehatan, mengemas batch produksi ke kotak transit, dan mengirim vaksin disertai Surat Jalan ke gudang tujuan.'
  }
];

export async function renderUsersView(container) {
  container.innerHTML = '<div class="empty-state">Memuat daftar akun pengguna...</div>';

  try {
    const querySuffix =
      activeRegionFilter !== 'all' ? `?region_id=${encodeURIComponent(activeRegionFilter)}` : '';
    const res = await apiRequest(`/users${querySuffix}`);
    const allUsers = res.data || [];
    const pendingUsers = allUsers.filter((u) => u.status === 'pending');
    const globalPendingCount = res.meta?.pending_count ?? pendingUsers.length;
    const regions = state.catalog.regions || [];
    const q = state.searchQuery.trim().toLowerCase();

    const baseList = activeUsersTab === 'pending' ? pendingUsers : allUsers;
    const filtered = baseList.filter((u) => {
      if (!q) return true;
      return `${u.name} ${u.email} ${u.role_title} ${u.region_name || ''} ${u.requested_facility_note || ''}`
        .toLowerCase()
        .includes(q);
    });

    const statusMap = {
      pending: { label: 'Menunggu Persetujuan', cls: 'badge-warn' },
      approved: { label: 'Aktif', cls: 'badge-safe' },
      rejected: { label: 'Ditolak', cls: 'badge-danger' },
      inactive: { label: 'Nonaktif', cls: 'badge-neutral' }
    };

    const roleTableHtml = `
      <div class="card">
        <h3 class="card-title">Ringkasan Wewenang Peran Pengguna</h3>
        <p class="stat-hint" style="margin-bottom:14px;">
          Daftar batas akses halaman, lingkup wilayah kerja, dan tindakan utama untuk empat peran aktif di VaxChain ID.
        </p>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Peran</th>
                <th>Lingkup Wilayah Kerja</th>
                <th>Menu yang Dapat Diakses</th>
                <th>Tindakan Utama yang Diizinkan</th>
              </tr>
            </thead>
            <tbody>
              ${ROLE_AUTHORITY_SUMMARY.map(
                (item) => `
                <tr>
                  <td><strong>${escapeHtml(item.roleLabel)}</strong></td>
                  <td>${escapeHtml(item.regionScope)}</td>
                  <td>${escapeHtml(item.menus)}</td>
                  <td>${escapeHtml(item.actions)}</td>
                </tr>
              `
              ).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const emptyUsersText = activeRegionFilter !== 'all'
      ? 'Tidak ada data akun pada wilayah kerja dan kategori ini.'
      : 'Tidak ada data akun pada kategori ini.';

    const usersTableHtml = `
      <div class="card">
        ${filtered.length === 0
          ? `<div class="empty-state">${emptyUsersText}</div>`
          : `
            <div class="table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Nama &amp; Email</th>
                    <th>Peran</th>
                    <th>Wilayah &amp; Penempatan</th>
                    <th>Status</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  ${filtered
                    .map((u) => {
                      const st = statusMap[u.status] || { label: u.status, cls: 'badge-neutral' };
                      const entityName =
                        u.warehouse_name ||
                        u.facility_name ||
                        u.manufacturer_name ||
                        u.requested_facility_note ||
                        'Lingkup Provinsi';
                      const isSelf = u.id === state.user?.id;
                      let userActionHtml = '<span class="stat-hint">Akun Anda</span>';
                      if (u.status === 'pending') {
                        userActionHtml = `<button type="button" class="btn btn-primary btn-manage-user" data-user-id="${u.id}">Periksa &amp; Setujui</button>`;
                      } else if (!isSelf) {
                        userActionHtml = `<button type="button" class="btn btn-secondary btn-manage-user" data-user-id="${u.id}">Atur Penempatan / Status</button>`;
                      }
                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(u.name)}</strong>
                            <div class="stat-hint">${escapeHtml(u.email)}</div>
                          </td>
                          <td>${escapeHtml(ROLE_LABELS[u.role] || u.role)}</td>
                          <td>
                            <div><strong>${escapeHtml(entityName)}</strong></div>
                            <div class="stat-hint">${escapeHtml(u.region_name || '-')} • Terdaftar ${formatDateTimeId(u.created_at)}</div>
                          </td>
                          <td><span class="badge ${st.cls}">${st.label}</span></td>
                          <td>
                            <div class="row-actions">
                              ${userActionHtml}
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
        }
      </div>
    `;

    container.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">Kelola Akun Pengguna</h2>
          <p class="section-subtitle">Periksa pendaftaran petugas baru dan tentukan penempatan wilayah serta instansi tugasnya</p>
        </div>
        <div>
          <span class="badge ${globalPendingCount > 0 ? 'badge-warn' : 'badge-safe'}" style="font-size:14px;padding:8px 14px;">
            ${globalPendingCount} Akun Menunggu Persetujuan
          </span>
        </div>
      </div>

      <div class="users-toolbar">
        <div class="tab-strip" style="margin-bottom:0;">
          <button type="button" class="tab-btn ${activeUsersTab === 'pending' ? 'active' : ''}" data-user-tab="pending">
            Menunggu Persetujuan (${pendingUsers.length})
          </button>
          <button type="button" class="tab-btn ${activeUsersTab === 'all' ? 'active' : ''}" data-user-tab="all">
            Semua Akun (${allUsers.length})
          </button>
          <button type="button" class="tab-btn ${activeUsersTab === 'roles' ? 'active' : ''}" data-user-tab="roles">
            Ringkasan Wewenang Peran
          </button>
        </div>

        <div class="users-filter-bar ${activeUsersTab === 'roles' ? 'hidden' : ''}">
          <label for="usersRegionFilter" class="form-label" style="margin-bottom:0;">Wilayah Kerja</label>
          <select id="usersRegionFilter" class="form-control">
            <option value="all" ${activeRegionFilter === 'all' ? 'selected' : ''}>Semua Wilayah Kerja</option>
            ${regions
              .map(
                (reg) => `
                <option value="${reg.id}" ${String(reg.id) === String(activeRegionFilter) ? 'selected' : ''}>
                  ${escapeHtml(reg.region_name)}
                </option>
              `
              )
              .join('')}
          </select>
        </div>
      </div>

      ${activeUsersTab === 'roles' ? roleTableHtml : usersTableHtml}
    `;

    container.querySelectorAll('[data-user-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeUsersTab = btn.dataset.userTab;
        renderUsersView(container);
      });
    });

    const regionSelect = document.getElementById('usersRegionFilter');
    regionSelect?.addEventListener('change', () => {
      activeRegionFilter = regionSelect.value || 'all';
      renderUsersView(container);
    });

    container.querySelectorAll('.btn-manage-user').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = allUsers.find((u) => u.id === Number(btn.dataset.userId));
        if (target) openUserApprovalModal(target, () => renderUsersView(container));
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="inline-alert danger">${escapeHtml(err.message)}</div>`;
  }
}

function openUserApprovalModal(targetUser, refreshFn) {
  const allRegions = state.catalog.regions || [];
  const regions =
    targetUser.role === 'gudang' || targetUser.role === 'puskesmas'
      ? allRegions.filter((r) => r.code !== 'JTM-PROV')
      : allRegions;
  const warehouses = state.catalog.warehouses || [];
  const facilities = state.catalog.facilities || [];
  const manufacturers = state.catalog.manufacturers || [];

  const fallbackRegionId = targetUser.role === 'dinkes' || targetUser.role === 'produsen' ? 1 : (regions[0]?.id || 2);
  const initialRegionId = regions.some((r) => r.id === targetUser.region_id)
    ? targetUser.region_id
    : fallbackRegionId;

  function renderWarehouseOptions(regionId) {
    const matching = warehouses.filter((w) => w.region_id === Number(regionId));
    if (matching.length === 0) {
      return '<option value="">Tidak ada Gudang Farmasi di wilayah ini</option>';
    }
    return matching
      .map(
        (w) =>
          `<option value="${w.id}" ${w.id === targetUser.warehouse_id ? 'selected' : ''}>${escapeHtml(w.name)} (${escapeHtml(w.region_name)})</option>`
      )
      .join('');
  }

  function renderFacilityOptions(regionId) {
    const matching = facilities.filter((f) => f.region_id === Number(regionId));
    if (matching.length === 0) {
      return '<option value="">Tidak ada Puskesmas di wilayah ini</option>';
    }
    return matching
      .map(
        (f) =>
          `<option value="${f.id}" ${f.id === targetUser.facility_id ? 'selected' : ''}>${escapeHtml(f.name)} (${escapeHtml(f.region_name)})</option>`
      )
      .join('');
  }

  openModal({
    title: `Persetujuan Akun: ${targetUser.name}`,
    bodyHtml: `
      <div class="inline-alert info">
        Email: <strong>${escapeHtml(targetUser.email)}</strong><br/>
        Peran Diajukan: <strong>${escapeHtml(ROLE_LABELS[targetUser.role] || targetUser.role)}</strong><br/>
        Catatan Instansi dari Pendaftar: <strong>${escapeHtml(targetUser.requested_facility_note || '-')}</strong>
      </div>

      <div class="form-group">
        <label for="apprRegionSelect" class="form-label">Wilayah Tugas</label>
        <select id="apprRegionSelect" class="form-control">
          ${regions
            .map((r) => `<option value="${r.id}" ${r.id === initialRegionId ? 'selected' : ''}>${escapeHtml(r.region_name)}</option>`)
            .join('')}
        </select>
      </div>

      ${targetUser.role === 'gudang'
        ? `
          <div class="form-group">
            <label for="apprWarehouseSelect" class="form-label">Tetapkan Gudang Farmasi</label>
            <select id="apprWarehouseSelect" class="form-control">
              ${renderWarehouseOptions(initialRegionId)}
            </select>
          </div>
        `
        : ''
      }

      ${targetUser.role === 'puskesmas'
        ? `
          <div class="form-group">
            <label for="apprFacilitySelect" class="form-label">Tetapkan Puskesmas</label>
            <select id="apprFacilitySelect" class="form-control">
              ${renderFacilityOptions(initialRegionId)}
            </select>
          </div>
        `
        : ''
      }

      ${targetUser.role === 'produsen'
        ? `
          <div class="form-group">
            <label for="apprMfgSelect" class="form-label">Tetapkan Perusahaan Produsen Vaksin</label>
            <select id="apprMfgSelect" class="form-control">
              ${manufacturers
                .map((m) => `<option value="${m.id}" ${m.id === targetUser.manufacturer_id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`)
                .join('')}
            </select>
          </div>
        `
        : ''
      }
    `,
    footerHtml: `
      <button type="button" id="apprRejectBtn" class="btn btn-danger">
        ${targetUser.status === 'approved' ? 'Nonaktifkan Akun' : 'Tolak Akun'}
      </button>
      <button type="button" id="apprApproveBtn" class="btn btn-primary">Setujui Akun</button>
    `,
    onMount: () => {
      const regionSel = document.getElementById('apprRegionSelect');
      regionSel?.addEventListener('change', () => {
        const nextReg = Number(regionSel.value);
        const whSel = document.getElementById('apprWarehouseSelect');
        if (whSel) whSel.innerHTML = renderWarehouseOptions(nextReg);
        const facSel = document.getElementById('apprFacilitySelect');
        if (facSel) facSel.innerHTML = renderFacilityOptions(nextReg);
      });

      document.getElementById('apprApproveBtn')?.addEventListener('click', async () => {
        const regionId = Number(document.getElementById('apprRegionSelect')?.value);
        const whEl = document.getElementById('apprWarehouseSelect');
        const facEl = document.getElementById('apprFacilitySelect');
        const mfgEl = document.getElementById('apprMfgSelect');
        const warehouseId = whEl && whEl.value ? Number(whEl.value) : undefined;
        const facilityId = facEl && facEl.value ? Number(facEl.value) : undefined;
        const manufacturerId = mfgEl && mfgEl.value ? Number(mfgEl.value) : undefined;
        if (targetUser.role === 'gudang' && !warehouseId) {
          showToast('Penempatan Tidak Lengkap', 'Pilih Gudang Farmasi yang sesuai wilayah tugas.', 'peringatan');
          return;
        }
        if (targetUser.role === 'puskesmas' && !facilityId) {
          showToast('Penempatan Tidak Lengkap', 'Pilih Puskesmas yang sesuai wilayah tugas.', 'peringatan');
          return;
        }

        const btn = document.getElementById('apprApproveBtn');
        btn.disabled = true;
        try {
          const res = await apiRequest(`/users/${targetUser.id}/approval`, {
            method: 'PATCH',
            body: JSON.stringify({
              status: 'approved',
              region_id: regionId,
              warehouse_id: warehouseId,
              facility_id: facilityId,
              manufacturer_id: manufacturerId
            })
          });
          closeModal();
          showToast('Akun Disetujui', res.message, 'sukses');
          refreshFn();
        } catch (err) {
          showToast('Gagal Menyetujui Akun', err.message, 'bahaya');
          btn.disabled = false;
        }
      });

      document.getElementById('apprRejectBtn')?.addEventListener('click', async () => {
        const nextRejectStatus = targetUser.status === 'approved' ? 'inactive' : 'rejected';
        try {
          const res = await apiRequest(`/users/${targetUser.id}/approval`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextRejectStatus })
          });
          closeModal();
          showToast(
            nextRejectStatus === 'inactive' ? 'Akun Dinonaktifkan' : 'Akun Ditolak',
            res.message,
            'peringatan'
          );
          refreshFn();
        } catch (err) {
          showToast('Gagal Memperbarui Status Akun', err.message, 'bahaya');
        }
      });
    }
  });
}
