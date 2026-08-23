/**
 * ============================================================================
 *  SERVICE CRM — ManagerDashboard.gs   (Phase 1: KPIs + the action rail)
 * ----------------------------------------------------------------------------
 *  Counting rules, fixed once here so every figure can be explained:
 *
 *  • A visit belongs to the month of its APPOINTMENT DATE — not the date its
 *    report happened to be filed. So "142 visits", "83% completed" and
 *    "3,240 collected" all describe the same set of visits.
 *  • Money owed is a STATE, not a monthly flow: the outstanding figure is
 *    everything still uncollected to date, which is what the office chases.
 *  • Completion rate = completed ÷ every appointment booked that month,
 *    cancellations included. A cancelled visit is a visit that did not happen.
 *
 *  computeManagerKpis_ is deliberately pure — it takes plain rows and returns
 *  plain numbers — so it can be unit tested away from the spreadsheet.
 * ============================================================================
 */

var MANAGER_DASHBOARD_CACHE_SECONDS_ = 600;

/**
 * The code that opens the Manager tab. In Supabase-primary mode it is read
 * from crm_settings so all editable business settings live in one place. The
 * legacy Settings cell remains a one-time fallback while cutting production
 * over, not the active source of truth.
 */
function managerPassword_() {
  var cached = getCachedJson_('crm_manager_password_v1');
  if (cached && typeof cached.value === 'string') return cached.value || DEFAULT_MANAGER_PASSWORD;
  if (CONFIG.SUPABASE_PRIMARY_DATABASE === true) {
    var supabaseValue = managerPasswordFromSupabase_();
    if (!supabaseValue) {
      supabaseValue = managerPasswordLegacyFallback_();
      seedManagerPasswordInSupabase_(supabaseValue);
    }
    putCachedJson_('crm_manager_password_v1', { value: supabaseValue }, 60);
    return supabaseValue;
  }
  var cell = managerPasswordCell_();
  // Read straight from the cell, not through the 5-minute settings cache: a
  // manager who changes his code expects it to work on the next try.
  var stored = cell ? String(cell.getDisplayValue() || '').trim() : '';
  var value = stored || DEFAULT_MANAGER_PASSWORD;
  // Password checks happen on every manager request. A short cache removes a
  // full Sheets round trip from login/month changes while still picking up an
  // edited code quickly.
  putCachedJson_('crm_manager_password_v1', { value: value }, 60);
  return value;
}

function managerPasswordFromSupabase_() {
  if (!supabaseDomainReadEnabled_('settings')) return '';
  try {
    var rows = supabaseSelect_('crm_settings', {
      select: 'value',
      category: 'eq.Manager Password',
      active: 'eq.true',
      order: 'sort_order.asc',
      limit: 1
    });
    return rows && rows.length ? str_(rows[0].value) : '';
  } catch (e) {
    Logger.log('Could not read manager password from Supabase: ' + e);
    return '';
  }
}

function managerPasswordLegacyFallback_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var propertyValue = str_(props.getProperty('CRM_MANAGER_PASSWORD'));
    if (propertyValue) return propertyValue;
    var legacyCell = managerPasswordCell_();
    propertyValue = legacyCell ? str_(legacyCell.getDisplayValue()) : '';
    return propertyValue || DEFAULT_MANAGER_PASSWORD;
  } catch (e) {
    Logger.log('Could not read legacy manager password: ' + e);
    return DEFAULT_MANAGER_PASSWORD;
  }
}

function seedManagerPasswordInSupabase_(value) {
  value = str_(value) || DEFAULT_MANAGER_PASSWORD;
  if (!supabaseDomainWriteEnabled_('settings')) return;
  try {
    supabaseUpsert_('crm_settings', [{
      category: 'Manager Password',
      value: value,
      code: null,
      sort_order: 1,
      active: true,
      metadata: { system: 'manager_access' }
    }], ['category', 'value']);
  } catch (e) {
    Logger.log('Could not seed manager password in Supabase: ' + e);
  }
}

