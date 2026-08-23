/**
 * ============================================================================
 *  SERVICE CRM — Utils.gs
 * ----------------------------------------------------------------------------
 *  Shared plumbing used by every other file: sheet access, reading and writing
 *  rows by column NAME, ID generation, date/time handling, and locking.
 *
 *  Naming rule (Apps Script): a function whose name ends with an underscore
 *  is PRIVATE and cannot be called from the web app. Everything the browser
 *  is allowed to call has no underscore.
 * ============================================================================
 */

/* --------------------------------------------------------------------------
 *  Result objects
 *  Every public function returns the same shape, so the browser only ever
 *  has to check `res.ok`.
 * ------------------------------------------------------------------------ */

/** Success result. */
function ok_(message, data) {
  return { ok: true, message: message || '', data: (data === undefined ? null : data) };
}

/** Failure result. `message` is shown to the user, so write it in plain English. */
function err_(message, data) {
  return { ok: false, message: message || 'Something went wrong. Try again.', data: (data === undefined ? null : data) };
}

/**
 * Runs `fn` and turns any thrown error into a failure result instead of a
 * red Apps Script stack trace in the user's face.
 */
function handle_(fn) {
  try {
    return fn();
  } catch (e) {
    Logger.log('ERROR: ' + (e && e.stack ? e.stack : e));
    return err_(String(e && e.message ? e.message : e));
  }
}

/* --------------------------------------------------------------------------
 *  Spreadsheet access
 * ------------------------------------------------------------------------ */

/** The spreadsheet this script is bound to. */
function ss_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('This script is not attached to a spreadsheet. Open the sheet and use Extensions > Apps Script.');
  }
  return ss;
}

/** The spreadsheet's timezone — used for every date the system prints. */
function tz_() {
  return ss_().getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'UTC';
}

/** Gets a sheet by name, or throws a message the user can act on. */
function getSheet_(name) {
  var sheet = ss_().getSheetByName(name);
  if (!sheet) {
    throw new Error('The "' + name + '" tab is missing. Run Setup from the CRM menu in the spreadsheet.');
  }
  ensureSheetWidth_(sheet, name);
  return sheet;
}

/** Sheets whose width has already been checked in this execution. */
var SHEET_WIDTH_CHECKED_ = {};

/**
 * Widens a tab so it has a real column for every header the code knows about.
 *
 * Adding a header to HEADERS used to break the whole tab until someone ran
 * "Set up the spreadsheet": every read asks for HEADERS.length columns, and a
 * sheet that is still narrower throws "out of bounds" — so the records look
 * like they vanished even though nothing was lost. The tab now repairs its own
 * width the first time it is touched.
 */
function ensureSheetWidth_(sheet, name) {
  if (SHEET_WIDTH_CHECKED_[name]) return;
  SHEET_WIDTH_CHECKED_[name] = true;
  var headers = HEADERS[name];
  if (!headers || !headers.length) return;
  var maxCols = sheet.getMaxColumns();
  if (maxCols >= headers.length) return;
  try {
    var added = headers.length - maxCols;
    sheet.insertColumnsAfter(maxCols, added);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    // New columns inherit their neighbour's validation; free-text columns must
    // not carry a dropdown rule copied from whatever sat beside them.
    sheet.getRange(1, maxCols + 1, sheet.getMaxRows(), added).clearDataValidations();
  } catch (e) {
    Logger.log('Could not widen the ' + name + ' tab: ' + e);
  }
}

/**
 * Reads a whole sheet into plain objects keyed by column name.
 * Each object also carries `_row` — its real row number, needed for updates.
 * Rows with an empty first column are treated as blank and skipped.
 */
function readTable_(sheetName) {
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    if (!TABLE_MEMORY_CACHE_[sheetName]) TABLE_MEMORY_CACHE_[sheetName] = supabasePrimaryReadTable_(sheetName);
    return TABLE_MEMORY_CACHE_[sheetName];
  }
  return readTableFromSheet_(sheetName);
}

/** Direct Sheets read used only by setup, reconciliation and backup jobs. */
function readTableFromSheet_(sheetName) {
  if (TABLE_MEMORY_CACHE_[sheetName]) return TABLE_MEMORY_CACHE_[sheetName];
  var sheet = getSheet_(sheetName);
  var headers = HEADERS[sheetName];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    TABLE_MEMORY_CACHE_[sheetName] = { sheet: sheet, headers: headers, rows: [] };
    return TABLE_MEMORY_CACHE_[sheetName];
  }

  // Never ask for more columns than the tab physically has. Widening normally
  // happens in getSheet_, but if that could not run we still read what exists
  // and report the missing columns as blank rather than throwing and making
  // every record look deleted.
  var width = Math.min(Math.max(headers.length, sheet.getLastColumn()), sheet.getMaxColumns());
  var actualHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return str_(h); });
  var actualIndex = {};
  actualHeaders.forEach(function (h, i) {
    if (h) actualIndex[h.toLowerCase()] = i;
  });
  var columnMap = headers.map(function (h, i) {
    var found = actualIndex[str_(h).toLowerCase()];
    return found === undefined ? i : found;
  });
  var keyCol = columnMap[0] === undefined ? 0 : columnMap[0];
  var values = sheet.getRange(2, 1, lastRow - 1, width).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][keyCol] || '').trim() === '') continue;
    var obj = { _row: i + 2 };
    for (var c = 0; c < headers.length; c++) {
      var sourceCol = columnMap[c];
      obj[headers[c]] = sourceCol < width ? values[i][sourceCol] : '';
    }
    rows.push(obj);
  }
  TABLE_MEMORY_CACHE_[sheetName] = { sheet: sheet, headers: headers, rows: rows };
  return TABLE_MEMORY_CACHE_[sheetName];
}

