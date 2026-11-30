import { apiRequest } from '../api.js';
import { saveToken } from '../state.js';
import { unlockAudio } from '../audio.js';
import { escapeHtml } from '../copy.js';

function showAuthAlert(message, type = 'danger') {
  const box = document.getElementById('authAlertBox');
  if (!box) return;
  box.textContent = message;
  box.className = `inline-alert ${type}`;
  box.classList.remove('hidden');
}

function clearAuthAlert() {
  const box = document.getElementById('authAlertBox');
  if (!box) return;
  box.textContent = '';
  box.className = 'inline-alert hidden';
}

export async function loadRegistrationRegions() {
  const select = document.getElementById('regRegion');
  if (!select) return;
  try {
    const res = await apiRequest('/auth/regions', { skipAuth: true });
    const regions = (res.data || []).filter((r) => r.code !== 'JTM-PROV');
    select.innerHTML = regions
      .map((r) => `<option value="${r.id}">${escapeHtml(r.region_name)}</option>`)
      .join('');
    if (regions.length === 0) {
      select.innerHTML = '<option value="2">Kota Surabaya</option>';
    }
  } catch (_) {
    select.innerHTML = `
      <option value="2">Kota Surabaya</option>
      <option value="3">Kota Malang</option>
      <option value="4">Kabupaten Jember</option>
    `;
  }
}

export function initAuthScreen(onLoginSuccess) {
  const tabLoginBtn = document.getElementById('tabLoginBtn');
  const tabRegisterBtn = document.getElementById('tabRegisterBtn');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const togglePassBtn = document.getElementById('toggleLoginPassBtn');
  const passInput = document.getElementById('loginPassword');

  function switchTab(mode) {
    clearAuthAlert();
    if (mode === 'register') {
      tabLoginBtn.classList.remove('active');
      tabRegisterBtn.classList.add('active');
      loginForm.classList.add('hidden');
      registerForm.classList.remove('hidden');
      loadRegistrationRegions();
    } else {
      tabRegisterBtn.classList.remove('active');
      tabLoginBtn.classList.add('active');
      registerForm.classList.add('hidden');
      loginForm.classList.remove('hidden');
    }
  }

  tabLoginBtn?.addEventListener('click', () => switchTab('login'));
  tabRegisterBtn?.addEventListener('click', () => switchTab('register'));

  togglePassBtn?.addEventListener('click', () => {
    if (!passInput) return;
    const isHidden = passInput.type === 'password';
    passInput.type = isHidden ? 'text' : 'password';
    togglePassBtn.textContent = isHidden ? 'Sembunyikan' : 'Lihat Sandi';
  });

  document.querySelectorAll('.demo-fill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idEl = document.getElementById('loginIdentifier');
      const pwEl = document.getElementById('loginPassword');
      if (idEl) idEl.value = btn.dataset.email || '';
      if (pwEl) pwEl.value = 'Password123!';
      clearAuthAlert();
    });
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();
    unlockAudio();

    const identifier = document.getElementById('loginIdentifier')?.value.trim() || '';
    const password = document.getElementById('loginPassword')?.value || '';
    const btn = document.getElementById('loginSubmitBtn');

    if (!identifier || !password) {
      showAuthAlert('Email atau nama pengguna dan kata sandi wajib diisi.', 'danger');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Memeriksa Akun...';
    try {
      const res = await apiRequest('/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ identifier, password })
      });
      saveToken(res.token);
      await onLoginSuccess(res.user);
    } catch (err) {
      showAuthAlert(err.message || 'Gagal masuk ke sistem.', 'danger');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Masuk';
    }
  });

  registerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthAlert();

    const name = document.getElementById('regName')?.value.trim() || '';
    const email = document.getElementById('regEmail')?.value.trim() || '';
    const role = document.getElementById('regRole')?.value || 'puskesmas';
    const regionId = Number(document.getElementById('regRegion')?.value);
    const requestedFacilityNote = document.getElementById('regFacilityNote')?.value.trim() || '';
    const password = document.getElementById('regPassword')?.value || '';
    const confirmPassword = document.getElementById('regConfirmPassword')?.value || '';
    const btn = document.getElementById('registerSubmitBtn');

    btn.disabled = true;
    btn.textContent = 'Mengirim Pendaftaran...';
    try {
      const res = await apiRequest('/auth/register', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          name,
          email,
          role,
          region_id: regionId,
          requested_facility_note: requestedFacilityNote,
          password,
          confirmPassword
        })
      });
      registerForm.reset();
      switchTab('login');
      const idEl = document.getElementById('loginIdentifier');
      if (idEl) idEl.value = email;
      showAuthAlert(res.message, 'sukses');
    } catch (err) {
      showAuthAlert(err.message || 'Pendaftaran akun gagal.', 'danger');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Kirim Pendaftaran Akun';
    }
  });
}