var MANAGER_PASSWORD_CELL_READY_ = false;

/**
 * The one cell holding the code, creating it on first use.
 *
 * The Settings tab already had spare blank columns, so simply appending the
 * header to HEADERS would leave column 16 unlabelled until someone remembered
 * to run Setup — and an unlabelled cell is one nobody can find to change.
 */
function managerPasswordCell_() {
  try {
    var sheet = ss_().getSheetByName(SHEETS.SETTINGS);
    var col = HEADERS[SHEETS.SETTINGS].indexOf('Manager Password');
    if (!sheet || col === -1) return null;
    if (sheet.getMaxColumns() <= col) sheet.insertColumnsAfter(sheet.getMaxColumns(), col + 1 - sheet.getMaxColumns());

    var cell = sheet.getRange(2, col + 1);
    if (MANAGER_PASSWORD_CELL_READY_) return cell;
    MANAGER_PASSWORD_CELL_READY_ = true;

    var header = sheet.getRange(1, col + 1);
    if (String(header.getDisplayValue() || '').trim() !== 'Manager Password') {
      header.setValue('Manager Password').setFontWeight('bold')
        .setBackground('#12181c').setFontColor('#ffffff').setVerticalAlignment('middle');
    }
    if (!String(cell.getDisplayValue() || '').trim()) {
      // Text format first: a future code starting with 0 would otherwise be
      // stored as a number and lose the zero.
      cell.setNumberFormat('@');
      cell.setValue(DEFAULT_MANAGER_PASSWORD);
    }
    return cell;
  } catch (e) {
    Logger.log('Could not reach the manager password cell: ' + e);
    return null;
  }
}

/** Called from Setup so a fresh spreadsheet gets the cell straight away. */
function ensureManagerPasswordCell_() {
  managerPasswordCell_();
}

/**
 * Checked on the server for every manager request, not once at the door: the
 * page runs on the employee's own machine, so a gate that only hides the tab
 * hides nothing. The client keeps the code in memory for the session and sends
 * it each time — which is also what makes this work with a shared login.
 */
function managerAccessDenied_(password) {
  if (str_(password).trim() === managerPassword_()) return null;
  return err_('كلمة مرور صفحة المدير غير صحيحة.');
}

/** Called by the lock screen. Says yes or no, and never returns the code. */
function checkManagerPassword(password) {
  return handle_(function () {
    var denied = managerAccessDenied_(password);
    if (denied) return denied;
    return ok_('', { ok: true });
  });
}

/**
 * The window a month's figures cover, and the matching window to compare with.
 *
 * A month still running is only counted up to today, and the month it is
 * compared with is cut at the same day — otherwise half of August would always
 * look like a collapse against a full July. When the compared month is shorter
 * (31 May against 30 April) the comparison stops at that month's last day.
 *
 * `compare` picks which month to measure against. Left empty it is the month
 * before, which is the usual question; any other YYYY-MM answers "how does this
 * month look next to that one" — same month last year, the best month ever,
 * whatever the manager wants to hold it up against.
 */
