/** Annual customer contracts and their recurring service appointments. */

function createAnnualContract(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['customerId', 'Customer'], ['serviceType', 'Service'],
      ['startDate', 'Start date'], ['endDate', 'End date'],
      ['startTime', 'Start time'], ['endTime', 'End time']
    ]);
    if (missing) return err_(missing);

    var startDate = normalizeDate_(input.startDate);
    var endDate = normalizeDate_(input.endDate);
    var startTime = normalizeTime_(input.startTime);
    var endTime = normalizeTime_(input.endTime);
    if (!isValidDateStr_(startDate) || !isValidDateStr_(endDate)) return err_('اختر تاريخ بداية ونهاية صحيحين.');
    if (endDate < startDate) return err_('تاريخ نهاية العقد يجب أن يكون بعد تاريخ البداية.');
    if (!isValidTimeStr_(startTime) || !isValidTimeStr_(endTime) || endTime <= startTime) {
      return err_('وقت نهاية الزيارة يجب أن يكون بعد وقت البداية.');
    }
    // Visit interval is flexible: either whole months (1/2/3/4/6) or a custom
    // number of days (e.g. 29, 30, 32). Days, when given, take precedence.
    var frequencyDays = str_(input.frequencyDays) === '' ? 0 : Number(input.frequencyDays);
    var frequency = str_(input.frequencyMonths) === '' ? 0 : Number(input.frequencyMonths);
    if (frequencyDays) {
      if (!Number.isInteger(frequencyDays) || frequencyDays < 1 || frequencyDays > 365) {
        return err_('عدد الأيام بين الزيارات يجب أن يكون رقماً صحيحاً من 1 إلى 365.');
      }
      frequency = 0;
    } else if ([1, 2, 3, 4, 6].indexOf(frequency) === -1) {
      return err_('اختر دورية الزيارة بالأشهر (1 أو 2 أو 3 أو 4 أو 6) أو أدخل عدد أيام مخصص بين الزيارات.');
    }
    var serviceSelection = validateServiceSelection_(input.serviceType, readSettingsColumn_('Services'));
    if (!serviceSelection.ok) return err_(serviceSelection.invalid.length
      ? 'One or more selected services are not in Settings: ' + serviceSelection.invalid.join(', ')
      : 'Choose at least one service.');
    var technician = str_(input.technician);
    if (technician) {
      var techError = validateTechnician_(technician);
      if (techError) return err_(techError);
    }
    var customer = findCustomerRow_(input.customerId);
    if (!customer) return err_('العميل غير موجود. حدّث البيانات واختره مرة أخرى.');
    var price = str_(input.pricePerVisit) === '' ? 0 : Number(input.pricePerVisit);
    if (isNaN(price) || price < 0) return err_('سعر الزيارة يجب أن يكون رقماً صحيحاً أو يُترك فارغاً.');
    var paymentStatus = str_(input.paymentStatus) || DEFAULTS.PAYMENT_STATUS;
    if (!isAllowed_(paymentStatus, readSettingsColumn_('Payment Statuses'))) return err_('حالة الدفع غير صحيحة.');

    var saved = withLock_(function () {
      var contractId = generateUniqueId(ID_PREFIX[SHEETS.CONTRACTS], SHEETS.CONTRACTS);
      appendRow_(SHEETS.CONTRACTS, {
        'Contract ID': contractId,
        'Customer ID': str_(customer['Customer ID']),
        'Customer Name': str_(customer['Customer Name']),
        'Service Type': serviceSelection.value,
        'Start Date': startDate,
        'End Date': endDate,
        'Frequency Months': frequency,
        'Frequency Days': frequencyDays || '',
        'Visit Start Time': startTime,
        'Visit End Time': endTime,
        'Technician/Vehicle': technician,
        'Price Per Visit': price,
        'Payment Status': paymentStatus,
        'Contract Status': 'Active',
        'Next Visit Date': '',
        'Notes': str_(input.notes),
        'Created By': currentUserName_(),
        'Created Date': nowStamp_(),
        'Last Updated': nowStamp_()
      });
      clearRuntimeCaches_();
      var generated = generateContractAppointments_(contractId);
      var unassignedText = generated.unassigned.length ? ' منها ' + generated.unassigned.length + ' زيارة بدون فني.' : '';
      return ok_('تم إنشاء العقد ' + contractId + ' وجدولة ' + generated.created.length + ' زيارة.' + unassignedText, {
        contractId: contractId,
        createdAppointments: generated.created,
        skippedVisits: generated.skipped,
        unassignedVisits: generated.unassigned.length,
        nextVisitDate: generated.nextVisitDate
      });
    });
    if (saved.ok) {
      queueCalendarViewRebuild_();
    }
    return saved;
  });
}

