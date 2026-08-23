/**
 * ============================================================================
 *  SERVICE CRM — Customers.gs
 * ============================================================================
 */

/**
 * Saves a new customer.
 *
 * @param {Object} input
 *   {string} customerName  required
 *   {string} phone         required
 *   {string} area
 *   {string} address
 *   {string} googleMapsLink  left blank -> generated from the address
 *   {string} leadSource
 *   {string} notes
 * @return {Object} { ok, message, data: { customerId, customerName, phone } }
 */
function addCustomer(input) {
  return handle_(function () {
    input = input || {};

    var missing = missingFields_(input, [
      ['customerName', 'Customer name'],
      ['phone', 'Phone']
    ]);
    if (missing) return err_(missing);

    var name = str_(input.customerName);
    var phone = normalizePhone_(input.phone);
    var secondaryPhone = str_(input.secondaryPhone) ? normalizePhone_(input.secondaryPhone) : '';
    if (secondaryPhone && digitsOf_(secondaryPhone) === digitsOf_(phone)) {
      return err_('The second phone number must be different from the primary phone number.');
    }

    return withLock_(function () {
      // A repeat customer phoning in should not become a second record.
      var existing = findCustomerByPhone_(phone);
      if (existing) {
        return err_(
          'That phone number already belongs to ' + existing['Customer Name'] +
          ' (' + existing['Customer ID'] + '). Book the appointment against that customer, ' +
          'or use a different number.',
          { customerId: existing['Customer ID'] }
        );
      }
      var secondaryOwner = secondaryPhone ? findCustomerByPhone_(secondaryPhone) : null;
      if (secondaryOwner) {
        return err_('The second phone number already belongs to ' + secondaryOwner['Customer Name'] +
          ' (' + secondaryOwner['Customer ID'] + ').', { customerId: secondaryOwner['Customer ID'] });
      }

      var id = generateUniqueId(ID_PREFIX[SHEETS.CUSTOMERS], SHEETS.CUSTOMERS);
      var stamp = nowStamp_();
      var addressData = customerAddress_(input);
      var address = addressData.address;
      var area = str_(input.area);
      var maps = str_(input.googleMapsLink) || buildMapsLink_(address, area);
      var contactStatus = str_(input.contactStatus) || 'Contacted';
      var customerType = str_(input.customerType) || 'Potential';
      var contactStatuses = readSettingsColumn_('Contact Statuses');
      var customerTypes = readSettingsColumn_('Customer Types');
      if (!contactStatuses.length) contactStatuses = ['Not Contacted', 'Contacted'];
      if (!customerTypes.length) customerTypes = ['Potential', 'Interested', 'Customer', 'Not Interested'];
      if (!isAllowed_(contactStatus, contactStatuses)) return err_('The selected contact status is not valid.');
      if (!isAllowed_(customerType, customerTypes)) return err_('The selected customer type is not valid.');

      var record = {
        'Customer ID': id,
        'Customer Name': name,
        'Phone': phone,
        'Area': area,
        'Address': address,
        'Google Maps Link': maps,
        'Lead Source': str_(input.leadSource),
        'Notes': str_(input.notes),
        'Created By': currentUserName_(),
        'Created Date': stamp,
        'Last Updated': stamp,
        'Building': addressData.building,
        'Road': addressData.road,
        'Block': addressData.block,
        'Apartment': addressData.apartment,
        'Secondary Phone': secondaryPhone,
        'Contact Status': contactStatus,
        'Customer Type': customerType,
        'Governorate': str_(input.governorate),
        'Secondary Address': str_(input.secondaryAddress),
        'Address 3': str_(input.address3),
        'Address 4': str_(input.address4),
        'Address 5': str_(input.address5),
        'Secondary Google Maps Link': str_(input.secondaryMapsLink),
        'Google Maps Link 3': str_(input.mapsLink3),
        'Google Maps Link 4': str_(input.mapsLink4),
        'Google Maps Link 5': str_(input.mapsLink5)
      };
      appendRow_(SHEETS.CUSTOMERS, record);
      try { logCustomerCallLink_(record, input.callRecordingLink, 'New customer call link'); }
      catch (callLinkError) { Logger.log('New customer call link save failed: ' + callLinkError); }
      // If this number was already a WhatsApp lead, close the loop on it so the
      // Leads list shows it as a real customer instead of a number still to call.
      try { linkLeadToCustomer_(id, name, [phone, secondaryPhone]); }
      catch (leadLinkError) { Logger.log('Lead link after customer create failed: ' + leadLinkError); }

      return ok_(name + ' saved as ' + id + '.', {
        customerId: id, customerName: name, phone: phone, secondaryPhone: secondaryPhone,
        area: area, address: address, mapsLink: maps,
        building: addressData.building, road: addressData.road,
        block: addressData.block, apartment: addressData.apartment,
        secondaryAddress: str_(input.secondaryAddress),
        address3: str_(input.address3), address4: str_(input.address4),
        address5: str_(input.address5), secondaryMapsLink: str_(input.secondaryMapsLink),
        mapsLink3: str_(input.mapsLink3), mapsLink4: str_(input.mapsLink4),
        mapsLink5: str_(input.mapsLink5), addressOptions: customerAddressOptions_(record),
        contactStatus: contactStatus, customerType: customerType
      });
    });
  });
}

