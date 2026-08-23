/**
 * Server-side Supabase access for the staging deployment.
 *
 * Required Script Properties:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *
 * The service key is never returned to the browser. Feature flags in Config.js
 * keep every read and write on Google Sheets until the matching parity gate
 * passes.
 */

function supabaseConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = str_(props.getProperty('SUPABASE_URL')).replace(/\/+$/, '');
  var key = str_(props.getProperty('SUPABASE_SERVICE_ROLE_KEY'));
  if (!url) throw new Error('SUPABASE_URL is missing from Script Properties.');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is missing from Script Properties.');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
    throw new Error('SUPABASE_URL is not a valid Supabase project URL.');
  }
  return { url: url, key: key, schema: str_(CONFIG.SUPABASE_SCHEMA) || 'public' };
}

function supabaseDomainReadEnabled_(domain) {
  var flags = CONFIG.SUPABASE_READ_DOMAINS || {};
  var enabled = CONFIG.SUPABASE_ENABLED === true &&
    CONFIG.SUPABASE_READS_ENABLED === true &&
    flags[str_(domain).toLowerCase()] === true;
  if (enabled && sameText_(domain, 'leads') && !supabaseLeadReadSafe_()) return false;
  // The customer dashboard calculates booking/payment state from appointments.
  // It is safe to use the fast RPC only when both tables are fully synchronized.
  if (enabled && sameText_(domain, 'customers') &&
      (!supabaseCustomerReadSafe_() || !supabaseAppointmentReadSafe_())) return false;
  if (enabled && sameText_(domain, 'reports') && !supabaseVisitReportReadSafe_()) return false;
  if (enabled && sameText_(domain, 'warranties') && !supabaseVisitReportReadSafe_()) return false;
  return enabled;
}

function supabaseDomainWriteEnabled_(domain) {
  var flags = CONFIG.SUPABASE_WRITE_DOMAINS || {};
  return CONFIG.SUPABASE_ENABLED === true &&
    CONFIG.SUPABASE_WRITES_ENABLED === true &&
    flags[str_(domain).toLowerCase()] === true;
}

function supabaseRequest_(path, options) {
  options = options || {};
  var config = supabaseConfig_();
  var method = str_(options.method || 'get').toLowerCase();
  var headers = {
    apikey: config.key,
    Authorization: 'Bearer ' + config.key,
    Accept: 'application/json',
    'Accept-Profile': config.schema,
    'Content-Profile': config.schema
  };
  Object.keys(options.headers || {}).forEach(function (name) {
    headers[name] = options.headers[name];
  });
  var request = {
    method: method,
    headers: headers,
    muteHttpExceptions: true,
    followRedirects: true
  };
  if (options.payload !== undefined) {
    request.contentType = 'application/json';
    request.payload = JSON.stringify(options.payload);
  }
  var response = UrlFetchApp.fetch(config.url + path, request);
  var status = response.getResponseCode();
  var body = response.getContentText() || '';
  var parsed = null;
  if (body) {
    try { parsed = JSON.parse(body); } catch (parseError) { parsed = body; }
  }
  if (status < 200 || status >= 300) {
    var detail = parsed && typeof parsed === 'object'
      ? str_(parsed.message || parsed.details || parsed.hint || parsed.code)
      : str_(parsed);
    throw new Error('Supabase request failed (' + status + ')' + (detail ? ': ' + detail : '.'));
  }
  return {
    status: status,
    data: parsed,
    contentRange: str_(response.getHeaders()['Content-Range'])
  };
}

function supabaseSelect_(table, query) {
  var params = [];
  Object.keys(query || {}).forEach(function (name) {
    var value = query[name];
    if (value === undefined || value === null || value === '') return;
    params.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(value)));
  });
  var path = '/rest/v1/' + encodeURIComponent(str_(table));
  if (params.length) path += '?' + params.join('&');
  return supabaseRequest_(path, { method: 'get' }).data || [];
}

/**
 * Reads a complete table/query in bounded REST pages. PostgREST caps a single
 * response, so relying on one request would silently omit older leads.
 */
function supabaseSelectAll_(table, query, pageSize) {
  var size = Math.min(Math.max(Number(pageSize) || 1000, 1), 1000);
  var offset = 0;
  var rows = [];
  while (true) {
    var pageQuery = {};
    Object.keys(query || {}).forEach(function (name) { pageQuery[name] = query[name]; });
    pageQuery.limit = size;
    pageQuery.offset = offset;
    var page = supabaseSelect_(table, pageQuery);
    if (!page.length) break;
    rows = rows.concat(page);
    if (page.length < size) break;
    offset += page.length;
  }
  return rows;
}

function supabaseRpc_(functionName, payload) {
  return supabaseRequest_('/rest/v1/rpc/' + encodeURIComponent(str_(functionName)), {
    method: 'post',
    payload: payload || {}
  }).data;
}

/** Atomically reserves one or more human-readable CRM IDs in Postgres. */
function supabaseReserveIds_(prefix, count) {
  var ids = supabaseRpc_('crm_reserve_ids', {
    p_prefix: str_(prefix).toUpperCase(), p_count: Math.max(1, Math.floor(Number(count) || 1))
  }) || [];
  if (!Array.isArray(ids) || ids.length !== Math.max(1, Math.floor(Number(count) || 1))) {
    throw new Error('Supabase could not reserve the requested record numbers.');
  }
  return ids.map(function (id) { return str_(id); });
}

var SUPABASE_BOOTSTRAP_RUNTIME_;
function supabaseBootstrapData_() {
  if (SUPABASE_BOOTSTRAP_RUNTIME_) return SUPABASE_BOOTSTRAP_RUNTIME_;
  var cached = getCachedJson_('crm_supabase_bootstrap_v1');
  if (cached) { SUPABASE_BOOTSTRAP_RUNTIME_ = cached; return cached; }
  var data = supabaseRpc_('crm_bootstrap_data', {}) || {};
  SUPABASE_BOOTSTRAP_RUNTIME_ = data;
  putCachedJson_('crm_supabase_bootstrap_v1', data, 30);
  return data;
}

function getSettingsFromSupabase_() {
  var reference = supabaseBootstrapData_().reference || {};
  var details = (reference.technicianDetails || []).map(function (tech) {
    return {
      technicianId: str_(tech.technicianId), name: str_(tech.name), email: str_(tech.email).toLowerCase(),
      type: str_(tech.type), phone: str_(tech.phone), vehicle: str_(tech.vehicle),
      status: str_(tech.status), notes: str_(tech.notes), row: Number(tech.row || 0)
    };
  });
  function texts(value) { return (value || []).map(function (item) { return str_(item); }); }
  var customerTypes = texts(reference.customerTypes);
  var contactStatuses = texts(reference.contactStatuses);
  if (!customerTypes.length) customerTypes = ['Potential', 'Interested', 'Customer', 'Not Interested'];
  if (!contactStatuses.length) contactStatuses = ['Not Contacted', 'Contacted'];
  return ok_('', {
    services: texts(reference.services), serviceCodes: texts(reference.serviceCodes),
    areas: texts(reference.areas), employees: parseEmployees_(texts(reference.employees)),
    leadSources: texts(reference.leadSources), customerTypes: customerTypes,
    contactStatuses: contactStatuses, appointmentStatuses: texts(reference.appointmentStatuses),
    paymentStatuses: texts(reference.paymentStatuses), paymentMethods: texts(reference.paymentMethods),
    visitStatuses: texts(reference.visitStatuses), notCompletedReasons: notCompletedReasons_(),
    expenseCategories: texts(reference.expenseCategories),
    inventoryCategories: texts(reference.inventoryCategories), inventoryUnits: texts(reference.inventoryUnits),
    technicians: details.map(function (tech) { return tech.name; }), technicianDetails: details,
    currency: CONFIG.CURRENCY, currencyDecimals: CONFIG.CURRENCY_DECIMALS, locale: CONFIG.LOCALE,
    country: CONFIG.COUNTRY, weekStartDay: CONFIG.WEEK_START_DAY, weekendDays: CONFIG.WEEKEND_DAYS,
    dayStartHour: CONFIG.DAY_START_HOUR, dayEndHour: CONFIG.DAY_END_HOUR, maxUploadMb: CONFIG.MAX_UPLOAD_MB,
    yesNo: YES_NO, expenseStatuses: EXPENSE_STATUSES, contractStatuses: CONTRACT_STATUSES, today: todayStr_()
  });
}

function getHomeSummaryFromSupabase_() {
  return ok_('', supabaseBootstrapData_().summary || {});
}

/** Large manager sources in one RPC; the still-unmigrated follow-ups stay live from Sheets. */
function managerDashboardDataFromSupabase_() {
  var raw = supabaseRpc_('crm_manager_dashboard_data', {}) || {};
  var reportsByAppointment = {}, warranties = [];
  (raw.reports || []).forEach(function (report) {
    var key = str_(report.appointmentId).toLowerCase();
    if (!key) return;
    var created = str_(report.createdDate);
    var existing = reportsByAppointment[key];
    if (!existing || created >= existing.createdDate) {
      reportsByAppointment[key] = {
        visitStatus: str_(report.visitStatus), collectedAmount: Number(report.collectedAmount) || 0,
        createdDate: created
      };
    }
    if (sameText_(report.visitStatus, 'Completed')) {
      var warranty = warrantyInfo_(created, report.warrantyMonths);
      if (warranty) warranties.push(warranty);
    }
  });
  var appointments = (raw.appointments || []).map(function (item) {
    return {
      appointmentId: str_(item.appointmentId), appointmentDate: normalizeDate_(item.appointmentDate),
      startTime: normalizeTime_(item.startTime), appointmentStatus: str_(item.appointmentStatus),
      paymentStatus: str_(item.paymentStatus), price: Number(item.price) || 0,
      finalPrice: Number(item.finalPrice) || 0, visitType: str_(item.visitType)
    };
  });
  var customers = (raw.customers || []).map(function (item) {
    return { createdDate: normalizeDate_(item.createdDate) };
  });

  var followUps = [];
  var sheet = getSheet_(SHEETS.FOLLOW_UPS);
  var rowCount = Math.max(0, sheet.getLastRow() - 1);
  var dateCol = HEADERS[SHEETS.FOLLOW_UPS].indexOf('Follow-up Date') + 1;
  var statusCol = HEADERS[SHEETS.FOLLOW_UPS].indexOf('Follow-up Status') + 1;
  if (rowCount && dateCol > 0 && statusCol > 0) {
    var from = Math.min(dateCol, statusCol), span = Math.abs(statusCol - dateCol) + 1;
    sheet.getRange(2, from, rowCount, span).getValues().forEach(function (row) {
      followUps.push({
        followUpDate: normalizeDate_(row[dateCol - from]), followUpStatus: str_(row[statusCol - from])
      });
    });
  }
  return {
    appointments: appointments, reportsByAppointment: reportsByAppointment,
    customers: customers, followUps: followUps, warranties: warranties, today: todayStr_()
  };
}

