/**
 * VaxChain ID - FEFO Inventory & Outbound Module (PBI 4 / PPLBC-4)
 * Modul terisolasi untuk kalkulasi waterfall First-Expired, First-Out,
 * pemblokiran batch terkarantina, dan komunikasi REST API Outbound.
 */

const VaxChainFEFO = (function () {
  function getApiBase() {
    if (typeof window !== 'undefined' && window.VAXCHAIN_CONFIG && window.VAXCHAIN_CONFIG.API_BASE_URL) {
      return window.VAXCHAIN_CONFIG.API_BASE_URL;
    }
    if (typeof process !== 'undefined' && process.env && process.env.API_BASE_URL) {
      return process.env.API_BASE_URL;
    }
    return 'http://localhost:3000/api';
  }

  /**
   * Mengambil daftar batch vaksin aktif dari backend SQLite
   */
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

  /**
   * Helper: Parsing tanggal kedaluwarsa mendukung format ISO (YYYY-MM-DD)
   * dan format lokal bahasa Indonesia (contoh: "10 Mei 2026", "15 Jun 2026", "19 Des 2027")
   */
  function parseExpiryDate(dateStr) {
    if (!dateStr) return 0;
    if (dateStr instanceof Date) return dateStr.getTime();
    const s = String(dateStr).trim();

    // Coba parser bawaan JavaScript terlebih dahulu
    const parsed = new Date(s).getTime();
    if (!isNaN(parsed)) return parsed;

    // Pemetaan nama bulan bahasa Indonesia
    const idMonths = {
      'jan': '01', 'januari': '01',
      'feb': '02', 'februari': '02',
      'mar': '03', 'maret': '03',
      'apr': '04', 'april': '04',
      'mei': '05',
      'jun': '06', 'juni': '06',
      'jul': '07', 'juli': '07',
      'agu': '08', 'agust': '08', 'agustus': '08',
      'sep': '09', 'sept': '09', 'september': '09',
      'okt': '10', 'oktober': '10',
      'nov': '11', 'november': '11',
      'des': '12', 'desember': '12'
    };

    // Format DD Bulan YYYY (contoh: 10 Mei 2026 atau 19 Des 2027)
    const m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
    if (m) {
      const day = m[1].padStart(2, '0');
      const monthKey = m[2].toLowerCase();
      const month = idMonths[monthKey];
      if (month) {
        const isoStr = `${m[3]}-${month}-${day}`;
        const idParsed = new Date(isoStr).getTime();
        if (!isNaN(idParsed)) return idParsed;
      }
    }

    return 0;
  }

  /**
   * Pure Function: Menghitung pembagian kuota vaksin berbasis algoritma FEFO Waterfall.
   * Aturan:
   * 1. Mengabaikan dan memblokir secara mutlak batch berstatus 'Terkarantina'.
   * 2. Mengurutkan batch aktif berdasarkan expiry_date ASC.
   * 3. Mengalokasikan kuota dari batch paling dekat kedaluwarsa hingga habis, lalu lanjut ke batch berikutnya.
   */
  function calculateWaterfall(batches, vaccineName, requestedQty) {
    const qty = parseInt(requestedQty, 10);
    if (!Array.isArray(batches) || !vaccineName || isNaN(qty) || qty <= 0) {
      return {
        isSufficient: false,
        allocations: [],
        totalAvailableStock: 0,
        requestedQuantity: isNaN(qty) ? 0 : qty,
        unallocatedQuantity: isNaN(qty) ? 0 : qty,
        isMultiBatch: false,
        quarantinedSkipped: []
      };
    }

    const cleanName = vaccineName.trim().toUpperCase();

    // Saring batch yang sesuai dengan nama produk vaksin
    const matchingBatches = batches.filter(b => {
      const bName = (b.vaccine_name || b.vaccineName || '').trim().toUpperCase();
      return bName.includes(cleanName) || cleanName.includes(bName);
    });

    // Identifikasi batch terkarantina (BLOKIR MUTLAK)
    const quarantinedSkipped = matchingBatches
      .filter(b => (b.status || '').toLowerCase() === 'terkarantina')
      .map(b => ({
        batchId: b.id,
        batchCode: b.batch_code || b.batchCode,
        status: b.status,
        expiryDate: b.expiry_date || b.expiryDate,
        reason: 'Batch Terkarantina diblokir otomatis dari alokasi FEFO'
      }));

    // Saring hanya batch 'Tersedia' dengan stok > 0
    const availableBatches = matchingBatches
      .filter(b => (b.status || '').toLowerCase() === 'tersedia' && (b.quantity || 0) > 0)
      .sort((a, b) => {
        const dateA = parseExpiryDate(a.expiry_date || a.expiryDate);
        const dateB = parseExpiryDate(b.expiry_date || b.expiryDate);
        if (dateA !== dateB) return dateA - dateB;
        const codeA = String(a.batch_code || a.batchCode || '');
        const codeB = String(b.batch_code || b.batchCode || '');
        return codeA.localeCompare(codeB);
      });

    const totalAvailableStock = availableBatches.reduce((sum, b) => sum + (b.quantity || 0), 0);

    let remaining = qty;
    const allocations = [];

    for (const batch of availableBatches) {
      if (remaining <= 0) break;

      const batchStock = batch.quantity || 0;
      const take = Math.min(remaining, batchStock);

      allocations.push({
        batchId: batch.id,
        batchCode: batch.batch_code || batch.batchCode,
        vaccineName: batch.vaccine_name || batch.vaccineName,
        manufacturer: batch.manufacturer,
        expiryDate: batch.expiry_date || batch.expiryDate,
        chamber: batch.chamber,
        availableQuantity: batchStock,
        allocatedQuantity: take,
        remainingQuantity: batchStock - take
      });

      remaining -= take;
    }

    return {
      isSufficient: remaining === 0,
      allocations,
      totalAvailableStock,
      requestedQuantity: qty,
      unallocatedQuantity: remaining,
      isMultiBatch: allocations.length > 1,
      quarantinedSkipped
    };
  }

  /**
   * Memanggil endpoint preview alokasi FEFO dari backend
   */
  async function previewAllocation(vaccineName, requestedQty, token) {
    try {
      const response = await fetch(`${getApiBase()}/outbound/preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          vaccineName,
          requestedQuantity: requestedQty
        })
      });

      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data: data.data || null,
        message: data.message || ''
      };
    } catch (err) {
      console.warn('[FEFO Module] Backend preview unreachable:', err);
      return {
        ok: false,
        status: 0,
        data: null,
        message: 'Koneksi ke backend API terputus.'
      };
    }
  }

  /**
   * Mengirim transaksi alokasi pengeluaran stok (outbound) ke backend
   */
  async function submitOutbound(payload, token) {
    try {
      const response = await fetch(`${getApiBase()}/outbound/allocate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      return {
        ok: response.ok,
        status: response.status,
        data: data.data || null,
        message: data.message || '',
        errorCode: data.error_code || null
      };
    } catch (err) {
      console.error('[FEFO Module] Submit outbound failed:', err);
      return {
        ok: false,
        status: 0,
        data: null,
        message: 'Gagal menghubungi server untuk pencatatan pengeluaran outbound.'
      };
    }
  }

  /**
   * Mengambil log riwayat pengeluaran dari backend
   */
  async function fetchHistory(token) {
    try {
      const response = await fetch(`${getApiBase()}/outbound/history`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const json = await response.json();
        return json.data || [];
      }
      return [];
    } catch (err) {
      console.warn('[FEFO Module] Fetch outbound history failed:', err);
      return [];
    }
  }

  return {
    getApiBase,
    parseExpiryDate,
    fetchBatches,
    calculateWaterfall,
    previewAllocation,
    submitOutbound,
    fetchHistory
  };
})();

if (typeof window !== 'undefined') {
  window.VaxChainFEFO = VaxChainFEFO;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = VaxChainFEFO;
}
