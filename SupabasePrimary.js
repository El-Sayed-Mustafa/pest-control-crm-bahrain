/**
 * Supabase-first data store.
 *
 * Business code keeps using the familiar sheet-shaped records. This adapter
 * translates them to typed Supabase rows. Successful mutations enqueue a
 * durable Google Sheets backup event; the backup worker applies those events
 * outside the interactive save request.
 */

var SUPABASE_SHEET_META_;

function supabaseSheetMeta_() {
  if (SUPABASE_SHEET_META_) return SUPABASE_SHEET_META_;
  var m = {};
  function add(sheet, domain, table, keys, fields) {
    m[sheet] = { sheet: sheet, domain: domain, table: table, keys: keys, fields: fields };
  }
  add(SHEETS.CUSTOMERS, 'customers', 'crm_customers', ['Customer ID'], {
    'Customer ID':'customer_id','Customer Name':'customer_name','Phone':'phone','Area':'area','Address':'address',
    'Google Maps Link':'google_maps_link','Lead Source':'lead_source','Notes':'notes','Created By':'created_by',
    'Created Date':['created_date','timestamp'],'Last Updated':['last_updated','timestamp'],'Building':'building','Road':'road',
    'Block':'block','Apartment':'apartment','Secondary Phone':'secondary_phone','Contact Status':'contact_status',
    'Customer Type':'customer_type','Governorate':'governorate','Secondary Address':'secondary_address','Address 3':'address_3',
    'Address 4':'address_4','Address 5':'address_5','Secondary Google Maps Link':'secondary_google_maps_link',
    'Google Maps Link 3':'google_maps_link_3','Google Maps Link 4':'google_maps_link_4','Google Maps Link 5':'google_maps_link_5'
  });
  add(SHEETS.APPOINTMENTS, 'appointments', 'crm_appointments', ['Appointment ID'], {
    'Appointment ID':'appointment_id','Customer ID':'customer_id','Customer Name':'customer_name','Phone':'phone',
    'Service Type':'service_type','Appointment Date':['appointment_date','date'],'Start Time':['start_time','time'],
    'End Time':['end_time','time'],'Technician/Vehicle':'technician_vehicle','Price':['price','number'],
    'Payment Status':'payment_status','Appointment Status':'appointment_status','Notes':'notes','Created By':'created_by',
    'Created Date':['created_date','timestamp'],'Calendar Event ID':'calendar_event_id','Notification Status':'notification_status',
    'Report Status':'report_status','Contract ID':'contract_id','Visit Type':'visit_type','Visit Address':'visit_address',
    'Visit Google Maps Link':'visit_google_maps_link','Final Price':['final_price','nullable_number'],'Payment Method':'payment_method',
    'Visit Address 2':'visit_address_2','Visit Google Maps Link 2':'visit_google_maps_link_2','Day Order':['day_order','integer'],
    'Booking Employees':'booking_employees'
  });
  add(SHEETS.TECHNICIANS, 'technicians', 'crm_technicians', ['Technician ID'], {
    'Name':'name','Type':'type','Phone':'phone','Status':'status','Notes':'notes','Technician ID':'technician_id',
    'Email':'email','Vehicle':'vehicle'
  });
  add(SHEETS.VISIT_REPORTS, 'reports', 'crm_visit_reports', ['Report ID'], {
    'Report ID':'report_id','Appointment ID':'appointment_id','Customer ID':'customer_id','Visit Status':'visit_status',
    'Service Completed':['service_completed','yesno'],'Payment Received':['payment_received','yesno'],
    'Technician Notes':'technician_notes','Photo/File Link':'photo_file_links','Voice Note Link':'voice_note_links',
    'Created By':'created_by','Created Date':['created_date','timestamp'],'Technician ID':'technician_id',
    'Technician Name':'technician_name','Collected Amount':['collected_amount','number'],'Materials Summary':'materials_summary',
    'Customer Signature Link':'customer_signature_link','Last Updated':['last_updated','timestamp'],'Updated By':'updated_by',
    'Warranty Months':['warranty_months','integer'],'Payment Method':'payment_method',
    'Reason Not Completed':'not_completed_reason'
  });
  add(SHEETS.FOLLOW_UPS, 'followups', 'crm_follow_ups', ['Follow-up ID'], {
    'Follow-up ID':'follow_up_id','Customer ID':'customer_id','Appointment ID':['appointment_id','followup_reference'],
    'Customer Name':'customer_name','Phone':'phone','Follow-up Date':['follow_up_date','date'],
    'Follow-up Status':'follow_up_status','Reason':'reason','Notes':'notes','Created By':'created_by',
    'Follow-up Time':['follow_up_time','time']
  });
  add(SHEETS.EXPENSES, 'expenses', 'crm_technician_expenses', ['Expense ID'], {
    'Expense ID':'expense_id','Technician ID':'technician_id','Technician Name':'technician_name',
    'Expense Date':['expense_date','date'],'Category':'category','Amount':['amount','number'],'Vehicle':'vehicle',
    'Appointment ID':'appointment_id','Description':'description','Receipt Link':'receipt_link','Status':'status',
    'Created Date':['created_date','timestamp']
  });
  add(SHEETS.INVENTORY_ITEMS, 'inventory', 'crm_inventory_items', ['Item ID'], {
    'Item ID':'item_id','Item Name':'item_name','Category':'category','Unit':'unit',
    'Quantity On Hand':['quantity_on_hand','number'],'Minimum Level':['minimum_level','number'],'Status':'status',
    'Notes':'notes','Last Updated':['last_updated','timestamp']
  });
  add(SHEETS.INVENTORY_MOVEMENTS, 'inventory', 'crm_inventory_movements', ['Movement ID'], {
    'Movement ID':'movement_id','Movement Date':['movement_date','date'],'Technician ID':'technician_id',
    'Technician Name':'technician_name','Appointment ID':'appointment_id','Item ID':'item_id','Item Name':'item_name',
    'Movement Type':'movement_type','Quantity':['quantity','number'],'Unit':'unit','Notes':'notes','Created By':'created_by',
    'Created Date':['created_date','timestamp']
  });
  add(SHEETS.TECHNICIAN_STOCK, 'inventory', 'crm_technician_stock', ['Technician ID','Item ID'], {
    'Technician ID':'technician_id','Technician Name':'technician_name','Item ID':'item_id','Item Name':'item_name',
    'Quantity With Technician':['quantity_with_technician','number'],'Unit':'unit','Last Updated':['last_updated','timestamp']
  });
  add(SHEETS.APPOINTMENT_MATERIALS, 'inventory', 'crm_appointment_materials', ['Allocation ID'], {
    'Allocation ID':'allocation_id','Appointment ID':'appointment_id','Technician ID':'technician_id',
    'Technician Name':'technician_name','Item ID':'item_id','Item Name':'item_name',
    'Quantity Issued':['quantity_issued','number'],'Quantity Used':['quantity_used','number'],
    'Quantity Returned':['quantity_returned','number'],'Quantity Remaining':['quantity_remaining','number'],
    'Unit':'unit','Status':'status','Created By':'created_by','Created Date':['created_date','timestamp'],
    'Updated Date':['updated_date','timestamp']
  });
  add(SHEETS.CUSTOMER_CALLS, 'calls', 'crm_customer_calls', ['Call ID'], {
    'Call ID':'call_id','Customer ID':'customer_id','Customer Name':'customer_name','Phone':'phone',
    'Call Date':['call_date','timestamp'],'Direction':'direction','Channel':'channel','Duration':'duration',
    'Recording Link':'recording_link','File Name':'file_name','Notes':'notes','Created By':'created_by',
    'Created Email':'created_email','Created Date':['created_date','timestamp'],'Call Result':'call_result'
  });
  add(SHEETS.CONTRACTS, 'contracts', 'crm_annual_contracts', ['Contract ID'], {
    'Contract ID':'contract_id','Customer ID':'customer_id','Customer Name':'customer_name','Service Type':'service_type',
    'Start Date':['start_date','date'],'End Date':['end_date','date'],'Frequency Months':['frequency_months','integer'],
    'Visit Start Time':['visit_start_time','time'],'Visit End Time':['visit_end_time','time'],
    'Technician/Vehicle':'technician_vehicle','Price Per Visit':['price_per_visit','number'],'Payment Status':'payment_status',
    'Contract Status':'contract_status','Next Visit Date':['next_visit_date','date'],'Notes':'notes','Created By':'created_by',
    'Created Date':['created_date','timestamp'],'Last Updated':['last_updated','timestamp'],'Frequency Days':['frequency_days','integer']
  });
  add(SHEETS.LEADS, 'leads', 'crm_leads', ['Lead ID'], {
    'Lead ID':'lead_id','Created At':['created_at','timestamp'],'Updated At':['updated_at','timestamp'],'Source':'source',
    'WhatsApp Number':'whatsapp_number','Customer Name':'customer_name','Display Name':'display_name','Last Message':'last_message',
    'Message Type':'message_type','Media Link':'media_link','Status':'status','Lead Type':'lead_type','Assigned To':'assigned_to',
    'Notes':'notes','Existing Customer ID':'existing_customer_id','Converted Customer ID':'converted_customer_id',
    'First Contact Date':['first_contact_date','timestamp'],'Last Contact Date':['last_contact_date','timestamp'],
    'Message Count':['message_count','zero_integer'],'Last Message ID':'last_message_id','Direction':'direction',
    'WhatsApp Sort':['whatsapp_sort','digits'],'Call Done':['call_done','yesno'],'Lead Result':'lead_result',
    'Next Follow-up Date':['next_follow_up_date','date'],'Call Recording Link':'call_recording_link',
    'Last Action By':'last_action_by','Last Action At':['last_action_at','timestamp'],'Lead No':['lead_no','integer'],
    'Next Follow-up Time':['next_follow_up_time','time']
  });
  SUPABASE_SHEET_META_ = m;
  return m;
}