/** Small, fully aggregated manager response. */
function getManagerDashboardBundleFromSupabase_(range) {
  var data = supabaseRpc_('crm_manager_dashboard_kpis', {
    p_start: range.start, p_end: range.end, p_full_end: range.fullEnd,
    p_prev_start: range.prevStart, p_prev_end: range.prevEnd, p_today: todayStr_()
  }) || {};
  data.kpis = data.kpis || {};
  data.actions = data.actions || {};
  data.actions.overdueFollowUps = Number(supabaseRpc_('crm_overdue_followup_count', { p_today:todayStr_() })) || 0;
  return { dashboard: decorateManagerDashboardResult_(data, range, false), months: data.months || [] };
}

function compareBootstrapSources() {
  return handle_(function () {
    var sheetStarted = Date.now();
    var sheetSettings = getSettingsFromSheets_().data;
    var sheetSummary = getHomeSummaryFromSheets_().data;
    var sheetMs = Date.now() - sheetStarted;
    SUPABASE_BOOTSTRAP_RUNTIME_ = null;
    var supabaseStarted = Date.now();
    var supabaseSettings = getSettingsFromSupabase_().data;
    var supabaseSummary = getHomeSummaryFromSupabase_().data;
    var supabaseMs = Date.now() - supabaseStarted;
    var listKeys = ['services','serviceCodes','areas','leadSources','customerTypes','contactStatuses',
      'appointmentStatuses','paymentStatuses','paymentMethods','visitStatuses','expenseCategories',
      'inventoryCategories','inventoryUnits','technicians'];
    var lists = listKeys.map(function (key) {
      return { key: key, ok: JSON.stringify(sheetSettings[key] || []) === JSON.stringify(supabaseSettings[key] || []),
        sheetCount: (sheetSettings[key] || []).length, supabaseCount: (supabaseSettings[key] || []).length };
    });
    var summaryKeys = ['todayAppointments','pendingFollowUps','overdueFollowUps','requiredReports','lowStockItems','todayExpenses'];
    var summaries = summaryKeys.map(function (key) {
      return { key: key, ok: Number(sheetSummary[key] || 0) === Number(supabaseSummary[key] || 0),
        sheet: Number(sheetSummary[key] || 0), supabase: Number(supabaseSummary[key] || 0) };
    });
    return ok_('Bootstrap parity completed.', { ok: lists.concat(summaries).every(function (item) { return item.ok; }),
      sheetMs: sheetMs, supabaseMs: supabaseMs, lists: lists, summary: summaries });
  });
}

/** Converts the compact RPC record to the same shape used by the browser. */
function supabaseCustomerDto_(row) {
  row = row || {};
  var legacy = {
    'Customer ID': row.customer_id,
    'Customer Name': row.customer_name,
    'Phone': row.phone,
    'Secondary Phone': row.secondary_phone,
    'Area': row.area,
    'Governorate': row.governorate,
    'Address': row.address,
    'Secondary Address': row.secondary_address,
    'Address 3': row.address_3,
    'Address 4': row.address_4,
    'Address 5': row.address_5,
    'Google Maps Link': row.google_maps_link,
    'Secondary Google Maps Link': row.secondary_google_maps_link,
    'Google Maps Link 3': row.google_maps_link_3,
    'Google Maps Link 4': row.google_maps_link_4,
    'Google Maps Link 5': row.google_maps_link_5,
    'Building': row.building,
    'Road': row.road,
    'Block': row.block,
    'Apartment': row.apartment,
    'Lead Source': row.lead_source,
    'Contact Status': row.contact_status,
    'Notes': row.notes,
    'Created Date': row.created_date,
    'Last Updated': row.last_updated
  };
  var parsed = customerAddress_({
    address: row.address, building: row.building, road: row.road,
    block: row.block, apartment: row.apartment
  });
  var dto = {
    customerId: str_(row.customer_id), customerName: str_(row.customer_name),
    phone: str_(row.phone), secondaryPhone: str_(row.secondary_phone),
    area: str_(row.area), governorate: str_(row.governorate),
    address: str_(row.address), secondaryAddress: str_(row.secondary_address),
    address3: str_(row.address_3), address4: str_(row.address_4), address5: str_(row.address_5),
    secondaryMapsLink: str_(row.secondary_google_maps_link), mapsLink3: str_(row.google_maps_link_3),
    mapsLink4: str_(row.google_maps_link_4), mapsLink5: str_(row.google_maps_link_5),
    addressOptions: customerAddressOptions_(legacy), building: parsed.building, road: parsed.road,
    block: parsed.block, apartment: parsed.apartment,
    mapsLink: customerMapsLink_(row.google_maps_link, row.address, row.area),
    leadSource: str_(row.lead_source), contactStatus: str_(row.contact_status) || 'Not Contacted',
    customerType: str_(row.computed_customer_type) || (row.has_appointment ? 'Customer' : 'Potential'),
    notes: str_(row.notes), createdDate: normalizeDate_(row.created_date), lastUpdated: str_(row.last_updated)
  };
  if (row.appointment_count !== undefined) dto.appointmentCount = Number(row.appointment_count) || 0;
  if (row.payment_state !== undefined) dto.paymentState = str_(row.payment_state);
  if (row.total_billed !== undefined) dto.totalBilled = Number(row.total_billed) || 0;
  return dto;
}

function searchCustomersFromSupabase_(query, limit) {
  var rows = supabaseRpc_('crm_customer_search', {
    p_query: str_(query), p_limit: Math.min(Math.max(Number(limit) || 25, 1), 100)
  }) || [];
  return ok_('', rows.map(supabaseCustomerDto_));
}

function getCustomersDashboardFromSupabase_(filters) {
  filters = filters || {};
  var from = normalizeDate_(filters.dateFrom);
  var to = normalizeDate_(filters.dateTo);
  if (from && !isValidDateStr_(from)) return err_('Choose a valid registration start date.');
  if (to && !isValidDateStr_(to)) return err_('Choose a valid registration end date.');
  if (from && to && from > to) return err_('Registration start date must be before end date.');
  var data = supabaseRpc_('crm_customers_dashboard', {
    p_query: str_(filters.query), p_date_from: from || null, p_date_to: to || null,
    p_area: str_(filters.area), p_payment_state: str_(filters.paymentState),
    p_contact_status: str_(filters.contactStatus), p_customer_type: str_(filters.customerType),
    p_offset: Math.max(0, Number(filters.offset) || 0),
    p_limit: Math.min(Math.max(Number(filters.limit) || 120, 1), 500)
  }) || {};
  data.customers = (data.customers || []).map(supabaseCustomerDto_);
  data.counts = data.counts || { total: 0, withAppointments: 0, paid: 0, outstanding: 0, noDues: 0, noAppointments: 0 };
  data.totalMatches = Number(data.totalMatches || 0);
  data.offset = Number(data.offset || 0);
  data.hasMore = data.hasMore === true;
  return ok_('', data);
}

/** Staging-only parity gate; returns identifiers and counts, never customer PII. */
function compareCustomerSources() {
  return handle_(function () {
    var sheetStarted = Date.now();
    var sheetBase = getCustomerDashboardBase_();
    var sheetBaseMs = Date.now() - sheetStarted;
    var scenarios = [
      { name: 'default', filters: { limit: 120 } },
      { name: 'paid', filters: { paymentState: 'Paid', limit: 120 } },
      { name: 'outstanding', filters: { paymentState: 'Outstanding', limit: 120 } },
      { name: 'no-dues', filters: { paymentState: 'No dues', limit: 120 } },
      { name: 'no-appointments', filters: { paymentState: 'No appointments', limit: 120 } },
      { name: 'contacted', filters: { contactStatus: 'Contacted', limit: 120 } },
      { name: 'customer', filters: { customerType: 'Customer', limit: 120 } },
      { name: 'potential', filters: { customerType: 'Potential', limit: 120 } },
      { name: 'second-page', filters: { offset: 120, limit: 120 } },
      { name: 'id-search', filters: { query: 'CUST-', limit: 120 } }
    ];
    var supabaseMs = 0;
    var results = scenarios.map(function (scenario) {
      var sheet = buildCustomersDashboardResult_(sheetBase, scenario.filters).data;
      var started = Date.now();
      var target = getCustomersDashboardFromSupabase_(scenario.filters).data;
      supabaseMs += Date.now() - started;
      var sheetIds = (sheet.customers || []).map(function (item) { return item.customerId; });
      var targetIds = (target.customers || []).map(function (item) { return item.customerId; });
      var countKeys = ['total','withAppointments','paid','outstanding','noDues','noAppointments'];
      var countsOk = countKeys.every(function (key) {
        return Number((sheet.counts || {})[key] || 0) === Number((target.counts || {})[key] || 0);
      });
      var idsOk = JSON.stringify(sheetIds) === JSON.stringify(targetIds);
      var mismatchAt = -1;
      if (!idsOk) {
        for (var i = 0; i < Math.max(sheetIds.length, targetIds.length); i++) {
          if (sheetIds[i] !== targetIds[i]) { mismatchAt = i; break; }
        }
      }
      return { name: scenario.name, ok: countsOk && idsOk && sheet.totalMatches === target.totalMatches,
        sheetTotal: sheet.totalMatches, supabaseTotal: target.totalMatches,
        sheetPage: sheetIds.length, supabasePage: targetIds.length, orderMatches: idsOk, countsMatch: countsOk,
        mismatchAt: mismatchAt, sheetId: mismatchAt < 0 ? '' : sheetIds[mismatchAt],
        supabaseId: mismatchAt < 0 ? '' : targetIds[mismatchAt] };
    });
    var first = sheetBase[0] || {};
    var queries = ['', str_(first.customerId), str_(first.phone).replace(/\D/g, '').slice(-8)];
    var searches = queries.map(function (query, index) {
      var sheet = searchCustomersFromSheets_(query, 25).data || [];
      var started = Date.now();
      var target = searchCustomersFromSupabase_(query, 25).data || [];
      supabaseMs += Date.now() - started;
      var sheetIds = sheet.map(function (item) { return item.customerId; });
      var targetIds = target.map(function (item) { return item.customerId; });
      return { name: ['recent','id','phone'][index], ok: JSON.stringify(sheetIds) === JSON.stringify(targetIds),
        sheetCount: sheetIds.length, supabaseCount: targetIds.length };
    });
    return ok_('Customer parity completed.', {
      ok: results.concat(searches).every(function (item) { return item.ok; }),
      sheetBaseMs: sheetBaseMs, supabaseMs: supabaseMs, scenarios: results, searches: searches
    });
  });
}

function supabaseUpsert_(table, rows, conflictColumns) {
  var list = Array.isArray(rows) ? rows : [rows];
  if (!list.length) return [];
  var query = conflictColumns && conflictColumns.length
    ? '?on_conflict=' + encodeURIComponent(conflictColumns.join(','))
    : '';
  return supabaseRequest_('/rest/v1/' + encodeURIComponent(str_(table)) + query, {
    method: 'post',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    payload: list
  }).data || [];
}

