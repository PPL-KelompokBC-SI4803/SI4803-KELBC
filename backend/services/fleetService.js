const FLEET_COURIER_CATALOG = [
  // Gudang Surabaya (warehouse_id: 1)
  { scope: 'wh_1', courier_name: 'Agus Setiawan', vehicle_plate: 'L 8821 AB', driver_phone: '081234560099' },
  { scope: 'wh_1', courier_name: 'Fajar Nugroho', vehicle_plate: 'L 9042 CD', driver_phone: '081234560101' },
  { scope: 'wh_1', courier_name: 'Dedi Kurniawan', vehicle_plate: 'L 9318 EF', driver_phone: '081234560102' },
  { scope: 'wh_1', courier_name: 'Wahyu Hidayat', vehicle_plate: 'L 9574 GH', driver_phone: '081234560103' },
  { scope: 'wh_1', courier_name: 'Surya Pratama', vehicle_plate: 'L 9721 JK', driver_phone: '081234560104' },
  // Gudang Malang (warehouse_id: 2)
  { scope: 'wh_2', courier_name: 'Bambang Sutrisno', vehicle_plate: 'N 9124 AB', driver_phone: '081234567801' },
  { scope: 'wh_2', courier_name: 'Hendra Gunawan', vehicle_plate: 'N 8412 CD', driver_phone: '081334560201' },
  { scope: 'wh_2', courier_name: 'Rendra Saputra', vehicle_plate: 'N 8659 EF', driver_phone: '081334560202' },
  { scope: 'wh_2', courier_name: 'Ilham Permana', vehicle_plate: 'N 8930 GH', driver_phone: '081334560203' },
  // Gudang Jember (warehouse_id: 3)
  { scope: 'wh_3', courier_name: 'Eko Prasetyo', vehicle_plate: 'P 8812 CD', driver_phone: '081234567802' },
  { scope: 'wh_3', courier_name: 'Taufik Rahman', vehicle_plate: 'P 9145 EF', driver_phone: '081534560301' },
  { scope: 'wh_3', courier_name: 'Bayu Wibisono', vehicle_plate: 'P 9382 GH', driver_phone: '081534560302' },
  { scope: 'wh_3', courier_name: 'Arif Budiman', vehicle_plate: 'P 9604 JK', driver_phone: '081534560303' },
  // Pabrik Bio Farma (manufacturer_id: 1)
  { scope: 'mfg_1', courier_name: 'Rudi Hartono', vehicle_plate: 'D 9045 BF', driver_phone: '081200008899' },
  { scope: 'mfg_1', courier_name: 'Darmawan Putra', vehicle_plate: 'D 9182 BG', driver_phone: '081200008901' },
  { scope: 'mfg_1', courier_name: 'Andika Mahendra', vehicle_plate: 'D 9340 BH', driver_phone: '081200008902' },
  // Pabrik Kimia Farma (manufacturer_id: 2)
  { scope: 'mfg_2', courier_name: 'Slamet Wahyudi', vehicle_plate: 'B 9128 KF', driver_phone: '081300007701' },
  { scope: 'mfg_2', courier_name: 'Haryo Susanto', vehicle_plate: 'B 9274 KG', driver_phone: '081300007702' },
  { scope: 'mfg_2', courier_name: 'Teguh Santoso', vehicle_plate: 'B 9416 KH', driver_phone: '081300007703' }
];

