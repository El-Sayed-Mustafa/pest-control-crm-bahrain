/**
 * The office's own control panel over the reference lists.
 *
 * Every dropdown in this product is fed by crm_settings, and until now the only
 * way to change one was to edit the database by hand. This exposes the same
 * table as an ordinary screen: add a service, rename an area, retire a payment
 * method, reorder a list so the common answer sits first.
 *
 * WHY SOME VALUES CANNOT BE TOUCHED
 * A handful of literals are not labels, they are logic. "Completed" is compared
 * by the manager dashboard, the KPI queries and the technician portal; renaming
 * it in a dropdown would quietly zero the month's figures instead of failing
 * loudly. Those values can be reordered and joined by new ones, but they cannot
 * be renamed or deleted from here. Everything else is fully editable.
 *
 * The screen is behind the manager code, because this table also holds the
 * manager code itself.
 */

/** Lists the office may edit, in the order the screen shows them. */
var SETTINGS_EDITOR_CATEGORIES_ = [
  { key: 'Services',              ar: 'الخدمات',              en: 'Services',            code: true,
    ar_hint: 'كل خدمة ومعاها اختصارها اللي بيظهر في أرقام المواعيد.', en_hint: 'Each service and the short code used in appointment numbers.' },
  { key: 'Areas',                 ar: 'المناطق',              en: 'Areas' },
  { key: 'Employees',             ar: 'الموظفات',             en: 'Employees',
    ar_hint: 'اكتب الاسم، وممكن تضيف الإيميل بين قوسين زاوية: شادي <shady@example.com>', en_hint: 'Name, optionally with an email in angle brackets.' },
  { key: 'Technicians/Vehicles',  ar: 'الفنيون / المركبات',   en: 'Technicians / vehicles',
    ar_hint: 'دي قائمة الاختيار بس. بيانات الفني نفسه بتتعدل من تاب الفنيين.', en_hint: 'This is the picklist only; a technician record is edited on the Technicians tab.' },
  { key: 'Payment Methods',       ar: 'طرق الدفع',            en: 'Payment methods' },
  { key: 'Lead Sources',          ar: 'مصادر العملاء',        en: 'Lead sources' },
  { key: 'Customer Types',        ar: 'أنواع العملاء',        en: 'Customer types' },
  { key: 'Not Completed Reasons', ar: 'أسباب عدم الإنجاز',    en: 'Reasons not completed',
    ar_hint: 'اللي بيختار منها الفني لما الزيارة متتمّش — ودي اللي بتتعد في لوحة المدير.', en_hint: 'What the crew picks when a visit did not happen; counted on the manager screen.' },
  { key: 'Expense Categories',    ar: 'أنواع المصروفات',      en: 'Expense categories' },
  { key: 'Inventory Categories',  ar: 'أنواع المخزون',        en: 'Inventory categories' },
  { key: 'Inventory Units',       ar: 'وحدات المخزون',        en: 'Inventory units' },
  { key: 'Appointment Statuses',  ar: 'حالات المواعيد',       en: 'Appointment statuses' },
  { key: 'Visit Statuses',        ar: 'نتائج الزيارة',        en: 'Visit results' },
  { key: 'Payment Statuses',      ar: 'حالات الدفع',          en: 'Payment statuses' },
  { key: 'Contact Statuses',      ar: 'حالات التواصل',        en: 'Contact statuses' }
];

/**
 * Values the code itself compares against. Reorderable, but not renameable and
 * not deletable — see the file header for why.
 */
var SETTINGS_PROTECTED_VALUES_ = {
  'Appointment Statuses': ['Scheduled', 'Confirmed', 'In Progress', 'Completed', 'Not Completed', 'Postponed', 'Cancelled', 'No Show'],
  'Visit Statuses': ['Completed', 'Not Completed'],
  'Payment Statuses': ['Unpaid', 'Partially Paid', 'Paid', 'Invoiced'],
  'Contact Statuses': ['Not Contacted', 'Contacted']
};

function settingsEditorCategory_(key) {
  for (var i = 0; i < SETTINGS_EDITOR_CATEGORIES_.length; i++) {
    if (SETTINGS_EDITOR_CATEGORIES_[i].key === str_(key)) return SETTINGS_EDITOR_CATEGORIES_[i];
  }
  return null;
}

function settingsValueProtected_(category, value) {
  var list = SETTINGS_PROTECTED_VALUES_[str_(category)] || [];
  for (var i = 0; i < list.length; i++) {
    if (sameText_(list[i], value)) return true;
  }
  return false;
}

