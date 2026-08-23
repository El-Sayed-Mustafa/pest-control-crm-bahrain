begin;

with actual(prefix, last_number) as (
  select 'CUST', coalesce(max((regexp_match(customer_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_customers where customer_id ~ '[0-9]+$'
  union all select 'APPT', coalesce(max((regexp_match(appointment_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_appointments where appointment_id ~ '[0-9]+$'
  union all select 'RPT', coalesce(max((regexp_match(report_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_visit_reports where report_id ~ '[0-9]+$'
  union all select 'FU', coalesce(max((regexp_match(follow_up_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_follow_ups where follow_up_id ~ '[0-9]+$'
  union all select 'CALL', coalesce(max((regexp_match(call_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_customer_calls where call_id ~ '[0-9]+$'
  union all select 'LEAD', coalesce(max((regexp_match(lead_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_leads where lead_id ~ '[0-9]+$'
  union all select 'CONT', coalesce(max((regexp_match(contract_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_annual_contracts where contract_id ~ '[0-9]+$'
  union all select 'ITEM', coalesce(max((regexp_match(item_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_inventory_items where item_id ~ '[0-9]+$'
  union all select 'EXP', coalesce(max((regexp_match(expense_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_technician_expenses where expense_id ~ '[0-9]+$'
  union all select 'ALLOC', coalesce(max((regexp_match(allocation_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_appointment_materials where allocation_id ~ '[0-9]+$'
  union all select 'MOV', coalesce(max((regexp_match(movement_id, '[0-9]+$'))[1]::bigint), 0) from public.crm_inventory_movements where movement_id ~ '[0-9]+$'
)
insert into public.crm_id_counters(prefix, last_number, updated_at)
select prefix, last_number, now() from actual
on conflict(prefix) do update
set last_number = greatest(public.crm_id_counters.last_number, excluded.last_number),
    updated_at = now();

commit;
