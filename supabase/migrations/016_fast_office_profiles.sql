-- Fast office details. These RPCs return only the selected record/profile and
-- keep Google Apps Script from downloading entire operational tables.

create index if not exists crm_followups_appointment_date_idx
  on public.crm_follow_ups(appointment_id, follow_up_date desc);
create index if not exists crm_expenses_technician_date_idx
  on public.crm_technician_expenses(technician_id, expense_date desc);
create index if not exists crm_stock_technician_quantity_idx
  on public.crm_technician_stock(technician_id, quantity_with_technician);
create index if not exists crm_materials_technician_created_idx
  on public.crm_appointment_materials(technician_id, created_date desc);
create index if not exists crm_reports_technician_name_created_idx
  on public.crm_visit_reports(lower(trim(coalesce(technician_name, ''))), created_date desc);

create or replace function public.crm_appointment_details(p_appointment_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'appointment', to_jsonb(a),
    'customer', to_jsonb(c)
  )
  from public.crm_appointments a
  left join public.crm_customers c on c.customer_id = a.customer_id
  where a.appointment_id = p_appointment_id;
$$;

create or replace function public.crm_technicians_overview(p_today date default current_date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(
    to_jsonb(t) || jsonb_build_object(
      'todayAppointments', coalesce(s.today_appointments, 0),
      'pendingReports', coalesce(s.pending_reports, 0),
      'stockLines', coalesce(s.stock_lines, 0)
    ) order by t.source_row nulls last, t.technician_id
  ), '[]'::jsonb)
  from public.crm_technicians t
  left join lateral (
    select
      (select count(*)::integer
         from public.crm_appointments a
        where lower(trim(coalesce(a.technician_vehicle, ''))) = lower(trim(coalesce(t.name, '')))
          and a.appointment_date = p_today
          and lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled') as today_appointments,
      (select count(*)::integer
         from public.crm_appointments a
        where lower(trim(coalesce(a.technician_vehicle, ''))) = lower(trim(coalesce(t.name, '')))
          and a.appointment_date <= p_today
          and lower(trim(coalesce(a.appointment_status, ''))) <> 'cancelled'
          and not exists (select 1 from public.crm_visit_reports r where r.appointment_id = a.appointment_id)) as pending_reports,
      (select count(*)::integer
         from public.crm_technician_stock st
        where st.technician_id = t.technician_id and st.quantity_with_technician > 0) as stock_lines
  ) s on true;
$$;

create or replace function public.crm_technician_office_profile(
  p_technician_id text,
  p_today date default current_date,
  p_now time default localtime
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with tech as (
  select * from public.crm_technicians where technician_id = p_technician_id limit 1
), mine as (
  select a.*,
    exists(select 1 from public.crm_visit_reports r where r.appointment_id = a.appointment_id) as has_report
  from public.crm_appointments a, tech t
  where lower(trim(coalesce(a.technician_vehicle, ''))) = lower(trim(coalesce(t.name, '')))
), latest_appointments as (
  select m.*, c.area as customer_area,
    coalesce(nullif(m.visit_address, ''), c.address, '') as resolved_address,
    coalesce(nullif(m.visit_google_maps_link, ''), c.google_maps_link, '') as resolved_maps_link
  from mine m left join public.crm_customers c using (customer_id)
  order by m.appointment_date desc, m.start_time desc nulls last, m.source_row desc
  limit 100
), latest_reports as (
  select r.* from public.crm_visit_reports r, tech t
  where (coalesce(r.technician_id, '') <> '' and lower(trim(r.technician_id)) = lower(trim(t.technician_id)))
     or (coalesce(r.technician_id, '') = '' and lower(trim(coalesce(r.technician_name, ''))) = lower(trim(coalesce(t.name, ''))))
  order by r.created_date desc nulls last, r.source_row desc
  limit 40
), latest_followups as (
  select f.* from public.crm_follow_ups f
  where exists(select 1 from mine m where m.appointment_id = f.appointment_id)
  order by f.follow_up_date asc nulls last, f.source_row asc
  limit 40
), latest_expenses as (
  select e.* from public.crm_technician_expenses e
  where e.technician_id = p_technician_id
  order by e.expense_date desc nulls last, e.source_row desc
  limit 50
), current_stock as (
  select st.* from public.crm_technician_stock st
  where st.technician_id = p_technician_id and st.quantity_with_technician > 0
  order by st.item_name
), latest_allocations as (
  select am.* from public.crm_appointment_materials am
  where am.technician_id = p_technician_id
  order by am.created_date desc nulls last, am.source_row desc
  limit 50
), summary as (
  select jsonb_build_object(
    'totalAppointments', (select count(*)::integer from mine),
    'todayAppointments', (select count(*)::integer from mine where appointment_date = p_today
      and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'),
    'upcomingAppointments', (select count(*)::integer from mine where
      lower(trim(coalesce(appointment_status, ''))) <> 'cancelled' and not has_report
      and lower(trim(coalesce(appointment_status, ''))) not in ('completed', 'no show')
      and (appointment_date > p_today or (appointment_date = p_today and coalesce(end_time, '23:59'::time) >= p_now))),
    'completedAppointments', (select count(*)::integer from mine where
      lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'
      and (lower(trim(coalesce(appointment_status, ''))) = 'completed' or has_report)),
    'pendingReports', (select count(*)::integer from mine where appointment_date <= p_today
      and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled' and not has_report),
    'openFollowUps', (select count(*)::integer from public.crm_follow_ups f
      where lower(trim(coalesce(f.follow_up_status, ''))) = 'pending'
        and exists(select 1 from mine m where m.appointment_id = f.appointment_id)),
    'submittedExpenses', (select count(*)::integer from public.crm_technician_expenses e
      where e.technician_id = p_technician_id and lower(trim(coalesce(e.status, ''))) = 'submitted'),
    'stockLines', (select count(*)::integer from current_stock),
    'monthExpenseTotal', coalesce((select sum(e.amount) from public.crm_technician_expenses e
      where e.technician_id = p_technician_id and to_char(e.expense_date, 'YYYY-MM') = to_char(p_today, 'YYYY-MM')), 0),
    'monthApprovedTotal', coalesce((select sum(e.amount) from public.crm_technician_expenses e
      where e.technician_id = p_technician_id and to_char(e.expense_date, 'YYYY-MM') = to_char(p_today, 'YYYY-MM')
        and lower(trim(coalesce(e.status, ''))) = 'approved'), 0)
  ) value
)
select case when not exists(select 1 from tech) then null else jsonb_build_object(
  'technician', (select to_jsonb(t) from tech t),
  'summary', (select value from summary),
  'appointments', coalesce((select jsonb_agg(to_jsonb(a) order by a.appointment_date desc, a.start_time desc nulls last, a.source_row desc) from latest_appointments a), '[]'::jsonb),
  'reports', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_date desc nulls last, r.source_row desc) from latest_reports r), '[]'::jsonb),
  'followUps', coalesce((select jsonb_agg(to_jsonb(f) order by f.follow_up_date, f.source_row) from latest_followups f), '[]'::jsonb),
  'expenses', coalesce((select jsonb_agg(to_jsonb(e) order by e.expense_date desc nulls last, e.source_row desc) from latest_expenses e), '[]'::jsonb),
  'stock', coalesce((select jsonb_agg(to_jsonb(st) order by st.item_name) from current_stock st), '[]'::jsonb),
  'allocations', coalesce((select jsonb_agg(to_jsonb(am) order by am.created_date desc nulls last, am.source_row desc) from latest_allocations am), '[]'::jsonb)
) end;
$$;

revoke all on function public.crm_appointment_details(text) from public, anon, authenticated;
revoke all on function public.crm_technicians_overview(date) from public, anon, authenticated;
revoke all on function public.crm_technician_office_profile(text, date, time) from public, anon, authenticated;
grant execute on function public.crm_appointment_details(text) to service_role;
grant execute on function public.crm_technicians_overview(date) to service_role;
grant execute on function public.crm_technician_office_profile(text, date, time) to service_role;
