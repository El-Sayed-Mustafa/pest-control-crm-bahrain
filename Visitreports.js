/**
 * ============================================================================
 *  SERVICE CRM — VisitReports.gs
 * ----------------------------------------------------------------------------
 *  What happens when a technician files a report is the busiest moment in the
 *  system. One submit does four things:
 *
 *    1. writes the report row
 *    2. closes the appointment (Completed, or No Show)
 *    3. marks the appointment Paid if the money was collected
 *    4. raises the follow-up task the office needs to chase
 *
 *  Photos and voice notes go to Drive. The technician can upload straight from
 *  a phone, or paste a link if the file is already in Drive.
 * ============================================================================
 */

/**
 * Files a visit report.
 *
 * @param {Object} input
 *   {string}  appointmentId    required
 *   {string}  visitStatus      required, from Settings > Visit Statuses
 *   {string}  serviceCompleted 'Yes' | 'No'
 *   {string}  paymentReceived  'Yes' | 'No'
 *   {string}  technicianNotes
 *   {string}  photoLink
 *   {string}  voiceLink
 *   {boolean} createFollowUpTask  default true
 *   {string}  followUpDate     optional override, "yyyy-MM-dd"
 *   {string}  followUpReason   optional override
 * @return {Object} { ok, message, data: { reportId, appointmentStatus, followUpId } }
 */
