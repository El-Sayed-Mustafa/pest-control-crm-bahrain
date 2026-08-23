/** Secure technician portal. Every public function resolves a password session. */
function technicianAccessDenialReason_() {
  var tech = currentTechnician_();
  if (!tech) {
    var email = activeUserEmailOnly_();
    if (email) return email + ' is not linked to a technician in Technicians_Vehicles.';
    return 'Open the personal technician portal link sent to the technician email or copied from the office technician profile.';
  }
  if (!isAllowed_(tech.status, BOOKABLE_TECH_STATUSES)) return tech.name + ' is not Active.';
  return '';
}

function getTechnicianBootstrapData(sessionToken) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('انتهت جلسة الدخول. سجل الدخول مرة أخرى.');
    var today = todayStr_();
    if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
      var fast = getTechnicianBootstrapFromSupabase_(tech);
      return ok_('', {
        appName:CONFIG.APP_NAME, technician:tech,
        settings:{
          today:today,currency:CONFIG.CURRENCY,currencyDecimals:CONFIG.CURRENCY_DECIMALS,locale:CONFIG.LOCALE,
          visitStatuses:readSettingsColumn_('Visit Statuses'),notCompletedReasons:notCompletedReasons_(),yesNo:YES_NO,
          paymentMethods:readSettingsColumn_('Payment Methods'),expenseCategories:readSettingsColumn_('Expense Categories'),
          maxUploadMb:CONFIG.MAX_UPLOAD_MB
        },
        summary:fast.summary,nextAppointment:fast.nextAppointment
      });
    }
    var appointments = myAppointmentsFor_(tech);
    var reports = {};
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) { reports[str_(r['Appointment ID']).toLowerCase()] = true; });
    var todayJobs = appointments.filter(function (a) { return a.appointmentDate === today && !sameText_(a.appointmentStatus, 'Cancelled'); });
    var pendingReports = appointments.filter(function (a) {
      return a.appointmentDate <= today && !sameText_(a.appointmentStatus, 'Cancelled') && !reports[a.appointmentId.toLowerCase()];
    });
    var stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows
      .filter(function (r) { return sameText_(r['Technician ID'], tech.technicianId) && Number(r['Quantity With Technician']) > 0; })
      .map(toTechnicianStockDto_);
    var expenses = readTable_(SHEETS.EXPENSES).rows
      .filter(function (r) { return sameText_(r['Technician ID'], tech.technicianId); })
      .map(toExpenseDto_);
    var month = today.slice(0, 7);
    var monthExpense = expenses.filter(function (e) { return e.expenseDate.indexOf(month) === 0; })
      .reduce(function (sum, e) { return sum + e.amount; }, 0);

    return ok_('', {
      appName: CONFIG.APP_NAME,
      technician: tech,
      settings: {
        today: today,
        currency: CONFIG.CURRENCY,
        currencyDecimals: CONFIG.CURRENCY_DECIMALS,
        locale: CONFIG.LOCALE,
        visitStatuses: readSettingsColumn_('Visit Statuses'),
        notCompletedReasons: notCompletedReasons_(),
        yesNo: YES_NO,
        paymentMethods: readSettingsColumn_('Payment Methods'),
        expenseCategories: readSettingsColumn_('Expense Categories'),
        maxUploadMb: CONFIG.MAX_UPLOAD_MB
      },
      summary: {
        todayAppointments: todayJobs.length,
        pendingReports: pendingReports.length,
        stockLines: stock.length,
        monthExpenses: monthExpense
      },
      nextAppointment: appointments.filter(function (a) {
        return !sameText_(a.appointmentStatus, 'Cancelled') &&
          (a.appointmentDate > today || (a.appointmentDate === today && a.endMinutes >= nowMinutes_()));
      }).sort(compareBySlot_)[0] || null
    });
  });
}

function getMyAppointments(sessionToken, filters) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    filters = filters || {};
    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var status = str_(filters.status);
    var list = myAppointmentsFor_(tech, filters).filter(function (a) {
      if (from && a.appointmentDate < from) return false;
      if (to && a.appointmentDate > to) return false;
      if (status && !sameText_(a.appointmentStatus, status)) return false;
      return true;
    });
    return ok_('', list);
  });
}