function supabasePatch_(table, filters, changes) {
  var params = Object.keys(filters || {}).map(function (name) {
    return encodeURIComponent(name) + '=' + encodeURIComponent(String(filters[name]));
  });
  return supabaseRequest_('/rest/v1/' + encodeURIComponent(str_(table)) + '?' + params.join('&'), {
    method: 'patch',
    headers: { Prefer: 'return=representation' },
    payload: changes || {}
  }).data || [];
}

function supabaseDelete_(table, filters) {
  var params = Object.keys(filters || {}).map(function (name) {
    return encodeURIComponent(name) + '=' + encodeURIComponent(String(filters[name]));
  });
  return supabaseRequest_('/rest/v1/' + encodeURIComponent(str_(table)) + '?' + params.join('&'), {
    method: 'delete',
    headers: { Prefer: 'return=representation' }
  }).data || [];
}

var SUPABASE_CUSTOMER_PENDING_PROPERTY_ = 'SUPABASE_PENDING_CUSTOMER_IDS';

function supabaseCustomerPendingIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SUPABASE_CUSTOMER_PENDING_PROPERTY_);
  if (!raw) return {};
  try { return JSON.parse(raw) || {}; } catch (error) { return { __invalid__: true }; }
}

function saveSupabaseCustomerPendingIds_(pending) {
  var keys = Object.keys(pending || {});
  var props = PropertiesService.getScriptProperties();
  if (!keys.length) props.deleteProperty(SUPABASE_CUSTOMER_PENDING_PROPERTY_);
  else props.setProperty(SUPABASE_CUSTOMER_PENDING_PROPERTY_, JSON.stringify(pending));
}

function markSupabaseCustomerIdsPending_(ids) {
  var pending = supabaseCustomerPendingIds_();
  (ids || []).forEach(function (id) { id = str_(id); if (id) pending[id] = new Date().toISOString(); });
  saveSupabaseCustomerPendingIds_(pending);
}

function clearSupabaseCustomerIdsPending_(ids) {
  var pending = supabaseCustomerPendingIds_();
  (ids || []).forEach(function (id) { delete pending[str_(id)]; });
  delete pending.__invalid__;
  saveSupabaseCustomerPendingIds_(pending);
}

function supabaseCustomerReadSafe_() {
  return Object.keys(supabaseCustomerPendingIds_()).length === 0;
}

function supabaseCustomerPayloadFromSheetRow_(row, rowNumber) {
  row = row || {};
  function textOrNull(header) { var value = str_(row[header]); return value || null; }
  function valueOrNull(header) {
    var value = row[header];
    return value === undefined || value === null || value === '' ? null : value;
  }
  return {
    customer_id: str_(row['Customer ID']), customer_name: str_(row['Customer Name']) || 'Unknown',
    phone: str_(row['Phone']), area: textOrNull('Area'), address: textOrNull('Address'),
    google_maps_link: textOrNull('Google Maps Link'), lead_source: textOrNull('Lead Source'),
    notes: textOrNull('Notes'), created_by: textOrNull('Created By'),
    created_date: valueOrNull('Created Date'), last_updated: valueOrNull('Last Updated'),
    building: textOrNull('Building'), road: textOrNull('Road'), block: textOrNull('Block'),
    apartment: textOrNull('Apartment'), secondary_phone: textOrNull('Secondary Phone'),
    contact_status: textOrNull('Contact Status'), customer_type: textOrNull('Customer Type'),
    governorate: textOrNull('Governorate'), secondary_address: textOrNull('Secondary Address'),
    address_3: textOrNull('Address 3'), address_4: textOrNull('Address 4'), address_5: textOrNull('Address 5'),
    secondary_google_maps_link: textOrNull('Secondary Google Maps Link'),
    google_maps_link_3: textOrNull('Google Maps Link 3'), google_maps_link_4: textOrNull('Google Maps Link 4'),
    google_maps_link_5: textOrNull('Google Maps Link 5'),
    source_row: Number(rowNumber || row._row || 0) || null, source_payload: row,
    source_system: 'google_sheets', record_updated_at: new Date().toISOString()
  };
}

function supabaseCustomerSheetRow_(rowNumber) {
  var sheet = getSheet_(SHEETS.CUSTOMERS);
  var width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (header) { return str_(header); });
  var values = sheet.getRange(rowNumber, 1, 1, width).getValues()[0];
  var row = { _row: rowNumber };
  headers.forEach(function (header, index) { if (header) row[header] = values[index]; });
  return row;
}

/** Sheets remains authoritative; any failed mirror automatically sends reads back to Sheets. */
function mirrorSupabaseCustomerRows_(rows) {
  if (!supabaseDomainWriteEnabled_('customers') || !rows || !rows.length) return;
  var validRows = rows.filter(function (row) { return str_(row && row['Customer ID']); });
  if (!validRows.length) return;
  var ids = validRows.map(function (row) { return str_(row['Customer ID']); });
  markSupabaseCustomerIdsPending_(ids);
  try {
    for (var start = 0; start < validRows.length; start += 100) {
      var chunk = validRows.slice(start, start + 100).map(function (row) {
        return supabaseCustomerPayloadFromSheetRow_(row, row._row);
      });
      supabaseUpsert_('crm_customers', chunk, ['customer_id']);
    }
    clearSupabaseCustomerIdsPending_(ids);
  } catch (error) {
    Logger.log('Supabase customer mirror deferred: ' + error);
  }
}

function mirrorSupabaseCustomerRowByNumber_(rowNumber) {
  if (!supabaseDomainWriteEnabled_('customers')) return;
  mirrorSupabaseCustomerRows_([supabaseCustomerSheetRow_(rowNumber)]);
}

function deleteSupabaseCustomerById_(customerId) {
  if (!supabaseDomainWriteEnabled_('customers')) return;
  var id = str_(customerId);
  if (!id) return;
  markSupabaseCustomerIdsPending_([id]);
  try {
    supabaseDelete_('crm_customers', { customer_id: 'eq.' + id });
    clearSupabaseCustomerIdsPending_([id]);
  } catch (error) {
    Logger.log('Supabase customer delete deferred: ' + error);
  }
}

function testSupabaseCustomerMirrorExisting() {
  return handle_(function () {
    var source = readTable_(SHEETS.CUSTOMERS).rows[0];
    if (!source) return err_('No customer is available for the mirror test.');
    var payload = supabaseCustomerPayloadFromSheetRow_(source, source._row);
    supabaseUpsert_('crm_customers', [payload], ['customer_id']);
    var found = supabaseSelect_('crm_customers', {
      select: 'customer_id,customer_name,phone,secondary_phone,source_row',
      customer_id: 'eq.' + payload.customer_id, limit: 1
    });
    if (!found.length) return err_('The mirrored customer could not be read back.');
    var target = found[0];
    var matches = target.customer_id === payload.customer_id &&
      str_(target.customer_name) === str_(payload.customer_name) &&
      str_(target.phone) === str_(payload.phone) &&
      str_(target.secondary_phone) === str_(payload.secondary_phone) &&
      Number(target.source_row || 0) === Number(payload.source_row || 0);
    if (!matches) return err_('The mirrored customer fields did not match Sheets.');
    return ok_('Existing customer mirror verified.', { customerId: payload.customer_id, fieldsMatch: true });
  });
}

function testSupabaseCustomerDualWrite() {
  return handle_(function () {
    if (!supabaseDomainWriteEnabled_('customers')) return err_('Customer dual-write is not enabled.');
    var source = readTable_(SHEETS.CUSTOMERS).rows[0];
    if (!source) return err_('No customer is available for the dual-write test.');
    updateRow_(SHEETS.CUSTOMERS, source._row, { 'Last Updated': source['Last Updated'] });
    var pending = Object.keys(supabaseCustomerPendingIds_()).length;
    var found = supabaseSelect_('crm_customers', {
      select: 'customer_id,source_row', customer_id: 'eq.' + str_(source['Customer ID']), limit: 1
    });
    if (!found.length || pending) return err_('Customer dual-write did not finish cleanly.', { pending: pending });
    return ok_('Sheets-to-Supabase customer dual-write verified.', {
      customerId: str_(source['Customer ID']), mirrored: true, pending: 0
    });
  });
}

/* --------------------------------------------------------------------------
 * Appointment dual-write
 * ------------------------------------------------------------------------ */

var SUPABASE_APPOINTMENT_PENDING_PROPERTY_ = 'SUPABASE_PENDING_APPOINTMENT_IDS';
var SUPABASE_APPOINTMENT_SYNC_STATE_PROPERTY_ = 'SUPABASE_APPOINTMENT_SYNC_STATE';

function supabaseAppointmentPendingIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SUPABASE_APPOINTMENT_PENDING_PROPERTY_);
  if (!raw) return {};
  try { return JSON.parse(raw) || {}; } catch (error) { return { __invalid__: true }; }
}

function saveSupabaseAppointmentPendingIds_(pending) {
  var props = PropertiesService.getScriptProperties();
  if (!Object.keys(pending || {}).length) props.deleteProperty(SUPABASE_APPOINTMENT_PENDING_PROPERTY_);
  else props.setProperty(SUPABASE_APPOINTMENT_PENDING_PROPERTY_, JSON.stringify(pending));
}

function markSupabaseAppointmentIdsPending_(ids) {
  var pending = supabaseAppointmentPendingIds_();
  (ids || []).forEach(function (id) { id = str_(id); if (id) pending[id] = new Date().toISOString(); });
  saveSupabaseAppointmentPendingIds_(pending);
}

function clearSupabaseAppointmentIdsPending_(ids) {
  var pending = supabaseAppointmentPendingIds_();
  (ids || []).forEach(function (id) { delete pending[str_(id)]; });
  delete pending.__invalid__;
  saveSupabaseAppointmentPendingIds_(pending);
}

function supabaseAppointmentReadSafe_() {
  var state = PropertiesService.getScriptProperties().getProperty(SUPABASE_APPOINTMENT_SYNC_STATE_PROPERTY_);
  return state === 'ready' && Object.keys(supabaseAppointmentPendingIds_()).length === 0;
}

/** The compact appointment columns used by every fast office read. */
var SUPABASE_APPOINTMENT_SELECT_ = [
  'appointment_id','customer_id','customer_name','phone','service_type','appointment_date',
  'start_time','end_time','technician_vehicle','price','payment_status','appointment_status',
  'notes','created_by','created_date','calendar_event_id','notification_status','report_status',
  'contract_id','visit_type','visit_address','visit_google_maps_link','final_price','payment_method',
  'visit_address_2','visit_google_maps_link_2','day_order','booking_employees','source_row'
].join(',');

