/**
 * ============================================================================
 *  SERVICE CRM — Warranty.gs
 * ----------------------------------------------------------------------------
 *  A warranty is created whenever a completed visit report carries a
 *  "Warranty Months" value (1, 2, 3, 4 or 6). The warranty starts on the day
 *  the report was filed (Created Date) and runs for that many months. The
 *  office uses the Warranties tab to call each customer as their cover ends.
 * ============================================================================
 */

/** How far back an expired warranty stays on the follow-up list (days). */
var WARRANTY_ACTIONABLE_PAST_DAYS = 90;

/**
 * Builds one warranty record from a report's filing date and its months.
 * Returns null when the date or the months are not usable.
 */
function warrantyInfo_(startDateStr, months) {
  var start = normalizeDate_(startDateStr);
  var m = normalizeWarrantyMonths_(months);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !m) return null;
  var expiry = addMonthsStr_(start, Number(m));
  var remaining = daysBetweenStr_(todayStr_(), expiry);
  return {
    startDate: start,
    warrantyMonths: m,
    expiryDate: expiry,
    remainingDays: remaining,
    expired: remaining < 0
  };
}

/**
 * Changes (or clears) the warranty on one visit report, straight from the
 * customer profile. Only the warranty column is touched — the rest of the
 * report keeps whatever the technician filed. Pass an empty warrantyMonths
 * to remove the warranty completely.
 */
function updateWarrantyMonths(input) {
  return handle_(function () {
    input = input || {};
    var reportId = str_(input.reportId);
    if (!reportId) return err_('اختر الضمان الذي تريد تعديله.');
    var raw = str_(input.warrantyMonths);
    var months = normalizeWarrantyMonths_(raw);
    if (raw !== '' && !months) return err_('اختر مدة ضمان صحيحة (1 أو 2 أو 3 أو 4 أو 6 أشهر).');

    return withLock_(function () {
      var report = null;
      readTable_(SHEETS.VISIT_REPORTS).rows.some(function (r) {
        if (sameText_(r['Report ID'], reportId)) { report = r; return true; }
        return false;
      });
      if (!report) return err_('لم يتم العثور على تقرير الزيارة. حدّث الصفحة وحاول مرة أخرى.');

      updateRow_(SHEETS.VISIT_REPORTS, report._row, {
        'Warranty Months': months,
        'Last Updated': nowStamp_(),
        'Updated By': currentUserName_()
      });
      clearRuntimeCaches_();

      var info = warrantyInfo_(report['Created Date'], months);
      return ok_(months ? ('تم تحديث الضمان إلى ' + months + ' شهر.') : 'تم إلغاء الضمان.', {
        reportId: reportId,
        warrantyMonths: months,
        expiryDate: info ? info.expiryDate : '',
        remainingDays: info ? info.remainingDays : 0
      });
    });
  });
}

/**
 * Every live warranty across all customers, soonest expiry first, so the
 * office can follow up the moment cover ends. Long-expired warranties (older
 * than WARRANTY_ACTIONABLE_PAST_DAYS) drop off so the list stays actionable.
 */
function getWarrantyDashboard(input) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('warranties')) return getWarrantyDashboardFromSupabase_(input || {});
    return getWarrantyDashboardFromSheets_();
  });
}

function getWarrantyDashboardFromSheets_() {
    var appts = {};
    readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (a) {
      appts[str_(a['Appointment ID']).toLowerCase()] = a;
    });

    var list = [];
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) {
      if (!sameText_(r['Visit Status'], 'Completed')) return;
      var info = warrantyInfo_(r['Created Date'], r['Warranty Months']);
      if (!info) return;
      if (info.remainingDays < -WARRANTY_ACTIONABLE_PAST_DAYS) return;
      var appt = appts[str_(r['Appointment ID']).toLowerCase()] || {};
      list.push({
        reportId: str_(r['Report ID']),
        appointmentId: str_(r['Appointment ID']),
        customerId: str_(r['Customer ID']),
        customerName: str_(appt['Customer Name']),
        phone: str_(appt['Phone']),
        serviceType: str_(appt['Service Type']),
        technicianName: str_(r['Technician Name']),
        startDate: info.startDate,
        warrantyMonths: info.warrantyMonths,
        expiryDate: info.expiryDate,
        remainingDays: info.remainingDays,
        expired: info.expired
      });
    });

    list.sort(function (a, b) {
      return a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0;
    });

    var expiringSoon = list.filter(function (w) { return w.remainingDays >= 0 && w.remainingDays <= 30; }).length;
    var expired = list.filter(function (w) { return w.expired; }).length;
    return ok_('', { warranties: list, counts: { total: list.length, expiringSoon: expiringSoon, expired: expired } });
}
