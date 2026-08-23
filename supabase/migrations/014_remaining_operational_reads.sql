-- Final operational cutover: contracts, technician portal and small counters.
-- Google Sheets is no longer consulted by these interactive screens.

create index if not exists crm_appointments_technician_date_idx
  on public.crm_appointments(technician_vehicle, appointment_date desc, start_time desc);
create index if not exists crm_reports_technician_created_idx
  on public.crm_visit_reports(technician_id, created_date desc);
create index if not exists crm_followups_pending_date_idx
  on public.crm_follow_ups(follow_up_date)
  where lower(trim(coalesce(follow_up_status, ''))) = 'pending';

create table if not exists public.crm_id_counters (
  prefix text primary key,
  last_number bigint not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.crm_id_counters(prefix, last_number)
select 'CUST', coalesce(max(nullif(regexp_replace(customer_id, '^.*-([0-9]+)$', '\1'), customer_id)::bigint), 0) from public.crm_customers
union all select 'APPT', coalesce(max(nullif(regexp_replace(appointment_id, '^.*-([0-9]+)$', '\1'), appointment_id)::bigint), 0) from public.crm_appointments
union all select 'RPT', coalesce(max(nullif(regexp_replace(report_id, '^.*-([0-9]+)$', '\1'), report_id)::bigint), 0) from public.crm_visit_reports
union all select 'FU', coalesce(max(nullif(regexp_replace(follow_up_id, '^.*-([0-9]+)$', '\1'), follow_up_id)::bigint), 0) from public.crm_follow_ups
union all select 'EXP', coalesce(max(nullif(regexp_replace(expense_id, '^.*-([0-9]+)$', '\1'), expense_id)::bigint), 0) from public.crm_technician_expenses
union all select 'ITEM', coalesce(max(nullif(regexp_replace(item_id, '^.*-([0-9]+)$', '\1'), item_id)::bigint), 0) from public.crm_inventory_items
union all select 'MOV', coalesce(max(nullif(regexp_replace(movement_id, '^.*-([0-9]+)$', '\1'), movement_id)::bigint), 0) from public.crm_inventory_movements
union all select 'ALLOC', coalesce(max(nullif(regexp_replace(allocation_id, '^.*-([0-9]+)$', '\1'), allocation_id)::bigint), 0) from public.crm_appointment_materials
union all select 'CALL', coalesce(max(nullif(regexp_replace(call_id, '^.*-([0-9]+)$', '\1'), call_id)::bigint), 0) from public.crm_customer_calls
union all select 'CONT', coalesce(max(nullif(regexp_replace(contract_id, '^.*-([0-9]+)$', '\1'), contract_id)::bigint), 0) from public.crm_annual_contracts
union all select 'LEAD', coalesce(max(nullif(regexp_replace(lead_id, '^.*-([0-9]+)$', '\1'), lead_id)::bigint), 0) from public.crm_leads
on conflict (prefix) do update set last_number = greatest(crm_id_counters.last_number, excluded.last_number), updated_at = now();

create or replace function public.crm_reserve_ids(p_prefix text, p_count integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  wanted integer := least(greatest(coalesce(p_count, 1), 1), 500);
  last_value bigint;
begin
  insert into public.crm_id_counters(prefix, last_number) values (upper(trim(p_prefix)), 0)
  on conflict (prefix) do nothing;
  update public.crm_id_counters
    set last_number = last_number + wanted, updated_at = now()
    where prefix = upper(trim(p_prefix))
    returning last_number into last_value;
  return (select jsonb_agg(upper(trim(p_prefix)) || '-' || lpad(n::text, 4, '0') order by n)
    from generate_series(last_value - wanted + 1, last_value) n);
end;
$$;

create or replace function public.crm_contracts_dashboard(
  p_status text default '', p_query text default '', p_today date default current_date
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with stats as (
    select contract_id,
      count(*)::integer as scheduled_visits,
      count(*) filter (where lower(trim(coalesce(appointment_status, ''))) = 'completed')::integer as completed_visits,
      count(*) filter (where appointment_date >= p_today
        and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled')::integer as upcoming_visits
    from public.crm_appointments
    where contract_id is not null
    group by contract_id
  ), matched as (
    select c.*, coalesce(s.scheduled_visits, 0) as scheduled_visits,
      coalesce(s.completed_visits, 0) as completed_visits,
      coalesce(s.upcoming_visits, 0) as upcoming_visits
    from public.crm_annual_contracts c
    left join stats s using (contract_id)
    where (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(c.contract_status, ''))) = lower(trim(p_status)))
      and (trim(coalesce(p_query, '')) = '' or lower(concat_ws(' ', c.contract_id, c.customer_id,
        c.customer_name, c.service_type, c.technician_vehicle)) like '%' || lower(trim(p_query)) || '%')
  ), ordered as (
    select * from matched
    order by case when lower(trim(coalesce(contract_status, ''))) = 'active' then 0 else 1 end,
      next_visit_date nulls last, source_row desc
  )
  select jsonb_build_object(
    'contracts', coalesce((select jsonb_agg(to_jsonb(ordered)) from ordered), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', (select count(*)::integer from matched),
      'active', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'active'),
      'paused', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'paused'),
      'dueSoon', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'active'
        and next_visit_date is not null and next_visit_date <= p_today + 30)
    )
  );
$$;

create or replace function public.crm_contract_details(p_contract_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'contract', to_jsonb(c),
    'appointments', coalesce((select jsonb_agg(to_jsonb(a) order by a.appointment_date, a.start_time nulls last, a.source_row)
      from public.crm_appointments a where a.contract_id = c.contract_id), '[]'::jsonb)
  )
  from public.crm_annual_contracts c
  where c.contract_id = p_contract_id;
$$;