function getMyAppointmentById(sessionToken, appointmentId) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    var a = myAppointmentById_(tech, appointmentId);
    if (!a) return err_('Appointment not found or not assigned to you.');
    a.materials = technicianAppointmentMaterials_(tech, [a.appointmentId]);
    var reports = getVisitReports(a.appointmentId);
    a.report = reports.ok && reports.data.length ? reports.data[0] : null;
    return ok_('', a);
  });
}

function updateMyAppointmentStatus(sessionToken, appointmentId, status) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    var allowed = ['Confirmed', 'In Progress'];
    if (!isAllowed_(status, allowed)) {
      return err_('Use the visit report to complete or close an appointment.');
    }
    var a = myAppointmentById_(tech, appointmentId);
    if (!a) return err_('Appointment not found or not assigned to you.');
    return updateAppointmentStatus(a.appointmentId, status, 'Updated from technician portal');
  });
}

function getMyReportAppointments(sessionToken) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    var today = todayStr_();
    var list;
    if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
      list = myAppointmentsFor_(tech, { dateTo:today, unreportedOnly:true, limit:700 }).sort(compareBySlot_).reverse();
    } else {
      var reported = {};
      readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) { reported[str_(r['Appointment ID']).toLowerCase()] = true; });
      list = myAppointmentsFor_(tech).filter(function (a) {
        return a.appointmentDate <= today && !sameText_(a.appointmentStatus, 'Cancelled') && !reported[a.appointmentId.toLowerCase()];
      }).sort(compareBySlot_).reverse();
    }
    var materialsByAppointment = {};
    technicianAppointmentMaterials_(tech, list.map(function (a) { return a.appointmentId; })).forEach(function (item) {
      var key = str_(item.appointmentId).toLowerCase();
      if (!materialsByAppointment[key]) materialsByAppointment[key] = [];
      materialsByAppointment[key].push(item);
    });
    list.forEach(function (a) { a.materials = materialsByAppointment[a.appointmentId.toLowerCase()] || []; });
    return ok_('', list);
  });
}

function submitTechnicianVisitReport(sessionToken, input) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    input = input || {};
    var a = myAppointmentById_(tech, input.appointmentId);
    if (!a) return err_('Appointment not found or not assigned to you.');
    input.technicianId = tech.technicianId;
    input.createdBy = tech.name;
    return addVisitReport(input);
  });
}

/** The reports this technician filed, newest first. */
function getMyVisitReports(sessionToken) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');

    if (supabasePrimaryEnabledForSheet_(SHEETS.VISIT_REPORTS)) {
      return ok_('', getTechnicianReportsFromSupabase_(tech));
    }

    var appts = {};
    readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (a) {
      appts[str_(a['Appointment ID']).toLowerCase()] = a;
    });

    var list = readTable_(SHEETS.VISIT_REPORTS).rows
      .filter(function (r) { return technicianOwnsReport_(r, tech); })
      .map(function (r) {
        var a = appts[str_(r['Appointment ID']).toLowerCase()] || {};
        return {
          reportId: str_(r['Report ID']),
          appointmentId: str_(r['Appointment ID']),
          customerName: str_(a['Customer Name']),
          serviceType: str_(a['Service Type']),
          appointmentDate: normalizeDate_(a['Appointment Date']),
          visitStatus: str_(r['Visit Status']),
          serviceCompleted: str_(r['Service Completed']),
          paymentReceived: str_(r['Payment Received']),
          collectedAmount: Number(r['Collected Amount']) || 0,
          paymentMethod: str_(r['Payment Method']),
          warrantyMonths: str_(r['Warranty Months']),
          technicianNotes: str_(r['Technician Notes']),
          photoLink: str_(r['Photo/File Link']),
          voiceLink: str_(r['Voice Note Link']),
          notCompletedReason: str_(r['Reason Not Completed']),
          createdDate: str_(r['Created Date'])
        };
      })
      .sort(function (a, b) { return str_(a.createdDate) < str_(b.createdDate) ? 1 : -1; });

    return ok_('', list);
  });
}

/** A technician may only touch a report they filed. */
function technicianOwnsReport_(row, tech) {
  var byId = str_(row['Technician ID']);
  if (byId) return sameText_(byId, tech.technicianId);
  return sameText_(str_(row['Technician Name']), tech.name);
}

