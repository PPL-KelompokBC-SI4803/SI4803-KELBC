/**
 * VaxChain ID – PBI 10: Temperature Incident Report & Quarantine Lock
 * Module: window.VaxChainIncident
 * Menyediakan fungsi validasi dan komunikasi backend untuk pelaporan insiden suhu.
 */

(function (global) {
  'use strict';

  /**
   * Memvalidasi data insiden suhu sebelum dikirim ke backend.
   * @param {Object} data
   * @param {string} data.batchCode
   * @param {string} data.cause
   * @param {number|string} data.extremeTemp
   * @param {string} data.exposureDuration
   * @param {string} data.notes
   * @returns {{ valid: boolean, errors: string[] }}
   */
  function validateIncidentData(data) {
    const errors = [];

    const batchCode = String(data.batchCode || '').trim();
    if (!batchCode) {
      errors.push('Nomor batch vaksin wajib ditentukan.');
    }

    const cause = String(data.cause || '').trim();
    if (!cause) {
      errors.push('Penyebab insiden kerusakan suhu wajib dipilih.');
    }

    const extremeTemp = parseFloat(data.extremeTemp);
    if (isNaN(extremeTemp)) {
      errors.push('Suhu ekstrem tercatat wajib diisi dengan angka valid.');
    } else if (extremeTemp >= 2.0 && extremeTemp <= 8.0) {
      errors.push(
        'Suhu ekstrem (' + extremeTemp + '\u00b0C) masih dalam batas aman (+2.0\u00b0C s.d. +8.0\u00b0C). ' +
        'Pelaporan insiden hanya untuk suhu < 2.0\u00b0C atau > 8.0\u00b0C.'
      );
    }

    const exposureDuration = String(data.exposureDuration || '').trim();
    if (!exposureDuration) {
      errors.push('Durasi paparan suhu ekstrem wajib diisi.');
    }

    const notes = String(data.notes || '').trim();
    if (notes.length > 0 && notes.length < 5) {
      errors.push('Catatan lapangan minimal 5 karakter jika diisi.');
    }

    return {
      valid: errors.length === 0,
      errors: errors
    };
  }

  /**
   * Mengirim data insiden ke backend dan mengunci batch menjadi Terkarantina.
   * @param {Object} incidentData
   * @param {string} token - JWT token
   * @returns {Promise<Object>} API response JSON
   */
  async function lockQuarantineBatch(incidentData, token) {
    const cfg = global.VAXCHAIN_CONFIG || {};
    const endpoint = cfg.QUARANTINE_ENDPOINT || (cfg.INVENTORY_ENDPOINT + '/quarantine');
    const timeout = cfg.TIMEOUT_MS || 5000;

    const controller = new AbortController();
    const timerId = setTimeout(function () { controller.abort(); }, timeout);

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify(incidentData),
        signal: controller.signal
      });
      clearTimeout(timerId);
      return await resp.json();
    } catch (err) {
      clearTimeout(timerId);
      return {
        success: false,
        message: err.name === 'AbortError'
          ? 'Koneksi ke server timeout. Data karantina tersimpan secara lokal.'
          : 'Gagal terhubung ke server backend: ' + (err.message || 'Network error.')
      };
    }
  }

  /**
   * Mengambil riwayat seluruh insiden suhu dari backend.
   * @param {string} token - JWT token
   * @returns {Promise<Object>} API response JSON
   */
  async function fetchIncidents(token) {
    const cfg = global.VAXCHAIN_CONFIG || {};
    const endpoint = cfg.INCIDENT_ENDPOINT || (cfg.INVENTORY_ENDPOINT + '/incidents');
    const timeout = cfg.TIMEOUT_MS || 5000;

    const controller = new AbortController();
    const timerId = setTimeout(function () { controller.abort(); }, timeout);

    try {
      const resp = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer ' + token
        },
        signal: controller.signal
      });
      clearTimeout(timerId);
      return await resp.json();
    } catch (err) {
      clearTimeout(timerId);
      return {
        success: false,
        data: [],
        message: 'Gagal mengambil riwayat insiden: ' + (err.message || 'Network error.')
      };
    }
  }

  /**
   * Mengirim permintaan alokasi pengeluaran batch (outbound).
   * Backend akan memblokir jika batch berstatus Terkarantina (PBI 10 AC#3).
   * @param {string} batchCode
   * @param {number} quantity
   * @param {string} token - JWT token
   * @returns {Promise<Object>} API response JSON
   */
  async function allocateOutbound(batchCode, quantity, token) {
    const cfg = global.VAXCHAIN_CONFIG || {};
    const endpoint = cfg.OUTBOUND_ENDPOINT || (cfg.INVENTORY_ENDPOINT + '/outbound');
    const timeout = cfg.TIMEOUT_MS || 5000;

    const controller = new AbortController();
    const timerId = setTimeout(function () { controller.abort(); }, timeout);

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify({ batchCode: batchCode, quantity: quantity }),
        signal: controller.signal
      });
      clearTimeout(timerId);
      return await resp.json();
    } catch (err) {
      clearTimeout(timerId);
      return {
        success: false,
        message: 'Gagal memproses alokasi pengeluaran: ' + (err.message || 'Network error.')
      };
    }
  }

  // Expose module globally
  global.VaxChainIncident = {
    validateIncidentData: validateIncidentData,
    lockQuarantineBatch: lockQuarantineBatch,
    fetchIncidents: fetchIncidents,
    allocateOutbound: allocateOutbound
  };

}(window));