/** Updates one customer without changing the Customer ID or linked history. */
function updateCustomer(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['customerId', 'Customer'], ['customerName', 'Customer name'], ['phone', 'Phone']
    ]);
    if (missing) return err_(missing);

    return withLock_(function () {
      var customer = findCustomerRow_(input.customerId);
      if (!customer) return err_('Customer not found. Refresh the page and try again.');

      var normalizedPhone = normalizePhone_(input.phone);
      var secondaryPhone = str_(input.secondaryPhone) ? normalizePhone_(input.secondaryPhone) : '';
      if (secondaryPhone && digitsOf_(secondaryPhone) === digitsOf_(normalizedPhone)) {
        return err_('The second phone number must be different from the primary phone number.');
      }
      var duplicate = findCustomerByPhone_(normalizedPhone);
      if (duplicate && !sameText_(duplicate['Customer ID'], input.customerId)) {
        return err_('That phone number belongs to ' + duplicate['Customer Name'] +
          ' (' + duplicate['Customer ID'] + ').');
      }
      duplicate = secondaryPhone ? findCustomerByPhone_(secondaryPhone) : null;
      if (duplicate && !sameText_(duplicate['Customer ID'], input.customerId)) {
        return err_('The second phone number belongs to ' + duplicate['Customer Name'] +
          ' (' + duplicate['Customer ID'] + ').');
      }

      var id = str_(customer['Customer ID']);
      var name = str_(input.customerName);
      var phone = normalizedPhone;
      var addressData = customerAddress_(input);
      var address = addressData.address;
      var area = str_(input.area);
      var maps = str_(input.googleMapsLink) || buildMapsLink_(address, area);
      var contactStatus = str_(input.contactStatus) || str_(customer['Contact Status']) || 'Contacted';
      var customerType = str_(input.customerType) || str_(customer['Customer Type']) || 'Potential';
      var contactStatuses = readSettingsColumn_('Contact Statuses');
      var customerTypes = readSettingsColumn_('Customer Types');
      if (!contactStatuses.length) contactStatuses = ['Not Contacted', 'Contacted'];
      if (!customerTypes.length) customerTypes = ['Potential', 'Interested', 'Customer', 'Not Interested'];
      if (!isAllowed_(contactStatus, contactStatuses)) return err_('The selected contact status is not valid.');
      if (!isAllowed_(customerType, customerTypes)) return err_('The selected customer type is not valid.');
      var changes = {
        'Customer Name': name,
        'Phone': phone,
        'Area': area,
        'Address': address,
        'Google Maps Link': maps,
        'Lead Source': str_(input.leadSource),
        'Notes': str_(input.notes),
        'Last Updated': nowStamp_(),
        'Building': addressData.building,
        'Road': addressData.road,
        'Block': addressData.block,
        'Apartment': addressData.apartment,
        'Secondary Phone': secondaryPhone,
        'Contact Status': contactStatus,
        'Customer Type': customerType,
        'Governorate': str_(input.governorate),
        'Secondary Address': str_(input.secondaryAddress),
        'Address 3': str_(input.address3),
        'Address 4': str_(input.address4),
        'Address 5': str_(input.address5),
        'Secondary Google Maps Link': str_(input.secondaryMapsLink),
        'Google Maps Link 3': str_(input.mapsLink3),
        'Google Maps Link 4': str_(input.mapsLink4),
        'Google Maps Link 5': str_(input.mapsLink5)
      };
      updateRow_(SHEETS.CUSTOMERS, customer._row, changes);
      try {
        logCustomerCallLink_(
          { 'Customer ID': id, 'Customer Name': name, 'Phone': phone },
          input.callRecordingLink, 'Customer call link'
        );
      } catch (callLinkError) { Logger.log('Customer call link save failed: ' + callLinkError); }

      // These historical tabs keep a searchable name/phone snapshot. Updating
      // thousands of rows must not hold the Save button; queue it only when the
      // identity actually changed.
      var identityChanged = str_(customer['Customer Name']) !== name ||
        digitsOf_(customer['Phone']) !== digitsOf_(phone) ||
        digitsOf_(customer['Secondary Phone']) !== digitsOf_(secondaryPhone);
      if (identityChanged) queueCustomerIdentitySync_(id, name, phone, [phone, secondaryPhone]);

      return ok_(name + ' updated.', {
        customerId: id, customerName: name, phone: phone, secondaryPhone: secondaryPhone,
        area: changes['Area'], address: address, mapsLink: maps,
        leadSource: changes['Lead Source'], notes: changes['Notes'],
        building: addressData.building, road: addressData.road,
        block: addressData.block, apartment: addressData.apartment,
        secondaryAddress: changes['Secondary Address'], address3: changes['Address 3'],
        address4: changes['Address 4'], address5: changes['Address 5'],
        secondaryMapsLink: changes['Secondary Google Maps Link'],
        mapsLink3: changes['Google Maps Link 3'], mapsLink4: changes['Google Maps Link 4'],
        mapsLink5: changes['Google Maps Link 5'],
        addressOptions: customerAddressOptions_(Object.assign({}, customer, changes)),
        contactStatus: contactStatus, customerType: customerType
      });
    });
  });
}