/** Converts a Supabase appointment into exactly the object expected by the UI. */
function supabaseAppointmentDto_(row) {
  row = row || {};
  return toAppointmentDto_({
    'Appointment ID': row.appointment_id, 'Customer ID': row.customer_id,
    'Customer Name': row.customer_name, 'Phone': row.phone, 'Service Type': row.service_type,
    'Appointment Date': row.appointment_date, 'Start Time': row.start_time, 'End Time': row.end_time,
    'Technician/Vehicle': row.technician_vehicle, 'Price': row.price,
    'Payment Status': row.payment_status, 'Appointment Status': row.appointment_status,
    'Notes': row.notes, 'Created By': row.created_by, 'Created Date': row.created_date,
    'Calendar Event ID': row.calendar_event_id, 'Notification Status': row.notification_status,
    'Report Status': row.report_status, 'Contract ID': row.contract_id,
    'Visit Type': row.visit_type, 'Visit Address': row.visit_address,
    'Visit Google Maps Link': row.visit_google_maps_link, 'Final Price': row.final_price,
    'Payment Method': row.payment_method, 'Visit Address 2': row.visit_address_2,
    'Visit Google Maps Link 2': row.visit_google_maps_link_2, 'Day Order': row.day_order,
    'Booking Employees': row.booking_employees
  });
}

function supabaseAppointmentSearchOr_(query) {
  var raw = str_(query).trim();
  if (!raw) return '';
  // PostgREST uses comma and parentheses as grammar. Dropping only these
  // separators keeps normal Arabic/English searches literal and safe.
  var text = raw.replace(/[,*()]/g, ' ').replace(/\s+/g, ' ').trim();
  var clauses = [];
  if (text) {
    ['appointment_id','customer_name','phone','service_type','notes','technician_vehicle','visit_address']
      .forEach(function (column) { clauses.push(column + '.ilike.*' + text + '*'); });
  }
  var digits = phoneQueryDigits_(raw);
  if (digits) clauses.push('phone_digits.like.*' + digits + '*');
  return clauses.length ? '(' + clauses.join(',') + ')' : '';
}

/** Fast filtered appointment list. Filtering happens in Postgres, not Sheets. */
function getAppointmentsFromSupabase_(filters) {
  filters = filters || {};
  var from = normalizeDate_(filters.dateFrom);
  var to = normalizeDate_(filters.dateTo);
  var tech = str_(filters.technician);
  var status = str_(filters.status);
  if (/^(all|all crews|كل الفرق)$/i.test(tech)) tech = '';
  if (/^(all|all statuses|كل الحالات)$/i.test(status)) status = '';
  var query = {
    select: SUPABASE_APPOINTMENT_SELECT_,
    order: 'appointment_date.desc,start_time.desc,source_row.desc',
    limit: 500
  };
  if (from && to) query.and = '(appointment_date.gte.' + from + ',appointment_date.lte.' + to + ')';
  else if (from) query.appointment_date = 'gte.' + from;
  else if (to) query.appointment_date = 'lte.' + to;
  if (tech) query.technician_vehicle = 'eq.' + tech;
  if (status) query.appointment_status = 'eq.' + status;
  if (str_(filters.customerId)) query.customer_id = 'eq.' + str_(filters.customerId);
  if (filters.noTimeOnly === true || str_(filters.noTimeOnly).toLowerCase() === 'true') query.start_time = 'is.null';
  var orFilter = supabaseAppointmentSearchOr_(filters.query);
  if (orFilter) query.or = orFilter;
  var list = supabaseSelect_('crm_appointments', query).map(supabaseAppointmentDto_);
  list.sort(compareBySlot_);
  return ok_('', list);
}

/** One appointment and its customer in one indexed database round-trip. */
function getAppointmentByIdFromSupabase_(appointmentId) {
  var data = supabaseRpc_('crm_appointment_details', { p_appointment_id:str_(appointmentId) }) || {};
  if (!data.appointment) return err_('No appointment found with ID ' + str_(appointmentId) + '.');
  var dto = supabaseAppointmentDto_(data.appointment);
  if (data.customer) {
    var customer = supabaseRowToSheetObject_(supabaseSheetMeta_()[SHEETS.CUSTOMERS], data.customer);
    var primaryAddress = str_(customer['Address']);
    var rowVisitAddress = str_(data.appointment.visit_address);
    if (!dto.address) dto.address = primaryAddress;
    var addressOptions = customerAddressOptions_(customer);
    if (!dto.mapsLink) {
      var matchedAddress = null;
      for (var i = 0; i < addressOptions.length; i++) {
        if (sameText_(addressOptions[i].address, dto.address)) { matchedAddress = addressOptions[i]; break; }
      }
      dto.mapsLink = matchedAddress ? matchedAddress.mapsLink
        : customerMapsLink_(customer['Google Maps Link'], dto.address || primaryAddress, str_(customer['Area']));
    }
    dto.area = str_(customer['Area']);
    dto.addressIsPrimary = !rowVisitAddress || sameText_(dto.address, primaryAddress);
    dto.building = str_(customer['Building']);
    dto.road = str_(customer['Road']);
    dto.block = str_(customer['Block']);
    dto.apartment = str_(customer['Apartment']);
    dto.addressOptions = addressOptions;
  }
  return ok_('', dto);
}

/** Only the selected calendar day/week crosses the network. */
function getCalendarAppointmentsFromSupabase_(input) {
  input = input || {};
  var view = str_(input.view) === 'week' ? 'week' : 'day';
  var anchor = normalizeDate_(input.date) || todayStr_();
  if (!isValidDateStr_(anchor)) return err_('Pick a valid date.');
  var days = [];
  if (view === 'day') days = [anchor];
  else {
    var start = startOfWeekStr_(anchor);
    for (var i = 0; i < 7; i++) days.push(addDaysStr_(start, i));
  }
  var rangeStart = days[0], rangeEnd = days[days.length - 1], tech = str_(input.technician);
  var query = {
    select: SUPABASE_APPOINTMENT_SELECT_,
    appointment_date: 'gte.' + rangeStart,
    and: '(appointment_date.lte.' + rangeEnd + ')',
    order: 'appointment_date.asc,start_time.asc,source_row.asc', limit: 1000
  };
  if (tech) query.technician_vehicle = 'eq.' + tech;
  var appointments = supabaseSelect_('crm_appointments', query).map(supabaseAppointmentDto_);
  appointments.sort(compareBySlot_);
  var technicians = (getSettingsFromSupabase_().data.technicians || []).slice();
  return ok_('', {
    view: view, anchor: anchor,
    days: days.map(function (day) { return { date: day, dayName: dayNameOf_(day), isToday: day === todayStr_() }; }),
    rangeStart: rangeStart, rangeEnd: rangeEnd, technician: tech, technicians: technicians,
    appointments: appointments, today: todayStr_(), nowMinutes: nowMinutes_()
  });
}

/** Unreported visits for the office report dropdown, newest first. */
function getAppointmentsForReportFromSupabase_() {
  var query = {
    select: SUPABASE_APPOINTMENT_SELECT_, appointment_date: 'lte.' + todayStr_(),
    appointment_status: 'neq.Cancelled', or: '(report_status.is.null,report_status.neq.Filed)',
    order: 'appointment_date.desc,start_time.desc,source_row.desc'
  };
  var list = supabaseSelectAll_('crm_appointments', query, 1000).map(function (row) {
    var dto = supabaseAppointmentDto_(row); dto.hasReport = false; return dto;
  });
  list.sort(compareBySlot_).reverse();
  return ok_('', list);
}

function visitReportExistsForAppointmentFromSupabase_(appointmentId) {
  return supabaseSelect_('crm_visit_reports', {
    select: 'report_id', appointment_id: 'eq.' + str_(appointmentId), limit: 1
  }).length > 0;
}

/** Existing non-cancelled booking for one customer/day, used during save. */
function customerAppointmentOnDateFromSupabase_(customerId, date, ignoreAppointmentId) {
  var rows = supabaseSelect_('crm_appointments', {
    select: SUPABASE_APPOINTMENT_SELECT_, customer_id: 'eq.' + str_(customerId),
    appointment_date: 'eq.' + normalizeDate_(date), appointment_status: 'neq.Cancelled',
    order: 'source_row.asc', limit: 20
  });
  for (var i = 0; i < rows.length; i++) {
    if (!ignoreAppointmentId || !sameText_(rows[i].appointment_id, ignoreAppointmentId)) {
      var dto = supabaseAppointmentDto_(rows[i]);
      return {
        'Appointment ID': dto.appointmentId, 'Customer ID': dto.customerId,
        'Appointment Date': dto.appointmentDate, 'Start Time': dto.startTime,
        'Appointment Status': dto.appointmentStatus
      };
    }
  }
  return null;
}

/** Crew/day conflict check over the indexed Supabase date columns. */
function findAppointmentConflictsFromSupabase_(technician, date, start, end, excludeId) {
  var rows = supabaseSelect_('crm_appointments', {
    select: SUPABASE_APPOINTMENT_SELECT_, technician_vehicle: 'eq.' + str_(technician),
    appointment_date: 'eq.' + normalizeDate_(date), appointment_status: 'neq.Cancelled',
    order: 'start_time.asc,source_row.asc', limit: 200
  });
  var newStart = timeToMinutes_(start), newEnd = timeToMinutes_(end);
  return rows.map(supabaseAppointmentDto_).filter(function (item) {
    if (excludeId && sameText_(item.appointmentId, excludeId)) return false;
    if (!item.hasTime) return false;
    return newStart < item.endMinutes && newEnd > item.startMinutes;
  }).sort(compareBySlot_);
}

function nextAppointmentDayOrderFromSupabase_(date) {
  var rows = supabaseSelect_('crm_appointments', {
    select: 'day_order', appointment_date: 'eq.' + normalizeDate_(date),
    order: 'day_order.desc.nullslast', limit: 1
  });
  return (rows.length ? Number(rows[0].day_order) || 0 : 0) + 1;
}

/** Contract list and its appointment counters are aggregated in Postgres. */
function getContractsFromSupabase_(filters) {
  filters = filters || {};
  var data = supabaseRpc_('crm_contracts_dashboard', {
    p_status:str_(filters.status), p_query:str_(filters.query), p_today:todayStr_()
  }) || { contracts:[], counts:{} };
  var meta = supabaseSheetMeta_()[SHEETS.CONTRACTS];
  var contracts = (data.contracts || []).map(function (row) {
    var dto = toContractDto_(supabaseRowToSheetObject_(meta, row));
    dto.scheduledVisits = Number(row.scheduled_visits) || 0;
    dto.completedVisits = Number(row.completed_visits) || 0;
    dto.upcomingVisits = Number(row.upcoming_visits) || 0;
    return dto;
  });
  return ok_('', { contracts:contracts, counts:data.counts || { total:0,active:0,paused:0,dueSoon:0 } });
}

