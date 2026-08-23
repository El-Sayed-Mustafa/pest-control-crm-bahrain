/**
 * ============================================================================
 *  SERVICE CRM — Appointments.gs
 * ----------------------------------------------------------------------------
 *  The heart of the system. Two rules matter here:
 *
 *  1. A crew cannot be in two places at once. Every booking passes through
 *     checkAppointmentConflict() before it is written.
 *  2. The check and the write happen inside one lock. Without that, two
 *     employees clicking Book at the same second would both pass the check
 *     and both save — the classic double-booking bug.
 * ============================================================================
 */

/**
 * Books an appointment, unless the crew is already busy.
 *
 * @param {Object} input
 *   {string} customerId        required
 *   {string} serviceType       required
 *   {string} appointmentDate   required, "yyyy-MM-dd"
 *   {string} startTime         required, "HH:mm"
 *   {string} endTime           required, "HH:mm"
 *   {string} technician        required, must match a name in Technicians_Vehicles
 *   {number} price
 *   {string} paymentStatus
 *   {string} appointmentStatus
 *   {string} notes
 * @return {Object} { ok, message, data: { appointmentId, ... } }
 */
function createAppointment(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['customerId', 'Customer'], ['serviceType', 'Service'],
      ['appointmentDate', 'Date'], ['technician', 'Technician/Vehicle']
    ]);
    if (missing) return err_(missing);

    var date = normalizeDate_(input.appointmentDate);
    // The time is optional: a visit can be booked for a day and given its exact
    // hour later. Both ends must be supplied together, or both left blank.
    var start = normalizeTime_(input.startTime);
    var end = normalizeTime_(input.endTime);
    var timing = validateOptionalTiming_(date, start, end);
    if (timing) return err_(timing);

    var price = str_(input.price) === '' ? 0 : Number(input.price);
    if (isNaN(price) || price < 0) return err_('Price must be a number, or left empty.');

    var services = readSettingsColumn_('Services');
    var paymentStatuses = readSettingsColumn_('Payment Statuses');
    var appointmentStatuses = readSettingsColumn_('Appointment Statuses');
    var serviceSelection = validateServiceSelection_(input.serviceType, services);
    if (!serviceSelection.ok) return err_(serviceSelection.invalid.length
      ? 'One or more selected services are not in Settings: ' + serviceSelection.invalid.join(', ')
      : 'Choose at least one service.');

    var paymentStatus = str_(input.paymentStatus) || DEFAULTS.PAYMENT_STATUS;
    var apptStatus = str_(input.appointmentStatus) || DEFAULTS.APPOINTMENT_STATUS;
    if (!isAllowed_(paymentStatus, paymentStatuses)) return err_('The selected payment status is not valid.');
    if (!isAllowed_(apptStatus, appointmentStatuses)) return err_('The selected appointment status is not valid.');

    var saved = withLock_(function () {
      var customer = findCustomerRow_(input.customerId);
      if (!customer) return err_('That customer no longer exists. Refresh and pick again.');
      var techCheck = validateTechnician_(input.technician);
      if (techCheck) return err_(techCheck);

      // One visit per customer per day. A second booking on the same date is
      // almost always a duplicate, so it is refused with the existing ID.
      var sameDay = customerAppointmentOnDate_(str_(customer['Customer ID']), date, '');
      if (sameDay) {
        return err_('هذا العميل عنده موعد بالفعل في نفس اليوم (' + str_(sameDay['Appointment ID']) +
          ' الساعة ' + normalizeTime_(sameDay['Start Time']) + '). عدّل الموعد الحالي أو اختر يوماً آخر.',
          { appointmentId: str_(sameDay['Appointment ID']) });
      }

      // A visit with no hour yet cannot clash with anything.
      if (start && end) {
        var conflict = findConflicts_(input.technician, date, start, end, '');
        if (conflict.length) return err_(conflictMessage_(input.technician, conflict), { conflicts: conflict });
      }

      // One call resolves both visit addresses and files any new one into the
      // customer's first empty slot — see applyBookingAddressToCustomer_.
      var visitLocation = applyBookingAddressToCustomer_(customer, input);
      var secondLocation = { address: visitLocation.secondAddress, mapsLink: visitLocation.secondMapsLink };
      var employees = normalizeBookingEmployees_(input.bookingEmployee);
      var id = generateUniqueId(ID_PREFIX[SHEETS.APPOINTMENTS], SHEETS.APPOINTMENTS);
      appendRow_(SHEETS.APPOINTMENTS, {
        'Appointment ID': id,
        'Customer ID': str_(customer['Customer ID']),
        'Customer Name': str_(customer['Customer Name']),
        'Phone': str_(customer['Phone']),
        'Service Type': serviceSelection.value,
        'Appointment Date': date,
        'Start Time': start,
        'End Time': end,
        'Technician/Vehicle': str_(input.technician),
        'Price': price,
        'Payment Status': paymentStatus,
        'Appointment Status': apptStatus,
        'Notes': str_(input.notes),
        'Created By': employees[0] || currentUserName_(),
        'Created Date': nowStamp_(),
        'Calendar Event ID': '',
        'Notification Status': 'Pending',
        'Report Status': 'Required',
        'Contract ID': str_(input.contractId),
        'Visit Type': normalizeVisitType_(input.visitType),
        'Visit Address': visitLocation.address,
        'Visit Google Maps Link': visitLocation.mapsLink,
        'Final Price': '',
        'Payment Method': '',
        'Visit Address 2': secondLocation.address,
        'Visit Google Maps Link 2': secondLocation.mapsLink,
        'Day Order': nextDayOrder_(date),
        'Booking Employees': employees.join(', ')
      });
      try { logCustomerCallLink_(customer, input.callRecordingLink, 'Booking call link'); }
      catch (callLinkError) { Logger.log('Booking call link save failed: ' + callLinkError); }
      queueCalendarViewRebuild_();
      return ok_('', {
        appointmentId: id, appointmentDate: date,
        technician: str_(input.technician), customerName: str_(customer['Customer Name'])
      });
    });

    if (!saved.ok) return saved;
    if (input.suppressNotification === true) {
      saved.data.notification = { email: false, calendar: false, message: 'Contract schedule - notification deferred.' };
      return ok_(saved.data.appointmentId + ' booked for ' + saved.data.customerName + '.', saved.data);
    }
    var notification = queueAppointmentNotification_(saved.data.appointmentId);
    saved.data.notification = notification;
    return ok_(
      saved.data.appointmentId + ' booked for ' + saved.data.customerName + '. ' +
      (notification.message || ''),
      saved.data
    );
  });
}