/** Guard shared by every entry point below. */
function settingsEditorDenied_(password) {
  if (CONFIG.SUPABASE_PRIMARY_DATABASE !== true) {
    return err_('تعديل الإعدادات من الشاشة متاح على قاعدة البيانات الجديدة فقط.');
  }
  return managerAccessDenied_(password);
}

/** Every list, with its rows, ready to paint. */
function getSettingsCatalog(input) {
  return handle_(function () {
    input = input || {};
    var denied = settingsEditorDenied_(input.password);
    if (denied) return denied;

    var rows = supabaseSelectAll_('crm_settings', {
      select: 'setting_id,category,value,code,sort_order,active',
      order: 'category.asc,sort_order.asc,setting_id.asc'
    }, 1000);

    var byCategory = {};
    rows.forEach(function (row) {
      var key = str_(row.category);
      if (!byCategory[key]) byCategory[key] = [];
      byCategory[key].push({
        id: Number(row.setting_id),
        value: str_(row.value),
        code: str_(row.code),
        sortOrder: Number(row.sort_order) || 0,
        active: row.active !== false,
        locked: settingsValueProtected_(key, row.value)
      });
    });

    var categories = SETTINGS_EDITOR_CATEGORIES_.map(function (definition) {
      return {
        key: definition.key,
        labelAr: definition.ar, labelEn: definition.en,
        hintAr: str_(definition.ar_hint), hintEn: str_(definition.en_hint),
        hasCode: definition.code === true,
        hasProtected: (SETTINGS_PROTECTED_VALUES_[definition.key] || []).length > 0,
        rows: byCategory[definition.key] || []
      };
    });

    return ok_('', { categories: categories, managerCode: managerPassword_() });
  });
}

/** Adds a value, or renames/enables/disables an existing one. */
function saveSettingValue(input) {
  return handle_(function () {
    input = input || {};
    var denied = settingsEditorDenied_(input.password);
    if (denied) return denied;

    var category = str_(input.category);
    var definition = settingsEditorCategory_(category);
    if (!definition) return err_('هذه القائمة غير قابلة للتعديل من هنا.');

    var value = str_(input.value).trim();
    if (!value) return err_('اكتب القيمة أولاً.');
    if (value.length > 120) return err_('القيمة طويلة جداً.');
    var code = definition.code === true ? str_(input.code).trim() : '';
    var active = input.active !== false;

    var settingId = Number(input.settingId) || 0;
    var existing = supabaseSelect_('crm_settings', {
      select: 'setting_id,category,value,sort_order',
      category: 'eq.' + category
    });

    // The pair (category, value) is unique in the database; catching it here
    // gives the office a sentence instead of a constraint error.
    for (var i = 0; i < existing.length; i++) {
      if (sameText_(existing[i].value, value) && Number(existing[i].setting_id) !== settingId) {
        return err_('القيمة "' + value + '" موجودة بالفعل في نفس القائمة.');
      }
    }

    if (settingId) {
      var current = null;
      existing.forEach(function (row) { if (Number(row.setting_id) === settingId) current = row; });
      if (!current) return err_('لم يتم العثور على هذا السطر.');
      if (settingsValueProtected_(category, current.value)) {
        if (!sameText_(current.value, value)) {
          return err_('"' + str_(current.value) + '" قيمة يعتمد عليها النظام في الحسابات، فلا يمكن تغيير اسمها. تقدر تضيف قيمة جديدة جنبها.');
        }
        // Hiding it removes it from the picklist while the code still compares
        // the literal - the same breakage as a rename, by another route.
        if (active === false) {
          return err_('"' + str_(current.value) + '" قيمة أساسية ولازم تفضل ظاهرة في القائمة.');
        }
      }
      supabaseRequest_('/rest/v1/crm_settings?setting_id=eq.' + settingId, {
        method: 'patch',
        payload: { value: value, code: code || null, active: active, record_updated_at: new Date().toISOString() },
        headers: { Prefer: 'return=minimal' }
      });
    } else {
      var maxOrder = 0;
      existing.forEach(function (row) { maxOrder = Math.max(maxOrder, Number(row.sort_order) || 0); });
      supabaseRequest_('/rest/v1/crm_settings', {
        method: 'post',
        payload: {
          category: category, value: value, code: code || null,
          sort_order: maxOrder + 1, active: active
        },
        headers: { Prefer: 'return=minimal' }
      });
    }

    clearRuntimeCaches_(true);
    return ok_('تم الحفظ.', { category: category });
  });
}