function managerMonthRange_(month, today, compare) {
  var now = str_(today) || todayStr_();
  var m = str_(month);
  if (!/^\d{4}-\d{2}$/.test(m)) m = now.slice(0, 7);
  var year = Number(m.slice(0, 4));
  var mon = Number(m.slice(5, 7));
  var lastDay = new Date(year, mon, 0).getDate();

  var start = m + '-01';
  var fullEnd = m + '-' + padNum_(lastDay, 2);
  var inProgress = (m === now.slice(0, 7));
  var end = inProgress ? now : fullEnd;
  var throughDay = Number(end.slice(8, 10)) || lastDay;

  var prevKey = str_(compare);
  var chosen = /^\d{4}-\d{2}$/.test(prevKey) && prevKey !== m;
  if (!chosen) {
    var prevMon = mon - 1;
    var prevYear = year;
    if (prevMon < 1) { prevMon = 12; prevYear = year - 1; }
    prevKey = prevYear + '-' + padNum_(prevMon, 2);
  }
  var prevLast = new Date(Number(prevKey.slice(0, 4)), Number(prevKey.slice(5, 7)), 0).getDate();
  // Cut the compared month to the same day ONLY while this month is still
  // running. A finished month is compared against a whole month.
  var prevThrough = inProgress ? Math.min(throughDay, prevLast) : prevLast;

  return {
    month: m,
    start: start,
    end: end,
    fullEnd: fullEnd,
    inProgress: inProgress,
    throughDay: throughDay,
    monthDays: lastDay,
    prevMonth: prevKey,
    prevStart: prevKey + '-01',
    prevEnd: prevKey + '-' + padNum_(prevThrough, 2),
    prevChosen: chosen,
    prevDays: prevLast,
    prevThroughDay: prevThrough
  };
}

/** Complaints and inspections are visits the company does not charge for. */
function visitTypeIsFree_(visitType) {
  return sameText_(visitType, 'Complaint') || sameText_(visitType, 'Inspection');
}

/** True when a payment status means the money is already accounted for. */
function paymentSettled_(status) {
  return sameText_(status, 'Paid') || sameText_(status, 'Cash') || sameText_(status, 'Invoiced');
}

/**
 * What one completed visit still owes. Preferring the final price over the
 * booking price matters: the booking price is only an estimate.
 */
function visitAmountOwed_(appt, collected) {
  if (paymentSettled_(appt.paymentStatus)) return 0;
  var price = Number(appt.finalPrice) > 0 ? Number(appt.finalPrice) : Number(appt.price) || 0;
  var owed = price - (Number(collected) || 0);
  return owed > 0 ? owed : 0;
}

/**
 * The whole calculation, as a pure function.
 *
 * @param {Object} data { appointments, reportsByAppointment, customers, followUps, warranties, today }
 * @param {Object} range from managerMonthRange_
 * @return {Object} { kpis, actions }
 */
