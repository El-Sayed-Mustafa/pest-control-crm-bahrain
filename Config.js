/**
 * PEST CONTROL CRM - Config.gs
 * Central configuration, sheet contracts and business rules.
 */
var CONFIG = {
  APP_NAME: 'Pest Control CRM - Bahrain',
  // Production runs on Supabase as the operational database. Staging-only
  // diagnostic endpoints are still gated by ENVIRONMENT, but the Fast API is
  // controlled by FAST_API_ENABLED below so performance cannot disappear when
  // switching between staging and production.
  ENVIRONMENT: 'production',
  ENVIRONMENT_LABEL: '',
  SUPABASE_ENABLED: true,
  SUPABASE_READS_ENABLED: true,
  SUPABASE_WRITES_ENABLED: true,
  SUPABASE_SCHEMA: 'public',
  SUPABASE_TIMEOUT_MS: 25000,
  // The browser-to-Supabase fast path. Deliberately NOT tied to ENVIRONMENT:
  // it is the whole speed of the app, not a staging diagnostic, and switching
  // the environment must never turn it off by accident.
  FAST_API_ENABLED: true,
  // Supabase is the operational database on the active deployment. Google
  // Sheets is written later from the durable backup outbox, never in the
  // user's save request. Google-only integrations (Drive, Calendar, Gmail and
  // Contacts) continue to run in Apps Script.
  SUPABASE_PRIMARY_DATABASE: true,
  // Disabled because even queuing a backup adds another network request to
  // every save. Supabase is now the only operational store; the existing
  // workbook remains a frozen recovery snapshot and never blocks users.
  SHEETS_BACKUP_ENABLED: false,
  SHEETS_BACKUP_BATCH_SIZE: 60,
  // Each domain is enabled separately only after its parity tests pass.
  SUPABASE_READ_DOMAINS: {
    leads: true,
    customers: true,
    appointments: true,
    reports: true,
    followups: true,
    warranties: true,
    contracts: true,
    technicians: true,
    inventory: true,
    expenses: true,
    calls: true,
    manager: true,
    settings: true
  },
  SUPABASE_WRITE_DOMAINS: {
    leads: true,
    customers: true,
    appointments: true,
    reports: true,
    followups: true,
    contracts: true,
    technicians: true,
    inventory: true,
    expenses: true,
    calls: true
  },
  COUNTRY: 'Bahrain',
  TIME_ZONE: 'Asia/Bahrain',
  LOCALE: 'ar-BH-u-nu-latn',
  CURRENCY: 'BHD',
  CURRENCY_DECIMALS: 3,
  PRICE_FORMAT: '#,##0.000',
  PHONE_COUNTRY_CODE: '973',
  WEEK_START_DAY: 0,
  WEEKEND_DAYS: [5, 6],
  DAY_START_HOUR: 8,
  DAY_END_HOUR: 20,
  CALENDAR_VIEW_PAST_DAYS: 7,
  CALENDAR_VIEW_FUTURE_DAYS: 60,

  // Office access can remain open while testing. Technician portal access is
  // protected separately by Technician ID + Portal Password.
  RESTRICT_TO_EMPLOYEES: false,

  DRIVE_FOLDER_NAME: 'Bahrain Pest Control CRM Files',
  MAX_UPLOAD_MB: 50,
  LOCK_TIMEOUT_MS: 20000,

  // Booking notifications.
  SEND_TECHNICIAN_EMAILS: true,
  CREATE_CALENDAR_EVENTS: false,
  // Leave blank to use the calendar of the account that deployed the web app.
  CALENDAR_ID: '',
  TECHNICIAN_PORTAL_PARAM: 'portal=technician',

  // Green API WhatsApp lead capture. The key is only a lightweight guard so
  // random public POSTs cannot create leads without knowing the webhook URL.
  // Filled from Script Properties immediately after this object is built - see
  // the loader below. Never commit a value here: this file is in version
  // control and the WhatsApp token is a live credential.
  GREEN_API_WEBHOOK_KEY: '',
  GREEN_API_INSTANCE_ID: '',
  GREEN_API_TOKEN: '',
  GREEN_API_PULL_LIMIT: 300
};