function generateContractAppointments(contractId) {
  return handle_(function () {
    var contract = findContractRow_(contractId);
    if (!contract) return err_('العقد غير موجود.');
    if (!sameText_(contract['Contract Status'], 'Active')) return err_('يجب أن يكون العقد نشطاً لإنشاء المواعيد.');
    var generated = withLock_(function () { return generateContractAppointments_(contractId); });
    queueCalendarViewRebuild_();
    return ok_('تم إنشاء ' + generated.created.length + ' موعد وتخطي ' + generated.skipped.length + '.', generated);
  });
}

function generateContractAppointments_(contractId) {
  var contract = findContractRow_(contractId);
  if (!contract) throw new Error('Contract not found.');
  var dates = contractVisitDates_(
    normalizeDate_(contract['Start Date']), normalizeDate_(contract['End Date']),
    Number(contract['Frequency Months']), Number(contract['Frequency Days'])
  ).filter(function (date) { return date >= todayStr_(); });
  var existing = {};
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
    contractAppointmentsFromSupabase_(contractId).forEach(function (entry) {
      existing[entry.dto.appointmentDate] = true;
    });
  } else {
    readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (row) {
      if (sameText_(row['Contract ID'], contractId)) existing[normalizeDate_(row['Appointment Date'])] = true;
    });
  }
  var created = [];
  var skipped = [];
  var unassigned = [];
  var missingDates = dates.filter(function (date) { return !existing[date]; });
  var appointmentIds = missingDates.length ? reserveUniqueIds_(
    ID_PREFIX[SHEETS.APPOINTMENTS], SHEETS.APPOINTMENTS, missingDates.length
  ) : [];
  var nextIdIndex = 0;
  var appointmentRows = [];
  var customer = findCustomerRow_(contract['Customer ID']) || {};
  var contractAddress = selectedCustomerAddress_(customer, 'primary');
  var createdBy = currentUserName_();
  var createdStamp = nowStamp_();
  dates.forEach(function (date) {
    if (existing[date]) return;
    var requestedTechnician = str_(contract['Technician/Vehicle']);
    var assignedTechnician = requestedTechnician;
    var startTime = normalizeTime_(contract['Visit Start Time']);
    var endTime = normalizeTime_(contract['Visit End Time']);
    var conflicts = requestedTechnician ? findConflicts_(requestedTechnician, date, startTime, endTime, '') : [];
    if (conflicts.length) assignedTechnician = '';
    var appointmentId = appointmentIds[nextIdIndex++];
    appointmentRows.push({
      'Appointment ID': appointmentId,
      'Customer ID': str_(contract['Customer ID']),
      'Customer Name': str_(contract['Customer Name']),
      'Phone': str_(customer['Phone']),
      'Service Type': str_(contract['Service Type']),
      'Appointment Date': date,
      'Start Time': startTime,
      'End Time': endTime,
      'Technician/Vehicle': assignedTechnician,
      'Price': Number(contract['Price Per Visit']) || 0,
      'Payment Status': str_(contract['Payment Status']) || DEFAULTS.PAYMENT_STATUS,
      'Appointment Status': DEFAULTS.APPOINTMENT_STATUS,
      'Notes': 'زيارة دورية من العقد ' + contractId + (str_(contract['Notes']) ? ' - ' + str_(contract['Notes']) : '') +
        (!assignedTechnician ? ' - لم يتم تعيين فني بعد.' : ''),
      'Created By': createdBy,
      'Created Date': createdStamp,
      'Calendar Event ID': '',
      'Notification Status': assignedTechnician ? 'Contract schedule - notification deferred.' : 'Unassigned contract visit',
      'Report Status': 'Required',
      'Contract ID': contractId,
      'Visit Type': 'Appointment',
      'Visit Address': contractAddress.address,
      'Visit Google Maps Link': contractAddress.mapsLink,
      'Final Price': '',
      'Payment Method': '',
      'Day Order': nextDayOrder_(date)
    });
    created.push({ appointmentId: appointmentId, date: date, technician: assignedTechnician });
    if (!assignedTechnician) {
      unassigned.push({ date: date, appointmentId: appointmentId,
        reason: conflicts.length ? conflictMessage_(requestedTechnician, conflicts) : 'No technician selected for the contract.' });
    }
    existing[date] = true;
  });
  // Annual contracts can create several visits at once. One batch write keeps
  // that operation fast and sends the complete group to Supabase in one call.
  if (appointmentRows.length) appendRows_(SHEETS.APPOINTMENTS, appointmentRows);
  clearRuntimeCaches_();
  var nextVisitDate = refreshContractNextVisit_(contractId);
  return { contractId: contractId, created: created, skipped: skipped, unassigned: unassigned, nextVisitDate: nextVisitDate };
}