function computeManagerKpis_(data, range) {
  var appointments = data.appointments || [];
  var reports = data.reportsByAppointment || {};
  var customers = data.customers || [];
  var followUps = data.followUps || [];
  var warranties = data.warranties || [];
  var today = data.today || todayStr_();

  function monthStats(from, to) {
    var total = 0, completed = 0, cancelled = 0, collected = 0;
    var charging = 0, freeVisits = 0;
    appointments.forEach(function (a) {
      var d = a.appointmentDate;
      if (!d || d < from || d > to) return;
      total++;
      if (sameText_(a.appointmentStatus, 'Cancelled')) { cancelled++; return; }
      var report = reports[String(a.appointmentId).toLowerCase()];
      if (!report) return;
      var amount = Number(report.collectedAmount) || 0;
      collected += amount;
      if (!sameText_(report.visitStatus, 'Completed')) return;
      completed++;
      // Complaints and inspections are free by design. Counting them in the
      // average would drag it down and make a good month look like a bad one,
      // so the average is taken over the visits that were meant to earn.
      if (amount > 0) charging++;
      else if (visitTypeIsFree_(a.visitType)) freeVisits++;
      else charging++;
    });
    return {
      total: total, completed: completed, cancelled: cancelled,
      collected: collected, charging: charging, freeVisits: freeVisits
    };
  }

  var now = monthStats(range.start, range.end);
  var prev = monthStats(range.prevStart, range.prevEnd);

  // What is on the books for the rest of a month still running.
  var booked = now.total;
  if (range.inProgress && range.fullEnd) {
    booked = monthStats(range.start, range.fullEnd).total;
  }

  var newCustomers = 0, prevNewCustomers = 0;
  customers.forEach(function (c) {
    var d = str_(c.createdDate).slice(0, 10);
    if (!d) return;
    if (d >= range.start && d <= range.end) newCustomers++;
    else if (d >= range.prevStart && d <= range.prevEnd) prevNewCustomers++;
  });

  // Outstanding money is current state across every month, because that is the
  // list the office actually works through.
  var outstandingAmount = 0, outstandingVisits = 0;
  appointments.forEach(function (a) {
    var report = reports[String(a.appointmentId).toLowerCase()];
    if (!report || !sameText_(report.visitStatus, 'Completed')) return;
    var owed = visitAmountOwed_(a, report.collectedAmount);
    if (owed > 0) { outstandingAmount += owed; outstandingVisits++; }
  });

  var missingReports = 0, noTimeAhead = 0;
  appointments.forEach(function (a) {
    var d = a.appointmentDate;
    if (!d) return;
    var isCancelled = sameText_(a.appointmentStatus, 'Cancelled');
    if (!isCancelled && d <= today && !reports[String(a.appointmentId).toLowerCase()]) missingReports++;
    if (!isCancelled && d >= today && !a.startTime) noTimeAhead++;
  });

  var overdueFollowUps = followUps.filter(function (f) {
    return sameText_(f.followUpStatus, 'Pending') && f.followUpDate && f.followUpDate < today;
  }).length;

  var warrantiesExpiring = warranties.filter(function (w) {
    var days = Number(w.remainingDays);
    return !w.expired && days >= 0 && days <= 30;
  }).length;

  function pct(part, whole) { return whole ? Math.round((part / whole) * 1000) / 10 : 0; }
  function money2(v) { return Math.round((Number(v) || 0) * 1000) / 1000; }

  return {
    kpis: {
      collected: money2(now.collected),
      collectedPrev: money2(prev.collected),
      outstanding: money2(outstandingAmount),
      outstandingVisits: outstandingVisits,
      appointments: now.total,
      appointmentsPrev: prev.total,
      appointmentsBooked: booked,
      completed: now.completed,
      cancelled: now.cancelled,
      completionRate: pct(now.completed, now.total),
      completionRatePrev: pct(prev.completed, prev.total),
      chargingVisits: now.charging,
      freeVisits: now.freeVisits,
      avgVisit: now.charging ? money2(now.collected / now.charging) : 0,
      avgVisitPrev: prev.charging ? money2(prev.collected / prev.charging) : 0,
      newCustomers: newCustomers,
      newCustomersPrev: prevNewCustomers
    },
    actions: {
      overdueFollowUps: overdueFollowUps,
      warrantiesExpiring: warrantiesExpiring,
      unpaidCompleted: outstandingVisits,
      unpaidAmount: money2(outstandingAmount),
      appointmentsNoTime: noTimeAhead,
      missingReports: missingReports
    }
  };
}

/**
 * Reads only the columns the dashboard actually needs.
 *
 * readTable_ pulls every column and builds a 28-key object per row, which on a
 * few thousand appointments is most of the page's load time. Here each tab is
 * read as one narrow block of raw values and indexed by position, and the
 * warranties are derived in the same pass as the reports rather than a second
 * sweep of the same sheet.
 */
