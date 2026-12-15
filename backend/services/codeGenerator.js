const { db } = require('../config/database');

const PREFIX_TABLE_MAP = {
  PO: { table: 'purchase_orders', column: 'po_number' },
  ORD: { table: 'requisitions', column: 'order_number' },
  KRM: { table: 'shipments', column: 'shipment_code' },
  SJ: { table: 'shipments', column: 'delivery_note_number' },
  BAST: { table: 'bast_records', column: 'bast_number' }
};

function generateNextCode(prefix) {
  const cfg = PREFIX_TABLE_MAP[prefix];
  if (!cfg) {
    throw new Error(`Unknown code prefix: ${prefix}`);
  }
  const year = new Date().getFullYear();
  const pattern = `${prefix}-${year}-%`;
  const row = db
    .prepare(`SELECT ${cfg.column} AS code FROM ${cfg.table} WHERE ${cfg.column} LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(pattern);

  let nextSeq = 1;
  if (row && row.code) {
    const parts = String(row.code).split('-');
    const num = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(num)) {
      nextSeq = num + 1;
    }
  }

  let candidate = `${prefix}-${year}-${String(nextSeq).padStart(4, '0')}`;
  while (
    db
      .prepare(`SELECT 1 FROM ${cfg.table} WHERE ${cfg.column} = ?`)
      .get(candidate)
  ) {
    nextSeq += 1;
    candidate = `${prefix}-${year}-${String(nextSeq).padStart(4, '0')}`;
  }
  return candidate;
}

module.exports = { generateNextCode };