/**
 * Finds customers by name, phone, area or ID.
 *
 * @param {string} query  free text. Empty returns the most recent customers.
 * @param {number} limit  maximum rows to return. Default 25.
 * @return {Object} { ok, data: [{ customerId, customerName, phone, area, address, mapsLink, notes }] }
 */
function searchCustomers(query, limit) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('customers')) return searchCustomersFromSupabase_(query, limit);
    return searchCustomersFromSheets_(query, limit);
  });
}

function searchCustomersFromSheets_(query, limit) {
    var q = str_(query).toLowerCase();
    limit = limit || 25;

    var rows = readTable_(SHEETS.CUSTOMERS).rows;

    var qDigits = phoneQueryDigits_(query);

    var matches = rows.filter(function (r) {
      if (!q) return true;
      // A phone-shaped query is compared digits-to-digits, so spacing and the
      // leading + never stop a pasted number from matching.
      if (qDigits && phoneFieldsMatch_([r['Phone'], r['Secondary Phone']], qDigits)) return true;
      return [
        r['Customer Name'], r['Phone'], r['Secondary Phone'], r['Area'], r['Customer ID'],
        r['Address'], r['Secondary Address'], r['Address 3'], r['Address 4'], r['Address 5']
      ].some(function (v) { return String(v).toLowerCase().indexOf(q) > -1; });
    });

    // Newest first — the person you just added is the one you are looking for.
    matches.reverse();

    return ok_('', matches.slice(0, limit).map(toCustomerDto_));
}

/** Customer list with registration, appointment and payment filters. */
function getCustomersDashboard(filters) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('customers')) return getCustomersDashboardFromSupabase_(filters || {});
    return buildCustomersDashboardResult_(getCustomerDashboardBase_(), filters || {});
  });
}

