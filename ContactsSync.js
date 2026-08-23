/**
 * Synchronizes paid visits to one dedicated Google Contacts account.
 *
 * The web app only queues jobs. A time trigger created by the contacts owner
 * runs under that owner's authority and writes to that owner's Google Contacts.
 */

var CONTACT_SYNC_ACCOUNT = 'shadyalfa@gmail.com';
var CONTACT_QUEUE_PREFIX = 'PAID_VISIT_CONTACT_';
var CONTACT_SYNC_FUNCTION = 'syncPaidVisitContacts';

/** Queues one paid visit. Re-saving cannot duplicate the job or contact. */
function queuePaidVisitContact_(job) {
  job = job || {};
  var reportId = str_(job.reportId);
  var phone = normalizeContactPhone_(job.phone);
  if (!reportId || !phone) return false;

  var payload = {
    reportId: reportId,
    customerId: str_(job.customerId),
    customerName: str_(job.customerName) || str_(job.customerId),
    phone: phone,
    treatmentDate: normalizeDate_(job.treatmentDate) || todayStr_(),
    serviceType: str_(job.serviceType) || 'Service',
    amountPaid: Number(job.amountPaid) || 0,
    isComplaint: job.isComplaint === true,
    attempts: 0,
    queuedAt: nowStamp_()
  };
  PropertiesService.getScriptProperties().setProperty(
    CONTACT_QUEUE_PREFIX + reportId,
    JSON.stringify(payload)
  );
  return true;
}

/**
 * Run once while signed in as Shadyalfa@gmail.com.
 * It authorizes Contacts and installs a one-minute synchronization trigger.
 */
function setupPaidVisitContactsSync() {
  var effectiveEmail = str_(Session.getEffectiveUser().getEmail()).toLowerCase();
  if (effectiveEmail !== CONTACT_SYNC_ACCOUNT) {
    throw new Error('Open this Apps Script project with ' + CONTACT_SYNC_ACCOUNT + ' and run setupPaidVisitContactsSync again.');
  }

  // Also verifies that the People API and Contacts permission are available.
  People.People.searchContacts({ query: '', readMask: 'names,phoneNumbers,metadata', pageSize: 1 });

  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === CONTACT_SYNC_FUNCTION) ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger(CONTACT_SYNC_FUNCTION).timeBased().everyMinutes(1).create();

  PropertiesService.getScriptProperties().setProperty('CONTACT_SYNC_OWNER', effectiveEmail);
  var result = syncPaidVisitContacts();
  Logger.log(JSON.stringify(result));
  return result;
}

/** Processes queued paid visits under the trigger creator's Contacts account. */
function syncPaidVisitContacts() {
  var effectiveEmail = str_(Session.getEffectiveUser().getEmail()).toLowerCase();
  var configuredOwner = str_(PropertiesService.getScriptProperties().getProperty('CONTACT_SYNC_OWNER')).toLowerCase();
  if (effectiveEmail !== CONTACT_SYNC_ACCOUNT || configuredOwner !== CONTACT_SYNC_ACCOUNT) {
    throw new Error('Contacts sync must run under ' + CONTACT_SYNC_ACCOUNT + '.');
  }

  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var keys = Object.keys(all).filter(function (key) {
    return key.indexOf(CONTACT_QUEUE_PREFIX) === 0;
  }).sort().slice(0, 20);
  var summary = { processed: 0, failed: 0, remaining: Math.max(0, keys.length - 20) };

  // People search recommends one empty query first to refresh its search cache.
  People.People.searchContacts({ query: '', readMask: 'names,phoneNumbers,metadata', pageSize: 1 });

  keys.forEach(function (key) {
    var job;
    try {
      job = JSON.parse(all[key]);
      upsertPaidVisitContact_(job);
      props.deleteProperty(key);
      summary.processed++;
    } catch (error) {
      summary.failed++;
      try {
        job = job || JSON.parse(all[key]);
        job.attempts = Number(job.attempts || 0) + 1;
        job.lastError = String(error && error.message || error).slice(0, 500);
        job.lastAttemptAt = nowStamp_();
        props.setProperty(key, JSON.stringify(job));
      } catch (ignored) {}
      Logger.log('Contact sync failed for ' + key + ': ' + error);
    }
  });

  summary.remaining = Object.keys(props.getProperties()).filter(function (key) {
    return key.indexOf(CONTACT_QUEUE_PREFIX) === 0;
  }).length;
  return summary;
}

