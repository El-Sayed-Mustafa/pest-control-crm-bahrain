/** Office views for technicians, reports and operational KPIs. */
function getTechniciansOverview() {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('technicians')) return getTechniciansOverviewFromSupabase_();
    var today = todayStr_();
    var appointments = readTable_(SHEETS.APPOINTMENTS).rows.map(toAppointmentDto_);
    var reports = {};
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) { reports[str_(r['Appointment ID']).toLowerCase()] = true; });
    var stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows.map(toTechnicianStockDto_);
    var portal = getTechnicianPortalUrl_();
    var list = getTechnicians_(false).map(function (t) {
      var mine = appointments.filter(function (a) { return sameText_(a.technician, t.name); });
      return {
        technicianId: t.technicianId, name: t.name, email: t.email, phone: t.phone,
        vehicle: t.vehicle, type: t.type, status: t.status, notes: t.notes,
        todayAppointments: mine.filter(function (a) { return a.appointmentDate === today && !sameText_(a.appointmentStatus, 'Cancelled'); }).length,
        pendingReports: mine.filter(function (a) { return a.appointmentDate <= today && !sameText_(a.appointmentStatus, 'Cancelled') && !reports[a.appointmentId.toLowerCase()]; }).length,
        stockLines: stock.filter(function (x) { return sameText_(x.technicianId, t.technicianId) && x.quantity > 0; }).length,
        portalUrl: portal
      };
    });
    return ok_('', list);
  });
}

/**
 * Full office-side profile for one technician.
 * It brings together work, reports, follow-ups, expenses and current custody
 * so the office can answer two questions quickly: what has this technician
 * completed, and what still needs action?
 */
