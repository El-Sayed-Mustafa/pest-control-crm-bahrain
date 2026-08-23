/**
 * Read-only staging diagnostics for the Supabase speed cut-over.
 * Returns timings and IDs only; it never changes CRM data or returns PII.
 */
function testFastOperationsAudit() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('This diagnostic is staging-only.');
    var firstSheetStart = Date.now();
    var sheetBase = getAppointmentsFromSheets_({}).data || [];
    var sheetColdMs = Date.now() - firstSheetStart;
    var first = sheetBase.length ? sheetBase[sheetBase.length - 1] : {};
    var scenarios = [
      { name: 'default', filters: {} },
      { name: 'date', filters: { dateFrom: first.appointmentDate, dateTo: first.appointmentDate } },
      { name: 'status', filters: { status: first.appointmentStatus } },
      { name: 'crew', filters: { technician: first.technician } },
      { name: 'id-search', filters: { query: first.appointmentId } },
      { name: 'customer', filters: { customerId: first.customerId } },
      { name: 'no-time', filters: { noTimeOnly: true } }
    ];
    var sheetMs = 0, supabaseMs = 0;
    var results = scenarios.map(function (scenario) {
      var started = Date.now();
      var sheet = getAppointmentsFromSheets_(scenario.filters).data || [];
      sheetMs += Date.now() - started;
      started = Date.now();
      var target = getAppointmentsFromSupabase_(scenario.filters).data || [];
      supabaseMs += Date.now() - started;
      var left = sheet.map(function (item) { return item.appointmentId; });
      var right = target.map(function (item) { return item.appointmentId; });
      var exact = JSON.stringify(left) === JSON.stringify(right);
      var mismatchAt = -1;
      if (!exact) {
        for (var i = 0; i < Math.max(left.length, right.length); i++) {
          if (left[i] !== right[i]) { mismatchAt = i; break; }
        }
      }
      return {
        name: scenario.name, ok: exact, sheets: left.length, supabase: right.length,
        mismatchAt: mismatchAt, sheetId: mismatchAt < 0 ? '' : left[mismatchAt],
        supabaseId: mismatchAt < 0 ? '' : right[mismatchAt]
      };
    });

    var calendarInput = { view: 'week', date: first.appointmentDate || todayStr_(), technician: '' };
    var calendarStart = Date.now();
    var targetCalendar = getCalendarAppointmentsFromSupabase_(calendarInput).data;
    var calendarMs = Date.now() - calendarStart;
    var expectedCalendar = (readTable_(SHEETS.APPOINTMENTS).rows || []).map(toAppointmentDto_).filter(function (item) {
      return item.appointmentDate >= targetCalendar.rangeStart && item.appointmentDate <= targetCalendar.rangeEnd;
    });
    expectedCalendar.sort(compareBySlot_);
    var calendarExact = JSON.stringify(expectedCalendar.map(function (item) { return item.appointmentId; })) ===
      JSON.stringify((targetCalendar.appointments || []).map(function (item) { return item.appointmentId; }));

    var reportStart = Date.now();
    var reportTarget = getAppointmentsForReportFromSupabase_().data || [];
    var reportMs = Date.now() - reportStart;
    var reported = {};
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (row) {
      reported[str_(row['Appointment ID']).toLowerCase()] = true;
    });
    var reportExpected = readTable_(SHEETS.APPOINTMENTS).rows.map(toAppointmentDto_).filter(function (item) {
      return item.appointmentDate <= todayStr_() && !isAllowed_(item.appointmentStatus, NON_BLOCKING_STATUSES) &&
        !reported[item.appointmentId.toLowerCase()];
    });
    reportExpected.sort(compareBySlot_).reverse();
    var reportExact = JSON.stringify(reportExpected.map(function (item) { return item.appointmentId; })) ===
      JSON.stringify(reportTarget.map(function (item) { return item.appointmentId; }));

    return ok_('Fast operations audit completed.', {
      ok: results.every(function (item) { return item.ok; }) && calendarExact && reportExact,
      appointmentReadSafe: supabaseAppointmentReadSafe_(), sheetColdMs: sheetColdMs,
      sheetScenarioMs: sheetMs, supabaseScenarioMs: supabaseMs,
      calendarMs: calendarMs, calendarExact: calendarExact,
      calendarRows: (targetCalendar.appointments || []).length,
      reportListMs: reportMs, reportExact: reportExact,
      reportRows: reportTarget.length, scenarios: results
    });
  });
}

/** Creates and removes one isolated staging record to time the real save paths. */
function testBookingAndReportWritePerformance() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('This diagnostic is staging-only.');
    var customer = findCustomerRow_('CUST-2717');
    var technicians = getTechnicians_(true);
    var services = readSettingsColumn_('Services');
    if (!customer || !technicians.length || !services.length) return err_('The staging test fixtures are unavailable.');
    var date = '2099-12-30', appointmentId = '', timings = {};
    try {
      var started = Date.now();
      var booking = createAppointment({
        customerId: str_(customer['Customer ID']), serviceType: services[0], appointmentDate: date,
        startTime: '', endTime: '', technician: technicians[0].name, price: 0,
        visitType: 'Appointment', suppressNotification: true
      });
      timings.bookingMs = Date.now() - started;
      if (!booking.ok) return booking;
      appointmentId = booking.data.appointmentId;

      started = Date.now();
      var report = addVisitReport({
        appointmentId: appointmentId, visitStatus: 'Completed', serviceCompleted: 'Yes',
        paymentReceived: 'No', collectedAmount: 0, technicianNotes: 'Staging performance test only',
        photoLink: '', voiceLink: '', createFollowUpTask: false, createdBy: 'Staging performance test'
      });
      timings.reportSaveMs = Date.now() - started;
      if (!report.ok) return report;
      return ok_('Transient booking/report save completed.', {
        bookingMs: timings.bookingMs, reportSaveMs: timings.reportSaveMs,
        appointmentId: appointmentId, reportId: report.data.reportId
      });
    } finally {
      if (appointmentId) {
        var cleanupStarted = Date.now();
        deleteAppointment(appointmentId);
        timings.cleanupMs = Date.now() - cleanupStarted;
      }
    }
  });
}