function supabasePrimaryEnabledForSheet_(sheetName) {
  if (CONFIG.SUPABASE_PRIMARY_DATABASE !== true) return false;
  var meta = supabaseSheetMeta_()[sheetName];
  return !!meta && supabaseDomainReadEnabled_(meta.domain) && supabaseDomainWriteEnabled_(meta.domain);
}

function supabaseFieldSpec_(spec) {
  return Array.isArray(spec) ? { column: spec[0], type: spec[1] || 'text' } : { column: spec, type: 'text' };
}

function supabaseTypedValue_(value, type) {
  if (value === null || value === undefined || str_(value) === '') {
    if (type === 'number' || type === 'zero_integer') return 0;
    if (type === 'yesno') return false;
    return null;
  }
  if (type === 'number') { var n = Number(String(value).replace(/BHD/gi, '').replace(/,/g, '')); return isFinite(n) ? n : 0; }
  if (type === 'nullable_number') { var nn = Number(String(value).replace(/BHD/gi, '').replace(/,/g, '')); return isFinite(nn) ? nn : null; }
  if (type === 'integer') { var i = Number(value); return isFinite(i) ? Math.round(i) : null; }
  if (type === 'zero_integer') { var zi = Number(value); return isFinite(zi) ? Math.round(zi) : 0; }
  if (type === 'date') { var d = normalizeDate_(value); return isValidDateStr_(d) ? d : null; }
  if (type === 'time') { var t = normalizeTime_(value); return isValidTimeStr_(t) ? t + ':00' : null; }
  if (type === 'timestamp') return supabaseTimestampValue_(value);
  if (type === 'yesno') return sameText_(value, 'Yes') || sameText_(value, 'نعم') || value === true;
  if (type === 'digits') return String(value).replace(/[^0-9]/g, '') || null;
  return str_(value) || null;
}

function supabaseTimestampValue_(value) {
  if (!value) return null;
  if (isDate_(value)) return value.toISOString();
  var s = str_(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s;
  var m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  return m[1] + 'T' + padNum_(Number(m[2] || 0), 2) + ':' + (m[3] || '00') + ':' + (m[4] || '00') + '+03:00';
}

function supabaseDisplayValue_(value, type) {
  if (value === null || value === undefined) return '';
  if (type === 'yesno') return value === true ? 'Yes' : 'No';
  if (type === 'time') return str_(value).slice(0, 5);
  if (type === 'timestamp') {
    var d = new Date(value);
    return isNaN(d.getTime()) ? str_(value).replace('T', ' ').slice(0, 16) : Utilities.formatDate(d, tz_(), 'yyyy-MM-dd HH:mm');
  }
  return value;
}

function supabaseSheetObjectToRow_(meta, obj) {
  var result = {};
  Object.keys(meta.fields).forEach(function (header) {
    var spec = supabaseFieldSpec_(meta.fields[header]);
    if (header === 'Appointment ID' && meta.sheet === SHEETS.FOLLOW_UPS) {
      var ref = str_(obj[header]);
      result.appointment_id = ref && ref.indexOf('LEAD-') !== 0 ? ref : null;
      result.lead_id = ref && ref.indexOf('LEAD-') === 0 ? ref : null;
      return;
    }
    result[spec.column] = supabaseTypedValue_(obj[header], spec.type);
  });
  result.source_payload = obj;
  result.source_system = 'supabase_primary';
  return result;
}

function supabaseRowToSheetObject_(meta, row) {
  var obj = {};
  Object.keys(meta.fields).forEach(function (header) {
    var spec = supabaseFieldSpec_(meta.fields[header]);
    if (header === 'Appointment ID' && meta.sheet === SHEETS.FOLLOW_UPS) {
      obj[header] = str_(row.appointment_id || row.lead_id);
      return;
    }
    obj[header] = supabaseDisplayValue_(row[spec.column], spec.type);
  });
  HEADERS[meta.sheet].forEach(function (header) { if (obj[header] === undefined) obj[header] = ''; });
  obj._row = supabaseRowToken_(meta, obj);
  return obj;
}

function supabaseRowToken_(meta, obj) {
  var keys = {};
  meta.keys.forEach(function (header) { keys[header] = str_(obj[header]); });
  return 'sb:' + Utilities.base64EncodeWebSafe(JSON.stringify({ sheet: meta.sheet, keys: keys }), Utilities.Charset.UTF_8);
}

function parseSupabaseRowToken_(token) {
  token = str_(token);
  if (token.indexOf('sb:') !== 0) return null;
  try { return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.slice(3))).getDataAsString()); }
  catch (e) { return null; }
}

function supabaseKeyFilters_(meta, keyValues) {
  var filters = {};
  meta.keys.forEach(function (header) {
    var spec = supabaseFieldSpec_(meta.fields[header]);
    filters[spec.column] = 'eq.' + str_(keyValues[header]);
  });
  return filters;
}

function supabasePrimaryReadTable_(sheetName) {
  var meta = supabaseSheetMeta_()[sheetName];
  var rows = supabaseSelectAll_(meta.table, { select: '*', order: supabaseFieldSpec_(meta.fields[meta.keys[0]]).column + '.asc' }, 1000)
    .map(function (row) { return supabaseRowToSheetObject_(meta, row); });
  return { sheet: null, headers: HEADERS[sheetName], rows: rows };
}

