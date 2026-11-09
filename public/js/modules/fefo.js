/**
 * VaxChain ID - FEFO Inventory Module
 * Berfungsi untuk fetch data batch vaksin dari backend dan kalkulasi prioritas FEFO
 */

const VaxChainFEFO = (function () {
  function getApiBase() {
    return (window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.API_BASE_URL) || 'http://localhost:3000/api';
  }

  async function fetchBatches(token) {
    try {
      const response = await fetch(`${getApiBase()}/inventory/batches`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        return await response.json();
      }
      return null;
    } catch (err) {
      console.warn('[FEFO Module] Backend unreachable, using client state:', err);
      return null;
    }
  }

  return {
    fetchBatches
  };
})();

if (typeof window !== 'undefined') {
  window.VaxChainFEFO = VaxChainFEFO;
}