function managerDashboardData_() {
  function block(sheetName, lastHeader) {
    var sheet = getSheet_(sheetName);
    var rowCount = Math.max(0, sheet.getLastRow() - 1);
    var headers = HEADERS[sheetName];
    var width = Math.min(headers.indexOf(lastHeader) + 1, sheet.getMaxColumns());
    if (!rowCount || width < 1) return { values: [], at: function () { return -1; } };
    return {
      values: sheet.getRange(2, 1, rowCount, width).getValues(),
      at: function (header) {
        var i = headers.indexOf(header);
        return i < width ? i : -1;
      }
    };
  }

  // --- Visit reports: the join key, the outcome, the money, the warranty ---
  var rep = block(SHEETS.VISIT_REPORTS, 'Warranty Months');
  var rApt = rep.at('Appointment ID'), rStatus = rep.at('Visit Status');
  var rAmount = rep.at('Collected Amount'), rCreated = rep.at('Created Date');
  var rWarranty = rep.at('Warranty Months');

  var reportsByAppointment = {};
  var warranties = [];
  rep.values.forEach(function (row) {
    var key = String(row[rApt] || '').trim().toLowerCase();
    if (!key) return;
    var created = rCreated > -1 ? String(row[rCreated] || '') : '';
    var status = rStatus > -1 ? String(row[rStatus] || '') : '';

    // A visit with two reports keeps the newest.
    var existing = reportsByAppointment[key];
    if (!existing || created >= existing.createdDate) {
      reportsByAppointment[key] = {
        visitStatus: status,
        collectedAmount: rAmount > -1 ? (Number(row[rAmount]) || 0) : 0,
        createdDate: created
      };
    }

    if (rWarranty > -1 && sameText_(status, 'Completed')) {
      var info = warrantyInfo_(created, row[rWarranty]);
      if (info) warranties.push(info);
    }
  });

  // --- Appointments ---
  var apt = block(SHEETS.APPOINTMENTS, 'Final Price');
  var aId = apt.at('Appointment ID'), aDate = apt.at('Appointment Date');
  var aStart = apt.at('Start Time'), aStatus = apt.at('Appointment Status');
  var aPay = apt.at('Payment Status'), aPrice = apt.at('Price'), aFinal = apt.at('Final Price');
  var aType = apt.at('Visit Type');

  var appointments = [];
  apt.values.forEach(function (row) {
    var id = String(row[aId] || '').trim();
    if (!id) return;
    appointments.push({
      appointmentId: id,
      appointmentDate: normalizeDate_(row[aDate]),
      startTime: aStart > -1 ? normalizeTime_(row[aStart]) : '',
      appointmentStatus: aStatus > -1 ? String(row[aStatus] || '') : '',
      paymentStatus: aPay > -1 ? String(row[aPay] || '') : '',
      price: aPrice > -1 ? (Number(row[aPrice]) || 0) : 0,
      finalPrice: aFinal > -1 ? (Number(row[aFinal]) || 0) : 0,
      visitType: aType > -1 ? String(row[aType] || '') : ''
    });
  });

  // --- Customers: one column is enough ---
  var customers = [];
  var custSheet = getSheet_(SHEETS.CUSTOMERS);
  var custRows = Math.max(0, custSheet.getLastRow() - 1);
  var custCol = HEADERS[SHEETS.CUSTOMERS].indexOf('Created Date') + 1;
  if (custRows && custCol > 0 && custCol <= custSheet.getMaxColumns()) {
    custSheet.getRange(2, custCol, custRows, 1).getValues().forEach(function (row) {
      customers.push({ createdDate: normalizeDate_(row[0]) });
    });
  }

  // --- Follow-ups: date and status sit next to each other ---
  var followUps = [];
  var fuSheet = getSheet_(SHEETS.FOLLOW_UPS);
  var fuRows = Math.max(0, fuSheet.getLastRow() - 1);
  var fuDateCol = HEADERS[SHEETS.FOLLOW_UPS].indexOf('Follow-up Date') + 1;
  var fuStatusCol = HEADERS[SHEETS.FOLLOW_UPS].indexOf('Follow-up Status') + 1;
  if (fuRows && fuDateCol > 0 && fuStatusCol > 0) {
    var from = Math.min(fuDateCol, fuStatusCol);
    var span = Math.abs(fuStatusCol - fuDateCol) + 1;
    if (from + span - 1 <= fuSheet.getMaxColumns()) {
      fuSheet.getRange(2, from, fuRows, span).getValues().forEach(function (row) {
        followUps.push({
          followUpDate: normalizeDate_(row[fuDateCol - from]),
          followUpStatus: String(row[fuStatusCol - from] || '')
        });
      });
    }
  }

  return {
    appointments: appointments,
    reportsByAppointment: reportsByAppointment,
    customers: customers,
    followUps: followUps,
    warranties: warranties,
    today: todayStr_()
  };
}