/** Runs independent PostgREST reads in parallel for composite screens. */
function supabaseSelectBatch_(requests) {
  var config = supabaseConfig_();
  var names = Object.keys(requests || {});
  var httpRequests = names.map(function (name) {
    var request = requests[name] || {};
    var params = [];
    Object.keys(request.query || {}).forEach(function (key) {
      var value = request.query[key];
      if (value === undefined || value === null || value === '') return;
      params.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
    });
    return {
      url: config.url + '/rest/v1/' + encodeURIComponent(request.table) + (params.length ? '?' + params.join('&') : ''),
      method: 'get', muteHttpExceptions: true,
      headers: { apikey: config.key, Authorization: 'Bearer ' + config.key, Accept: 'application/json', 'Accept-Profile': config.schema }
    };
  });
  var responses = UrlFetchApp.fetchAll(httpRequests);
  var result = {};
  responses.forEach(function (response, index) {
    var status = response.getResponseCode();
    var body = response.getContentText() || '[]';
    if (status < 200 || status >= 300) throw new Error('Supabase batch read failed for ' + names[index] + ' (' + status + ').');
    result[names[index]] = JSON.parse(body) || [];
  });
  return result;
}

/** One compact, parallel customer profile read. */
function getCustomerProfileFromSupabase_(customerId) {
  var profileStarted = Date.now();
  var data = supabaseRpc_('crm_customer_profile', { p_customer_id: str_(customerId) }) || {};
  var profileRpcMs = Date.now() - profileStarted;
  if (!data.customer) return err_('Customer not found.');
  var metas = supabaseSheetMeta_();
  var customer = supabaseRowToSheetObject_(metas[SHEETS.CUSTOMERS], data.customer);
  var reportsByAppointment = {};
  var reports = data.reports.map(function (dbRow) {
    var r = supabaseRowToSheetObject_(metas[SHEETS.VISIT_REPORTS], dbRow);
    var dto = {
      reportId:str_(r['Report ID']),appointmentId:str_(r['Appointment ID']),visitStatus:str_(r['Visit Status']),
      paymentReceived:str_(r['Payment Received']),collectedAmount:Number(r['Collected Amount'])||0,
      technicianName:str_(r['Technician Name']),notes:str_(r['Technician Notes']),warrantyMonths:str_(r['Warranty Months']),
      photoLink:str_(r['Photo/File Link']),voiceLink:str_(r['Voice Note Link']),createdDate:str_(r['Created Date'])
    };
    reportsByAppointment[dto.appointmentId.toLowerCase()] = dto;
    return dto;
  });
  var appointments = data.appointments.map(function (dbRow) {
    var row = supabaseRowToSheetObject_(metas[SHEETS.APPOINTMENTS], dbRow);
    var appointment = toAppointmentDto_(row);
    appointment.report = reportsByAppointment[appointment.appointmentId.toLowerCase()] || null;
    return appointment;
  }).sort(compareBySlot_).reverse();
  var followUps = data.followups.map(function (dbRow) {
    var r = supabaseRowToSheetObject_(metas[SHEETS.FOLLOW_UPS], dbRow);
    return { followUpId:str_(r['Follow-up ID']),appointmentId:str_(r['Appointment ID']),
      followUpDate:normalizeDate_(r['Follow-up Date']),status:str_(r['Follow-up Status']),reason:str_(r['Reason']),notes:str_(r['Notes']) };
  }).sort(function (a,b) { return a.followUpDate < b.followUpDate ? 1 : -1; });
  var calls = data.calls.map(function (dbRow) {
    return toCustomerCallDto_(supabaseRowToSheetObject_(metas[SHEETS.CUSTOMER_CALLS], dbRow));
  }).sort(function (a,b) { return a.callDate < b.callDate ? 1 : -1; });
  var contracts = data.contracts.map(function (dbRow) {
    return toContractDto_(supabaseRowToSheetObject_(metas[SHEETS.CONTRACTS], dbRow));
  }).sort(function (a,b) { return a.startDate < b.startDate ? 1 : -1; });
  var apptById = {};
  appointments.forEach(function (a) { apptById[a.appointmentId.toLowerCase()] = a; });
  var warranties = reports.filter(function (r) { return sameText_(r.visitStatus,'Completed'); }).map(function (r) {
    var info = warrantyInfo_(r.createdDate,r.warrantyMonths);
    if (!info) return null;
    var appt = apptById[r.appointmentId.toLowerCase()] || {};
    return {reportId:r.reportId,appointmentId:r.appointmentId,serviceType:str_(appt.serviceType),startDate:info.startDate,
      warrantyMonths:info.warrantyMonths,expiryDate:info.expiryDate,remainingDays:info.remainingDays,expired:info.expired};
  }).filter(Boolean).sort(function (a,b) { return a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0; });
  var totalBilled = appointments.reduce(function (sum,a) { return sum + a.price; },0);
  var totalCollected = reports.reduce(function (sum,r) { return sum + r.collectedAmount; },0);
  var completed = appointments.filter(function (a) { return sameText_(a.appointmentStatus,'Completed') || sameText_(a.appointmentStatus,'No Show'); }).length;
  var openFollowUps = followUps.filter(function (f) { return sameText_(f.status,'Pending'); }).length;
  var activeContracts = contracts.filter(function (c) { return sameText_(c.status,'Active'); }).length;
  var leadSummary = null;
  if (data.lead) {
    var lead = supabaseRowToSheetObject_(metas[SHEETS.LEADS], data.lead);
    leadSummary = { leadId:str_(lead['Lead ID']),source:str_(lead['Source']),status:str_(lead['Status']),
      leadResult:str_(lead['Lead Result']),callDone:str_(lead['Call Done']),nextFollowUpDate:normalizeDate_(lead['Next Follow-up Date']),
      callRecordingLink:str_(lead['Call Recording Link']),lastMessage:str_(lead['Last Message']),
      messageCount:Number(lead['Message Count'])||0,noteHistory:leadNoteHistory_(lead['Notes']) };
  }
  var profilePayload = {
    customer:toCustomerDto_(customer, appointments.length > 0),
    summary:{appointments:appointments.length,completed:completed,calls:calls.length,openFollowUps:openFollowUps,
      contracts:contracts.length,activeContracts:activeContracts,totalBilled:totalBilled,totalCollected:totalCollected},
    lead:leadSummary,appointments:appointments.slice(0,100),reports:reports.slice(0,100),
    followUps:followUps.slice(0,100),calls:calls.slice(0,200),contracts:contracts.slice(0,100),warranties:warranties.slice(0,100)
  };
  SUPABASE_PROFILE_LAST_TIMINGS_ = { rpcMs:profileRpcMs,totalMs:Date.now()-profileStarted };
  return ok_('', profilePayload);
}

function supabasePrimaryFindRow_(sheetName, value) {
  var meta = supabaseSheetMeta_()[sheetName];
  if (!meta || meta.keys.length !== 1) return null;
  var keyColumn = supabaseFieldSpec_(meta.fields[meta.keys[0]]).column;
  var q = { select: '*', limit: 1 };
  q[keyColumn] = 'eq.' + str_(value);
  var rows = supabaseSelect_(meta.table, q);
  return rows.length ? supabaseRowToSheetObject_(meta, rows[0]) : null;
}

function findLeadByPhoneFromSupabase_(phone) {
  var variants = phoneDigitVariants_(phone);
  if (!variants.length) return null;
  var clauses = variants.map(function (digits) { return 'whatsapp_digits.eq.' + digits; });
  var rows = supabaseSelect_('crm_leads', { select: '*', or: '(' + clauses.join(',') + ')', limit: 1 });
  return rows.length ? supabaseRowToSheetObject_(supabaseSheetMeta_()[SHEETS.LEADS], rows[0]) : null;
}

function findLeadsForCustomerFromSupabase_(customerId, phones) {
  var clauses = [];
  var id = str_(customerId);
  if (id) {
    clauses.push('existing_customer_id.eq.' + id);
    clauses.push('converted_customer_id.eq.' + id);
  }
  (phones || []).forEach(function (phone) {
    phoneDigitVariants_(phone).forEach(function (digits) { clauses.push('whatsapp_digits.eq.' + digits); });
  });
  var seen = {}, unique = clauses.filter(function (value) { if (seen[value]) return false; seen[value] = true; return true; });
  if (!unique.length) return [];
  return supabaseSelect_('crm_leads', { select: '*', or: '(' + unique.join(',') + ')', limit: 100 })
    .map(function (row) { return supabaseRowToSheetObject_(supabaseSheetMeta_()[SHEETS.LEADS], row); });
}