function addVisitReport(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['appointmentId', 'Appointment'], ['visitStatus', 'Visit status'],
      ['serviceCompleted', 'Service completed'], ['paymentReceived', 'Payment received'],
      ['technicianNotes', 'Technician notes']
    ]);
    if (missing) return err_(missing);

    var visitStatus = str_(input.visitStatus);
    if (!isAllowed_(visitStatus, readSettingsColumn_('Visit Statuses'))) return err_('Pick a valid visit status.');
    var completed = normalizeYesNo_(input.serviceCompleted);
    var paid = normalizeYesNo_(input.paymentReceived);
    if (!completed || !paid) return err_('Service completed and payment received must be Yes or No.');
    var followUpDate = normalizeDate_(input.followUpDate);
    if (followUpDate && !isValidDateStr_(followUpDate)) return err_('Pick a valid follow-up date.');
    var followUpDays = str_(input.followUpDays) === '' ? 0 : Number(input.followUpDays);
    if (followUpDays && (!Number.isFinite(followUpDays) || Math.floor(followUpDays) !== followUpDays || followUpDays < 1 || followUpDays > 365)) {
      return err_('عدد أيام المتابعة يجب أن يكون عدداً صحيحاً من 1 إلى 365.');
    }
    var collectedAmount = str_(input.collectedAmount) === '' ? 0 : Number(input.collectedAmount);
    if (isNaN(collectedAmount) || collectedAmount < 0) return err_('Collected amount must be zero or more.');
    var paymentMethod = str_(input.paymentMethod);
    var paymentMethods = readSettingsColumn_('Payment Methods');
    if (!paymentMethods.length) paymentMethods = ['Cash', 'BenefitPay', 'Cheque', 'Card'];
    if (paid === 'Yes' && collectedAmount > 0 && !paymentMethod) return err_('اختر طريقة الدفع.');
    if (paymentMethod && !isAllowed_(paymentMethod, paymentMethods)) return err_('طريقة الدفع المختارة غير صحيحة.');
    if (paid === 'No') paymentMethod = '';
    var warrantyMonths = normalizeWarrantyMonths_(input.warrantyMonths);
    if (str_(input.warrantyMonths) !== '' && warrantyMonths === '') return err_('اختر مدة ضمان صحيحة (1 أو 2 أو 3 أو 4 أو 6 أشهر).');
    if (str_(input.technicianNotes).length < 5) return err_('اكتب ملاحظات واضحة من 5 أحرف على الأقل.');
    // No cross-field rules: a visit can be completed without payment, or paid
    // without full completion. The office trusts the technician's entries.
    if (!allHttpUrls_(input.photoLink)) return err_('رابط الصورة أو المستند غير صحيح.');
    if (!allHttpUrls_(input.voiceLink)) return err_('رابط الملاحظة الصوتية غير صحيح.');
    if (followUpDate && followUpDate < todayStr_()) return err_('تاريخ المتابعة لا يمكن أن يكون قبل اليوم.');

    var saved = withLock_(function () {
      var appt = findAppointmentRow_(input.appointmentId);
      if (!appt) return err_('No appointment found with ID ' + str_(input.appointmentId) + '.');
      var apptId = str_(appt['Appointment ID']);
      var customerId = str_(appt['Customer ID']);
      var tech = findTechnician_(appt['Technician/Vehicle']);
      if (!tech) {
        // The crew was renamed or removed since booking. Old visits can still be
        // reported — keep the name saved on the appointment and skip the
        // technician-specific stock tracking that needs a live technician ID.
        tech = { technicianId: '', name: str_(appt['Technician/Vehicle']) };
      }

      if (str_(input.technicianId) && tech.technicianId && !sameText_(input.technicianId, tech.technicianId)) {
        return err_('This appointment belongs to another technician.');
      }
      var existing = supabaseDomainReadEnabled_('reports')
        ? visitReportExistsForAppointmentFromSupabase_(apptId)
        : readTable_(SHEETS.VISIT_REPORTS).rows.some(function (r) {
            return sameText_(r['Appointment ID'], apptId);
          });
      if (existing) return err_('A visit report has already been filed for ' + apptId + '.');

      var by = str_(input.createdBy) || currentUserName_();
      // Stock movements need a live technician; skip them when the crew is gone.
      var materialSummary = tech.technicianId
        ? applyMaterialUsage_(apptId, tech.technicianId, input.materials, by)
        : [];
      var reportId = generateUniqueId(ID_PREFIX[SHEETS.VISIT_REPORTS], SHEETS.VISIT_REPORTS);
      appendRow_(SHEETS.VISIT_REPORTS, {
        'Report ID': reportId,
        'Appointment ID': apptId,
        'Customer ID': customerId,
        'Visit Status': visitStatus,
        'Service Completed': completed,
        'Payment Received': paid,
        'Technician Notes': str_(input.technicianNotes),
        'Photo/File Link': str_(input.photoLink),
        'Voice Note Link': str_(input.voiceLink),
        'Created By': by,
        'Created Date': nowStamp_(),
        'Technician ID': tech.technicianId,
        'Technician Name': tech.name,
        'Collected Amount': collectedAmount,
        'Materials Summary': materialSummary.join('\n'),
        'Customer Signature Link': str_(input.customerSignatureLink),
        'Warranty Months': warrantyMonths,
        'Payment Method': paymentMethod,
        // Optional, and only meaningful when the visit did not happen.
        'Reason Not Completed': visitStatus === 'Completed' ? '' : str_(input.notCompletedReason)
      });

      var changes = { 'Report Status': 'Filed' };
      var newStatus = VISIT_TO_APPOINTMENT_STATUS[visitStatus];
      if (newStatus && isAllowed_(newStatus, readSettingsColumn_('Appointment Statuses'))) changes['Appointment Status'] = newStatus;
      if (paid === 'Yes' && isAllowed_('Paid', readSettingsColumn_('Payment Statuses'))) changes['Payment Status'] = 'Paid';
      changes['Final Price'] = collectedAmount;
      changes['Payment Method'] = paymentMethod;
      updateRow_(SHEETS.APPOINTMENTS, appt._row, changes);

      var followUpId = '';
      var followUpText = '';
      if (input.createFollowUpTask !== false) {
        var rule = pickFollowUpRule_(visitStatus, paid);
        var due = followUpDate || addDaysStr_(todayStr_(), followUpDays || rule.days);
        var reason = str_(input.followUpReason) || rule.reason;
        var fu = writeFollowUp_({
          customerId: customerId, appointmentId: apptId,
          followUpDate: due, reason: reason, notes: str_(input.technicianNotes)
        });
        if (fu.ok) {
          followUpId = fu.data.followUpId;
          followUpText = ' Follow-up ' + followUpId + ' is due ' + due + '.';
        } else {
          followUpText = ' Report saved, but follow-up failed: ' + fu.message;
        }
      }

      return ok_(reportId + ' saved for ' + apptId + '.' + followUpText, {
        reportId: reportId, appointmentId: apptId,
        appointmentStatus: changes['Appointment Status'] || str_(appt['Appointment Status']),
        followUpId: followUpId,
        contactJob: (paid === 'Yes' && collectedAmount > 0) || sameText_(appt['Visit Type'], 'Complaint') ? {
          reportId: reportId,
          customerId: customerId,
          customerName: str_(appt['Customer Name']),
          phone: str_(appt['Phone']),
          secondaryPhone: customerSecondaryPhone_(customerId),
          treatmentDate: normalizeDate_(appt['Appointment Date']) || todayStr_(),
          serviceType: str_(appt['Service Type']),
          amountPaid: collectedAmount,
          isComplaint: sameText_(appt['Visit Type'], 'Complaint')
        } : null
      });
    });
    if (saved.ok) {
      // Queue Contacts only after the report transaction is fully committed.
      // A Contacts failure can therefore never prevent the visit report save.
      if (saved.data.contactJob) {
        try { queuePaidVisitContact_(saved.data.contactJob); }
        catch (contactQueueError) { Logger.log('Paid visit contact queue failed: ' + contactQueueError); }
      }
      delete saved.data.contactJob;
      queueCalendarViewRebuild_();
      queueAppointmentCalendarStatus_(saved.data.appointmentId, saved.data.appointmentStatus);
    }
    return saved;
  });
}

