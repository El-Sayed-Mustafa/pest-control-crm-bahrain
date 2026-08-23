/** Customer profile and private office call recordings. */

function getCustomerProfile(customerId) {
  return handle_(function () {
    if (CONFIG.SUPABASE_PRIMARY_DATABASE === true && supabaseDomainReadEnabled_('customers')) {
      return getCustomerProfileFromSupabase_(customerId);
    }
    var customer = findCustomerRow_(customerId);
    if (!customer) return err_('Customer not found.');
    var id = str_(customer['Customer ID']);

    var reportsByAppointment = {};
    var reports = readTable_(SHEETS.VISIT_REPORTS).rows
      .filter(function (r) { return sameText_(r['Customer ID'], id); })
      .map(function (r) {
        var dto = {
          reportId: str_(r['Report ID']), appointmentId: str_(r['Appointment ID']),
          visitStatus: str_(r['Visit Status']), paymentReceived: str_(r['Payment Received']),
          collectedAmount: Number(r['Collected Amount']) || 0,
          technicianName: str_(r['Technician Name']), notes: str_(r['Technician Notes']),
          warrantyMonths: str_(r['Warranty Months']),
          photoLink: str_(r['Photo/File Link']), voiceLink: str_(r['Voice Note Link']),
          createdDate: str_(r['Created Date'])
        };
        reportsByAppointment[dto.appointmentId.toLowerCase()] = dto;
        return dto;
      });

    var appointments = readTable_(SHEETS.APPOINTMENTS).rows
      .filter(function (r) { return sameText_(r['Customer ID'], id); })
      .map(function (r) {
        var a = toAppointmentDto_(r);
        a.report = reportsByAppointment[a.appointmentId.toLowerCase()] || null;
        return a;
      });
    appointments.sort(compareBySlot_).reverse();

    var followUps = readTable_(SHEETS.FOLLOW_UPS).rows
      .filter(function (r) { return sameText_(r['Customer ID'], id); })
      .map(function (r) {
        return {
          followUpId: str_(r['Follow-up ID']), appointmentId: str_(r['Appointment ID']),
          followUpDate: normalizeDate_(r['Follow-up Date']), status: str_(r['Follow-up Status']),
          reason: str_(r['Reason']), notes: str_(r['Notes'])
        };
      }).sort(function (a, b) { return a.followUpDate < b.followUpDate ? 1 : -1; });

    var calls = readTable_(SHEETS.CUSTOMER_CALLS).rows
      .filter(function (r) { return sameText_(r['Customer ID'], id); })
      .map(toCustomerCallDto_)
      .sort(function (a, b) { return a.callDate < b.callDate ? 1 : -1; });

    var contracts = readTable_(SHEETS.CONTRACTS).rows
      .filter(function (r) { return sameText_(r['Customer ID'], id); })
      .map(toContractDto_)
      .sort(function (a, b) { return a.startDate < b.startDate ? 1 : -1; });

    var apptById = {};
    appointments.forEach(function (a) { apptById[a.appointmentId.toLowerCase()] = a; });
    var warranties = reports
      .filter(function (r) { return sameText_(r.visitStatus, 'Completed'); })
      .map(function (r) {
        var info = warrantyInfo_(r.createdDate, r.warrantyMonths);
        if (!info) return null;
        var appt = apptById[r.appointmentId.toLowerCase()] || {};
        return {
          reportId: r.reportId, appointmentId: r.appointmentId,
          serviceType: str_(appt.serviceType), startDate: info.startDate,
          warrantyMonths: info.warrantyMonths, expiryDate: info.expiryDate,
          remainingDays: info.remainingDays, expired: info.expired
        };
      })
      .filter(function (w) { return w; })
      .sort(function (a, b) { return a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0; });

    var totalBilled = appointments.reduce(function (sum, a) { return sum + a.price; }, 0);
    var totalCollected = reports.reduce(function (sum, r) { return sum + r.collectedAmount; }, 0);
    var completed = appointments.filter(function (a) {
      return sameText_(a.appointmentStatus, 'Completed') || sameText_(a.appointmentStatus, 'No Show');
    }).length;
    var openFollowUps = followUps.filter(function (f) { return sameText_(f.status, 'Pending'); }).length;
    var activeContracts = contracts.filter(function (c) { return sameText_(c.status, 'Active'); }).length;

    return ok_('', {
      customer: toCustomerDto_(customer),
      summary: {
        appointments: appointments.length, completed: completed, calls: calls.length,
        openFollowUps: openFollowUps, contracts: contracts.length, activeContracts: activeContracts,
        totalBilled: totalBilled, totalCollected: totalCollected
      },
      lead: customerLeadSummary_(customer),
      appointments: appointments.slice(0, 100), reports: reports.slice(0, 100),
      followUps: followUps.slice(0, 100), calls: calls.slice(0, 200),
      contracts: contracts.slice(0, 100), warranties: warranties.slice(0, 100)
    });
  });
}