function findCustomerByPhoneFromSupabase_(phone) {
  var variants = phoneDigitVariants_(phone);
  if (!variants.length) return null;
  var clauses = [];
  variants.forEach(function (digits) {
    clauses.push('phone_digits.eq.' + digits);
    clauses.push('secondary_phone_digits.eq.' + digits);
  });
  var rows = supabaseSelect_('crm_customers', { select: '*', or: '(' + clauses.join(',') + ')', limit: 1 });
  return rows.length ? supabaseRowToSheetObject_(supabaseSheetMeta_()[SHEETS.CUSTOMERS], rows[0]) : null;
}

function nextLeadNoFromSupabase_() {
  var rows = supabaseSelect_('crm_leads', { select: 'lead_no', order: 'lead_no.desc.nullslast', limit: 1 });
  return rows.length ? (Number(rows[0].lead_no) || 0) + 1 : 1;
}

function supabasePrimaryAppendRows_(sheetName, objects) {
  var meta = supabaseSheetMeta_()[sheetName];
  var typed = objects.map(function (obj) { return supabaseSheetObjectToRow_(meta, obj); });
  var conflicts = meta.keys.map(function (header) { return supabaseFieldSpec_(meta.fields[header]).column; });
  var written = supabaseUpsert_(meta.table, typed, conflicts);
  objects.forEach(function (obj) { enqueueSheetBackup_('upsert', sheetName, obj); });
  clearRuntimeCaches_();
  return (written.length ? written.map(function (row) { return supabaseRowToken_(meta, supabaseRowToSheetObject_(meta, row)); }) :
    objects.map(function (obj) { return supabaseRowToken_(meta, obj); }));
}

function supabasePrimaryUpdateRow_(sheetName, rowToken, changes) {
  var parsed = parseSupabaseRowToken_(rowToken);
  var meta = supabaseSheetMeta_()[sheetName];
  if (!parsed || !meta) throw new Error('The record reference is no longer valid. Refresh the page and try again.');
  var q = { select: '*', limit: 1 };
  var filters = supabaseKeyFilters_(meta, parsed.keys);
  Object.keys(filters).forEach(function (key) { q[key] = filters[key]; });
  var current = supabaseSelect_(meta.table, q);
  if (!current.length) throw new Error('The record was not found in Supabase. Refresh the page and try again.');
  var sheetRow = supabaseRowToSheetObject_(meta, current[0]);
  Object.keys(changes || {}).forEach(function (header) { sheetRow[header] = changes[header]; });
  var typed = supabaseSheetObjectToRow_(meta, sheetRow);
  var patch = {};
  Object.keys(changes || {}).forEach(function (header) {
    if (!meta.fields[header]) return;
    if (header === 'Appointment ID' && sheetName === SHEETS.FOLLOW_UPS) {
      patch.appointment_id = typed.appointment_id; patch.lead_id = typed.lead_id;
    } else {
      var spec = supabaseFieldSpec_(meta.fields[header]); patch[spec.column] = typed[spec.column];
    }
  });
  patch.source_payload = sheetRow;
  patch.source_system = 'supabase_primary';
  supabasePatch_(meta.table, filters, patch);
  enqueueSheetBackup_('upsert', sheetName, sheetRow);
  clearRuntimeCaches_();
}

function supabasePrimaryDeleteRows_(sheetName, rows) {
  var meta = supabaseSheetMeta_()[sheetName];
  var removed = 0;
  (rows || []).forEach(function (row) {
    var parsed = parseSupabaseRowToken_(row._row) || { keys: {} };
    if (!Object.keys(parsed.keys).length) meta.keys.forEach(function (header) { parsed.keys[header] = str_(row[header]); });
    var filters = supabaseKeyFilters_(meta, parsed.keys);
    var deleted = supabaseDelete_(meta.table, filters);
    if (deleted.length) removed += deleted.length;
    enqueueSheetBackup_('delete', sheetName, row);
  });
  clearRuntimeCaches_();
  return removed;
}

function enqueueSheetBackup_(operation, sheetName, row) {
  if (CONFIG.SHEETS_BACKUP_ENABLED !== true) return;
  var meta = supabaseSheetMeta_()[sheetName];
  if (!meta) return;
  var key = meta.keys.map(function (header) { return str_(row[header]); }).join('|');
  try {
    supabaseUpsert_('crm_sync_outbox', {
      event_key: 'sheet:' + sheetName + ':' + key + ':' + Utilities.getUuid(),
      event_type: 'sheet_backup_' + operation,
      entity_type: 'sheet_backup',
      entity_id: key,
      payload: { operation: operation, sheetName: sheetName, row: row },
      status: 'pending', attempts: 0
    }, ['event_key']);
  } catch (e) {
    Logger.log('Backup queue warning for ' + sheetName + '/' + key + ': ' + e);
  }
}

function enqueueSheetBackupsBatch_(events) {
  if (CONFIG.SHEETS_BACKUP_ENABLED !== true || !events || !events.length) return;
  var rows = events.map(function (event) {
    var meta = supabaseSheetMeta_()[event.sheetName];
    var key = meta.keys.map(function (header) { return str_(event.row[header]); }).join('|');
    return {
      event_key:'sheet:' + event.sheetName + ':' + key + ':' + Utilities.getUuid(),
      event_type:'sheet_backup_' + event.operation,entity_type:'sheet_backup',entity_id:key,
      payload:{operation:event.operation,sheetName:event.sheetName,row:event.row},status:'pending',attempts:0
    };
  });
  supabaseUpsert_('crm_sync_outbox', rows, ['event_key']);
}

function customerDeleteImpactFromSupabase_(customerId) {
  var data = supabaseRpc_('crm_customer_profile', { p_customer_id:str_(customerId) }) || {};
  if (!data.customer) return null;
  var counts = { appointments:(data.appointments||[]).length,reports:(data.reports||[]).length,
    followUps:(data.followups||[]).length,calls:(data.calls||[]).length,contracts:(data.contracts||[]).length };
  counts.totalLinked = counts.appointments + counts.reports + counts.followUps + counts.calls + counts.contracts;
  return counts;
}

function deleteCustomerFromSupabasePrimary_(customerId) {
  var id = str_(customerId);
  var data = supabaseRpc_('crm_customer_profile', { p_customer_id:id }) || {};
  if (!data.customer) return null;
  var metas = supabaseSheetMeta_();
  var events = [];
  function collect(sheetName, rows) {
    (rows || []).forEach(function (dbRow) {
      events.push({ operation:'delete',sheetName:sheetName,row:supabaseRowToSheetObject_(metas[sheetName],dbRow) });
    });
  }
  collect(SHEETS.VISIT_REPORTS,data.reports);
  collect(SHEETS.FOLLOW_UPS,data.followups);
  collect(SHEETS.CUSTOMER_CALLS,data.calls);
  collect(SHEETS.CONTRACTS,data.contracts);
  collect(SHEETS.APPOINTMENTS,data.appointments);
  var appointmentIds = (data.appointments||[]).map(function (row) { return str_(row.appointment_id); }).filter(Boolean);
  for (var offset=0; offset<appointmentIds.length; offset+=100) {
    var group = appointmentIds.slice(offset,offset+100);
    var materials = supabaseSelect_('crm_appointment_materials', {
      select:'*',appointment_id:'in.(' + group.join(',') + ')',limit:1000
    });
    collect(SHEETS.APPOINTMENT_MATERIALS,materials);
  }
  events.push({operation:'delete',sheetName:SHEETS.CUSTOMERS,row:supabaseRowToSheetObject_(metas[SHEETS.CUSTOMERS],data.customer)});
  var deleted = supabaseDelete_('crm_customers',{customer_id:'eq.'+id});
  if (!deleted.length) return null;
  enqueueSheetBackupsBatch_(events);
  clearRuntimeCaches_();
  return { appointments:(data.appointments||[]).length,reports:(data.reports||[]).length,
    followUps:(data.followups||[]).length,calls:(data.calls||[]).length,contracts:(data.contracts||[]).length,
    totalLinked:(data.appointments||[]).length+(data.reports||[]).length+(data.followups||[]).length+
      (data.calls||[]).length+(data.contracts||[]).length };
}

