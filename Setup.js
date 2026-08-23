/**
 * ============================================================================
 *  SERVICE CRM — Setup.gs
 * ----------------------------------------------------------------------------
 *  Builds the spreadsheet and fills it with test data.
 *
 *  Safety contract, because this is the one file that can destroy work:
 *
 *    setupSpreadsheet()  — safe to run any number of times. Creates missing
 *                          tabs, writes row 1 headers, applies formats.
 *                          NEVER deletes or overwrites a data row.
 *    setupDummyData()    — safe. Skips any tab that already has data.
 *    resetDemoData()     — DESTRUCTIVE. Wipes data rows, then re-seeds.
 *                          Asks for confirmation when run from the menu.
 * ============================================================================
 */

/** Adds the CRM menu to the spreadsheet. Runs automatically when the file opens. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('CRM')
    .addItem('Set up the spreadsheet', 'setupSpreadsheet')
    .addItem('Add test data', 'setupDummyData')
    .addSeparator()
    .addItem('Rebuild Calendar_View', 'rebuildCalendarView')
    .addItem('Migrate visit statuses (Completed / Not Completed)', 'migrateVisitStatusesToTwoStates')
    .addItem('Renumber all appointment days', 'renumberAllAppointmentDays')
    .addItem('Merge duplicate WhatsApp leads', 'mergeDuplicateLeads')
    .addItem('Number the WhatsApp leads', 'assignLeadNumbers')
    .addItem('Repair lead ↔ customer links', 'repairLeadCustomerSync')
    .addItem('Verify manager dashboard numbers', 'verifyManagerDashboard')
    .addSeparator()
    .addItem('Reset test data (deletes everything)', 'resetDemoData')
    .addToUi();
}

/**
 * Prepares the whole spreadsheet: tabs, headers, formats, widths, frozen rows.
 * Run this once, first. Running it again later is harmless — it repairs the
 * structure without touching your records.
 */
function setupSpreadsheet() {
  clearRuntimeCaches_(true);
  applyRegionalSettings_();
  createRequiredSheets();
  rebuildCalendarView();
  clearRuntimeCaches_(true);
  toast_('Spreadsheet is ready. Next: add test data, or start entering real customers.');
  return ok_('Spreadsheet is ready.');
}


/** Keeps the spreadsheet and Apps Script on Bahrain time. */
function applyRegionalSettings_() {
  try {
    ss_().setSpreadsheetTimeZone(CONFIG.TIME_ZONE || 'Asia/Bahrain');
  } catch (e) {
    Logger.log('Could not set spreadsheet timezone: ' + e);
  }
}

/**
 * Creates every tab the system needs and enforces its structure.
 * Existing tabs are kept and repaired, not replaced.
 */
function createRequiredSheets() {
  var ss = ss_();

  Object.keys(SHEETS).forEach(function (key) {
    var name = SHEETS[key];
    var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    applySheetStructure_(sheet, name);
  });

  // Remove Google's default empty "Sheet1" if it is untouched.
  var leftover = ss.getSheetByName('Sheet1');
  if (leftover && ss.getSheets().length > 1 && leftover.getLastRow() === 0) {
    ss.deleteSheet(leftover);
  }

  repairTechnicianIds_();
  repairAppointmentReportStatuses_();
  ensureSettingsValue_('Appointment Statuses', 'Not Completed');
  ensureSettingsValue_('Visit Statuses', 'Completed');
  ensureSettingsValue_('Visit Statuses', 'Not Completed');
  ['Cash', 'BenefitPay', 'Cheque', 'Card'].forEach(function (method) {
    ensureSettingsValue_('Payment Methods', method);
  });
  ensureManagerPasswordCell_();
  // Repair the free-text columns that inherited the Customer Type dropdown when
  // they were first inserted, so addresses can be saved to them.
  backfillAppointmentDayOrder_();
  clearColumnValidation_(SHEETS.CUSTOMERS, 'Governorate');
  clearColumnValidation_(SHEETS.CUSTOMERS, 'Secondary Address');
  clearColumnValidation_(SHEETS.CUSTOMERS, 'Address 3');
  clearColumnValidation_(SHEETS.CUSTOMERS, 'Address 4');
  clearColumnValidation_(SHEETS.CUSTOMERS, 'Address 5');
  writeSettingsNote_();
  clearRuntimeCaches_(true);
  return ok_('All tabs are in place.');
}

/**
 * Appends one value to a Settings column only if it is missing.
 * Safe and idempotent: it never edits, reorders, or deletes existing values,
 * and it only writes into the target column, so other lists are untouched.
 */
function ensureSettingsValue_(headerName, value) {
  var sheet = ss_().getSheetByName(SHEETS.SETTINGS);
  if (!sheet) return;
  var col = HEADERS[SHEETS.SETTINGS].indexOf(headerName);
  if (col === -1) return;
  var lastRow = sheet.getLastRow();
  var existing = [];
  if (lastRow >= 2) {
    existing = sheet.getRange(2, col + 1, lastRow - 1, 1).getDisplayValues()
      .map(function (r) { return String(r[0] || '').trim(); });
  }
  var wanted = String(value).toLowerCase();
  if (existing.some(function (v) { return v.toLowerCase() === wanted; })) return;
  var lastNonEmpty = 1; // header row
  for (var i = 0; i < existing.length; i++) {
    if (existing[i]) lastNonEmpty = 2 + i;
  }
  sheet.getRange(lastNonEmpty + 1, col + 1).setValue(value);
}

