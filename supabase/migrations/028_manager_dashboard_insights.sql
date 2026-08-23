-- Manager dashboard, phases 2-5: booking performance, crew performance, daily
-- trend, service mix, geography and the WhatsApp funnel.
--
-- WHY A SECOND FUNCTION RATHER THAN A BIGGER FIRST ONE
-- crm_manager_dashboard_kpis is what the manager stares at while the page
-- opens, and it is fast. These figures are richer and heavier, so they live in
-- their own call which the browser fires in PARALLEL and paints when it lands.
-- The headline numbers never wait for the analysis.
--
-- WHY ONE SHARED BASE
-- Written section by section, each block would scan crm_appointments and
-- crm_visit_reports for itself - four scans of each table in one statement.
-- Everything below reads from base_visits, which is built ONCE: one ranged read
-- of appointments covering both windows, and one read of the reports belonging
-- to exactly those appointments.
begin;

-- Serves the "latest report per appointment" ordering used here and elsewhere.
-- NULLS LAST is written out on purpose: DESC defaults to NULLS FIRST, which
-- would let a report with no created_date outrank a real one.
create index if not exists crm_visit_reports_latest_per_appointment_idx
  on public.crm_visit_reports (appointment_id, created_date desc nulls last, source_row desc nulls last);

create index if not exists crm_appointments_date_idx
  on public.crm_appointments (appointment_date);

create index if not exists crm_leads_created_at_idx
  on public.crm_leads (created_at);

-- Collapses every kind of whitespace - including the non-breaking space that
-- arrives with pasted WhatsApp text - and returns NULL for an empty result, so
-- " شادي " and "شادي" are one person and "" is nobody.
create or replace function public.crm_norm_name(p_value text)
returns text
language sql
immutable
as $$
  select nullif(btrim(regexp_replace(coalesce(p_value, ''), '[[:space:]' || chr(160) || ']+', ' ', 'g')), '');
$$;

