-- Computes the manager dashboard inside Postgres and returns a small JSON
-- object instead of thousands of source rows.

create or replace function public.crm_manager_dashboard_kpis(
  p_start date,
  p_end date,
  p_full_end date,
  p_prev_start date,
  p_prev_end date,
  p_today date
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with latest_reports as (
    select distinct on (appointment_id)
      appointment_id, visit_status, collected_amount, created_date
    from public.crm_visit_reports
    order by appointment_id, created_date desc nulls last, source_row desc
  ), current_stats as (
    select count(*)::integer as total,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) = 'cancelled')::integer as cancelled,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed')::integer as completed,
      coalesce(sum(coalesce(r.collected_amount, 0)) filter
        (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled' and r.appointment_id is not null), 0) as collected,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed'
        and (coalesce(r.collected_amount, 0) > 0 or lower(trim(coalesce(a.visit_type, ''))) not in ('complaint','inspection')))::integer as charging,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed'
        and coalesce(r.collected_amount, 0) <= 0 and lower(trim(coalesce(a.visit_type, ''))) in ('complaint','inspection'))::integer as free_visits
    from public.crm_appointments a left join latest_reports r using (appointment_id)
    where a.appointment_date between p_start and p_end
  ), previous_stats as (
    select count(*)::integer as total,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) = 'cancelled')::integer as cancelled,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed')::integer as completed,
      coalesce(sum(coalesce(r.collected_amount, 0)) filter
        (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled' and r.appointment_id is not null), 0) as collected,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed'
        and (coalesce(r.collected_amount, 0) > 0 or lower(trim(coalesce(a.visit_type, ''))) not in ('complaint','inspection')))::integer as charging,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and lower(trim(coalesce(r.visit_status, ''))) = 'completed'
        and coalesce(r.collected_amount, 0) <= 0 and lower(trim(coalesce(a.visit_type, ''))) in ('complaint','inspection'))::integer as free_visits
    from public.crm_appointments a left join latest_reports r using (appointment_id)
    where a.appointment_date between p_prev_start and p_prev_end
  ), global_stats as (
    select coalesce(sum(case
        when lower(trim(coalesce(r.visit_status, ''))) <> 'completed' then 0
        when lower(trim(coalesce(a.payment_status, ''))) in ('paid','cash','invoiced') then 0
        else greatest((case when coalesce(a.final_price, 0) > 0 then a.final_price else coalesce(a.price, 0) end)
          - coalesce(r.collected_amount, 0), 0) end), 0) as outstanding,
      count(*) filter (where lower(trim(coalesce(r.visit_status, ''))) = 'completed'
        and lower(trim(coalesce(a.payment_status, ''))) not in ('paid','cash','invoiced')
        and greatest((case when coalesce(a.final_price, 0) > 0 then a.final_price else coalesce(a.price, 0) end)
          - coalesce(r.collected_amount, 0), 0) > 0)::integer as outstanding_visits,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and a.appointment_date <= p_today and r.appointment_id is null)::integer as missing_reports,
      count(*) filter (where lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
        and a.appointment_date >= p_today and a.start_time is null)::integer as no_time_ahead
    from public.crm_appointments a left join latest_reports r using (appointment_id)
  ), customer_stats as (
    select count(*) filter (where (created_date at time zone 'Asia/Bahrain')::date between p_start and p_end)::integer as current_new,
      count(*) filter (where (created_date at time zone 'Asia/Bahrain')::date between p_prev_start and p_prev_end)::integer as previous_new
    from public.crm_customers
  ), warranty_stats as (
    select count(*)::integer as expiring
    from public.crm_visit_reports
    where lower(trim(coalesce(visit_status, ''))) = 'completed'
      and warranty_months > 0 and created_date is not null
      and ((created_date at time zone 'Asia/Bahrain')::date + make_interval(months => warranty_months))::date
        between p_today and (p_today + 30)
  ), booked as (
    select count(*)::integer as total from public.crm_appointments where appointment_date between p_start and p_full_end
  ), months as (
    select coalesce(jsonb_agg(month_key order by month_key desc), '[]'::jsonb) as values
    from (select distinct to_char(appointment_date, 'YYYY-MM') as month_key
      from public.crm_appointments where appointment_date is not null) found
  )
  select jsonb_build_object(
    'kpis', jsonb_build_object(
      'collected', round((select collected from current_stats), 3),
      'collectedPrev', round((select collected from previous_stats), 3),
      'outstanding', round((select outstanding from global_stats), 3),
      'outstandingVisits', (select outstanding_visits from global_stats),
      'appointments', (select total from current_stats),
      'appointmentsPrev', (select total from previous_stats),
      'appointmentsBooked', (select total from booked),
      'completed', (select completed from current_stats),
      'cancelled', (select cancelled from current_stats),
      'completionRate', coalesce(round(100.0 * (select completed from current_stats) / nullif((select total from current_stats), 0), 1), 0),
      'completionRatePrev', coalesce(round(100.0 * (select completed from previous_stats) / nullif((select total from previous_stats), 0), 1), 0),
      'chargingVisits', (select charging from current_stats),
      'freeVisits', (select free_visits from current_stats),
      'avgVisit', coalesce(round((select collected from current_stats) / nullif((select charging from current_stats), 0), 3), 0),
      'avgVisitPrev', coalesce(round((select collected from previous_stats) / nullif((select charging from previous_stats), 0), 3), 0),
      'newCustomers', (select current_new from customer_stats),
      'newCustomersPrev', (select previous_new from customer_stats)
    ),
    'actions', jsonb_build_object(
      'warrantiesExpiring', (select expiring from warranty_stats),
      'unpaidCompleted', (select outstanding_visits from global_stats),
      'unpaidAmount', round((select outstanding from global_stats), 3),
      'appointmentsNoTime', (select no_time_ahead from global_stats),
      'missingReports', (select missing_reports from global_stats)
    ),
    'months', (select values from months)
  );
$$;

revoke all on function public.crm_manager_dashboard_kpis(date, date, date, date, date, date)
  from public, anon, authenticated;
grant execute on function public.crm_manager_dashboard_kpis(date, date, date, date, date, date)
  to service_role;
