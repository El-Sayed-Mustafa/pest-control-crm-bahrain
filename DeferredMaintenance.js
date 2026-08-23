/**
 * Short writes stay short: expensive derived views and Google notifications
 * are processed by one minute trigger after the business row is committed.
 */
var DEFERRED_MAINTENANCE_HANDLER_ = 'processDeferredCrmMaintenance';
var DEFERRED_TRIGGER_READY_PROPERTY_ = 'CRM_DEFERRED_TRIGGER_READY';
var CALENDAR_VIEW_DIRTY_PROPERTY_ = 'CRM_CALENDAR_VIEW_DIRTY';
var APPOINTMENT_JOB_PREFIX_ = 'CRM_APPOINTMENT_JOB_';
var CUSTOMER_IDENTITY_JOB_PREFIX_ = 'CRM_CUSTOMER_IDENTITY_JOB_';

function ensureDeferredCrmMaintenanceTrigger_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(DEFERRED_TRIGGER_READY_PROPERTY_) === '1') return true;
  var exists = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === DEFERRED_MAINTENANCE_HANDLER_;
  });
  if (!exists) ScriptApp.newTrigger(DEFERRED_MAINTENANCE_HANDLER_).timeBased().everyMinutes(1).create();
  props.setProperty(DEFERRED_TRIGGER_READY_PROPERTY_, '1');
  return true;
}

function setupDeferredCrmMaintenance() {
  return handle_(function () {
    PropertiesService.getScriptProperties().deleteProperty(DEFERRED_TRIGGER_READY_PROPERTY_);
    ensureDeferredCrmMaintenanceTrigger_();
    return ok_('Deferred CRM maintenance is ready.');
  });
}

function queueCalendarViewRebuild_() {
  if (CONFIG.SHEETS_BACKUP_ENABLED !== true) return false;
  PropertiesService.getScriptProperties().setProperty(CALENDAR_VIEW_DIRTY_PROPERTY_, new Date().toISOString());
  return true;
}

function appointmentJobKey_(appointmentId) {
  return APPOINTMENT_JOB_PREFIX_ + str_(appointmentId);
}

function queueAppointmentJob_(appointmentId, kind, status) {
  var id = str_(appointmentId);
  if (!id) return false;
  var props = PropertiesService.getScriptProperties();
  var key = appointmentJobKey_(id);
  var job = { appointmentId: id, notify: false, resync: false, status: '', attempts: 0 };
  try { job = Object.assign(job, JSON.parse(props.getProperty(key) || '{}')); } catch (ignored) {}
  if (kind === 'notify') job.notify = true;
  if (kind === 'resync') job.resync = true;
  if (kind === 'status') job.status = str_(status);
  job.queuedAt = new Date().toISOString();
  props.setProperty(key, JSON.stringify(job));
  return true;
}

function queueAppointmentNotification_(appointmentId) {
  queueAppointmentJob_(appointmentId, 'notify', '');
  return { email: false, calendar: false, queued: true, recipient: '', message: 'Notification queued.' };
}

function queueAppointmentResync_(appointmentId) {
  queueAppointmentJob_(appointmentId, 'resync', '');
  return { email: false, calendar: false, queued: true, recipient: '', message: 'Updated notification queued.' };
}

function queueAppointmentCalendarStatus_(appointmentId, status) {
  return queueAppointmentJob_(appointmentId, 'status', status);
}

function queueCustomerIdentitySync_(customerId, customerName, phone, phones) {
  var id = str_(customerId);
  if (!id) return false;
  PropertiesService.getScriptProperties().setProperty(CUSTOMER_IDENTITY_JOB_PREFIX_ + id, JSON.stringify({
    customerId: id,
    customerName: str_(customerName),
    phone: str_(phone),
    phones: (phones || []).map(str_).filter(function (value) { return value; }),
    queuedAt: new Date().toISOString(),
    attempts: 0
  }));
  return true;
}