function managerMonthsFromAppointments_(appointments, today) {
  var seen = {};
  (appointments || []).forEach(function (appointment) {
    var date = normalizeDate_(appointment.appointmentDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) seen[date.slice(0, 7)] = true;
  });
  var current = str_(today || todayStr_()).slice(0, 7);
  seen[current] = true;
  var all = Object.keys(seen).sort();
  var past = all.filter(function (month) { return month <= current; }).slice(-18);
  var future = all.filter(function (month) { return month > current; }).slice(0, 6);
  return past.concat(future).sort().reverse();
}

function finishManagerDashboardResult_(data, range, cached) {
  var result = computeManagerKpis_(data, range);
  return decorateManagerDashboardResult_(result, range, cached);
}

function decorateManagerDashboardResult_(result, range, cached) {
  result.month = range.month;
  result.monthStart = range.start;
  result.monthEnd = range.end;
  result.monthFullEnd = range.fullEnd;
  result.inProgress = range.inProgress;
  result.throughDay = range.throughDay;
  result.monthDays = range.monthDays;
  result.prevMonth = range.prevMonth;
  result.prevStart = range.prevStart;
  result.prevEnd = range.prevEnd;
  result.prevChosen = range.prevChosen;
  result.prevThroughDay = range.prevThroughDay;
  result.generatedAt = nowStamp_();
  result.cached = cached === true;
  return result;
}

/**
 * The richer half of the manager screen: booking and crew performance, the
 * daily trend, service mix, geography and the WhatsApp funnel.
 *
 * Deliberately a SECOND call. The headline figures paint from
 * getManagerDashboard first; this one lands beside them and fills the sections
 * underneath, so a heavier query never delays the numbers the manager opened
 * the page for. Postgres does the aggregation - Apps Script only relays it.
 */
function getManagerDashboardInsights(input) {
  return handle_(function () {
    input = input || {};
    var denied = managerAccessDenied_(input.password);
    if (denied) return denied;
    var range = managerMonthRange_(input.month, todayStr_(), input.compareMonth);
    var data = supabaseRpc_('crm_manager_dashboard_insights', {
      p_start: range.start, p_end: range.end,
      p_prev_start: range.prevStart, p_prev_end: range.prevEnd, p_today: todayStr_()
    }) || {};
    data.month = range.month;
    data.prevMonth = range.prevMonth;
    data.generatedAt = nowStamp_();
    return ok_('', data);
  });
}

/** Unlocks and fills the first manager view in one browser round trip. */
function getManagerDashboardInitial(input) {
  return handle_(function () {
    input = input || {};
    var denied = managerAccessDenied_(input.password);
    if (denied) return denied;
    var today = todayStr_();
    var range = managerMonthRange_(input.month, today, input.compareMonth);
    var dashboardKey = 'crm_manager_dash_v3_' + range.month + '_' + range.end + '_' + range.prevMonth;
    var monthsKey = 'crm_manager_months_v1_' + today.slice(0, 7);
    var dashboard = input.refresh ? null : getCachedJson_(dashboardKey);
    var months = getCachedJson_(monthsKey);

    if (!dashboard || !months) {
      // One shared read supplies both the month picker and all KPIs.
      var fast = supabaseDomainReadEnabled_('manager') && supabaseAppointmentReadSafe_() && supabaseVisitReportReadSafe_();
      var bundle = fast ? getManagerDashboardBundleFromSupabase_(range) : null;
      var data = fast ? null : managerDashboardData_();
      if (!months) {
        if (fast) {
          var allMonths = (bundle.months || []).map(function (month) { return str_(month); }).filter(Boolean).sort();
          var current = today.slice(0, 7);
          if (allMonths.indexOf(current) < 0) allMonths.push(current);
          months = allMonths.filter(function (month) { return month <= current; }).slice(-18)
            .concat(allMonths.filter(function (month) { return month > current; }).slice(0, 6)).sort().reverse();
        } else months = managerMonthsFromAppointments_(data.appointments, today);
        putCachedJson_(monthsKey, months, 3600);
      }
      if (!dashboard) {
        dashboard = fast ? bundle.dashboard : finishManagerDashboardResult_(data, range, false);
        putCachedJson_(dashboardKey, dashboard, MANAGER_DASHBOARD_CACHE_SECONDS_);
      }
    } else {
      dashboard.cached = true;
    }
    return ok_('', { months: months, dashboard: dashboard });
  });
}

