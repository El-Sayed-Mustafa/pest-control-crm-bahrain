const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const snapshotDir = process.env.CRM_SNAPSHOT_DIR;
if (!snapshotDir) throw new Error('CRM_SNAPSHOT_DIR is required.');
if (!process.env.PG_TASK_PASSWORD) throw new Error('PG_TASK_PASSWORD is required.');

const db = new Client({
  host: 'aws-0-ap-northeast-2.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'postgres.rtmninsbqilqoenognzn',
  password: process.env.PG_TASK_PASSWORD,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 25000
});

const warnings = {};

function loadSheet(name) {
  const document = JSON.parse(fs.readFileSync(path.join(snapshotDir, `${name}.json`), 'utf8'));
  const [headers, ...rawRows] = document.rows;
  const rows = rawRows.map((raw, index) => {
    const values = {};
    headers.forEach((header, column) => { values[header] = raw[column] ?? ''; });
    return { values, raw: Object.fromEntries(headers.map((header, column) => [header, raw[column] ?? ''])), sourceRow: index + 2 };
  });
  return { name, headers, rows };
}

function text(value) {
  const result = String(value ?? '').trim();
  return result || null;
}

function numberValue(value) {
  const source = String(value ?? '').trim();
  if (!source) return null;
  const parsed = Number(source.replace(/BHD/gi, '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function integerValue(value) {
  const parsed = numberValue(value);
  return parsed === null ? null : Math.trunc(parsed);
}

function boolValue(value, field) {
  const source = String(value ?? '').trim().toLowerCase();
  if (!source) return null;
  if (['yes', 'true', '1', 'نعم'].includes(source)) return true;
  if (['no', 'false', '0', 'لا'].includes(source)) return false;
  warnings[field] = (warnings[field] || 0) + 1;
  return null;
}

function dateValue(value, field) {
  const source = String(value ?? '').trim();
  if (!source) return null;
  const match = source.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) {
    warnings[field] = (warnings[field] || 0) + 1;
    return null;
  }
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

function timeValue(value, field) {
  const source = String(value ?? '').trim();
  if (!source) return null;
  const match = source.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    warnings[field] = (warnings[field] || 0) + 1;
    return null;
  }
  return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
}

function timestampValue(value, field) {
  const source = String(value ?? '').trim();
  if (!source) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(source) && /(Z|[+-]\d{2}:?\d{2})$/.test(source)) return source;
  const match = source.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) {
    warnings[field] = (warnings[field] || 0) + 1;
    return null;
  }
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}T${(match[4] || '0').padStart(2, '0')}:${match[5] || '00'}:${match[6] || '00'}+03:00`;
}

function payloadRow(row) {
  return JSON.stringify(row.raw);
}

function mapRows(sheetName, mapper) {
  return loadSheet(sheetName).rows.map(row => ({ ...mapper(row.values, row.sourceRow), source_row: row.sourceRow, source_payload: payloadRow(row) }));
}

async function insertRows(table, rows, conflictColumns) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]);
  const batchSize = 150;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const values = [];
    const tuples = batch.map((row, rowIndex) => {
      const placeholders = columns.map((column, columnIndex) => {
        values.push(row[column]);
        return `$${rowIndex * columns.length + columnIndex + 1}`;
      });
      return `(${placeholders.join(',')})`;
    });
    const quotedColumns = columns.map(column => `"${column}"`).join(',');
    const conflict = conflictColumns.map(column => `"${column}"`).join(',');
    const updates = columns
      .filter(column => !conflictColumns.includes(column))
      .map(column => `"${column}"=excluded."${column}"`)
      .join(',');
    await db.query(
      `insert into public.${table} (${quotedColumns}) values ${tuples.join(',')} on conflict (${conflict}) do update set ${updates}`,
      values
    );
  }
}

function settingsRows() {
  const sheet = loadSheet('Settings');
  const rows = [];
  const skip = new Set(['Service Codes']);
  sheet.headers.forEach(header => {
    if (skip.has(header)) return;
    sheet.rows.forEach(row => {
      const value = text(row.values[header]);
      if (!value) return;
      rows.push({
        category: header,
        value,
        code: header === 'Services' ? text(row.values['Service Codes']) : null,
        sort_order: row.sourceRow - 1,
        active: true,
        metadata: JSON.stringify(row.raw),
        source_row: row.sourceRow,
        source_payload: payloadRow(row)
      });
    });
  });
  return rows;
}

const customers = mapRows('Customers', (v) => ({
  customer_id: text(v['Customer ID']), customer_name: text(v['Customer Name']) || 'Unknown', phone: text(v.Phone) || '',
  area: text(v.Area), address: text(v.Address), google_maps_link: text(v['Google Maps Link']), lead_source: text(v['Lead Source']),
  notes: text(v.Notes), created_by: text(v['Created By']), created_date: timestampValue(v['Created Date'], 'Customers.Created Date'),
  last_updated: timestampValue(v['Last Updated'], 'Customers.Last Updated'), building: text(v.Building), road: text(v.Road),
  block: text(v.Block), apartment: text(v.Apartment), secondary_phone: text(v['Secondary Phone']), contact_status: text(v['Contact Status']),
  customer_type: text(v['Customer Type']), governorate: text(v.Governorate), secondary_address: text(v['Secondary Address']),
  address_3: text(v['Address 3']), address_4: text(v['Address 4']), address_5: text(v['Address 5']),
  secondary_google_maps_link: text(v['Secondary Google Maps Link']), google_maps_link_3: text(v['Google Maps Link 3']),
  google_maps_link_4: text(v['Google Maps Link 4']), google_maps_link_5: text(v['Google Maps Link 5'])
}));

const techniciansSheet = loadSheet('Technicians_Vehicles');
const technicians = techniciansSheet.rows.map(row => ({
  technician_id: text(row.values['Technician ID']), name: text(row.values.Name) || 'Unknown', type: text(row.values.Type),
  phone: text(row.values.Phone), status: text(row.values.Status), notes: text(row.values.Notes), email: text(row.values.Email),
  vehicle: text(row.values.Vehicle), portal_password_hash: null, source_row: row.sourceRow, source_payload: payloadRow(row)
}));

const leads = mapRows('Leads', (v) => ({
  lead_id: text(v['Lead ID']), created_at: timestampValue(v['Created At'], 'Leads.Created At'), updated_at: timestampValue(v['Updated At'], 'Leads.Updated At'),
  source: text(v.Source), whatsapp_number: text(v['WhatsApp Number']) || '', customer_name: text(v['Customer Name']), display_name: text(v['Display Name']),
  last_message: text(v['Last Message']), message_type: text(v['Message Type']), media_link: text(v['Media Link']), status: text(v.Status),
  lead_type: text(v['Lead Type']), assigned_to: text(v['Assigned To']), notes: text(v.Notes), existing_customer_id: text(v['Existing Customer ID']),
  converted_customer_id: text(v['Converted Customer ID']), first_contact_date: timestampValue(v['First Contact Date'], 'Leads.First Contact Date'),
  last_contact_date: timestampValue(v['Last Contact Date'], 'Leads.Last Contact Date'), message_count: integerValue(v['Message Count']) || 0,
  last_message_id: text(v['Last Message ID']), direction: text(v.Direction), whatsapp_sort: text(v['WhatsApp Sort']) ? String(v['WhatsApp Sort']).replace(/[^0-9]/g, '') || null : null,
  call_done: boolValue(v['Call Done'], 'Leads.Call Done') || false, lead_result: text(v['Lead Result']), next_follow_up_date: dateValue(v['Next Follow-up Date'], 'Leads.Next Follow-up Date'),
  call_recording_link: text(v['Call Recording Link']), last_action_by: text(v['Last Action By']), last_action_at: timestampValue(v['Last Action At'], 'Leads.Last Action At'),
  lead_no: integerValue(v['Lead No'])
}));

const contracts = mapRows('Annual_Contracts', (v) => ({
  contract_id: text(v['Contract ID']), customer_id: text(v['Customer ID']), customer_name: text(v['Customer Name']), service_type: text(v['Service Type']),
  start_date: dateValue(v['Start Date'], 'Contracts.Start Date'), end_date: dateValue(v['End Date'], 'Contracts.End Date'), frequency_months: integerValue(v['Frequency Months']),
  visit_start_time: timeValue(v['Visit Start Time'], 'Contracts.Visit Start Time'), visit_end_time: timeValue(v['Visit End Time'], 'Contracts.Visit End Time'),
  technician_vehicle: text(v['Technician/Vehicle']), price_per_visit: numberValue(v['Price Per Visit']) || 0, payment_status: text(v['Payment Status']),
  contract_status: text(v['Contract Status']), next_visit_date: dateValue(v['Next Visit Date'], 'Contracts.Next Visit Date'), notes: text(v.Notes),
  created_by: text(v['Created By']), created_date: timestampValue(v['Created Date'], 'Contracts.Created Date'), last_updated: timestampValue(v['Last Updated'], 'Contracts.Last Updated'),
  frequency_days: integerValue(v['Frequency Days'])
}));

const appointments = mapRows('Appointments', (v) => ({
  appointment_id: text(v['Appointment ID']), customer_id: text(v['Customer ID']), customer_name: text(v['Customer Name']), phone: text(v.Phone),
  service_type: text(v['Service Type']), appointment_date: dateValue(v['Appointment Date'], 'Appointments.Appointment Date'), start_time: timeValue(v['Start Time'], 'Appointments.Start Time'),
  end_time: timeValue(v['End Time'], 'Appointments.End Time'), technician_vehicle: text(v['Technician/Vehicle']), price: numberValue(v.Price) || 0,
  payment_status: text(v['Payment Status']), appointment_status: text(v['Appointment Status']), notes: text(v.Notes), created_by: text(v['Created By']),
  created_date: timestampValue(v['Created Date'], 'Appointments.Created Date'), calendar_event_id: text(v['Calendar Event ID']), notification_status: text(v['Notification Status']),
  report_status: text(v['Report Status']), contract_id: text(v['Contract ID']), visit_type: text(v['Visit Type']), visit_address: text(v['Visit Address']),
  visit_google_maps_link: text(v['Visit Google Maps Link']), final_price: numberValue(v['Final Price']), payment_method: text(v['Payment Method']),
  visit_address_2: text(v['Visit Address 2']), visit_google_maps_link_2: text(v['Visit Google Maps Link 2']), day_order: integerValue(v['Day Order']),
  booking_employees: text(v['Booking Employees'])
}));

const reports = mapRows('Visit_Reports', (v) => ({
  report_id: text(v['Report ID']), appointment_id: text(v['Appointment ID']), customer_id: text(v['Customer ID']), visit_status: text(v['Visit Status']),
  service_completed: boolValue(v['Service Completed'], 'Reports.Service Completed'), payment_received: boolValue(v['Payment Received'], 'Reports.Payment Received'),
  technician_notes: text(v['Technician Notes']), photo_file_links: text(v['Photo/File Link']), voice_note_links: text(v['Voice Note Link']), created_by: text(v['Created By']),
  created_date: timestampValue(v['Created Date'], 'Reports.Created Date'), technician_id: text(v['Technician ID']), technician_name: text(v['Technician Name']),
  collected_amount: numberValue(v['Collected Amount']) || 0, materials_summary: text(v['Materials Summary']), customer_signature_link: text(v['Customer Signature Link']),
  last_updated: timestampValue(v['Last Updated'], 'Reports.Last Updated'), updated_by: text(v['Updated By']), warranty_months: integerValue(v['Warranty Months']),
  payment_method: text(v['Payment Method'])
}));

const followUps = mapRows('Follow_Ups', (v) => {
  const reference = text(v['Appointment ID']);
  const isLead = reference && reference.startsWith('LEAD-');
  return {
    follow_up_id: text(v['Follow-up ID']), customer_id: text(v['Customer ID']), appointment_id: isLead ? null : reference, lead_id: isLead ? reference : null,
    customer_name: text(v['Customer Name']), phone: text(v.Phone), follow_up_date: dateValue(v['Follow-up Date'], 'FollowUps.Follow-up Date'),
    follow_up_status: text(v['Follow-up Status']), reason: text(v.Reason), notes: text(v.Notes), created_by: text(v['Created By'])
  };
});

const calls = mapRows('Customer_Calls', (v) => ({
  call_id: text(v['Call ID']), customer_id: text(v['Customer ID']), customer_name: text(v['Customer Name']), phone: text(v.Phone),
  call_date: timestampValue(v['Call Date'], 'Calls.Call Date'), direction: text(v.Direction), channel: text(v.Channel), duration: text(v.Duration),
  recording_link: text(v['Recording Link']), file_name: text(v['File Name']), notes: text(v.Notes), created_by: text(v['Created By']),
  created_email: text(v['Created Email']), created_date: timestampValue(v['Created Date'], 'Calls.Created Date'), call_result: text(v['Call Result'])
}));

const expenses = mapRows('Technician_Expenses', (v) => ({
  expense_id: text(v['Expense ID']), technician_id: text(v['Technician ID']), technician_name: text(v['Technician Name']),
  expense_date: dateValue(v['Expense Date'], 'Expenses.Expense Date'), category: text(v.Category), amount: numberValue(v.Amount) || 0,
  vehicle: text(v.Vehicle), appointment_id: text(v['Appointment ID']), description: text(v.Description), receipt_link: text(v['Receipt Link']),
  status: text(v.Status), created_date: timestampValue(v['Created Date'], 'Expenses.Created Date')
}));

const items = mapRows('Inventory_Items', (v) => ({
  item_id: text(v['Item ID']), item_name: text(v['Item Name']) || 'Unknown', category: text(v.Category), unit: text(v.Unit),
  quantity_on_hand: numberValue(v['Quantity On Hand']) || 0, minimum_level: numberValue(v['Minimum Level']) || 0,
  status: text(v.Status), notes: text(v.Notes), last_updated: timestampValue(v['Last Updated'], 'Items.Last Updated')
}));

const movements = mapRows('Inventory_Movements', (v) => ({
  movement_id: text(v['Movement ID']), movement_date: dateValue(v['Movement Date'], 'Movements.Movement Date'), technician_id: text(v['Technician ID']),
  technician_name: text(v['Technician Name']), appointment_id: text(v['Appointment ID']), item_id: text(v['Item ID']), item_name: text(v['Item Name']),
  movement_type: text(v['Movement Type']), quantity: numberValue(v.Quantity) || 0, unit: text(v.Unit), notes: text(v.Notes), created_by: text(v['Created By']),
  created_date: timestampValue(v['Created Date'], 'Movements.Created Date')
}));

const stock = mapRows('Technician_Stock', (v) => ({
  technician_id: text(v['Technician ID']), technician_name: text(v['Technician Name']), item_id: text(v['Item ID']), item_name: text(v['Item Name']),
  quantity_with_technician: numberValue(v['Quantity With Technician']) || 0, unit: text(v.Unit), last_updated: timestampValue(v['Last Updated'], 'Stock.Last Updated')
}));

const materials = mapRows('Appointment_Materials', (v) => ({
  allocation_id: text(v['Allocation ID']), appointment_id: text(v['Appointment ID']), technician_id: text(v['Technician ID']), technician_name: text(v['Technician Name']),
  item_id: text(v['Item ID']), item_name: text(v['Item Name']), quantity_issued: numberValue(v['Quantity Issued']) || 0,
  quantity_used: numberValue(v['Quantity Used']) || 0, quantity_returned: numberValue(v['Quantity Returned']) || 0,
  quantity_remaining: numberValue(v['Quantity Remaining']) || 0, unit: text(v.Unit), status: text(v.Status), created_by: text(v['Created By']),
  created_date: timestampValue(v['Created Date'], 'Materials.Created Date'), updated_date: timestampValue(v['Updated Date'], 'Materials.Updated Date')
}));

const tables = [
  ['crm_settings', settingsRows(), ['category', 'value']],
  ['crm_technicians', technicians, ['technician_id']],
  ['crm_customers', customers, ['customer_id']],
  ['crm_leads', leads, ['lead_id']],
  ['crm_annual_contracts', contracts, ['contract_id']],
  ['crm_appointments', appointments, ['appointment_id']],
  ['crm_inventory_items', items, ['item_id']],
  ['crm_visit_reports', reports, ['report_id']],
  ['crm_follow_ups', followUps, ['follow_up_id']],
  ['crm_customer_calls', calls, ['call_id']],
  ['crm_technician_expenses', expenses, ['expense_id']],
  ['crm_inventory_movements', movements, ['movement_id']],
  ['crm_technician_stock', stock, ['technician_id', 'item_id']],
  ['crm_appointment_materials', materials, ['allocation_id']]
];

function sum(rows, column) {
  return Number(rows.reduce((total, row) => total + Number(row[column] || 0), 0).toFixed(3));
}

async function main() {
  const sourceCounts = Object.fromEntries(tables.map(([table, rows]) => [table, rows.length]));
  const sourceSums = {
    appointment_price: sum(appointments, 'price'), appointment_final_price: sum(appointments, 'final_price'),
    report_collected: sum(reports, 'collected_amount'), expense_amount: sum(expenses, 'amount'),
    inventory_on_hand: sum(items, 'quantity_on_hand'), movement_quantity: sum(movements, 'quantity'),
    technician_stock: sum(stock, 'quantity_with_technician')
  };
  await db.connect();
  try {
    await db.query('begin');
    await db.query(`truncate table
      public.crm_appointment_materials, public.crm_inventory_movements, public.crm_technician_stock,
      public.crm_visit_reports, public.crm_follow_ups, public.crm_customer_calls, public.crm_technician_expenses,
      public.crm_appointments, public.crm_annual_contracts, public.crm_leads, public.crm_inventory_items,
      public.crm_customers, public.crm_technicians, public.crm_settings
      restart identity cascade`);
    for (const [table, rows, conflict] of tables) await insertRows(table, rows, conflict);

    for (const row of techniciansSheet.rows) {
      const technicianId = text(row.values['Technician ID']);
      const password = text(row.values['Portal Password']);
      if (technicianId && password) {
        await db.query('update public.crm_technicians set portal_password_hash=crypt($1, gen_salt(\'bf\')) where technician_id=$2', [password, technicianId]);
      }
    }

    const targetCounts = {};
    for (const [table] of tables) {
      const result = await db.query(`select count(*)::int as count from public.${table}`);
      targetCounts[table] = result.rows[0].count;
    }
    const targetSumResult = await db.query(`select
      (select coalesce(sum(price),0) from public.crm_appointments)::numeric as appointment_price,
      (select coalesce(sum(final_price),0) from public.crm_appointments)::numeric as appointment_final_price,
      (select coalesce(sum(collected_amount),0) from public.crm_visit_reports)::numeric as report_collected,
      (select coalesce(sum(amount),0) from public.crm_technician_expenses)::numeric as expense_amount,
      (select coalesce(sum(quantity_on_hand),0) from public.crm_inventory_items)::numeric as inventory_on_hand,
      (select coalesce(sum(quantity),0) from public.crm_inventory_movements)::numeric as movement_quantity,
      (select coalesce(sum(quantity_with_technician),0) from public.crm_technician_stock)::numeric as technician_stock`);
    const targetSums = Object.fromEntries(Object.entries(targetSumResult.rows[0]).map(([key, value]) => [key, Number(Number(value).toFixed(3))]));
    const countMismatches = Object.keys(sourceCounts).filter(table => sourceCounts[table] !== targetCounts[table]);
    const sumMismatches = Object.keys(sourceSums).filter(key => Math.abs(sourceSums[key] - targetSums[key]) > 0.0001);
    if (countMismatches.length || sumMismatches.length) {
      throw new Error(`Validation failed. Counts: ${countMismatches.join(',')}; sums: ${sumMismatches.join(',')}`);
    }
    const validation = { warnings, sourceSums, targetSums, countMismatches, sumMismatches };
    await db.query(
      `insert into public.crm_migration_runs(phase,source_snapshot_at,status,source_counts,target_counts,validation_results,completed_at)
       values($1,$2,'completed',$3::jsonb,$4::jsonb,$5::jsonb,now())`,
      ['phase_3_snapshot', '2026-08-18T01:00:00+03:00', JSON.stringify(sourceCounts), JSON.stringify(targetCounts), JSON.stringify(validation)]
    );
    await db.query('commit');
    console.log(JSON.stringify({ok:true,sourceCounts,targetCounts,sourceSums,targetSums,warnings}));
  } catch (error) {
    try { await db.query('rollback'); } catch {}
    console.error(JSON.stringify({ok:false,code:error.code||null,message:error.message,detail:error.detail||null,table:error.table||null}));
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main();
