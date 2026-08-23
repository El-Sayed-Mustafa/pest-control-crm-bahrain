/**
 * ============================================================================
 *  SERVICE CRM — WebApp.gs
 * ----------------------------------------------------------------------------
 *  The door into the web app.
 * ============================================================================
 */

/**
 * Serves the app. Apps Script calls this when someone opens the web app URL.
 * @param {Object} e query parameters, unused for now
 */
function doGet(e) {
  e = e || { parameter: {} };
  // Read-only staging health check. It never returns credentials or CRM rows.
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabaseHealth) === '1') {
    return jsonResponse_(testSupabaseConnection());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabasePrimaryStatus) === '1') {
    return jsonResponse_(getSupabasePrimaryStatus());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabasePrimaryCrudTest) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid test key.' });
    }
    return jsonResponse_(testSupabasePrimaryCrud());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabasePrimaryWorkflowTest) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid test key.' });
    }
    return jsonResponse_(testSupabasePrimaryBusinessWorkflow());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.customerProfilePerformance) === '1') {
    return jsonResponse_(testCustomerProfilePerformance());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.operationalCutoverTest) === '1') {
    return jsonResponse_(testSupabaseOperationalCutover());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.interactiveReadPerformance) === '1') {
    return jsonResponse_(testInteractiveReadPerformance());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.setupSheetBackup) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid setup key.' });
    }
    return jsonResponse_(setupSupabaseSheetBackupTrigger());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.processSheetBackup) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid backup key.' });
    }
    return jsonResponse_(processSupabaseSheetBackups());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.syncPrimarySheet)) {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid sync key.' });
    }
    return jsonResponse_(syncSupabasePrimarySheet(str_(e.parameter.syncPrimarySheet)));
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.comparePrimarySheet)) {
    return jsonResponse_(compareSupabasePrimarySheet(str_(e.parameter.comparePrimarySheet)));
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.leadsParity) === '1') {
    return jsonResponse_(compareLeadsSources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.bootstrapParity) === '1') {
    return jsonResponse_(compareBootstrapSources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.customersParity) === '1') {
    return jsonResponse_(compareCustomerSources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabaseCustomerMirrorTest) === '1') {
    return jsonResponse_(testSupabaseCustomerMirrorExisting());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.customerDualWriteTest) === '1') {
    return jsonResponse_(testSupabaseCustomerDualWrite());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.syncAppointments) === '1') {
    return jsonResponse_(syncAllAppointmentsToSupabase());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.appointmentsParity) === '1') {
    return jsonResponse_(compareAppointmentSources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.appointmentDualWriteTest) === '1') {
    return jsonResponse_(testSupabaseAppointmentDualWrite());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.reportsParity) === '1') {
    return jsonResponse_(compareVisitReportSources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.warrantiesParity) === '1') {
    return jsonResponse_(compareWarrantySources());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.managerBundleTest) === '1') {
    return jsonResponse_(testManagerDashboardInitial());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.setupDeferredMaintenance) === '1') {
    return jsonResponse_(setupDeferredCrmMaintenance());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.operationPerformance) === '1') {
    return jsonResponse_(testOperationPerformance());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.fastOperationsAudit) === '1') {
    return jsonResponse_(testFastOperationsAudit());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.processDeferredMaintenance) === '1') {
    return jsonResponse_(processDeferredCrmMaintenance());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabaseReportMirrorTest) === '1') {
    return jsonResponse_(testSupabaseVisitReportMirrorExisting());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.reportDualWriteTest) === '1') {
    return jsonResponse_(testSupabaseVisitReportDualWrite());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && str_(e.parameter && e.parameter.supabaseLeadWriteTest) === '1') {
    return jsonResponse_(testSupabaseLeadWriteAdapter());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && (
      str_(e.parameter && e.parameter.supabaseLeadMirrorTest) === '1' ||
      str_(e.parameter && e.parameter.leadMirrorTest) === '1')) {
    return jsonResponse_(testSupabaseLeadMirrorExisting());
  }
  if (CONFIG.ENVIRONMENT === 'staging' && (
      str_(e.parameter && e.parameter.leadDualWriteTest) === '1' ||
      str_(e.parameter && e.parameter.leaddualwritetest) === '1')) {
    return jsonResponse_(testSupabaseLeadDualWrite());
  }
  if (str_(e.parameter && e.parameter.debugBootstrap) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(getBootstrapData());
  }
  // Key-gated read-only probe for the manager insights query. The section
  // renders below the fold, so when it fails there is no way to read the real
  // server message from a screenshot - this returns it verbatim.
  // Key-gated read-only scan by name / date / address fragment, plus a raw-row
  // fetch that exposes source_payload - the pre-edit snapshot - for forensics.
  if (str_(e.parameter && e.parameter.debugScan) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(debugScanRecords_(str_(e.parameter.name), str_(e.parameter.date), str_(e.parameter.address)));
  }
  if (str_(e.parameter && e.parameter.debugRow) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(handle_(function () {
      var table = str_(e.parameter.table);
      if (['crm_customers', 'crm_appointments', 'crm_visit_reports', 'crm_leads', 'crm_follow_ups'].indexOf(table) < 0) {
        return err_('Table not allowed.');
      }
      var keyCol = { crm_customers: 'customer_id', crm_appointments: 'appointment_id',
        crm_visit_reports: 'report_id', crm_leads: 'lead_id', crm_follow_ups: 'follow_up_id' }[table];
      var q = { select: '*' };
      q[keyCol] = 'eq.' + str_(e.parameter.id);
      return ok_('', supabaseSelect_(table, q));
    }));
  }

  // One-shot, key-gated restore for CUST-2749 (+966502166612): his 28/5/2026
  // visit was in the paper logbook but was missed by the Excel reconciliation.
  // The customer confirmed it, and the office's own contact-name convention
  // records it as "28. 5. 2026 33ز" - 33 BHD, وزغ. Restored in exactly the
  // shape the other historical logbook visits were imported in.
  if (str_(e.parameter && e.parameter.repairHatem) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(repairHatemHistory_());
  }

  // One-shot, key-gated repair for APPT-4029 (Hana Radhi): the 2026-08-20
  // booking was written OVER the 2026-08-12 inspection instead of being a new
  // row. This restores the original from the frozen sheet's values, re-points
  // the old report at it, and reopens the 2026-08-20 visit for its own report.
  // Guarded so running it twice cannot double anything.
  if (str_(e.parameter && e.parameter.repairHana) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(repairHanaAppointment_());
  }

  // One-shot migration of the credentials out of source and into Script
  // Properties. Run once, then the literals in Config.js are emptied and this
  // endpoint becomes a no-op that only reports what is stored.
  if (str_(e.parameter && e.parameter.seedSecrets) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(seedSecretsIntoProperties_());
  }

  // Key-gated read of the FROZEN Google Sheet - the state as it was before the
  // Supabase cutover, which makes it the recovery source for damaged rows.
  if (str_(e.parameter && e.parameter.debugSheet) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(debugFrozenSheet_(str_(e.parameter.sheet), str_(e.parameter.digits), str_(e.parameter.contains)));
  }

  // Key-gated read-only probe: everything the database holds for one phone
  // number, across every table at once. Built to diagnose records that a
  // profile screen cannot see because they hang off the wrong customer id.
  if (str_(e.parameter && e.parameter.debugPhone) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(debugPhoneHistory_(str_(e.parameter.digits)));
  }
  if (str_(e.parameter && e.parameter.debugInsights) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return jsonResponse_({ ok: false, message: 'Invalid debug key.' });
    }
    return jsonResponse_(getManagerDashboardInsights({
      month: str_(e.parameter.month),
      compareMonth: str_(e.parameter.compareMonth),
      password: str_(e.parameter.password)
    }));
  }
  if (str_(e.parameter && e.parameter.leads) === '1') {
    var leadsTemplate = HtmlService.createTemplateFromFile('LeadsIndex');
    leadsTemplate.appName = CONFIG.APP_NAME;
    return leadsTemplate.evaluate()
      .setTitle(CONFIG.APP_NAME + ' - Leads')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  }
  var isTechnicianPortal = str_(e.parameter && e.parameter.portal).toLowerCase() === 'technician';

  if (isTechnicianPortal) {
    var techTemplate = HtmlService.createTemplateFromFile('TechnicianIndex');
    techTemplate.appName = CONFIG.APP_NAME;
    return techTemplate.evaluate()
      .setTitle(CONFIG.APP_NAME + ' - Technician')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  }

  var gate = accessDenialReason_();
  if (gate) return HtmlService.createHtmlOutput(deniedPage_(gate)).setTitle(CONFIG.APP_NAME);
  var template = HtmlService.createTemplateFromFile('Index');
  template.appName = CONFIG.APP_NAME;
  template.environmentLabel = str_(CONFIG.ENVIRONMENT_LABEL);
  // Put the lightweight bootstrap in the first HTML response. This removes a
  // second Apps Script cold start before the dashboard becomes interactive.
  // Escape HTML-significant characters because this JSON is printed inside a
  // script element in Index.html.
  // Keep the Apps Script HTML response lightweight. The browser fetches the
  // real settings and summary directly from Supabase as soon as it starts.
  var initialBootstrap = {
    ok:true,message:'',data:{
      appName:CONFIG.APP_NAME,environment:str_(CONFIG.ENVIRONMENT) || 'production',
      environmentLabel:str_(CONFIG.ENVIRONMENT_LABEL),
      supabase:{enabled:CONFIG.SUPABASE_ENABLED === true,readsEnabled:true,writesEnabled:true,fastApi:getFastApiClientConfig_()},
      user:{email:currentUserEmail_(),name:currentUserName_()},role:'office',
      technicianPortalUrl:getTechnicianPortalUrl_()
    }
  };
  template.initialBootstrapJson = JSON.stringify(initialBootstrap || {})
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return template.evaluate()
    .setTitle(CONFIG.APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/**
 * Receives external integrations. Green API posts WhatsApp message webhooks here.
 * Use: /exec?greenApiWebhook=1&key=<CONFIG.GREEN_API_WEBHOOK_KEY>
 */
function doPost(e) {
  e = e || { parameter: {}, postData: {} };
  if (str_(e.parameter && e.parameter.greenApiWebhook) === '1') {
    return greenApiWebhookResponse_(handleGreenApiWebhook_(e));
  }
  if (str_(e.parameter && e.parameter.greenApiImportChats) === '1') {
    return greenApiWebhookResponse_(importGreenApiChatsPayload_(e));
  }
  if (str_(e.parameter && e.parameter.greenApiPullChats) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return greenApiWebhookResponse_({ ok: false, message: 'Invalid Green API pull key.' });
    }
    return greenApiWebhookResponse_(extractGreenApiUnknownLeads(Number(e.parameter && e.parameter.limit) || CONFIG.GREEN_API_PULL_LIMIT || 300));
  }
  if (str_(e.parameter && e.parameter.greenApiRepairLeads) === '1') {
    if (!CONFIG.GREEN_API_WEBHOOK_KEY || str_(e.parameter && e.parameter.key) !== CONFIG.GREEN_API_WEBHOOK_KEY) {
      return greenApiWebhookResponse_({ ok: false, message: 'Invalid Green API repair key.' });
    }
    return greenApiWebhookResponse_(repairLeadCustomerSync());
  }
  return greenApiWebhookResponse_({ ok: false, message: 'Unknown POST endpoint.' });
}