function processDeferredCrmMaintenance() {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var summary = { calendarView: false, notifications: 0, customerIdentities: 0, googleJobs: 0, sheetBackups: 0, failed: 0, remaining: 0 };

  // Direct Supabase writes enqueue only the Google-specific side effects here.
  // The user's Save button has already completed before this worker starts.
  if (CONFIG.SUPABASE_PRIMARY_DATABASE === true) {
    try {
      var googleResult = processSupabaseGoogleJobs_();
      summary.googleJobs = Number(googleResult.processed || 0);
      summary.failed += Number(googleResult.failed || 0);
    } catch (googleQueueError) {
      summary.failed++;
      Logger.log('Supabase Google queue failed: ' + googleQueueError);
    }
  }

  // The same already-authorized one-minute worker now drains the durable
  // Supabase -> Sheets backup queue. No second trigger or extra user action is
  // required.
  if (CONFIG.SUPABASE_PRIMARY_DATABASE === true && CONFIG.SHEETS_BACKUP_ENABLED === true) {
    try {
      var backupResult = processSupabaseSheetBackups();
      if (backupResult && backupResult.ok === false) throw new Error(backupResult.message || 'Sheets backup failed.');
      summary.sheetBackups = backupResult && backupResult.data ? Number(backupResult.data.completed || 0) : 0;
    } catch (backupError) {
      summary.failed++;
      Logger.log('Supabase Sheets backup worker failed: ' + backupError);
    }
  }

  var dirtyStamp = str_(all[CALENDAR_VIEW_DIRTY_PROPERTY_]);
  if (dirtyStamp) {
    if (CONFIG.SHEETS_BACKUP_ENABLED !== true) {
      props.deleteProperty(CALENDAR_VIEW_DIRTY_PROPERTY_);
      dirtyStamp = '';
    }
  }
  if (dirtyStamp) {
    try {
      var rebuilt = rebuildCalendarView();
      if (rebuilt && rebuilt.ok === false) throw new Error(rebuilt.message || 'Calendar view rebuild failed.');
      if (props.getProperty(CALENDAR_VIEW_DIRTY_PROPERTY_) === dirtyStamp) {
        props.deleteProperty(CALENDAR_VIEW_DIRTY_PROPERTY_);
      }
      summary.calendarView = true;
    } catch (calendarError) {
      summary.failed++;
      Logger.log('Deferred Calendar_View rebuild failed: ' + calendarError);
    }
  }

  var keys = Object.keys(all).filter(function (key) { return key.indexOf(APPOINTMENT_JOB_PREFIX_) === 0; }).sort().slice(0, 10);
  keys.forEach(function (key) {
    var job;
    try {
      job = JSON.parse(props.getProperty(key) || all[key] || '{}');
      if (!job.appointmentId) throw new Error('Appointment job is missing its ID.');
      if (job.resync) resyncAppointmentNotification_(job.appointmentId);
      else if (job.notify) notifyTechnicianForAppointment_(job.appointmentId);
      if (job.status) syncAppointmentCalendarStatus_(job.appointmentId, job.status);
      props.deleteProperty(key);
      summary.notifications++;
    } catch (error) {
      summary.failed++;
      job = job || {};
      job.attempts = Number(job.attempts || 0) + 1;
      job.lastError = String(error && error.message || error).slice(0, 500);
      job.lastAttemptAt = new Date().toISOString();
      if (job.attempts >= 5) props.deleteProperty(key);
      else props.setProperty(key, JSON.stringify(job));
      Logger.log('Deferred appointment job failed for ' + key + ': ' + error);
    }
  });

  var identityKeys = Object.keys(all).filter(function (key) {
    return key.indexOf(CUSTOMER_IDENTITY_JOB_PREFIX_) === 0;
  }).sort().slice(0, 3);
  identityKeys.forEach(function (key) {
    var job;
    try {
      job = JSON.parse(props.getProperty(key) || all[key] || '{}');
      if (!job.customerId) throw new Error('Customer identity job is missing its ID.');
      if (CONFIG.SUPABASE_PRIMARY_DATABASE === true) {
        supabaseRpc_('crm_sync_customer_identity', {
          p_customer_id:job.customerId, p_customer_name:job.customerName, p_phone:job.phone
        });
      } else {
        syncCustomerIdentity_(SHEETS.APPOINTMENTS, job.customerId, job.customerName, job.phone);
        syncCustomerIdentity_(SHEETS.FOLLOW_UPS, job.customerId, job.customerName, job.phone);
        syncCustomerIdentity_(SHEETS.CUSTOMER_CALLS, job.customerId, job.customerName, job.phone);
        syncLeadCustomerName_(job.customerId, job.customerName, job.phones || [job.phone]);
      }
      props.deleteProperty(key);
      summary.customerIdentities++;
    } catch (error) {
      summary.failed++;
      job = job || {};
      job.attempts = Number(job.attempts || 0) + 1;
      job.lastError = String(error && error.message || error).slice(0, 500);
      job.lastAttemptAt = new Date().toISOString();
      if (job.attempts >= 5) props.deleteProperty(key);
      else props.setProperty(key, JSON.stringify(job));
      Logger.log('Deferred customer identity sync failed for ' + key + ': ' + error);
    }
  });

  summary.remaining = Object.keys(props.getProperties()).filter(function (key) {
    return key.indexOf(APPOINTMENT_JOB_PREFIX_) === 0 || key.indexOf(CUSTOMER_IDENTITY_JOB_PREFIX_) === 0;
  }).length;
  return summary;
}

