/**
 * VaxChain ID - Auth Module
 * Berfungsi untuk komunikasi REST API login dan manajemen sesi token JWT dengan backend Express port 3000
 */

const VaxChainAuth = (function () {
  function getApiBase() {
    return (window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.API_BASE_URL) || 'http://localhost:3000/api';
  }

  async function apiLogin(identifier, password) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), (window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.TIMEOUT_MS) || 1200);

    try {
      const response = await fetch(`${getApiBase()}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          identifier,
          password
        }),
        signal: controller.signal
      });

      clearTimeout(timeout);
      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data
      };
    } catch (err) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: 0,
        error: err.name === 'AbortError' ? 'Koneksi ke backend timeout' : err.message
      };
    }
  }

  async function apiGetMe(token) {
    if (!token) return null;
    try {
      const response = await fetch(`${getApiBase()}/auth/me`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        return await response.json();
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  async function apiRegister(payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), (window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.TIMEOUT_MS) || 4000);

    try {
      const response = await fetch(`${getApiBase()}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      clearTimeout(timeout);
      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data
      };
    } catch (err) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: 0,
        error: err.name === 'AbortError' ? 'Koneksi ke backend timeout' : err.message
      };
    }
  }

  async function apiGetUsers(token) {
    if (!token) return { ok: false, data: { users: [] } };
    try {
      const response = await fetch(`${getApiBase()}/auth/users`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data
      };
    } catch (err) {
      return { ok: false, status: 0, error: err.message };
    }
  }

  async function apiUpdateUserStatus(userId, status, token) {
    if (!token) return { ok: false };
    try {
      const response = await fetch(`${getApiBase()}/auth/users/${userId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ status })
      });
      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data
      };
    } catch (err) {
      return { ok: false, status: 0, error: err.message };
    }
  }

  return {
    apiLogin,
    apiGetMe,
    apiRegister,
    apiGetUsers,
    apiUpdateUserStatus
  };
})();

if (typeof window !== 'undefined') {
  window.VaxChainAuth = VaxChainAuth;
}