/** Staging-only smoke test for the combined manager bootstrap; never returns the password. */
function testManagerDashboardInitial() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return fail_('Not available.');
    var startedAt = new Date().getTime();
    var result = getManagerDashboardInitial({
      password: managerPassword_(),
      month: todayStr_().slice(0, 7)
    });
    if (!result || !result.ok) return result || fail_('Manager dashboard test failed.');
    var dashboard = result.data.dashboard || {};
    return ok_('Manager dashboard initial bundle completed.', {
      elapsedMs: new Date().getTime() - startedAt,
      monthCount: (result.data.months || []).length,
      month: dashboard.month || '',
      cached: dashboard.cached === true,
      hasKpis: !!dashboard.kpis
    });
  });
}

/**
 * The manager dashboard for one month. Cached briefly because it reads several
 * whole tabs; the Refresh button bypasses the cache.
 *
 * @param {Object} input { month: 'yyyy-MM', refresh: boolean }
 */
function getManagerDashboard(input) {
  return handle_(function () {
    input = input || {};
    var denied = managerAccessDenied_(input.password);
    if (denied) return denied;
    var today = todayStr_();
    var range = managerMonthRange_(input.month, today, input.compareMonth);
    // The key carries the day so a month in progress is never served yesterday's
    // window from the cache, and the compared month so switching it cannot serve
    // the previous comparison's deltas.
    var cacheKey = 'crm_manager_dash_v3_' + range.month + '_' + range.end + '_' + range.prevMonth;

    if (!input.refresh) {
      var cached = getCachedJson_(cacheKey);
      if (cached) { cached.cached = true; return ok_('', cached); }
    }

    var fast = supabaseDomainReadEnabled_('manager') && supabaseAppointmentReadSafe_() && supabaseVisitReportReadSafe_();
    var result = fast
      ? getManagerDashboardBundleFromSupabase_(range).dashboard
      : finishManagerDashboardResult_(managerDashboardData_(), range, false);

    putCachedJson_(cacheKey, result, MANAGER_DASHBOARD_CACHE_SECONDS_);
    return ok_('', result);
  });
}

/**
 * The months the picker offers, newest first.
 *
 * Contract visits are generated a long way ahead, so the raw list can run into
 * next year. Trimming it blindly would push real, recent months off the end —
 * the past is budgeted separately from the future here so both survive.
 */
function getManagerDashboardMonths(password) {
  return handle_(function () {
    var denied = managerAccessDenied_(password);
    if (denied) return denied;
    var current = todayStr_().slice(0, 7);
    var cacheKey = 'crm_manager_months_v1_' + current;
    var cached = getCachedJson_(cacheKey);
    if (cached) return ok_('', cached);
    var seen = {};
    if (supabasePrimaryEnabledForSheet_(SHEETS.APPOINTMENTS)) {
      (supabaseRpc_('crm_appointment_months', {}) || []).forEach(function (month) { seen[str_(month)] = true; });
    } else {
      readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (r) {
        var d = normalizeDate_(r['Appointment Date']);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) seen[d.slice(0, 7)] = true;
      });
    }

    seen[current] = true;

    var all = Object.keys(seen).sort();
    var past = all.filter(function (m) { return m <= current; }).slice(-18);
    var future = all.filter(function (m) { return m > current; }).slice(0, 6);

    var months = past.concat(future).sort().reverse();
    putCachedJson_(cacheKey, months, 3600);
    return ok_('', months);
  });
}