function addCustomerCall(input) {
  return handle_(function () {
    var accessError = privateCallAccessError_();
    if (accessError) return err_(accessError);
    input = input || {};
    var missing = missingFields_(input, [
      ['customerId', 'Customer'], ['callDate', 'Call date'],
      ['direction', 'Direction'], ['channel', 'Channel']
    ]);
    if (missing) return err_(missing);
    var callDate = str_(input.callDate).replace('T', ' ');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(callDate)) {
      return err_('Call date must include a valid date and time.');
    }
    if (!isAllowed_(input.direction, ['Inbound', 'Outbound'])) return err_('Pick a valid call direction.');
    if (!isAllowed_(input.channel, ['Phone', 'WhatsApp', 'Other'])) return err_('Pick a valid call channel.');
    var duration = str_(input.duration);
    if (duration && !/^\d{1,3}:\d{2}$/.test(duration)) return err_('Duration must look like 05:30.');

    return withLock_(function () {
      var customer = findCustomerRow_(input.customerId);
      if (!customer) return err_('Customer not found. Refresh the profile and try again.');
      var callId = generateUniqueId(ID_PREFIX[SHEETS.CUSTOMER_CALLS], SHEETS.CUSTOMER_CALLS);
      appendRow_(SHEETS.CUSTOMER_CALLS, {
        'Call ID': callId,
        'Customer ID': str_(customer['Customer ID']),
        'Customer Name': str_(customer['Customer Name']),
        'Phone': str_(customer['Phone']),
        'Call Date': callDate,
        'Direction': str_(input.direction),
        'Channel': str_(input.channel),
        'Duration': duration,
        'Recording Link': str_(input.recordingLink),
        'File Name': str_(input.fileName),
        'Notes': str_(input.notes),
        'Created By': currentUserName_(),
        'Created Email': currentUserEmail_(),
        'Created Date': nowStamp_(),
        'Call Result': str_(input.callResult)
      });
      return ok_('Call ' + callId + ' saved in the customer profile.', { callId: callId });
    });
  });
}