/**
 * Address entry moved to the Book Appointment screen. When the booker provides
 * address/map details, persist them onto the customer (the source of truth).
 * If nothing is provided, the customer's existing address is left untouched — a
 * blank booking must never wipe a saved address. Runs inside the booking lock.
 */
/**
 * The booking form may name more than one office employee. Returns them as a
 * clean, de-duplicated list; the first is kept as the record's Created By.
 */
function normalizeBookingEmployees_(value) {
  var raw = Array.isArray(value) ? value : str_(value).split(',');
  var seen = {};
  var out = [];
  raw.forEach(function (name) {
    var n = str_(name).trim();
    if (!n) return;
    var key = n.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    out.push(n);
  });
  return out;
}

/**
 * The optional second address for a visit that covers two places. It is read
 * from the customer's saved slots (or typed in) and stored on the appointment
 * only — it never overwrites the customer's own addresses.
 */
function secondVisitLocation_(customer, input) {
  var typed = str_(input.secondVisitAddress).trim();
  var target = str_(input.secondAddressTarget);
  var address = typed;
  var maps = str_(input.secondVisitMapsLink).trim();

  // The office often pastes a Google Maps link instead of writing an address.
  // Treat it as the map link, not as a line of text, so it stays clickable.
  if (/^https?:\/\//i.test(address)) {
    if (!maps) maps = address;
    address = '';
  }

  if (!address && target) {
    var slot = addressSlotFor_(target);
    address = str_(customer[slot.header]);
    if (!maps) {
      var linkHeader = slot.key === 'primary' ? 'Google Maps Link'
        : slot.key === 'secondary' ? 'Secondary Google Maps Link'
        : slot.key === 'third' ? 'Google Maps Link 3'
        : slot.key === 'fourth' ? 'Google Maps Link 4' : 'Google Maps Link 5';
      maps = str_(customer[linkHeader]);
    }
  }
  if (!address) return { address: '', mapsLink: '' };
  if (!maps) maps = buildMapsLink_(address, str_(customer['Area']));
  return { address: address, mapsLink: maps };
}

/**
 * An existing, still-live appointment for this customer on this date, or null.
 * Cancelled visits do not count — rebooking a cancelled day is legitimate.
 */
function customerAppointmentOnDate_(customerId, date, ignoreAppointmentId) {
  if (supabaseDomainReadEnabled_('appointments')) {
    return customerAppointmentOnDateFromSupabase_(customerId, date, ignoreAppointmentId);
  }
  var wanted = normalizeDate_(date);
  var found = null;
  readTable_(SHEETS.APPOINTMENTS).rows.some(function (r) {
    if (!sameText_(r['Customer ID'], customerId)) return false;
    if (ignoreAppointmentId && sameText_(r['Appointment ID'], ignoreAppointmentId)) return false;
    if (normalizeDate_(r['Appointment Date']) !== wanted) return false;
    if (sameText_(r['Appointment Status'], 'Cancelled')) return false;
    found = r;
    return true;
  });
  return found;
}

/**
 * Removes an appointment and everything hanging off it: its visit reports,
 * follow-ups, material allocations and calendar event. Used from the customer
 * profile when a visit was created by mistake.
 */
function deleteAppointment(appointmentId) {
  return handle_(function () {
    var id = str_(appointmentId);
    if (!id) return err_('Appointment ID is required.');

    return withLock_(function () {
      var appt = findAppointmentRow_(id);
      if (!appt) return err_('لم يتم العثور على الموعد. حدّث الصفحة وحاول مرة أخرى.');
      var contractId = str_(appt['Contract ID']);

      // Drop the calendar event first; losing it is not a reason to abort.
      try {
        var eventId = str_(appt['Calendar Event ID']);
        if (eventId && CONFIG.CREATE_CALENDAR_EVENTS) {
          var ev = getDispatchCalendar_().getEventById(eventId);
          if (ev) ev.deleteEvent();
        }
      } catch (calendarError) { Logger.log('Calendar event delete failed for ' + id + ': ' + calendarError); }

      if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
        var deletedImpact = deleteAppointmentFromSupabasePrimary_(id);
        if (!deletedImpact) return err_('لم يتم العثور على الموعد.');
        if (contractId) { try { refreshContractNextVisit_(contractId); } catch (e) { Logger.log('Contract refresh after delete failed: ' + e); } }
        queueCalendarViewRebuild_();
        return ok_('تم حذف الموعد ' + id + ' وكل ما يرتبط به.', {
          appointmentId:id,reports:deletedImpact.reports,followUps:deletedImpact.followUps,materials:deletedImpact.materials
        });
      }

      var reports = deleteRowsWhere_(SHEETS.VISIT_REPORTS, function (r) { return sameText_(r['Appointment ID'], id); });
      var followUps = deleteRowsWhere_(SHEETS.FOLLOW_UPS, function (r) { return sameText_(r['Appointment ID'], id); });
      var materials = deleteRowsWhere_(SHEETS.APPOINTMENT_MATERIALS, function (r) { return sameText_(r['Appointment ID'], id); });
      deleteRowsWhere_(SHEETS.APPOINTMENTS, function (r) { return sameText_(r['Appointment ID'], id); });
      deleteSupabaseAppointmentById_(id);

      clearRuntimeCaches_();
      if (contractId) { try { refreshContractNextVisit_(contractId); } catch (e) { Logger.log('Contract refresh after delete failed: ' + e); } }
      queueCalendarViewRebuild_();

      return ok_('تم حذف الموعد ' + id + ' وكل ما يرتبط به.', {
        appointmentId: id, reports: reports, followUps: followUps, materials: materials
      });
    });
  });
}