function buildCustomersDashboardResult_(base, filters) {
    filters = filters || {};
    var query = str_(filters.query).toLowerCase();
    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var area = str_(filters.area);
    var payment = str_(filters.paymentState);
    var contactStatus = str_(filters.contactStatus);
    var customerType = str_(filters.customerType);
    if (from && !isValidDateStr_(from)) return err_('Choose a valid registration start date.');
    if (to && !isValidDateStr_(to)) return err_('Choose a valid registration end date.');
    if (from && to && from > to) return err_('Registration start date must be before end date.');

    var queryDigits = phoneQueryDigits_(filters.query);

    var list = base.filter(function (customer) {
      if (query) {
        var phoneHit = queryDigits && phoneFieldsMatch_([customer.phone, customer.secondaryPhone], queryDigits);
        if (!phoneHit) {
          var haystack = [customer.customerId, customer.customerName, customer.phone, customer.secondaryPhone,
            customer.area, customer.address, customer.secondaryAddress, customer.address3, customer.address4,
            customer.address5, customer.block, customer.leadSource, customer.contactStatus, customer.customerType].join(' ').toLowerCase();
          if (haystack.indexOf(query) === -1) return false;
        }
      }
      if (from && customer.createdDate < from) return false;
      if (to && customer.createdDate > to) return false;
      if (area && !sameText_(customer.area, area)) return false;
      if (payment && !sameText_(customer.paymentState, payment)) return false;
      if (contactStatus && !sameText_(customer.contactStatus, contactStatus)) return false;
      if (customerType && !sameText_(customer.customerType, customerType)) return false;
      return true;
    });

    list.sort(function (a, b) { return (a.createdDate || '') < (b.createdDate || '') ? 1 : -1; });
    var counts = {
      total: list.length,
      withAppointments: list.filter(function (c) { return c.appointmentCount > 0; }).length,
      paid: list.filter(function (c) { return c.paymentState === 'Paid'; }).length,
      outstanding: list.filter(function (c) { return c.paymentState === 'Outstanding'; }).length,
      noDues: list.filter(function (c) { return c.paymentState === 'No dues'; }).length,
      noAppointments: list.filter(function (c) { return c.paymentState === 'No appointments'; }).length
    };
    // Paged so the office can walk through every customer, not just the first
    // screenful. The counts above always describe the whole filtered set.
    var offset = Math.max(0, Number(filters.offset) || 0);
    var limit = Math.min(Math.max(Number(filters.limit) || 120, 1), 500);
    var page = list.slice(offset, offset + limit);

    return ok_('', {
      customers: page,
      counts: counts,
      totalMatches: list.length,
      offset: offset,
      hasMore: offset + page.length < list.length
    });
}

/** Builds the expensive all-customer aggregate once, then reuses it for filters. */
function getCustomerDashboardBase_() {
    var cachePrefix = 'crm_customer_dashboard_v2_';
    var manifestKey = 'crm_customer_dashboard_manifest_v2';
    var cached = getCachedArrayChunks_(cachePrefix, manifestKey);
    if (cached) return cached;

    var appointmentsByCustomer = {};
    var appointmentSheet = getSheet_(SHEETS.APPOINTMENTS);
    var appointmentCount = Math.max(0, appointmentSheet.getLastRow() - 1);
    var customerIds = appointmentCount ? appointmentSheet.getRange(2, colIndex_(SHEETS.APPOINTMENTS, 'Customer ID'), appointmentCount, 1).getValues() : [];
    var prices = appointmentCount ? appointmentSheet.getRange(2, colIndex_(SHEETS.APPOINTMENTS, 'Price'), appointmentCount, 1).getValues() : [];
    var payments = appointmentCount ? appointmentSheet.getRange(2, colIndex_(SHEETS.APPOINTMENTS, 'Payment Status'), appointmentCount, 1).getValues() : [];
    var statuses = appointmentCount ? appointmentSheet.getRange(2, colIndex_(SHEETS.APPOINTMENTS, 'Appointment Status'), appointmentCount, 1).getValues() : [];
    customerIds.forEach(function (row, index) {
      var id = str_(row[0]).toLowerCase();
      if (!id) return;
      if (!appointmentsByCustomer[id]) appointmentsByCustomer[id] = { count: 0, outstanding: 0, total: 0, paid: 0 };
      var stat = appointmentsByCustomer[id];
      stat.count++;
      var price = Number(prices[index][0]) || 0;
      stat.total += price;
      // The visit report is the real money reference. A completed visit with a
      // price and no payment recorded is outstanding; a completed visit that was
      // settled counts as actually paid. Free visits, no-shows, cancelled,
      // "Not Completed" and not-yet-visited appointments are neither — the
      // customer owes nothing and has paid nothing on them ("No dues").
      var payStatus = str_(payments[index][0]);
      var settled = sameText_(payStatus, 'Paid') || sameText_(payStatus, 'Cash') || sameText_(payStatus, 'Invoiced');
      if (sameText_(statuses[index][0], 'Completed')) {
        if (price > 0 && !settled) stat.outstanding++;
        else if (settled) stat.paid++;
      }
    });

    var base = readTable_(SHEETS.CUSTOMERS).rows.map(function (row) {
      var dto = toCustomerDto_(row);
      var stat = appointmentsByCustomer[dto.customerId.toLowerCase()] || { count: 0, outstanding: 0, total: 0, paid: 0 };
      dto.appointmentCount = stat.count;
      dto.paymentState = !stat.count ? 'No appointments'
        : stat.outstanding ? 'Outstanding'
        : stat.paid ? 'Paid'
        : 'No dues';
      dto.totalBilled = stat.total;
      return dto;
    });
    putCachedArrayChunks_(cachePrefix, manifestKey, base, 100, 600);
    return base;
}

