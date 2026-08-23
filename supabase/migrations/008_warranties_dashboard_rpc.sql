-- Fast warranty dashboard derived from mirrored visit reports and appointments.
create index if not exists crm_visit_reports_warranty_idx
  on public.crm_visit_reports(warranty_months, created_date, source_row)
  where warranty_months is not null;

create or replace function public.crm_warranties_dashboard()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with clock as (
    select (now() at time zone 'Asia/Bahrain')::date as today
  ), warranty_rows as (
    select r.report_id, r.appointment_id, r.customer_id,
      coalesce(a.customer_name, c.customer_name, '') as customer_name,
      coalesce(a.phone, c.phone, '') as phone,
      coalesce(a.service_type, '') as service_type,
      coalesce(r.technician_name, '') as technician_name,
      (r.created_date at time zone 'Asia/Bahrain')::date as start_date,
      r.warranty_months,
      ((r.created_date at time zone 'Asia/Bahrain')::date +
        make_interval(months => r.warranty_months))::date as expiry_date,
      r.source_row,
      clock.today
    from public.crm_visit_reports r
    left join public.crm_appointments a on a.appointment_id = r.appointment_id
    left join public.crm_customers c on c.customer_id = r.customer_id
    cross join clock
    where lower(trim(coalesce(r.visit_status, ''))) = 'completed'
      and r.created_date is not null
      and r.warranty_months in (1, 2, 3, 4, 6)
  ), actionable as (
    select *, (expiry_date - today)::integer as remaining_days,
      expiry_date < today as expired
    from warranty_rows
    where expiry_date >= today - 90
  ), ordered as (
    select * from actionable order by expiry_date asc, source_row asc
  )
  select jsonb_build_object(
    'warranties', coalesce((select jsonb_agg(to_jsonb(ordered)
      order by expiry_date asc, source_row asc) from ordered), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', (select count(*)::integer from actionable),
      'expiringSoon', (select count(*)::integer from actionable where remaining_days between 0 and 30),
      'expired', (select count(*)::integer from actionable where expired is true)
    )
  );
$$;

revoke all on function public.crm_warranties_dashboard() from public, anon, authenticated;
grant execute on function public.crm_warranties_dashboard() to service_role;
