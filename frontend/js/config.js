export const CONFIG = {
  API_BASE_URL:
    (typeof window !== 'undefined' && window.__VAXCHAIN_API_BASE__) ||
    'http://localhost:3000/api'
};