function greenApiWebhookResponse_(result) {
  return jsonResponse_(result || { ok: true });
}

function jsonResponse_(result) {
  return ContentService
    .createTextOutput(JSON.stringify(result || { ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Pulls one HTML file into another.
 * Used as <?!= include('Styles') ?> inside Index.html.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Everything the app needs on load, in one round trip: who is signed in, and
 * every dropdown list. Two calls here would mean two cold starts.
 *
 * @return {Object} { ok, data: { user, settings, summary, appName } }
 */
function getBootstrapData() {
  return handle_(function () {
    var settings = getSettings();
    if (!settings.ok) return settings;

    var summary = getHomeSummary();
    if (!summary.ok) {
      return err_('Dashboard data could not load. ' + (summary.message || 'Please try again.'));
    }

    return ok_('', {
      appName: CONFIG.APP_NAME,
      environment: str_(CONFIG.ENVIRONMENT) || 'production',
      environmentLabel: str_(CONFIG.ENVIRONMENT_LABEL),
      supabase: {
        enabled: CONFIG.SUPABASE_ENABLED === true,
        readsEnabled: CONFIG.SUPABASE_READS_ENABLED === true,
        writesEnabled: CONFIG.SUPABASE_WRITES_ENABLED === true,
        fastApi: getFastApiClientConfig_()
      },
      user: {
        email: currentUserEmail_(),
        name: currentUserName_()
      },
      settings: settings.data,
      summary: summary.data,
      role: 'office',
      technicianPortalUrl: getTechnicianPortalUrl_(),
      sheetUrl: ss_().getUrl()
    });
  });
}

/* --------------------------------------------------------------------------
 *  Access control
 * ------------------------------------------------------------------------ */

/**
 * Returns '' when the current user may use the app, otherwise a plain-English
 * reason. Off by default — turn it on in Config.gs once the real employee
 * emails are in the Settings tab.
 */
function accessDenialReason_() {
  if (!CONFIG.RESTRICT_TO_EMPLOYEES) return '';

  var email = currentUserEmail_();
  if (!email) {
    return 'The app cannot tell who you are. Ask your administrator to redeploy it with ' +
           'access set to "Anyone with a Google account".';
  }

  var allowed = parseEmployees_(readSettingsColumn_('Employees'))
    .filter(function (p) { return p.email; });

  if (!allowed.length) {
    return 'No employee emails are listed in the Settings tab, so nobody can be let in. ' +
           'Add them as  Name <email@company.com>  and try again.';
  }

  var match = allowed.some(function (p) {
    return p.email.toLowerCase() === email.toLowerCase();
  });

  return match ? '' : email + ' is not on the employee list for this CRM.';
}

/** The page shown to someone who is not allowed in. */
function deniedPage_(reason) {
  return '' +
    '<!DOCTYPE html><html lang="ar" dir="rtl"><head><base target="_top">' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>' +
    'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:linear-gradient(135deg,#f6f8f7,#e6efed);font:16px/1.8 system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;color:#12181c;padding:24px}' +
    '.card{background:#fff;border:1px solid #dce2e1;border-radius:16px;padding:32px;max-width:520px;box-shadow:0 18px 50px rgba(18,24,28,.10)}' +
    'h1{margin:0 0 8px;font-size:22px;color:#0e4f4a}p{margin:0;color:#5b6470}.en{direction:ltr;text-align:left;margin-top:14px;padding-top:14px;border-top:1px solid #e4e9e8;font-size:13px}' +
    '</style></head><body><div class="card">' +
    '<h1>لا توجد صلاحية للدخول</h1><p>يرجى التواصل مع مسؤول النظام للتأكد من إضافة بريدك ضمن قائمة الموظفين.</p>' +
    '<p class="en">' + escapeHtml_(reason) + '</p>' +
    '</div></body></html>';
}

function technicianDeniedPage_(reason) {
  return '' +
    '<!DOCTYPE html><html lang="ar" dir="rtl"><head><base target="_top">' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#edf4f1;font:16px/1.8 system-ui,Tahoma,sans-serif;color:#17201f;padding:24px}.card{background:#fff;border:1px solid #d8e4df;border-radius:18px;padding:30px;max-width:560px;box-shadow:0 20px 60px rgba(16,47,44,.12)}.logo{width:54px;height:54px;border-radius:16px;background:#0e4f4a;color:white;display:grid;place-items:center;font-size:28px;margin-bottom:16px}h1{margin:0 0 8px;color:#0e4f4a;font-size:23px}p{margin:0;color:#5b6864}.reason{direction:ltr;text-align:left;margin-top:15px;padding-top:15px;border-top:1px solid #e4ece9;font-size:13px}</style>' +
    '</head><body><div class="card"><div class="logo">&#128737;</div><h1>تعذر فتح بوابة الفني</h1>' +
    '<p>افتح رابط بوابة الفني ثم سجل الدخول بكود الفني وكلمة المرور.</p>' +
    '<p class="reason">' + escapeHtml_(reason) + '</p></div></body></html>';
}

/** Minimal HTML escaping for the few strings we inject server-side. */
function escapeHtml_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The full cross-table story of one phone number, matched on trailing digits. */
function debugPhoneHistory_(digits) {
  return handle_(function () {
    digits = str_(digits).replace(/[^0-9]/g, '');
    if (digits.length < 8) return err_('Give at least 8 digits.');
    var tail = digits.slice(-8);
    var like = 'like.*' + tail;

    var customers = supabaseSelect_('crm_customers', {
      select: 'customer_id,customer_name,phone,secondary_phone,area,address,secondary_address,address_3,created_by,created_date,last_updated,source_row,record_updated_at',
      or: '(phone_digits.' + like + ',secondary_phone_digits.' + like + ')'
    });
    var ids = customers.map(function (c) { return str_(c.customer_id); }).filter(Boolean);

    var orParts = ['phone_digits.' + like];
    ids.forEach(function (id) { orParts.push('customer_id.eq.' + id); });
    var appointments = supabaseSelect_('crm_appointments', {
      select: 'appointment_id,customer_id,customer_name,phone,appointment_date,start_time,service_type,appointment_status,report_status,visit_address,created_by,created_date,source_row,record_updated_at',
      or: '(' + orParts.join(',') + ')',
      order: 'appointment_date.desc'
    });

    var apptIds = appointments.map(function (a) { return str_(a.appointment_id); }).filter(Boolean);
    var reportParts = [];
    ids.forEach(function (id) { reportParts.push('customer_id.eq.' + id); });
    apptIds.forEach(function (id) { reportParts.push('appointment_id.eq.' + id); });
    var reports = reportParts.length ? supabaseSelect_('crm_visit_reports', {
      select: 'report_id,appointment_id,customer_id,visit_status,collected_amount,technician_name,created_date,created_by,source_row,record_updated_at',
      or: '(' + reportParts.join(',') + ')',
      order: 'created_date.desc'
    }) : [];

    var leads = supabaseSelect_('crm_leads', {
      select: 'lead_id,whatsapp_number,customer_name,status,lead_result,existing_customer_id,converted_customer_id,call_done,created_at,last_action_by,last_action_at,record_updated_at',
      'whatsapp_digits': like
    });

    var followups = supabaseSelect_('crm_follow_ups', {
      select: 'follow_up_id,customer_id,appointment_id,customer_name,follow_up_date,follow_up_status,reason,created_by,record_updated_at',
      or: '(phone_digits.' + like + (ids.length ? ',' + ids.map(function (id) { return 'customer_id.eq.' + id; }).join(',') : '') + ')'
    });

    return ok_('', {
      digits: tail, customers: customers, appointments: appointments,
      reports: reports, leads: leads, followups: followups
    });
  });
}

/** Read-only scan across customers and appointments by name, date or address. */
function debugScanRecords_(name, date, address) {
  return handle_(function () {
    var out = {};
    if (str_(name)) {
      out.customers = supabaseSelect_('crm_customers', {
        select: 'customer_id,customer_name,phone,secondary_phone,address,secondary_address,created_by,created_date,last_updated,source_row',
        customer_name: 'ilike.*' + str_(name) + '*'
      });
      out.appointmentsByName = supabaseSelect_('crm_appointments', {
        select: 'appointment_id,customer_id,customer_name,phone,appointment_date,service_type,appointment_status,report_status,visit_address,created_by,created_date,source_row',
        customer_name: 'ilike.*' + str_(name) + '*',
        order: 'appointment_date.desc'
      });
    }
    if (str_(date)) {
      out.appointmentsByDate = supabaseSelect_('crm_appointments', {
        select: 'appointment_id,customer_id,customer_name,phone,appointment_date,start_time,service_type,appointment_status,report_status,visit_address,created_by,created_date,source_row,record_updated_at',
        appointment_date: 'eq.' + str_(date),
        order: 'start_time.asc'
      });
    }
    if (str_(address)) {
      out.appointmentsByAddress = supabaseSelect_('crm_appointments', {
        select: 'appointment_id,customer_id,customer_name,phone,appointment_date,service_type,appointment_status,visit_address,created_date,source_row',
        visit_address: 'ilike.*' + str_(address) + '*'
      });
      out.customersByAddress = supabaseSelect_('crm_customers', {
        select: 'customer_id,customer_name,phone,address,secondary_address,address_3,created_date,source_row',
        or: '(address.ilike.*' + str_(address) + '*,secondary_address.ilike.*' + str_(address) + '*,address_3.ilike.*' + str_(address) + '*)'
      });
    }
    return ok_('', out);
  });
}

/** Searches one frozen sheet tab for a phone-digit tail or a text fragment. */
function debugFrozenSheet_(sheetKey, digits, contains) {
  return handle_(function () {
    var names = { customers: SHEETS.CUSTOMERS, appointments: SHEETS.APPOINTMENTS,
      reports: SHEETS.VISIT_REPORTS, leads: SHEETS.LEADS };
    var sheetName = names[str_(sheetKey).toLowerCase()];
    if (!sheetName) return err_('sheet must be one of: customers, appointments, reports, leads');
    var tail = str_(digits).replace(/[^0-9]/g, '').slice(-8);
    var needle = str_(contains);
    if (!tail && !needle) return err_('Give digits or contains.');
    // Read straight from the tab, bypassing the Supabase-primary switch.
    var table = readTableFromSheet_(sheetName);
    var hits = [];
    table.rows.forEach(function (row) {
      var joined = table.headers.map(function (h) { return str_(row[h]); }).join(' | ');
      var rowDigits = joined.replace(/[^0-9]/g, '');
      var match = (tail && rowDigits.indexOf(tail) >= 0) ||
                  (needle && joined.indexOf(needle) >= 0);
      if (match) {
        var out = { _row: row._row };
        table.headers.forEach(function (h) { out[h] = row[h]; });
        hits.push(out);
      }
    });
    return ok_('', { sheet: sheetName, matches: hits.slice(0, 40), total: hits.length });
  });
}

function repairHanaAppointment_() {
  return handle_(function () {
    // Preconditions: the damage is still exactly as diagnosed.
    var current = supabaseSelect_('crm_appointments', { select: '*', appointment_id: 'eq.APPT-4029' });
    if (!current.length) return err_('APPT-4029 not found.');
    var appt = current[0];
    if (str_(appt.appointment_date) !== '2026-08-20') return err_('APPT-4029 is no longer on 2026-08-20 - already repaired?');
    var report = supabaseSelect_('crm_visit_reports', { select: 'report_id,appointment_id', report_id: 'eq.RPT-3947' });
    if (!report.length || str_(report[0].appointment_id) !== 'APPT-4029') {
      return err_('RPT-3947 does not point at APPT-4029 - already repaired?');
    }
    var existing = supabaseSelect_('crm_appointments', {
      select: 'appointment_id', customer_id: 'eq.CUST-2675', appointment_date: 'eq.2026-08-12'
    });
    if (existing.length) return err_('CUST-2675 already has an appointment on 2026-08-12: ' + existing[0].appointment_id);

    var newId = generateUniqueId(ID_PREFIX[SHEETS.APPOINTMENTS], SHEETS.APPOINTMENTS);

    // The restored inspection, field for field from the frozen sheet row 3969.
    supabaseRequest_('/rest/v1/crm_appointments', { method: 'post', payload: {
      appointment_id: newId, customer_id: 'CUST-2675', customer_name: 'Hana Radhi',
      phone: '+97338376456', service_type: 'فئران + نمل + وزغ',
      appointment_date: '2026-08-12', start_time: '12:45', end_time: '12:50',
      technician_vehicle: 'hyder', price: 0, payment_status: 'Paid',
      appointment_status: 'Completed', created_by: 'ريهام',
      created_date: '2026-08-12T07:19:00+00:00',
      notification_status: 'Details emailed', report_status: 'Filed',
      visit_type: 'Inspection',
      visit_address: 'مبنى 239، طريق 1304، مجمع 313',
      visit_google_maps_link: 'https://maps.google.com/?q=26.225155,50.563148',
      final_price: 50, payment_method: 'BenefitPay', day_order: 3,
      notes: 'استُعيد هذا الموعد: حجز 2026-08-20 كان قد كُتب فوقه (راجع APPT-4029).',
      source_system: 'supabase_primary'
    }, headers: { Prefer: 'return=minimal' } });

    // The 2026-08-12 report belongs to the restored inspection.
    supabaseRequest_('/rest/v1/crm_visit_reports?report_id=eq.RPT-3947', {
      method: 'patch',
      payload: { appointment_id: newId, last_updated: new Date().toISOString(), updated_by: 'CRM Repair' },
      headers: { Prefer: 'return=minimal' }
    });

    // APPT-4029 stays as the 2026-08-20 visit, now honestly missing its own
    // report; the first visit's payment figures no longer describe it.
    supabaseRequest_('/rest/v1/crm_appointments?appointment_id=eq.APPT-4029', {
      method: 'patch',
      payload: {
        report_status: '', payment_status: 'Unpaid', final_price: null, payment_method: '',
        visit_google_maps_link: 'https://maps.google.com/?q=26.225155,50.563148',
        notes: str_(appt.notes ? appt.notes + '\n' : '') +
          'زيارة 2026-08-20. ملاحظة: زيارة 2026-08-12 الأصلية استُعيدت في موعد منفصل (' + newId + ') وتقريرها RPT-3947 معها. تقرير زيارة 2026-08-20 لم يُرفع بعد.'
      },
      headers: { Prefer: 'return=minimal' }
    });

    return ok_('Repaired.', { restoredAppointment: newId, reportMovedTo: newId, reopened: 'APPT-4029' });
  });
}

function repairHatemHistory_() {
  return handle_(function () {
    var customer = supabaseSelect_('crm_customers', { select: 'customer_id,customer_name', customer_id: 'eq.CUST-2749' });
    if (!customer.length) return err_('CUST-2749 not found.');
    var existing = supabaseSelect_('crm_appointments', {
      select: 'appointment_id', customer_id: 'eq.CUST-2749', appointment_date: 'eq.2026-05-28'
    });
    if (existing.length) return err_('CUST-2749 already has a 2026-05-28 appointment: ' + existing[0].appointment_id);

    var apptId = generateUniqueId(ID_PREFIX[SHEETS.APPOINTMENTS], SHEETS.APPOINTMENTS);
    var reportId = generateUniqueId(ID_PREFIX[SHEETS.VISIT_REPORTS], SHEETS.VISIT_REPORTS);
    var note = 'زيارة تاريخية مستوردة من سجلات العميل. استُعيدت بعد تأكيد العميل — المصدر: اسم جهة الاتصال (28. 5. 2026 33ز).';

    supabaseRequest_('/rest/v1/crm_appointments', { method: 'post', payload: {
      appointment_id: apptId, customer_id: 'CUST-2749',
      customer_name: str_(customer[0].customer_name), phone: '+966502166612',
      service_type: 'وزغ', appointment_date: '2026-05-28',
      technician_vehicle: 'hyder', price: 0, payment_status: 'Paid',
      appointment_status: 'Completed', report_status: 'Filed',
      visit_type: 'Appointment',
      visit_address: 'مبنى 38، طريق 10، مجمع 1010',
      final_price: 33, created_by: 'CRM Repair',
      created_date: '2026-05-28T09:00:00+00:00',
      notes: note, source_system: 'supabase_primary'
    }, headers: { Prefer: 'return=minimal' } });

    supabaseRequest_('/rest/v1/crm_visit_reports', { method: 'post', payload: {
      report_id: reportId, appointment_id: apptId, customer_id: 'CUST-2749',
      visit_status: 'Completed', service_completed: true, payment_received: true,
      collected_amount: 33, technician_name: 'hyder',
      technician_notes: note, created_by: 'CRM Repair',
      created_date: '2026-05-28T12:00:00+00:00',
      source_system: 'supabase_primary'
    }, headers: { Prefer: 'return=minimal' } });

    return ok_('Restored.', { appointment: apptId, report: reportId });
  });
}

/**
 * Copies the Green API credentials from CONFIG into Script Properties, without
 * overwriting a value that is already stored, and reports back only the length
 * of each - never the value itself.
 */
function seedSecretsIntoProperties_() {
  return handle_(function () {
    var props = PropertiesService.getScriptProperties();
    var wanted = {
      GREEN_API_WEBHOOK_KEY: str_(CONFIG.GREEN_API_WEBHOOK_KEY),
      GREEN_API_INSTANCE_ID: str_(CONFIG.GREEN_API_INSTANCE_ID),
      GREEN_API_TOKEN: str_(CONFIG.GREEN_API_TOKEN)
    };
    var report = {};
    Object.keys(wanted).forEach(function (name) {
      var stored = str_(props.getProperty(name));
      if (!stored && wanted[name]) {
        props.setProperty(name, wanted[name]);
        stored = wanted[name];
        report[name] = 'written (' + stored.length + ' chars)';
      } else if (stored) {
        report[name] = 'already stored (' + stored.length + ' chars)';
      } else {
        report[name] = 'MISSING - nothing in CONFIG to copy';
      }
    });
    return ok_('', report);
  });
}