/** Drains Google-only work created by the Supabase Edge API. */
function processSupabaseGoogleJobs_() {
  var events = supabaseSelect_('crm_sync_outbox', {
    select:'*',status:'eq.pending',next_attempt_at:'lte.' + new Date().toISOString(),
    order:'outbox_id.asc',limit:15
  }).filter(function (event) { return str_(event.entity_type) !== 'sheet_backup'; });
  var processed = 0, failed = 0;
  events.forEach(function (event) {
    try {
      var payload = event.payload || {};
      var type = str_(event.event_type);
      var entityId = str_(event.entity_id);
      if (type === 'appointment_created') queueAppointmentNotification_(entityId);
      else if (type === 'appointment_updated') queueAppointmentResync_(entityId);
      else if (type === 'appointment_status') queueAppointmentCalendarStatus_(entityId, str_(payload.status));
      else if (type === 'appointment_deleted') {
        var eventId = str_(payload.calendarEventId);
        if (eventId && CONFIG.CREATE_CALENDAR_EVENTS) {
          var calendarEvent = getDispatchCalendar_().getEventById(eventId);
          if (calendarEvent) calendarEvent.deleteEvent();
        }
      } else if (type === 'contract_appointments_created') {
        (payload.appointmentIds || []).slice(0, 50).forEach(function (id) { queueAppointmentNotification_(id); });
      } else if (type === 'contract_status' && sameText_(payload.status, 'Cancelled')) {
        var cancelled = supabaseSelect_('crm_appointments', {
          select:'appointment_id',contract_id:'eq.' + entityId,appointment_status:'eq.Cancelled',limit:500
        });
        cancelled.forEach(function (row) { queueAppointmentCalendarStatus_(row.appointment_id, 'Cancelled'); });
      } else if (type === 'report_saved') {
        var reports = supabaseSelect_('crm_visit_reports', { select:'*',report_id:'eq.' + entityId,limit:1 });
        var report = reports[0];
        if (report) {
          var appointments = supabaseSelect_('crm_appointments', { select:'*',appointment_id:'eq.' + report.appointment_id,limit:1 });
          var appointment = appointments[0] || {};
          queueAppointmentCalendarStatus_(report.appointment_id, str_(appointment.appointment_status));
          if (report.payment_received === true && Number(report.collected_amount || 0) > 0 || sameText_(appointment.visit_type, 'Complaint')) {
            var customers = supabaseSelect_('crm_customers', { select:'*',customer_id:'eq.' + report.customer_id,limit:1 });
            var customer = customers[0] || {};
            queuePaidVisitContact_({ reportId:report.report_id,customerId:report.customer_id,
              customerName:appointment.customer_name || customer.customer_name,phone:appointment.phone || customer.phone,
              secondaryPhone:customer.secondary_phone,treatmentDate:appointment.appointment_date,
              serviceType:appointment.service_type,amountPaid:Number(report.collected_amount || 0),
              isComplaint:sameText_(appointment.visit_type, 'Complaint') });
          }
        }
      }
      supabasePatch_('crm_sync_outbox', { outbox_id:'eq.' + event.outbox_id }, {
        status:'processed',processed_at:new Date().toISOString(),attempts:Number(event.attempts || 0) + 1,last_error:null
      });
      processed++;
    } catch (error) {
      failed++;
      var attempts = Number(event.attempts || 0) + 1;
      supabasePatch_('crm_sync_outbox', { outbox_id:'eq.' + event.outbox_id }, {
        status:attempts >= 8 ? 'failed' : 'pending',attempts:attempts,
        last_error:String(error && error.message || error).slice(0,1000),
        next_attempt_at:new Date(Date.now() + Math.min(attempts * 60000,900000)).toISOString()
      });
    }
  });
  return { selected:events.length,processed:processed,failed:failed };
}