/**
 * Replaces one Settings list column with an exact set of values.
 * Only the data cells of that single column are cleared and rewritten — every
 * other list and all record tabs are untouched. Used to shrink a list (e.g.
 * Visit Statuses down to two) which ensureSettingsValue_ cannot do on its own.
 */
/**
 * Numbers EVERY day that has appointments 1..N — past days included, not just
 * the ones booked since the feature was added.
 *
 * This reads the sheet once and writes the whole Day Order column back in a
 * single call. Updating row by row would take thousands of writes on a real
 * history and hit the script time limit half way through, leaving older days
 * blank — which is exactly the symptom this fixes.
 */
function backfillAppointmentDayOrder_() {
  var sheet = ss_().getSheetByName(SHEETS.APPOINTMENTS);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  var orderCol = HEADERS[SHEETS.APPOINTMENTS].indexOf('Day Order');
  if (orderCol === -1) return 0;

  var rows = readTable_(SHEETS.APPOINTMENTS).rows;
  if (!rows.length) return 0;

  // Group the row positions by day, sorted the way the office reads a day:
  // any existing number first, then start time, then appointment ID.
  var byDate = {};
  rows.forEach(function (r) {
    var d = normalizeDate_(r['Appointment Date']);
    if (!isValidDateStr_(d)) return;
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push({
      row: r._row,
      order: Number(r['Day Order']) || 9999,
      time: normalizeTime_(r['Start Time']) || '99:99',
      id: str_(r['Appointment ID'])
    });
  });

  // Build the full column in memory, preserving whatever is already correct.
  var firstRow = 2;
  var lastRow = sheet.getLastRow();
  var height = lastRow - firstRow + 1;
  if (height < 1) return 0;
  var column = sheet.getRange(firstRow, orderCol + 1, height, 1).getValues();

  var days = 0;
  Object.keys(byDate).forEach(function (d) {
    var list = byDate[d];
    list.sort(function (a, b) {
      if (a.order !== b.order) return a.order - b.order;
      if (a.time !== b.time) return a.time < b.time ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
    list.forEach(function (item, i) {
      column[item.row - firstRow][0] = i + 1;
    });
    days++;
  });

  sheet.getRange(firstRow, orderCol + 1, height, 1).setValues(column);
  clearRuntimeCaches_();
  return days;
}

/** CRM menu entry: renumber every day, old and new, and report the result. */
function renumberAllAppointmentDays() {
  return handle_(function () {
    var days = backfillAppointmentDayOrder_();
    try { rebuildCalendarView(); } catch (e) { Logger.log('Calendar rebuild after renumber failed: ' + e); }
    var msg = 'تم ترقيم ' + days + ' يوم من المواعيد (كل يوم من 1 إلى آخر موعد فيه).';
    toast_(msg);
    return ok_(msg, { days: days });
  });
}

/** Removes any data-validation rule from a whole column, found by header name. */
function clearColumnValidation_(sheetName, headerName) {
  var sheet = ss_().getSheetByName(sheetName);
  if (!sheet) return;
  var col = HEADERS[sheetName].indexOf(headerName);
  if (col === -1) return;
  var rows = sheet.getMaxRows();
  if (rows < 1) return;
  sheet.getRange(1, col + 1, rows, 1).clearDataValidations();
}

function setSettingsColumnValues_(headerName, values) {
  var sheet = ss_().getSheetByName(SHEETS.SETTINGS);
  if (!sheet) return;
  var col = HEADERS[SHEETS.SETTINGS].indexOf(headerName);
  if (col === -1) return;
  var maxRows = sheet.getMaxRows();
  if (maxRows >= 2) sheet.getRange(2, col + 1, maxRows - 1, 1).clearContent();
  if (values && values.length) {
    sheet.getRange(2, col + 1, values.length, 1).setValues(values.map(function (v) { return [v]; }));
  }
}

/**
 * One-time migration to the two-state visit model (Completed / Not Completed).
 *   1. Shrinks the Visit Statuses list to exactly the two states.
 *   2. Makes sure the appointments list can show "Not Completed".
 *   3. Rewrites every past visit report: anything that is not "Completed"
 *      (Postponed, Partially Completed, Customer Not Available, ...) becomes
 *      "Not Completed".
 *   4. Syncs each reported appointment's status to match its report, so the
 *      appointments grid and the visit report never disagree again.
 * Record tabs other than these two are never touched. Safe to run more than
 * once — a second run finds nothing left to change.
 */
function migrateVisitStatusesToTwoStates() {
  return handle_(function () {
    setSettingsColumnValues_('Visit Statuses', ['Completed', 'Not Completed']);
    ensureSettingsValue_('Appointment Statuses', 'Not Completed');
    clearRuntimeCaches_(true);

    var reportSheet = ss_().getSheetByName(SHEETS.VISIT_REPORTS);
    var apptSheet = ss_().getSheetByName(SHEETS.APPOINTMENTS);
    if (!reportSheet || !apptSheet) return err_('Visit report or appointment tab is missing.');

    var reportsChanged = 0, appointmentsChanged = 0;
    var finalByAppt = {};

    var rCount = Math.max(0, reportSheet.getLastRow() - 1);
    if (rCount) {
      var vsCol = colIndex_(SHEETS.VISIT_REPORTS, 'Visit Status');
      var apCol = colIndex_(SHEETS.VISIT_REPORTS, 'Appointment ID');
      var vsRange = reportSheet.getRange(2, vsCol, rCount, 1);
      var vsVals = vsRange.getValues();
      var apVals = reportSheet.getRange(2, apCol, rCount, 1).getValues();
      for (var i = 0; i < vsVals.length; i++) {
        var cur = str_(vsVals[i][0]);
        if (!cur) continue;
        var target = sameText_(cur, 'Completed') ? 'Completed' : 'Not Completed';
        if (!sameText_(cur, target)) { vsVals[i][0] = target; reportsChanged++; }
        var apptId = str_(apVals[i][0]).toLowerCase();
        if (apptId) finalByAppt[apptId] = target; // last report on an appointment wins
      }
      vsRange.setValues(vsVals);
    }

    var aCount = Math.max(0, apptSheet.getLastRow() - 1);
    if (aCount && Object.keys(finalByAppt).length) {
      var aIdCol = colIndex_(SHEETS.APPOINTMENTS, 'Appointment ID');
      var aStCol = colIndex_(SHEETS.APPOINTMENTS, 'Appointment Status');
      var aIds = apptSheet.getRange(2, aIdCol, aCount, 1).getValues();
      var aStRange = apptSheet.getRange(2, aStCol, aCount, 1);
      var aSts = aStRange.getValues();
      for (var j = 0; j < aIds.length; j++) {
        var want = finalByAppt[str_(aIds[j][0]).toLowerCase()];
        if (want && !sameText_(str_(aSts[j][0]), want)) { aSts[j][0] = want; appointmentsChanged++; }
      }
      aStRange.setValues(aSts);
    }

    clearRuntimeCaches_(true);
    var msg = 'Migrated ' + reportsChanged + ' visit report(s) and ' + appointmentsChanged +
      ' appointment(s) to Completed / Not Completed.';
    toast_(msg);
    return ok_(msg, { reportsChanged: reportsChanged, appointmentsChanged: appointmentsChanged });
  });
}

/**
 * Writes headers and applies every format rule for one sheet.
 * Data rows are never touched.
 */
function applySheetStructure_(sheet, name) {
  var headers = HEADERS[name];

  if (sheet.getMaxColumns() < headers.length) {
    var firstNew = sheet.getMaxColumns() + 1;
    var newCount = headers.length - sheet.getMaxColumns();
    sheet.insertColumnsAfter(sheet.getMaxColumns(), newCount);
    // Inserted columns inherit the neighbour's data validation. That let the
    // "Customer Type" dropdown bleed onto new free-text columns (Governorate,
    // Secondary Address) and reject any address typed there. Strip it.
    sheet.getRange(1, firstNew, sheet.getMaxRows(), newCount).clearDataValidations();
  }

  // Row 1: headers.
  sheet.getRange(1, 1, 1, headers.length)
    .setValues([headers])
    .setFontWeight('bold')
    .setBackground('#12181c')
    .setFontColor('#ffffff')
    .setVerticalAlignment('middle');

  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, sheet.getMaxColumns()).setNumberFormat('@'); // headers stay text

  // Plain text columns: the whole column, so rows added later inherit it.
  var maxRows = sheet.getMaxRows();
  (TEXT_COLUMNS[name] || []).forEach(function (header) {
    var c = headers.indexOf(header);
    if (c === -1 || maxRows < 2) return;
    sheet.getRange(2, c + 1, maxRows - 1, 1).setNumberFormat('@');
  });

  // Number columns.
  var numbers = NUMBER_COLUMNS[name] || {};
  Object.keys(numbers).forEach(function (header) {
    var c = headers.indexOf(header);
    if (c === -1 || maxRows < 2) return;
    sheet.getRange(2, c + 1, maxRows - 1, 1).setNumberFormat(numbers[header]);
  });

  // Column widths.
  var widths = COLUMN_WIDTHS[name] || {};
  Object.keys(widths).forEach(function (header) {
    var c = headers.indexOf(header);
    if (c === -1) return;
    sheet.setColumnWidth(c + 1, widths[header]);
  });

  // Trim the spare columns so the tab is not an endless grey field — but only
  // on a fresh sheet. If there are already rows, someone may have parked their
  // own notes out to the right, and this function has no business deleting them.
  if (sheet.getLastRow() <= 1 && sheet.getMaxColumns() > headers.length) {
    sheet.deleteColumns(headers.length + 1, sheet.getMaxColumns() - headers.length);
  }
}

/** Explains, inside the sheet itself, why the Technicians column is a copy. */
function writeSettingsNote_() {
  var sheet = ss_().getSheetByName(SHEETS.SETTINGS);
  if (!sheet) return;
  var col = HEADERS[SHEETS.SETTINGS].indexOf('Technicians/Vehicles') + 1;
  if (col < 1) return;
  sheet.getRange(1, col).setNote(
    'Reference copy only.\n\n' +
    'The app books against the Technicians_Vehicles tab, filtered to Status = Active.\n' +
    'To add or remove a crew, edit that tab — not this column.'
  );
  var empCol = HEADERS[SHEETS.SETTINGS].indexOf('Employees') + 1;
  if (empCol > 0) {
    sheet.getRange(1, empCol).setNote(
      'Write each employee as:  Name <email@company.com>\n\n' +
      'The email is how the app knows who created a record. A bare name still\n' +
      'works, but then Created By falls back to the raw email address.'
    );
  }
  var pwCol = HEADERS[SHEETS.SETTINGS].indexOf('Manager Password') + 1;
  if (pwCol > 0) {
    sheet.getRange(1, pwCol).setNote(
      'The code that opens the Manager tab in the app.\n\n' +
      'One cell only — row 2 of this column. Change it there and it takes\n' +
      'effect on the next attempt. Leave it blank and it falls back to ' +
      DEFAULT_MANAGER_PASSWORD + '.'
    );
  }
}

/* ==========================================================================
 *  TEST DATA
 * ========================================================================== */

/**
 * Fills the system with realistic test data so you can try every screen
 * immediately. Any tab that already has rows is left alone.
 *
 * Dates are generated relative to TODAY, so the calendar always looks alive:
 * some jobs are in the past, three are today, the rest are this week and next.
 */
function setupDummyData() {
  return seedDummyData_(false);
}

/**
 * Deletes every record and re-seeds the test data.
 * There is no undo. Only use this on a demo copy.
 */
function resetDemoData() {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { ui = null; }

  if (ui) {
    var answer = ui.alert(
      'Reset test data',
      'This permanently deletes every customer, appointment, report and follow-up ' +
      'in this spreadsheet, then loads fresh test data.\n\nContinue?',
      ui.ButtonSet.YES_NO
    );
    if (answer !== ui.Button.YES) return ok_('Nothing was changed.');
  }
  return seedDummyData_(true);
}

/**
 * The real seeder.
 * @param {boolean} clearFirst true to wipe data rows before writing.
 */
function seedDummyData_(clearFirst) {
  return handle_(function () {
    createRequiredSheets();

    var dataTabs = [
      SHEETS.CUSTOMERS, SHEETS.APPOINTMENTS, SHEETS.TECHNICIANS,
      SHEETS.VISIT_REPORTS, SHEETS.FOLLOW_UPS, SHEETS.SETTINGS,
      SHEETS.EXPENSES, SHEETS.INVENTORY_ITEMS, SHEETS.INVENTORY_MOVEMENTS,
      SHEETS.TECHNICIAN_STOCK, SHEETS.APPOINTMENT_MATERIALS, SHEETS.CUSTOMER_CALLS
    ];

    if (clearFirst) {
      dataTabs.forEach(clearDataRows_);
    } else {
      var occupied = dataTabs.filter(function (n) { return getSheet_(n).getLastRow() > 1; });
      if (occupied.length) {
        var msg = 'These tabs already have data, so nothing was added: ' + occupied.join(', ') +
                  '. Use CRM > Reset test data if you want to start over.';
        toast_(msg, 10);
        return err_(msg);
      }
    }

    var today = todayStr_();
    var stamp = nowStamp_();
    var by = 'Office Admin';

    seedSettings_();
    seedTechnicians_();
    var customers = seedCustomers_(by, stamp);
    var appointments = seedAppointments_(customers, today, by, stamp);
    seedVisitReports_(appointments, by, stamp);
    seedFollowUps_(customers, appointments, today, by);
    var items = seedInventoryItems_(stamp);
    seedInventoryDemo_(appointments, items, today, by, stamp);
    seedExpenses_(appointments, today, stamp);

    rebuildCalendarView();

    var summary = customers.length + ' customers, 3 technicians, ' + appointments.length +
                  ' appointments, inventory, expenses and visit reports are loaded.';
    toast_(summary, 8);
    return ok_(summary);
  });
}

/** Deletes every row below the header of one tab. */
function clearDataRows_(sheetName) {
  var sheet = getSheet_(sheetName);
  var last = sheet.getLastRow();
  if (last > 1) sheet.deleteRows(2, last - 1);
}

function rowForHeaders_(sheetName, record) {
  return HEADERS[sheetName].map(function (header) {
    return record[header] === undefined || record[header] === null ? '' : record[header];
  });
}

/** The seven dropdown lists. */
function seedSettings_() {
  var lists = {
    'Services': [
      'صراصير أمريكية', 'صراصير ألمانية', 'فئران', 'بعوض', 'نمل',
      'بق السرير', 'عفن', 'السمكة الفضية', 'وزغ', 'سوس', 'أم أربعة وأربعين'
    ],
    'Service Codes': ['ص ك', 'ص م', 'ف', 'ب', 'ن', 'ق', 'ع', 'س', 'ز', 'سو', '44'],
    'Areas': [
      'المنامة', 'المحرق', 'الرفاع', 'مدينة عيسى', 'مدينة حمد',
      'الجفير', 'السيف', 'سار', 'البديع', 'الحد'
    ],
    'Employees': [
      'Mai Youssef <mai@example.com>',
      'Omar Hegazy <omar@example.com>',
      'Nada Farid <nada@example.com>'
    ],
    'Lead Sources': [
      'Facebook Ad', 'Instagram', 'Google Search', 'Referral',
      'Walk-in', 'Phone Call', 'Repeat Customer'
    ],
    'Appointment Statuses': [
      'Scheduled', 'Confirmed', 'In Progress', 'Completed', 'Not Completed', 'Postponed', 'Cancelled', 'No Show'
    ],
    'Payment Statuses': ['Unpaid', 'Partially Paid', 'Paid', 'Invoiced'],
    'Visit Statuses': ['Completed', 'Not Completed'],
    'Not Completed Reasons': DEFAULT_NOT_COMPLETED_REASONS.slice(),
    'Technicians/Vehicles': TECH_SEED_.map(function (t) { return t[0]; }),
    'Expense Categories': [
      'Fuel', 'Vehicle Repair', 'Vehicle Maintenance', 'Parking/Tolls',
      'Tools', 'Pesticides', 'Meals', 'Other'
    ],
    'Inventory Categories': ['Pesticide', 'Equipment', 'Consumable', 'Safety Gear'],
    'Inventory Units': ['Bottle', 'Litre', 'Kilogram', 'Piece', 'Box', 'Can'],
    'Customer Types': ['Potential', 'Interested', 'Customer', 'Not Interested'],
    'Contact Statuses': ['Not Contacted', 'Contacted'],
    'Payment Methods': ['Cash', 'BenefitPay', 'Cheque', 'Card']
  };

  var sheet = getSheet_(SHEETS.SETTINGS);
  var headers = HEADERS[SHEETS.SETTINGS];
  var height = Math.max.apply(null, Object.keys(lists).map(function (k) { return lists[k].length; }));

  var grid = [];
  for (var r = 0; r < height; r++) {
    grid.push(headers.map(function (h) {
      var list = lists[h] || [];
      return list[r] === undefined ? '' : list[r];
    }));
  }
  sheet.getRange(2, 1, height, headers.length).setValues(grid);
}

/** The three bookable crews. Name, Type, Phone, Status, Notes. */
var TECH_SEED_ = [
  ['أحمد علي (سيارة 1)',   'Pest Control Technician', '+973 3600 1101', 'Active', 'فني مكافحة عامة.',              'TECH-0001', 'ahmed.tech@example.com', 'سيارة 1', 'Tech@0001'],
  ['مصطفى حسن (سيارة 2)', 'Pest Control Technician', '+973 3600 2202', 'Active', 'متخصص قوارض ونمل أبيض.',        'TECH-0002', 'mostafa.tech@example.com', 'سيارة 2', 'Tech@0002'],
  ['كريم محمد (دراجة 1)', 'Pest Control Technician', '+973 3600 3303', 'Active', 'للفحص السريع وزيارات المتابعة.', 'TECH-0003', 'karim.tech@example.com', 'دراجة 1', 'Tech@0003']
];

function seedTechnicians_() {
  var rows = TECH_SEED_.map(function (row) { return row.slice(); });
  getSheet_(SHEETS.TECHNICIANS)
    .getRange(2, 1, rows.length, HEADERS[SHEETS.TECHNICIANS].length)
    .setValues(rows);
}

/**
 * Ten customers. Google Maps links are generated from the address rather than
 * faked, so every link in the test data actually opens the right search.
 */
function seedCustomers_(by, stamp) {
  var people = [
    ['محمد عبدالله', '+973 3600 1234', 'الجفير',     'مبنى 120، طريق 2407، مجمع 324، الجفير',       'Facebook Ad',   'مشكلة صراصير متكررة في المطبخ.'],
    ['سارة إبراهيم', '+973 3300 2345', 'المنامة',    'مبنى 55، طريق 1702، مجمع 317، المنامة',        'Referral',      'عميلة محالة من محمد عبدالله.'],
    ['خالد منصور',   '+973 3900 3456', 'المحرق',     'مبنى 18، طريق 1121، مجمع 211، المحرق',         'Google Search', 'الشقة في الطابق الرابع.'],
    ['نور عادل',     '+973 3400 4567', 'السيف',      'برج 8، طريق 2819، مجمع 428، السيف',            'Instagram',     'تفضل الزيارات الصباحية.'],
    ['طارق السيد',   '+973 3700 5678', 'الرفاع',     'فيلا 14، طريق 913، مجمع 909، الرفاع',          'Walk-in',       'يجب إرسال اسم الفني للأمن قبل الوصول.'],
    ['منى حسن',      '+973 3200 6789', 'مدينة عيسى', 'مكتب 3، طريق 1208، مجمع 812، مدينة عيسى',      'Facebook Ad',   'مكتب تجاري وليس منزلاً.'],
    ['عمر شاكر',     '+973 3800 7890', 'سار',        'فيلا 19، طريق 1335، مجمع 513، سار',            'Referral',      ''],
    ['ياسمين فؤاد',  '+973 3500 8901', 'البديع',     'مبنى 7، طريق 555، مجمع 505، البديع',           'Google Search', 'يوجد كلب في المنزل؛ الاتصال قبل الدخول.'],
    ['حسام نبيل',    '+973 3600 9012', 'مدينة حمد',  'منزل 44، طريق 302، مجمع 1203، مدينة حمد',      'Phone Call',    'الدفع نقداً بعد انتهاء الخدمة.'],
    ['رانيا سمير',   '+973 3300 0123', 'الحد',       'مبنى 61، طريق 1507، مجمع 115، الحد',           'Instagram',     'عقد مكافحة دوري كل ثلاثة أشهر.']
  ];

  var rows = [], list = [];
  people.forEach(function (p, i) {
    var id = 'CUST-' + padNum_(i + 1, 4);
    var address = p[3];
    var maps = buildMapsLink_(address);
    rows.push(rowForHeaders_(SHEETS.CUSTOMERS, {
      'Customer ID': id, 'Customer Name': p[0], 'Phone': p[1],
      'Area': p[2], 'Address': address, 'Google Maps Link': maps,
      'Lead Source': p[4], 'Notes': p[5], 'Created By': by,
      'Created Date': stamp, 'Last Updated': stamp
    }));
    list.push({ id: id, name: p[0], phone: p[1], area: p[2] });
  });

  getSheet_(SHEETS.CUSTOMERS)
    .getRange(2, 1, rows.length, HEADERS[SHEETS.CUSTOMERS].length)
    .setValues(rows);
  return list;
}

/**
 * Twelve appointments spread around today, built to exercise every rule:
 *  - past jobs that already have visit reports
 *  - three jobs today, including one In Progress
 *  - future jobs still Scheduled
 *  - one Cancelled job, which must NOT block a new booking in its slot
 */
function seedAppointments_(customers, today, by, stamp) {
  var T1 = TECH_SEED_[0][0], T2 = TECH_SEED_[1][0], T3 = TECH_SEED_[2][0];

  //     cust#, service,                  dayOffset, start,   end,     tech, price, payment,  status
  var plan = [
    [1,  'General Pest Control', -3, '09:00', '10:30', T1, 18.000, 'Paid',   'Completed'],
    [2,  'Cockroach Treatment', -3, '11:30', '12:30', T2, 15.000, 'Paid',   'Completed'],
    [3,  'Rodent Control',       -2, '10:00', '12:00', T1, 25.000, 'Unpaid', 'Completed'],
    [4,  'Bed Bug Treatment',    -1, '09:30', '11:00', T3, 20.000, 'Unpaid', 'No Show'],
    [5,  'Termite Inspection',    0, '09:30', '11:00', T1, 45.000, 'Unpaid', 'In Progress'],
    [6,  'Ant Treatment',         0, '12:00', '13:00', T2, 12.000, 'Unpaid', 'Confirmed'],
    [7,  'General Pest Control',  0, '14:00', '15:00', T3, 15.000, 'Unpaid', 'Scheduled'],
    [8,  'Mosquito Treatment',    1, '10:00', '11:30', T1, 22.000, 'Unpaid', 'Scheduled'],
    [9,  'General Pest Control',  1, '13:00', '14:00', T2, 18.000, 'Unpaid', 'Scheduled'],
    [10, 'Rodent Control',        2, '09:00', '10:30', T3, 25.000, 'Unpaid', 'Scheduled'],
    [1,  'Emergency Call-out',    3, '16:00', '17:00', T1, 30.000, 'Unpaid', 'Scheduled'],
    [2,  'General Pest Control',  5, '11:00', '12:00', T2, 18.000, 'Unpaid', 'Cancelled']
  ];

  var notes = {
    3: 'Customer reports rodent activity behind the kitchen units.',
    5: 'Customer noticed possible termite traces near wooden doors.',
    7: 'Office requests a written pest inspection report.',
    12: 'Customer cancelled — travelling. Wants to rebook later.'
  };

  var rows = [], list = [];
  plan.forEach(function (p, i) {
    var id = 'APPT-' + padNum_(i + 1, 4);
    var c = customers[p[0] - 1];
    var date = addDaysStr_(today, p[2]);
    rows.push(rowForHeaders_(SHEETS.APPOINTMENTS, {
      'Appointment ID': id, 'Customer ID': c.id, 'Customer Name': c.name,
      'Phone': c.phone, 'Service Type': p[1], 'Appointment Date': date,
      'Start Time': p[3], 'End Time': p[4], 'Technician/Vehicle': p[5],
      'Price': p[6], 'Payment Status': p[7], 'Appointment Status': p[8],
      'Notes': notes[i + 1] || '', 'Created By': by, 'Created Date': stamp,
      'Calendar Event ID': '', 'Notification Status': '',
      'Report Status': (p[8] === 'Completed' || p[8] === 'No Show') ? 'Filed' : 'Required',
      'Contract ID': '', 'Visit Type': 'Appointment'
    }));
    list.push({ id: id, customerId: c.id, name: c.name, date: date, status: p[8], technician: p[5] });
  });

  getSheet_(SHEETS.APPOINTMENTS)
    .getRange(2, 1, rows.length, HEADERS[SHEETS.APPOINTMENTS].length)
    .setValues(rows);
  return list;
}

/** Four visit reports, one per past appointment, each telling a different story. */
function seedVisitReports_(appointments, by, stamp) {
  var demoPhoto = 'https://drive.google.com/file/d/EXAMPLE_PHOTO_LINK/view';
  var demoVoice = 'https://drive.google.com/file/d/EXAMPLE_VOICE_NOTE/view';

  //  appt#, visit status,           completed, paid,  notes,                                                        photo, voice
  var plan = [
    [1, 'Completed',             'Yes', 'Yes', 'Applied gel bait in the kitchen and treated entry points. No active nests found.',            demoPhoto, ''],
    [2, 'Completed',             'Yes', 'Yes', 'Treated kitchen and bathroom. Explained the 24-hour safety instructions.',        demoPhoto, demoVoice],
    [3, 'Not Completed',         'No',  'No',  'Rodent entry point found. Additional sealing materials are required for the revisit.', '',       demoVoice],
    [4, 'Not Completed',         'No',  'No',  'Nobody at the flat, phone switched off. Left a note with the doorman.',   '',       '']
  ];

  var rows = [];
  plan.forEach(function (p, i) {
    var a = appointments[p[0] - 1];
    rows.push(rowForHeaders_(SHEETS.VISIT_REPORTS, {
      'Report ID': 'RPT-' + padNum_(i + 1, 4),
      'Appointment ID': a.id,
      'Customer ID': a.customerId,
      'Visit Status': p[1],
      'Service Completed': p[2],
      'Payment Received': p[3],
      'Technician Notes': p[4],
      'Photo/File Link': p[5],
      'Voice Note Link': p[6],
      'Created By': by,
      'Created Date': stamp,
      'Technician ID': (findTechnician_(a.technician) || {}).technicianId || '',
      'Technician Name': a.technician,
      'Collected Amount': p[3] === 'Yes' ? 15.000 : 0,
      'Materials Summary': '',
      'Customer Signature Link': '',
      'Payment Method': p[3] === 'Yes' ? 'Cash' : ''
    }));
  });

  getSheet_(SHEETS.VISIT_REPORTS)
    .getRange(2, 1, rows.length, HEADERS[SHEETS.VISIT_REPORTS].length)
    .setValues(rows);
}

/**
 * Five follow-ups: two already overdue (so the red highlight is visible the
 * moment you open the page), two upcoming, one completed, and one that has no
 * appointment behind it — because the office also chases plain phone calls.
 */
function seedFollowUps_(customers, appointments, today, by) {
  //  cust#, appt# (0 = none), dayOffset, status,      reason,                                 notes
  var plan = [
    [3,  3, -2, 'Pending',   'Job not finished — book the revisit',        'Sealing material arrives Thursday. Call to arrange the revisit.'],
    [4,  4, -1, 'Pending',   'Customer was not available — reschedule the visit', 'Tried twice, phone off. Try the doorman.'],
    [2,  2,  2, 'Pending',   'Confirm the treatment remains effective',  ''],
    [1,  1, 25, 'Pending',   'Routine service check-in',                   'Routine prevention visit is due next month.'],
    [5,  0, -5, 'Completed', 'Quotation follow-up',                        'Customer approved the quote. Job booked.']
  ];

  var rows = [];
  plan.forEach(function (p, i) {
    var c = customers[p[0] - 1];
    var apptId = p[1] ? appointments[p[1] - 1].id : '';
    rows.push([
      'FU-' + padNum_(i + 1, 4), c.id, apptId, c.name, c.phone,
      addDaysStr_(today, p[2]), p[3], p[4], p[5], by
    ]);
  });

  getSheet_(SHEETS.FOLLOW_UPS)
    .getRange(2, 1, rows.length, HEADERS[SHEETS.FOLLOW_UPS].length)
    .setValues(rows);
}


/** Fills the appended Report Status column for existing appointments. */
function repairAppointmentReportStatuses_() {
  var sheet = ss_().getSheetByName(SHEETS.APPOINTMENTS);
  if (!sheet || sheet.getLastRow() < 2) return;
  var reported = {};
  var reportSheet = ss_().getSheetByName(SHEETS.VISIT_REPORTS);
  if (reportSheet && reportSheet.getLastRow() > 1) {
    readTable_(SHEETS.VISIT_REPORTS).rows.forEach(function (r) {
      reported[str_(r['Appointment ID']).toLowerCase()] = true;
    });
  }
  var idCol = colIndex_(SHEETS.APPOINTMENTS, 'Appointment ID');
  var reportCol = colIndex_(SHEETS.APPOINTMENTS, 'Report Status');
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, HEADERS[SHEETS.APPOINTMENTS].length).getValues();
  var changed = false;
  values.forEach(function (row) {
    var id = str_(row[idCol - 1]);
    if (!id) return;
    var wanted = reported[id.toLowerCase()] ? 'Filed' : 'Required';
    if (!str_(row[reportCol - 1])) { row[reportCol - 1] = wanted; changed = true; }
  });
  if (changed) sheet.getRange(2, 1, values.length, HEADERS[SHEETS.APPOINTMENTS].length).setValues(values);
}