/** Reads one row by the sheet's first-column ID without downloading the table. */
function findRowByPrimaryKey_(sheetName, value) {
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    return supabasePrimaryFindRow_(sheetName, value);
  }
  return findRowByPrimaryKeyInSheet_(sheetName, value);
}

/** Direct Sheets lookup used by the backup worker. */
function findRowByPrimaryKeyInSheet_(sheetName, value) {
  var wanted = str_(value);
  if (!wanted) return null;
  var cached = TABLE_MEMORY_CACHE_[sheetName];
  if (cached) {
    for (var i = 0; i < cached.rows.length; i++) {
      if (sameText_(cached.rows[i][HEADERS[sheetName][0]], wanted)) return cached.rows[i];
    }
    return null;
  }
  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var found = sheet.getRange(2, 1, lastRow - 1, 1).createTextFinder(wanted)
    .matchEntireCell(true).matchCase(false).findNext();
  if (!found) return null;
  var width = Math.min(Math.max(HEADERS[sheetName].length, sheet.getLastColumn()), sheet.getMaxColumns());
  var actualHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (header) { return str_(header); });
  var values = sheet.getRange(found.getRow(), 1, 1, width).getValues()[0];
  var row = { _row: found.getRow() };
  actualHeaders.forEach(function (header, index) { if (header) row[header] = values[index]; });
  HEADERS[sheetName].forEach(function (header, configuredIndex) {
    if (row[header] === undefined) row[header] = values[configuredIndex] === undefined ? '' : values[configuredIndex];
  });
  return row;
}

/** 1-based column number for a header name. */
function colIndex_(sheetName, headerName) {
  var sheet = getSheet_(sheetName);
  var width = sheet.getLastColumn();
  if (width > 0) {
    var actualHeaders = sheet.getRange(1, 1, 1, width).getValues()[0];
    for (var i = 0; i < actualHeaders.length; i++) {
      if (sameText_(actualHeaders[i], headerName)) return i + 1;
    }
  }
  var idx = HEADERS[sheetName].indexOf(headerName);
  if (idx === -1) throw new Error('Column "' + headerName + '" is not defined for the ' + sheetName + ' tab.');
  return idx + 1;
}

/** Appends one row built from an object keyed by column name. */
function appendRow_(sheetName, obj) {
  return appendRows_(sheetName, [obj])[0];
}

/** Appends many rows with one Sheets write and one Supabase request. */
function appendRows_(sheetName, objects) {
  objects = objects || [];
  if (!objects.length) return [];
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    return supabasePrimaryAppendRows_(sheetName, objects);
  }
  return appendRowsToSheet_(sheetName, objects);
}

/** Direct Sheets append. Interactive operations do not call this in primary mode. */
function appendRowsToSheet_(sheetName, objects, options) {
  options = options || {};
  var sheet = getSheet_(sheetName);
  var headers = HEADERS[sheetName];
  var width = Math.min(Math.max(headers.length, sheet.getLastColumn()), sheet.getMaxColumns());
  var actualHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return str_(h); });
  var headerPositions = {};
  actualHeaders.forEach(function (header, index) { if (header) headerPositions[header.toLowerCase()] = index; });
  var rows = objects.map(function (obj) {
    var row = new Array(width).fill('');
    headers.forEach(function (h, configuredIndex) {
      var col = headerPositions[str_(h).toLowerCase()];
      if (col === undefined) col = configuredIndex;
      if (col < width) row[col] = (obj[h] === undefined || obj[h] === null) ? '' : obj[h];
    });
    return row;
  });
  var firstRowNumber = sheet.getLastRow() + 1;
  var requiredLastRow = firstRowNumber + rows.length - 1;
  if (requiredLastRow > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredLastRow - sheet.getMaxRows());
  }
  sheet.getRange(firstRowNumber, 1, rows.length, width).setValues(rows);
  clearRuntimeCaches_();
  // Reuse rows already in memory. Reading them back just to mirror would add a
  // second Sheets round trip to every create operation.
  var written = rows.map(function (row, rowIndex) {
    var item = { _row: firstRowNumber + rowIndex };
    actualHeaders.forEach(function (header, index) { if (header) item[header] = row[index]; });
    return item;
  });
  if (options.skipMirror !== true) {
    if (sheetName === SHEETS.LEADS) mirrorSupabaseLeadRows_(written);
    if (sheetName === SHEETS.CUSTOMERS) mirrorSupabaseCustomerRows_(written);
    if (sheetName === SHEETS.APPOINTMENTS) mirrorSupabaseAppointmentRows_(written);
    if (sheetName === SHEETS.VISIT_REPORTS) mirrorSupabaseVisitReportRows_(written);
  }
  return written.map(function (row) { return row._row; });
}