function getTechnicianProfile(technicianId) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('technicians')) return getTechnicianProfileFromSupabase_(technicianId);
    var tech = findTechnicianById_(technicianId);
    if (!tech) return err_('Technician not found.');

    var today = todayStr_();
    var month = today.slice(0, 7);
    var nowMinutes = nowMinutes_();

    var customers = {};
    readTable_(SHEETS.CUSTOMERS).rows.forEach(function (r) {
      customers[str_(r['Customer ID'])] = r;
    });

    var reportRows = readTable_(SHEETS.VISIT_REPORTS).rows
      .filter(function (r) {
        return sameText_(r['Technician ID'], tech.technicianId) ||
               (!str_(r['Technician ID']) && sameText_(r['Technician Name'], tech.name));
      })
      .map(function (r) {
        return {
          reportId: str_(r['Report ID']),
          appointmentId: str_(r['Appointment ID']),
          customerId: str_(r['Customer ID']),
          visitStatus: str_(r['Visit Status']),
          serviceCompleted: str_(r['Service Completed']),
          paymentReceived: str_(r['Payment Received']),
          technicianNotes: str_(r['Technician Notes']),
          photoLink: str_(r['Photo/File Link']),
          voiceLink: str_(r['Voice Note Link']),
          createdBy: str_(r['Created By']),
          createdDate: str_(r['Created Date']),
          collectedAmount: Number(r['Collected Amount']) || 0,
          materialsSummary: str_(r['Materials Summary'])
        };
      });
    reportRows.sort(function (a, b) { return a.createdDate < b.createdDate ? 1 : (a.createdDate > b.createdDate ? -1 : 0); });

    var reportByAppointment = {};
    reportRows.forEach(function (r) {
      var key = r.appointmentId.toLowerCase();
      if (key && !reportByAppointment[key]) reportByAppointment[key] = r;
    });

    var appointments = readTable_(SHEETS.APPOINTMENTS).rows
      .filter(function (r) { return sameText_(r['Technician/Vehicle'], tech.name); })
      .map(function (r) {
        var a = toAppointmentDto_(r);
        var customer = customers[a.customerId];
        var report = reportByAppointment[a.appointmentId.toLowerCase()] || null;
        a.address = customer ? str_(customer['Address']) : '';
        a.area = customer ? str_(customer['Area']) : '';
        a.mapsLink = customer ? str_(customer['Google Maps Link']) : '';
        a.hasReport = !!report;
        a.reportId = report ? report.reportId : '';
        a.visitStatus = report ? report.visitStatus : '';
        a.reportCreatedDate = report ? report.createdDate : '';
        a.collectedAmount = report ? report.collectedAmount : 0;
        return a;
      });
    appointments.sort(compareBySlot_);

    var appointmentIds = {};
    appointments.forEach(function (a) { appointmentIds[a.appointmentId.toLowerCase()] = true; });

    var followUps = readTable_(SHEETS.FOLLOW_UPS).rows
      .filter(function (r) {
        var id = str_(r['Appointment ID']).toLowerCase();
        return id && appointmentIds[id];
      })
      .map(function (r) {
        var due = normalizeDate_(r['Follow-up Date']);
        var status = str_(r['Follow-up Status']);
        return {
          followUpId: str_(r['Follow-up ID']),
          appointmentId: str_(r['Appointment ID']),
          customerName: str_(r['Customer Name']),
          phone: str_(r['Phone']),
          followUpDate: due,
          followUpStatus: status,
          reason: str_(r['Reason']),
          notes: str_(r['Notes']),
          overdue: sameText_(status, 'Pending') && due && due < today,
          dueToday: sameText_(status, 'Pending') && due === today
        };
      });
    followUps.sort(function (a, b) {
      if (a.followUpDate !== b.followUpDate) return a.followUpDate < b.followUpDate ? -1 : 1;
      return a.followUpId < b.followUpId ? -1 : 1;
    });

    var expenses = readTable_(SHEETS.EXPENSES).rows
      .filter(function (r) { return sameText_(r['Technician ID'], tech.technicianId); })
      .map(toExpenseDto_);
    expenses.sort(function (a, b) {
      if (a.expenseDate !== b.expenseDate) return a.expenseDate < b.expenseDate ? 1 : -1;
      return a.expenseId < b.expenseId ? 1 : -1;
    });

    var stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows
      .filter(function (r) {
        return sameText_(r['Technician ID'], tech.technicianId) && Number(r['Quantity With Technician']) > 0;
      })
      .map(toTechnicianStockDto_);
    stock.sort(function (a, b) { return a.itemName < b.itemName ? -1 : (a.itemName > b.itemName ? 1 : 0); });

    var allocations = readTable_(SHEETS.APPOINTMENT_MATERIALS).rows
      .filter(function (r) { return sameText_(r['Technician ID'], tech.technicianId); })
      .map(toAllocationDto_)
      .sort(function (a, b) { return a.createdDate < b.createdDate ? 1 : -1; });

    var activeAppointments = appointments.filter(function (a) {
      return !sameText_(a.appointmentStatus, 'Cancelled');
    });
    var upcoming = activeAppointments.filter(function (a) {
      if (a.hasReport || sameText_(a.appointmentStatus, 'Completed') || sameText_(a.appointmentStatus, 'No Show')) return false;
      return a.appointmentDate > today ||
        (a.appointmentDate === today && (isNaN(a.endMinutes) || a.endMinutes >= nowMinutes));
    });
    var completed = activeAppointments.filter(function (a) {
      return sameText_(a.appointmentStatus, 'Completed') || a.hasReport;
    });
    var pendingReports = activeAppointments.filter(function (a) {
      return a.appointmentDate <= today && !a.hasReport;
    });
    var openFollowUps = followUps.filter(function (f) { return sameText_(f.followUpStatus, 'Pending'); });
    var submittedExpenses = expenses.filter(function (e) { return sameText_(e.status, 'Submitted'); });
    var monthExpenses = expenses.filter(function (e) { return e.expenseDate.indexOf(month) === 0; });
    var monthExpenseTotal = monthExpenses.reduce(function (sum, e) { return sum + e.amount; }, 0);
    var monthApprovedTotal = monthExpenses.filter(function (e) { return sameText_(e.status, 'Approved'); })
      .reduce(function (sum, e) { return sum + e.amount; }, 0);

    return ok_('', {
      technician: tech,
      portalUrl: getTechnicianPortalUrl_(),
      today: today,
      summary: {
        totalAppointments: appointments.length,
        todayAppointments: activeAppointments.filter(function (a) { return a.appointmentDate === today; }).length,
        upcomingAppointments: upcoming.length,
        completedAppointments: completed.length,
        pendingReports: pendingReports.length,
        openFollowUps: openFollowUps.length,
        submittedExpenses: submittedExpenses.length,
        stockLines: stock.length,
        monthExpenseTotal: monthExpenseTotal,
        monthApprovedTotal: monthApprovedTotal
      },
      appointments: appointments.slice().reverse().slice(0, 100),
      reports: reportRows.slice(0, 40),
      followUps: followUps.slice(0, 40),
      expenses: expenses.slice(0, 50),
      stock: stock,
      allocations: allocations.slice(0, 50)
    });
  });
}

function getVisitReportsOverview(filters) {
  return handle_(function () {
    filters = filters || {};
    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var techId = str_(filters.technicianId);
    var reports = getVisitReports('');
    if (!reports.ok) return reports;
    var list = reports.data.filter(function (r) {
      var date = str_(r.createdDate).slice(0, 10);
      if (from && date < from) return false;
      if (to && date > to) return false;
      if (techId && !sameText_(r.technicianId, techId)) return false;
      return true;
    });
    return ok_('', list);
  });
}