function applyBookingAddressToCustomer_(customer, input) {
  // Same contract as the fast path: `addressTarget` is a saved slot key, or
  // 'new' when the form typed a fresh address. A new address is filed into the
  // first EMPTY slot; a slot that already holds an address is never
  // overwritten from a booking. Correcting an address is done in the customer
  // editor, on purpose, so a booking can never quietly rewrite one.
  var changes = {};
  var newSource = str_(input.leadSource);
  if (newSource && !sameText_(newSource, str_(customer['Lead Source']))) changes['Lead Source'] = newSource;

  var SLOTS = [
    { key: 'primary',   header: 'Address',           maps: 'Google Maps Link' },
    { key: 'secondary', header: 'Secondary Address', maps: 'Secondary Google Maps Link' },
    { key: 'third',     header: 'Address 3',         maps: 'Google Maps Link 3' },
    { key: 'fourth',    header: 'Address 4',         maps: 'Google Maps Link 4' },
    { key: 'fifth',     header: 'Address 5',         maps: 'Google Maps Link 5' }
  ];
  var claimed = {};
  function freeSlot() {
    for (var i = 0; i < SLOTS.length; i++) {
      var slot = SLOTS[i];
      if (!str_(customer[slot.header]) && !claimed[slot.key]) { claimed[slot.key] = true; return slot; }
    }
    return null;
  }
  function slotByKey(key) {
    for (var i = 0; i < SLOTS.length; i++) if (SLOTS[i].key === key) return SLOTS[i];
    return null;
  }
  function compose(parts) {
    return [parts.apartment ? 'شقة ' + parts.apartment : '', parts.building ? 'مبنى ' + parts.building : '',
      parts.road ? 'طريق ' + parts.road : '', parts.block ? 'مجمع ' + parts.block : '']
      .filter(function (x) { return x; }).join('، ');
  }
  function resolve(target, parts, typed, maps) {
    if (target && target !== 'new') {
      var saved = slotByKey(target);
      if (saved && str_(customer[saved.header])) {
        return { address: str_(customer[saved.header]), mapsLink: str_(customer[saved.maps]), slot: null };
      }
    }
    var address = compose(parts) || str_(typed);
    if (!address) return { address: '', mapsLink: str_(maps), slot: null };
    return { address: address, mapsLink: str_(maps), slot: freeSlot() };
  }

  var mainParts = { building: str_(input.building), road: str_(input.road),
    block: str_(input.block), apartment: str_(input.apartment) };
  var main = resolve(str_(input.addressTarget), mainParts, input.typedAddress || input.address, input.googleMapsLink);

  var wantsSecond = input.hasSecondAddress === true || str_(input.secondAddressTarget) || str_(input.secondVisitAddress);
  var second = wantsSecond
    ? resolve(str_(input.secondAddressTarget),
        { building: str_(input.secondBuilding), road: str_(input.secondRoad),
          block: str_(input.secondBlock), apartment: str_(input.secondApartment) },
        input.secondVisitAddress, input.secondVisitMapsLink)
    : { address: '', mapsLink: '', slot: null };

  var area = str_(customer['Area']);
  [main, second].forEach(function (part) {
    if (!part.slot || !part.address) return;
    changes[part.slot.header] = part.address;
    changes[part.slot.maps] = part.mapsLink || buildMapsLink_(part.address, area);
    if (part.slot.key === 'primary') {
      changes['Building'] = mainParts.building;
      changes['Road'] = mainParts.road;
      changes['Block'] = mainParts.block;
      changes['Apartment'] = mainParts.apartment;
    }
  });

  if (Object.keys(changes).length) {
    changes['Last Updated'] = nowStamp_();
    updateRow_(SHEETS.CUSTOMERS, customer._row, changes);
    Object.keys(changes).forEach(function (header) { customer[header] = changes[header]; });
  }

  var visitAddress = main.address || str_(customer['Address']);
  var visitMaps = main.mapsLink || customerMapsLink_(customer['Google Maps Link'], visitAddress, area);
  return {
    address: visitAddress, mapsLink: visitMaps,
    secondAddress: second.address, secondMapsLink: second.mapsLink
  };
}

function checkAppointmentConflict(input) {
  return handle_(function () {
    input = input || {};

    var missing = missingFields_(input, [
      ['technician', 'Technician/Vehicle'],
      ['appointmentDate', 'Date'],
      ['startTime', 'Start time'],
      ['endTime', 'End time']
    ]);
    if (missing) return err_(missing);

    var date = normalizeDate_(input.appointmentDate);
    var start = normalizeTime_(input.startTime);
    var end = normalizeTime_(input.endTime);

    var timing = validateTiming_(date, start, end);
    if (timing) return err_(timing);

    var conflicts = findConflicts_(
      input.technician, date, start, end, str_(input.excludeAppointmentId)
    );

    return ok_('', {
      conflict: conflicts.length > 0,
      conflicts: conflicts,
      message: conflicts.length
        ? conflictMessage_(input.technician, conflicts)
        : str_(input.technician) + ' is free from ' + start + ' to ' + end + '.'
    });
  });
}

/**
 * Changes the status of one appointment, and optionally adds a note.
 *
 * @param {string} appointmentId
 * @param {string} newStatus  must exist in Settings > Appointment Statuses
 * @param {string} note       optional, appended to the existing notes with a stamp
 */