/** Adds missing TECH-xxxx IDs to existing technician rows without changing names. */
function repairTechnicianIds_() {
  var sheet = ss_().getSheetByName(SHEETS.TECHNICIANS);
  if (!sheet || sheet.getLastRow() < 2) return;
  var idCol = colIndex_(SHEETS.TECHNICIANS, 'Technician ID');
  var nameCol = colIndex_(SHEETS.TECHNICIANS, 'Name');
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, HEADERS[SHEETS.TECHNICIANS].length).getValues();
  var changed = false;
  values.forEach(function (row, i) {
    if (!str_(row[nameCol - 1])) return;
    if (!str_(row[idCol - 1])) {
      row[idCol - 1] = 'TECH-' + padNum_(i + 1, 4);
      changed = true;
    }
  });
  if (changed) sheet.getRange(2, 1, values.length, HEADERS[SHEETS.TECHNICIANS].length).setValues(values);
}

function seedInventoryItems_(stamp) {
  var plan = [
    ['Cockroach Gel', 'Pesticide', 'Bottle', 24, 6, 'Active', 'Professional gel bait.'],
    ['Residual Spray', 'Pesticide', 'Litre', 40, 10, 'Active', 'General indoor/outdoor treatment.'],
    ['Rodent Bait Blocks', 'Pesticide', 'Box', 18, 5, 'Active', 'Tamper-resistant stations only.'],
    ['Glue Traps', 'Consumable', 'Piece', 80, 20, 'Active', 'Rodent monitoring.'],
    ['Hand Sprayer', 'Equipment', 'Piece', 6, 2, 'Active', 'Returnable equipment.'],
    ['Protective Gloves', 'Safety Gear', 'Box', 12, 3, 'Active', 'Disposable nitrile gloves.']
  ];
  var rows = [], items = [];
  plan.forEach(function (p, i) {
    var id = 'ITEM-' + padNum_(i + 1, 4);
    rows.push([id, p[0], p[1], p[2], p[3], p[4], p[5], p[6], stamp]);
    items.push({ id: id, name: p[0], unit: p[2] });
  });
  getSheet_(SHEETS.INVENTORY_ITEMS).getRange(2, 1, rows.length, HEADERS[SHEETS.INVENTORY_ITEMS].length).setValues(rows);
  return items;
}

