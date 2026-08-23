/**
 * ============================================================================
 *  SERVICE CRM — Follow_Ups.gs
 * ----------------------------------------------------------------------------
 *  A follow-up is the piece of work the office still owes the customer after
 *  the van has driven away: a revisit to book, money to collect, a call to make.
 *
 *  Most follow-ups are raised automatically by addVisitReport(). The office can
 *  also raise one by hand, because plenty of chasing starts with a phone call
 *  and never had an appointment behind it.
 * ============================================================================
 */

/**
 * Raises a follow-up task.
 *
 * @param {Object} input
 *   {string} customerId    required
 *   {string} followUpDate  required, "yyyy-MM-dd"
 *   {string} reason        required
 *   {string} appointmentId optional
 *   {string} notes         optional
 * @return {Object} { ok, message, data: { followUpId, followUpDate } }
 */
function createFollowUp(input) {
  return handle_(function () {
    return withLock_(function () {
      return writeFollowUp_(input);
    });
  });
}

/**
 * The actual write, without the lock.
 *
 * addVisitReport() is already holding the lock when it needs a follow-up, and
 * LockService is not reentrant — so the locking lives in the public wrapper
 * above and internal callers come straight here.
 *
 * @param {Object} input same shape as createFollowUp()
 * @return {Object} standard result
 */
function writeFollowUp_(input) {
  input = input || {};

  var missing = missingFields_(input, [
    ['customerId', 'Customer'],
    ['followUpDate', 'Follow-up date'],
    ['reason', 'Reason']
  ]);
  if (missing) return err_(missing);

  var due = normalizeDate_(input.followUpDate);
  if (!isValidDateStr_(due)) return err_('The follow-up date must look like 2026-07-15.');

  var customer = findCustomerRow_(input.customerId);
  if (!customer) return err_('No customer found with ID ' + str_(input.customerId) + '.');

  var apptId = str_(input.appointmentId);
  if (apptId && !findAppointmentRow_(apptId)) {
    return err_('No appointment found with ID ' + apptId + '.');
  }

  var id = generateUniqueId(ID_PREFIX[SHEETS.FOLLOW_UPS], SHEETS.FOLLOW_UPS);
  appendRow_(SHEETS.FOLLOW_UPS, {
    'Follow-up ID': id,
    'Customer ID': str_(customer['Customer ID']),
    'Appointment ID': apptId,
    'Customer Name': str_(customer['Customer Name']),
    'Phone': str_(customer['Phone']),
    'Follow-up Date': due,
    'Follow-up Status': DEFAULTS.FOLLOWUP_STATUS,
    'Reason': str_(input.reason),
    'Notes': str_(input.notes),
    'Created By': currentUserName_()
  });

  return ok_(id + ' created, due ' + due + '.', { followUpId: id, followUpDate: due });
}

/**
 * Follow-ups, filtered, with the overdue ones flagged.
 *
 * @param {Object} filters
 *   {string}  status            'Pending' | 'Completed' | 'Cancelled' | '' for all.
 *                               Defaults to 'Pending' — the page that matters.
 *   {string}  customerId
 *   {boolean} overdueOnly
 *   {string}  query             free text over name, phone, reason, IDs
 * @return {Object} { ok, data: { followUps, counts } }
 *   Sorted oldest-due first: the customer waiting longest is at the top.
 */
/**
 * Adds a follow-up straight from a customer profile. The office can give an
 * exact date or simply say "in N days" — whichever is easier at the time.
 */
function addCustomerFollowUp(input) {
  return handle_(function () {
    input = input || {};
    var customerId = str_(input.customerId);
    if (!customerId) return err_('اختر العميل أولاً.');

    var due = normalizeDate_(input.followUpDate);
    if (!due) {
      var days = Number(input.afterDays);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        return err_('حدد تاريخ المتابعة أو عدد الأيام (من 1 إلى 365).');
      }
      due = addDaysStr_(todayStr_(), days);
    }
    if (!isValidDateStr_(due)) return err_('تاريخ المتابعة غير صحيح.');

    return withLock_(function () {
      var written = writeFollowUp_({
        customerId: customerId,
        appointmentId: str_(input.appointmentId),
        followUpDate: due,
        reason: str_(input.reason) || 'متابعة مع العميل',
        notes: str_(input.notes)
      });
      if (!written.ok) return written;
      return ok_('تمت إضافة متابعة يوم ' + due + '.', {
        followUpId: written.data ? written.data.followUpId : '', followUpDate: due
      });
    });
  });
}

