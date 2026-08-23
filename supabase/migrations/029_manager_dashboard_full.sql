-- Manager dashboard, completed against the approved design.
--
-- WHAT THIS ADDS ON TOP OF 028
--   * six-month revenue history, so the month has something to be judged against
--   * visit outcomes split completed / not completed / cancelled / awaiting
--   * the reason a visit was not completed - and the column to record it
--   * today's schedule, the one list the manager reads before lunch
--   * the standing contracts block: how many, what is still due, what expires
--   * bookings that came from WhatsApp, per employee
--   * geography by AREA as well as by block
--   * a leads funnel whose four steps are monotone by construction
--
-- WHY ONE FUNCTION AND NOT SEVEN
-- Every section still hangs off the single shared scan built in 028. The two
-- genuinely new reads - six months of history and the contracts table - are
-- each one ranged pass, and the whole thing is still ONE round trip from the
-- browser. Adding a call per card would have been simpler to write and far
-- slower to open.
begin;

-- --------------------------------------------------------------------------
-- The one piece of data the design asks for that the product never recorded.
-- Optional by design: a technician who is in a hurry still saves the report.
-- --------------------------------------------------------------------------
alter table public.crm_visit_reports
  add column if not exists not_completed_reason text;

comment on column public.crm_visit_reports.not_completed_reason is
  'Why a visit was not completed. Chosen from a short list so the manager can count them; empty for completed visits.';

-- Six months of history is a ranged read over the same column the month view
-- uses, so it rides the index created in 028.
create index if not exists crm_annual_contracts_end_date_idx
  on public.crm_annual_contracts (end_date);

create index if not exists crm_leads_converted_customer_idx
  on public.crm_leads (converted_customer_id)
  where converted_customer_id is not null and converted_customer_id <> '';


-- --------------------------------------------------------------------------
-- The picklist itself. Seeded the way 021 seeded the manager password, so the
-- office can edit it from Settings afterwards instead of it living in code.
-- --------------------------------------------------------------------------
insert into public.crm_settings (category, value, code, sort_order, active, metadata)
select 'Not Completed Reasons', v, null, ord::integer, true, '{}'::jsonb
from unnest(array[
  'العميل غير متواجد',
  'مؤجل بطلب العميل',
  'نقص مواد',
  'يحتاج زيارة ثانية',
  'لم يُسمح بالدخول',
  'سبب آخر'
]) with ordinality as t(v, ord)
on conflict (category, value) do nothing;