function getContractDetailsFromSupabase_(contractId) {
  var data = supabaseRpc_('crm_contract_details', { p_contract_id:str_(contractId) }) || {};
  if (!data.contract) return err_('العقد غير موجود.');
  var meta = supabaseSheetMeta_()[SHEETS.CONTRACTS];
  var contractRow = supabaseRowToSheetObject_(meta, data.contract);
  var appointments = (data.appointments || []).map(supabaseAppointmentDto_).sort(compareBySlot_);
  var scheduledDates = {};
  appointments.forEach(function (item) { scheduledDates[item.appointmentDate] = true; });
  var missingVisits = contractVisitDates_(normalizeDate_(contractRow['Start Date']), normalizeDate_(contractRow['End Date']),
    Number(contractRow['Frequency Months']), Number(contractRow['Frequency Days']))
    .filter(function (date) { return date >= todayStr_() && !scheduledDates[date]; })
    .map(function (date) {
      var technician = str_(contractRow['Technician/Vehicle']);
      var conflicts = technician ? findConflicts_(technician, date, normalizeTime_(contractRow['Visit Start Time']),
        normalizeTime_(contractRow['Visit End Time']), '') : [];
      return { date:date, reason:conflicts.length ? conflictMessage_(technician, conflicts) : 'Not scheduled yet.' };
    });
  return ok_('', { contract:toContractDto_(contractRow), appointments:appointments, missingVisits:missingVisits });
}

function contractAppointmentsFromSupabase_(contractId) {
  var meta = supabaseSheetMeta_()[SHEETS.APPOINTMENTS];
  return supabaseSelect_('crm_appointments', {
    select:SUPABASE_APPOINTMENT_SELECT_, contract_id:'eq.' + str_(contractId),
    order:'appointment_date.asc,start_time.asc,source_row.asc', limit:1500
  }).map(function (row) {
    var dto = supabaseAppointmentDto_(row);
    return { row:row, dto:dto, sheetRow:supabaseRowToSheetObject_(meta, row) };
  });
}

/** Adds customer contact fields to the appointment snapshot used by the technician portal. */
function supabaseTechnicianAppointmentDto_(row) {
  var dto = supabaseAppointmentDto_(row);
  dto.address = str_(row.resolved_address || dto.address);
  dto.area = str_(row.customer_area);
  dto.secondaryPhone = str_(row.secondary_phone);
  dto.mapsLink = str_(row.resolved_maps_link || dto.mapsLink);
  dto.hasReport = row.has_report === true;
  return dto;
}

function getTechnicianAppointmentsFromSupabase_(tech, filters) {
  filters = filters || {};
  var rows = supabaseRpc_('crm_technician_appointments', {
    p_technician_name:tech.name,
    p_date_from:normalizeDate_(filters.dateFrom) || null,
    p_date_to:normalizeDate_(filters.dateTo) || null,
    p_status:str_(filters.status),
    p_unreported_only:filters.unreportedOnly === true,
    p_limit:Math.min(Math.max(Number(filters.limit) || 700, 1), 1500)
  }) || [];
  var list = rows.map(supabaseTechnicianAppointmentDto_);
  list.sort(compareBySlot_);
  return list;
}

function getTechnicianBootstrapFromSupabase_(tech) {
  var raw = supabaseRpc_('crm_technician_portal_bootstrap', {
    p_technician_id:tech.technicianId, p_technician_name:tech.name,
    p_today:todayStr_(), p_now:minutesToTime_(nowMinutes_())
  }) || {};
  return {
    summary:{
      todayAppointments:Number(raw.todayAppointments) || 0,
      pendingReports:Number(raw.pendingReports) || 0,
      stockLines:Number(raw.stockLines) || 0,
      monthExpenses:Number(raw.monthExpenses) || 0
    },
    nextAppointment:raw.nextAppointment ? supabaseTechnicianAppointmentDto_(raw.nextAppointment) : null
  };
}

function getTechnicianReportsFromSupabase_(tech) {
  var rows = supabaseRpc_('crm_technician_reports', {
    p_technician_id:tech.technicianId, p_technician_name:tech.name, p_limit:500
  }) || [];
  return rows.map(function (row) {
    return {
      reportId:str_(row.report_id), appointmentId:str_(row.appointment_id), customerName:str_(row.customer_name),
      serviceType:str_(row.service_type), appointmentDate:normalizeDate_(row.appointment_date),
      visitStatus:str_(row.visit_status), serviceCompleted:row.service_completed === true ? 'Yes' : 'No',
      paymentReceived:row.payment_received === true ? 'Yes' : 'No', collectedAmount:Number(row.collected_amount) || 0,
      paymentMethod:str_(row.payment_method), warrantyMonths:str_(row.warranty_months),
      technicianNotes:str_(row.technician_notes), photoLink:str_(row.photo_file_links),
      voiceLink:str_(row.voice_note_links), createdDate:str_(row.created_date),
      notCompletedReason:str_(row.not_completed_reason)
    };
  });
}

/** Office technician cards, aggregated entirely inside Postgres. */
function getTechniciansOverviewFromSupabase_() {
  var rows = supabaseRpc_('crm_technicians_overview', { p_today:todayStr_() }) || [];
  var portal = getTechnicianPortalUrl_();
  return ok_('', rows.map(function (row) {
    return {
      technicianId:str_(row.technician_id), name:str_(row.name), email:str_(row.email).toLowerCase(),
      phone:str_(row.phone), vehicle:str_(row.vehicle), type:str_(row.type), status:str_(row.status),
      notes:str_(row.notes), todayAppointments:Number(row.todayAppointments) || 0,
      pendingReports:Number(row.pendingReports) || 0, stockLines:Number(row.stockLines) || 0,
      portalUrl:portal
    };
  }));
}

/** Complete office technician profile in one compact RPC instead of table scans. */
function getTechnicianProfileFromSupabase_(technicianId) {
  var raw = supabaseRpc_('crm_technician_office_profile', {
    p_technician_id:str_(technicianId), p_today:todayStr_(), p_now:minutesToTime_(nowMinutes_())
  });
  if (!raw || !raw.technician) return err_('Technician not found.');
  var metas = supabaseSheetMeta_();
  var techRow = supabaseRowToSheetObject_(metas[SHEETS.TECHNICIANS], raw.technician);
  var tech = {
    technicianId:str_(techRow['Technician ID']), name:str_(techRow['Name']),
    email:str_(techRow['Email']).toLowerCase(), type:str_(techRow['Type']), phone:str_(techRow['Phone']),
    vehicle:str_(techRow['Vehicle']), status:str_(techRow['Status']), notes:str_(techRow['Notes'])
  };
  var appointments = (raw.appointments || []).map(supabaseTechnicianAppointmentDto_);
  var reports = (raw.reports || []).map(function (dbRow) {
    var r = supabaseRowToSheetObject_(metas[SHEETS.VISIT_REPORTS], dbRow);
    return {
      reportId:str_(r['Report ID']), appointmentId:str_(r['Appointment ID']), customerId:str_(r['Customer ID']),
      visitStatus:str_(r['Visit Status']), serviceCompleted:str_(r['Service Completed']),
      paymentReceived:str_(r['Payment Received']), technicianNotes:str_(r['Technician Notes']),
      photoLink:str_(r['Photo/File Link']), voiceLink:str_(r['Voice Note Link']), createdBy:str_(r['Created By']),
      createdDate:str_(r['Created Date']), collectedAmount:Number(r['Collected Amount']) || 0,
      materialsSummary:str_(r['Materials Summary'])
    };
  });
  var followUps = (raw.followUps || []).map(function (dbRow) {
    var r = supabaseRowToSheetObject_(metas[SHEETS.FOLLOW_UPS], dbRow);
    var due = normalizeDate_(r['Follow-up Date']), status = str_(r['Follow-up Status']);
    return {
      followUpId:str_(r['Follow-up ID']), appointmentId:str_(r['Appointment ID']),
      customerName:str_(r['Customer Name']), phone:str_(r['Phone']), followUpDate:due,
      followUpStatus:status, reason:str_(r['Reason']), notes:str_(r['Notes']),
      overdue:sameText_(status, 'Pending') && due && due < todayStr_(),
      dueToday:sameText_(status, 'Pending') && due === todayStr_()
    };
  });
  var expenses = (raw.expenses || []).map(function (row) {
    return toExpenseDto_(supabaseRowToSheetObject_(metas[SHEETS.EXPENSES], row));
  });
  var stock = (raw.stock || []).map(function (row) {
    return toTechnicianStockDto_(supabaseRowToSheetObject_(metas[SHEETS.TECHNICIAN_STOCK], row));
  });
  var allocations = (raw.allocations || []).map(function (row) {
    return toAllocationDto_(supabaseRowToSheetObject_(metas[SHEETS.APPOINTMENT_MATERIALS], row));
  });
  return ok_('', {
    technician:tech, portalUrl:getTechnicianPortalUrl_(), today:todayStr_(), summary:raw.summary || {},
    appointments:appointments, reports:reports, followUps:followUps, expenses:expenses,
    stock:stock, allocations:allocations
  });
}

function supabaseAppointmentPayloadFromSheetRow_(row, rowNumber) {
  row = row || {};
  function textOrNull(header) { var value = str_(row[header]); return value || null; }
  function numberOrNull(header) {
    var value = str_(row[header]);
    if (value === '') return null;
    var number = Number(value);
    return isNaN(number) ? null : number;
  }
  function timestampOrNull(header) {
    var value = row[header];
    if (value === undefined || value === null || value === '') return null;
    if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
      return value.toISOString();
    }
    return str_(value) || null;
  }
  return {
    appointment_id: str_(row['Appointment ID']), customer_id: str_(row['Customer ID']),
    customer_name: textOrNull('Customer Name'), phone: textOrNull('Phone'),
    service_type: textOrNull('Service Type'), appointment_date: normalizeDate_(row['Appointment Date']) || null,
    start_time: normalizeTime_(row['Start Time']) || null, end_time: normalizeTime_(row['End Time']) || null,
    technician_vehicle: textOrNull('Technician/Vehicle'), price: Number(row['Price']) || 0,
    payment_status: textOrNull('Payment Status'), appointment_status: textOrNull('Appointment Status'),
    notes: textOrNull('Notes'), created_by: textOrNull('Created By'), created_date: timestampOrNull('Created Date'),
    calendar_event_id: textOrNull('Calendar Event ID'), notification_status: textOrNull('Notification Status'),
    report_status: textOrNull('Report Status'),
    // Contracts are not a Supabase read domain yet. Keep the exact value inside
    // source_payload without risking a foreign-key failure for a newly created contract.
    contract_id: null,
    visit_type: textOrNull('Visit Type'), visit_address: textOrNull('Visit Address'),
    visit_google_maps_link: textOrNull('Visit Google Maps Link'), final_price: numberOrNull('Final Price'),
    payment_method: textOrNull('Payment Method'), visit_address_2: textOrNull('Visit Address 2'),
    visit_google_maps_link_2: textOrNull('Visit Google Maps Link 2'), day_order: numberOrNull('Day Order'),
    booking_employees: textOrNull('Booking Employees'), source_row: Number(rowNumber || row._row || 0) || null,
    source_payload: row, source_system: 'google_sheets', record_updated_at: new Date().toISOString()
  };
}