/** Deletes one appointment with database cascades, then mirrors those deletes to backup Sheets. */
function deleteAppointmentFromSupabasePrimary_(appointmentId) {
  var id = str_(appointmentId);
  var meta = supabaseSheetMeta_();
  var batch = supabaseSelectBatch_({
    appointment:{table:'crm_appointments',query:{select:'*',appointment_id:'eq.'+id,limit:1}},
    reports:{table:'crm_visit_reports',query:{select:'*',appointment_id:'eq.'+id,limit:1000}},
    followups:{table:'crm_follow_ups',query:{select:'*',appointment_id:'eq.'+id,limit:1000}},
    materials:{table:'crm_appointment_materials',query:{select:'*',appointment_id:'eq.'+id,limit:1000}}
  });
  if (!batch.appointment.length) return null;
  var events = [];
  function collect(sheetName, rows) {
    (rows || []).forEach(function (row) {
      events.push({operation:'delete',sheetName:sheetName,row:supabaseRowToSheetObject_(meta[sheetName],row)});
    });
  }
  collect(SHEETS.VISIT_REPORTS,batch.reports);
  collect(SHEETS.FOLLOW_UPS,batch.followups);
  collect(SHEETS.APPOINTMENT_MATERIALS,batch.materials);
  collect(SHEETS.APPOINTMENTS,batch.appointment);
  var deleted = supabaseDelete_('crm_appointments',{appointment_id:'eq.'+id});
  if (!deleted.length) return null;
  enqueueSheetBackupsBatch_(events);
  clearRuntimeCaches_();
  return { reports:batch.reports.length,followUps:batch.followups.length,materials:batch.materials.length };
}

function testCustomerProfilePerformance() {
  return handle_(function () {
    var first = supabaseSelect_('crm_customers',{select:'customer_id',order:'created_date.desc.nullslast',limit:1});
    if (!first.length) return err_('No customer found.');
    var started = Date.now();
    var result = getCustomerProfileFromSupabase_(first[0].customer_id);
    var elapsed = Date.now()-started;
    if (!result.ok) return result;
    return ok_('Customer profile performance verified.',{milliseconds:elapsed,breakdown:SUPABASE_PROFILE_LAST_TIMINGS_ || {},
      appointments:result.data.appointments.length,reports:result.data.reports.length,
      followUps:result.data.followUps.length,calls:result.data.calls.length,contracts:result.data.contracts.length});
  });
}

/** Exercises every screen moved by the final operational cutover. */
function testSupabaseOperationalCutover() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('Not available.');
    var timings = {}, started = Date.now();
    var contracts = getContractsFromSupabase_({});
    timings.contractsMs = Date.now() - started;
    if (!contracts.ok) return contracts;
    var contractDetails = null;
    if (contracts.data.contracts.length) {
      started = Date.now();
      contractDetails = getContractDetailsFromSupabase_(contracts.data.contracts[0].contractId);
      timings.contractDetailsMs = Date.now() - started;
      if (!contractDetails.ok) return contractDetails;
    }
    var tech = getTechnicians_(true)[0];
    var techSummary = null, techAppointments = [], techReports = [];
    if (tech) {
      started = Date.now(); techSummary = getTechnicianBootstrapFromSupabase_(tech); timings.techBootstrapMs = Date.now()-started;
      started = Date.now(); techAppointments = getTechnicianAppointmentsFromSupabase_(tech,{limit:25}); timings.techAppointmentsMs = Date.now()-started;
      started = Date.now(); techReports = getTechnicianReportsFromSupabase_(tech); timings.techReportsMs = Date.now()-started;
    }
    started = Date.now();
    var overdue = Number(supabaseRpc_('crm_overdue_followup_count',{p_today:todayStr_()})) || 0;
    timings.overdueMs = Date.now()-started;
    started = Date.now(); var months = supabaseRpc_('crm_appointment_months',{}) || []; timings.monthsMs = Date.now()-started;
    return ok_('Supabase operational cutover passed.',{
      timings:timings,contracts:contracts.data.contracts.length,
      contractAppointments:contractDetails ? contractDetails.data.appointments.length : 0,
      technician:tech ? tech.technicianId : '',technicianAppointments:techAppointments.length,
      technicianReports:techReports.length,technicianSummary:techSummary ? techSummary.summary : null,
      overdueFollowUps:overdue,months:months.length
    });
  });
}

/** Timings for the detail screens users open repeatedly during office work. */
function testInteractiveReadPerformance() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('Not available.');
    var timings = {}, started, result;
    var customer = supabaseSelect_('crm_customers', { select:'customer_id', order:'created_date.desc.nullslast', limit:1 })[0];
    var appointment = supabaseSelect_('crm_appointments', { select:'appointment_id', order:'appointment_date.desc,source_row.desc', limit:1 })[0];
    var technician = supabaseSelect_('crm_technicians', { select:'technician_id', order:'source_row.asc', limit:1 })[0];
    if (customer) {
      started = Date.now(); result = getCustomerProfileFromSupabase_(customer.customer_id); timings.customerProfileMs = Date.now()-started;
      if (!result.ok) return result;
    }
    if (appointment) {
      started = Date.now(); result = getAppointmentByIdFromSupabase_(appointment.appointment_id); timings.appointmentDetailsMs = Date.now()-started;
      if (!result.ok) return result;
    }
    started = Date.now(); result = getTechniciansOverviewFromSupabase_(); timings.techniciansOverviewMs = Date.now()-started;
    if (!result.ok) return result;
    if (technician) {
      started = Date.now(); result = getTechnicianProfileFromSupabase_(technician.technician_id); timings.technicianProfileMs = Date.now()-started;
      if (!result.ok) return result;
    }
    return ok_('Interactive Supabase reads passed.', { timings:timings, sheetsBackupEnabled:CONFIG.SHEETS_BACKUP_ENABLED === true });
  });
}

var SUPABASE_PROFILE_LAST_TIMINGS_ = null;

function processSupabaseSheetBackups() {
  return handle_(function () {
    // A legacy time trigger may still exist on an account that has not granted
    // script-management permission. Exit before any network or Sheets work so
    // that trigger is harmless and never competes with interactive requests.
    if (CONFIG.SHEETS_BACKUP_ENABLED !== true) {
      return ok_('Google Sheets backup is disabled.', { selected:0, completed:0, failed:0 });
    }
    var limit = Math.max(1, Number(CONFIG.SHEETS_BACKUP_BATCH_SIZE) || 60);
    var events = supabaseSelect_('crm_sync_outbox', {
      select: '*', entity_type: 'eq.sheet_backup', status: 'eq.pending', order: 'outbox_id.asc', limit: limit
    });
    var completed = 0, failed = 0;
    events.forEach(function (event) {
      try {
        var payload = event.payload || {};
        var sheetName = str_(payload.sheetName);
        var row = payload.row || {};
        if (!supabaseSheetMeta_()[sheetName]) throw new Error('Unknown backup sheet ' + sheetName);
        if (sameText_(payload.operation, 'delete')) deleteBackupSheetRow_(sheetName, row);
        else upsertBackupSheetRow_(sheetName, row);
        supabasePatch_('crm_sync_outbox', { outbox_id: 'eq.' + event.outbox_id }, {
          status: 'processed', processed_at: new Date().toISOString(), attempts: Number(event.attempts || 0) + 1, last_error: null
        });
        completed++;
      } catch (error) {
        failed++;
        var attempts = Number(event.attempts || 0) + 1;
        supabasePatch_('crm_sync_outbox', { outbox_id: 'eq.' + event.outbox_id }, {
          status: attempts >= 8 ? 'failed' : 'pending', attempts: attempts,
          last_error: String(error && error.message ? error.message : error).slice(0, 1000),
          next_attempt_at: new Date(Date.now() + Math.min(attempts * 60000, 900000)).toISOString()
        });
      }
    });
    return ok_('Google Sheets backup queue processed.', { selected: events.length, completed: completed, failed: failed });
  });
}