/**
 * Recomputes every headline figure straight from the raw sheet columns, by a
 * different route than the dashboard uses, and reports any disagreement.
 *
 * The point is to catch a wrong column, a stale cache or a broken join — the
 * failures that would otherwise show the manager a confident wrong number.
 * Run it from the CRM menu.
 */
function verifyManagerDashboard() {
  return handle_(function () {
    var today = todayStr_();
    var month = today.slice(0, 7);
    // Same window the dashboard used, so the recount is a fair comparison.
    var range = managerMonthRange_(month, today);

    var dash = getManagerDashboard({ month: month, refresh: true });
    if (!dash.ok) return dash;
    var k = dash.data.kpis;

    // --- Independent pass: raw values, read by column position, no DTOs. ---
    var aSheet = getSheet_(SHEETS.APPOINTMENTS);
    var aCount = Math.max(0, aSheet.getLastRow() - 1);
    var aHeaders = HEADERS[SHEETS.APPOINTMENTS];
    var aValues = aCount ? aSheet.getRange(2, 1, aCount, aHeaders.length).getValues() : [];
    var ai = {
      id: aHeaders.indexOf('Appointment ID'),
      date: aHeaders.indexOf('Appointment Date'),
      status: aHeaders.indexOf('Appointment Status')
    };

    var rSheet = getSheet_(SHEETS.VISIT_REPORTS);
    var rCount = Math.max(0, rSheet.getLastRow() - 1);
    var rHeaders = HEADERS[SHEETS.VISIT_REPORTS];
    var rValues = rCount ? rSheet.getRange(2, 1, rCount, rHeaders.length).getValues() : [];
    var ri = {
      appt: rHeaders.indexOf('Appointment ID'),
      status: rHeaders.indexOf('Visit Status'),
      amount: rHeaders.indexOf('Collected Amount')
    };

    var reportByAppt = {};
    rValues.forEach(function (row) {
      var key = String(row[ri.appt] || '').trim().toLowerCase();
      if (key) reportByAppt[key] = { status: String(row[ri.status] || ''), amount: Number(row[ri.amount]) || 0 };
    });

    var total = 0, completed = 0, collected = 0;
    aValues.forEach(function (row) {
      var id = String(row[ai.id] || '').trim();
      if (!id) return;
      var d = normalizeDate_(row[ai.date]);
      if (d < range.start || d > range.end) return;
      total++;
      if (sameText_(row[ai.status], 'Cancelled')) return;
      var rep = reportByAppt[id.toLowerCase()];
      if (!rep) return;
      collected += rep.amount;
      if (sameText_(rep.status, 'Completed')) completed++;
    });

    var round3 = function (v) { return Math.round((Number(v) || 0) * 1000) / 1000; };
    var checks = [
      { name: 'مواعيد الشهر', dashboard: k.appointments, recount: total },
      { name: 'زيارات مكتملة', dashboard: k.completed, recount: completed },
      { name: 'المحصّل', dashboard: round3(k.collected), recount: round3(collected) }
    ];

    var mismatches = checks.filter(function (c) { return c.dashboard !== c.recount; });
    var lines = checks.map(function (c) {
      return (c.dashboard === c.recount ? '✅ ' : '❌ ') + c.name +
        ': اللوحة ' + c.dashboard + ' / إعادة الحساب ' + c.recount;
    });

    var msg = 'التحقق لشهر ' + month + '\n' + lines.join('\n');
    if (!mismatches.length) msg += '\n\nكل الأرقام مطابقة.';
    else msg += '\n\nيوجد ' + mismatches.length + ' اختلاف — راجع القاعدة أو الأعمدة.';

    try { SpreadsheetApp.getUi().alert(msg); } catch (uiError) { Logger.log(msg); }
    return ok_(msg, { checks: checks, mismatches: mismatches.length });
  });
}