var SHEETS = {
  CUSTOMERS:             'Customers',
  APPOINTMENTS:          'Appointments',
  TECHNICIANS:           'Technicians_Vehicles',
  VISIT_REPORTS:         'Visit_Reports',
  FOLLOW_UPS:            'Follow_Ups',
  SETTINGS:              'Settings',
  CALENDAR_VIEW:         'Calendar_View',
  EXPENSES:              'Technician_Expenses',
  INVENTORY_ITEMS:       'Inventory_Items',
  INVENTORY_MOVEMENTS:   'Inventory_Movements',
  TECHNICIAN_STOCK:      'Technician_Stock',
  APPOINTMENT_MATERIALS: 'Appointment_Materials',
  CUSTOMER_CALLS:        'Customer_Calls',
  CONTRACTS:             'Annual_Contracts',
  LEADS:                 'Leads'
};

var HEADERS = {};
HEADERS[SHEETS.CUSTOMERS] = [
  'Customer ID', 'Customer Name', 'Phone', 'Area', 'Address',
  'Google Maps Link', 'Lead Source', 'Notes', 'Created By',
  'Created Date', 'Last Updated', 'Building', 'Road', 'Block', 'Apartment',
  'Secondary Phone', 'Contact Status', 'Customer Type', 'Governorate', 'Secondary Address',
  'Address 3', 'Address 4', 'Address 5', 'Secondary Google Maps Link',
  'Google Maps Link 3', 'Google Maps Link 4', 'Google Maps Link 5'
];
HEADERS[SHEETS.APPOINTMENTS] = [
  'Appointment ID', 'Customer ID', 'Customer Name', 'Phone', 'Service Type',
  'Appointment Date', 'Start Time', 'End Time', 'Technician/Vehicle', 'Price',
  'Payment Status', 'Appointment Status', 'Notes', 'Created By', 'Created Date',
  'Calendar Event ID', 'Notification Status', 'Report Status', 'Contract ID',
  'Visit Type', 'Visit Address', 'Visit Google Maps Link', 'Final Price', 'Payment Method',
  'Visit Address 2', 'Visit Google Maps Link 2', 'Day Order', 'Booking Employees'
];
// New columns are appended to keep existing technician data aligned.
HEADERS[SHEETS.TECHNICIANS] = [
  'Name', 'Type', 'Phone', 'Status', 'Notes',
  'Technician ID', 'Email', 'Vehicle', 'Portal Password'
];
HEADERS[SHEETS.VISIT_REPORTS] = [
  'Report ID', 'Appointment ID', 'Customer ID', 'Visit Status',
  'Service Completed', 'Payment Received', 'Technician Notes',
  'Photo/File Link', 'Voice Note Link', 'Created By', 'Created Date',
  'Technician ID', 'Technician Name', 'Collected Amount',
  'Materials Summary', 'Customer Signature Link', 'Last Updated', 'Updated By',
  'Warranty Months', 'Payment Method', 'Reason Not Completed'
];
HEADERS[SHEETS.FOLLOW_UPS] = [
  'Follow-up ID', 'Customer ID', 'Appointment ID', 'Customer Name', 'Phone',
  'Follow-up Date', 'Follow-up Status', 'Reason', 'Notes', 'Created By'
, 'Follow-up Time'
];
HEADERS[SHEETS.SETTINGS] = [
  'Services', 'Service Codes', 'Areas', 'Employees', 'Lead Sources',
  'Appointment Statuses', 'Payment Statuses', 'Visit Statuses',
  'Technicians/Vehicles', 'Expense Categories', 'Inventory Categories',
  'Inventory Units', 'Customer Types', 'Contact Statuses', 'Payment Methods',
  // A single cell, not a list: the code that opens the Manager tab. The office
  // changes it in row 2 of this column — nowhere else.
  'Manager Password'
];

/**
 * Credentials live in Script Properties, not in this file.
 *
 *   GREEN_API_WEBHOOK_KEY   also the HMAC secret for the Edge Function
 *   GREEN_API_INSTANCE_ID   Green API instance
 *   GREEN_API_TOKEN         Green API access token
 *
 * Set them under Project Settings > Script Properties. Everything that reads
 * CONFIG.GREEN_API_* keeps working unchanged; only the source of the value moved.
 */
(function loadSecretsFromScriptProperties_() {
  try {
    var stored = PropertiesService.getScriptProperties().getProperties() || {};
    CONFIG.GREEN_API_WEBHOOK_KEY = String(stored.GREEN_API_WEBHOOK_KEY || '');
    CONFIG.GREEN_API_INSTANCE_ID = String(stored.GREEN_API_INSTANCE_ID || '');
    CONFIG.GREEN_API_TOKEN = String(stored.GREEN_API_TOKEN || '');
  } catch (e) {
    // Leave them empty. Every guard below treats an empty key as "deny", so a
    // misconfigured deployment locks itself rather than opening itself.
    Logger.log('Could not read credentials from Script Properties: ' + e);
  }
})();