function getFollowUps(filters) {
  return handle_(function () {
    filters = filters || {};

    var status = (filters.status === undefined) ? 'Pending' : str_(filters.status);
    var customerId = str_(filters.customerId);
    var q = str_(filters.query).toLowerCase();
    var today = todayStr_();

    var all = readTable_(SHEETS.FOLLOW_UPS).rows.map(function (r) {
      var due = normalizeDate_(r['Follow-up Date']);
      var st = str_(r['Follow-up Status']);
      return {
        followUpId: str_(r['Follow-up ID']),
        customerId: str_(r['Customer ID']),
        appointmentId: str_(r['Appointment ID']),
        customerName: str_(r['Customer Name']),
        phone: str_(r['Phone']),
        followUpDate: due,
        followUpTime: str_(r['Follow-up Time']).slice(0, 5),
        dayName: isValidDateStr_(due) ? dayNameOf_(due) : '',
        followUpStatus: st,
        reason: str_(r['Reason']),
        notes: str_(r['Notes']),
        createdBy: str_(r['Created By']),
        overdue: sameText_(st, 'Pending') && isValidDateStr_(due) && due < today,
        dueToday: sameText_(st, 'Pending') && due === today
      };
    });

    var counts = {
      pending: all.filter(function (f) { return sameText_(f.followUpStatus, 'Pending'); }).length,
      overdue: all.filter(function (f) { return f.overdue; }).length,
      dueToday: all.filter(function (f) { return f.dueToday; }).length,
      total: all.length
    };

    var from = normalizeDate_(filters.dateFrom || '');
    var to = normalizeDate_(filters.dateTo || '');
    if (from && to && from > to) return err_('تاريخ «من» يجب أن يكون قبل تاريخ «إلى».');
    var qDigits = phoneQueryDigits_(filters.query);

    var list = all.filter(function (f) {
      if (status && !sameText_(f.followUpStatus, status)) return false;
      if (customerId && !sameText_(f.customerId, customerId)) return false;
      if (filters.overdueOnly && !f.overdue) return false;
      // Follow-up date window.
      if (from && (!f.followUpDate || f.followUpDate < from)) return false;
      if (to && (!f.followUpDate || f.followUpDate > to)) return false;
      if (q) {
        if (qDigits && phoneFieldsMatch_([f.phone], qDigits)) return true;
        var hay = [f.followUpId, f.customerName, f.phone, f.reason, f.notes, f.appointmentId]
          .join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      if (a.followUpDate !== b.followUpDate) return a.followUpDate < b.followUpDate ? -1 : 1;
      return a.followUpId < b.followUpId ? -1 : 1;
    });

    return ok_('', { followUps: list, counts: counts, today: today });
  });
}

/**
 * Closes, cancels or reopens a follow-up.
 *
 * @param {string} followUpId
 * @param {string} newStatus  'Completed' | 'Pending' | 'Cancelled'
 * @param {string} note       optional, appended to the notes with a stamp
 */
function updateFollowUpStatus(followUpId, newStatus, note) {
  return handle_(function () {
    var id = str_(followUpId);
    var status = str_(newStatus);
    if (!id) return err_('Follow-up ID is required.');

    var allowed = ['Pending', 'Completed', 'Cancelled'];
    if (!isAllowed_(status, allowed)) {
      return err_('Status must be one of: ' + allowed.join(', ') + '.');
    }

    return withLock_(function () {
      var row = findFollowUpRow_(id);
      if (!row) return err_('No follow-up found with ID ' + id + '.');

      var changes = { 'Follow-up Status': status };

      if (str_(note)) {
        var existing = str_(row['Notes']);
        var line = '[' + nowStamp_() + ' ' + currentUserName_() + '] ' + str_(note);
        changes['Notes'] = existing ? existing + '\n' + line : line;
      }

      updateRow_(SHEETS.FOLLOW_UPS, row._row, changes);
      return ok_(id + ' is now ' + status + '.', { followUpId: id, status: status });
    });
  });
}

/** Reschedules a follow-up by a number of days from today and reopens it. */
function rescheduleFollowUp(followUpId, days, note) {
  return handle_(function () {
    var id = str_(followUpId);
    var count = Number(days);
    if (!id) return err_('Follow-up ID is required.');
    if (!Number.isFinite(count) || Math.floor(count) !== count || count < 1 || count > 365) {
      return err_('عدد أيام المتابعة يجب أن يكون عدداً صحيحاً من 1 إلى 365.');
    }
    return withLock_(function () {
      var row = findFollowUpRow_(id);
      if (!row) return err_('No follow-up found with ID ' + id + '.');
      var due = addDaysStr_(todayStr_(), count);
      var existing = str_(row['Notes']);
      var line = '[' + nowStamp_() + ' ' + currentUserName_() + '] Rescheduled after ' + count + ' days.';
      if (str_(note)) line += ' ' + str_(note);
      updateRow_(SHEETS.FOLLOW_UPS, row._row, {
        'Follow-up Date': due,
        'Follow-up Status': 'Pending',
        'Notes': existing ? existing + '\n' + line : line
      });
      return ok_(id + ' rescheduled for ' + due + '.', {
        followUpId: id, followUpDate: due, days: count, status: 'Pending'
      });
    });
  });
}

/* --------------------------------------------------------------------------
 *  Private
 * ------------------------------------------------------------------------ */

/** Raw sheet row for a follow-up ID, or null. */
function findFollowUpRow_(followUpId) {
  var id = str_(followUpId);
  if (!id) return null;
  if (supabasePrimaryEnabledForSheet_(SHEETS.FOLLOW_UPS)) return findRowByPrimaryKey_(SHEETS.FOLLOW_UPS, id);
  var rows = readTable_(SHEETS.FOLLOW_UPS).rows;
  for (var i = 0; i < rows.length; i++) {
    if (sameText_(rows[i]['Follow-up ID'], id)) return rows[i];
  }
  return null;
}
