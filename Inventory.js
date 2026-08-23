/** Simple inventory, technician custody and per-appointment material use. */
function addInventoryItem(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['itemName', 'Item name'], ['category', 'Category'], ['unit', 'Unit']
    ]);
    if (missing) return err_(missing);
    var quantity = Number(input.quantity || 0);
    var minimum = Number(input.minimumLevel || 0);
    if (isNaN(quantity) || quantity < 0) return err_('Quantity must be zero or more.');
    if (isNaN(minimum) || minimum < 0) return err_('Minimum level must be zero or more.');
    if (Math.floor(quantity) !== quantity) return err_('الكمية يجب أن تكون عدداً صحيحاً بدون كسور.');
    if (Math.floor(minimum) !== minimum) return err_('الحد الأدنى يجب أن يكون عدداً صحيحاً بدون كسور.');

    return withLock_(function () {
      var duplicate = readTable_(SHEETS.INVENTORY_ITEMS).rows.some(function (r) {
        return sameText_(r['Item Name'], input.itemName) && sameText_(r['Unit'], input.unit);
      });
      if (duplicate) return err_('That item and unit already exist. Update the existing row instead.');
      var id = generateUniqueId(ID_PREFIX[SHEETS.INVENTORY_ITEMS], SHEETS.INVENTORY_ITEMS);
      appendRow_(SHEETS.INVENTORY_ITEMS, {
        'Item ID': id,
        'Item Name': str_(input.itemName),
        'Category': str_(input.category),
        'Unit': str_(input.unit),
        'Quantity On Hand': quantity,
        'Minimum Level': minimum,
        'Status': DEFAULTS.INVENTORY_STATUS,
        'Notes': str_(input.notes),
        'Last Updated': nowStamp_()
      });
      if (quantity > 0) writeInventoryMovement_({
        technicianId: '', technicianName: '', appointmentId: '',
        itemId: id, itemName: str_(input.itemName), movementType: 'Opening Balance',
        quantity: quantity, unit: str_(input.unit), notes: str_(input.notes),
        createdBy: currentUserName_()
      });
      return ok_('Inventory item ' + id + ' added.', { itemId: id });
    });
  });
}

function getInventoryDashboard() {
  return handle_(function () {
    var items = readTable_(SHEETS.INVENTORY_ITEMS).rows.map(toInventoryItemDto_);
    var stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows.map(toTechnicianStockDto_)
      .filter(function (r) { return r.quantity > 0; });
    var allocations = readTable_(SHEETS.APPOINTMENT_MATERIALS).rows.map(toAllocationDto_)
      .sort(function (a, b) { return a.createdDate < b.createdDate ? 1 : -1; });
    var movements = readTable_(SHEETS.INVENTORY_MOVEMENTS).rows.map(toMovementDto_)
      .sort(function (a, b) { return a.createdDate < b.createdDate ? 1 : -1; })
      .slice(0, 100);
    var low = items.filter(function (i) { return i.status === 'Active' && i.quantityOnHand <= i.minimumLevel; });
    return ok_('', {
      items: items,
      technicianStock: stock,
      allocations: allocations,
      movements: movements,
      lowStock: low,
      counts: {
        activeItems: items.filter(function (i) { return i.status === 'Active'; }).length,
        lowStock: low.length,
        issuedLines: allocations.filter(function (a) { return a.status !== 'Closed'; }).length
      }
    });
  });
}

