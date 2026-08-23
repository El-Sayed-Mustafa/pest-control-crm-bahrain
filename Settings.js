/** Dropdowns and technician identity helpers. */
var SETTINGS_MEMORY_CACHE_ = null;
var TECHNICIANS_MEMORY_CACHE_ = null;

function readSettingsColumn_(headerName) {
  var map = readSettingsMap_();
  return (map[headerName] || []).slice();
}

/** Reads the Settings grid once, then reuses it for all dropdown columns. */
function readSettingsMap_() {
  if (SETTINGS_MEMORY_CACHE_) return SETTINGS_MEMORY_CACHE_;
  var settingsCacheKey = CONFIG.SUPABASE_PRIMARY_DATABASE === true ? 'crm_settings_v6_supabase' : 'crm_settings_v5';
  var cached = getCachedJson_(settingsCacheKey);
  if (cached) { SETTINGS_MEMORY_CACHE_ = cached; return cached; }
  if (CONFIG.SUPABASE_PRIMARY_DATABASE === true && supabaseDomainReadEnabled_('settings')) {
    var dbRows = supabaseSelectAll_('crm_settings', { select: 'category,value,code,sort_order', active: 'eq.true', order: 'category.asc,sort_order.asc' }, 1000);
    var dbMap = {};
    HEADERS[SHEETS.SETTINGS].forEach(function (h) { dbMap[h] = []; });
    dbRows.forEach(function (row) {
      if (!dbMap[row.category]) dbMap[row.category] = [];
      dbMap[row.category].push(str_(row.value));
      if (sameText_(row.category, 'Services')) dbMap['Service Codes'].push(str_(row.code));
    });
    SETTINGS_MEMORY_CACHE_ = dbMap;
    putCachedJson_(settingsCacheKey, dbMap, 300);
    return dbMap;
  }
  var sheet = ss_().getSheetByName(SHEETS.SETTINGS);
  if (!sheet) return {};
  var lastRow = sheet.getLastRow();
  var headers = HEADERS[SHEETS.SETTINGS];
  var map = {};
  headers.forEach(function (h) { map[h] = []; });
  // Never ask for more columns than the sheet physically has. Asking for a
  // column past the edge throws, and every dropdown in the app reads through
  // here — the same mistake once took the whole appointments list down.
  var width = Math.min(headers.length, sheet.getMaxColumns());
  if (lastRow >= 2 && width > 0) {
    var grid = sheet.getRange(2, 1, lastRow - 1, width).getDisplayValues();
    grid.forEach(function (row) {
      headers.forEach(function (header, c) {
        var value = c < width ? String(row[c] || '').trim() : '';
        if (value) map[header].push(value);
      });
    });
  }
  putCachedJson_(settingsCacheKey, map, 300);
  SETTINGS_MEMORY_CACHE_ = map;
  return map;
}

/** Returns the short code paired with a service in the Settings sheet. */
function getServiceCode_(serviceName) {
  var selected = splitServiceSelection_(serviceName);
  if (!selected.length) return '';
  var map = readSettingsMap_();
  var services = map['Services'] || [];
  var codes = map['Service Codes'] || [];
  return selected.map(function (wanted) {
    for (var i = 0; i < services.length; i++) {
      if (sameText_(services[i], wanted)) return str_(codes[i]) || wanted;
    }
    return wanted;
  }).filter(Boolean).join('+');
}

function getTechnicians_(activeOnly) {
  var rows = TECHNICIANS_MEMORY_CACHE_ || getCachedJson_('crm_technicians_v2');
  if (!rows) rows = readTable_(SHEETS.TECHNICIANS).rows.map(function (r) {
    return {
      technicianId: str_(r['Technician ID']),
      name: str_(r['Name']),
      email: str_(r['Email']).toLowerCase(),
      type: str_(r['Type']),
      phone: str_(r['Phone']),
      vehicle: str_(r['Vehicle']),
      status: str_(r['Status']),
      notes: str_(r['Notes']),
      row: r._row
    };
  }).filter(function (t) { return t.name; });
  if (!TECHNICIANS_MEMORY_CACHE_) putCachedJson_('crm_technicians_v2', rows, 120);
  TECHNICIANS_MEMORY_CACHE_ = rows;
  if (!activeOnly) return rows;
  return rows.filter(function (t) { return isAllowed_(t.status, BOOKABLE_TECH_STATUSES); });
}

function findTechnician_(name) {
  var all = getTechnicians_(false);
  for (var i = 0; i < all.length; i++) {
    if (sameText_(all[i].name, name)) return all[i];
  }
  return null;
}

function findTechnicianById_(technicianId) {
  var id = str_(technicianId);
  var all = getTechnicians_(false);
  for (var i = 0; i < all.length; i++) {
    if (sameText_(all[i].technicianId, id)) return all[i];
  }
  return null;
}

function findTechnicianByEmail_(email) {
  var wanted = str_(email).toLowerCase();
  if (!wanted) return null;
  var all = getTechnicians_(false);
  for (var i = 0; i < all.length; i++) {
    if (all[i].email && all[i].email === wanted) return all[i];
  }
  return null;
}

function newTechnicianSessionToken_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
}

function technicianPasswordRow_(technicianId) {
  var rows = readTable_(SHEETS.TECHNICIANS).rows;
  for (var i = 0; i < rows.length; i++) {
    if (sameText_(rows[i]['Technician ID'], technicianId)) return rows[i];
  }
  return null;
}