/** Edits report facts without replaying the original stock transaction. */
function updateVisitReport(input) {
  return handle_(function () {
    input = input || {};
    var missing = missingFields_(input, [
      ['reportId', 'Report'], ['visitStatus', 'Visit status'],
      ['serviceCompleted', 'Service completed'], ['paymentReceived', 'Payment received'],
      ['technicianNotes', 'Technician notes']
    ]);
    if (missing) return err_(missing);
    var visitStatus = str_(input.visitStatus);
    if (!isAllowed_(visitStatus, readSettingsColumn_('Visit Statuses'))) return err_('Pick a valid visit status.');
    var completed = normalizeYesNo_(input.serviceCompleted);
    var paid = normalizeYesNo_(input.paymentReceived);
    if (!completed || !paid) return err_('Service completed and payment received must be Yes or No.');
    var collectedAmount = str_(input.collectedAmount) === '' ? 0 : Number(input.collectedAmount);
    if (!Number.isFinite(collectedAmount) || collectedAmount < 0) return err_('Collected amount must be zero or more.');
    var paymentMethod = str_(input.paymentMethod);
    var paymentMethods = readSettingsColumn_('Payment Methods');
    if (!paymentMethods.length) paymentMethods = ['Cash', 'BenefitPay', 'Cheque', 'Card'];
    if (paid === 'Yes' && collectedAmount > 0 && !paymentMethod) return err_('Choose a payment method.');
    if (paymentMethod && !isAllowed_(paymentMethod, paymentMethods)) return err_('The selected payment method is not valid.');
    if (paid === 'No') paymentMethod = '';
    if (str_(input.technicianNotes).length < 5) return err_('Write clear technician notes using at least 5 characters.');
    var warrantyMonths = normalizeWarrantyMonths_(input.warrantyMonths);
    if (str_(input.warrantyMonths) !== '' && warrantyMonths === '') return err_('Pick a valid warranty period (1, 2, 3, 4 or 6 months).');
    // No cross-field rules: completion and payment are recorded independently.
    if (!allHttpUrls_(input.photoLink)) return err_('Photo or document link is not valid.');
    if (!allHttpUrls_(input.voiceLink)) return err_('Voice note link is not valid.');

    var saved = withLock_(function () {
      var report = findRowByPrimaryKey_(SHEETS.VISIT_REPORTS, input.reportId);
      if (!report) return err_('Visit report not found. Refresh the page and try again.');
      var appt = findAppointmentRow_(report['Appointment ID']);
      if (!appt) return err_('The appointment linked to this report was not found.');
      var stamp = nowStamp_();
      // Only written when the caller actually sent it, so a client that does not
      // know about the field cannot erase a reason it never showed.
      var reasonChange = {};
      if (visitStatus === 'Completed') reasonChange['Reason Not Completed'] = '';
      else if (input.notCompletedReason !== undefined) reasonChange['Reason Not Completed'] = str_(input.notCompletedReason);
      updateRow_(SHEETS.VISIT_REPORTS, report._row, Object.assign({
        'Visit Status': visitStatus,
        'Service Completed': completed,
        'Payment Received': paid,
        'Technician Notes': str_(input.technicianNotes),
        'Photo/File Link': str_(input.photoLink),
        'Voice Note Link': str_(input.voiceLink),
        'Collected Amount': collectedAmount,
        'Warranty Months': warrantyMonths,
        'Payment Method': paymentMethod,
        'Last Updated': stamp,
        'Updated By': currentUserName_()
      }, reasonChange));
      var appointmentChanges = { 'Report Status': 'Filed' };
      var newStatus = VISIT_TO_APPOINTMENT_STATUS[visitStatus];
      if (newStatus && isAllowed_(newStatus, readSettingsColumn_('Appointment Statuses'))) appointmentChanges['Appointment Status'] = newStatus;
      var paymentStatuses = readSettingsColumn_('Payment Statuses');
      if (paid === 'Yes' && isAllowed_('Paid', paymentStatuses)) appointmentChanges['Payment Status'] = 'Paid';
      if (paid === 'No' && isAllowed_('Unpaid', paymentStatuses)) appointmentChanges['Payment Status'] = 'Unpaid';
      appointmentChanges['Final Price'] = collectedAmount;
      appointmentChanges['Payment Method'] = paymentMethod;
      updateRow_(SHEETS.APPOINTMENTS, appt._row, appointmentChanges);
      return ok_('Visit report ' + str_(report['Report ID']) + ' updated.', {
        reportId: str_(report['Report ID']), appointmentId: str_(appt['Appointment ID']),
        appointmentStatus: appointmentChanges['Appointment Status'] || str_(appt['Appointment Status']),
        contactJob: (paid === 'Yes' && collectedAmount > 0) || sameText_(appt['Visit Type'], 'Complaint') ? {
          reportId: str_(report['Report ID']), customerId: str_(report['Customer ID']),
          customerName: str_(appt['Customer Name']), phone: str_(appt['Phone']),
          secondaryPhone: customerSecondaryPhone_(str_(report['Customer ID'])),
          treatmentDate: normalizeDate_(appt['Appointment Date']) || todayStr_(),
          serviceType: str_(appt['Service Type']), amountPaid: collectedAmount,
          isComplaint: sameText_(appt['Visit Type'], 'Complaint')
        } : null
      });
    });
    if (saved.ok) {
      if (saved.data.contactJob) {
        try { queuePaidVisitContact_(saved.data.contactJob); } catch (e) { Logger.log('Contact queue after report edit failed: ' + e); }
      }
      delete saved.data.contactJob;
      queueCalendarViewRebuild_();
      queueAppointmentCalendarStatus_(saved.data.appointmentId, saved.data.appointmentStatus);
    }
    return saved;
  });
}