/** Office gives material/equipment to a technician and optionally links it to a visit. */
function issueInventory(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['technicianId', 'Technician'], ['itemId', 'Item'], ['quantity', 'Quantity']
    ]);
    if (missing) return err_(missing);
    var qty = Number(input.quantity);
    if (isNaN(qty) || qty <= 0) return err_('Quantity must be greater than zero.');
    if (Math.floor(qty) !== qty) return err_('الكمية يجب أن تكون عدداً صحيحاً بدون كسور.');

    return withLock_(function () {
      var tech = findTechnicianById_(input.technicianId);
      if (!tech) return err_('Technician not found.');
      var item = findInventoryItemRow_(input.itemId);
      if (!item) return err_('Inventory item not found.');
      var available = Number(item['Quantity On Hand']) || 0;
      if (qty > available) return err_('Only ' + available + ' ' + str_(item['Unit']) + ' are available.');

      var appointmentId = str_(input.appointmentId);
      if (appointmentId) {
        var appt = findAppointmentRow_(appointmentId);
        if (!appt) return err_('Appointment not found.');
        if (!sameText_(appt['Technician/Vehicle'], tech.name)) {
          return err_('That appointment is assigned to ' + str_(appt['Technician/Vehicle']) + ', not ' + tech.name + '.');
        }
      }

      updateRow_(SHEETS.INVENTORY_ITEMS, item._row, {
        'Quantity On Hand': available - qty,
        'Last Updated': nowStamp_()
      });
      changeTechnicianStock_(tech, item, qty);

      var allocationId = '';
      if (appointmentId) {
        allocationId = generateUniqueId(ID_PREFIX[SHEETS.APPOINTMENT_MATERIALS], SHEETS.APPOINTMENT_MATERIALS);
        appendRow_(SHEETS.APPOINTMENT_MATERIALS, {
          'Allocation ID': allocationId,
          'Appointment ID': appointmentId,
          'Technician ID': tech.technicianId,
          'Technician Name': tech.name,
          'Item ID': str_(item['Item ID']),
          'Item Name': str_(item['Item Name']),
          'Quantity Issued': qty,
          'Quantity Used': 0,
          'Quantity Returned': 0,
          'Quantity Remaining': qty,
          'Unit': str_(item['Unit']),
          'Status': 'Issued',
          'Created By': currentUserName_(),
          'Created Date': nowStamp_(),
          'Updated Date': nowStamp_()
        });
      }

      writeInventoryMovement_({
        technicianId: tech.technicianId, technicianName: tech.name,
        appointmentId: appointmentId, itemId: str_(item['Item ID']),
        itemName: str_(item['Item Name']), movementType: 'Issued to Technician',
        quantity: qty, unit: str_(item['Unit']), notes: str_(input.notes),
        createdBy: currentUserName_()
      });
      return ok_('Stock issued to ' + tech.name + '.', {
        allocationId: allocationId, itemId: str_(item['Item ID']), technicianId: tech.technicianId
      });
    });
  });
}

function getAppointmentMaterials(appointmentId) {
  return handle_(function () {
    var id = str_(appointmentId);
    var list = readTable_(SHEETS.APPOINTMENT_MATERIALS).rows
      .filter(function (r) { return sameText_(r['Appointment ID'], id); })
      .map(toAllocationDto_);
    return ok_('', list);
  });
}

function getTechnicianInventory(technicianId) {
  return handle_(function () {
    var id = str_(technicianId);
    var stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows
      .filter(function (r) { return sameText_(r['Technician ID'], id); })
      .map(toTechnicianStockDto_)
      .filter(function (r) { return r.quantity > 0; });
    return ok_('', stock);
  });
}

