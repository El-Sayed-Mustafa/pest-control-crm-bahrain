begin;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'crm_customers','crm_technicians','crm_settings','crm_annual_contracts',
    'crm_appointments','crm_leads','crm_visit_reports','crm_follow_ups',
    'crm_customer_calls','crm_technician_expenses','crm_inventory_items',
    'crm_inventory_movements','crm_technician_stock','crm_appointment_materials'
  ] loop
    execute format(
      'alter table public.%I add column if not exists source_payload jsonb not null default ''{}''::jsonb',
      table_name
    );
  end loop;
end;
$$;

commit;