function nextContractAppointmentNumber_() {
  var rows = readTable_(SHEETS.APPOINTMENTS).rows;
  var max = 0;
  rows.forEach(function (row) {
    var match = str_(row['Appointment ID']).match(/(\d+)\s*$/);
    if (match) max = Math.max(max, Number(match[1]) || 0);
  });
  return max + 1;
}

function getContracts(filters) {
  return handle_(function () {
    if (supabasePrimaryEnabledForSheet_(SHEETS.CONTRACTS)) return getContractsFromSupabase_(filters || {});
    filters = filters || {};
    var status = str_(filters.status);
    var query = str_(filters.query).toLowerCase();
    var appointments = readTable_(SHEETS.APPOINTMENTS).rows.map(toAppointmentDto_);
    var list = readTable_(SHEETS.CONTRACTS).rows.map(function (row) {
      var dto = toContractDto_(row);
      var linked = appointments.filter(function (a) { return sameText_(a.contractId, dto.contractId); });
      dto.scheduledVisits = linked.length;
      dto.completedVisits = linked.filter(function (a) { return sameText_(a.appointmentStatus, 'Completed'); }).length;
      dto.upcomingVisits = linked.filter(function (a) {
        return a.appointmentDate >= todayStr_() && !sameText_(a.appointmentStatus, 'Cancelled');
      }).length;
      return dto;
    }).filter(function (contract) {
      if (status && !sameText_(contract.status, status)) return false;
      if (query) {
        var text = [contract.contractId, contract.customerId, contract.customerName,
          contract.serviceType, contract.technician].join(' ').toLowerCase();
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (a.status === 'Active' && b.status !== 'Active') return -1;
      if (a.status !== 'Active' && b.status === 'Active') return 1;
      return (a.nextVisitDate || '9999') < (b.nextVisitDate || '9999') ? -1 : 1;
    });
    return ok_('', {
      contracts: list,
      counts: {
        total: list.length,
        active: list.filter(function (c) { return sameText_(c.status, 'Active'); }).length,
        paused: list.filter(function (c) { return sameText_(c.status, 'Paused'); }).length,
        dueSoon: list.filter(function (c) {
          return c.status === 'Active' && c.nextVisitDate && c.nextVisitDate <= addDaysStr_(todayStr_(), 30);
        }).length
      }
    });
  });
}

function getContractDetails(contractId) {
  return handle_(function () {
    if (supabasePrimaryEnabledForSheet_(SHEETS.CONTRACTS)) return getContractDetailsFromSupabase_(contractId);
    var row = findContractRow_(contractId);
    if (!row) return err_('العقد غير موجود.');
    var appointments = readTable_(SHEETS.APPOINTMENTS).rows.map(toAppointmentDto_)
      .filter(function (a) { return sameText_(a.contractId, contractId); })
      .sort(compareBySlot_);
    var scheduledDates = {};
    appointments.forEach(function (a) { scheduledDates[a.appointmentDate] = true; });
    var missingVisits = contractVisitDates_(normalizeDate_(row['Start Date']), normalizeDate_(row['End Date']), Number(row['Frequency Months']), Number(row['Frequency Days']))
      .filter(function (date) { return date >= todayStr_() && !scheduledDates[date]; })
      .map(function (date) {
        var conflicts = findConflicts_(str_(row['Technician/Vehicle']), date, normalizeTime_(row['Visit Start Time']), normalizeTime_(row['Visit End Time']), '');
        return { date: date, reason: conflicts.length ? conflictMessage_(str_(row['Technician/Vehicle']), conflicts) : 'Not scheduled yet.' };
      });
    return ok_('', { contract: toContractDto_(row), appointments: appointments, missingVisits: missingVisits });
  });
}

function updateContractStatus(contractId, status) {
  return handle_(function () {
    if (!isAllowed_(status, CONTRACT_STATUSES)) return err_('حالة العقد غير صحيحة.');
    var row = findContractRow_(contractId);
    if (!row) return err_('العقد غير موجود.');
    updateRow_(SHEETS.CONTRACTS, row._row, {
      'Contract Status': status,
      'Last Updated': nowStamp_()
    });
    if (sameText_(status, 'Cancelled')) {
      var contractAppointmentRows = supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)
        ? contractAppointmentsFromSupabase_(contractId).map(function (entry) { return entry.sheetRow; })
        : readTable_(SHEETS.APPOINTMENTS).rows;
      contractAppointmentRows.forEach(function (appointment) {
        if (!sameText_(appointment['Contract ID'], contractId)) return;
        if (normalizeDate_(appointment['Appointment Date']) < todayStr_()) return;
        if (sameText_(appointment['Appointment Status'], 'Completed')) return;
        updateRow_(SHEETS.APPOINTMENTS, appointment._row, { 'Appointment Status': 'Cancelled' });
      });
      queueCalendarViewRebuild_();
    }
    if (sameText_(status, 'Active')) {
      withLock_(function () { return generateContractAppointments_(contractId); });
      queueCalendarViewRebuild_();
    }
    refreshContractNextVisit_(contractId);
    return ok_('تم تحديث حالة العقد.', { contractId: contractId, status: status });
  });
}

