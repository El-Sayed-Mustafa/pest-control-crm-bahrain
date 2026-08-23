-- Compact source data for the existing manager KPI calculation.
-- Follow-ups intentionally remain in Google Sheets until that domain's
-- migration phase is complete; the three large synchronized tables come back
-- in one indexed database request.

create or replace function public.crm_manager_dashboard_data()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'appointments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointmentId', appointment_id,
        'appointmentDate', appointment_date,
        'startTime', case when start_time is null then '' else left(start_time::text, 5) end,
        'appointmentStatus', coalesce(appointment_status, ''),
        'paymentStatus', coalesce(payment_status, ''),
        'price', coalesce(price, 0),
        'finalPrice', coalesce(final_price, 0),
        'visitType', coalesce(visit_type, '')
      ) order by source_row)
      from public.crm_appointments
    ), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointmentId', appointment_id,
        'visitStatus', coalesce(visit_status, ''),
        'collectedAmount', coalesce(collected_amount, 0),
        'createdDate', created_date,
        'warrantyMonths', warranty_months
      ) order by source_row)
      from public.crm_visit_reports
    ), '[]'::jsonb),
    'customers', coalesce((
      select jsonb_agg(jsonb_build_object('createdDate', created_date) order by source_row)
      from public.crm_customers
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.crm_manager_dashboard_data() from public, anon, authenticated;
grant execute on function public.crm_manager_dashboard_data() to service_role;