function updateAppointmentStatus(appointmentId, newStatus, note) {
  return handle_(function () {
    var id = str_(appointmentId);
    var status = str_(newStatus);
    if (!id) return err_('Appointment ID is required.');
    if (!status) return err_('Pick a status.');

    if (!isAllowed_(status, readSettingsColumn_('Appointment Statuses'))) {
      return err_('"' + status + '" is not in the Appointment Statuses list.');
    }

    return withLock_(function () {
      var row = findAppointmentRow_(id);
      if (!row) return err_('No appointment found with ID ' + id + '.');

      if ((sameText_(status, 'Completed') || sameText_(status, 'No Show')) &&
          !sameText_(row['Report Status'], 'Filed')) {
        return err_('A visit report is required before this appointment can be closed.');
      }

      var changes = { 'Appointment Status': status };

      if (str_(note)) {
        var existing = str_(row['Notes']);
        var line = '[' + nowStamp_() + ' ' + currentUserName_() + '] ' + str_(note);
        changes['Notes'] = existing ? existing + '\n' + line : line;
      }

      updateRow_(SHEETS.APPOINTMENTS, row._row, changes);
      queueCalendarViewRebuild_();
      queueAppointmentCalendarStatus_(id, status);

      return ok_(id + ' is now ' + status + '.', { appointmentId: id, status: status });
    });
  });
}

/** Updates the editable visit details, including its assigned technician. */
function updateAppointment(appointmentId, input) {
  return handle_(function () {
    var id = str_(appointmentId);
    input = input || {};
    if (!id) return err_('Appointment ID is required.');
    var current = findAppointmentRow_(id);
    if (!current) return err_('No appointment found with ID ' + id + '.');

    var customerId = str_(input.customerId) || str_(current['Customer ID']);
    var customer = findCustomerRow_(customerId);
    if (!customer) return err_('The selected customer no longer exists.');
    var service = normalizeServiceSelection_(input.serviceType);
    var date = normalizeDate_(input.appointmentDate);
    var start = normalizeTime_(input.startTime);
    var end = normalizeTime_(input.endTime);
    var technician = str_(input.technician);
    var paymentStatus = str_(input.paymentStatus);
    var appointmentStatus = str_(input.appointmentStatus);
    var price = str_(input.price) === '' ? 0 : Number(input.price);

    if (!service || !date || !paymentStatus || !appointmentStatus) {
      return err_('Service, date, payment status and appointment status are required.');
    }
    var timing = validateOptionalTiming_(date, start, end);
    if (timing) return err_(timing);
    var serviceSelection = validateServiceSelection_(service, readSettingsColumn_('Services'));
    if (!serviceSelection.ok) return err_(serviceSelection.invalid.length
      ? 'One or more selected services are not in Settings: ' + serviceSelection.invalid.join(', ')
      : 'Choose at least one service.');
    service = serviceSelection.value;
    if (!isAllowed_(paymentStatus, readSettingsColumn_('Payment Statuses'))) return err_('The selected payment status is not valid.');
    if (!isAllowed_(appointmentStatus, readSettingsColumn_('Appointment Statuses'))) return err_('The selected appointment status is not valid.');
    if (isNaN(price) || price < 0) return err_('Price must be zero or more.');
    if (technician) {
      var techError = validateTechnician_(technician);
      if (techError) return err_(techError);
      if (start && end) {
        var conflicts = findConflicts_(technician, date, start, end, id);
        if (conflicts.length) return err_(conflictMessage_(technician, conflicts), { conflicts: conflicts });
      }
    }
    if ((sameText_(appointmentStatus, 'Completed') || sameText_(appointmentStatus, 'No Show')) &&
        !sameText_(current['Report Status'], 'Filed')) {
      return err_('A visit report is required before this appointment can be closed.');
    }

    var saved = withLock_(function () {
      var row = findAppointmentRow_(id);
      if (!row) return err_('No appointment found with ID ' + id + '.');
      var editAddress = customerAddress_(input);
      var editMapsInput = str_(input.googleMapsLink);
      var editVisitAddress = editAddress.address || str_(row['Visit Address']);
      var editVisitMaps = editMapsInput || (editVisitAddress ? buildMapsLink_(editVisitAddress, str_(customer['Area'])) : str_(row['Visit Google Maps Link']));
      var previousDate = normalizeDate_(row['Appointment Date']);
      // The second visit address is edited straight on the appointment.
      var second2 = input.secondVisitAddress === undefined
        ? str_(row['Visit Address 2'])
        : str_(input.secondVisitAddress).trim();
      var second2Maps = str_(input.secondVisitMapsLink).trim() || str_(row['Visit Google Maps Link 2']);
      // A pasted map link is a link, not an address line.
      if (/^https?:\/\//i.test(second2)) { second2Maps = second2; second2 = ''; }
      else if (second2 && !second2Maps) second2Maps = buildMapsLink_(second2, str_(customer['Area']));
      var editEmployees = input.bookingEmployee === undefined
        ? normalizeBookingEmployees_(row['Booking Employees'])
        : normalizeBookingEmployees_(input.bookingEmployee);
      updateRow_(SHEETS.APPOINTMENTS, row._row, {
        'Customer ID': str_(customer['Customer ID']),
        'Customer Name': str_(customer['Customer Name']),
        'Phone': str_(customer['Phone']),
        'Service Type': service,
        'Appointment Date': date,
        'Start Time': start,
        'End Time': end,
        'Technician/Vehicle': technician,
        'Price': price,
        'Payment Status': paymentStatus,
        'Appointment Status': appointmentStatus,
        'Notes': str_(input.notes),
        'Notification Status': technician ? 'Appointment updated - notification pending' : 'Unassigned appointment',
        'Visit Address': editVisitAddress,
        'Visit Google Maps Link': editVisitMaps,
        'Visit Address 2': second2,
        'Visit Google Maps Link 2': second2Maps,
        'Booking Employees': editEmployees.join(', ')
      });
      // Moving a visit to another day takes it out of the old day's sequence and
      // puts it at the end of the new one, then both days are renumbered.
      if (previousDate !== date) {
        updateRow_(SHEETS.APPOINTMENTS, row._row, { 'Day Order': nextDayOrder_(date) });
        renumberDay_(previousDate);
      }
      renumberDay_(date);
      // The edit form can also correct the customer's address directly. Unlike
      // booking, this is an explicit edit, so it overwrites the primary address.
      var addr = customerAddress_(input);
      var mapsInput = str_(input.googleMapsLink);
      if (addr.building || addr.road || addr.block || addr.apartment || addr.address || mapsInput) {
        updateRow_(SHEETS.CUSTOMERS, customer._row, {
          'Address': addr.address,
          'Google Maps Link': mapsInput || buildMapsLink_(addr.address, str_(customer['Area'])),
          'Building': addr.building,
          'Road': addr.road,
          'Block': addr.block,
          'Apartment': addr.apartment,
          'Last Updated': nowStamp_()
        });
      }
      clearRuntimeCaches_();
      if (str_(row['Contract ID'])) refreshContractNextVisit_(str_(row['Contract ID']));
      return ok_('Appointment ' + id + ' updated.', {
        appointmentId: id, technician: technician, appointmentDate: date
      });
    });
    if (!saved.ok) return saved;
    queueCalendarViewRebuild_();
    saved.data.notification = queueAppointmentResync_(id);
    var verifiedRow = findAppointmentRow_(id);
    saved.data.portalAssigned = !!(verifiedRow && technician && sameText_(verifiedRow['Technician/Vehicle'], technician));
    saved.data.technicianName = technician;
    return saved;
  });
}

/**
 * Appointments, filtered.
 *
 * @param {Object} filters
 *   {string} dateFrom, dateTo   "yyyy-MM-dd". Either may be omitted.
 *   {string} technician         exact crew name, or '' for all
 *   {string} status             exact status, or '' for all
 *   {string} customerId
 *   {string} query              free text over ID, name, phone, service, notes
 * @return {Object} { ok, data: [appointment] } sorted by date then start time.
 */
function getAppointments(filters) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('appointments')) return getAppointmentsFromSupabase_(filters || {});
    return getAppointmentsFromSheets_(filters || {});
  });
}