/**
 * One customer by ID.
 * @return {Object} { ok, data: customer|null }
 */
function getCustomerById(customerId) {
  return handle_(function () {
    var row = findCustomerRow_(customerId);
    return row ? ok_('', toCustomerDto_(row)) : err_('No customer found with ID ' + customerId + '.');
  });
}

/** Returns the records that would be removed with a customer. */
function getCustomerDeleteImpact(customerId) {
  return handle_(function () {
    var customer = findCustomerRow_(customerId);
    if (!customer) return err_('Customer not found. Refresh the page and try again.');
    return ok_('', customerDeleteImpact_(str_(customer['Customer ID'])));
  });
}

/**
 * Deletes a customer. Linked CRM history is deleted only after an explicit
 * second confirmation from the browser. Inventory movement audit rows and
 * Drive files are deliberately preserved.
 */
function deleteCustomer(customerId, deleteLinkedData) {
  return handle_(function () {
    return withLock_(function () {
      var customer = findCustomerRow_(customerId);
      if (!customer) return err_('Customer not found. It may already have been deleted.');
      var id = str_(customer['Customer ID']);
      var impact = customerDeleteImpact_(id);
      if (impact.totalLinked && deleteLinkedData !== true) {
        return err_('This customer has linked records. Confirm deleting the customer and linked CRM history.', impact);
      }

      if (supabasePrimaryEnabledForSheet_(SHEETS.CUSTOMERS)) {
        var deletedImpact = deleteCustomerFromSupabasePrimary_(id);
        if (!deletedImpact) return err_('Customer not found.');
        queueCalendarViewRebuild_();
        return ok_('Customer ' + id + ' and linked CRM history were deleted.', { customerId:id,impact:deletedImpact });
      }

      var appointmentRows = readTable_(SHEETS.APPOINTMENTS).rows.filter(function (r) {
        return sameText_(r['Customer ID'], id);
      });
      var appointmentIds = {};
      appointmentRows.forEach(function (r) {
        appointmentIds[str_(r['Appointment ID']).toLowerCase()] = true;
        try { syncAppointmentCalendarStatus_(r['Appointment ID'], 'Cancelled'); }
        catch (e) { Logger.log('Calendar cleanup skipped while deleting customer: ' + e); }
      });

      deleteRowsWhere_(SHEETS.APPOINTMENT_MATERIALS, function (r) {
        return !!appointmentIds[str_(r['Appointment ID']).toLowerCase()];
      });
      [SHEETS.VISIT_REPORTS, SHEETS.FOLLOW_UPS, SHEETS.CUSTOMER_CALLS, SHEETS.CONTRACTS].forEach(function (sheetName) {
        deleteRowsWhere_(sheetName, function (r) { return sameText_(r['Customer ID'], id); });
      });
      deleteRowsWhere_(SHEETS.APPOINTMENTS, function (r) { return sameText_(r['Customer ID'], id); });
      deleteRowsWhere_(SHEETS.CUSTOMERS, function (r) { return sameText_(r['Customer ID'], id); });
      deleteSupabaseCustomerById_(id);
      queueCalendarViewRebuild_();
      return ok_('Customer ' + id + ' and linked CRM history were deleted.', { customerId: id, impact: impact });
    });
  });
}