var DEFAULT_MANAGER_PASSWORD = '3047';

// Why a visit did not happen. Kept to a short list on purpose: free text cannot
// be counted, and the manager screen has to be able to rank these. Editable
// from Settings under "Not Completed Reasons"; this is only the fallback for an
// install whose settings sheet predates the column.
var DEFAULT_NOT_COMPLETED_REASONS = [
  'العميل غير متواجد',
  'مؤجل بطلب العميل',
  'نقص مواد',
  'يحتاج زيارة ثانية',
  'لم يُسمح بالدخول',
  'سبب آخر'
];
HEADERS[SHEETS.CALENDAR_VIEW] = [
  'Date', 'Day', 'Technician/Vehicle', 'Time', 'Customer', 'Phone',
  'Service', 'Price', 'Payment', 'Status', 'Appointment ID'
];
HEADERS[SHEETS.EXPENSES] = [
  'Expense ID', 'Technician ID', 'Technician Name', 'Expense Date',
  'Category', 'Amount', 'Vehicle', 'Appointment ID', 'Description',
  'Receipt Link', 'Status', 'Created Date'
];
HEADERS[SHEETS.INVENTORY_ITEMS] = [
  'Item ID', 'Item Name', 'Category', 'Unit', 'Quantity On Hand',
  'Minimum Level', 'Status', 'Notes', 'Last Updated'
];
HEADERS[SHEETS.INVENTORY_MOVEMENTS] = [
  'Movement ID', 'Movement Date', 'Technician ID', 'Technician Name',
  'Appointment ID', 'Item ID', 'Item Name', 'Movement Type',
  'Quantity', 'Unit', 'Notes', 'Created By', 'Created Date'
];
HEADERS[SHEETS.TECHNICIAN_STOCK] = [
  'Technician ID', 'Technician Name', 'Item ID', 'Item Name',
  'Quantity With Technician', 'Unit', 'Last Updated'
];
HEADERS[SHEETS.APPOINTMENT_MATERIALS] = [
  'Allocation ID', 'Appointment ID', 'Technician ID', 'Technician Name',
  'Item ID', 'Item Name', 'Quantity Issued', 'Quantity Used',
  'Quantity Returned', 'Quantity Remaining', 'Unit', 'Status',
  'Created By', 'Created Date', 'Updated Date'
];
HEADERS[SHEETS.CUSTOMER_CALLS] = [
  'Call ID', 'Customer ID', 'Customer Name', 'Phone', 'Call Date',
  'Direction', 'Channel', 'Duration', 'Recording Link', 'File Name',
  'Notes', 'Created By', 'Created Email', 'Created Date', 'Call Result'
];
HEADERS[SHEETS.CONTRACTS] = [
  'Contract ID', 'Customer ID', 'Customer Name', 'Service Type',
  'Start Date', 'End Date', 'Frequency Months', 'Visit Start Time', 'Visit End Time',
  'Technician/Vehicle', 'Price Per Visit', 'Payment Status', 'Contract Status',
  'Next Visit Date', 'Notes', 'Created By', 'Created Date', 'Last Updated', 'Frequency Days'
];
HEADERS[SHEETS.LEADS] = [
  'Lead ID', 'Created At', 'Updated At', 'Source', 'WhatsApp Number',
  'Customer Name', 'Display Name', 'Last Message', 'Message Type',
  'Media Link', 'Status', 'Lead Type', 'Assigned To', 'Notes',
  'Existing Customer ID', 'Converted Customer ID', 'First Contact Date',
  'Last Contact Date', 'Message Count', 'Last Message ID', 'Direction', 'WhatsApp Sort',
  'Call Done', 'Lead Result', 'Next Follow-up Date', 'Call Recording Link',
  'Last Action By', 'Last Action At', 'Lead No'
, 'Next Follow-up Time'
];

var ID_PREFIX = {};
ID_PREFIX[SHEETS.CUSTOMERS] = 'CUST';
ID_PREFIX[SHEETS.APPOINTMENTS] = 'APPT';
ID_PREFIX[SHEETS.VISIT_REPORTS] = 'RPT';
ID_PREFIX[SHEETS.FOLLOW_UPS] = 'FU';
ID_PREFIX[SHEETS.EXPENSES] = 'EXP';
ID_PREFIX[SHEETS.INVENTORY_ITEMS] = 'ITEM';
ID_PREFIX[SHEETS.INVENTORY_MOVEMENTS] = 'MOV';
ID_PREFIX[SHEETS.APPOINTMENT_MATERIALS] = 'ALLOC';
ID_PREFIX[SHEETS.CUSTOMER_CALLS] = 'CALL';
ID_PREFIX[SHEETS.CONTRACTS] = 'CONT';
ID_PREFIX[SHEETS.LEADS] = 'LEAD';