function getAppointmentsFromSheets_(filters) {
    filters = filters || {};

    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var tech = str_(filters.technician);
    var status = str_(filters.status);
    if (/^(all|all crews|كل الفرق)$/i.test(tech)) tech = '';
    if (/^(all|all statuses|كل الحالات)$/i.test(status)) status = '';
    var customerId = str_(filters.customerId);
    var q = str_(filters.query).toLowerCase();
    var qDigits = phoneQueryDigits_(filters.query);
    var noTimeOnly = filters.noTimeOnly === true || str_(filters.noTimeOnly).toLowerCase() === 'true';
    var sortAsc = /^asc$/i.test(str_(filters.sortDir || filters.sortOrder));
    var defaultToToday = !from && !to && !sortAsc && filters.includeFuture !== true && str_(filters.includeFuture).toLowerCase() !== 'true';
    if (defaultToToday) to = todayStr_();

    var list = readTable_(SHEETS.APPOINTMENTS).rows
      .map(toAppointmentDto_)
      .filter(function (a) {
        if (from && a.appointmentDate < from) return false;
        if (to && a.appointmentDate > to) return false;
        if (tech && !sameText_(a.technician, tech)) return false;
        if (status && !sameText_(a.appointmentStatus, status)) return false;
        if (customerId && !sameText_(a.customerId, customerId)) return false;
        // "Needs a time" view: only visits booked for a day with no hour yet.
        if (noTimeOnly && a.hasTime) return false;
        if (q) {
          if (qDigits && phoneFieldsMatch_([a.phone], qDigits)) return true;
          var hay = [
            a.appointmentId, a.customerName, a.phone, a.serviceType, a.notes, a.technician,
            a.block, a.address
          ].join(' ').toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });

    list.sort(function (a, b) {
      if (a.appointmentDate !== b.appointmentDate) {
        return sortAsc
          ? (a.appointmentDate < b.appointmentDate ? -1 : 1)
          : (a.appointmentDate > b.appointmentDate ? -1 : 1);
      }
      return compareBySlot_(a, b);
    });
    // Keep the office table responsive after importing years of history.
    // Filters still allow older records to be reached without rendering
    // thousands of rows in the browser at once.
    if (list.length > 500) list = list.slice(0, 500);
    return ok_('', list);
}

/**
 * One appointment by ID, with its customer's address attached — the calendar
 * popup needs the address and map link without a second round trip.
 */
function getAppointmentById(appointmentId) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('appointments')) return getAppointmentByIdFromSupabase_(appointmentId);
    var row = findAppointmentRow_(appointmentId);
    if (!row) return err_('No appointment found with ID ' + str_(appointmentId) + '.');

    var dto = toAppointmentDto_(row);
    var customer = findCustomerRow_(dto.customerId);
    if (customer) {
      var primaryAddress = str_(customer['Address']);
      var rowVisitAddress = str_(row['Visit Address']);
      if (!dto.address) dto.address = str_(customer['Address']);
      var addressOptions = customerAddressOptions_(customer);
      if (!dto.mapsLink) {
        var matchedAddress = null;
        for (var i = 0; i < addressOptions.length; i++) {
          if (sameText_(addressOptions[i].address, dto.address)) {
            matchedAddress = addressOptions[i];
            break;
          }
        }
        dto.mapsLink = matchedAddress
          ? matchedAddress.mapsLink
          : customerMapsLink_(customer['Google Maps Link'], dto.address || str_(customer['Address']), str_(customer['Area']));
      }
      dto.area = str_(customer['Area']);
      dto.addressIsPrimary = !rowVisitAddress || sameText_(dto.address, primaryAddress);
      dto.building = str_(customer['Building']);
      dto.road = str_(customer['Road']);
      dto.block = str_(customer['Block']);
      dto.apartment = str_(customer['Apartment']);
      dto.addressOptions = addressOptions;
    }
    return ok_('', dto);
  });
}

/**
 * Everything the calendar board needs for one day or one week.
 *
 * @param {Object} input { view: 'day'|'week', date: 'yyyy-MM-dd', technician: '' }
 * @return {Object} { ok, data: { view, days:[dateStr], columnsFor, appointments, rangeStart, rangeEnd, technicians } }
 */
