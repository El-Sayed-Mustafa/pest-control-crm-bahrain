-- Server-side pagination for the remaining potentially large office screens.

drop function if exists public.crm_contracts_dashboard(text, text, date, integer, integer);
create or replace function public.crm_contracts_dashboard(
  p_status text default '', p_query text default '', p_today date default current_date,
  p_offset integer default 0, p_limit integer default 100
)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with stats as (
    select contract_id,
      count(*)::integer as scheduled_visits,
      count(*) filter (where lower(trim(coalesce(appointment_status, ''))) = 'completed')::integer as completed_visits,
      count(*) filter (where appointment_date >= p_today and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled')::integer as upcoming_visits
    from public.crm_appointments where contract_id is not null group by contract_id
  ), matched as (
    select c.*, coalesce(s.scheduled_visits, 0) as scheduled_visits,
      coalesce(s.completed_visits, 0) as completed_visits,
      coalesce(s.upcoming_visits, 0) as upcoming_visits
    from public.crm_annual_contracts c left join stats s using (contract_id)
    where (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(c.contract_status, ''))) = lower(trim(p_status)))
      and (trim(coalesce(p_query, '')) = '' or lower(concat_ws(' ', c.contract_id, c.customer_id,
        c.customer_name, c.service_type, c.technician_vehicle)) like '%' || lower(trim(p_query)) || '%')
  ), ordered as (
    select * from matched
    order by case when lower(trim(coalesce(contract_status, ''))) = 'active' then 0 else 1 end,
      next_visit_date nulls last, source_row desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 100), 1), 250)
  )
  select jsonb_build_object(
    'contracts', coalesce((select jsonb_agg(to_jsonb(ordered)) from ordered), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', (select count(*)::integer from matched),
      'active', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'active'),
      'paused', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'paused'),
      'dueSoon', (select count(*)::integer from matched where lower(trim(coalesce(contract_status, ''))) = 'active'
        and next_visit_date is not null and next_visit_date <= p_today + 30)
    ),
    'total', (select count(*)::integer from matched),
    'offset', greatest(coalesce(p_offset, 0), 0),
    'limit', least(greatest(coalesce(p_limit, 100), 1), 250),
    'hasMore', greatest(coalesce(p_offset, 0), 0) + (select count(*) from ordered) < (select count(*) from matched)
  );
$$;

drop function if exists public.crm_warranties_dashboard(integer, integer);
create or replace function public.crm_warranties_dashboard(p_offset integer default 0, p_limit integer default 100)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with clock as (select (now() at time zone 'Asia/Bahrain')::date as today), warranty_rows as (
    select r.report_id, r.appointment_id, r.customer_id,
      coalesce(a.customer_name, c.customer_name, '') as customer_name,
      coalesce(a.phone, c.phone, '') as phone, coalesce(a.service_type, '') as service_type,
      coalesce(r.technician_name, '') as technician_name,
      (r.created_date at time zone 'Asia/Bahrain')::date as start_date, r.warranty_months,
      ((r.created_date at time zone 'Asia/Bahrain')::date + make_interval(months => r.warranty_months))::date as expiry_date,
      r.source_row, clock.today
    from public.crm_visit_reports r
    left join public.crm_appointments a on a.appointment_id = r.appointment_id
    left join public.crm_customers c on c.customer_id = r.customer_id cross join clock
    where lower(trim(coalesce(r.visit_status, ''))) = 'completed' and r.created_date is not null
      and r.warranty_months in (1, 2, 3, 4, 6)
  ), actionable as (
    select *, (expiry_date - today)::integer as remaining_days, expiry_date < today as expired
    from warranty_rows where expiry_date >= today - 90
  ), ordered as (
    select * from actionable order by expiry_date asc, source_row asc
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 100), 1), 250)
  )
  select jsonb_build_object(
    'warranties', coalesce((select jsonb_agg(to_jsonb(ordered) order by expiry_date, source_row) from ordered), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', (select count(*)::integer from actionable),
      'expiringSoon', (select count(*)::integer from actionable where remaining_days between 0 and 30),
      'expired', (select count(*)::integer from actionable where expired is true)
    ),
    'total', (select count(*)::integer from actionable),
    'offset', greatest(coalesce(p_offset, 0), 0),
    'limit', least(greatest(coalesce(p_limit, 100), 1), 250),
    'hasMore', greatest(coalesce(p_offset, 0), 0) + (select count(*) from ordered) < (select count(*) from actionable)
  );
$$;

create or replace function public.crm_expenses_total(
  p_date_from date default null, p_date_to date default null,
  p_technician_id text default '', p_status text default ''
)
returns numeric
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(amount), 0) from public.crm_technician_expenses
  where (p_date_from is null or expense_date >= p_date_from)
    and (p_date_to is null or expense_date <= p_date_to)
    and (trim(coalesce(p_technician_id, '')) = '' or technician_id = p_technician_id)
    and (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(status, ''))) = lower(trim(p_status)));
$$;

revoke all on function public.crm_contracts_dashboard(text, text, date, integer, integer) from public, anon, authenticated;
revoke all on function public.crm_warranties_dashboard(integer, integer) from public, anon, authenticated;
revoke all on function public.crm_expenses_total(date, date, text, text) from public, anon, authenticated;
grant execute on function public.crm_contracts_dashboard(text, text, date, integer, integer) to service_role;
grant execute on function public.crm_warranties_dashboard(integer, integer) to service_role;
grant execute on function public.crm_expenses_total(date, date, text, text) to service_role;