/**
 * Removes a visit report. The linked appointment is reopened (its report flag
 * cleared and, if it was closed by that report, its status returned to
 * Scheduled) so a fresh report can be filed. Nothing else is touched.
 */
function deleteVisitReport(reportId) {
  return handle_(function () {
    var id = str_(reportId);
    if (!id) return err_('Report ID is required.');
    return withLock_(function () {
      var report = findRowByPrimaryKey_(SHEETS.VISIT_REPORTS, id);
      if (!report) return err_('لم يتم العثور على تقرير الزيارة. حدّث الصفحة وحاول مرة أخرى.');
      var apptId = str_(report['Appointment ID']);

      var removed = supabasePrimaryEnabledForSheet_(SHEETS.VISIT_REPORTS)
        ? supabasePrimaryDeleteRows_(SHEETS.VISIT_REPORTS, [report])
        : deleteRowsWhere_(SHEETS.VISIT_REPORTS, function (r) { return sameText_(r['Report ID'], id); });
      if (!removed) return err_('لم يتم العثور على تقرير الزيارة.');
      deleteSupabaseVisitReportById_(id);

      var appt = findAppointmentRow_(apptId);
      if (appt) {
        var changes = { 'Report Status': '' };
        var st = str_(appt['Appointment Status']);
        if ((sameText_(st, 'Completed') || sameText_(st, 'Not Completed') || sameText_(st, 'No Show')) &&
            isAllowed_('Scheduled', readSettingsColumn_('Appointment Statuses'))) {
          changes['Appointment Status'] = 'Scheduled';
        }
        updateRow_(SHEETS.APPOINTMENTS, appt._row, changes);
      }
      clearRuntimeCaches_();
      queueCalendarViewRebuild_();
      return ok_('تم حذف تقرير الزيارة ' + id + '.', { reportId: id, appointmentId: apptId });
    });
  });
}