function upsertPaidVisitContact_(job) {
  var phone = normalizeContactPhone_(job.phone);
  if (!phone) throw new Error('Customer phone is missing.');

  // A complaint visit is a free follow-up. It must never overwrite the customer's
  // real paid-visit date or amount — it only appends a ⚠️ mark to the end of the
  // contact name so the office can tell a complaint visit happened.
  if (job.isComplaint === true) return markContactComplaint_(job, phone);

  var serviceCode = getServiceCode_(job.serviceType) || str_(job.serviceType);
  var phoneNumbers = contactPhoneNumbers_(phone, job.secondaryPhone);
  var displayName = [
    str_(job.customerName), str_(job.treatmentDate), serviceCode,
    formatContactAmount_(job.amountPaid) + ' BD'
  ].filter(Boolean).join(' | ');
  var biography = [
    'Pest Control CRM - Bahrain',
    'Customer ID: ' + str_(job.customerId),
    'Treatment date: ' + str_(job.treatmentDate),
    'Service: ' + str_(job.serviceType),
    'Paid: ' + formatContactAmount_(job.amountPaid) + ' BD',
    'Report ID: ' + str_(job.reportId)
  ].join('\n');
  var fields = {
    names: [{ givenName: displayName }],
    phoneNumbers: phoneNumbers,
    biographies: [{ value: biography, contentType: 'TEXT_PLAIN' }],
    userDefined: [
      { key: 'CRM Customer ID', value: str_(job.customerId) },
      { key: 'Last treatment date', value: str_(job.treatmentDate) },
      { key: 'Last service', value: str_(job.serviceType) },
      { key: 'Last paid amount BD', value: formatContactAmount_(job.amountPaid) }
    ]
  };

  var existing = findContactByPhone_(phone);
  if (!existing) {
    People.People.createContact(fields, {
      personFields: 'names,phoneNumbers,biographies,userDefined,metadata'
    });
    return 'created';
  }

  var current = People.People.get(existing.resourceName, {
    personFields: 'names,phoneNumbers,biographies,userDefined,metadata'
  });
  current.names = fields.names;
  current.phoneNumbers = fields.phoneNumbers;
  current.biographies = fields.biographies;
  current.userDefined = fields.userDefined;
  People.People.updateContact(current, current.resourceName, {
    updatePersonFields: 'names,phoneNumbers,biographies,userDefined',
    personFields: 'names,phoneNumbers,biographies,userDefined,metadata'
  });
  return 'updated';
}

var COMPLAINT_MARK = '⚠️';

/**
 * Appends the complaint mark to the end of the contact name without touching the
 * treatment date, amount, or any other saved field. A complaint visit is free, so
 * it must not overwrite the customer's last real paid-visit details.
 */
function markContactComplaint_(job, phone) {
  var existing = findContactByPhone_(phone);
  if (!existing) {
    var newName = (str_(job.customerName) || phone) + ' ' + COMPLAINT_MARK;
    People.People.createContact({
      names: [{ givenName: newName }],
      phoneNumbers: [{ value: phone, type: 'mobile' }]
    }, { personFields: 'names,phoneNumbers' });
    return 'created';
  }

  var current = People.People.get(existing.resourceName, {
    personFields: 'names,phoneNumbers,metadata'
  });
  var names = current.names || [];
  var display = names.length ? str_(names[0].displayName || names[0].givenName) : (str_(job.customerName) || phone);
  if (display.indexOf(COMPLAINT_MARK) >= 0) return 'unchanged';

  current.names = [{ givenName: display + ' ' + COMPLAINT_MARK }];
  People.People.updateContact(current, current.resourceName, {
    updatePersonFields: 'names',
    personFields: 'names'
  });
  return 'marked';
}

function findContactByPhone_(phone) {
  var result = People.People.searchContacts({
    query: phone,
    readMask: 'names,phoneNumbers,metadata',
    pageSize: 30
  });
  var target = contactDigits_(phone);
  var matches = result.results || [];
  for (var i = 0; i < matches.length; i++) {
    var person = matches[i].person || {};
    var phones = person.phoneNumbers || [];
    for (var j = 0; j < phones.length; j++) {
      if (contactDigits_(phones[j].value) === target) return person;
    }
  }
  return null;
}

function normalizeContactPhone_(value) {
  var digits = contactDigits_(value);
  if (!digits) return '';
  if (digits.indexOf('00') === 0) digits = digits.slice(2);
  if (digits.length === 8) digits = '973' + digits;
  return '+' + digits;
}

function contactDigits_(value) {
  return str_(value).replace(/\D/g, '');
}

function formatContactAmount_(value) {
  var n = Number(value) || 0;
  // Show whole numbers without decimals (30, not 30.000) and trim trailing
  // zeros on fractional amounts (18.5, not 18.500) to keep contact names short.
  return String(parseFloat(n.toFixed(3)));
}

/**
 * Both of a customer's numbers on one contact. The primary is the mobile; the
 * secondary (when present and different) is added as a second number so the
 * office reaches the same customer from either. Google contacts hold many
 * numbers, so a second contact is never needed.
 */
/** The customer's second phone (blank if none), for the contact sync. */
function customerSecondaryPhone_(customerId) {
  var row = findCustomerRow_(customerId);
  return row ? str_(row['Secondary Phone']) : '';
}

function contactPhoneNumbers_(primary, secondary) {
  var list = [{ value: str_(primary), type: 'mobile' }];
  var second = str_(secondary);
  if (second && digitsOf_(second) !== digitsOf_(primary)) {
    list.push({ value: second, type: 'other' });
  }
  return list;
}