function technicianLoginSessionKey_(token) {
  token = str_(token);
  return token ? 'crm_tech_login_' + token : '';
}

function getTechnicianLoginOptions() {
  return handle_(function () {
    var options = getTechnicians_(true).map(function (tech) {
      return { technicianId: tech.technicianId, name: tech.name, vehicle: tech.vehicle || tech.type };
    });
    return ok_('', options);
  });
}

function technicianLogin(technicianId, password) {
  return handle_(function () {
    var attemptsKey = 'crm_tech_login_attempts_' + str_(technicianId).toLowerCase();
    var attempts = Number(CacheService.getScriptCache().get(attemptsKey) || 0);
    if (attempts >= 5) return err_('تم إيقاف المحاولات مؤقتاً. حاول مرة أخرى بعد 10 دقائق.');
    var tech = findTechnicianById_(technicianId);
    var validPassword = CONFIG.SUPABASE_PRIMARY_DATABASE === true && supabaseDomainReadEnabled_('technicians')
      ? verifyTechnicianPasswordFromSupabase_(technicianId, password)
      : (function () {
          var row = technicianPasswordRow_(technicianId);
          var savedPassword = row ? str_(row['Portal Password']) : '';
          return !!(row && savedPassword && String(password || '') === savedPassword);
        })();
    if (!tech || !validPassword) {
      CacheService.getScriptCache().put(attemptsKey, String(attempts + 1), 600);
      return err_('بيانات الدخول غير صحيحة.');
    }
    if (!isAllowed_(tech.status, BOOKABLE_TECH_STATUSES)) {
      return err_('حساب الفني غير نشط.');
    }
    CacheService.getScriptCache().remove(attemptsKey);
    var sessionToken = newTechnicianSessionToken_();
    CacheService.getScriptCache().put(technicianLoginSessionKey_(sessionToken), tech.technicianId, 21600);
    return ok_('تم تسجيل الدخول.', { sessionToken: sessionToken });
  });
}

function technicianLogout(sessionToken) {
  return handle_(function () {
    var key = technicianLoginSessionKey_(sessionToken);
    if (key) CacheService.getScriptCache().remove(key);
    return ok_('تم تسجيل الخروج.');
  });
}

function currentTechnician_(loginToken) {
  var loginKey = technicianLoginSessionKey_(loginToken);
  if (!loginKey) return null;
  var loginTechnicianId = CacheService.getScriptCache().get(loginKey) || '';
  var loggedInTech = loginTechnicianId ? findTechnicianById_(loginTechnicianId) : null;
  return loggedInTech && isAllowed_(loggedInTech.status, BOOKABLE_TECH_STATUSES) ? loggedInTech : null;
}

function getSettings() {
  return handle_(function () {
    if (supabaseDomainReadEnabled_('settings') && supabaseDomainReadEnabled_('technicians')) {
      return getSettingsFromSupabase_();
    }
    return getSettingsFromSheets_();
  });
}

function getSettingsFromSheets_() {
    var technicians = getTechnicians_(true);
    var customerTypes = readSettingsColumn_('Customer Types');
    var contactStatuses = readSettingsColumn_('Contact Statuses');
    if (!customerTypes.length) customerTypes = ['Potential', 'Interested', 'Customer', 'Not Interested'];
    if (!contactStatuses.length) contactStatuses = ['Not Contacted', 'Contacted'];
    return ok_('', {
      services: readSettingsColumn_('Services'),
      serviceCodes: readSettingsColumn_('Service Codes'),
      areas: readSettingsColumn_('Areas'),
      employees: parseEmployees_(readSettingsColumn_('Employees')),
      leadSources: readSettingsColumn_('Lead Sources'),
      customerTypes: customerTypes,
      contactStatuses: contactStatuses,
      appointmentStatuses: readSettingsColumn_('Appointment Statuses'),
      paymentStatuses: readSettingsColumn_('Payment Statuses'),
      paymentMethods: readSettingsColumn_('Payment Methods'),
      visitStatuses: readSettingsColumn_('Visit Statuses'),
      notCompletedReasons: notCompletedReasons_(),
      expenseCategories: readSettingsColumn_('Expense Categories'),
      inventoryCategories: readSettingsColumn_('Inventory Categories'),
      inventoryUnits: readSettingsColumn_('Inventory Units'),
      technicians: technicians.map(function (t) { return t.name; }),
      technicianDetails: technicians,
      currency: CONFIG.CURRENCY,
      currencyDecimals: CONFIG.CURRENCY_DECIMALS,
      locale: CONFIG.LOCALE,
      country: CONFIG.COUNTRY,
      weekStartDay: CONFIG.WEEK_START_DAY,
      weekendDays: CONFIG.WEEKEND_DAYS,
      dayStartHour: CONFIG.DAY_START_HOUR,
      dayEndHour: CONFIG.DAY_END_HOUR,
      maxUploadMb: CONFIG.MAX_UPLOAD_MB,
      yesNo: YES_NO,
      expenseStatuses: EXPENSE_STATUSES,
      contractStatuses: CONTRACT_STATUSES,
      today: todayStr_()
    });
}

/**
 * The short list a technician picks from when a visit was not completed.
 * Falls back to the built-in list so the dropdown is never empty on an install
 * whose settings sheet was created before this column existed.
 */
function notCompletedReasons_() {
  var list = readSettingsColumn_('Not Completed Reasons');
  return (list && list.length) ? list : DEFAULT_NOT_COMPLETED_REASONS.slice();
}