-- Recreated from 005 with one added reference list. Without this the office
-- browser never receives notCompletedReasons on the fast path, the dropdown
-- is empty, and saving an edited report would erase the reason the
-- technician recorded.
create or replace function public.crm_bootstrap_data()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with setting_groups as (
    select category,
      jsonb_agg(value order by sort_order, source_row) as values,
      jsonb_agg(code order by sort_order, source_row) as codes
    from public.crm_settings
    where active
    group by category
  ), active_technicians as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'technicianId', technician_id, 'name', name, 'email', lower(coalesce(email, '')),
      'type', coalesce(type, ''), 'phone', coalesce(phone, ''),
      'vehicle', coalesce(vehicle, ''), 'status', coalesce(status, ''),
      'notes', coalesce(notes, ''), 'row', source_row
    ) order by source_row), '[]'::jsonb) as value
    from public.crm_technicians
    where lower(trim(coalesce(status, ''))) = 'active'
  ), summary as (
    select jsonb_build_object(
      'todayAppointments', (select count(*)::integer from public.crm_appointments
        where appointment_date = (now() at time zone 'Asia/Bahrain')::date
          and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'),
      'pendingFollowUps', (select count(*)::integer from public.crm_follow_ups
        where lower(trim(coalesce(follow_up_status, ''))) = 'pending'),
      'overdueFollowUps', (select count(*)::integer from public.crm_follow_ups
        where lower(trim(coalesce(follow_up_status, ''))) = 'pending'
          and follow_up_date < (now() at time zone 'Asia/Bahrain')::date),
      'requiredReports', (select count(*)::integer from public.crm_appointments
        where appointment_date <= (now() at time zone 'Asia/Bahrain')::date
          and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'
          and lower(trim(coalesce(report_status, ''))) <> 'filed'),
      'lowStockItems', (select count(*)::integer from public.crm_inventory_items
        where lower(trim(coalesce(status, ''))) = 'active' and quantity_on_hand <= minimum_level),
      'todayExpenses', coalesce((select sum(amount) from public.crm_technician_expenses
        where expense_date = (now() at time zone 'Asia/Bahrain')::date), 0),
      'today', to_char((now() at time zone 'Asia/Bahrain')::date, 'YYYY-MM-DD')
    ) as value
  )
  select jsonb_build_object(
    'reference', jsonb_build_object(
      'services', coalesce((select values from setting_groups where category = 'Services'), '[]'::jsonb),
      'serviceCodes', coalesce((select codes from setting_groups where category = 'Services'), '[]'::jsonb),
      'areas', coalesce((select values from setting_groups where category = 'Areas'), '[]'::jsonb),
      'employees', coalesce((select values from setting_groups where category = 'Employees'), '[]'::jsonb),
      'leadSources', coalesce((select values from setting_groups where category = 'Lead Sources'), '[]'::jsonb),
      'customerTypes', coalesce((select values from setting_groups where category = 'Customer Types'), '[]'::jsonb),
      'contactStatuses', coalesce((select values from setting_groups where category = 'Contact Statuses'), '[]'::jsonb),
      'appointmentStatuses', coalesce((select values from setting_groups where category = 'Appointment Statuses'), '[]'::jsonb),
      'paymentStatuses', coalesce((select values from setting_groups where category = 'Payment Statuses'), '[]'::jsonb),
      'paymentMethods', coalesce((select values from setting_groups where category = 'Payment Methods'), '[]'::jsonb),
      'visitStatuses', coalesce((select values from setting_groups where category = 'Visit Statuses'), '[]'::jsonb),
      'notCompletedReasons', coalesce((select values from setting_groups where category = 'Not Completed Reasons'), '[]'::jsonb),
      'expenseCategories', coalesce((select values from setting_groups where category = 'Expense Categories'), '[]'::jsonb),
      'inventoryCategories', coalesce((select values from setting_groups where category = 'Inventory Categories'), '[]'::jsonb),
      'inventoryUnits', coalesce((select values from setting_groups where category = 'Inventory Units'), '[]'::jsonb),
      'technicianDetails', (select value from active_technicians)
    ),
    'summary', (select value from summary)
  );
$$;
-- Recreated from 018 with one added column, so the office reports screen and
-- its detail view can show the reason the technician chose.
create or replace function public.crm_visit_reports_dashboard(
  p_query text default '', p_date_from date default null, p_date_to date default null,
  p_technician_id text default '', p_visit_status text default '',
  p_offset integer default 0, p_limit integer default 100
)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with input as (
    select lower(trim(coalesce(p_query, ''))) as q,
      case when regexp_replace(trim(coalesce(p_query, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce(p_query, '')), '[^0-9]', '', 'g') else '' end as q_digits,
      greatest(coalesce(p_offset, 0), 0) as wanted_offset,
      least(greatest(coalesce(p_limit, 100), 1), 250) as wanted_limit
  ), base as (
    select r.report_id, r.appointment_id, r.customer_id,
      coalesce(a.customer_name, c.customer_name, '') as customer_name,
      coalesce(a.phone, c.phone, '') as phone,
      a.appointment_date, coalesce(a.service_type, '') as service_type,
      coalesce(a.visit_address, c.address, '') as visit_address,
      r.technician_id, r.technician_name, r.visit_status,
      r.service_completed, r.payment_received, r.collected_amount, r.payment_method,
      r.technician_notes, r.materials_summary, r.photo_file_links, r.voice_note_links,
      r.created_by, r.created_date, r.customer_signature_link, r.warranty_months,
      r.not_completed_reason,
      r.last_updated, r.updated_by, r.source_row, r.source_payload,
      coalesce(a.appointment_date, (r.created_date at time zone 'Asia/Bahrain')::date) as report_date
    from public.crm_visit_reports r
    left join public.crm_appointments a on a.appointment_id = r.appointment_id
    left join public.crm_customers c on c.customer_id = r.customer_id
  ), filtered as (
    select base.* from base cross join input
    where (input.q = ''
      or (input.q_digits <> '' and public.crm_phone_matches(phone, input.q_digits))
      or lower(concat_ws(' ', report_id, appointment_id, customer_id, customer_name,
        phone, technician_name, service_type, technician_notes)) like '%' || input.q || '%')
      and (p_date_from is null or report_date >= p_date_from)
      and (p_date_to is null or report_date <= p_date_to)
      and (trim(coalesce(p_technician_id, '')) = '' or lower(trim(coalesce(technician_id, ''))) = lower(trim(p_technician_id)))
      and (trim(coalesce(p_visit_status, '')) = '' or lower(trim(coalesce(visit_status, ''))) = lower(trim(p_visit_status)))
  ), page as (
    select filtered.* from filtered cross join input
    order by report_date desc nulls last,
      coalesce(source_payload ->> 'Created Date', created_date::text) collate "C" desc nulls last,
      source_row asc
    offset (select wanted_offset from input)
    limit (select wanted_limit from input)
  ), totals as (
    select count(*)::integer as total,
      count(*) filter (where service_completed is true)::integer as completed,
      count(*) filter (where payment_received is true)::integer as paid,
      coalesce(sum(collected_amount), 0) as total_collected
    from filtered
  )
  select jsonb_build_object(
    'reports', coalesce((select jsonb_agg(to_jsonb(page)
      order by report_date desc nulls last,
        coalesce(source_payload ->> 'Created Date', created_date::text) collate "C" desc nulls last,
        source_row asc) from page), '[]'::jsonb),
    'counts', jsonb_build_object('total', totals.total, 'completed', totals.completed, 'paid', totals.paid),
    'totalCollected', totals.total_collected,
    'offset', greatest(coalesce(p_offset, 0), 0),
    'limit', least(greatest(coalesce(p_limit, 100), 1), 250),
    'hasMore', greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 100), 1), 250) < totals.total,
    'truncated', false
  ) from totals;