/** Updates named cells on one existing row. */
function updateRow_(sheetName, rowNumber, changes, options) {
  options = options || {};
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    return supabasePrimaryUpdateRow_(sheetName, rowNumber, changes);
  }
  return updateRowInSheet_(sheetName, rowNumber, changes, options);
}

/** Direct Sheets update used by the asynchronous backup worker. */
function updateRowInSheet_(sheetName, rowNumber, changes, options) {
  options = options || {};
  var sheet = getSheet_(sheetName);
  var headers = HEADERS[sheetName];
  var width = Math.min(Math.max(headers.length, sheet.getLastColumn()), sheet.getMaxColumns());
  var actualHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map(function (header) { return str_(header); });
  var headerIndex = {};
  actualHeaders.forEach(function (header, index) { if (header) headerIndex[header.toLowerCase()] = index; });

  // Group neighbouring fields into one setValues call. This keeps unrelated
  // columns safe from concurrent background jobs while replacing N individual
  // setValue round trips with only a few compact writes.
  var indexed = Object.keys(changes || {}).map(function (header) {
    var configured = headers.indexOf(header);
    var index = headerIndex[str_(header).toLowerCase()];
    if (index === undefined) index = configured;
    if (index < 0 || index >= width) throw new Error('Column "' + header + '" is not defined for the ' + sheetName + ' tab.');
    return { index: index, value: changes[header] === undefined || changes[header] === null ? '' : changes[header] };
  });
  indexed.sort(function (left, right) { return left.index - right.index; });
  var groups = [];
  indexed.forEach(function (item) {
    var group = groups.length ? groups[groups.length - 1] : null;
    if (!group || item.index !== group.start + group.values.length) {
      group = { start: item.index, values: [] };
      groups.push(group);
    }
    group.values.push(item.value);
  });
  groups.forEach(function (group) {
    sheet.getRange(rowNumber, group.start + 1, 1, group.values.length).setValues([group.values]);
  });
  clearRuntimeCaches_();
  // Mirrored domains need the complete row. Read it once after the compact
  // writes rather than once per changed field.
  if (options.skipMirror !== true && (sheetName === SHEETS.LEADS || sheetName === SHEETS.CUSTOMERS ||
      sheetName === SHEETS.APPOINTMENTS || sheetName === SHEETS.VISIT_REPORTS)) {
    var values = sheet.getRange(rowNumber, 1, 1, width).getValues()[0];
    var written = { _row: rowNumber };
    actualHeaders.forEach(function (header, index) { if (header) written[header] = values[index]; });
    if (sheetName === SHEETS.LEADS) mirrorSupabaseLeadRows_([written]);
    if (sheetName === SHEETS.CUSTOMERS) mirrorSupabaseCustomerRows_([written]);
    if (sheetName === SHEETS.APPOINTMENTS) mirrorSupabaseAppointmentRows_([written]);
    if (sheetName === SHEETS.VISIT_REPORTS) mirrorSupabaseVisitReportRows_([written]);
  }
}

/* --------------------------------------------------------------------------
 *  Short-lived runtime cache
 * ------------------------------------------------------------------------ */

var TABLE_MEMORY_CACHE_ = {};
var REFERENCE_CACHE_KEYS_ = ['crm_settings_v2', 'crm_settings_v3', 'crm_settings_v4', 'crm_settings_v5', 'crm_settings_v6_supabase', 'crm_technicians_v2', 'crm_manager_password_v1'];
var RUNTIME_CACHE_KEYS_ = ['crm_home_summary_v2', 'crm_supabase_bootstrap_v1', 'crm_customer_dashboard_manifest_v1', 'crm_customer_dashboard_manifest_v2'];
for (var runtimeChunkIndex_ = 0; runtimeChunkIndex_ < 30; runtimeChunkIndex_++) {
  RUNTIME_CACHE_KEYS_.push('crm_customer_dashboard_v1_' + runtimeChunkIndex_);
  RUNTIME_CACHE_KEYS_.push('crm_customer_dashboard_v2_' + runtimeChunkIndex_);
}
var DATA_CACHES_CLEARED_THIS_RUN_ = false;
var REFERENCE_CACHES_CLEARED_THIS_RUN_ = false;

