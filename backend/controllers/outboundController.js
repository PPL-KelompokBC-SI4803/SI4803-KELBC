const { db } = require('../config/database');

/**
 * Helper: Escape karakter khusus LIKE pada SQLite agar aman dari wildcard injection
 */
function escapeLike(str) {
  return (str || '').replace(/[%_\\]/g, '\\$&');
}

/**
 * Helper: Mencari batch vaksin yang cocok berdasarkan nama
 * Mendukung pencarian persis atau kemiripan kata kunci (misal 'BCG' -> 'BCG (Bacillus Calmette-Guérin)')
 */
function findEligibleBatches(vaccineName) {
  const cleanName = (vaccineName || '').trim();
  if (!cleanName) return [];

  const escaped = escapeLike(cleanName);

  // Query semua batch terurut FEFO (expiry_date ASC, id ASC)
  const stmt = db.prepare(`
    SELECT id, batch_code, vaccine_name, manufacturer, quantity, expiry_date, arrival_temp, chamber, status
    FROM batches
    WHERE (
      UPPER(vaccine_name) = UPPER(?) 
      OR UPPER(vaccine_name) LIKE UPPER(?) ESCAPE '\\'
      OR UPPER(?) LIKE '%' || UPPER(vaccine_name) || '%' ESCAPE '\\'
    )
    ORDER BY expiry_date ASC, id ASC
  `);

  return stmt.all(cleanName, `%${escaped}%`, cleanName);
}

/**
 * POST /api/outbound/preview
 * Menghitung simulasi/rekomendasi alokasi FEFO waterfall tanpa memotong stok
 */
function calculateAllocation(req, res) {
  try {
    const { vaccineName, requestedQuantity } = req.body || {};
    const qty = Number(requestedQuantity);

    if (!vaccineName || typeof vaccineName !== 'string' || !vaccineName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Nama vaksin (vaccineName) wajib diisi untuk kalkulasi FEFO.'
      });
    }

    if (!Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Jumlah dosis yang diminta (requestedQuantity) harus berupa bilangan bulat positif lebih besar dari 0.'
      });
    }

    const allBatches = findEligibleBatches(vaccineName);
    
    // Identifikasi batch terkarantina untuk audit/peringatan
    const quarantinedBatches = allBatches.filter(b => b.status === 'Terkarantina');
    
    // Filter HANYA batch 'Tersedia' dengan stok > 0
    const availableBatches = allBatches.filter(b => b.status === 'Tersedia' && b.quantity > 0);

    const totalAvailableStock = availableBatches.reduce((acc, b) => acc + b.quantity, 0);

    let remainingQty = qty;
    const allocations = [];

    for (const batch of availableBatches) {
      if (remainingQty <= 0) break;

      const alloc = Math.min(remainingQty, batch.quantity);
      allocations.push({
        batchId: batch.id,
        batchCode: batch.batch_code,
        vaccineName: batch.vaccine_name,
        manufacturer: batch.manufacturer,
        expiryDate: batch.expiry_date,
        chamber: batch.chamber,
        availableQuantity: batch.quantity,
        allocatedQuantity: alloc,
        remainingQuantity: batch.quantity - alloc
      });

      remainingQty -= alloc;
    }

    const isSufficient = remainingQty === 0;
    const isMultiBatch = allocations.length > 1;

    return res.status(200).json({
      success: true,
      data: {
        vaccineName: vaccineName.trim(),
        requestedQuantity: qty,
        totalAvailableStock,
        isSufficient,
        isMultiBatch,
        allocations,
        unallocatedQuantity: remainingQty,
        quarantinedBatchesIgnored: quarantinedBatches.map(qb => ({
          batchId: qb.id,
          batchCode: qb.batch_code,
          status: qb.status,
          expiryDate: qb.expiry_date,
          reason: 'Batch berstatus Terkarantina diblokir otomatis dari sistem FEFO'
        }))
      }
    });
  } catch (err) {
    console.error('[OutboundController.calculateAllocation] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal melakukan kalkulasi preview alokasi FEFO.'
    });
  }
}