function supabaseAppointmentSheetRow_(rowNumber) {
  var sheet = getSheet_(SHEETS.APPOINTMENTS);
  var width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (header) { return str_(header); });
  var values = sheet.getRange(rowNumber, 1, 1, width).getValues()[0];
  var row = { _row: rowNumber };
  headers.forEach(function (header, index) { if (header) row[header] = values[index]; });
  return row;
}

/** Returns true only when every row reached Supabase. */
function mirrorSupabaseAppointmentRows_(rows) {
  if (!supabaseDomainWriteEnabled_('appointments') || !rows || !rows.length) return true;
  var valid = rows.filter(function (row) {
    return str_(row && row['Appointment ID']) && str_(row && row['Customer ID']);
  });
  var ids = valid.map(function (row) { return str_(row['Appointment ID']); });
  if (!ids.length) return true;
  markSupabaseAppointmentIdsPending_(ids);
  try {
    for (var start = 0; start < valid.length; start += 100) {
      supabaseUpsert_('crm_appointments', valid.slice(start, start + 100).map(function (row) {
        return supabaseAppointmentPayloadFromSheetRow_(row, row._row);
      }), ['appointment_id']);
    }
    clearSupabaseAppointmentIdsPending_(ids);
    return true;
  } catch (error) {
    Logger.log('Supabase appointment mirror deferred: ' + error);
    return false;
  }
}

function mirrorSupabaseAppointmentRowByNumber_(rowNumber) {
  if (supabaseDomainWriteEnabled_('appointments')) {
    return mirrorSupabaseAppointmentRows_([supabaseAppointmentSheetRow_(rowNumber)]);
  }
  return true;
}

function deleteSupabaseAppointmentById_(appointmentId) {
  if (!supabaseDomainWriteEnabled_('appointments')) return true;
  var id = str_(appointmentId);
  if (!id) return true;
  markSupabaseAppointmentIdsPending_([id]);
  try {
    supabaseDelete_('crm_appointments', { appointment_id: 'eq.' + id });
    clearSupabaseAppointmentIdsPending_([id]);
    return true;
  } catch (error) {
    Logger.log('Supabase appointment delete deferred: ' + error);
    return false;
  }
}

/** One-time, staging-safe reconciliation before customer RPC reads are trusted. */
function syncAllAppointmentsToSupabase() {
  return handle_(function () {
    if (!supabaseDomainWriteEnabled_('appointments')) return err_('Appointment dual-write is not enabled.');
    var props = PropertiesService.getScriptProperties();
    props.setProperty(SUPABASE_APPOINTMENT_SYNC_STATE_PROPERTY_, 'syncing');
    props.deleteProperty(SUPABASE_APPOINTMENT_PENDING_PROPERTY_);
    var source = readTable_(SHEETS.APPOINTMENTS).rows.filter(function (row) {
      return str_(row['Appointment ID']) && str_(row['Customer ID']);
    });
    for (var start = 0; start < source.length; start += 100) {
      if (!mirrorSupabaseAppointmentRows_(source.slice(start, start + 100))) {
        props.setProperty(SUPABASE_APPOINTMENT_SYNC_STATE_PROPERTY_, 'error');
        return err_('Appointment synchronization stopped on row ' + (start + 1) + '.', {
          synchronized: start, total: source.length
        });
      }
    }
    var wanted = {};
    source.forEach(function (row) { wanted[str_(row['Appointment ID'])] = true; });
    var targetBefore = supabaseSelectAll_('crm_appointments', {
      select: 'appointment_id', order: 'appointment_id.asc'
    }, 1000);
    var stale = targetBefore.filter(function (row) { return !wanted[str_(row.appointment_id)]; });
    for (var staleStart = 0; staleStart < stale.length; staleStart += 100) {
      var staleIds = stale.slice(staleStart, staleStart + 100).map(function (row) { return str_(row.appointment_id); });
      if (staleIds.length) {
        supabaseDelete_('crm_appointments', { appointment_id: 'in.(' + staleIds.join(',') + ')' });
      }
    }
    var targetAfter = supabaseSelectAll_('crm_appointments', {
      select: 'appointment_id', order: 'appointment_id.asc'
    }, 1000);
    var sourceIds = Object.keys(wanted).sort();
    var targetIds = targetAfter.map(function (row) { return str_(row.appointment_id); }).sort();
    var exact = JSON.stringify(sourceIds) === JSON.stringify(targetIds);
    props.setProperty(SUPABASE_APPOINTMENT_SYNC_STATE_PROPERTY_, exact ? 'ready' : 'error');
    props.deleteProperty(SUPABASE_APPOINTMENT_PENDING_PROPERTY_);
    if (!exact) return err_('Appointment reconciliation count/IDs did not match.', {
      sheets: sourceIds.length, supabase: targetIds.length, staleRemoved: stale.length
    });
    clearRuntimeCaches_();
    return ok_('All appointments synchronized.', {
      sheets: sourceIds.length, supabase: targetIds.length, staleRemoved: stale.length
    });
  });
}

function compareAppointmentSources() {
  return handle_(function () {
    var sheetRows = readTable_(SHEETS.APPOINTMENTS).rows.filter(function (row) { return str_(row['Appointment ID']); });
    var targetRows = supabaseSelectAll_('crm_appointments', {
      select: 'appointment_id,customer_id,appointment_date,start_time,end_time,appointment_status,payment_status,report_status,price,final_price,source_row',
      order: 'source_row.asc'
    }, 1000);
    var targetById = {};
    targetRows.forEach(function (row) { targetById[str_(row.appointment_id)] = row; });
    var mismatches = [];
    sheetRows.forEach(function (row) {
      var target = targetById[str_(row['Appointment ID'])];
      var payload = supabaseAppointmentPayloadFromSheetRow_(row, row._row);
      if (!target || str_(target.customer_id) !== payload.customer_id ||
          normalizeDate_(target.appointment_date) !== payload.appointment_date ||
          normalizeTime_(target.start_time) !== (payload.start_time || '') ||
          normalizeTime_(target.end_time) !== (payload.end_time || '') ||
          str_(target.appointment_status) !== str_(payload.appointment_status) ||
          str_(target.payment_status) !== str_(payload.payment_status) ||
          str_(target.report_status) !== str_(payload.report_status) ||
          Number(target.price || 0) !== Number(payload.price || 0) ||
          Number(target.final_price || 0) !== Number(payload.final_price || 0)) {
        if (mismatches.length < 10) mismatches.push(str_(row['Appointment ID']));
      }
    });
    return ok_('Appointment parity completed.', {
      ok: sheetRows.length === targetRows.length && !mismatches.length && supabaseAppointmentReadSafe_(),
      sheets: sheetRows.length, supabase: targetRows.length, mismatches: mismatches,
      readSafe: supabaseAppointmentReadSafe_()
    });
  });
}

function testSupabaseAppointmentDualWrite() {
  return handle_(function () {
    var source = readTable_(SHEETS.APPOINTMENTS).rows[0];
    if (!source) return err_('No appointment is available for the dual-write test.');
    updateRow_(SHEETS.APPOINTMENTS, source._row, { 'Appointment Status': source['Appointment Status'] });
    var found = supabaseSelect_('crm_appointments', {
      select: 'appointment_id,customer_id,source_row', appointment_id: 'eq.' + str_(source['Appointment ID']), limit: 1
    });
    var pending = Object.keys(supabaseAppointmentPendingIds_()).length;
    if (!found.length || pending) return err_('Appointment dual-write did not finish cleanly.', { pending: pending });
    return ok_('Sheets-to-Supabase appointment dual-write verified.', {
      appointmentId: str_(source['Appointment ID']), pending: 0
    });
  });
}

function supabaseReportBaseDto_(row) {
  row = row || {};
  return {
    reportId: str_(row.report_id), appointmentId: str_(row.appointment_id), customerId: str_(row.customer_id),
    visitStatus: str_(row.visit_status), serviceCompleted: row.service_completed === true ? 'Yes' : 'No',
    paymentReceived: row.payment_received === true ? 'Yes' : 'No', technicianNotes: str_(row.technician_notes),
    photoLink: str_(row.photo_file_links), voiceLink: str_(row.voice_note_links), createdBy: str_(row.created_by),
    createdDate: str_(row.created_date), technicianId: str_(row.technician_id), technicianName: str_(row.technician_name),
    collectedAmount: Number(row.collected_amount) || 0, paymentMethod: str_(row.payment_method),
    materialsSummary: str_(row.materials_summary), customerSignatureLink: str_(row.customer_signature_link),
    warrantyMonths: row.warranty_months === null || row.warranty_months === undefined ? '' : str_(row.warranty_months),
    lastUpdated: str_(row.last_updated), updatedBy: str_(row.updated_by),
    notCompletedReason: str_(row.not_completed_reason)
  };
}

function supabaseReportDashboardDto_(row) {
  var dto = supabaseReportBaseDto_(row);
  var parsed = parseCustomerAddress_(str_(row.visit_address));
  dto.customerName = str_(row.customer_name); dto.phone = str_(row.phone);
  dto.appointmentDate = normalizeDate_(row.appointment_date || row.report_date);
  dto.serviceType = str_(row.service_type); dto.block = parsed.block;
  return dto;
}

function getVisitReportsFromSupabase_(appointmentId) {
  var query = {
    select: 'report_id,appointment_id,customer_id,visit_status,service_completed,payment_received,technician_notes,photo_file_links,voice_note_links,created_by,created_date,technician_id,technician_name,collected_amount,payment_method,materials_summary,customer_signature_link,warranty_months,last_updated,updated_by,not_completed_reason,source_row',
    order: 'source_row.desc'
  };
  if (str_(appointmentId)) query.appointment_id = 'eq.' + str_(appointmentId);
  return ok_('', supabaseSelectAll_('crm_visit_reports', query, 1000).map(supabaseReportBaseDto_));
}

function getVisitReportsDashboardFromSupabase_(filters) {
  filters = filters || {};
  var from = normalizeDate_(filters.dateFrom);
  var to = normalizeDate_(filters.dateTo);
  if (from && !isValidDateStr_(from)) return err_('Pick a valid start date.');
  if (to && !isValidDateStr_(to)) return err_('Pick a valid end date.');
  if (from && to && from > to) return err_('Start date must be before end date.');
  var data = supabaseRpc_('crm_visit_reports_dashboard', {
    p_query: str_(filters.query), p_date_from: from || null, p_date_to: to || null,
    p_technician_id: str_(filters.technicianId), p_visit_status: str_(filters.visitStatus)
  }) || {};
  data.reports = (data.reports || []).map(supabaseReportDashboardDto_);
  data.counts = data.counts || { total: 0, completed: 0, paid: 0 };
  data.totalCollected = Number(data.totalCollected) || 0;
  data.truncated = data.truncated === true;
  return ok_('', data);
}