function seedInventoryDemo_(appointments, items, today, by, stamp) {
  var tech = findTechnician_(TECH_SEED_[0][0]);
  var appt = appointments[4];
  var allocations = [
    ['ALLOC-0001', appt.id, tech.technicianId, tech.name, items[1].id, items[1].name, 3, 0, 0, 3, items[1].unit, 'Issued', by, stamp, stamp],
    ['ALLOC-0002', appt.id, tech.technicianId, tech.name, items[4].id, items[4].name, 1, 0, 0, 1, items[4].unit, 'Issued', by, stamp, stamp]
  ];
  getSheet_(SHEETS.APPOINTMENT_MATERIALS).getRange(2, 1, allocations.length, HEADERS[SHEETS.APPOINTMENT_MATERIALS].length).setValues(allocations);
  var stock = [
    [tech.technicianId, tech.name, items[1].id, items[1].name, 3, items[1].unit, stamp],
    [tech.technicianId, tech.name, items[4].id, items[4].name, 1, items[4].unit, stamp]
  ];
  getSheet_(SHEETS.TECHNICIAN_STOCK).getRange(2, 1, stock.length, HEADERS[SHEETS.TECHNICIAN_STOCK].length).setValues(stock);
  var moves = [
    ['MOV-0001', today, tech.technicianId, tech.name, appt.id, items[1].id, items[1].name, 'Issued to Technician', 3, items[1].unit, 'Prepared for visit', by, stamp],
    ['MOV-0002', today, tech.technicianId, tech.name, appt.id, items[4].id, items[4].name, 'Issued to Technician', 1, items[4].unit, 'Prepared for visit', by, stamp]
  ];
  getSheet_(SHEETS.INVENTORY_MOVEMENTS).getRange(2, 1, moves.length, HEADERS[SHEETS.INVENTORY_MOVEMENTS].length).setValues(moves);
  // Reflect the issued quantities in office stock.
  updateRow_(SHEETS.INVENTORY_ITEMS, 3, { 'Quantity On Hand': 37 });
  updateRow_(SHEETS.INVENTORY_ITEMS, 6, { 'Quantity On Hand': 5 });
}

