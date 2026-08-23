/** Technician daily expenses. */
function addTechnicianExpense(sessionToken, input) {
  return handle_(function () {
    input = input || {};
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('انتهت جلسة الدخول. سجل الدخول مرة أخرى.');
    return writeTechnicianExpense_(tech, input);
  });
}

/** Office/testing helper: expense may be recorded for a selected technician. */
function addExpenseFromOffice(input) {
  return handle_(function () {
    input = input || {};
    var tech = findTechnicianById_(input.technicianId);
    if (!tech) return err_('Technician not found.');
    return writeTechnicianExpense_(tech, input);
  });
}

function writeTechnicianExpense_(tech, input) {
  var missing = missingFields_(input, [
    ['expenseDate', 'Date'], ['category', 'Category'], ['amount', 'Amount'],
    ['description', 'Description']
  ]);
  if (missing) return err_(missing);
  var date = normalizeDate_(input.expenseDate);
  if (!isValidDateStr_(date)) return err_('Pick a valid expense date.');
  if (date > todayStr_()) return err_('لا يمكن تسجيل مصروف بتاريخ مستقبلي.');
  var amount = Number(input.amount);
  if (isNaN(amount) || amount <= 0) return err_('Amount must be greater than zero.');
  if (str_(input.description).length < 3) return err_('اكتب وصفاً واضحاً للمصروف.');
  if (!isHttpUrl_(input.receiptLink)) return err_('رابط الإيصال غير صحيح.');
  var categories = readSettingsColumn_('Expense Categories');
  if (categories.length && !isAllowed_(input.category, categories)) return err_('The selected expense category is not in Settings.');

  return withLock_(function () {
    var appointmentId = str_(input.appointmentId);
    if (appointmentId) {
      var appt = findAppointmentRow_(appointmentId);
      if (!appt) return err_('Appointment not found.');
      if (!sameText_(appt['Technician/Vehicle'], tech.name)) return err_('That appointment is assigned to another technician.');
    }
    var id = generateUniqueId(ID_PREFIX[SHEETS.EXPENSES], SHEETS.EXPENSES);
    appendRow_(SHEETS.EXPENSES, {
      'Expense ID': id,
      'Technician ID': tech.technicianId,
      'Technician Name': tech.name,
      'Expense Date': date,
      'Category': str_(input.category),
      'Amount': amount,
      'Vehicle': str_(input.vehicle) || tech.vehicle,
      'Appointment ID': appointmentId,
      'Description': str_(input.description),
      'Receipt Link': str_(input.receiptLink),
      'Status': DEFAULTS.EXPENSE_STATUS,
      'Created Date': nowStamp_()
    });
    return ok_('Expense ' + id + ' submitted.', { expenseId: id });
  });
}

function getExpenses(filters) {
  return handle_(function () {
    filters = filters || {};
    var from = normalizeDate_(filters.dateFrom);
    var to = normalizeDate_(filters.dateTo);
    var techId = str_(filters.technicianId);
    var status = str_(filters.status);
    var list = readTable_(SHEETS.EXPENSES).rows.map(toExpenseDto_).filter(function (e) {
      if (from && e.expenseDate < from) return false;
      if (to && e.expenseDate > to) return false;
      if (techId && !sameText_(e.technicianId, techId)) return false;
      if (status && !sameText_(e.status, status)) return false;
      return true;
    });
    list.sort(function (a, b) { return a.expenseDate < b.expenseDate ? 1 : (a.expenseDate > b.expenseDate ? -1 : 0); });
    var total = list.reduce(function (sum, e) { return sum + e.amount; }, 0);
    return ok_('', { expenses: list, total: total });
  });
}

function getMyExpenses(sessionToken) {
  return handle_(function () {
    var tech = currentTechnician_(sessionToken);
    if (!tech) return err_('Technician account not found.');
    var list = readTable_(SHEETS.EXPENSES).rows
      .filter(function (r) { return sameText_(r['Technician ID'], tech.technicianId); })
      .map(toExpenseDto_)
      .sort(function (a, b) { return a.expenseDate < b.expenseDate ? 1 : -1; });
    return ok_('', list);
  });
}

function updateExpenseStatus(expenseId, status) {
  return handle_(function () {
    if (!isAllowed_(status, EXPENSE_STATUSES)) return err_('Pick a valid expense status.');
    return withLock_(function () {
      var row = findExpenseRow_(expenseId);
      if (!row) return err_('Expense not found.');
      updateRow_(SHEETS.EXPENSES, row._row, { 'Status': str_(status) });
      return ok_('Expense updated.', { expenseId: str_(expenseId), status: str_(status) });
    });
  });
}

function findExpenseRow_(expenseId) {
  var rows = readTable_(SHEETS.EXPENSES).rows;
  for (var i = 0; i < rows.length; i++) if (sameText_(rows[i]['Expense ID'], expenseId)) return rows[i];
  return null;
}
function toExpenseDto_(r) {
  return {
    expenseId: str_(r['Expense ID']), technicianId: str_(r['Technician ID']),
    technicianName: str_(r['Technician Name']), expenseDate: normalizeDate_(r['Expense Date']),
    category: str_(r['Category']), amount: Number(r['Amount']) || 0,
    vehicle: str_(r['Vehicle']), appointmentId: str_(r['Appointment ID']),
    description: str_(r['Description']), receiptLink: str_(r['Receipt Link']),
    status: str_(r['Status']), createdDate: str_(r['Created Date'])
  };
}