$$;

revoke all on function public.crm_visit_reports_dashboard(text, date, date, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.crm_visit_reports_dashboard(text, date, date, text, text, integer, integer) to service_role;

create or replace function public.crm_manager_dashboard_insights(
  p_start date,
  p_end date,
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
  with bounds as (
    -- A defensive ceiling on the day axis. The dashboard asks for a month, but
    -- a wider window must shorten the CHART, never silently drop rows from the
    -- totals - so the same ceiling is applied to the data below.
    select p_start as win_start,
           least(p_end, p_start + 61) as win_end,
           p_prev_start as prev_start,
           p_prev_end as prev_end,
           date_trunc('month', p_start)::date as month_start,
           (date_trunc('month', p_start) + interval '1 month' - interval '1 day')::date as month_end,
           (date_trunc('month', p_start) - interval '5 months')::date as six_start
  ), base_appts as (
    -- ONE ranged read of appointments, both windows in a single pass.
    select a.appointment_id, a.appointment_date, a.customer_id, a.service_type,
      a.visit_address, a.booking_employees,
      -- Older bookings recorded one employee in Created By; newer ones use the
      -- Booking Employees list. Both have to be read or half the month's work
      -- shows up as "غير محدد". A login address or the web app's own name is
      -- not a person and is deliberately not treated as one.
      case when crm_norm_name(a.created_by) is not null
            and position('@' in a.created_by) = 0
            and lower(btrim(a.created_by)) <> 'crm web app'
        then crm_norm_name(a.created_by) end as created_by_name,
      crm_norm_name(a.technician_vehicle) as technician,
      lower(btrim(coalesce(a.visit_type, ''))) as visit_type,
      (a.appointment_date between b.win_start and b.win_end) as in_cur,
      (a.appointment_date between b.prev_start and b.prev_end) as in_prev,
      (lower(btrim(coalesce(a.appointment_status, ''))) = 'cancelled') as cancelled
    from public.crm_appointments a cross join bounds b
    where a.appointment_date between b.win_start and b.win_end
       or a.appointment_date between b.prev_start and b.prev_end
  ), base_reports as (
    -- ONE read of the reports for exactly those appointments. appointment_id is
    -- the primary key of crm_appointments, so this join cannot fan out.
    select distinct on (r.appointment_id)
      r.appointment_id, r.visit_status, r.collected_amount, r.not_completed_reason
    from public.crm_visit_reports r
    join base_appts a on a.appointment_id = r.appointment_id
    order by r.appointment_id, r.created_date desc nulls last, r.source_row desc nulls last
  ), base_visits as (
    -- The one table every section below reads.
    select a.*,
      (rp.appointment_id is not null) as has_report,
      (lower(btrim(coalesce(rp.visit_status, ''))) = 'completed') as completed,
      crm_norm_name(rp.not_completed_reason) as reason,
      coalesce(rp.collected_amount, 0)::numeric as collected
    from base_appts a
    left join base_reports rp on rp.appointment_id = a.appointment_id
  ), scored as (
    -- The agreed money rules, applied once so no section can drift from them.
    select v.*,
      (v.completed and not v.cancelled) as counts_completed,
      (case when v.completed and not v.cancelled then v.collected else 0 end) as money,
      (v.completed and not v.cancelled
        and (v.collected > 0 or v.visit_type not in ('complaint', 'inspection'))) as charging
    from base_visits v
  ), whatsapp_customers as (
    -- Customers the WhatsApp inbox produced. Used to answer "how much of this
    -- employee's work came from WhatsApp" without a second pass over leads.
    select distinct l.converted_customer_id as customer_id
    from public.crm_leads l
    where coalesce(l.converted_customer_id, '') <> ''
  )

  -- ============================ employees =================================
  , emp_rows as (
    -- booking_employees is a comma separated list; a visit booked by two people
    -- counts in full for both, which is the rule the office asked for.
    select s.in_cur, s.in_prev, s.cancelled, s.counts_completed, s.money, e.employee,
      (w.customer_id is not null) as from_whatsapp
    from scored s
    left join whatsapp_customers w on w.customer_id = s.customer_id
    cross join lateral (
      select coalesce(
        (select array_agg(distinct n) from (
           select crm_norm_name(x) as n
           from unnest(string_to_array(coalesce(s.booking_employees, ''), ',')) as t(x)
         ) q where q.n is not null),
        case when s.created_by_name is not null then array[s.created_by_name] end,
        array['غير محدد']::text[]) as names
    ) n
    cross join lateral unnest(n.names) as e(employee)
  ), emp_agg as (
    select employee,
      count(*) filter (where in_cur)::integer as bookings,
      count(*) filter (where in_prev)::integer as bookings_prev,
      count(*) filter (where in_cur and counts_completed)::integer as completed,
      count(*) filter (where in_cur and from_whatsapp)::integer as from_whatsapp,
      round(coalesce(sum(money) filter (where in_cur), 0), 3) as collected
    from emp_rows
    group by employee
  ), emp_total as (
    select coalesce(sum(bookings), 0)::integer as bookings from emp_agg
  ), emp_top as (
    select employee, bookings, bookings_prev, completed, collected, from_whatsapp,
      -- NULL, not 0: an employee with no bookings this month has no rate, and
      -- the screen must not show that as a 0% failure.
      case when bookings > 0
        then round(100.0 * completed::numeric / bookings::numeric, 1) end as completion_rate,
      case when (select bookings from emp_total) > 0
        then round(100.0 * bookings::numeric / (select bookings from emp_total)::numeric, 1) end as share
    from emp_agg
    where bookings > 0 or bookings_prev > 0
    order by bookings desc, collected desc, employee asc
    limit 12
  )

  -- ============================ technicians ===============================
  , tech_agg as (
    select coalesce(s.technician, 'غير محدد') as technician,
      count(*) filter (where s.in_cur)::integer as visits,
      count(*) filter (where s.in_cur and s.counts_completed)::integer as completed,
      round(coalesce(sum(s.money) filter (where s.in_cur), 0), 3) as collected,
      count(*) filter (where s.in_cur and s.charging)::integer as charging_visits,
      count(*) filter (where s.in_cur and not s.cancelled
        and s.appointment_date <= p_today and not s.has_report)::integer as missing_reports
    from scored s
    where s.in_cur
    group by 1
  ), tech_top as (
    select t.technician, t.visits, t.completed, t.collected, t.missing_reports,
      crm_norm_name(d.vehicle) as vehicle,
      case when t.visits > 0 then round(100.0 * t.completed::numeric / t.visits::numeric, 1) end as completion_rate,
      case when t.charging_visits > 0 then round(t.collected / t.charging_visits, 3) end as avg_visit
    from tech_agg t
    left join public.crm_technicians d on crm_norm_name(d.name) = t.technician
    order by t.visits desc, t.collected desc, t.technician asc
    limit 12
  )

  -- ============================ daily trend ===============================
  , trend_days as (
    select generate_series(b.win_start, b.win_end, interval '1 day')::date as day from bounds b
  ), trend_agg as (
    select s.appointment_date as day,
      count(*)::integer as appointments,
      round(coalesce(sum(s.money), 0), 3) as collected
    from scored s
    where s.in_cur
    group by 1
  )

  -- ======================= six-month revenue history ======================
  , six_appts as (
    -- The second and last ranged read. Six months of a small business is a few
    -- hundred rows, and appointment_date is indexed.
    select a.appointment_id,
      date_trunc('month', a.appointment_date)::date as month,
      (lower(btrim(coalesce(a.appointment_status, ''))) = 'cancelled') as cancelled
    from public.crm_appointments a cross join bounds b
    where a.appointment_date between b.six_start and b.month_end
  ), six_reports as (
    select distinct on (r.appointment_id) r.appointment_id, r.visit_status, r.collected_amount
    from public.crm_visit_reports r
    join six_appts a on a.appointment_id = r.appointment_id
    order by r.appointment_id, r.created_date desc nulls last, r.source_row desc nulls last
  ), six_agg as (
    select a.month,
      count(*)::integer as appointments,
      round(coalesce(sum(case
        when not a.cancelled and lower(btrim(coalesce(rp.visit_status, ''))) = 'completed'
        then coalesce(rp.collected_amount, 0) else 0 end), 0), 3) as collected
    from six_appts a
    left join six_reports rp on rp.appointment_id = a.appointment_id
    group by 1
  ), six_months as (
    select generate_series(b.six_start, b.month_start, interval '1 month')::date as month from bounds b
  )

  -- ============================ visit outcomes ============================
  , outcome_stats as (
    select
      count(*)::integer as total,
      count(*) filter (where counts_completed)::integer as completed,
      count(*) filter (where not cancelled and has_report and not completed)::integer as not_completed,
      count(*) filter (where cancelled)::integer as cancelled,
      -- Everything with no report yet: today's later jobs, tomorrow's jobs, and
      -- the ones a technician still owes. Shown separately so the completion
      -- rate is never quietly flattered by hiding them.
      count(*) filter (where not cancelled and not has_report)::integer as awaiting
    from scored where in_cur
  ), reason_rows as (
    select coalesce(reason, 'بدون سبب مسجّل') as reason, count(*)::integer as visits
    from scored
    where in_cur and not cancelled and has_report and not completed
    group by 1
    order by 2 desc, 1 asc
    limit 8
  )

  -- ============================ service mix ===============================
  , svc_agg as (
    -- The whole service string is one label. A visit sold as "صراصير + وزغ" is
    -- one visit for one price; splitting it would count the same money twice.
    select coalesce(crm_norm_name(s.service_type), 'غير محدد') as label,
      count(*) filter (where s.counts_completed)::integer as visits,
      round(coalesce(sum(s.money), 0), 3) as collected
    from scored s
    where s.in_cur and not s.cancelled
    group by 1
  ), svc_total as (
    select coalesce(sum(visits), 0)::integer as visits, coalesce(sum(collected), 0) as collected,
      count(*)::integer as labels
    from svc_agg
  ), svc_top as (
    select label, visits, collected from svc_agg
    order by collected desc, visits desc, label asc
    limit 10
  )

  -- ============================ geography =================================
  , geo_rows as (
    select coalesce(
        crm_block_of(s.visit_address),
        crm_block_of(c.address),
        crm_norm_name(translate(coalesce(c.block, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')),
        crm_norm_name(c.area),
        'غير محدد') as block,
      coalesce(crm_norm_name(c.area), crm_norm_name(c.governorate), 'غير محددة') as area,
      s.counts_completed, s.money
    from scored s
    left join public.crm_customers c on c.customer_id = s.customer_id
    where s.in_cur and not s.cancelled
  ), geo_top as (
    select block,
      count(*)::integer as visits,
      round(coalesce(sum(money), 0), 3) as collected
    from geo_rows
    group by 1
    order by 2 desc, 3 desc, 1 asc
    limit 10
  ), area_top as (
    select area,
      count(*)::integer as visits,
      round(coalesce(sum(money), 0), 3) as collected
    from geo_rows
    group by 1
    order by 2 desc, 3 desc, 1 asc
    limit 10
  )

  -- ============================ today =====================================
  , today_rows as (
    select a.appointment_id, a.start_time, a.customer_name, a.service_type,
      crm_norm_name(a.technician_vehicle) as technician,
      btrim(coalesce(a.appointment_status, '')) as status,
      (r.appointment_id is not null) as has_report,
      (lower(btrim(coalesce(r.visit_status, ''))) = 'completed') as completed
    from public.crm_appointments a
    left join lateral (
      select r2.appointment_id, r2.visit_status
      from public.crm_visit_reports r2
      where r2.appointment_id = a.appointment_id
      order by r2.created_date desc nulls last, r2.source_row desc nulls last
      limit 1
    ) r on true
    where a.appointment_date = p_today
    order by a.start_time nulls last, a.day_order nulls last, a.appointment_id
    limit 20
  )

  -- ============================ contracts =================================
  , contract_rows as (
    select c.contract_id, c.price_per_visit, c.end_date,
      (lower(btrim(coalesce(c.contract_status, ''))) = 'active'
        and (c.end_date is null or c.end_date >= p_today)) as active,
      case
        when coalesce(c.frequency_months, 0) > 0 then 12.0 / c.frequency_months
        when coalesce(c.frequency_days, 0) > 0 then 365.0 / c.frequency_days
        else 1
      end as visits_per_year
    from public.crm_annual_contracts c
  ), contract_stats as (
    select
      count(*) filter (where active)::integer as active,
      count(*) filter (where active and end_date is not null
        and end_date between p_today and (p_today + 60))::integer as expiring_60,
      round(coalesce(sum(price_per_visit * visits_per_year) filter (where active), 0), 3) as annual_value
    from contract_rows
  ), contract_visits as (
    -- Contract work still standing between today and the end of the month.
    select count(*)::integer as due
    from public.crm_appointments a cross join bounds b
    where coalesce(a.contract_id, '') <> ''
      -- Anchored to the SELECTED month, not to today: reading October in August
      -- must not sweep in August's and September's outstanding contract visits.
      -- A month already finished yields an empty range, which is the honest
      -- answer to "what is still left" for a month that is over.
      and a.appointment_date between greatest(p_today, b.month_start) and b.month_end
      and lower(btrim(coalesce(a.appointment_status, ''))) not in ('cancelled', 'completed')
  )

  -- ============================ leads funnel ==============================
  , lead_base as (
    -- ONE pass over crm_leads. Window membership and the all-time flag are both
    -- decided here so nothing needs a second scan.
    select l.lead_id, l.call_done, l.converted_customer_id,
      btrim(coalesce(l.lead_result, '')) as lead_result,
      crm_norm_name(l.last_action_by) as action_by,
      ((l.created_at at time zone 'Asia/Bahrain')::date between p_start and p_end) as created_in_win,
      ((l.last_action_at at time zone 'Asia/Bahrain')::date between p_start and p_end) as acted_in_win,
      (l.last_action_at is null) as never_touched
    from public.crm_leads l
  ), lead_stats as (
    select
      count(*) filter (where created_in_win)::integer as created,
      count(*) filter (where created_in_win and call_done)::integer as called,
      -- Each step below is a SUBSET of the one above it by construction, so the
      -- funnel can never widen as it goes down and read as a broken chart.
      count(*) filter (where created_in_win and call_done
        and lead_result in ('Interested', 'Potential', 'Follow Up Later', 'Booked'))::integer as interested,
      count(*) filter (where created_in_win and call_done and lead_result = 'Booked')::integer as booked,
      -- Kept from the earlier version: this is "matched to a customer record",
      -- which the phone sync can do without anyone picking up the phone. It is
      -- NOT the funnel's booking step, and is labelled differently on screen.
      count(*) filter (where created_in_win and coalesce(converted_customer_id, '') <> '')::integer as converted,
      count(*) filter (where acted_in_win)::integer as worked,
      -- All-time on purpose: "nobody has ever rung this number" is not a fact
      -- about one month, and labelling it as one would be a lie.
      count(*) filter (where never_touched)::integer as never_contacted_all_time,
      count(*)::integer as all_leads
    from lead_base
  ), lead_results as (
    select coalesce(nullif(lead_result, ''), 'بدون نتيجة') as result, count(*)::integer as leads
    from lead_base
    where created_in_win
    group by 1
    order by 2 desc, 1 asc
    limit 8
  ), lead_people as (
    -- Stale rows carry a login email in last_action_by; that is not a person.
    select action_by as name, count(*)::integer as worked
    from lead_base
    where acted_in_win and action_by is not null and position('@' in action_by) = 0
    group by 1
    order by 2 desc, 1 asc
    limit 10
  )

  select jsonb_build_object(
    'window', jsonb_build_object(
      'start', (select win_start from bounds), 'end', (select win_end from bounds),
      'monthStart', (select month_start from bounds), 'monthEnd', (select month_end from bounds),
      'today', p_today),
    'employees', jsonb_build_object(
      'cap', 12,
      'total', (select bookings from emp_total),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'name', employee, 'bookings', bookings, 'bookingsPrev', bookings_prev,
          'completed', completed, 'completionRate', completion_rate, 'collected', collected,
          'fromWhatsapp', from_whatsapp, 'share', share)
          order by bookings desc, collected desc, employee asc) from emp_top), '[]'::jsonb)
    ),
    'technicians', jsonb_build_object(
      'cap', 12,
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'name', technician, 'visits', visits, 'completed', completed,
          'completionRate', completion_rate, 'collected', collected,
          'avgVisit', avg_visit, 'missingReports', missing_reports, 'vehicle', vehicle)
          order by visits desc, collected desc, technician asc) from tech_top), '[]'::jsonb)
    ),
    'trend', coalesce((select jsonb_agg(jsonb_build_object(
        'day', d.day,
        'appointments', coalesce(t.appointments, 0),
        'collected', coalesce(t.collected, 0)) order by d.day)
      from trend_days d left join trend_agg t on t.day = d.day), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object(
        'month', to_char(m.month, 'YYYY-MM'),
        'appointments', coalesce(g.appointments, 0),
        'collected', coalesce(g.collected, 0)) order by m.month)
      from six_months m left join six_agg g on g.month = m.month), '[]'::jsonb),
    'outcomes', jsonb_build_object(
      'total', (select total from outcome_stats),
      'completed', (select completed from outcome_stats),
      'notCompleted', (select not_completed from outcome_stats),
      'cancelled', (select cancelled from outcome_stats),
      'awaiting', (select awaiting from outcome_stats),
      'reasons', coalesce((select jsonb_agg(jsonb_build_object('reason', reason, 'visits', visits)
        order by visits desc, reason asc) from reason_rows), '[]'::jsonb)
    ),
    'today', coalesce((select jsonb_agg(jsonb_build_object(
        -- substring, not to_char: to_char has no `time` overload and only works
        -- here through an implicit cast to interval. This says what it means.
        'id', appointment_id, 'time', substring(start_time::text from 1 for 5),
        'customer', customer_name, 'service', service_type,
        'technician', technician, 'status', status,
        'hasReport', has_report, 'completed', completed)
        order by start_time nulls last, appointment_id) from today_rows), '[]'::jsonb),
    'contracts', jsonb_build_object(
      'active', (select active from contract_stats),
      'expiring60', (select expiring_60 from contract_stats),
      'annualValue', (select annual_value from contract_stats),
      'visitsDue', (select due from contract_visits)
    ),
    'serviceMix', jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'label', label, 'visits', visits, 'collected', collected)
          order by collected desc, visits desc, label asc) from svc_top), '[]'::jsonb),
      -- The tail is what the totals say is left over, never a re-sum of rows,
      -- so an appointment can never be counted in both.
      'otherVisits', greatest((select visits from svc_total) - coalesce((select sum(visits) from svc_top), 0), 0),
      'otherCollected', greatest((select collected from svc_total) - coalesce((select sum(collected) from svc_top), 0), 0),
      'totalVisits', (select visits from svc_total),
      'totalCollected', (select collected from svc_total),
      'labels', (select labels from svc_total)
    ),
    'geography', coalesce((select jsonb_agg(jsonb_build_object(
        'block', block, 'visits', visits, 'collected', collected)
        order by visits desc, collected desc, block asc) from geo_top), '[]'::jsonb),
    'areas', coalesce((select jsonb_agg(jsonb_build_object(
        'area', area, 'visits', visits, 'collected', collected)
        order by visits desc, collected desc, area asc) from area_top), '[]'::jsonb),
    'leads', jsonb_build_object(
      'created', (select created from lead_stats),
      'called', (select called from lead_stats),
      'interested', (select interested from lead_stats),
      'booked', (select booked from lead_stats),
      'converted', (select converted from lead_stats),
      'worked', (select worked from lead_stats),
      'neverContactedAllTime', (select never_contacted_all_time from lead_stats),
      'allLeads', (select all_leads from lead_stats),
      'conversionRate', (select case when created > 0
        then round(100.0 * booked::numeric / created::numeric, 2) end from lead_stats),
      'matchRate', (select case when created > 0
        then round(100.0 * converted::numeric / created::numeric, 1) end from lead_stats),
      'results', coalesce((select jsonb_agg(jsonb_build_object('result', result, 'leads', leads)
        order by leads desc, result asc) from lead_results), '[]'::jsonb),
      'byEmployee', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'worked', worked)
        order by worked desc, name asc) from lead_people), '[]'::jsonb)
    )
  );
$$;

revoke all on function public.crm_manager_dashboard_insights(date, date, date, date, date)
  from public, anon, authenticated;
grant execute on function public.crm_manager_dashboard_insights(date, date, date, date, date) to service_role;

commit;