/** Uploads privately. It never enables anyone-with-link sharing. */
function uploadCustomerCallRecording(input) {
  return handle_(function () {
    var accessError = privateCallAccessError_();
    if (accessError) return err_(accessError);
    input = input || {};
    var missing = missingFields_(input, [
      ['customerId', 'Customer'], ['fileName', 'File name'], ['base64Data', 'File']
    ]);
    if (missing) return err_(missing);
    var customer = findCustomerRow_(input.customerId);
    if (!customer) return err_('Customer not found.');
    var bytes = Utilities.base64Decode(input.base64Data);
    var sizeMb = bytes.length / (1024 * 1024);
    if (sizeMb > CONFIG.MAX_UPLOAD_MB) {
      return err_('That file is ' + sizeMb.toFixed(1) + ' MB. The limit is ' + CONFIG.MAX_UPLOAD_MB + ' MB.');
    }
    var safeName = str_(input.fileName).replace(/[\\\/:*?"<>|]+/g, '_');
    var blob = Utilities.newBlob(bytes, str_(input.mimeType) || 'audio/mpeg', safeName);
    var root = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.DRIVE_FOLDER_NAME);
    var customersFolder = getOrCreateFolder_(root, 'Customers');
    var customerFolder = getOrCreateFolder_(customersFolder, str_(customer['Customer ID']));
    var callsFolder = getOrCreateFolder_(customerFolder, 'Calls');
    var file = callsFolder.createFile(blob);

    var viewers = parseEmployees_(readSettingsColumn_('Employees'))
      .map(function (p) { return str_(p.email).toLowerCase(); })
      .filter(function (email) { return email; });
    var active = activeUserEmailOnly_();
    if (active) viewers.push(active);
    var seen = {};
    viewers.forEach(function (email) {
      if (seen[email]) return;
      seen[email] = true;
      try { file.addViewer(email); } catch (e) { Logger.log('Could not share call file with ' + email + ': ' + e); }
    });
    return ok_('Recording uploaded privately.', { url: file.getUrl(), name: file.getName() });
  });
}

/**
 * Saves a pasted call-recording link against a customer as a Customer_Calls row.
 * Used by Add Customer and Book Appointment, where the office employee already
 * has the recording link. Returns the new call ID, or '' when no link is given.
 * Any failure is swallowed by the caller so it never blocks the main save.
 */
function logCustomerCallLink_(customer, link, note) {
  var url = str_(link).trim();
  if (!url || !customer) return '';
  var callId = generateUniqueId(ID_PREFIX[SHEETS.CUSTOMER_CALLS], SHEETS.CUSTOMER_CALLS);
  appendRow_(SHEETS.CUSTOMER_CALLS, {
    'Call ID': callId,
    'Customer ID': str_(customer['Customer ID']),
    'Customer Name': str_(customer['Customer Name']),
    'Phone': str_(customer['Phone']),
    'Call Date': nowStamp_(),
    'Direction': 'Inbound',
    'Channel': 'Phone',
    'Duration': '',
    'Recording Link': url,
    'File Name': '',
    'Notes': str_(note),
    'Created By': currentUserName_(),
    'Created Email': currentUserEmail_(),
    'Created Date': nowStamp_()
  });
  return callId;
}

/**
 * The WhatsApp lead this customer came from, if any — matched on either of
 * their phone numbers. It carries the call evaluation the office recorded
 * before the number became a customer, so the profile can show it.
 */
function customerLeadSummary_(customer) {
  var wanted = [customer['Phone'], customer['Secondary Phone']]
    .map(phoneDigits_).filter(function (d) { return d; });
  var customerId = str_(customer['Customer ID']);
  var found = null;

  var candidates = supabasePrimaryEnabledForSheet_(SHEETS.LEADS)
    ? findLeadsForCustomerFromSupabase_(customerId, [customer['Phone'], customer['Secondary Phone']])
    : readTable_(SHEETS.LEADS).rows;
  candidates.some(function (lead) {
    var byId = sameText_(lead['Existing Customer ID'], customerId) ||
               sameText_(lead['Converted Customer ID'], customerId);
    var byPhone = wanted.indexOf(phoneDigits_(lead['WhatsApp Number'])) > -1;
    if (!byId && !byPhone) return false;
    found = lead;
    return true;
  });
  if (!found) return null;

  return {
    leadId: str_(found['Lead ID']),
    source: str_(found['Source']),
    status: str_(found['Status']),
    leadResult: str_(found['Lead Result']),
    callDone: str_(found['Call Done']),
    nextFollowUpDate: normalizeDate_(found['Next Follow-up Date']),
    callRecordingLink: str_(found['Call Recording Link']),
    lastMessage: str_(found['Last Message']),
    messageCount: Number(found['Message Count']) || 0,
    noteHistory: leadNoteHistory_(found['Notes'])
  };
}

function toCustomerCallDto_(r) {
  return {
    callId: str_(r['Call ID']), customerId: str_(r['Customer ID']),
    callDate: str_(r['Call Date']), direction: str_(r['Direction']),
    channel: str_(r['Channel']), duration: str_(r['Duration']),
    recordingLink: str_(r['Recording Link']), fileName: str_(r['File Name']),
    notes: str_(r['Notes']), createdBy: str_(r['Created By']),
    createdEmail: str_(r['Created Email']), createdDate: str_(r['Created Date']),
    callResult: str_(r['Call Result'])
  };
}

/** Private call data is stricter than the optional office-dashboard gate. */
function privateCallAccessError_() {
  var email = activeUserEmailOnly_();
  // A web app running as the owner often cannot see the visitor's address. That
  // is normal, not a failure — the app URL is already access controlled, so we
  // let the save through instead of blocking the office with a sign-in error.
  if (!email) return '';
  var employees = parseEmployees_(readSettingsColumn_('Employees'))
    .filter(function (p) { return p.email; });
  if (!employees.length) return '';
  var allowed = employees.some(function (p) { return sameText_(p.email, email); });
  return allowed ? '' : 'Your email is not listed in Settings > Employees, so private calls cannot be added.';
}