-- The block number out of an address line like "شقة 1، مبنى 1660، طريق 3352، مجمع 633".
-- Arabic-Indic digits are folded to Latin first, and only the FIRST run of
-- digits after the keyword is taken - "633 A2" is block 633, not 6332.
create or replace function public.crm_block_of(p_address text)
returns text
language sql
immutable
as $$
  with folded as (
    select translate(coalesce(p_address, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789') as a
  )
  select coalesce(
    (select (regexp_match(a, 'مجمع[^0-9]{0,4}([0-9]{1,6})'))[1] from folded),
    (select (regexp_match(a, '(?i)block[^0-9]{0,4}([0-9]{1,6})'))[1] from folded)
  );
$$;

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
           p_prev_end as prev_end
  ), base_appts as (
    -- ONE ranged read of appointments, both windows in a single pass.
    select a.appointment_id, a.appointment_date, a.customer_id, a.service_type,
      a.visit_address, a.booking_employees,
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
      r.appointment_id, r.visit_status, r.collected_amount
    from public.crm_visit_reports r
    join base_appts a on a.appointment_id = r.appointment_id
    order by r.appointment_id, r.created_date desc nulls last, r.source_row desc nulls last
  ), base_visits as (
    -- The one table every section below reads.
    select a.*,
      (rp.appointment_id is not null) as has_report,
      (lower(btrim(coalesce(rp.visit_status, ''))) = 'completed') as completed,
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
  )

  -- ============================ employees =================================
  , emp_rows as (
    -- booking_employees is a comma separated list; a visit booked by two people
    -- counts in full for both, which is the rule the office asked for.
    select s.in_cur, s.in_prev, s.cancelled, s.counts_completed, s.money, e.employee
    from scored s
    cross join lateral (
      select coalesce(
        (select array_agg(distinct n) from (
           select crm_norm_name(x) as n
           from unnest(string_to_array(coalesce(s.booking_employees, ''), ',')) as t(x)
         ) q where q.n is not null),
        array['غير محدد']::text[]) as names
    ) n
    cross join lateral unnest(n.names) as e(employee)
  ), emp_agg as (
    select employee,
      count(*) filter (where in_cur)::integer as bookings,
      count(*) filter (where in_prev)::integer as bookings_prev,
      count(*) filter (where in_cur and counts_completed)::integer as completed,
      round(coalesce(sum(money) filter (where in_cur), 0), 3) as collected
    from emp_rows
    group by employee
  ), emp_top as (
    select employee, bookings, bookings_prev, completed, collected,
      -- NULL, not 0: an employee with no bookings this month has no rate, and
      -- the screen must not show that as a 0% failure.
      case when bookings > 0
        then round(100.0 * completed::numeric / bookings::numeric, 1) end as completion_rate
    from emp_agg
    where bookings > 0 or bookings_prev > 0
    order by collected desc, bookings desc, employee asc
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
    select technician, visits, completed, collected, missing_reports,
      case when visits > 0 then round(100.0 * completed::numeric / visits::numeric, 1) end as completion_rate,
      case when charging_visits > 0 then round(collected / charging_visits, 3) end as avg_visit
    from tech_agg
    order by visits desc, collected desc, technician asc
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
  )

  -- ============================ leads funnel ==============================
  , lead_base as (
    -- ONE pass over crm_leads. Window membership and the all-time flag are both
    -- decided here so nothing needs a second scan.
    select l.lead_id, l.call_done, l.converted_customer_id, l.lead_result,
      crm_norm_name(l.last_action_by) as action_by,
      ((l.created_at at time zone 'Asia/Bahrain')::date between p_start and p_end) as created_in_win,
      ((l.last_action_at at time zone 'Asia/Bahrain')::date between p_start and p_end) as acted_in_win,
      (l.last_action_at is null) as never_touched
    from public.crm_leads l
  ), lead_stats as (
    select
      count(*) filter (where created_in_win)::integer as created,
      count(*) filter (where created_in_win and call_done)::integer as called,
      count(*) filter (where created_in_win and coalesce(converted_customer_id, '') <> '')::integer as converted,
      count(*) filter (where acted_in_win)::integer as worked,
      -- All-time on purpose: "nobody has ever rung this number" is not a fact
      -- about one month, and labelling it as one would be a lie.
      count(*) filter (where never_touched)::integer as never_contacted_all_time,
      count(*)::integer as all_leads
    from lead_base
  ), lead_results as (
    select coalesce(lead_result, 'بدون نتيجة') as result, count(*)::integer as leads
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
    'window', jsonb_build_object('start', (select win_start from bounds), 'end', (select win_end from bounds)),
    'employees', jsonb_build_object(
      'cap', 12,
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'name', employee, 'bookings', bookings, 'bookingsPrev', bookings_prev,
          'completed', completed, 'completionRate', completion_rate, 'collected', collected)
          order by collected desc, bookings desc, employee asc) from emp_top), '[]'::jsonb)
    ),
    'technicians', jsonb_build_object(
      'cap', 12,
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'name', technician, 'visits', visits, 'completed', completed,
          'completionRate', completion_rate, 'collected', collected,
          'avgVisit', avg_visit, 'missingReports', missing_reports)
          order by visits desc, collected desc, technician asc) from tech_top), '[]'::jsonb)
    ),
    'trend', coalesce((select jsonb_agg(jsonb_build_object(
        'day', d.day,
        'appointments', coalesce(t.appointments, 0),
        'collected', coalesce(t.collected, 0)) order by d.day)
      from trend_days d left join trend_agg t on t.day = d.day), '[]'::jsonb),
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
    'leads', jsonb_build_object(
      'created', (select created from lead_stats),
      'called', (select called from lead_stats),
      'converted', (select converted from lead_stats),
      'worked', (select worked from lead_stats),
      'neverContactedAllTime', (select never_contacted_all_time from lead_stats),
      'allLeads', (select all_leads from lead_stats),
      'conversionRate', (select case when created > 0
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
revoke all on function public.crm_norm_name(text) from public, anon, authenticated;
revoke all on function public.crm_block_of(text) from public, anon, authenticated;

commit;