function customerDeleteImpact_(customerId) {
  if (supabasePrimaryEnabledForSheet_(SHEETS.CUSTOMERS)) {
    return customerDeleteImpactFromSupabase_(customerId) || {
      appointments:0,reports:0,followUps:0,calls:0,contracts:0,totalLinked:0
    };
  }
  var counts = {
    appointments: countCustomerRows_(SHEETS.APPOINTMENTS, customerId),
    reports: countCustomerRows_(SHEETS.VISIT_REPORTS, customerId),
    followUps: countCustomerRows_(SHEETS.FOLLOW_UPS, customerId),
    calls: countCustomerRows_(SHEETS.CUSTOMER_CALLS, customerId),
    contracts: countCustomerRows_(SHEETS.CONTRACTS, customerId)
  };
  counts.totalLinked = counts.appointments + counts.reports + counts.followUps + counts.calls + counts.contracts;
  return counts;
}

function countCustomerRows_(sheetName, customerId) {
  return readTable_(sheetName).rows.filter(function (r) {
    return sameText_(r['Customer ID'], customerId);
  }).length;
}

/** Deletes matching rows from bottom to top so row numbers stay valid. */
function deleteRowsWhere_(sheetName, predicate) {
  var matched = readTable_(sheetName).rows.filter(predicate);
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    return supabasePrimaryDeleteRows_(sheetName, matched);
  }
  var sheet = getSheet_(sheetName);
  var rowNumbers = matched.map(function (r) { return r._row; });
  rowNumbers.sort(function (a, b) { return b - a; }).forEach(function (rowNumber) { sheet.deleteRow(rowNumber); });
  if (rowNumbers.length) clearRuntimeCaches_();
  return rowNumbers.length;
}

/* --------------------------------------------------------------------------
 *  Private
 * ------------------------------------------------------------------------ */

/** Shapes a sheet row into the object the browser expects. */
function toCustomerDto_(r, knownHasAppointment) {
  var area = str_(r['Area']);
  var address = str_(r['Address']);
  var parsed = customerAddress_({
    address: address, building: r['Building'], road: r['Road'],
    block: r['Block'], apartment: r['Apartment']
  });
  return {
    customerId: str_(r['Customer ID']),
    customerName: str_(r['Customer Name']),
    phone: str_(r['Phone']),
    secondaryPhone: str_(r['Secondary Phone']),
    area: area,
    governorate: str_(r['Governorate']),
    address: address,
    secondaryAddress: str_(r['Secondary Address']),
    address3: str_(r['Address 3']),
    address4: str_(r['Address 4']),
    address5: str_(r['Address 5']),
    secondaryMapsLink: str_(r['Secondary Google Maps Link']),
    mapsLink3: str_(r['Google Maps Link 3']),
    mapsLink4: str_(r['Google Maps Link 4']),
    mapsLink5: str_(r['Google Maps Link 5']),
    addressOptions: customerAddressOptions_(r),
    building: parsed.building,
    road: parsed.road,
    block: parsed.block,
    apartment: parsed.apartment,
    mapsLink: customerMapsLink_(r['Google Maps Link'], address, area),
    leadSource: str_(r['Lead Source']),
    contactStatus: str_(r['Contact Status']) || 'Not Contacted',
    // Type follows booking history: a customer with any appointment is a
    // "Customer", otherwise still "Potential" — no longer set by hand.
    customerType: (typeof knownHasAppointment === 'boolean' ? knownHasAppointment
      : customerHasAppointment_(str_(r['Customer ID']))) ? 'Customer' : 'Potential',
    notes: str_(r['Notes']),
    createdDate: normalizeDate_(r['Created Date']),
    lastUpdated: str_(r['Last Updated'])
  };
}