/** Must be called while the visit report write lock is already held. */
function applyMaterialUsage_(appointmentId, technicianId, materials, createdBy) {
  materials = Array.isArray(materials) ? materials : [];
  if (!materials.length) return [];
  var summaries = [];

  materials.forEach(function (entry) {
    var allocation = findAllocationRow_(entry.allocationId);
    if (!allocation) throw new Error('Material allocation ' + str_(entry.allocationId) + ' was not found.');
    if (!sameText_(allocation['Appointment ID'], appointmentId)) throw new Error('A material line belongs to another appointment.');
    if (!sameText_(allocation['Technician ID'], technicianId)) throw new Error('A material line belongs to another technician.');

    var issued = Number(allocation['Quantity Issued']) || 0;
    var alreadyUsed = Number(allocation['Quantity Used']) || 0;
    var alreadyReturned = Number(allocation['Quantity Returned']) || 0;
    var available = Math.max(0, issued - alreadyUsed - alreadyReturned);
    var used = Number(entry.used || 0);
    var returned = Number(entry.returned || 0);
    if (isNaN(used) || used < 0 || isNaN(returned) || returned < 0) {
      throw new Error('Used and returned quantities must be zero or more.');
    }
    if (Math.floor(used) !== used || Math.floor(returned) !== returned) {
      throw new Error('الكميات المستخدمة والمرتجعة يجب أن تكون أعداداً صحيحة بدون كسور.');
    }
    if (used + returned > available + 0.000001) {
      throw new Error(str_(allocation['Item Name']) + ': used plus returned is greater than the remaining issued quantity.');
    }

    var item = findInventoryItemRow_(allocation['Item ID']);
    var tech = findTechnicianById_(technicianId);
    if (!item || !tech) throw new Error('The inventory item or technician record is missing.');

    if (used + returned > 0) changeTechnicianStock_(tech, item, -(used + returned));
    if (returned > 0) {
      updateRow_(SHEETS.INVENTORY_ITEMS, item._row, {
        'Quantity On Hand': (Number(item['Quantity On Hand']) || 0) + returned,
        'Last Updated': nowStamp_()
      });
      writeInventoryMovement_({
        technicianId: technicianId, technicianName: tech.name, appointmentId: appointmentId,
        itemId: str_(item['Item ID']), itemName: str_(item['Item Name']),
        movementType: 'Returned to Store', quantity: returned, unit: str_(item['Unit']),
        notes: 'Returned after visit', createdBy: createdBy
      });
    }
    if (used > 0) {
      writeInventoryMovement_({
        technicianId: technicianId, technicianName: tech.name, appointmentId: appointmentId,
        itemId: str_(item['Item ID']), itemName: str_(item['Item Name']),
        movementType: 'Used on Visit', quantity: used, unit: str_(item['Unit']),
        notes: 'Recorded in visit report', createdBy: createdBy
      });
    }

    var totalUsed = alreadyUsed + used;
    var totalReturned = alreadyReturned + returned;
    var remaining = Math.max(0, issued - totalUsed - totalReturned);
    var status = remaining === 0 ? 'Closed' : (totalUsed || totalReturned ? 'Partially Used' : 'Issued');
    updateRow_(SHEETS.APPOINTMENT_MATERIALS, allocation._row, {
      'Quantity Used': totalUsed,
      'Quantity Returned': totalReturned,
      'Quantity Remaining': remaining,
      'Status': status,
      'Updated Date': nowStamp_()
    });
    summaries.push(str_(item['Item Name']) + ': used ' + used + ', returned ' + returned + ', remaining ' + remaining + ' ' + str_(item['Unit']));
  });
  return summaries;
}

function changeTechnicianStock_(tech, item, delta) {
  var row = findTechnicianStockRow_(tech.technicianId, item['Item ID']);
  if (row) {
    var next = (Number(row['Quantity With Technician']) || 0) + Number(delta || 0);
    if (next < -0.000001) throw new Error('The technician does not have enough ' + str_(item['Item Name']) + '.');
    updateRow_(SHEETS.TECHNICIAN_STOCK, row._row, {
      'Quantity With Technician': Math.max(0, next),
      'Last Updated': nowStamp_()
    });
  } else {
    if (Number(delta) < 0) throw new Error('The technician does not have ' + str_(item['Item Name']) + '.');
    appendRow_(SHEETS.TECHNICIAN_STOCK, {
      'Technician ID': tech.technicianId,
      'Technician Name': tech.name,
      'Item ID': str_(item['Item ID']),
      'Item Name': str_(item['Item Name']),
      'Quantity With Technician': Number(delta) || 0,
      'Unit': str_(item['Unit']),
      'Last Updated': nowStamp_()
    });
  }
}