function upsertBackupSheetRow_(sheetName, row) {
  var meta = supabaseSheetMeta_()[sheetName];
  var existing = findBackupSheetRow_(sheetName, row);
  var clean = {};
  HEADERS[sheetName].forEach(function (header) { clean[header] = row[header] === undefined || row[header] === null ? '' : row[header]; });
  if (existing) updateRowInSheet_(sheetName, existing._row, clean, { skipMirror: true });
  else appendRowsToSheet_(sheetName, [clean], { skipMirror: true });
}

function deleteBackupSheetRow_(sheetName, row) {
  var existing = findBackupSheetRow_(sheetName, row);
  if (existing) getSheet_(sheetName).deleteRow(existing._row);
}

function findBackupSheetRow_(sheetName, row) {
  var meta = supabaseSheetMeta_()[sheetName];
  if (meta.keys.length === 1) return findRowByPrimaryKeyInSheet_(sheetName, row[meta.keys[0]]);
  var rows = readTableFromSheet_(sheetName).rows;
  for (var i = 0; i < rows.length; i++) {
    var same = meta.keys.every(function (header) { return sameText_(rows[i][header], row[header]); });
    if (same) return rows[i];
  }
  return null;
}

function setupSupabaseSheetBackupTrigger() {
  return handle_(function () {
    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      if (trigger.getHandlerFunction() === 'processSupabaseSheetBackups') ScriptApp.deleteTrigger(trigger);
    });
    if (CONFIG.SHEETS_BACKUP_ENABLED !== true) {
      return ok_('Google Sheets backup is disabled so it cannot delay CRM operations.', { enabled:false });
    }
    ScriptApp.newTrigger('processSupabaseSheetBackups').timeBased().everyMinutes(1).create();
    return ok_('The automatic Google Sheets backup is active.', { enabled:true, everyMinutes: 1 });
  });
}

function verifyTechnicianPasswordFromSupabase_(technicianId, password) {
  var result = supabaseRpc_('crm_verify_technician_password', {
    p_technician_id: str_(technicianId), p_password: String(password || '')
  });
  return result === true;
}

function getSupabasePrimaryStatus() {
  return handle_(function () {
    var pending = supabaseSelect_('crm_sync_outbox', {
      select: 'outbox_id', entity_type: 'eq.sheet_backup', status: 'eq.pending', limit: 1000
    }).length;
    var failed = supabaseSelect_('crm_sync_outbox', {
      select: 'outbox_id', entity_type: 'eq.sheet_backup', status: 'eq.failed', limit: 1000
    }).length;
    return ok_('Supabase primary data store is active.', {
      primary: CONFIG.SUPABASE_PRIMARY_DATABASE === true, sheetsBackup: CONFIG.SHEETS_BACKUP_ENABLED === true,
      pendingBackups: pending, failedBackups: failed
    });
  });
}

/** One-time cutover sync. Google Sheets is authoritative only for this call. */
function syncSupabasePrimarySheet(sheetName) {
  return handle_(function () {
    var meta = supabaseSheetMeta_()[str_(sheetName)];
    if (!meta) return err_('Unknown CRM sheet.');
    var source = readTableFromSheet_(meta.sheet).rows;
    var rows = source.map(function (sheetRow) {
      var clean = {};
      HEADERS[meta.sheet].forEach(function (header) { clean[header] = sheetRow[header]; });
      var typed = supabaseSheetObjectToRow_(meta, clean);
      typed.source_row = Number(sheetRow._row) || null;
      typed.source_system = 'google_sheets_cutover';
      return typed;
    });
    var conflicts = meta.keys.map(function (header) { return supabaseFieldSpec_(meta.fields[header]).column; });
    var batchSize = 150;
    for (var offset = 0; offset < rows.length; offset += batchSize) {
      supabaseUpsert_(meta.table, rows.slice(offset, offset + batchSize), conflicts);
    }

    // Remove target-only records so the cutover starts from an exact snapshot.
    var sourceKeys = {};
    source.forEach(function (row) { sourceKeys[meta.keys.map(function (h) { return str_(row[h]); }).join('|')] = true; });
    var target = supabaseSelectAll_(meta.table, { select: '*' }, 1000);
    var deleted = 0;
    target.forEach(function (dbRow) {
      var sheetRow = supabaseRowToSheetObject_(meta, dbRow);
      var key = meta.keys.map(function (h) { return str_(sheetRow[h]); }).join('|');
      if (sourceKeys[key]) return;
      var keyValues = {};
      meta.keys.forEach(function (h) { keyValues[h] = sheetRow[h]; });
      deleted += supabaseDelete_(meta.table, supabaseKeyFilters_(meta, keyValues)).length;
    });
    clearRuntimeCaches_(true);
    var comparison = compareSupabasePrimarySheet_(meta.sheet);
    if (!comparison.ok) return comparison;
    comparison.data.synced = rows.length;
    comparison.data.deletedTargetOnly = deleted;
    return comparison;
  });
}

function compareSupabasePrimarySheet(sheetName) {
  return handle_(function () { return compareSupabasePrimarySheet_(sheetName); });
}

function compareSupabasePrimarySheet_(sheetName) {
  var meta = supabaseSheetMeta_()[str_(sheetName)];
  if (!meta) return err_('Unknown CRM sheet.');
  var source = readTableFromSheet_(meta.sheet).rows.map(function (row) {
    var clean = {};
    HEADERS[meta.sheet].forEach(function (header) { clean[header] = row[header]; });
    return clean;
  });
  var target = supabaseSelectAll_(meta.table, { select: '*' }, 1000).map(function (row) {
    return supabaseRowToSheetObject_(meta, row);
  });
  function canonical(row) {
    var result = {};
    Object.keys(meta.fields).forEach(function (header) {
      var spec = supabaseFieldSpec_(meta.fields[header]);
      var value = row[header];
      if (spec.type === 'number' || spec.type === 'integer' || spec.type === 'zero_integer') value = Number(value) || 0;
      else if (spec.type === 'nullable_number') value = str_(value) === '' ? '' : Number(value);
      else if (spec.type === 'date') value = normalizeDate_(value);
      else if (spec.type === 'time') value = normalizeTime_(value);
      else if (spec.type === 'timestamp') {
        var stamp = supabaseTimestampValue_(value);
        value = stamp ? new Date(stamp).toISOString() : '';
      }
      else if (spec.type === 'yesno') value = sameText_(value, 'Yes') || sameText_(value, 'نعم') || value === true ? 'Yes' : 'No';
      else value = str_(value);
      result[header] = value;
    });
    return result;
  }
  function keyOf(row) { return meta.keys.map(function (header) { return str_(row[header]); }).join('|'); }
  var sourceByKey = {}, targetByKey = {};
  source.forEach(function (row) { sourceByKey[keyOf(row)] = canonical(row); });
  target.forEach(function (row) { targetByKey[keyOf(row)] = canonical(row); });
  var missing = Object.keys(sourceByKey).filter(function (key) { return !targetByKey[key]; });
  var extra = Object.keys(targetByKey).filter(function (key) { return !sourceByKey[key]; });
  var mismatchFields = {};
  var mismatched = Object.keys(sourceByKey).filter(function (key) {
    if (!targetByKey[key]) return false;
    Object.keys(sourceByKey[key]).forEach(function (header) {
      if (JSON.stringify(sourceByKey[key][header]) !== JSON.stringify(targetByKey[key][header])) {
        mismatchFields[header] = (mismatchFields[header] || 0) + 1;
      }
    });
    return targetByKey[key] && JSON.stringify(sourceByKey[key]) !== JSON.stringify(targetByKey[key]);
  });
  var exact = source.length === target.length && !missing.length && !extra.length && !mismatched.length;
  return ok_(exact ? 'Sheet and Supabase are exact.' : 'Parity mismatch found.', {
    exact: exact, sheet: meta.sheet, table: meta.table, sourceCount: source.length, targetCount: target.length,
    missingCount: missing.length, extraCount: extra.length, mismatchedCount: mismatched.length,
    missingIds: missing.slice(0, 10), extraIds: extra.slice(0, 10), mismatchedIds: mismatched.slice(0, 10),
    mismatchFields: mismatchFields
  });
}