function supabaseWarrantyDto_(row) {
  row = row || {};
  return {
    reportId: str_(row.report_id), appointmentId: str_(row.appointment_id), customerId: str_(row.customer_id),
    customerName: str_(row.customer_name), phone: str_(row.phone), serviceType: str_(row.service_type),
    technicianName: str_(row.technician_name), startDate: normalizeDate_(row.start_date),
    warrantyMonths: str_(row.warranty_months), expiryDate: normalizeDate_(row.expiry_date),
    remainingDays: Number(row.remaining_days) || 0, expired: row.expired === true
  };
}

function getWarrantyDashboardFromSupabase_(input) {
  input = input || {};
  var data = supabaseRpc_('crm_warranties_dashboard', {
    p_offset: Math.max(0, Number(input.offset) || 0),
    p_limit: Math.min(Math.max(Number(input.limit) || 100, 1), 500)
  }) || {};
  data.warranties = (data.warranties || []).map(supabaseWarrantyDto_);
  data.counts = data.counts || { total: 0, expiringSoon: 0, expired: 0 };
  return ok_('', data);
}

function compareWarrantySources() {
  return handle_(function () {
    var sheet = getWarrantyDashboardFromSheets_().data;
    var target = getWarrantyDashboardFromSupabase_().data;
    var sheetIds = (sheet.warranties || []).map(function (item) { return item.reportId; });
    var targetIds = (target.warranties || []).map(function (item) { return item.reportId; });
    var keys = ['total', 'expiringSoon', 'expired'];
    var countsMatch = keys.every(function (key) {
      return Number(sheet.counts[key] || 0) === Number(target.counts[key] || 0);
    });
    var orderMatches = JSON.stringify(sheetIds) === JSON.stringify(targetIds);
    var fieldsMatch = sheetIds.every(function (id, index) {
      var left = sheet.warranties[index] || {}, right = target.warranties[index] || {};
      return ['appointmentId','customerId','customerName','phone','serviceType','technicianName',
        'startDate','warrantyMonths','expiryDate','remainingDays','expired'].every(function (key) {
          return String(left[key]) === String(right[key]);
        });
    });
    var mismatchAt = -1;
    for (var index = 0; index < Math.max(sheetIds.length, targetIds.length); index++) {
      if (sheetIds[index] !== targetIds[index]) { mismatchAt = index; break; }
    }
    return ok_('Warranty parity completed.', {
      ok: countsMatch && orderMatches && fieldsMatch,
      sheetTotal: Number(sheet.counts.total || 0), supabaseTotal: Number(target.counts.total || 0),
      countsMatch: countsMatch, orderMatches: orderMatches, fieldsMatch: fieldsMatch,
      mismatchAt: mismatchAt,
      sheetAroundMismatch: mismatchAt < 0 ? [] : sheetIds.slice(Math.max(0, mismatchAt - 2), mismatchAt + 3),
      supabaseAroundMismatch: mismatchAt < 0 ? [] : targetIds.slice(Math.max(0, mismatchAt - 2), mismatchAt + 3)
    });
  });
}

function compareVisitReportSources() {
  return handle_(function () {
    var baseline = getVisitReportsDashboardFromSheets_({}).data;
    var first = (baseline.reports || [])[0] || {};
    var scenarios = [
      { name: 'default', filters: {} },
      { name: 'status', filters: { visitStatus: first.visitStatus } },
      { name: 'technician', filters: { technicianId: first.technicianId } },
      { name: 'id-search', filters: { query: 'RPT-' } },
      { name: 'date', filters: { dateFrom: first.appointmentDate, dateTo: first.appointmentDate } }
    ];
    var results = scenarios.map(function (scenario) {
      var sheet = getVisitReportsDashboardFromSheets_(scenario.filters).data;
      var target = getVisitReportsDashboardFromSupabase_(scenario.filters).data;
      var sheetIds = (sheet.reports || []).map(function (item) { return item.reportId; });
      var targetIds = (target.reports || []).map(function (item) { return item.reportId; });
      var keys = ['total','completed','paid'];
      var countsOk = keys.every(function (key) { return Number(sheet.counts[key] || 0) === Number(target.counts[key] || 0); });
      var orderOk = JSON.stringify(sheetIds) === JSON.stringify(targetIds);
      var mismatchAt = -1;
      for (var index = 0; index < Math.max(sheetIds.length, targetIds.length); index++) {
        if (sheetIds[index] !== targetIds[index]) { mismatchAt = index; break; }
      }
      var moneyOk = Math.abs(Number(sheet.totalCollected || 0) - Number(target.totalCollected || 0)) < 0.0001;
      return { name: scenario.name, ok: countsOk && orderOk && moneyOk,
        sheetTotal: Number(sheet.counts.total || 0), supabaseTotal: Number(target.counts.total || 0),
        sheetPage: sheetIds.length, supabasePage: targetIds.length, countsMatch: countsOk,
        orderMatches: orderOk, amountMatches: moneyOk, mismatchAt: mismatchAt,
        sheetAroundMismatch: mismatchAt < 0 ? [] : sheetIds.slice(Math.max(0, mismatchAt - 2), mismatchAt + 4),
        supabaseAroundMismatch: mismatchAt < 0 ? [] : targetIds.slice(Math.max(0, mismatchAt - 2), mismatchAt + 4) };
    });
    return ok_('Visit report parity completed.', { ok: results.every(function (x) { return x.ok; }), scenarios: results });
  });
}

var SUPABASE_REPORT_PENDING_PROPERTY_ = 'SUPABASE_PENDING_REPORT_IDS';
function supabaseVisitReportPendingIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SUPABASE_REPORT_PENDING_PROPERTY_);
  if (!raw) return {};
  try { return JSON.parse(raw) || {}; } catch (error) { return { __invalid__: true }; }
}
function saveSupabaseVisitReportPendingIds_(pending) {
  var props = PropertiesService.getScriptProperties();
  if (!Object.keys(pending || {}).length) props.deleteProperty(SUPABASE_REPORT_PENDING_PROPERTY_);
  else props.setProperty(SUPABASE_REPORT_PENDING_PROPERTY_, JSON.stringify(pending));
}
function markSupabaseVisitReportPending_(ids) {
  var pending = supabaseVisitReportPendingIds_();
  (ids || []).forEach(function (id) { id = str_(id); if (id) pending[id] = new Date().toISOString(); });
  saveSupabaseVisitReportPendingIds_(pending);
}
function clearSupabaseVisitReportPending_(ids) {
  var pending = supabaseVisitReportPendingIds_();
  (ids || []).forEach(function (id) { delete pending[str_(id)]; });
  delete pending.__invalid__; saveSupabaseVisitReportPendingIds_(pending);
}
function supabaseVisitReportReadSafe_() { return Object.keys(supabaseVisitReportPendingIds_()).length === 0; }

function supabaseVisitReportPayloadFromSheetRow_(row, rowNumber) {
  row = row || {};
  function textOrNull(header) { var value = str_(row[header]); return value || null; }
  function yes(header) { return sameText_(row[header], 'Yes') || sameText_(row[header], 'نعم'); }
  function valueOrNull(header) { var v = row[header]; return v === undefined || v === null || v === '' ? null : v; }
  return {
    report_id: str_(row['Report ID']), appointment_id: str_(row['Appointment ID']), customer_id: str_(row['Customer ID']),
    visit_status: textOrNull('Visit Status'), service_completed: yes('Service Completed'),
    payment_received: yes('Payment Received'), technician_notes: textOrNull('Technician Notes'),
    photo_file_links: textOrNull('Photo/File Link'), voice_note_links: textOrNull('Voice Note Link'),
    created_by: textOrNull('Created By'), created_date: valueOrNull('Created Date'), technician_id: textOrNull('Technician ID'),
    technician_name: textOrNull('Technician Name'), collected_amount: Number(row['Collected Amount']) || 0,
    materials_summary: textOrNull('Materials Summary'), customer_signature_link: textOrNull('Customer Signature Link'),
    last_updated: valueOrNull('Last Updated'), updated_by: textOrNull('Updated By'),
    warranty_months: str_(row['Warranty Months']) === '' ? null : Number(row['Warranty Months']),
    payment_method: textOrNull('Payment Method'), not_completed_reason: textOrNull('Reason Not Completed'),
    source_row: Number(rowNumber || row._row || 0) || null,
    source_payload: row, source_system: 'google_sheets', record_updated_at: new Date().toISOString()
  };
}
function supabaseVisitReportSheetRow_(rowNumber) {
  var sheet = getSheet_(SHEETS.VISIT_REPORTS), width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return str_(h); });
  var values = sheet.getRange(rowNumber, 1, 1, width).getValues()[0], row = { _row: rowNumber };
  headers.forEach(function (header, index) { if (header) row[header] = values[index]; });
  return row;
}
function mirrorSupabaseVisitReportRows_(rows) {
  if (!supabaseDomainWriteEnabled_('reports') || !rows || !rows.length) return;
  var valid = rows.filter(function (row) { return str_(row && row['Report ID']); });
  var ids = valid.map(function (row) { return str_(row['Report ID']); });
  if (!ids.length) return;
  markSupabaseVisitReportPending_(ids);
  try {
    for (var start = 0; start < valid.length; start += 100) {
      supabaseUpsert_('crm_visit_reports', valid.slice(start, start + 100).map(function (row) {
        return supabaseVisitReportPayloadFromSheetRow_(row, row._row);
      }), ['report_id']);
    }
    clearSupabaseVisitReportPending_(ids);
  } catch (error) { Logger.log('Supabase report mirror deferred: ' + error); }
}
function mirrorSupabaseVisitReportRowByNumber_(rowNumber) {
  if (supabaseDomainWriteEnabled_('reports')) mirrorSupabaseVisitReportRows_([supabaseVisitReportSheetRow_(rowNumber)]);
}
function deleteSupabaseVisitReportById_(reportId) {
  if (!supabaseDomainWriteEnabled_('reports')) return;
  var id = str_(reportId); if (!id) return;
  markSupabaseVisitReportPending_([id]);
  try { supabaseDelete_('crm_visit_reports', { report_id: 'eq.' + id }); clearSupabaseVisitReportPending_([id]); }
  catch (error) { Logger.log('Supabase report delete deferred: ' + error); }
}
function testSupabaseVisitReportMirrorExisting() {
  return handle_(function () {
    var source = readTable_(SHEETS.VISIT_REPORTS).rows[0];
    if (!source) return err_('No visit report is available for the mirror test.');
    var payload = supabaseVisitReportPayloadFromSheetRow_(source, source._row);
    supabaseUpsert_('crm_visit_reports', [payload], ['report_id']);
    var found = supabaseSelect_('crm_visit_reports', { select: 'report_id,appointment_id,customer_id,source_row', report_id: 'eq.' + payload.report_id, limit: 1 });
    if (!found.length || found[0].appointment_id !== payload.appointment_id || Number(found[0].source_row || 0) !== Number(payload.source_row || 0)) {
      return err_('The mirrored visit report did not match Sheets.');
    }
    return ok_('Existing visit report mirror verified.', { reportId: payload.report_id, fieldsMatch: true });
  });
}
function testSupabaseVisitReportDualWrite() {
  return handle_(function () {
    if (!supabaseDomainWriteEnabled_('reports')) return err_('Visit report dual-write is not enabled.');
    var source = readTable_(SHEETS.VISIT_REPORTS).rows[0];
    if (!source) return err_('No visit report is available for the dual-write test.');
    updateRow_(SHEETS.VISIT_REPORTS, source._row, { 'Last Updated': source['Last Updated'] });
    var pending = Object.keys(supabaseVisitReportPendingIds_()).length;
    if (pending) return err_('Visit report dual-write is pending.', { pending: pending });
    return ok_('Sheets-to-Supabase visit report dual-write verified.', { reportId: str_(source['Report ID']), pending: 0 });
  });
}