/**
 * Appointments a technician might need to report on: everything up to and
 * including today that is not cancelled. Reported jobs are marked so the
 * dropdown can show which are already done without hiding them — sometimes
 * a second report is legitimate.
 *
 * @return {Object} { ok, data: [{ ...appointment, hasReport }] }
 */
function getAppointmentsForReport() {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('appointments')) return getAppointmentsForReportFromSupabase_();
    var today = todayStr_();

    var reported = {};
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) {
      reported[str_(r['Appointment ID']).toLowerCase()] = true;
    });

    var list = readTable_(SHEETS.APPOINTMENTS).rows
      .map(toAppointmentDto_)
      .filter(function (a) {
        if (a.appointmentDate > today) return false;
        if (isAllowed_(a.appointmentStatus, NON_BLOCKING_STATUSES)) return false;
        if (reported[a.appointmentId.toLowerCase()]) return false;
        return true;
      })
      .map(function (a) {
        a.hasReport = false;
        return a;
      });

    // Most recent first — the job that just finished is at the top.
    list.sort(compareBySlot_).reverse();
    return ok_('', list);
  });
}

/** Every report filed against one appointment, newest first. */
function getVisitReports(appointmentId) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('reports')) return getVisitReportsFromSupabase_(appointmentId);
    return getVisitReportsFromSheets_(appointmentId);
  });
}

function getVisitReportsFromSheets_(appointmentId) {
    var id = str_(appointmentId);
    var list = readTable_(SHEETS.VISIT_REPORTS).rows
      .filter(function (r) { return !id || sameText_(r['Appointment ID'], id); })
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
          technicianId: str_(r['Technician ID']),
          technicianName: str_(r['Technician Name']),
          collectedAmount: Number(r['Collected Amount']) || 0,
          paymentMethod: str_(r['Payment Method']),
          materialsSummary: str_(r['Materials Summary']),
          customerSignatureLink: str_(r['Customer Signature Link']),
          warrantyMonths: str_(r['Warranty Months']),
          notCompletedReason: str_(r['Reason Not Completed']),
          lastUpdated: str_(r['Last Updated']), updatedBy: str_(r['Updated By'])
        };
      })
      .reverse();
    return ok_('', list);
}

