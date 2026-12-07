const STORAGE_KEY_TOKEN = 'vaxchain_session_token';

export const state = {
  token: sessionStorage.getItem(STORAGE_KEY_TOKEN) || null,
  user: null,
  catalog: {
    regions: [],
    warehouses: [],
    facilities: [],
    manufacturers: [],
    vaccines: [],
    fleets: [],
    warehouse_stock: []
  },
  activeView: null,
  searchQuery: '',
  cart: [], // [{ vaccine_id, name, requested_doses }]
  cartUrgency: 'biasa',
  cartNotes: '',
  alarms: [],
  notifications: [],
  unreadCount: 0,
  boxes: [],
  audioMutedLocally: false,
  selectedMonitorBoxId: null,
  selectedPoId: null
};

export function saveToken(token) {
  state.token = token;
  if (token) {
    sessionStorage.setItem(STORAGE_KEY_TOKEN, token);
  } else {
    sessionStorage.removeItem(STORAGE_KEY_TOKEN);
    localStorage.removeItem(STORAGE_KEY_TOKEN);
  }
}

export function clearSessionState() {
  saveToken(null);
  state.user = null;
  state.catalog = {
    regions: [],
    warehouses: [],
    facilities: [],
    manufacturers: [],
    vaccines: [],
    fleets: [],
    warehouse_stock: []
  };
  state.activeView = null;
  state.cart = [];
  state.cartUrgency = 'biasa';
  state.cartNotes = '';
  state.alarms = [];
  state.notifications = [];
  state.unreadCount = 0;
  state.boxes = [];
  state.searchQuery = '';
  state.audioMutedLocally = false;
  state.selectedMonitorBoxId = null;
  state.selectedPoId = null;
}

export function getRoleMenuConfig(role) {
  const configs = {
    dinkes: {
      home: 'approvals',
      items: [
        { id: 'approvals', label: 'Persetujuan Pesanan' },
        { id: 'view-stok', label: 'Dashboard Stok' },
        { id: 'overview', label: 'Ringkasan Wilayah' },
        { id: 'inventory', label: 'Stok & Kemas Kotak' },
        { id: 'procurement', label: 'Pesanan ke Pabrik' },
        { id: 'temperature', label: 'Pantau Suhu Kotak' },
        { id: 'shipments', label: 'Status Pengiriman' },
        { id: 'users', label: 'Kelola Akun Pengguna' }
      ]
    },
    gudang: {
      home: 'inventory',
      items: [
        { id: 'inventory', label: 'Stok & Kemas Kotak' },
        { id: 'view-stok', label: 'Dashboard Stok' },
        { id: 'procurement', label: 'Pesanan ke Pabrik' },
        { id: 'temperature', label: 'Pantau Suhu Kotak' },
        { id: 'shipments', label: 'Status Pengiriman' }
      ]
    },
    puskesmas: {
      home: 'order',
      items: [
        { id: 'order', label: 'Pesan Vaksin' },
        { id: 'view-stok', label: 'Dashboard Stok' },
        { id: 'facility-usage', label: 'Pemakaian & Dosis Rusak' },
        { id: 'temperature', label: 'Pantau Suhu Kotak' },
        { id: 'shipments', label: 'Status Pengiriman' }
      ]
    },
    produsen: {
      home: 'procurement',
      items: [
        { id: 'procurement', label: 'Pesanan ke Pabrik' },
        { id: 'temperature', label: 'Pantau Suhu Kotak' },
        { id: 'shipments', label: 'Status Pengiriman' }
      ]
    }
  };
  return configs[role] || { home: null, items: [] };
}