/**
 * Set of Customer IDs that appear on any appointment, built once per execution.
 * Each google.script.run call is a fresh execution, so the cache never goes
 * stale within a request while avoiding a re-scan for every customer row.
 */
var APPOINTMENT_CUSTOMER_IDS_;
function customerHasAppointment_(customerId) {
  var id = str_(customerId).toLowerCase();
  if (!id) return false;
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
    return supabaseSelect_('crm_appointments', {
      select:'appointment_id',customer_id:'eq.' + str_(customerId),limit:1
    }).length > 0;
  }
  if (!APPOINTMENT_CUSTOMER_IDS_) {
    APPOINTMENT_CUSTOMER_IDS_ = {};
    var rows = readTable_(SHEETS.APPOINTMENTS).rows;
    for (var i = 0; i < rows.length; i++) {
      var cid = str_(rows[i]['Customer ID']).toLowerCase();
      if (cid) APPOINTMENT_CUSTOMER_IDS_[cid] = true;
    }
  }
  return !!APPOINTMENT_CUSTOMER_IDS_[id];
}

/** Raw sheet row for a customer ID, or null. */
function findCustomerRow_(customerId) {
  return findRowByPrimaryKey_(SHEETS.CUSTOMERS, customerId);
}

/** Raw sheet row for a phone number, ignoring spaces, dashes and brackets. */
function findCustomerByPhone_(phone) {
  if (supabasePrimaryEnabledForSheet_(SHEETS.CUSTOMERS)) return findCustomerByPhoneFromSupabase_(phone);
  var target = digitsOf_(phone);
  if (!target) return null;
  var rows = readTable_(SHEETS.CUSTOMERS).rows;
  for (var i = 0; i < rows.length; i++) {
    if (digitsOf_(rows[i]['Phone']) === target || digitsOf_(rows[i]['Secondary Phone']) === target) return rows[i];
  }
  return null;
}

/** Synchronizes customer identity copies in a related sheet using one write. */
function syncCustomerIdentity_(sheetName, customerId, customerName, phone) {
  var headers = HEADERS[sheetName];
  var idCol = headers.indexOf('Customer ID');
  var nameCol = headers.indexOf('Customer Name');
  var phoneCol = headers.indexOf('Phone');
  if (idCol < 0 || (nameCol < 0 && phoneCol < 0)) return;

  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    readTable_(sheetName).rows.forEach(function (row) {
      if (!sameText_(row['Customer ID'], customerId)) return;
      var changes = {};
      if (nameCol >= 0 && str_(row['Customer Name']) !== customerName) changes['Customer Name'] = customerName;
      if (phoneCol >= 0 && str_(row['Phone']) !== phone) changes['Phone'] = phone;
      if (Object.keys(changes).length) updateRow_(sheetName, row._row, changes);
    });
    return;
  }

  var sheet = getSheet_(sheetName);
  var rowCount = sheet.getLastRow() - 1;
  if (rowCount < 1) return;
  var range = sheet.getRange(2, 1, rowCount, headers.length);
  var values = range.getValues();
  var changed = false;
  values.forEach(function (row) {
    if (!sameText_(row[idCol], customerId)) return;
    if (nameCol >= 0 && str_(row[nameCol]) !== customerName) {
      row[nameCol] = customerName;
      changed = true;
    }
    if (phoneCol >= 0 && str_(row[phoneCol]) !== phone) {
      row[phoneCol] = phone;
      changed = true;
    }
  });
  if (changed) range.setValues(values);
}

/**
 * Normalises Bahrain numbers before duplicate comparison.
 * These forms are treated as the same number:
 *   +973 3600 1234, 00973 3600 1234 and 36001234.
 * Non-Bahrain international numbers are kept as entered after punctuation is removed.
 */
function digitsOf_(v) {
  var digits = str_(v).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.indexOf('00') === 0) digits = digits.slice(2);
  var country = str_(CONFIG.PHONE_COUNTRY_CODE || '973');
  if (digits.length === 8) return country + digits;
  if (digits.indexOf(country) === 0 && digits.length === country.length + 8) return digits;
  return digits;
}