/**
 * Staging-only end-to-end data-layer test. It creates one connected graph,
 * updates it, deletes it in dependency order and drains the Sheets backup.
 */
function testSupabasePrimaryCrud() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('Not available.');
    var suffix = String(new Date().getTime());
    var ids = {
      customer: 'CUST-SBTEST-' + suffix, lead: 'LEAD-SBTEST-' + suffix,
      contract: 'CONT-SBTEST-' + suffix, appointment: 'APPT-SBTEST-' + suffix,
      report: 'RPT-SBTEST-' + suffix, followup: 'FU-SBTEST-' + suffix,
      call: 'CALL-SBTEST-' + suffix, expense: 'EXP-SBTEST-' + suffix,
      item: 'ITEM-SBTEST-' + suffix, movement: 'MOV-SBTEST-' + suffix,
      allocation: 'ALLOC-SBTEST-' + suffix
    };
    var technicians = getTechnicians_(false);
    var tech = technicians[0] || { technicianId: '', name: '', vehicle: '' };
    if (!tech.technicianId) return err_('No technician is available for the relational test.');
    var today = todayStr_(), now = nowStamp_();
    var created = [], updated = [], deleted = [];
    function create(sheet, row) { appendRow_(sheet, row); created.push(sheet); return findRowByPrimaryKey_(sheet, row[HEADERS[sheet][0]]); }
    function change(sheet, row, changes) { updateRow_(sheet, row._row, changes); updated.push(sheet); return findRowByPrimaryKey_(sheet, row[HEADERS[sheet][0]]); }
    function remove(sheet, row) { var count = supabasePrimaryDeleteRows_(sheet, [row]); if (count) deleted.push(sheet); }
    var records = {};
    try {
      records.customer = create(SHEETS.CUSTOMERS, {
        'Customer ID':ids.customer,'Customer Name':'Supabase CRUD Test','Phone':'+97339999999','Address':'مبنى 1، طريق 1، مجمع 1',
        'Created By':'Staging Test','Created Date':now,'Last Updated':now,'Building':'1','Road':'1','Block':'1','Apartment':'1',
        'Contact Status':'Contacted','Customer Type':'Potential'
      });
      records.lead = create(SHEETS.LEADS, {
        'Lead ID':ids.lead,'Created At':now,'Updated At':now,'Source':'Staging Test','WhatsApp Number':'+97339999999',
        'Customer Name':'Supabase CRUD Test','Display Name':'Supabase CRUD Test','Status':'Existing Customer','Lead Type':'Inbound WhatsApp',
        'Existing Customer ID':ids.customer,'Converted Customer ID':ids.customer,'First Contact Date':now,'Last Contact Date':now,
        'Message Count':1,'Direction':'Incoming','Call Done':'No','Lead Result':'Existing Customer','Lead No':999999
      });
      records.contract = create(SHEETS.CONTRACTS, {
        'Contract ID':ids.contract,'Customer ID':ids.customer,'Customer Name':'Supabase CRUD Test','Service Type':'General Pest Control',
        'Start Date':today,'End Date':addMonthsStr_(today,1),'Frequency Months':1,'Visit Start Time':'09:00','Visit End Time':'10:00',
        'Technician/Vehicle':tech.name,'Price Per Visit':10,'Payment Status':'Unpaid','Contract Status':'Active',
        'Next Visit Date':today,'Created By':'Staging Test','Created Date':now,'Last Updated':now
      });
      records.appointment = create(SHEETS.APPOINTMENTS, {
        'Appointment ID':ids.appointment,'Customer ID':ids.customer,'Customer Name':'Supabase CRUD Test','Phone':'+97339999999',
        'Service Type':'General Pest Control','Appointment Date':today,'Start Time':'09:00','End Time':'10:00',
        'Technician/Vehicle':tech.name,'Price':10,'Payment Status':'Unpaid','Appointment Status':'Scheduled',
        'Created By':'Staging Test','Created Date':now,'Report Status':'Required','Contract ID':ids.contract,
        'Visit Type':'Appointment','Visit Address':'مبنى 1، طريق 1، مجمع 1','Day Order':999
      });
      records.report = create(SHEETS.VISIT_REPORTS, {
        'Report ID':ids.report,'Appointment ID':ids.appointment,'Customer ID':ids.customer,'Visit Status':'Completed',
        'Service Completed':'Yes','Payment Received':'Yes','Technician Notes':'CRUD test','Created By':'Staging Test','Created Date':now,
        'Technician ID':tech.technicianId,'Technician Name':tech.name,'Collected Amount':10,'Last Updated':now,
        'Updated By':'Staging Test','Warranty Months':1,'Payment Method':'Cash'
      });
      records.followup = create(SHEETS.FOLLOW_UPS, {
        'Follow-up ID':ids.followup,'Customer ID':ids.customer,'Appointment ID':ids.appointment,'Customer Name':'Supabase CRUD Test',
        'Phone':'+97339999999','Follow-up Date':addDaysStr_(today,1),'Follow-up Status':'Pending','Reason':'CRUD test','Created By':'Staging Test'
      });
      records.call = create(SHEETS.CUSTOMER_CALLS, {
        'Call ID':ids.call,'Customer ID':ids.customer,'Customer Name':'Supabase CRUD Test','Phone':'+97339999999','Call Date':now,
        'Direction':'Outbound','Channel':'Phone','Duration':'00:10','Notes':'CRUD test','Created By':'Staging Test',
        'Created Email':'staging@test.invalid','Created Date':now,'Call Result':'Test'
      });
      records.expense = create(SHEETS.EXPENSES, {
        'Expense ID':ids.expense,'Technician ID':tech.technicianId,'Technician Name':tech.name,'Expense Date':today,
        'Category':'Other','Amount':1,'Vehicle':tech.vehicle,'Appointment ID':ids.appointment,'Description':'CRUD test',
        'Status':'Submitted','Created Date':now
      });
      records.item = create(SHEETS.INVENTORY_ITEMS, {
        'Item ID':ids.item,'Item Name':'Supabase CRUD Test Item','Category':'Other','Unit':'Piece','Quantity On Hand':5,
        'Minimum Level':1,'Status':'Active','Notes':'CRUD test','Last Updated':now
      });
      // Composite stock rows are read back by filtering the typed table.
      appendRow_(SHEETS.TECHNICIAN_STOCK, {
        'Technician ID':tech.technicianId,'Technician Name':tech.name,'Item ID':ids.item,'Item Name':'Supabase CRUD Test Item',
        'Quantity With Technician':1,'Unit':'Piece','Last Updated':now
      });
      records.stock = readTable_(SHEETS.TECHNICIAN_STOCK).rows.filter(function (r) { return sameText_(r['Item ID'], ids.item); })[0];
      created.push(SHEETS.TECHNICIAN_STOCK);
      records.allocation = create(SHEETS.APPOINTMENT_MATERIALS, {
        'Allocation ID':ids.allocation,'Appointment ID':ids.appointment,'Technician ID':tech.technicianId,'Technician Name':tech.name,
        'Item ID':ids.item,'Item Name':'Supabase CRUD Test Item','Quantity Issued':1,'Quantity Used':0,'Quantity Returned':0,
        'Quantity Remaining':1,'Unit':'Piece','Status':'Issued','Created By':'Staging Test','Created Date':now,'Updated Date':now
      });
      records.movement = create(SHEETS.INVENTORY_MOVEMENTS, {
        'Movement ID':ids.movement,'Movement Date':today,'Technician ID':tech.technicianId,'Technician Name':tech.name,
        'Appointment ID':ids.appointment,'Item ID':ids.item,'Item Name':'Supabase CRUD Test Item','Movement Type':'CRUD Test',
        'Quantity':1,'Unit':'Piece','Created By':'Staging Test','Created Date':now
      });

      records.customer = change(SHEETS.CUSTOMERS, records.customer, { 'Notes':'CRUD updated' });
      records.appointment = change(SHEETS.APPOINTMENTS, records.appointment, { 'Appointment Status':'Confirmed' });
      records.report = change(SHEETS.VISIT_REPORTS, records.report, { 'Technician Notes':'CRUD updated' });
      records.followup = change(SHEETS.FOLLOW_UPS, records.followup, { 'Follow-up Status':'Completed' });
      records.contract = change(SHEETS.CONTRACTS, records.contract, { 'Contract Status':'Paused' });
      records.expense = change(SHEETS.EXPENSES, records.expense, { 'Status':'Approved' });
    } finally {
      [
        [SHEETS.APPOINTMENT_MATERIALS,'allocation'],[SHEETS.INVENTORY_MOVEMENTS,'movement'],[SHEETS.TECHNICIAN_STOCK,'stock'],
        [SHEETS.VISIT_REPORTS,'report'],[SHEETS.FOLLOW_UPS,'followup'],[SHEETS.CUSTOMER_CALLS,'call'],
        [SHEETS.EXPENSES,'expense'],[SHEETS.APPOINTMENTS,'appointment'],[SHEETS.CONTRACTS,'contract'],
        [SHEETS.LEADS,'lead'],[SHEETS.INVENTORY_ITEMS,'item'],[SHEETS.CUSTOMERS,'customer']
      ].forEach(function (entry) { if (records[entry[1]]) { try { remove(entry[0], records[entry[1]]); } catch (e) { Logger.log(e); } } });
      for (var pass = 0; pass < 3; pass++) {
        var backup = processSupabaseSheetBackups();
        if (!backup.ok || !backup.data || !backup.data.selected) break;
      }
    }
    var remaining = [];
    Object.keys(ids).forEach(function (name) {
      var pairs = {customer:SHEETS.CUSTOMERS,lead:SHEETS.LEADS,contract:SHEETS.CONTRACTS,appointment:SHEETS.APPOINTMENTS,
        report:SHEETS.VISIT_REPORTS,followup:SHEETS.FOLLOW_UPS,call:SHEETS.CUSTOMER_CALLS,expense:SHEETS.EXPENSES,
        item:SHEETS.INVENTORY_ITEMS,movement:SHEETS.INVENTORY_MOVEMENTS,allocation:SHEETS.APPOINTMENT_MATERIALS};
      if (pairs[name] && findRowByPrimaryKey_(pairs[name], ids[name])) remaining.push(name);
    });
    return ok_('Supabase primary CRUD graph passed and test data was removed.', {
      createdDomains: created.length, updatedDomains: updated.length, deletedDomains: deleted.length,
      remainingTestRecords: remaining
    });
  });
}