/** Staging smoke test: rewrites identical values, so business data is unchanged. */
function testOperationPerformance() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('Not available.');
    var timings = {};

    var customer = readTable_(SHEETS.CUSTOMERS).rows[0];
    if (customer) {
      var customerStart = new Date().getTime();
      var customerResult = withLock_(function () {
        updateRow_(SHEETS.CUSTOMERS, customer._row, {
          'Customer Name': customer['Customer Name'], 'Phone': customer['Phone'],
          'Address': customer['Address'], 'Google Maps Link': customer['Google Maps Link'],
          'Lead Source': customer['Lead Source'], 'Notes': customer['Notes'],
          'Building': customer['Building'], 'Road': customer['Road'],
          'Block': customer['Block'], 'Apartment': customer['Apartment']
        });
        return ok_('');
      });
      if (!customerResult.ok) return customerResult;
      timings.customerTenFieldsMs = new Date().getTime() - customerStart;
    }

    var report = readTable_(SHEETS.VISIT_REPORTS).rows[0];
    if (report) {
      var reportStart = new Date().getTime();
      var reportResult = withLock_(function () {
        updateRow_(SHEETS.VISIT_REPORTS, report._row, {
          'Visit Status': report['Visit Status'], 'Service Completed': report['Service Completed'],
          'Payment Received': report['Payment Received'], 'Technician Notes': report['Technician Notes'],
          'Photo/File Link': report['Photo/File Link'], 'Voice Note Link': report['Voice Note Link'],
          'Collected Amount': report['Collected Amount'], 'Warranty Months': report['Warranty Months'],
          'Payment Method': report['Payment Method'], 'Updated By': report['Updated By']
        });
        return ok_('');
      });
      if (!reportResult.ok) return reportResult;
      timings.reportTenFieldsMs = new Date().getTime() - reportStart;
    }

    var followUp = readTable_(SHEETS.FOLLOW_UPS).rows[0];
    if (followUp) {
      var followStart = new Date().getTime();
      var followResult = withLock_(function () {
        updateRow_(SHEETS.FOLLOW_UPS, followUp._row, {
          'Follow-up Date': followUp['Follow-up Date'],
          'Follow-up Status': followUp['Follow-up Status'],
          'Notes': followUp['Notes']
        });
        return ok_('');
      });
      if (!followResult.ok) return followResult;
      timings.followUpThreeFieldsMs = new Date().getTime() - followStart;
    }

    return ok_('Fast write pipeline verified.', timings);
  });
}
