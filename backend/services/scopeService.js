const { db } = require('../config/database');

function canAccessBatch(user, batch) {
  if (!user || !batch) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'gudang') return batch.warehouse_id != null && batch.warehouse_id === user.warehouse_id;
  return false;
}

function canAccessBox(user, box, activeShipment = null) {
  if (!user || !box) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'gudang') {
    return box.warehouse_id != null && box.warehouse_id === user.warehouse_id;
  }
  if (user.role === 'puskesmas') {
    if (box.facility_id != null && box.facility_id === user.facility_id) {
      if (box.custody_type === 'in_transit' || box.custody_type === 'facility') {
        return true;
      }
    }
    if (activeShipment && activeShipment.shipment_type === 'gudang_ke_puskesmas') {
      return activeShipment.facility_id === user.facility_id;
    }
    return false;
  }
  if (user.role === 'produsen') {
    return (
      box.manufacturer_id != null &&
      box.manufacturer_id === user.manufacturer_id &&
      (box.custody_type === 'manufacturer' ||
        (box.custody_type === 'in_transit' &&
          (!activeShipment || activeShipment.shipment_type === 'pabrik_ke_gudang')))
    );
  }
  return false;
}

function canAccessRequisition(user, reqRow) {
  if (!user || !reqRow) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'gudang') {
    return (
      reqRow.warehouse_id === user.warehouse_id &&
      reqRow.status !== 'menunggu_persetujuan' &&
      reqRow.status !== 'ditolak'
    );
  }
  if (user.role === 'puskesmas') {
    return reqRow.facility_id === user.facility_id;
  }
  return false;
}

function canAccessPO(user, po) {
  if (!user || !po) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'produsen') return po.manufacturer_id === user.manufacturer_id;
  if (user.role === 'gudang') return po.target_warehouse_id === user.warehouse_id;
  return false;
}

function canAccessShipment(user, shipment) {
  if (!user || !shipment) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'gudang') return shipment.warehouse_id === user.warehouse_id;
  if (user.role === 'puskesmas') {
    if (shipment.shipment_type !== 'gudang_ke_puskesmas') return false;
    if (shipment.facility_id === user.facility_id) return true;
    const stopMatch = db
      .prepare('SELECT 1 FROM shipment_route_stops WHERE shipment_id = ? AND facility_id = ? LIMIT 1')
      .get(shipment.id, user.facility_id);
    return Boolean(stopMatch);
  }
  if (user.role === 'produsen') {
    return shipment.shipment_type === 'pabrik_ke_gudang' && shipment.manufacturer_id === user.manufacturer_id;
  }
  return false;
}

function canAccessAlarm(user, alarm) {
  if (!user || !alarm) return false;
  if (user.role === 'dinkes') return true;
  if (user.role === 'gudang') return alarm.warehouse_id != null && alarm.warehouse_id === user.warehouse_id;
  if (user.role === 'puskesmas') return alarm.facility_id != null && alarm.facility_id === user.facility_id;
  if (user.role === 'produsen') return alarm.manufacturer_id != null && alarm.manufacturer_id === user.manufacturer_id;
  return false;
}

function getBoxRoutingEntities(box) {
  let shipment = null;
  if (box.active_shipment_id) {
    shipment = db.prepare('SELECT * FROM shipments WHERE id = ?').get(box.active_shipment_id);
  }

  const warehouseId = box.warehouse_id || (shipment ? shipment.warehouse_id : null);
  const facilityId =
    shipment && shipment.shipment_type === 'gudang_ke_puskesmas'
      ? shipment.facility_id
      : box.custody_type === 'facility' || box.custody_type === 'in_transit'
        ? box.facility_id
        : null;
  const manufacturerId =
    shipment && shipment.shipment_type === 'pabrik_ke_gudang'
      ? shipment.manufacturer_id
      : box.custody_type === 'manufacturer'
        ? box.manufacturer_id
        : null;

  return {
    shipment,
    regionId: box.region_id,
    warehouseId,
    facilityId,
    manufacturerId
  };
}

function getNotificationRecipientsForBox(box) {
  const entities = getBoxRoutingEntities(box);

  const dinkesUsers = db
    .prepare(`
      SELECT u.id, u.email, u.region_id, r.role_name AS role
      FROM users u
      JOIN roles r ON u.role_id = r.id
      WHERE u.status = 'approved' AND r.role_name = 'dinkes'
    `)
    .all();

  const recipientsMap = new Map();
  for (const u of dinkesUsers) {
    recipientsMap.set(u.id, u);
  }

  if (entities.warehouseId) {
    const gudangUsers = db
      .prepare(`
        SELECT u.id, u.email, u.region_id, r.role_name AS role
        FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'gudang' AND u.warehouse_id = ?
      `)
      .all(entities.warehouseId);
    for (const u of gudangUsers) {
      recipientsMap.set(u.id, u);
    }
  }

  if (entities.facilityId) {
    const puskesmasUsers = db
      .prepare(`
        SELECT u.id, u.email, u.region_id, r.role_name AS role
        FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'puskesmas' AND u.facility_id = ?
      `)
      .all(entities.facilityId);
    for (const u of puskesmasUsers) {
      recipientsMap.set(u.id, u);
    }
  }

  if (entities.manufacturerId) {
    const produsenUsers = db
      .prepare(`
        SELECT u.id, u.email, u.region_id, r.role_name AS role
        FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.status = 'approved' AND r.role_name = 'produsen' AND u.manufacturer_id = ?
      `)
      .all(entities.manufacturerId);
    for (const u of produsenUsers) {
      recipientsMap.set(u.id, u);
    }
  }

  return {
    entities,
    recipients: Array.from(recipientsMap.values())
  };
}

module.exports = {
  canAccessBatch,
  canAccessBox,
  canAccessRequisition,
  canAccessPO,
  canAccessShipment,
  canAccessAlarm,
  getBoxRoutingEntities,
  getNotificationRecipientsForBox
};