function contractVisitDates_(startDate, endDate, frequencyMonths, frequencyDays) {
  var days = Number(frequencyDays) || 0;
  var dates = [];
  // Custom day interval: keep adding N days from the start until the end date.
  if (days > 0) {
    for (var i = 0; i < 400; i++) {
      var d = addDaysStr_(startDate, i * days);
      if (d > endDate) break;
      dates.push(d);
    }
    return dates;
  }
  // Monthly interval: same day-of-month each cycle, clamped to month length.
  var parts = String(startDate).split('-').map(Number);
  for (var index = 0; index < 60; index++) {
    var targetMonth = parts[1] - 1 + index * frequencyMonths;
    var year = parts[0] + Math.floor(targetMonth / 12);
    var month = ((targetMonth % 12) + 12) % 12;
    var lastDay = new Date(year, month + 1, 0).getDate();
    var day = Math.min(parts[2], lastDay);
    var date = year + '-' + padNum_(month + 1, 2) + '-' + padNum_(day, 2);
    if (date > endDate) break;
    dates.push(date);
  }
  return dates;
}

function refreshContractNextVisit_(contractId) {
  var row = findContractRow_(contractId);
  if (!row) return '';
  var contractRows = supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)
    ? contractAppointmentsFromSupabase_(contractId).map(function (entry) { return entry.sheetRow; })
    : readTable_(SHEETS.APPOINTMENTS).rows;
  var dates = contractRows.filter(function (appointment) {
    return sameText_(appointment['Contract ID'], contractId) &&
      normalizeDate_(appointment['Appointment Date']) >= todayStr_() &&
      !sameText_(appointment['Appointment Status'], 'Cancelled');
  }).map(function (appointment) { return normalizeDate_(appointment['Appointment Date']); }).sort();
  var next = dates[0] || '';
  updateRow_(SHEETS.CONTRACTS, row._row, { 'Next Visit Date': next, 'Last Updated': nowStamp_() });
  return next;
}

function findContractRow_(contractId) {
  if (supabasePrimaryEnabledForSheet_(SHEETS.CONTRACTS)) return findRowByPrimaryKey_(SHEETS.CONTRACTS, contractId);
  var rows = readTable_(SHEETS.CONTRACTS).rows;
  for (var i = 0; i < rows.length; i++) if (sameText_(rows[i]['Contract ID'], contractId)) return rows[i];
  return null;
}

function toContractDto_(row) {
  return {
    contractId: str_(row['Contract ID']), customerId: str_(row['Customer ID']),
    customerName: str_(row['Customer Name']), serviceType: str_(row['Service Type']),
    startDate: normalizeDate_(row['Start Date']), endDate: normalizeDate_(row['End Date']),
    frequencyMonths: Number(row['Frequency Months']) || 0,
    frequencyDays: Number(row['Frequency Days']) || 0,
    startTime: normalizeTime_(row['Visit Start Time']), endTime: normalizeTime_(row['Visit End Time']),
    technician: str_(row['Technician/Vehicle']), pricePerVisit: Number(row['Price Per Visit']) || 0,
    paymentStatus: str_(row['Payment Status']), status: str_(row['Contract Status']),
    nextVisitDate: normalizeDate_(row['Next Visit Date']), notes: str_(row['Notes']),
    createdBy: str_(row['Created By']), createdDate: str_(row['Created Date']), lastUpdated: str_(row['Last Updated'])
  };
}
