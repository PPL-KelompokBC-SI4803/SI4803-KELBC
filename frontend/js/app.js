import { apiRequest, connectSseStream, disconnectSseStream, setUnauthorizedHandler } from './api.js';
import { state, clearSessionState, getRoleMenuConfig } from './state.js';
import { ROLE_LABELS, escapeHtml } from './copy.js';
import { bindGlobalAudioUnlock, syncAlarmSound } from './audio.js';
import { showToast } from './components/toast.js';
import { closeModal } from './components/modal.js';
import {
  loadAlarmsAndSyncBanner,
  setAlarmRefreshCallback
} from './components/alarmBanner.js';
import {
  loadNotifications,
  bindNotificationControls,
  setNotificationNavigateCallback
} from './components/notifications.js';

import { initAuthScreen } from './views/auth.js';
import { renderApprovalsView } from './views/approvals.js';
import { renderOverviewView } from './views/overview.js';
import { renderInventoryView } from './views/inventory.js';
import { renderFacilityUsageView } from './views/facilityUsage.js';
import { renderStokDashboard } from './views/stockDashboard.js';
import { renderOrderVaccinesView, getActiveOrderTab } from './views/orderVaccines.js';
import { renderProcurementView } from './views/procurement.js';
import { renderTemperatureMonitorView } from './views/temperatureMonitor.js';
import { renderShipmentsView } from './views/shipments.js';
import { renderUsersView } from './views/users.js';

let fallbackPollTimerId = null;
const MOBILE_SIDEBAR_QUERY = window.matchMedia('(max-width: 1080px)');

function renderSidebarAndIdentity() {
  const user = state.user;
  if (!user) return;

  const menuConfig = getRoleMenuConfig(user.role);
  const navEl = document.getElementById('sidebarNav');
  if (navEl) {
    navEl.innerHTML = menuConfig.items
      .map(
        (item) => `
        <button
          type="button"
          class="nav-item ${state.activeView === item.id ? 'active' : ''}"
          data-view="${item.id}"
        >
          <span>${escapeHtml(item.label)}</span>
        </button>
      `
      )
      .join('');

    navEl.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigateToView(btn.dataset.view);
        if (isMobileViewport()) closeSidebar();
      });
    });
  }

  const entityLabel =
    user.warehouse_name ||
    user.facility_name ||
    user.manufacturer_name ||
    user.region_name ||
    'Provinsi Jawa Timur';
  const roleLabel = ROLE_LABELS[user.role] || user.role;

  const footerBox = document.getElementById('sidebarRoleSummary');
  if (footerBox) {
    footerBox.innerHTML = `
      <div class="sidebar-role-label">Masuk sebagai:</div>
      <div class="sidebar-role-primary">${escapeHtml(roleLabel)} (${escapeHtml(user.name)})</div>
      <div class="sidebar-role-entity">${escapeHtml(entityLabel)}</div>
    `;
  }
}

export function navigateToView(requestedView) {
  if (!state.user) return;
  const menuConfig = getRoleMenuConfig(state.user.role);
  const allowedIds = menuConfig.items.map((i) => i.id);

  // Strict route guard: redirect unauthorized views straight to role's home view
  const targetView = allowedIds.includes(requestedView) ? requestedView : menuConfig.home;
  state.activeView = targetView;

  const targetHash = `#${targetView}`;
  if (window.location.hash !== targetHash || window.location.pathname !== '/') {
    history.replaceState(null, '', `/${targetHash}`);
  }

  const activeItem = menuConfig.items.find((i) => i.id === targetView);
  const titleEl = document.getElementById('pageTitle');
  if (titleEl && activeItem) {
    titleEl.textContent = activeItem.label;
  }

  renderSidebarAndIdentity();
  renderCurrentView();
}

function renderCurrentView() {
  const container = document.getElementById('viewContainer');
  if (!container || !state.user) return;

  const view = state.activeView;
  if (view === 'approvals') return renderApprovalsView(container);
  if (view === 'overview') return renderOverviewView(container, navigateToView);
  if (view === 'inventory') return renderInventoryView(container);
  if (view === 'facility-usage') return renderFacilityUsageView(container);
  if (view === 'view-stok') return renderStokDashboard(container);
  if (view === 'order') return renderOrderVaccinesView(container);
  if (view === 'procurement') return renderProcurementView(container);
  if (view === 'temperature') return renderTemperatureMonitorView(container);
  if (view === 'shipments') return renderShipmentsView(container);
  if (view === 'users') return renderUsersView(container);
}

function isMobileViewport() {
  return MOBILE_SIDEBAR_QUERY.matches;
}