/**
 * POST /api/outbound/allocate
 * Mengeksekusi pengeluaran stok (outbound) dengan ACID Transaction:
 * - Validasi mutlak memblokir batch Terkarantina (HTTP 422)
 * - Validasi kecukupan kuota stok
 * - Pemotongan kuota stok pada tabel batches secara atomik
 * - Pencatatan ke tabel outbound_transactions dan outbound_items
 */
function createOutboundAllocation(req, res) {
  try {
    const { vaccineName, requestedQuantity, destinationFacility, notes, allocations } = req.body || {};
    const qty = Number(requestedQuantity);

    if (!destinationFacility || typeof destinationFacility !== 'string' || !destinationFacility.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Faskes tujuan pengeluaran (destinationFacility) wajib diisi.'
      });
    }

    if (!vaccineName || typeof vaccineName !== 'string' || !vaccineName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Nama produk vaksin (vaccineName) wajib diisi untuk transaksi outbound.'
      });
    }

    if (!Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Jumlah kuota dosis pengeluaran (requestedQuantity) harus berupa bilangan bulat positif lebih besar dari 0.'
      });
    }

    // Tentukan daftar alokasi: jika dikirim dari client gunakan, jika tidak kalkulasikan otomatis via FEFO
    let targetAllocations = [];
    if (Array.isArray(allocations) && allocations.length > 0) {
      targetAllocations = allocations;
    } else {
      // Kalkulasi otomatis berbasis waterfall FEFO
      const allBatches = findEligibleBatches(vaccineName);
      const availableBatches = allBatches.filter(b => b.status === 'Tersedia' && b.quantity > 0);
      let rem = qty;
      for (const b of availableBatches) {
        if (rem <= 0) break;
        const take = Math.min(rem, b.quantity);
        targetAllocations.push({
          batchId: b.id,
          batchCode: b.batch_code,
          allocatedQuantity: take,
          expiryDate: b.expiry_date
        });
        rem -= take;
      }

      if (rem > 0) {
        return res.status(400).json({
          success: false,
          error_code: 'ERR_INSUFFICIENT_STOCK',
          message: `Stok aktif tidak mencukupi untuk memenuhi permintaan ${qty} dosis (kurang ${rem} dosis).`
        });
      }
    }

    // Validasi kuota yang dialokasikan harus tepat sama dengan requestedQuantity
    const sumAllocated = targetAllocations.reduce((sum, a) => sum + (Number(a.allocatedQuantity) || 0), 0);
    if (sumAllocated !== qty) {
      return res.status(400).json({
        success: false,
        error_code: 'ERR_QUANTITY_MISMATCH',
        message: `Total alokasi kuota (${sumAllocated} dosis) harus tepat sama dengan jumlah dosis yang diminta (${qty} dosis).`
      });
    }

    const userId = req.user && req.user.id ? req.user.id : null;
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const outboundCode = `OUT-${datePrefix}-${randomSuffix}`;

    // ACID Transaction via db.transaction (menjamin BEGIN IMMEDIATE ... COMMIT/ROLLBACK)
    let executedTransactionResult = null;

    const executeAllocationTx = db.transaction(() => {
      // 1. Validasi seluruh batch: pastikan ada, cocok vaksin, bukan duplikat, status 'Tersedia', kuota cukup
      const verifiedBatches = [];
      const seenBatchIds = new Set();

      for (const item of targetAllocations) {
        const batchCode = (item.batchCode || item.batch_code || '').trim();
        const batchId = item.batchId || item.id;
        const allocQty = Number(item.allocatedQuantity);

        if ((!batchId && !batchCode) || !Number.isInteger(allocQty) || allocQty <= 0) {
          throw new Error('INVALID_ITEM_PAYLOAD: Rincian item alokasi tidak valid (batchId/batchCode dan allocatedQuantity bulat > 0 wajib).');
        }

        // Cari batch berdasarkan batch_code (prioritas utama) atau id
        let batchRow = null;
        if (batchCode) {
          batchRow = db.prepare('SELECT id, batch_code, vaccine_name, quantity, expiry_date, status FROM batches WHERE UPPER(batch_code) = UPPER(?)').get(batchCode);
        }
        if (!batchRow && batchId) {
          batchRow = db.prepare('SELECT id, batch_code, vaccine_name, quantity, expiry_date, status FROM batches WHERE id = ?').get(batchId);
        }

        if (!batchRow) {
          throw new Error(`BATCH_NOT_FOUND: Batch '${batchCode || batchId}' tidak ditemukan di sistem database.`);
        }

        // Cegah eksploitasi multi-deduksi dari batch yang sama
        if (seenBatchIds.has(batchRow.id)) {
          throw new Error(`DUPLICATE_BATCH_ALLOCATION: Batch '${batchRow.batch_code}' muncul lebih dari satu kali dalam daftar alokasi.`);
        }
        seenBatchIds.add(batchRow.id);

        // PBI 4 Acceptance Criteria 3: Pemblokiran Mutlak Batch Terkarantina
        if (batchRow.status === 'Terkarantina') {
          throw new Error(`QUARANTINED_BATCH_DETECTED: Alokasi DITOLAK! Batch '${batchRow.batch_code}' berstatus Terkarantina dan dilarang untuk didistribusikan!`);
        }

        if (batchRow.status !== 'Tersedia') {
          throw new Error(`INVALID_STATUS: Batch '${batchRow.batch_code}' berstatus '${batchRow.status}' dan tidak tersedia untuk pengeluaran.`);
        }

        // Verifikasi kesesuaian produk vaksin
        const cleanReqVax = vaccineName.trim().toUpperCase();
        const cleanBatchVax = batchRow.vaccine_name.trim().toUpperCase();
        if (!cleanBatchVax.includes(cleanReqVax) && !cleanReqVax.includes(cleanBatchVax)) {
          throw new Error(`VACCINE_MISMATCH: Batch '${batchRow.batch_code}' merupakan jenis vaksin '${batchRow.vaccine_name}', tidak cocok dengan produk yang diminta '${vaccineName}'.`);
        }

        if (batchRow.quantity < allocQty) {
          throw new Error(`INSUFFICIENT_STOCK: Kuota stok fisik batch '${batchRow.batch_code}' tidak mencukupi (Tersedia: ${batchRow.quantity}, Diminta: ${allocQty}).`);
        }

        verifiedBatches.push({
          row: batchRow,
          allocatedQuantity: allocQty
        });
      }

      // 2. Insert master outbound_transactions
      const insertTxStmt = db.prepare(`
        INSERT INTO outbound_transactions (
          outbound_code, vaccine_name, destination_facility, total_quantity, notes, allocated_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);

      const txResult = insertTxStmt.run(
        outboundCode,
        vaccineName.trim(),
        destinationFacility.trim(),
        sumAllocated,
        notes ? notes.trim() : null,
        userId
      );

      const outboundId = txResult.lastInsertRowid;

      // 3. Insert outbound_items & pemotongan atomik kuota stok pada tabel batches
      const insertItemStmt = db.prepare(`
        INSERT INTO outbound_items (
          outbound_id, batch_id, batch_code, allocated_quantity, batch_expiry_date
        ) VALUES (?, ?, ?, ?, ?)
      `);

      const updateBatchStmt = db.prepare(`
        UPDATE batches 
        SET quantity = quantity - ?
        WHERE id = ? AND quantity >= ?
      `);

      const updatedBatchBalances = [];

      for (const item of verifiedBatches) {
        insertItemStmt.run(
          outboundId,
          item.row.id,
          item.row.batch_code,
          item.allocatedQuantity,
          item.row.expiry_date
        );

        const updateResult = updateBatchStmt.run(
          item.allocatedQuantity,
          item.row.id,
          item.allocatedQuantity
        );

        if (updateResult.changes === 0) {
          throw new Error(`INSUFFICIENT_STOCK: Terjadi konflik kuota stok fisik pada batch '${item.row.batch_code}'. Stok tidak mencukupi saat eksekusi.`);
        }

        updatedBatchBalances.push({
          batchId: item.row.id,
          batchCode: item.row.batch_code,
          previousQuantity: item.row.quantity,
          allocatedQuantity: item.allocatedQuantity,
          remainingQuantity: item.row.quantity - item.allocatedQuantity
        });
      }

      return {
        outboundId,
        outboundCode,
        totalQuantity: sumAllocated,
        destinationFacility: destinationFacility.trim(),
        vaccineName: vaccineName.trim(),
        notes: notes || null,
        allocatedBatches: updatedBatchBalances,
        createdAt: new Date().toISOString()
      };
    });

    try {
      executedTransactionResult = executeAllocationTx();
    } catch (txErr) {
      // Tangkap error kustom untuk HTTP status code yang tepat
      if (txErr.message.includes('QUARANTINED_BATCH_DETECTED')) {
        return res.status(422).json({
          success: false,
          error_code: 'ERR_QUARANTINED_BATCH_BLOCKED',
          message: txErr.message
        });
      }

      if (txErr.message.includes('INSUFFICIENT_STOCK')) {
        return res.status(400).json({
          success: false,
          error_code: 'ERR_INSUFFICIENT_STOCK',
          message: txErr.message
        });
      }

      if (txErr.message.includes('DUPLICATE_BATCH_ALLOCATION') || 
          txErr.message.includes('VACCINE_MISMATCH') || 
          txErr.message.includes('BATCH_NOT_FOUND') || 
          txErr.message.includes('INVALID_ITEM_PAYLOAD') ||
          txErr.message.includes('INVALID_STATUS')) {
        return res.status(400).json({
          success: false,
          error_code: 'ERR_BAD_PAYLOAD',
          message: txErr.message
        });
      }

      throw txErr;
    }

    return res.status(201).json({
      success: true,
      message: `Alokasi pengeluaran stok FEFO [${outboundCode}] berhasil dieksekusi secara atomik.`,
      data: executedTransactionResult
    });
  } catch (err) {
    console.error('[OutboundController.createOutboundAllocation] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan sistem saat memproses transaksi outbound ke SQLite.'
    });
  }
}

/**
 * GET /api/outbound/history
 * Mengambil log riwayat transaksi pengeluaran vaksin lengkap dengan item multi-batch
 */
function getOutboundHistory(req, res) {
  try {
    const transactions = db.prepare(`
      SELECT 
        ot.id,
        ot.outbound_code,
        ot.vaccine_name,
        ot.destination_facility,
        ot.total_quantity,
        ot.notes,
        ot.allocated_by_user_id,
        ot.created_at,
        u.name AS user_name,
        u.role_title AS user_role_title
      FROM outbound_transactions ot
      LEFT JOIN users u ON ot.allocated_by_user_id = u.id
      ORDER BY ot.created_at DESC, ot.id DESC
    `).all();

    const getItemsStmt = db.prepare(`
      SELECT 
        id,
        outbound_id,
        batch_id,
        batch_code,
        allocated_quantity,
        batch_expiry_date
      FROM outbound_items
      WHERE outbound_id = ?
    `);

    const result = transactions.map(t => {
      const items = getItemsStmt.all(t.id);
      return {
        ...t,
        items,
        isMultiBatch: items.length > 1
      };
    });

    return res.status(200).json({
      success: true,
      data: result,
      meta: {
        totalOutbound: result.length
      }
    });
  } catch (err) {
    console.error('[OutboundController.getOutboundHistory] Error:', err);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil riwayat transaksi outbound dari database.'
    });
  }
}

module.exports = {
  findEligibleBatches,
  calculateAllocation,
  createOutboundAllocation,
  getOutboundHistory
};
