import { CONFIG } from './config.js';
import { state } from './state.js';

let sseSource = null;
let onUnauthorizedCallback = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorizedCallback = fn;
}

export async function apiRequest(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (state.token && !options.skipAuth) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  let response;
  try {
    response = await fetch(`${CONFIG.API_BASE_URL}${path}`, {
      ...options,
      headers
    });
  } catch (_err) {
    const netErr = new Error('Tidak dapat terhubung ke server utama. Pastikan layanan berjalan.');
    netErr.status = 0;
    throw netErr;
  }

  let json;
  try {
    json = await response.json();
  } catch (_) {
    json = { success: false, message: 'Respons server tidak valid.' };
  }

  if (response.status === 401 && !options.skipAuth && onUnauthorizedCallback) {
    onUnauthorizedCallback();
  }

  if (!response.ok) {
    const err = new Error(json.message || 'Permintaan gagal diproses.');
    err.status = response.status;
    err.errorCode = json.error_code || 'ERR_REQUEST_FAILED';
    err.payload = json;
    throw err;
  }

  return json;
}

export function connectSseStream(handlers = {}) {
  disconnectSseStream();
  if (!state.token) return;

  const url = `${CONFIG.API_BASE_URL}/events/stream?token=${encodeURIComponent(state.token)}`;
  sseSource = new EventSource(url);

  const eventNames = ['connected', 'box_temp_updated', 'alarm_triggered', 'alarm_updated', 'notification_created', 'order_updated'];
  for (const name of eventNames) {
    sseSource.addEventListener(name, (ev) => {
      if (!handlers[name]) return;
      try {
        const data = JSON.parse(ev.data);
        handlers[name](data);
      } catch {
        // Fallback to null when SSE payload is not valid JSON
        handlers[name](null);
      }
    });
  }

  sseSource.onerror = () => {
    if (handlers.onError) handlers.onError();
  };
}

export function disconnectSseStream() {
  if (sseSource) {
    sseSource.close();
    sseSource = null;
  }
}