function seedExpenses_(appointments, today, stamp) {
  var tech = findTechnician_(TECH_SEED_[0][0]);
  var rows = [
    ['EXP-0001', tech.technicianId, tech.name, today, 'Fuel', 8.500, tech.vehicle, appointments[4].id, 'وقود قبل خط سير الصباح', '', 'Submitted', stamp],
    ['EXP-0002', tech.technicianId, tech.name, addDaysStr_(today, -1), 'Vehicle Maintenance', 22.000, tech.vehicle, '', 'تغيير الزيت والفلتر', '', 'Approved', stamp]
  ];
  getSheet_(SHEETS.EXPENSES).getRange(2, 1, rows.length, HEADERS[SHEETS.EXPENSES].length).setValues(rows);
}

/* ==========================================================================
 *  SMALL HELPERS
 * ========================================================================== */

/**
 * Builds a Google Maps search link from a street address.
 * Also used by addCustomer() when the employee leaves the link field blank.
 */
function buildMapsLink_(address, area) {
  var parts = [str_(address), str_(area), 'Bahrain'].filter(function (part, index, list) {
    return part && list.map(function (item) { return item.toLowerCase(); }).indexOf(part.toLowerCase()) === index;
  });
  if (!str_(address) && !str_(area)) return '';
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(parts.join(', '));
}

/**
 * Keeps a manually pinned Maps/place link, but repairs old generated search
 * links so Google always receives the area and Bahrain as location context.
 */
function customerMapsLink_(storedLink, address, area) {
  var link = str_(storedLink);
  if (!link) return buildMapsLink_(address, area);

  var lower = link.toLowerCase();
  var isGeneratedSearch = lower.indexOf('/maps/search') !== -1 ||
    lower.indexOf('api=1&query=') !== -1;

  return isGeneratedSearch ? buildMapsLink_(address, area) : link;
}

/** Shows a message in the spreadsheet corner. Silently ignored when there is no UI. */
function toast_(message, seconds) {
  try {
    ss_().toast(message, CONFIG.APP_NAME, seconds || 5);
  } catch (e) { /* running from a trigger or the editor — no UI to talk to */ }
}