function getCalendarAppointments(input) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('appointments')) return getCalendarAppointmentsFromSupabase_(input || {});
    input = input || {};

    var view = (str_(input.view) === 'week') ? 'week' : 'day';
    var anchor = normalizeDate_(input.date) || todayStr_();
    if (!isValidDateStr_(anchor)) return err_('Pick a valid date.');

    var tech = str_(input.technician);

    var days = [];
    if (view === 'day') {
      days = [anchor];
    } else {
      var start = startOfWeekStr_(anchor);
      for (var i = 0; i < 7; i++) days.push(addDaysStr_(start, i));
    }
    var rangeStart = days[0];
    var rangeEnd = days[days.length - 1];

    var appointments = readTable_(SHEETS.APPOINTMENTS).rows
      .map(toAppointmentDto_)
      .filter(function (a) {
        if (a.appointmentDate < rangeStart || a.appointmentDate > rangeEnd) return false;
        if (tech && !sameText_(a.technician, tech)) return false;
        return true;
      });

    appointments.sort(compareBySlot_);

    var technicians = getTechnicians_(true).map(function (t) { return t.name; });

    return ok_('', {
      view: view,
      anchor: anchor,
      days: days.map(function (d) {
        return { date: d, dayName: dayNameOf_(d), isToday: d === todayStr_() };
      }),
      rangeStart: rangeStart,
      rangeEnd: rangeEnd,
      technician: tech,
      technicians: technicians,
      appointments: appointments,
      today: todayStr_(),
      nowMinutes: nowMinutes_()
    });
  });
}

/**
 * The three numbers on the home screen. Not a dashboard — just the counts an
 * office employee would otherwise open three tabs to find.
 */
function getHomeSummary() {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('manager')) return getHomeSummaryFromSupabase_();
    return getHomeSummaryFromSheets_();
  });
}

function getHomeSummaryFromSheets_() {
    var cached = getCachedJson_('crm_home_summary_v2');
    if (cached) return ok_('', cached);
    var today = todayStr_();
    var todayJobs = 0;
    var requiredReports = 0;

    // The appointments table can contain thousands of historical visits. The
    // home screen needs only three columns, so do not build a full object for
    // every row (and previously this happened twice on every cold start).
    var appointmentSheet = getSheet_(SHEETS.APPOINTMENTS);
    var appointmentRowCount = Math.max(0, appointmentSheet.getLastRow() - 1);
    if (appointmentRowCount) {
      var appointmentDates = appointmentSheet.getRange(
        2, colIndex_(SHEETS.APPOINTMENTS, 'Appointment Date'), appointmentRowCount, 1
      ).getValues();
      var appointmentStatuses = appointmentSheet.getRange(
        2, colIndex_(SHEETS.APPOINTMENTS, 'Appointment Status'), appointmentRowCount, 1
      ).getValues();
      var reportStatuses = appointmentSheet.getRange(
        2, colIndex_(SHEETS.APPOINTMENTS, 'Report Status'), appointmentRowCount, 1
      ).getValues();

      for (var i = 0; i < appointmentRowCount; i++) {
        var appointmentDate = normalizeDate_(appointmentDates[i][0]);
        var appointmentStatus = str_(appointmentStatuses[i][0]);
        if (appointmentDate === today &&
            !isAllowed_(appointmentStatus, NON_BLOCKING_STATUSES)) {
          todayJobs++;
        }
        if (appointmentDate && appointmentDate <= today &&
            !sameText_(appointmentStatus, 'Cancelled') &&
            !sameText_(str_(reportStatuses[i][0]), 'Filed')) {
          requiredReports++;
        }
      }
    }

    var followUps = readTable_(SHEETS.FOLLOW_UPS).rows.filter(function (r) {
      return sameText_(r['Follow-up Status'], 'Pending');
    });
    var overdue = followUps.filter(function (r) {
      return normalizeDate_(r['Follow-up Date']) < today;
    }).length;

    var lowStock = readTable_(SHEETS.INVENTORY_ITEMS).rows.filter(function (r) {
      return sameText_(r['Status'], 'Active') && Number(r['Quantity On Hand']) <= Number(r['Minimum Level']);
    }).length;
    var todayExpenses = readTable_(SHEETS.EXPENSES).rows.filter(function (r) {
      return normalizeDate_(r['Expense Date']) === today;
    }).reduce(function (sum, r) { return sum + (Number(r['Amount']) || 0); }, 0);

    var summary = {
      todayAppointments: todayJobs,
      pendingFollowUps: followUps.length,
      overdueFollowUps: overdue,
      requiredReports: requiredReports,
      lowStockItems: lowStock,
      todayExpenses: todayExpenses,
      today: today
    };
    putCachedJson_('crm_home_summary_v2', summary, 30);
    return ok_('', summary);
}

/* ==========================================================================
 *  PRIVATE — conflict detection
 * ========================================================================== */

/**
 * Finds every appointment that overlaps a proposed slot for one crew.
 *
 * Two slots overlap when  newStart < existingEnd  AND  newEnd > existingStart.
 * Touching slots do not overlap: 09:00–10:00 and 10:00–11:00 are both fine,
 * which is exactly how a crew's day is meant to run.
 *
 * Cancelled appointments are ignored — a cancelled job frees the slot.
 *
 * @param {string} technician
 * @param {string} date       "yyyy-MM-dd"
 * @param {string} start      "HH:mm"
 * @param {string} end        "HH:mm"
 * @param {string} excludeId  appointment to ignore (when editing an existing one)
 * @return {Array<Object>} overlapping appointments, earliest first
 */
function findConflicts_(technician, date, start, end, excludeId) {
  if (supabaseDomainReadEnabled_('appointments')) {
    return findAppointmentConflictsFromSupabase_(technician, date, start, end, excludeId);
  }
  var newStart = timeToMinutes_(start);
  var newEnd = timeToMinutes_(end);

  return readTable_(SHEETS.APPOINTMENTS).rows
    .filter(function (r) {
      if (!sameText_(r['Technician/Vehicle'], technician)) return false;
      if (normalizeDate_(r['Appointment Date']) !== date) return false;
      if (excludeId && sameText_(r['Appointment ID'], excludeId)) return false;
      if (isAllowed_(r['Appointment Status'], NON_BLOCKING_STATUSES)) return false;

      var s = timeToMinutes_(r['Start Time']);
      var e = timeToMinutes_(r['End Time']);
      if (isNaN(s) || isNaN(e)) return false; // a broken row must not block work

      return newStart < e && newEnd > s;
    })
    .map(toAppointmentDto_)
    .sort(compareBySlot_);
}