function syncSidebarAccessibility() {
  const appShell = document.getElementById('appShell');
  const sidebar = document.getElementById('sidebar');
  const toggleBtn = document.getElementById('mobileMenuBtn');
  if (!appShell || !sidebar) return;

  const isExpanded = isMobileViewport()
    ? sidebar.classList.contains('open')
    : !appShell.classList.contains('sidebar-collapsed');

  sidebar.inert = !isExpanded;
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(isExpanded));
    toggleBtn.setAttribute('aria-label', isExpanded ? 'Tutup menu navigasi' : 'Buka menu navigasi');
  }
}

function openSidebar() {
  if (isMobileViewport()) {
    document.getElementById('sidebar')?.classList.add('open');
    document.getElementById('sidebarBackdrop')?.classList.remove('hidden');
  } else {
    document.getElementById('appShell')?.classList.remove('sidebar-collapsed');
  }
  syncSidebarAccessibility();
}

function closeSidebar() {
  if (isMobileViewport()) {
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebarBackdrop')?.classList.add('hidden');
  } else {
    document.getElementById('appShell')?.classList.add('sidebar-collapsed');
  }
  syncSidebarAccessibility();
}

function toggleSidebar() {
  const isExpanded = isMobileViewport()
    ? document.getElementById('sidebar')?.classList.contains('open')
    : !document.getElementById('appShell')?.classList.contains('sidebar-collapsed');

  if (isExpanded) closeSidebar();
  else openSidebar();
}

function resetSidebarState() {
  document.getElementById('appShell')?.classList.remove('sidebar-collapsed');
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebarBackdrop')?.classList.add('hidden');
  syncSidebarAccessibility();
}

function showAppShell() {
  document.getElementById('authScreen')?.classList.add('hidden');
  document.getElementById('appShell')?.classList.remove('hidden');
}

function showAuthScreen() {
  closeModal();
  document.getElementById('notifDropdown')?.classList.add('hidden');
  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput) searchInput.value = '';
  disconnectSseStream();
  if (fallbackPollTimerId) {
    clearInterval(fallbackPollTimerId);
    fallbackPollTimerId = null;
  }
  syncAlarmSound([]);

  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  loginForm?.reset();
  registerForm?.reset();

  const loginIdEl = document.getElementById('loginIdentifier');
  const loginPassEl = document.getElementById('loginPassword');
  const togglePassBtn = document.getElementById('toggleLoginPassBtn');
  const authAlertBox = document.getElementById('authAlertBox');
  if (loginIdEl) loginIdEl.value = '';
  if (loginPassEl) {
    loginPassEl.value = '';
    loginPassEl.type = 'password';
  }
  if (togglePassBtn) togglePassBtn.textContent = 'Lihat Sandi';
  if (authAlertBox) {
    authAlertBox.textContent = '';
    authAlertBox.className = 'inline-alert hidden';
  }
  document.getElementById('tabRegisterBtn')?.classList.remove('active');
  document.getElementById('tabLoginBtn')?.classList.add('active');
  registerForm?.classList.add('hidden');
  loginForm?.classList.remove('hidden');

  const clearIds = [
    'viewContainer',
    'sidebarNav',
    'sidebarRoleSummary',
    'notifListContainer',
    'printBastContainer',
    'printDocumentContainer',
    'toastContainer'
  ];
  for (const elId of clearIds) {
    const el = document.getElementById(elId);
    if (el) {
      el.innerHTML = '';
      el.classList.remove('print-active');
    }
  }
  const bannerEl = document.getElementById('emergencyAlarmBanner');
  if (bannerEl) {
    bannerEl.innerHTML = '';
    bannerEl.classList.add('hidden');
  }
  const unreadEl = document.getElementById('notifUnreadBadge');
  if (unreadEl) {
    unreadEl.textContent = '0';
    unreadEl.classList.add('hidden');
  }
  const titleEl = document.getElementById('pageTitle');
  if (titleEl) titleEl.textContent = 'VaxChain ID';

  resetSidebarState();
  document.getElementById('appShell')?.classList.add('hidden');
  document.getElementById('authScreen')?.classList.remove('hidden');
}

function handleLogout() {
  clearSessionState();
  if (window.location.hash || window.location.pathname !== '/') {
    history.replaceState(null, '', '/');
  }
  showAuthScreen();
}