function getCachedJson_(key) {
  try {
    var raw = CacheService.getScriptCache().get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function putCachedJson_(key, value, seconds) {
  try {
    CacheService.getScriptCache().put(key, JSON.stringify(value), seconds || 60);
  } catch (e) {
    Logger.log('Cache write skipped: ' + e);
  }
}

function clearRuntimeCaches_(includeReferenceData) {
  TABLE_MEMORY_CACHE_ = {};
  // Settings and technicians almost never change during normal operations.
  // Keeping them warm avoids rereading Settings halfway through a complex save.
  if (includeReferenceData === true) {
    if (typeof SETTINGS_MEMORY_CACHE_ !== 'undefined') SETTINGS_MEMORY_CACHE_ = null;
    if (typeof TECHNICIANS_MEMORY_CACHE_ !== 'undefined') TECHNICIANS_MEMORY_CACHE_ = null;
  }
  var keys = [];
  if (includeReferenceData === true) {
    keys = RUNTIME_CACHE_KEYS_.concat(REFERENCE_CACHE_KEYS_);
    DATA_CACHES_CLEARED_THIS_RUN_ = true;
    REFERENCE_CACHES_CLEARED_THIS_RUN_ = true;
  } else if (!DATA_CACHES_CLEARED_THIS_RUN_) {
    keys = keys.concat(RUNTIME_CACHE_KEYS_);
    DATA_CACHES_CLEARED_THIS_RUN_ = true;
  }
  if (keys.length) {
    try { CacheService.getScriptCache().removeAll(keys); } catch (e) { /* cache is optional */ }
  }
}

/** Cache arrays in small chunks because Apps Script limits each cache value to 100 KB. */
function getCachedArrayChunks_(prefix, manifestKey) {
  var manifest = getCachedJson_(manifestKey);
  if (!manifest || !manifest.parts) return null;
  var result = [];
  for (var i = 0; i < manifest.parts; i++) {
    var part = getCachedJson_(prefix + i);
    if (!part) return null;
    result = result.concat(part);
  }
  return result;
}

function putCachedArrayChunks_(prefix, manifestKey, rows, chunkSize, seconds) {
  chunkSize = chunkSize || 120;
  var parts = Math.ceil((rows || []).length / chunkSize);
  for (var i = 0; i < parts; i++) {
    putCachedJson_(prefix + i, rows.slice(i * chunkSize, (i + 1) * chunkSize), seconds || 300);
  }
  putCachedJson_(manifestKey, { parts: parts }, seconds || 300);
}

/**
 * Stores any international phone number in one canonical +<digits> form.
 * The country code is editable; Bahrain (+973) is only the default fallback for
 * bare 8-digit local numbers entered without a code.
 */
function normalizePhone_(value) {
  var raw = str_(value).trim();
  var hadPlus = raw.charAt(0) === '+';
  var digits = raw.replace(/\D/g, '');
  if (!hadPlus && digits.indexOf('00') === 0) { digits = digits.slice(2); hadPlus = true; }
  if (!digits) throw new Error('Enter a phone number.');
  if (!hadPlus && digits.length === 8) {
    digits = str_(CONFIG.PHONE_COUNTRY_CODE || '973') + digits;
  }
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Enter a valid phone number with its country code (7 to 15 digits).');
  }
  return '+' + digits;
}

function phoneDigitsOnly_(value) {
  var digits = str_(value).replace(/\D/g, '');
  if (digits.indexOf('00') === 0) digits = digits.slice(2);
  return digits;
}

function phoneDigitVariants_(value) {
  var digits = phoneDigitsOnly_(value);
  if (!digits) return [];
  var country = str_(CONFIG.PHONE_COUNTRY_CODE || '973');
  var variants = {};
  function add(v) { v = str_(v).replace(/\D/g, ''); if (v) variants[v] = true; }
  add(digits);
  if (digits.length === 8) add(country + digits);
  if (digits.indexOf(country) === 0 && digits.length > country.length) add(digits.slice(country.length));
  if (digits.indexOf('0') === 0 && digits.length > 8) add(digits.replace(/^0+/, ''));
  return Object.keys(variants);
}

/** Builds the legacy searchable address plus the four structured address fields. */
function customerAddress_(input) {
  input = input || {};
  var parts = {
    building: str_(input.building), road: str_(input.road),
    block: str_(input.block), apartment: str_(input.apartment)
  };
  if (!parts.building && !parts.road && !parts.block && !parts.apartment && str_(input.address)) {
    parts = parseCustomerAddress_(input.address);
  }
  var labels = [
    ['مبنى', parts.building], ['طريق', parts.road],
    ['مجمع', parts.block], ['شقة', parts.apartment]
  ];
  var address = labels.filter(function (x) { return x[1]; })
    .map(function (x) { return x[0] + ' ' + x[1]; }).join('، ');
  return { building: parts.building, road: parts.road, block: parts.block,
    apartment: parts.apartment, address: address || str_(input.address) };
}

function parseCustomerAddress_(value) {
  var s = str_(value);
  function take(pattern) {
    var m = s.match(pattern);
    return m ? str_(m[1]).replace(/[،,]+$/, '') : '';
  }
  return {
    building: take(/(?:مبنى|مبني|building)\s*[:#-]?\s*([^،,]+)/i),
    road: take(/(?:طريق|road)\s*[:#-]?\s*([^،,]+)/i),
    block: take(/(?:مجمع|block)\s*[:#-]?\s*([^،,]+)/i),
    apartment: take(/(?:شقة|شقه|apartment|flat)\s*[:#-]?\s*([^،,]+)/i)
  };
}

// Correct UTF-8 address helpers. They intentionally override the legacy
// definitions above, which may contain mojibake in older project copies.
function customerAddress_(input) {
  input = input || {};
  var parts = {
    building: str_(input.building), road: str_(input.road),
    block: str_(input.block), apartment: str_(input.apartment)
  };
  if (!parts.building && !parts.road && !parts.block && !parts.apartment && str_(input.address)) {
    parts = parseCustomerAddress_(input.address);
  }
  var labels = [
    ['مبنى', parts.building], ['طريق', parts.road],
    ['مجمع', parts.block], ['شقة', parts.apartment]
  ];
  var address = labels.filter(function (x) { return x[1]; })
    .map(function (x) { return x[0] + ' ' + x[1]; }).join('، ');
  return { building: parts.building, road: parts.road, block: parts.block,
    apartment: parts.apartment, address: address || str_(input.address) };
}

function parseCustomerAddress_(value) {
  var s = str_(value);
  function take(pattern) {
    var m = s.match(pattern);
    return m ? str_(m[1]).replace(/[،,]+$/, '') : '';
  }
  return {
    building: take(/(?:مبنى|مبني|building)\s*[:#-]?\s*([^،,]+)/i),
    road: take(/(?:طريق|road)\s*[:#-]?\s*([^،,]+)/i),
    block: take(/(?:مجمع|block)\s*[:#-]?\s*([^،,]+)/i),
    apartment: take(/(?:شقة|شقه|apartment|flat)\s*[:#-]?\s*([^،,]+)/i)
  };
}

// Final clean address parser/formatter used by all customer and appointment
// flows. Kept last on purpose so it overrides any legacy mojibake definitions.
function customerAddress_(input) {
  input = input || {};
  var parts = {
    building: str_(input.building),
    road: str_(input.road),
    block: str_(input.block),
    apartment: str_(input.apartment)
  };
  if (!parts.building && !parts.road && !parts.block && !parts.apartment && str_(input.address)) {
    parts = parseCustomerAddress_(input.address);
  }
  var labels = [
    ['شقة', parts.apartment],
    ['مبنى', parts.building],
    ['طريق', parts.road],
    ['مجمع', parts.block]
  ];
  var address = labels.filter(function (x) { return x[1]; })
    .map(function (x) { return x[0] + ' ' + x[1]; }).join('، ');
  return {
    building: parts.building,
    road: parts.road,
    block: parts.block,
    apartment: parts.apartment,
    address: address || str_(input.address)
  };
}

function parseCustomerAddress_(value) {
  var s = str_(value);
  function take(pattern) {
    var m = s.match(pattern);
    return m ? str_(m[1]).replace(/[،,]+$/, '').trim() : '';
  }
  return {
    building: take(/(?:مبنى|مبني|building)\s*[:#-]?\s*([^،,]+)/i),
    road: take(/(?:طريق|road)\s*[:#-]?\s*([^،,]+)/i),
    block: take(/(?:مجمع|block)\s*[:#-]?\s*([^،,]+)/i),
    apartment: take(/(?:شقة|شقه|apartment|flat|apt)\s*[:#-]?\s*([^،,]+)/i)
  };
}

var CUSTOMER_ADDRESS_SLOTS_ = [
  { key: 'primary', header: 'Address', mapsHeader: 'Google Maps Link', label: 'Primary address' },
  { key: 'secondary', header: 'Secondary Address', mapsHeader: 'Secondary Google Maps Link', label: 'Second address' },
  { key: 'third', header: 'Address 3', mapsHeader: 'Google Maps Link 3', label: 'Third address' },
  { key: 'fourth', header: 'Address 4', mapsHeader: 'Google Maps Link 4', label: 'Fourth address' },
  { key: 'fifth', header: 'Address 5', mapsHeader: 'Google Maps Link 5', label: 'Fifth address' }
];

function normalizeAddressTarget_(value) {
  var s = str_(value).toLowerCase().replace(/\s+/g, '');
  if (['2', 'second', 'secondary', 'address2'].indexOf(s) > -1) return 'secondary';
  if (['3', 'third', 'address3'].indexOf(s) > -1) return 'third';
  if (['4', 'fourth', 'address4'].indexOf(s) > -1) return 'fourth';
  if (['5', 'fifth', 'address5'].indexOf(s) > -1) return 'fifth';
  return 'primary';
}

function addressSlotFor_(target) {
  var key = normalizeAddressTarget_(target);
  for (var i = 0; i < CUSTOMER_ADDRESS_SLOTS_.length; i++) {
    if (CUSTOMER_ADDRESS_SLOTS_[i].key === key) return CUSTOMER_ADDRESS_SLOTS_[i];
  }
  return CUSTOMER_ADDRESS_SLOTS_[0];
}

function customerAddressOptions_(customer) {
  customer = customer || {};
  var area = str_(customer['Area']);
  return CUSTOMER_ADDRESS_SLOTS_.map(function (slot) {
    var address = str_(customer[slot.header]);
    var parsed = slot.key === 'primary'
      ? customerAddress_({
          address: address, building: customer['Building'], road: customer['Road'],
          block: customer['Block'], apartment: customer['Apartment']
        })
      : customerAddress_({ address: address });
    if (!address && slot.key === 'primary') address = parsed.address;
    var storedMaps = str_(customer[slot.mapsHeader]);
    return {
      key: slot.key,
      value: slot.key,
      label: slot.label,
      address: address,
      mapsLink: slot.key === 'primary'
        ? customerMapsLink_(storedMaps, address, area)
        : customerMapsLink_(storedMaps, address, area),
      building: parsed.building,
      road: parsed.road,
      block: parsed.block,
      apartment: parsed.apartment
    };
  });
}

function selectedCustomerAddress_(customer, target) {
  var key = normalizeAddressTarget_(target);
  var options = customerAddressOptions_(customer);
  for (var i = 0; i < options.length; i++) if (options[i].key === key) return options[i];
  return options[0] || { key: 'primary', address: '', mapsLink: '' };
}

/* --------------------------------------------------------------------------
 *  Locking
 *  Three people share this system. Without a lock, two of them can pass the
 *  conflict check at the same instant and double-book the same van.
 * ------------------------------------------------------------------------ */

/**
 * Runs `fn` while holding the script lock, then flushes pending writes before
 * releasing — so the next person's conflict check reads committed data.
 */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  } catch (e) {
    return err_('Someone else is saving right now. Wait a moment and try again.');
  }
  try {
    return fn();
  } finally {
    if (CONFIG.SUPABASE_PRIMARY_DATABASE !== true) {
      try { SpreadsheetApp.flush(); } catch (e) { /* nothing useful to do here */ }
    }
    lock.releaseLock();
  }
}

/* --------------------------------------------------------------------------
 *  IDs
 * ------------------------------------------------------------------------ */

/**
 * Builds the next sequential ID for a sheet, e.g. "APPT-0013".
 * Reads the highest number once, then keeps a durable counter. Subsequent
 * creates inspect only the tail of column A, so a sheet with thousands of
 * historical rows does not get reread for every save. The tail check also
 * notices IDs created by the still-live production deployment.
 * Always call this inside withLock_() so two people cannot claim the same ID.
 *
 * @param {string} prefix     e.g. 'APPT'. Defaults to the sheet's configured prefix.
 * @param {string} sheetName  the sheet whose column A holds the IDs.
 */
function generateUniqueId(prefix, sheetName) {
  return reserveUniqueIds_(prefix, sheetName, 1)[0];
}

/** Reserves a consecutive group of IDs after one short tail read. */
function reserveUniqueIds_(prefix, sheetName, count) {
  if (!sheetName) throw new Error('generateUniqueId needs a sheet name.');
  prefix = prefix || ID_PREFIX[sheetName] || 'ID';
  count = Math.max(1, Math.floor(Number(count) || 1));

  // Once Supabase is primary, IDs are reserved atomically in Postgres. This
  // removes the final interactive read from column A in the backup sheet and
  // prevents two simultaneous users from receiving the same number.
  if (typeof supabasePrimaryEnabledForSheet_ === 'function' && supabasePrimaryEnabledForSheet_(sheetName)) {
    return supabaseReserveIds_(prefix, count);
  }

  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  var propertyKey = 'CRM_LAST_ID_' + String(prefix + '_' + sheetName)
    .toUpperCase().replace(/[^A-Z0-9_]+/g, '_');
  var props = PropertiesService.getScriptProperties();
  var stored = Number(props.getProperty(propertyKey)) || 0;
  var max = stored;
  if (lastRow >= 2) {
    // First use performs the authoritative full scan. After that, checking the
    // latest 100 rows is enough to detect records added by the old deployment
    // or directly at the bottom of the sheet.
    var firstRow = stored > 0 ? Math.max(2, lastRow - 99) : 2;
    var ids = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, 1).getDisplayValues();
    for (var i = 0; i < ids.length; i++) {
      var m = String(ids[i][0]).match(/(\d+)\s*$/);
      if (m) {
        var n = parseInt(m[1], 10);
        if (n > max) max = n;
      }
    }
  }
  var ids = [];
  for (var offset = 1; offset <= count; offset++) {
    ids.push(prefix + '-' + padNum_(max + offset, 4));
  }
  props.setProperty(propertyKey, String(max + count));
  return ids;
}

/** Left-pads a number with zeros: padNum_(7, 4) -> "0007". */
function padNum_(n, width) {
  var s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

/* --------------------------------------------------------------------------
 *  Dates and times
 *
 *  Everything is stored as text: dates as "yyyy-MM-dd", times as "HH:mm".
 *  These normalisers exist because a human might still type a date straight
 *  into the sheet — so we accept real Date values, spreadsheet time numbers
 *  and loose strings, and hand back the canonical text form.
 * ------------------------------------------------------------------------ */

/** True for real JavaScript Date objects. */
function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}

/** Anything date-ish -> "yyyy-MM-dd". Returns '' for blanks. */
function normalizeDate_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (isDate_(v)) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  var s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var d = new Date(s);
  if (!isNaN(d.getTime())) return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd');
  return s; // unparseable: hand it back so the caller can reject it clearly
}

/** Anything time-ish -> "HH:mm". Handles Date values, 0–1 fractions and "9:00 AM". */
function normalizeTime_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (isDate_(v)) return Utilities.formatDate(v, tz_(), 'HH:mm');
  if (typeof v === 'number') {
    var mins = Math.round(v * 24 * 60);
    return minutesToTime_(((mins % 1440) + 1440) % 1440);
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])?\.?[Mm]?\.?$/);
  if (!m) return s;
  var h = parseInt(m[1], 10);
  var mi = parseInt(m[2], 10);
  var ap = m[3] ? m[3].toUpperCase() : '';
  if (ap === 'P' && h < 12) h += 12;
  if (ap === 'A' && h === 12) h = 0;
  if (h > 23 || mi > 59) return s;
  return padNum_(h, 2) + ':' + padNum_(mi, 2);
}

/** True only for a well-formed, real calendar date in "yyyy-MM-dd" form. */
function isValidDateStr_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  var p = String(s).split('-');
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return d.getFullYear() === Number(p[0]) &&
         d.getMonth() === Number(p[1]) - 1 &&
         d.getDate() === Number(p[2]);
}

/** True for a well-formed "HH:mm". */
function isValidTimeStr_(s) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s));
}

/** "09:30" -> 570. Minutes since midnight, which is all the conflict check needs. */
function timeToMinutes_(hhmm) {
  var t = normalizeTime_(hhmm);
  if (!isValidTimeStr_(t)) return NaN;
  var p = t.split(':');
  return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
}

/** 570 -> "09:30". */
function minutesToTime_(mins) {
  mins = Math.max(0, Math.round(mins));
  return padNum_(Math.floor(mins / 60) % 24, 2) + ':' + padNum_(mins % 60, 2);
}

/** Today in the spreadsheet's timezone, as "yyyy-MM-dd". */
function todayStr_() {
  return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
}

/** Right now, as "yyyy-MM-dd HH:mm" — the stamp used in every Created Date. */
function nowStamp_() {
  return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm');
}

/** "2026-07-15" + 3 -> "2026-07-18". Negative numbers go backwards. */
function addDaysStr_(dateStr, days) {
  var p = normalizeDate_(dateStr).split('-');
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  d.setDate(d.getDate() + Number(days || 0));
  return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd');
}

/** "2026-07-15" + 3 months -> "2026-10-15". Rolls month overflow forward. */
function addMonthsStr_(dateStr, months) {
  var p = normalizeDate_(dateStr).split('-');
  if (p.length !== 3 || !p[0]) return '';
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  d.setMonth(d.getMonth() + Number(months || 0));
  return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd');
}

/** Whole days between two date strings (to - from). Negative if `to` is past. */
function daysBetweenStr_(fromStr, toStr) {
  var a = normalizeDate_(fromStr).split('-');
  var b = normalizeDate_(toStr).split('-');
  if (a.length !== 3 || b.length !== 3 || !a[0] || !b[0]) return 0;
  var da = new Date(Number(a[0]), Number(a[1]) - 1, Number(a[2]));
  var db = new Date(Number(b[0]), Number(b[1]) - 1, Number(b[2]));
  return Math.round((db - da) / 86400000);
}

/** Day name for a date string, e.g. "Wednesday". */
function dayNameOf_(dateStr) {
  var p = normalizeDate_(dateStr).split('-');
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return Utilities.formatDate(d, tz_(), 'EEEE');
}

/** 0 (Sunday) .. 6 (Saturday) for a date string. */
function weekdayOf_(dateStr) {
  var p = normalizeDate_(dateStr).split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay();
}

/** First day of the week containing `dateStr`, honouring CONFIG.WEEK_START_DAY. */
function startOfWeekStr_(dateStr) {
  var back = (weekdayOf_(dateStr) - CONFIG.WEEK_START_DAY + 7) % 7;
  return addDaysStr_(dateStr, -back);
}

/* --------------------------------------------------------------------------
 *  Users
 * ------------------------------------------------------------------------ */

/**
 * The email of whoever is using the web app right now.
 * Returns '' if the deployment does not expose it (see the setup guide —
 * the app must be shared with "Anyone with a Google account", not "Anyone").
 */
function activeUserEmailOnly_() {
  var email = '';
  try { email = Session.getActiveUser().getEmail() || ''; } catch (e) { email = ''; }
  return String(email || '').trim().toLowerCase();
}

function currentUserEmail_() {
  var email = activeUserEmailOnly_();
  if (!email) {
    try { email = Session.getEffectiveUser().getEmail() || ''; } catch (e) { email = ''; }
  }
  return String(email || '').trim().toLowerCase();
}

/**
 * A friendly name for the Created By columns.
 * If the Employees list in Settings holds entries like
 *   Mai Youssef <mai@company.com>
 * and the signed-in email matches, we store "Mai Youssef".
 * Otherwise we store the email — never a blank, never a guess.
 */
function currentUserName_() {
  var email = currentUserEmail_();
  if (!email) return 'CRM Web App';
  var people = parseEmployees_(readSettingsColumn_('Employees'));
  for (var i = 0; i < people.length; i++) {
    if (people[i].email && people[i].email.toLowerCase() === email.toLowerCase()) {
      return people[i].name;
    }
  }
  // The web app is open to anyone, so every visitor runs as the deploying
  // account. Stamping that one address on records reads as "الإيصال بتاع
  // السيد" on work nobody there did, so an unmatched sign-in stays anonymous
  // and the real name is picked from the employee list in each form instead.
  return 'CRM Web App';
}

/**
 * Turns "Mai Youssef <mai@company.com>" into { name, email }.
 * A bare name with no angle brackets is kept as a name with no email.
 */
function parseEmployees_(list) {
  return (list || []).map(function (entry) {
    var s = String(entry).trim();
    var m = s.match(/^(.*?)\s*<([^>]+)>\s*$/);
    if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim() };
    if (s.indexOf('@') > -1) return { name: s, email: s };
    return { name: s, email: '' };
  }).filter(function (p) { return p.name; });
}

/* --------------------------------------------------------------------------
 *  Validation
 * ------------------------------------------------------------------------ */

/**
 * Checks that required fields are present.
 * @param {Object} obj    the form payload
 * @param {Array}  fields [['customerId','Customer'], ['serviceType','Service']]
 * @return {string} '' when everything is present, otherwise a user-facing message.
 */
function missingFields_(obj, fields) {
  var missing = [];
  fields.forEach(function (f) {
    var key = f[0], label = f[1];
    var v = obj ? obj[key] : null;
    if (v === undefined || v === null || String(v).trim() === '') missing.push(label);
  });
  if (!missing.length) return '';
  if (missing.length === 1) return missing[0] + ' is required.';
  return 'These fields are required: ' + missing.join(', ') + '.';
}

/**
 * A search box query that is really a phone number, reduced to bare digits.
 * Returns '' when the query is not phone-like. This is what makes a pasted
 * "+973 3969 2404" find a stored "+97339692404" and vice versa.
 */
function phoneQueryDigits_(query) {
  var raw = str_(query).trim();
  if (!raw) return '';
  var stripped = raw.replace(/[\s()+\-.]/g, '');
  if (!/^\d{6,}$/.test(stripped)) return '';
  return phoneDigitsOnly_(stripped);
}

/** True when any of the given stored phone values contains the query digits. */
function phoneFieldsMatch_(values, queryDigits) {
  if (!queryDigits) return false;
  var queryVariants = phoneDigitVariants_(queryDigits);
  for (var i = 0; i < values.length; i++) {
    var storedVariants = phoneDigitVariants_(values[i]);
    for (var s = 0; s < storedVariants.length; s++) {
      for (var q = 0; q < queryVariants.length; q++) {
        if (storedVariants[s] === queryVariants[q]) return true;
        if (storedVariants[s].indexOf(queryVariants[q]) > -1) return true;
        if (queryVariants[q].indexOf(storedVariants[s]) > -1) return true;
      }
    }
  }
  return false;
}

/** Accepts a blank optional link, or an absolute HTTP(S) URL. */
function isHttpUrl_(value) {
  var s = str_(value);
  return !s || /^https?:\/\/[^\s]+$/i.test(s);
}

/** Accepts blank, or one-or-more HTTP(S) URLs (space- or newline-separated). */
function allHttpUrls_(value) {
  var s = str_(value);
  if (!s) return true;
  return s.split(/\s+/).every(function (line) {
    var u = line.trim();
    return !u || /^https?:\/\/[^\s]+$/i.test(u);
  });
}

/** One readable cell can hold one or more Settings services. */
function splitServiceSelection_(value) {
  var source = Array.isArray(value) ? value : str_(value).split(/\s+\+\s+/);
  var seen = {};
  return source.map(str_).filter(function (service) {
    var key = service.toLowerCase();
    if (!service || seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

function normalizeServiceSelection_(value) {
  return splitServiceSelection_(value).join(' + ');
}

function validateServiceSelection_(value, allowedServices) {
  var selected = splitServiceSelection_(value);
  if (!selected.length) return { ok: false, value: '', invalid: [] };
  var invalid = selected.filter(function (service) { return !isAllowed_(service, allowedServices); });
  return { ok: !invalid.length, value: selected.join(' + '), invalid: invalid };
}

/** Trims a value to a string, tolerating null/undefined. */
function str_(v) {
  return (v === null || v === undefined) ? '' : String(v).trim();
}

/** Case-insensitive, whitespace-tolerant equality — how names are matched. */
function sameText_(a, b) {
  return str_(a).toLowerCase() === str_(b).toLowerCase();
}

/** Checks a value against an allowed list, ignoring case. Empty list = allow all. */
function isAllowed_(value, list) {
  if (!list || !list.length) return true;
  return list.some(function (x) { return sameText_(x, value); });
}