create or replace function public.crm_technician_appointments(
  p_technician_name text,
  p_date_from date default null,
  p_date_to date default null,
  p_status text default '',
  p_unreported_only boolean default false,
  p_limit integer default 700
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with matched as (
    select a.*, c.secondary_phone, c.area as customer_area,
      coalesce(nullif(a.visit_address, ''), c.address, '') as resolved_address,
      coalesce(nullif(a.visit_google_maps_link, ''), c.google_maps_link, '') as resolved_maps_link,
      exists(select 1 from public.crm_visit_reports r where r.appointment_id = a.appointment_id) as has_report
    from public.crm_appointments a
    left join public.crm_customers c on c.customer_id = a.customer_id
    where lower(trim(coalesce(a.technician_vehicle, ''))) = lower(trim(coalesce(p_technician_name, '')))
      and (p_date_from is null or a.appointment_date >= p_date_from)
      and (p_date_to is null or a.appointment_date <= p_date_to)
      and (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(a.appointment_status, ''))) = lower(trim(p_status)))
  )
  select coalesce(jsonb_agg(to_jsonb(page) order by appointment_date, start_time nulls last, source_row), '[]'::jsonb)
  from (
    select * from matched
    where not p_unreported_only or (not has_report and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled')
    order by appointment_date desc, start_time desc nulls last, source_row desc
    limit least(greatest(coalesce(p_limit, 700), 1), 1500)
  ) page;
$$;

create or replace function public.crm_technician_portal_bootstrap(
  p_technician_id text, p_technician_name text, p_today date, p_now time
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select a.*, exists(select 1 from public.crm_visit_reports r where r.appointment_id = a.appointment_id) as has_report
    from public.crm_appointments a
    where lower(trim(coalesce(a.technician_vehicle, ''))) = lower(trim(coalesce(p_technician_name, '')))
  ), next_one as (
    select m.*, c.secondary_phone, c.area as customer_area,
      coalesce(nullif(m.visit_address, ''), c.address, '') as resolved_address,
      coalesce(nullif(m.visit_google_maps_link, ''), c.google_maps_link, '') as resolved_maps_link
    from mine m left join public.crm_customers c using (customer_id)
    where lower(trim(coalesce(m.appointment_status, ''))) <> 'cancelled'
      and (m.appointment_date > p_today or (m.appointment_date = p_today and coalesce(m.end_time, '23:59'::time) >= p_now))
    order by m.appointment_date, m.start_time nulls last, m.source_row
    limit 1
  )
  select jsonb_build_object(
    'todayAppointments', (select count(*)::integer from mine where appointment_date = p_today
      and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'),
    'pendingReports', (select count(*)::integer from mine where appointment_date <= p_today
      and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled' and not has_report),
    'stockLines', (select count(*)::integer from public.crm_technician_stock
      where technician_id = p_technician_id and quantity_with_technician > 0),
    'monthExpenses', coalesce((select sum(amount) from public.crm_technician_expenses
      where technician_id = p_technician_id and to_char(expense_date, 'YYYY-MM') = to_char(p_today, 'YYYY-MM')), 0),
    'nextAppointment', (select to_jsonb(next_one) from next_one)
  );
$$;

create or replace function public.crm_technician_reports(p_technician_id text, p_technician_name text, p_limit integer default 500)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(found) order by created_date desc nulls last, report_source_row desc), '[]'::jsonb)
  from (
    select r.*, r.source_row as report_source_row, a.customer_name, a.service_type, a.appointment_date
    from public.crm_visit_reports r
    left join public.crm_appointments a using (appointment_id)
    where (coalesce(r.technician_id, '') <> '' and lower(trim(r.technician_id)) = lower(trim(coalesce(p_technician_id, ''))))
      or (coalesce(r.technician_id, '') = '' and lower(trim(coalesce(r.technician_name, ''))) = lower(trim(coalesce(p_technician_name, ''))))
    order by r.created_date desc nulls last, r.source_row desc
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ) found;
$$;

create or replace function public.crm_overdue_followup_count(p_today date default current_date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.crm_follow_ups
  where lower(trim(coalesce(follow_up_status, ''))) = 'pending' and follow_up_date < p_today;
$$;

create or replace function public.crm_appointment_months()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(month_key order by month_key desc), '[]'::jsonb)
  from (select distinct to_char(appointment_date, 'YYYY-MM') month_key
    from public.crm_appointments where appointment_date is not null) months;
$$;

revoke all on function public.crm_contracts_dashboard(text, text, date) from public, anon, authenticated;
revoke all on function public.crm_contract_details(text) from public, anon, authenticated;
revoke all on function public.crm_technician_appointments(text, date, date, text, boolean, integer) from public, anon, authenticated;
revoke all on function public.crm_technician_portal_bootstrap(text, text, date, time) from public, anon, authenticated;
revoke all on function public.crm_technician_reports(text, text, integer) from public, anon, authenticated;
revoke all on function public.crm_overdue_followup_count(date) from public, anon, authenticated;
revoke all on function public.crm_appointment_months() from public, anon, authenticated;
revoke all on function public.crm_reserve_ids(text, integer) from public, anon, authenticated;

grant execute on function public.crm_contracts_dashboard(text, text, date) to service_role;
grant execute on function public.crm_contract_details(text) to service_role;
grant execute on function public.crm_technician_appointments(text, date, date, text, boolean, integer) to service_role;
grant execute on function public.crm_technician_portal_bootstrap(text, text, date, time) to service_role;
grant execute on function public.crm_technician_reports(text, text, integer) to service_role;
grant execute on function public.crm_overdue_followup_count(date) to service_role;
grant execute on function public.crm_appointment_months() to service_role;
grant execute on function public.crm_reserve_ids(text, integer) to service_role;
