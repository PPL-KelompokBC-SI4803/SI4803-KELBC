/**
 * VaxChain ID - Inbound Batch Receipt Module (PBI 3)
 * Berfungsi untuk validasi suhu cold chain dan pengiriman batch baru ke backend API
 */

const VaxChainInbound = (function () {
  function getApiBase() {
    return (window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.API_BASE_URL) || 'http://localhost:3000/api';
  }

  function validateColdChainTemp(temp) {
    const t = parseFloat(temp);
    if (isNaN(t)) {
      return { valid: false, message: 'Nilai suhu tidak valid. Masukkan angka desimal.' };
    }
    if (t < 2.0 || t > 8.0) {
      return {
        valid: false,
        message: `Suhu tiba (${t}°C) di luar batas aman (+2.0°C s.d +8.0°C)! Batch berisiko rusak.`
      };
    }
    return { valid: true, message: 'Suhu tiba dalam toleransi rantai dingin yang aman.' };
  }

  async function submitInboundBatch(batchData, token) {
    const tempCheck = validateColdChainTemp(batchData.arrivalTemp);
    if (!tempCheck.valid) {
      return { ok: false, error: tempCheck.message };
    }

    try {
      const response = await fetch(`${getApiBase()}/inbound/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(batchData)
      });
      const json = await response.json();
      return { ok: response.ok, status: response.status, data: json };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  return {
    validateColdChainTemp,
    submitInboundBatch
  };
})();

if (typeof window !== 'undefined') {
  window.VaxChainInbound = VaxChainInbound;
}