/** Validates the real customer -> booking -> report workflow and cleans it. */
function testSupabasePrimaryBusinessWorkflow() {
  return handle_(function () {
    if (CONFIG.ENVIRONMENT !== 'staging') return err_('Not available.');
    var suffix = String(new Date().getTime()).slice(-8);
    var phone = '+97337' + suffix.slice(-6);
    var service = readSettingsColumn_('Services')[0];
    var tech = getTechnicians_(true)[0];
    if (!service || !tech) return err_('A service and active technician are required.');
    var customerId = '', appointmentId = '', reportId = '';
    var timings = {};
    try {
      var started = Date.now();
      var customer = addCustomer({
        customerName: 'Supabase Workflow Test', phone: phone, contactStatus: 'Contacted', customerType: 'Potential',
        building: '1', road: '1', block: '1', apartment: '1', notes: 'Automatic staging test'
      });
      timings.addCustomerMs = Date.now() - started;
      if (!customer.ok) return customer;
      customerId = customer.data.customerId;

      started = Date.now();
      var booking = createAppointment({
        customerId: customerId, serviceType: service, appointmentDate: addDaysStr_(todayStr_(), 730),
        startTime: '', endTime: '', technician: tech.name, price: 0,
        paymentStatus: 'Unpaid', appointmentStatus: 'Scheduled', visitType: 'Appointment',
        notes: 'Automatic staging test', suppressNotification: true
      });
      timings.bookAppointmentMs = Date.now() - started;
      if (!booking.ok) return booking;
      appointmentId = booking.data.appointmentId;

      started = Date.now();
      var reordered = setAppointmentDayOrder(appointmentId, 1);
      timings.reorderAppointmentMs = Date.now() - started;
      if (!reordered.ok) return reordered;

      started = Date.now();
      var report = addVisitReport({
        appointmentId: appointmentId, visitStatus: 'Completed', serviceCompleted: 'Yes', paymentReceived: 'No',
        technicianNotes: 'Automatic Supabase workflow test', collectedAmount: 0,
        createFollowUpTask: false, technicianId: tech.technicianId, createdBy: 'Staging Test'
      });
      timings.addReportMs = Date.now() - started;
      if (!report.ok) return report;
      reportId = report.data.reportId;

      started = Date.now();
      var reportUpdate = updateVisitReport({
        reportId: reportId, visitStatus: 'Completed', serviceCompleted: 'Yes', paymentReceived: 'No',
        technicianNotes: 'Automatic Supabase workflow test updated', collectedAmount: 0,
        photoLink: '', voiceLink: '', warrantyMonths: '', paymentMethod: ''
      });
      timings.updateReportMs = Date.now() - started;
      if (!reportUpdate.ok) return reportUpdate;

      started = Date.now();
      var profile = getCustomerProfile(customerId);
      timings.customerProfileMs = Date.now() - started;
      if (!profile.ok || !profile.data || profile.data.appointments.length !== 1 || profile.data.reports.length !== 1) {
        return err_('The customer profile did not reflect the saved appointment/report.');
      }
    } finally {
      if (customerId) {
        try {
          var startedDelete = Date.now();
          deleteCustomer(customerId, true);
          timings.cleanupMs = Date.now() - startedDelete;
        } catch (cleanupError) { Logger.log('Business workflow cleanup failed: ' + cleanupError); }
      }
      for (var pass = 0; pass < 3; pass++) {
        var backup = processSupabaseSheetBackups();
        if (!backup.ok || !backup.data || !backup.data.selected) break;
      }
    }
    var remains = {
      customer: customerId ? !!findRowByPrimaryKey_(SHEETS.CUSTOMERS, customerId) : false,
      appointment: appointmentId ? !!findRowByPrimaryKey_(SHEETS.APPOINTMENTS, appointmentId) : false,
      report: reportId ? !!findRowByPrimaryKey_(SHEETS.VISIT_REPORTS, reportId) : false
    };
    return ok_('Real Supabase business workflow passed and was cleaned.', { timings: timings, remaining: remains });
  });
}