var SUPABASE_LEAD_PENDING_PROPERTY_ = 'SUPABASE_PENDING_LEAD_IDS';

function supabaseLeadPendingIds_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SUPABASE_LEAD_PENDING_PROPERTY_);
  if (!raw) return {};
  try { return JSON.parse(raw) || {}; } catch (error) { return { __invalid__: true }; }
}

function saveSupabaseLeadPendingIds_(pending) {
  var keys = Object.keys(pending || {});
  var props = PropertiesService.getScriptProperties();
  if (!keys.length) props.deleteProperty(SUPABASE_LEAD_PENDING_PROPERTY_);
  else props.setProperty(SUPABASE_LEAD_PENDING_PROPERTY_, JSON.stringify(pending));
}

function markSupabaseLeadRowsPending_(rows) {
  var pending = supabaseLeadPendingIds_();
  (rows || []).forEach(function (row) {
    var id = str_(row && row['Lead ID']);
    if (id) pending[id] = new Date().toISOString();
  });
  saveSupabaseLeadPendingIds_(pending);
}

function clearSupabaseLeadRowsPending_(rows) {
  var pending = supabaseLeadPendingIds_();
  (rows || []).forEach(function (row) { delete pending[str_(row && row['Lead ID'])]; });
  delete pending.__invalid__;
  saveSupabaseLeadPendingIds_(pending);
}

function supabaseLeadReadSafe_() {
  return Object.keys(supabaseLeadPendingIds_()).length === 0;
}

function supabaseLeadPayloadFromSheetRow_(row, rowNumber) {
  row = row || {};
  function nullableText(header) { var value = str_(row[header]); return value || null; }
  function nullableNumber(header) { var value = str_(row[header]); return value === '' ? null : Number(value); }
  function boolValue(header) {
    var value = str_(row[header]).toLowerCase();
    return value === 'yes' || value === 'true' || value === '1' || value === 'نعم';
  }
  return {
    lead_id: str_(row['Lead ID']),
    created_at: nullableText('Created At'), updated_at: nullableText('Updated At'),
    source: nullableText('Source'), whatsapp_number: str_(row['WhatsApp Number']),
    customer_name: nullableText('Customer Name'), display_name: nullableText('Display Name'),
    last_message: nullableText('Last Message'), message_type: nullableText('Message Type'),
    media_link: nullableText('Media Link'), status: nullableText('Status'),
    lead_type: nullableText('Lead Type'), assigned_to: nullableText('Assigned To'),
    notes: nullableText('Notes'), existing_customer_id: nullableText('Existing Customer ID'),
    converted_customer_id: nullableText('Converted Customer ID'),
    first_contact_date: nullableText('First Contact Date'), last_contact_date: nullableText('Last Contact Date'),
    message_count: nullableNumber('Message Count') || 0, last_message_id: nullableText('Last Message ID'),
    direction: nullableText('Direction'), whatsapp_sort: nullableText('WhatsApp Sort'),
    call_done: boolValue('Call Done'), lead_result: nullableText('Lead Result'),
    next_follow_up_date: nullableText('Next Follow-up Date'), call_recording_link: nullableText('Call Recording Link'),
    last_action_by: nullableText('Last Action By'), last_action_at: nullableText('Last Action At'),
    lead_no: nullableNumber('Lead No'), source_row: Number(rowNumber || row._row || 0) || null,
    source_payload: row, source_system: 'google_sheets', record_updated_at: new Date().toISOString()
  };
}

function supabaseLeadSheetRow_(rowNumber) {
  var sheet = getSheet_(SHEETS.LEADS);
  var width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (header) { return str_(header); });
  var values = sheet.getRange(rowNumber, 1, 1, width).getValues()[0];
  var row = { _row: rowNumber };
  headers.forEach(function (header, index) { if (header) row[header] = values[index]; });
  return row;
}

/** Sheets remains authoritative; failed mirrors keep Reads on Sheets. */
function mirrorSupabaseLeadRows_(rows) {
  if (!supabaseDomainWriteEnabled_('leads') || !rows || !rows.length) return;
  var validRows = rows.filter(function (row) { return str_(row && row['Lead ID']); });
  if (!validRows.length) return;
  markSupabaseLeadRowsPending_(validRows);
  try {
    for (var start = 0; start < validRows.length; start += 100) {
      var chunk = validRows.slice(start, start + 100).map(function (row) {
        return supabaseLeadPayloadFromSheetRow_(row, row._row);
      });
      supabaseUpsert_('crm_leads', chunk, ['lead_id']);
    }
    clearSupabaseLeadRowsPending_(validRows);
  } catch (error) {
    Logger.log('Supabase lead mirror deferred: ' + error);
  }
}

function mirrorSupabaseLeadRowByNumber_(rowNumber) {
  if (!supabaseDomainWriteEnabled_('leads')) return;
  mirrorSupabaseLeadRows_([supabaseLeadSheetRow_(rowNumber)]);
}

function retryPendingSupabaseLeadWrites() {
  return handle_(function () {
    var pending = supabaseLeadPendingIds_();
    var ids = Object.keys(pending).filter(function (id) { return id !== '__invalid__'; });
    if (!ids.length) return ok_('No pending lead writes.', { pending: 0 });
    var rowsById = {};
    readTable_(SHEETS.LEADS).rows.forEach(function (row) { rowsById[str_(row['Lead ID'])] = row; });
    var rows = ids.map(function (id) { return rowsById[id]; }).filter(Boolean);
    mirrorSupabaseLeadRows_(rows);
    return ok_('Pending lead writes retried.', { pending: Object.keys(supabaseLeadPendingIds_()).length });
  });
}

/** Isolated adapter test: creates and removes one Supabase-only test row. */
function testSupabaseLeadWriteAdapter() {
  return handle_(function () {
    var testId = 'TEST-SUPABASE-' + new Date().getTime();
    var row = {
      lead_id: testId, whatsapp_number: '+97300000000', status: 'Adapter Test',
      lead_type: 'Test', call_done: false, message_count: 0, source_row: 999999999,
      source_payload: { test: true }, source_system: 'adapter_test'
    };
    try {
      supabaseUpsert_('crm_leads', [row], ['lead_id']);
      var found = supabaseSelect_('crm_leads', { select: 'lead_id,status', lead_id: 'eq.' + testId, limit: 1 });
      if (!found.length || found[0].lead_id !== testId) throw new Error('The test row could not be read back.');
      return ok_('Supabase lead write adapter verified.', { inserted: true, readBack: true, removed: true });
    } finally {
      try { supabaseDelete_('crm_leads', { lead_id: 'eq.' + testId }); } catch (cleanupError) {
        Logger.log('Supabase adapter-test cleanup failed: ' + cleanupError);
      }
    }
  });
}

/** Re-upserts one unchanged Sheets row and verifies its business fields. */
function testSupabaseLeadMirrorExisting() {
  return handle_(function () {
    var source = readTable_(SHEETS.LEADS).rows[0];
    if (!source) return err_('No lead is available for the mirror test.');
    var payload = supabaseLeadPayloadFromSheetRow_(source, source._row);
    supabaseUpsert_('crm_leads', [payload], ['lead_id']);
    var found = supabaseSelect_('crm_leads', {
      select: 'lead_id,whatsapp_number,status,customer_name,display_name,lead_no,source_row',
      lead_id: 'eq.' + payload.lead_id,
      limit: 1
    });
    if (!found.length) return err_('The mirrored lead could not be read back.');
    var target = found[0];
    var matches = target.lead_id === payload.lead_id &&
      str_(target.whatsapp_number) === str_(payload.whatsapp_number) &&
      str_(target.status) === str_(payload.status) &&
      str_(target.customer_name) === str_(payload.customer_name) &&
      str_(target.display_name) === str_(payload.display_name) &&
      Number(target.lead_no || 0) === Number(payload.lead_no || 0) &&
      Number(target.source_row || 0) === Number(payload.source_row || 0);
    if (!matches) return err_('The mirrored lead fields did not match Sheets.');
    return ok_('Existing lead mirror verified.', { leadId: payload.lead_id, fieldsMatch: true });
  });
}

/** Exercises the real Sheets-primary update hook without changing a value. */
function testSupabaseLeadDualWrite() {
  return handle_(function () {
    if (!supabaseDomainWriteEnabled_('leads')) return err_('Lead dual-write is not enabled.');
    var source = readTable_(SHEETS.LEADS).rows[0];
    if (!source) return err_('No lead is available for the dual-write test.');
    updateRow_(SHEETS.LEADS, source._row, { 'Updated At': source['Updated At'] });
    var pending = Object.keys(supabaseLeadPendingIds_()).length;
    var found = supabaseSelect_('crm_leads', {
      select: 'lead_id,source_row', lead_id: 'eq.' + str_(source['Lead ID']), limit: 1
    });
    if (!found.length || pending) return err_('Lead dual-write did not finish cleanly.', { pending: pending });
    return ok_('Sheets-to-Supabase lead dual-write verified.', {
      leadId: str_(source['Lead ID']), mirrored: true, pending: 0,
      readsFromSupabase: supabaseDomainReadEnabled_('leads')
    });
  });
}

/** Read-only health check. Run manually after setting both Script Properties. */
function testSupabaseConnection() {
  return handle_(function () {
    var started = Date.now();
    var runs = supabaseSelect_('crm_migration_runs', {
      select: 'phase,status,source_counts,target_counts,completed_at',
      phase: 'eq.phase_3_snapshot',
      status: 'eq.completed',
      order: 'completed_at.desc',
      limit: 1
    });
    if (!runs.length) return err_('Supabase is connected but the verified migration run was not found.');
    var counts = {};
    [
      'crm_customers', 'crm_leads', 'crm_appointments', 'crm_visit_reports',
      'crm_follow_ups', 'crm_customer_calls', 'crm_annual_contracts'
    ].forEach(function (table) {
      var result = supabaseRequest_('/rest/v1/' + table + '?select=*&limit=1', {
        method: 'get',
        headers: { Prefer: 'count=exact' }
      });
      var match = result.contentRange.match(/\/(\d+)$/);
      counts[table] = match ? Number(match[1]) : null;
    });
    return ok_('Supabase connection and migration snapshot verified.', {
      elapsedMs: Date.now() - started,
      counts: counts,
      migration: runs[0]
    });
  });
}