/** Turns a list of clashes into one sentence an employee can act on. */
function conflictMessage_(technician, conflicts) {
  var first = conflicts[0];
  var msg = str_(technician) + ' is already booked from ' + first.startTime + ' to ' +
            first.endTime + ' on ' + first.appointmentDate + ' — ' + first.appointmentId +
            ', ' + first.customerName + ' (' + first.serviceType + ').';
  if (conflicts.length > 1) {
    msg += ' There are ' + (conflicts.length - 1) + ' more clashes in that slot.';
  }
  return msg + ' Pick another time, or another crew.';
}

/** Shared date/time validation for booking and conflict checking. */
/**
 * Timing check that accepts a day with no hour yet. Blank start AND end is
 * fine; one without the other is not, since a half-set slot cannot be booked
 * or checked for clashes.
 */
function validateOptionalTiming_(date, start, end) {
  if (!isValidDateStr_(date)) return 'The date must look like 2026-07-15.';
  var hasStart = str_(start) !== '';
  var hasEnd = str_(end) !== '';
  if (!hasStart && !hasEnd) return '';
  if (hasStart !== hasEnd) return 'أدخل وقت البداية والنهاية معاً، أو اتركهما فارغين لتحديد الوقت لاحقاً.';
  return validateTiming_(date, start, end);
}

/** The next free position for a visit on this date (1-based). */
function nextDayOrder_(date) {
  if (supabaseDomainReadEnabled_('appointments')) return nextAppointmentDayOrderFromSupabase_(date);
  var wanted = normalizeDate_(date);
  var max = 0;
  readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (r) {
    if (normalizeDate_(r['Appointment Date']) !== wanted) return;
    max = Math.max(max, Number(r['Day Order']) || 0);
  });
  return max + 1;
}

/**
 * Renumbers one day 1..N so the office always sees a clean sequence, ordered by
 * the position already stored, then by time, then by ID. Cancelled visits keep
 * their place so the numbering does not jump around when one is restored.
 */
function renumberDay_(date) {
  var wanted = normalizeDate_(date);
  if (!isValidDateStr_(wanted)) return 0;
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
    var result = supabaseRpc_('crm_renumber_appointment_day',{p_date:wanted}) || {count:0,changed:[]};
    var meta = supabaseSheetMeta_()[SHEETS.APPOINTMENTS];
    enqueueSheetBackupsBatch_((result.changed || []).map(function (row) {
      return {operation:'upsert',sheetName:SHEETS.APPOINTMENTS,row:supabaseRowToSheetObject_(meta,row)};
    }));
    clearRuntimeCaches_();
    return Number(result.count) || 0;
  }
  var rows = readTable_(SHEETS.APPOINTMENTS).rows.filter(function (r) {
    return normalizeDate_(r['Appointment Date']) === wanted;
  });
  rows.sort(function (a, b) {
    var ao = Number(a['Day Order']) || 9999;
    var bo = Number(b['Day Order']) || 9999;
    if (ao !== bo) return ao - bo;
    var at = normalizeTime_(a['Start Time']) || '99:99';
    var bt = normalizeTime_(b['Start Time']) || '99:99';
    if (at !== bt) return at < bt ? -1 : 1;
    return str_(a['Appointment ID']) < str_(b['Appointment ID']) ? -1 : 1;
  });
  var changed = [];
  rows.forEach(function (r, i) {
    if (Number(r['Day Order']) !== i + 1) {
      // Keep all local row writes small, then mirror the final rows in one REST
      // request. A busy day must not make the user wait for one HTTP call per visit.
      updateRow_(SHEETS.APPOINTMENTS, r._row, { 'Day Order': i + 1 }, { skipMirror: true });
      r['Day Order'] = i + 1;
      changed.push(r);
    }
  });
  if (changed.length) mirrorSupabaseAppointmentRows_(changed);
  return rows.length;
}

/** Moves one visit to a new position within its day, shuffling the rest. */
function setAppointmentDayOrder(appointmentId, newOrder) {
  return handle_(function () {
    var id = str_(appointmentId);
    var target = Number(newOrder);
    if (!id) return err_('Appointment ID is required.');
    if (!Number.isInteger(target) || target < 1) return err_('رقم الترتيب يجب أن يكون رقماً صحيحاً من 1 فأكثر.');

    return withLock_(function () {
      var appt = findAppointmentRow_(id);
      if (!appt) return err_('لم يتم العثور على الموعد.');
      var date = normalizeDate_(appt['Appointment Date']);
      if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
        var moved = supabaseRpc_('crm_set_appointment_day_order',{p_appointment_id:id,p_target:target});
        if (!moved) return err_('لم يتم العثور على الموعد في هذا اليوم.');
        var meta = supabaseSheetMeta_()[SHEETS.APPOINTMENTS];
        enqueueSheetBackupsBatch_((moved.rows || []).map(function (row) {
          return {operation:'upsert',sheetName:SHEETS.APPOINTMENTS,row:supabaseRowToSheetObject_(meta,row)};
        }));
        clearRuntimeCaches_();
        queueCalendarViewRebuild_();
        return ok_('تم تغيير ترتيب الموعد في يوم ' + moved.date + '.', {
          appointmentId:id,dayOrder:Number(moved.dayOrder)||target
        });
      }
      renumberDay_(date);

      var rows = readTable_(SHEETS.APPOINTMENTS).rows.filter(function (r) {
        return normalizeDate_(r['Appointment Date']) === date;
      }).sort(function (a, b) { return (Number(a['Day Order']) || 0) - (Number(b['Day Order']) || 0); });

      var moving = null;
      var rest = [];
      rows.forEach(function (r) {
        if (sameText_(r['Appointment ID'], id)) moving = r; else rest.push(r);
      });
      if (!moving) return err_('لم يتم العثور على الموعد في هذا اليوم.');

      var position = Math.min(Math.max(target, 1), rows.length) - 1;
      rest.splice(position, 0, moving);
      var changed = [];
      rest.forEach(function (r, i) {
        if (Number(r['Day Order']) !== i + 1) {
          updateRow_(SHEETS.APPOINTMENTS, r._row, { 'Day Order': i + 1 }, { skipMirror: true });
          r['Day Order'] = i + 1;
          changed.push(r);
        }
      });
      if (changed.length) mirrorSupabaseAppointmentRows_(changed);
      clearRuntimeCaches_();
      queueCalendarViewRebuild_();
      return ok_('تم تغيير ترتيب الموعد في يوم ' + date + '.', { appointmentId: id, dayOrder: position + 1 });
    });
  });
}