function findMyReportRow_(tech, reportId) {
  var found = findRowByPrimaryKey_(SHEETS.VISIT_REPORTS, reportId);
  if (!found) return null;
  return technicianOwnsReport_(found, tech) ? found : null;
}

function updateMyVisitReport(sessionToken, input) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    input = input || {};
    var report = findMyReportRow_(tech, str_(input.reportId));
    if (!report) return err_('التقرير غير موجود أو ليس من تقاريرك.');
    return updateVisitReport(input);
  });
}

function deleteMyVisitReport(sessionToken, reportId) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    var report = findMyReportRow_(tech, str_(reportId));
    if (!report) return err_('التقرير غير موجود أو ليس من تقاريرك.');
    return deleteVisitReport(reportId);
  });
}

function getMyInventory(sessionToken) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    return getTechnicianInventory(tech.technicianId);
  });
}

function myAppointmentsFor_(tech, filters) {
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
    return getTechnicianAppointmentsFromSupabase_(tech, filters || {});
  }
  var reported = {};
  readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) { reported[str_(r['Appointment ID']).toLowerCase()] = true; });
  var customers = {};
  readTable_(SHEETS.CUSTOMERS).rows.forEach(function (r) { customers[str_(r['Customer ID'])] = r; });
  var list = readTable_(SHEETS.APPOINTMENTS).rows
    .filter(function (r) { return sameText_(r['Technician/Vehicle'], tech.name); })
    .map(function (r) {
      var a = toAppointmentDto_(r);
      var c = customers[a.customerId];
      a.address = a.address || (c ? str_(c['Address']) : '');
      a.area = c ? str_(c['Area']) : '';
      a.secondaryPhone = c ? str_(c['Secondary Phone']) : '';
      a.mapsLink = a.mapsLink || (c ? customerMapsLink_(c['Google Maps Link'], a.address, a.area) : '');
      a.hasReport = !!reported[a.appointmentId.toLowerCase()];
      return a;
    });
  list.sort(compareBySlot_);
  return list;
}

function myAppointmentById_(tech, appointmentId) {
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
    var rows = supabaseSelect_('crm_appointments', {
      select:SUPABASE_APPOINTMENT_SELECT_,appointment_id:'eq.' + str_(appointmentId),
      technician_vehicle:'eq.' + tech.name,limit:1
    });
    if (!rows.length) return null;
    var customer = supabaseSelect_('crm_customers', {
      select:'secondary_phone,area,address,google_maps_link',customer_id:'eq.' + str_(rows[0].customer_id),limit:1
    })[0] || {};
    rows[0].secondary_phone = customer.secondary_phone;
    rows[0].customer_area = customer.area;
    rows[0].resolved_address = rows[0].visit_address || customer.address;
    rows[0].resolved_maps_link = rows[0].visit_google_maps_link || customer.google_maps_link;
    rows[0].has_report = visitReportExistsForAppointmentFromSupabase_(appointmentId);
    return supabaseTechnicianAppointmentDto_(rows[0]);
  }
  var list = myAppointmentsFor_(tech);
  for (var i = 0; i < list.length; i++) if (sameText_(list[i].appointmentId, appointmentId)) return list[i];
  return null;
}

function technicianAppointmentMaterials_(tech, appointmentIds) {
  var ids = (appointmentIds || []).map(str_).filter(Boolean);
  if (!ids.length) return [];
  if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENT_MATERIALS)) {
    var meta = supabaseSheetMeta_()[SHEETS.APPOINTMENT_MATERIALS];
    var result = [];
    for (var offset = 0; offset < ids.length; offset += 100) {
      var group = ids.slice(offset, offset + 100);
      var query = { select:'*',appointment_id:'in.(' + group.join(',') + ')',limit:1000 };
      if (tech.technicianId) query.technician_id = 'eq.' + tech.technicianId;
      result = result.concat(supabaseSelect_('crm_appointment_materials', query));
    }
    return result.map(function (row) { return toAllocationDto_(supabaseRowToSheetObject_(meta, row)); });
  }
  var wanted = {};
  ids.forEach(function (id) { wanted[id.toLowerCase()] = true; });
  return readTable_(SHEETS.APPOINTMENT_MATERIALS).rows
    .filter(function (r) { return wanted[str_(r['Appointment ID']).toLowerCase()] && sameText_(r['Technician ID'], tech.technicianId); })
    .map(toAllocationDto_);
}