function writeInventoryMovement_(m) {
  var id = generateUniqueId(ID_PREFIX[SHEETS.INVENTORY_MOVEMENTS], SHEETS.INVENTORY_MOVEMENTS);
  appendRow_(SHEETS.INVENTORY_MOVEMENTS, {
    'Movement ID': id,
    'Movement Date': todayStr_(),
    'Technician ID': str_(m.technicianId),
    'Technician Name': str_(m.technicianName),
    'Appointment ID': str_(m.appointmentId),
    'Item ID': str_(m.itemId),
    'Item Name': str_(m.itemName),
    'Movement Type': str_(m.movementType),
    'Quantity': Number(m.quantity) || 0,
    'Unit': str_(m.unit),
    'Notes': str_(m.notes),
    'Created By': str_(m.createdBy) || currentUserName_(),
    'Created Date': nowStamp_()
  });
  return id;
}

function findInventoryItemRow_(itemId) {
  var rows = readTable_(SHEETS.INVENTORY_ITEMS).rows;
  for (var i = 0; i < rows.length; i++) if (sameText_(rows[i]['Item ID'], itemId)) return rows[i];
  return null;
}
function findTechnicianStockRow_(technicianId, itemId) {
  var rows = readTable_(SHEETS.TECHNICIAN_STOCK).rows;
  for (var i = 0; i < rows.length; i++) {
    if (sameText_(rows[i]['Technician ID'], technicianId) && sameText_(rows[i]['Item ID'], itemId)) return rows[i];
  }
  return null;
}
function findAllocationRow_(allocationId) {
  var rows = readTable_(SHEETS.APPOINTMENT_MATERIALS).rows;
  for (var i = 0; i < rows.length; i++) if (sameText_(rows[i]['Allocation ID'], allocationId)) return rows[i];
  return null;
}
function toInventoryItemDto_(r) {
  return {
    itemId: str_(r['Item ID']), itemName: str_(r['Item Name']), category: str_(r['Category']),
    unit: str_(r['Unit']), quantityOnHand: Number(r['Quantity On Hand']) || 0,
    minimumLevel: Number(r['Minimum Level']) || 0, status: str_(r['Status']),
    notes: str_(r['Notes']), lastUpdated: str_(r['Last Updated'])
  };
}
function toTechnicianStockDto_(r) {
  return {
    technicianId: str_(r['Technician ID']), technicianName: str_(r['Technician Name']),
    itemId: str_(r['Item ID']), itemName: str_(r['Item Name']),
    quantity: Number(r['Quantity With Technician']) || 0, unit: str_(r['Unit']),
    lastUpdated: str_(r['Last Updated'])
  };
}
function toAllocationDto_(r) {
  return {
    allocationId: str_(r['Allocation ID']), appointmentId: str_(r['Appointment ID']),
    technicianId: str_(r['Technician ID']), technicianName: str_(r['Technician Name']),
    itemId: str_(r['Item ID']), itemName: str_(r['Item Name']),
    issued: Number(r['Quantity Issued']) || 0, used: Number(r['Quantity Used']) || 0,
    returned: Number(r['Quantity Returned']) || 0, remaining: Number(r['Quantity Remaining']) || 0,
    unit: str_(r['Unit']), status: str_(r['Status']), createdDate: str_(r['Created Date'])
  };
}
function toMovementDto_(r) {
  return {
    movementId: str_(r['Movement ID']), movementDate: normalizeDate_(r['Movement Date']),
    technicianId: str_(r['Technician ID']), technicianName: str_(r['Technician Name']),
    appointmentId: str_(r['Appointment ID']), itemId: str_(r['Item ID']), itemName: str_(r['Item Name']),
    movementType: str_(r['Movement Type']), quantity: Number(r['Quantity']) || 0,
    unit: str_(r['Unit']), notes: str_(r['Notes']), createdBy: str_(r['Created By']),
    createdDate: str_(r['Created Date'])
  };
}