/** Removes a value from a list. Records already using it are untouched. */
function deleteSettingValue(input) {
  return handle_(function () {
    input = input || {};
    var denied = settingsEditorDenied_(input.password);
    if (denied) return denied;

    var settingId = Number(input.settingId) || 0;
    if (!settingId) return err_('اختر السطر المطلوب حذفه.');
    var rows = supabaseSelect_('crm_settings', { select: 'setting_id,category,value', setting_id: 'eq.' + settingId });
    if (!rows.length) return err_('لم يتم العثور على هذا السطر.');
    var row = rows[0];
    if (!settingsEditorCategory_(row.category)) return err_('هذه القائمة غير قابلة للتعديل من هنا.');
    if (settingsValueProtected_(row.category, row.value)) {
      return err_('"' + str_(row.value) + '" قيمة يعتمد عليها النظام في الحسابات، فلا يمكن حذفها.');
    }

    supabaseRequest_('/rest/v1/crm_settings?setting_id=eq.' + settingId, {
      method: 'delete', headers: { Prefer: 'return=minimal' }
    });

    clearRuntimeCaches_(true);
    return ok_('تم الحذف. السجلات القديمة اللي بتستخدم القيمة دي ما اتغيرتش.', { category: str_(row.category) });
  });
}

/** Moves one value up or down inside its own list. */
function moveSettingValue(input) {
  return handle_(function () {
    input = input || {};
    var denied = settingsEditorDenied_(input.password);
    if (denied) return denied;

    var settingId = Number(input.settingId) || 0;
    var step = str_(input.direction) === 'down' ? 1 : -1;
    if (!settingId) return err_('اختر السطر أولاً.');

    var target = supabaseSelect_('crm_settings', { select: 'setting_id,category', setting_id: 'eq.' + settingId });
    if (!target.length) return err_('لم يتم العثور على هذا السطر.');
    var category = str_(target[0].category);
    if (!settingsEditorCategory_(category)) return err_('هذه القائمة غير قابلة للتعديل من هنا.');

    var rows = supabaseSelect_('crm_settings', {
      select: 'setting_id,sort_order', category: 'eq.' + category, order: 'sort_order.asc,setting_id.asc'
    });
    var index = -1;
    rows.forEach(function (row, i) { if (Number(row.setting_id) === settingId) index = i; });
    var swapWith = index + step;
    if (index < 0 || swapWith < 0 || swapWith >= rows.length) return ok_('', { category: category });

    // Rewrite the whole list's order rather than swapping two numbers: imported
    // rows often share a sort_order, and a swap between equals moves nothing.
    var ordered = rows.slice();
    var moved = ordered.splice(index, 1)[0];
    ordered.splice(swapWith, 0, moved);
    ordered.forEach(function (row, i) {
      supabaseRequest_('/rest/v1/crm_settings?setting_id=eq.' + Number(row.setting_id), {
        method: 'patch', payload: { sort_order: i + 1 }, headers: { Prefer: 'return=minimal' }
      });
    });

    clearRuntimeCaches_(true);
    return ok_('', { category: category });
  });
}

/** Changes the code that opens the manager screen. */
function setManagerCode(input) {
  return handle_(function () {
    input = input || {};
    var denied = settingsEditorDenied_(input.password);
    if (denied) return denied;

    var next = str_(input.newCode).trim();
    if (!/^[0-9]{4,12}$/.test(next)) return err_('الكود لازم يكون أرقام فقط، من 4 إلى 12 رقم.');

    var rows = supabaseSelect_('crm_settings', {
      select: 'setting_id', category: 'eq.Manager Password', order: 'sort_order.asc', limit: 1
    });
    if (rows.length) {
      supabaseRequest_('/rest/v1/crm_settings?setting_id=eq.' + Number(rows[0].setting_id), {
        method: 'patch',
        payload: { value: next, active: true, record_updated_at: new Date().toISOString() },
        headers: { Prefer: 'return=minimal' }
      });
    } else {
      supabaseRequest_('/rest/v1/crm_settings', {
        method: 'post',
        payload: { category: 'Manager Password', value: next, sort_order: 1, active: true },
        headers: { Prefer: 'return=minimal' }
      });
    }

    clearRuntimeCaches_(true);
    return ok_('تم تغيير كود المدير.', { code: next });
  });
}