var TEXT_COLUMNS = {};
TEXT_COLUMNS[SHEETS.CUSTOMERS] = [
  'Phone', 'Secondary Phone', 'Created Date', 'Last Updated',
  'Address', 'Secondary Address', 'Address 3', 'Address 4', 'Address 5',
  'Google Maps Link', 'Secondary Google Maps Link',
  'Google Maps Link 3', 'Google Maps Link 4', 'Google Maps Link 5'
];
TEXT_COLUMNS[SHEETS.APPOINTMENTS] = [
  'Phone', 'Appointment Date', 'Start Time', 'End Time', 'Created Date',
  'Calendar Event ID', 'Contract ID', 'Visit Address'
];
TEXT_COLUMNS[SHEETS.TECHNICIANS] = ['Phone', 'Technician ID', 'Email', 'Portal Password'];
TEXT_COLUMNS[SHEETS.VISIT_REPORTS] = ['Created Date', 'Last Updated'];
TEXT_COLUMNS[SHEETS.FOLLOW_UPS] = ['Phone', 'Follow-up Date'];
TEXT_COLUMNS[SHEETS.CALENDAR_VIEW] = ['Date', 'Phone'];
TEXT_COLUMNS[SHEETS.EXPENSES] = ['Expense Date', 'Created Date'];
TEXT_COLUMNS[SHEETS.INVENTORY_ITEMS] = ['Last Updated'];
TEXT_COLUMNS[SHEETS.INVENTORY_MOVEMENTS] = ['Movement Date', 'Created Date'];
TEXT_COLUMNS[SHEETS.TECHNICIAN_STOCK] = ['Last Updated'];
TEXT_COLUMNS[SHEETS.APPOINTMENT_MATERIALS] = ['Created Date', 'Updated Date'];
TEXT_COLUMNS[SHEETS.CUSTOMER_CALLS] = ['Phone', 'Call Date', 'Created Date'];
TEXT_COLUMNS[SHEETS.CONTRACTS] = [
  'Contract ID', 'Customer ID', 'Start Date', 'End Date', 'Visit Start Time',
  'Visit End Time', 'Next Visit Date', 'Created Date', 'Last Updated'
];
TEXT_COLUMNS[SHEETS.LEADS] = [
  'Lead ID', 'Created At', 'Updated At', 'WhatsApp Number', 'First Contact Date',
  'Last Contact Date', 'Last Message ID', 'Next Follow-up Date'
];

var NUMBER_COLUMNS = {};
NUMBER_COLUMNS[SHEETS.APPOINTMENTS] = { 'Price': CONFIG.PRICE_FORMAT, 'Final Price': CONFIG.PRICE_FORMAT };
NUMBER_COLUMNS[SHEETS.CALENDAR_VIEW] = { 'Price': CONFIG.PRICE_FORMAT };
NUMBER_COLUMNS[SHEETS.EXPENSES] = { 'Amount': CONFIG.PRICE_FORMAT };
NUMBER_COLUMNS[SHEETS.INVENTORY_ITEMS] = {
  'Quantity On Hand': '#,##0', 'Minimum Level': '#,##0'
};
NUMBER_COLUMNS[SHEETS.INVENTORY_MOVEMENTS] = { 'Quantity': '#,##0' };
NUMBER_COLUMNS[SHEETS.TECHNICIAN_STOCK] = { 'Quantity With Technician': '#,##0' };
NUMBER_COLUMNS[SHEETS.APPOINTMENT_MATERIALS] = {
  'Quantity Issued': '#,##0', 'Quantity Used': '#,##0',
  'Quantity Returned': '#,##0', 'Quantity Remaining': '#,##0'
};
NUMBER_COLUMNS[SHEETS.VISIT_REPORTS] = { 'Collected Amount': CONFIG.PRICE_FORMAT };
NUMBER_COLUMNS[SHEETS.CONTRACTS] = {
  'Frequency Months': '#,##0', 'Price Per Visit': CONFIG.PRICE_FORMAT
};
NUMBER_COLUMNS[SHEETS.LEADS] = { 'WhatsApp Sort': '#,##0' };