function validateTiming_(date, start, end) {
  if (!isValidDateStr_(date)) return 'The date must look like 2026-07-15.';
  if (!isValidTimeStr_(start)) return 'The start time must look like 09:30.';
  if (!isValidTimeStr_(end)) return 'The end time must look like 11:00.';
  if (timeToMinutes_(end) <= timeToMinutes_(start)) return 'The end time must be after the start time.';
  return '';
}

/** Confirms a crew exists and is allowed to take bookings. */
function validateTechnician_(name) {
  var tech = findTechnician_(name);
  if (!tech) {
    return '"' + str_(name) + '" is not in the Technicians_Vehicles tab. ' +
           'Add the crew there first.';
  }
  if (!isAllowed_(tech.status, BOOKABLE_TECH_STATUSES)) {
    return tech.name + ' has the status "' + tech.status + '" and cannot take bookings. ' +
           'Set the status to Active in the Technicians_Vehicles tab, or pick another crew.';
  }
  return '';
}

/* ==========================================================================
 *  PRIVATE — shared helpers
 * ========================================================================== */

/** Shapes a sheet row into the object the browser expects. */
function toAppointmentDto_(r) {
  var start = normalizeTime_(r['Start Time']);
  var end = normalizeTime_(r['End Time']);
  // A visit may deliberately be saved without a time. Never return NaN to
  // google.script.run: one NaN inside one appointment can make the whole
  // appointments response unserialisable. 1440 keeps untimed visits at the
  // end of their day and is still a normal, safely serialisable number.
  var hasTime = isValidTimeStr_(start) && isValidTimeStr_(end);
  var startMinutes = hasTime ? timeToMinutes_(start) : 1440;
  var endMinutes = hasTime ? timeToMinutes_(end) : 1440;
  var visitAddress = str_(r['Visit Address']);
  var parsedAddress = parseCustomerAddress_(visitAddress);
  return {
    appointmentId: str_(r['Appointment ID']),
    customerId: str_(r['Customer ID']),
    customerName: str_(r['Customer Name']),
    phone: str_(r['Phone']),
    serviceType: str_(r['Service Type']),
    appointmentDate: normalizeDate_(r['Appointment Date']),
    startTime: start,
    endTime: end,
    startMinutes: startMinutes,
    endMinutes: endMinutes,
    technician: str_(r['Technician/Vehicle']),
    price: Number(r['Price']) || 0,
    finalPrice: str_(r['Final Price']) === '' ? '' : Number(r['Final Price']) || 0,
    paymentStatus: str_(r['Payment Status']),
    paymentMethod: str_(r['Payment Method']),
    appointmentStatus: str_(r['Appointment Status']),
    notes: str_(r['Notes']),
    createdBy: str_(r['Created By']),
    createdDate: str_(r['Created Date']),
    calendarEventId: str_(r['Calendar Event ID']),
    notificationStatus: str_(r['Notification Status']),
    reportStatus: str_(r['Report Status']) || 'Required',
    contractId: str_(r['Contract ID']),
    visitType: normalizeVisitType_(r['Visit Type']),
    address: visitAddress,
    block: parsedAddress.block,
    building: parsedAddress.building,
    road: parsedAddress.road,
    apartment: parsedAddress.apartment,
    mapsLink: str_(r['Visit Google Maps Link']),
    secondAddress: str_(r['Visit Address 2']),
    secondMapsLink: str_(r['Visit Google Maps Link 2']),
    dayOrder: Number(r['Day Order']) || 0,
    bookingEmployees: str_(r['Booking Employees']) || str_(r['Created By']),
    hasTime: hasTime
  };
}

/** One of the three visit purposes. Anything unknown falls back to Appointment. */
function normalizeVisitType_(value) {
  if (sameText_(value, 'Complaint')) return 'Complaint';
  if (sameText_(value, 'Inspection')) return 'Inspection';
  return 'Appointment';
}

/** Sorts by date, then start time, then crew — the order a dispatcher reads. */
function compareBySlot_(a, b) {
  if (a.appointmentDate !== b.appointmentDate) return a.appointmentDate < b.appointmentDate ? -1 : 1;
  // Within a day the office's own numbering wins; visits with no hour yet keep
  // their place instead of all collapsing to the top.
  var ao = Number(a.dayOrder) || 0;
  var bo = Number(b.dayOrder) || 0;
  if (ao && bo && ao !== bo) return ao - bo;
  var am = Number(a.startMinutes);
  var bm = Number(b.startMinutes);
  if (!isFinite(am)) am = 1440;
  if (!isFinite(bm)) bm = 1440;
  if (am !== bm) return am - bm;
  return a.technician < b.technician ? -1 : (a.technician > b.technician ? 1 : 0);
}

/** Raw sheet row for an appointment ID, or null. */
function findAppointmentRow_(appointmentId) {
  return findRowByPrimaryKey_(SHEETS.APPOINTMENTS, appointmentId);
}

/** Minutes since midnight, right now — drives the "now" line on the board. */
function nowMinutes_() {
  var hhmm = Utilities.formatDate(new Date(), tz_(), 'HH:mm');
  return timeToMinutes_(hhmm);
}