function normalizeCourier(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizePlate(value) {
  return String(value || '').trim().toUpperCase();
}

function pickUniqueFleetFromSets(usedCouriers, usedPlates, usedPhones, options = {}) {
  const { type = 'gudang', warehouseId = 1, manufacturerId = 1 } = options;
  const preferredScope = type === 'produsen' ? `mfg_${manufacturerId || 1}` : `wh_${warehouseId || 1}`;
  const prioritized = [
    ...FLEET_COURIER_CATALOG.filter((item) => item.scope === preferredScope),
    ...FLEET_COURIER_CATALOG.filter((item) => item.scope !== preferredScope)
  ];

  const match = prioritized.find(
    (item) =>
      !usedCouriers.has(normalizeCourier(item.courier_name)) &&
      !usedPlates.has(normalizePlate(item.vehicle_plate))
  );
  if (match) {
    return {
      courierName: match.courier_name,
      vehiclePlate: match.vehicle_plate,
      driverPhone: usedPhones.has(match.driver_phone)
        ? `0812${String(35000000 + usedCouriers.size * 137).slice(0, 8)}`
        : match.driver_phone
    };
  }

  const platePrefix =
    type === 'produsen'
      ? Number(manufacturerId) === 2
        ? 'B'
        : 'D'
      : Number(warehouseId) === 2
        ? 'N'
        : Number(warehouseId) === 3
          ? 'P'
          : 'L';
  const firstNames = ['Bagas', 'Dimas', 'Galang', 'Iqbal', 'Naufal', 'Pras', 'Reza', 'Satrio', 'Yoga', 'Zaki'];
  const lastNames = ['Wijaya', 'Saputra', 'Pratama', 'Hidayat', 'Santoso', 'Maulana', 'Ramadhan', 'Nugraha'];

  let idx = usedCouriers.size + 1;
  while (idx < 5000) {
    const fn = firstNames[idx % firstNames.length];
    const ln = lastNames[(idx * 3) % lastNames.length];
    const courierName = `${fn} ${ln} ${idx}`;
    const numPart = String(8100 + ((idx * 37) % 1800));
    const letters = String.fromCharCode(65 + (idx % 26)) + String.fromCharCode(65 + ((idx * 5) % 26));
    const vehiclePlate = `${platePrefix} ${numPart} ${letters}`;
    const driverPhone = `0812${String(34000000 + idx * 137).slice(0, 8)}`;

    if (
      !usedCouriers.has(normalizeCourier(courierName)) &&
      !usedPlates.has(normalizePlate(vehiclePlate)) &&
      !usedPhones.has(driverPhone)
    ) {
      return { courierName, vehiclePlate, driverPhone };
    }
    idx += 1;
  }

  return {
    courierName: `Pengantar ${Date.now()}`,
    vehiclePlate: `${platePrefix} 9999 ZZ`,
    driverPhone: '081299990000'
  };
}

/**
 * Ensures every newly created shipment gets a distinct courier_name and vehicle_plate.
 * Custom non-colliding values from the caller are kept; duplicate values are auto-reassigned.
 */
function resolveUniqueFleet(database, {
  courierName,
  vehiclePlate,
  driverPhone,
  type = 'gudang',
  warehouseId = 1,
  manufacturerId = 1,
  excludeShipmentId = null
}) {
  const existing = database
    .prepare('SELECT id, courier_name, vehicle_plate, driver_phone FROM shipments')
    .all();

  const usedCouriers = new Set();
  const usedPlates = new Set();
  const usedPhones = new Set();

  for (const row of existing) {
    if (excludeShipmentId && Number(row.id) === Number(excludeShipmentId)) continue;
    if (row.courier_name) usedCouriers.add(normalizeCourier(row.courier_name));
    if (row.vehicle_plate) usedPlates.add(normalizePlate(row.vehicle_plate));
    if (row.driver_phone) usedPhones.add(String(row.driver_phone).trim());
  }

  const trimmedCourier = String(courierName || '').trim();
  const trimmedPlate = String(vehiclePlate || '').trim().toUpperCase();
  const trimmedPhone = String(driverPhone || '').trim();

  const hasCollision =
    !trimmedCourier ||
    !trimmedPlate ||
    usedCouriers.has(normalizeCourier(trimmedCourier)) ||
    usedPlates.has(normalizePlate(trimmedPlate));

  if (!hasCollision) {
    return {
      courierName: trimmedCourier,
      vehiclePlate: trimmedPlate,
      driverPhone: trimmedPhone,
      reassigned: false
    };
  }

  const picked = pickUniqueFleetFromSets(usedCouriers, usedPlates, usedPhones, {
    type,
    warehouseId,
    manufacturerId
  });
  return {
    courierName: picked.courierName,
    vehiclePlate: picked.vehiclePlate,
    driverPhone: picked.driverPhone,
    reassigned: true
  };
}

/**
 * Repairs any historical shipment rows that share the same courier_name or vehicle_plate.
 */
function deduplicateExistingShipments(database) {
  const rows = database
    .prepare(
      'SELECT id, shipment_type, warehouse_id, manufacturer_id, courier_name, vehicle_plate, driver_phone FROM shipments ORDER BY id ASC'
    )
    .all();

  if (rows.length <= 1) return 0;

  const usedCouriers = new Set();
  const usedPlates = new Set();
  const usedPhones = new Set();
  const updateStmt = database.prepare(
    'UPDATE shipments SET courier_name = ?, vehicle_plate = ?, driver_phone = ? WHERE id = ?'
  );

  let updatedCount = 0;
  for (const row of rows) {
    const normCourier = normalizeCourier(row.courier_name);
    const normPlate = normalizePlate(row.vehicle_plate);
    const phone = String(row.driver_phone || '').trim();

    if (normCourier && normPlate && !usedCouriers.has(normCourier) && !usedPlates.has(normPlate)) {
      usedCouriers.add(normCourier);
      usedPlates.add(normPlate);
      if (phone) usedPhones.add(phone);
      continue;
    }

    const type = row.shipment_type === 'pabrik_ke_gudang' ? 'produsen' : 'gudang';
    const picked = pickUniqueFleetFromSets(usedCouriers, usedPlates, usedPhones, {
      type,
      warehouseId: row.warehouse_id || 1,
      manufacturerId: row.manufacturer_id || 1
    });

    updateStmt.run(picked.courierName, picked.vehiclePlate, picked.driverPhone, row.id);
    usedCouriers.add(normalizeCourier(picked.courierName));
    usedPlates.add(normalizePlate(picked.vehiclePlate));
    usedPhones.add(picked.driverPhone);
    updatedCount += 1;
  }

  return updatedCount;
}

module.exports = {
  FLEET_COURIER_CATALOG,
  resolveUniqueFleet,
  deduplicateExistingShipments
};