/** Office dashboard: all visit reports enriched with appointment/customer data. */
function getVisitReportsDashboard(filters) {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('reports')) return getVisitReportsDashboardFromSupabase_(filters || {});
    return getVisitReportsDashboardFromSheets_(filters || {});
  });
}

function getVisitReportsDashboardFromSheets_(filters) {
    filters = filters || {};
    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var technicianId = str_(filters.technicianId);
    var visitStatus = str_(filters.visitStatus);
    var query = str_(filters.query).toLowerCase();
    if (from && !isValidDateStr_(from)) return err_('Pick a valid start date.');
    if (to && !isValidDateStr_(to)) return err_('Pick a valid end date.');
    if (from && to && from > to) return err_('Start date must be before end date.');

    var appointments = {};
    readTable_(SHEETS.APPOINTMENTS).rows.forEach(function (row) {
      appointments[str_(row['Appointment ID']).toLowerCase()] = toAppointmentDto_(row);
    });
    var customers = {};
    readTable_(SHEETS.CUSTOMERS).rows.forEach(function (row) {
      customers[str_(row['Customer ID']).toLowerCase()] = row;
    });

    var list = readTable_(SHEETS.VISIT_REPORTS).rows.map(function (row) {
      var appointmentId = str_(row['Appointment ID']);
      var customerId = str_(row['Customer ID']);
      var appointment = appointments[appointmentId.toLowerCase()] || {};
      var customer = customers[customerId.toLowerCase()] || {};
      return {
        reportId: str_(row['Report ID']), appointmentId: appointmentId,
        customerId: customerId,
        customerName: str_(appointment.customerName) || str_(customer['Customer Name']),
        phone: str_(appointment.phone) || str_(customer['Phone']),
        appointmentDate: normalizeDate_(appointment.appointmentDate),
        serviceType: str_(appointment.serviceType),
        block: str_(appointment.block),
        technicianId: str_(row['Technician ID']), technicianName: str_(row['Technician Name']),
        visitStatus: str_(row['Visit Status']), serviceCompleted: str_(row['Service Completed']),
        paymentReceived: str_(row['Payment Received']), collectedAmount: Number(row['Collected Amount']) || 0,
        paymentMethod: str_(row['Payment Method']),
        technicianNotes: str_(row['Technician Notes']), materialsSummary: str_(row['Materials Summary']),
        photoLink: str_(row['Photo/File Link']), voiceLink: str_(row['Voice Note Link']),
        createdBy: str_(row['Created By']), createdDate: str_(row['Created Date']),
        customerSignatureLink: str_(row['Customer Signature Link']),
        warrantyMonths: str_(row['Warranty Months']),
        notCompletedReason: str_(row['Reason Not Completed']),
        lastUpdated: str_(row['Last Updated']), updatedBy: str_(row['Updated By'])
      };
    }).filter(function (report) {
      var reportDate = report.appointmentDate || normalizeDate_(report.createdDate);
      if (from && reportDate < from) return false;
      if (to && reportDate > to) return false;
      if (technicianId && !sameText_(report.technicianId, technicianId)) return false;
      if (visitStatus && !sameText_(report.visitStatus, visitStatus)) return false;
      if (query) {
        var haystack = [report.reportId, report.appointmentId, report.customerId, report.customerName,
          report.phone, report.technicianName, report.serviceType, report.technicianNotes].join(' ').toLowerCase();
        if (haystack.indexOf(query) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      var left = (a.appointmentDate || '') + ' ' + (a.createdDate || '');
      var right = (b.appointmentDate || '') + ' ' + (b.createdDate || '');
      return left < right ? 1 : (left > right ? -1 : 0);
    });
    return ok_('', {
      reports: list.slice(0, 500),
      counts: {
        total: list.length,
        completed: list.filter(function (r) { return sameText_(r.serviceCompleted, 'Yes'); }).length,
        paid: list.filter(function (r) { return sameText_(r.paymentReceived, 'Yes'); }).length
      },
      totalCollected: list.reduce(function (sum, r) { return sum + r.collectedAmount; }, 0),
      truncated: list.length > 500
    });
}

/* ==========================================================================
 *  DRIVE UPLOADS
 * ========================================================================== */

/**
 * Saves a photo or voice note to Drive and hands back a shareable link.
 * Called by the Visit Report screen; the browser reads the file the technician
 * picked, turns it into base64, and posts it here.
 *
 * @param {Object} input { appointmentId, fileName, mimeType, base64Data }
 * @return {Object} { ok, message, data: { url, name } }
 */
function uploadFileToDrive(input) {
  return handle_(function () {
    input = input || {};

    var missing = missingFields_(input, [
      ['fileName', 'File name'],
      ['base64Data', 'File']
    ]);
    if (missing) return err_(missing);

    var bytes = Utilities.base64Decode(input.base64Data);
    var sizeMb = bytes.length / (1024 * 1024);
    if (sizeMb > CONFIG.MAX_UPLOAD_MB) {
      return err_('That file is ' + sizeMb.toFixed(1) + ' MB. The limit is ' +
                  CONFIG.MAX_UPLOAD_MB + ' MB.');
    }

    var blob = Utilities.newBlob(bytes, str_(input.mimeType) || 'application/octet-stream',
                                 str_(input.fileName));

    var root = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.DRIVE_FOLDER_NAME);
    var apptId = str_(input.appointmentId) || str_(input.referenceId) || 'Unfiled';
    var folder = getOrCreateFolder_(root, apptId);

    var file = folder.createFile(blob);

    // Anyone-with-link so the sheet's links open for the whole office.
    // Some Workspace domains forbid this; if so, keep the file and say so.
    var shared = true;
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (e) {
      shared = false;
    }

    return ok_(
      shared ? 'Uploaded.' : 'Uploaded, but this Drive account will not make link-sharing public. ' +
               'The link works for anyone you share the folder with.',
      { url: file.getUrl(), name: file.getName() }
    );
  });
}

/** Finds a subfolder by name, creating it the first time. */
function getOrCreateFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/* ==========================================================================
 *  PRIVATE
 * ========================================================================== */

var WARRANTY_MONTH_OPTIONS = ['1', '2', '3', '4', '6'];

/** Returns the warranty as '1'|'2'|'3'|'4'|'6', or '' when none/invalid. */
function normalizeWarrantyMonths_(v) {
  var s = str_(v).replace(/\D/g, '');
  return WARRANTY_MONTH_OPTIONS.indexOf(s) > -1 ? s : '';
}

/** Accepts yes/no/true/false/1/0 and returns exactly 'Yes', 'No', or ''. */
function normalizeYesNo_(v) {
  var s = str_(v).toLowerCase();
  if (['yes', 'y', 'true', '1'].indexOf(s) > -1) return 'Yes';
  if (['no', 'n', 'false', '0'].indexOf(s) > -1) return 'No';
  return '';
}

/**
 * Walks FOLLOWUP_RULES in Config.gs and returns the first rule that matches.
 * The last rule has no conditions, so there is always an answer.
 */
function pickFollowUpRule_(visitStatus, paymentReceived) {
  for (var i = 0; i < FOLLOWUP_RULES.length; i++) {
    var rule = FOLLOWUP_RULES[i];

    if (rule.visitStatusIn && !rule.visitStatusIn.some(function (s) {
      return sameText_(s, visitStatus);
    })) continue;

    if (rule.paymentReceived && !sameText_(rule.paymentReceived, paymentReceived)) continue;

    return rule;
  }
  return { days: 7, reason: 'Follow up with the customer' };
}