async function startAuthenticatedSession(user) {
  state.user = user;

  try {
    const catRes = await apiRequest('/master/catalog');
    state.catalog = catRes.data;
  } catch {
    // Pertahankan katalog sebelumnya bila pemuatan katalog gagal sementara
    state.catalog = state.catalog || null;
  }

  const hashView = window.location.hash.replace('#', '').trim();
  const pathView = window.location.pathname.replace(/^\/+/, '').trim();
  const requestedView = hashView || pathView;
  const menuConfig = getRoleMenuConfig(user.role);
  const initialView = menuConfig.items.some((i) => i.id === requestedView) ? requestedView : menuConfig.home;

  showAppShell();
  resetSidebarState();
  navigateToView(initialView);
  await Promise.all([loadAlarmsAndSyncBanner(), loadNotifications()]);

  connectSseStream({
    alarm_triggered: async (payload) => {
      await Promise.all([loadAlarmsAndSyncBanner(), loadNotifications()]);
      if (payload?.box && payload?.alarm) {
        showToast(
          `Bahaya Suhu Kotak ${payload.box.box_code}`,
          `Suhu tercatat ${Number(payload.alarm.extreme_temp_c).toFixed(1)}°C di luar batas aman.`,
          'bahaya'
        );
      }
      if (
        ['temperature', 'overview', 'approvals', 'shipments', 'inventory', 'view-stok'].includes(state.activeView) ||
        (state.activeView === 'order' && getActiveOrderTab() === 'track')
      ) {
        renderCurrentView();
      }
    },
    alarm_updated: async () => {
      await Promise.all([loadAlarmsAndSyncBanner(), loadNotifications()]);
      if (
        ['temperature', 'overview', 'shipments', 'inventory', 'procurement', 'view-stok'].includes(state.activeView) ||
        (state.activeView === 'order' && getActiveOrderTab() === 'track')
      ) {
        renderCurrentView();
      }
    },
    box_temp_updated: async () => {
      await loadAlarmsAndSyncBanner();
      if (
        ['temperature', 'overview', 'shipments', 'inventory', 'view-stok'].includes(state.activeView) ||
        (state.activeView === 'order' && getActiveOrderTab() === 'track')
      ) {
        renderCurrentView();
      }
    },
    notification_created: async (notif) => {
      await loadNotifications();
      if (
        (notif?.category === 'akun_baru' || notif?.reference_type === 'user') &&
        ['users', 'approvals'].includes(state.activeView)
      ) {
        renderCurrentView();
      }
    },
    order_updated: async () => {
      await loadNotifications();
      if (state.activeView === 'order' && getActiveOrderTab() !== 'track') {
        return;
      }
      renderCurrentView();
    }
  });

  if (fallbackPollTimerId) clearInterval(fallbackPollTimerId);
  fallbackPollTimerId = setInterval(() => {
    if (state.token && state.user) {
      loadAlarmsAndSyncBanner();
      loadNotifications();
    }
  }, 5000);
}

async function bootstrap() {
  bindGlobalAudioUnlock();
  bindNotificationControls();
  setUnauthorizedHandler(handleLogout);
  setAlarmRefreshCallback(() => renderCurrentView());
  setNotificationNavigateCallback((viewId) => navigateToView(viewId));

  initAuthScreen(startAuthenticatedSession);

  document.getElementById('logoutBtn')?.addEventListener('click', handleLogout);
  document.getElementById('mobileMenuBtn')?.addEventListener('click', toggleSidebar);
  document.getElementById('sidebarCloseBtn')?.addEventListener('click', closeSidebar);
  document.getElementById('sidebarBackdrop')?.addEventListener('click', closeSidebar);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isMobileViewport() && document.getElementById('sidebar')?.classList.contains('open')) {
      closeSidebar();
      document.getElementById('mobileMenuBtn')?.focus();
    }
  });

  MOBILE_SIDEBAR_QUERY.addEventListener('change', () => {
    if (!isMobileViewport()) {
      document.getElementById('sidebar')?.classList.remove('open');
      document.getElementById('sidebarBackdrop')?.classList.add('hidden');
    }
    syncSidebarAccessibility();
  });

  const searchInput = document.getElementById('globalSearchInput');
  let searchTimer = null;
  searchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderCurrentView(), 180);
  });

  window.addEventListener('hashchange', () => {
    if (!state.user) return;
    const requested = window.location.hash.replace('#', '').trim();
    if (!requested || requested !== state.activeView) {
      navigateToView(requested);
    }
  });

  // Restore session if token exists
  if (state.token) {
    try {
      const meRes = await apiRequest('/auth/me');
      if (meRes.user) {
        await startAuthenticatedSession(meRes.user);
        return;
      }
    } catch {
      // Token sesi tidak valid atau kedaluwarsa; bersihkan sesi dan tampilkan layar masuk
      clearSessionState();
    }
  }
  showAuthScreen();
}

bootstrap();