var COLUMN_WIDTHS = {};
COLUMN_WIDTHS[SHEETS.CUSTOMERS] = {
  'Customer Name': 180, 'Address': 260, 'Google Maps Link': 220, 'Notes': 220,
  'Building': 110, 'Road': 110, 'Block': 110, 'Apartment': 110, 'Secondary Phone': 135,
  'Contact Status': 135, 'Customer Type': 135, 'Secondary Address': 260,
  'Address 3': 260, 'Address 4': 260, 'Address 5': 260,
  'Secondary Google Maps Link': 220, 'Google Maps Link 3': 220,
  'Google Maps Link 4': 220, 'Google Maps Link 5': 220
};
COLUMN_WIDTHS[SHEETS.APPOINTMENTS] = {
  'Customer Name': 170, 'Service Type': 160, 'Technician/Vehicle': 180,
  'Notes': 220, 'Notification Status': 180, 'Visit Address': 260,
  'Visit Google Maps Link': 220, 'Payment Method': 140
};
COLUMN_WIDTHS[SHEETS.TECHNICIANS] = { 'Name': 190, 'Email': 220, 'Notes': 220 };
COLUMN_WIDTHS[SHEETS.VISIT_REPORTS] = {
  'Technician Notes': 300, 'Photo/File Link': 200, 'Voice Note Link': 200,
  'Materials Summary': 260, 'Payment Method': 140
};
COLUMN_WIDTHS[SHEETS.FOLLOW_UPS] = { 'Customer Name': 170, 'Reason': 260, 'Notes': 220 };
COLUMN_WIDTHS[SHEETS.CALENDAR_VIEW] = { 'Technician/Vehicle': 180, 'Customer': 170, 'Service': 160 };
COLUMN_WIDTHS[SHEETS.EXPENSES] = { 'Technician Name': 180, 'Description': 260, 'Receipt Link': 220 };
COLUMN_WIDTHS[SHEETS.INVENTORY_ITEMS] = { 'Item Name': 190, 'Notes': 220 };
COLUMN_WIDTHS[SHEETS.INVENTORY_MOVEMENTS] = { 'Technician Name': 180, 'Item Name': 180, 'Notes': 240 };
COLUMN_WIDTHS[SHEETS.TECHNICIAN_STOCK] = { 'Technician Name': 180, 'Item Name': 180 };
COLUMN_WIDTHS[SHEETS.APPOINTMENT_MATERIALS] = { 'Technician Name': 180, 'Item Name': 180 };
COLUMN_WIDTHS[SHEETS.CUSTOMER_CALLS] = {
  'Customer Name': 180, 'Recording Link': 240, 'File Name': 180,
  'Notes': 260, 'Created By': 160, 'Created Email': 220
};
COLUMN_WIDTHS[SHEETS.CONTRACTS] = {
  'Customer Name': 180, 'Service Type': 160, 'Technician/Vehicle': 190,
  'Notes': 260, 'Contract Status': 120
};
COLUMN_WIDTHS[SHEETS.LEADS] = {
  'WhatsApp Number': 150, 'Customer Name': 180, 'Display Name': 180,
  'Last Message': 340, 'Media Link': 240, 'Status': 130, 'Lead Type': 130,
  'Notes': 260, 'WhatsApp Sort': 110
};

var NON_BLOCKING_STATUSES = ['Cancelled'];
var BOOKABLE_TECH_STATUSES = ['Active'];
var DEFAULTS = {
  APPOINTMENT_STATUS: 'Scheduled',
  PAYMENT_STATUS: 'Unpaid',
  FOLLOWUP_STATUS: 'Pending',
  EXPENSE_STATUS: 'Submitted',
  INVENTORY_STATUS: 'Active'
};

// Visit reports now have only two outcomes. "Not Completed" covers every case
// that is not a full success: customer not available, postponed, partial work.
var VISIT_TO_APPOINTMENT_STATUS = {
  'Completed': 'Completed',
  'Not Completed': 'Not Completed'
};

var FOLLOWUP_RULES = [
  { visitStatusIn: ['Not Completed'], days: 2, reason: 'Visit not completed - book the revisit' },
  { paymentReceived: 'No', days: 3, reason: 'Collect the pending payment' },
  { days: 30, reason: 'Routine service check-in' }
];

var YES_NO = ['Yes', 'No'];
var EXPENSE_STATUSES = ['Submitted', 'Approved', 'Rejected'];
var MATERIAL_STATUSES = ['Issued', 'Partially Used', 'Closed'];
var CONTRACT_STATUSES = ['Active', 'Paused', 'Completed', 'Cancelled'];
