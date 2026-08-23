-- Follow-ups gain a time of day: the office wants "call her back in two
-- hours", not just "some time tomorrow". Lead evaluations now also create a
-- real follow-up row, so the follow-ups page is the one place to chase calls.
begin;

alter table public.crm_leads add column if not exists next_follow_up_time time;
alter table public.crm_follow_ups add column if not exists follow_up_time time;

create or replace function public.crm_followups_dashboard(
  p_query text default '',
  p_status text default 'Pending',
  p_date_from date default null,
  p_date_to date default null,
  p_customer_id text default '',
  p_overdue_only boolean default false,
  p_offset integer default 0,
  p_limit integer default 100
)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with input as (
    select lower(trim(coalesce(p_query, ''))) as q,
      case when regexp_replace(trim(coalesce(p_query, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce(p_query, '')), '[^0-9]', '', 'g') else '' end as q_digits,
      (now() at time zone 'Asia/Bahrain')::date as today,
      (now() at time zone 'Asia/Bahrain')::time as now_time,
      greatest(coalesce(p_offset, 0), 0) as wanted_offset,
      least(greatest(coalesce(p_limit, 100), 1), 250) as wanted_limit
  ), filtered as (
    select f.*
    from public.crm_follow_ups f cross join input
    where (trim(coalesce(p_customer_id, '')) = '' or f.customer_id = trim(p_customer_id))
      and (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(f.follow_up_status, ''))) = lower(trim(p_status)))
      and (p_date_from is null or f.follow_up_date >= p_date_from)
      and (p_date_to is null or f.follow_up_date <= p_date_to)
      -- Overdue counts the clock too: a 2pm follow-up is late at 4pm today,
      -- not tomorrow morning.
      and (p_overdue_only is not true or (lower(trim(coalesce(f.follow_up_status, ''))) = 'pending'
        and (f.follow_up_date < input.today
          or (f.follow_up_date = input.today and f.follow_up_time is not null and f.follow_up_time < input.now_time))))
      and (input.q = ''
        or (input.q_digits <> '' and public.crm_phone_matches(f.phone, input.q_digits))
        or lower(concat_ws(' ', f.follow_up_id, f.customer_id, f.appointment_id, f.lead_id,
          f.customer_name, f.phone, f.reason, f.notes, f.created_by)) like '%' || input.q || '%')
  ), page as (
    select follow_up_id, customer_id, appointment_id, lead_id, customer_name,
      phone, follow_up_date, follow_up_time, follow_up_status, reason, notes, created_by,
      source_row, record_updated_at
    from filtered cross join input
    order by filtered.follow_up_date asc nulls last, filtered.follow_up_time asc nulls last,
      filtered.source_row desc nulls last, filtered.follow_up_id desc
    offset (select wanted_offset from input)
    limit (select wanted_limit from input)
  ), all_counts as (
    select
      count(*)::integer as total,
      count(*) filter (where lower(trim(coalesce(follow_up_status, ''))) = 'pending')::integer as pending,
      count(*) filter (where lower(trim(coalesce(follow_up_status, ''))) = 'pending'
        and (follow_up_date < (select today from input)
          or (follow_up_date = (select today from input) and follow_up_time is not null
            and follow_up_time < (select now_time from input))))::integer as overdue,
      count(*) filter (where lower(trim(coalesce(follow_up_status, ''))) = 'pending'
        and follow_up_date = (select today from input))::integer as due_today
    from public.crm_follow_ups
  ), filtered_count as (
    select count(*)::integer as total from filtered
  )
  select jsonb_build_object(
    'followUps', coalesce((select jsonb_agg(to_jsonb(page)
      order by page.follow_up_date asc nulls last, page.follow_up_time asc nulls last,
        page.source_row desc nulls last, page.follow_up_id desc) from page), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', all_counts.total,
      'pending', all_counts.pending,
      'overdue', all_counts.overdue,
      'dueToday', all_counts.due_today
    ),
    'today', (select today from input),
    'nowTime', to_char((select now_time from input), 'HH24:MI'),
    'total', filtered_count.total,
    'offset', (select wanted_offset from input),
    'limit', (select wanted_limit from input),
    'hasMore', (select wanted_offset from input) + (select count(*) from page) < filtered_count.total
  )
  from all_counts, filtered_count;
$$;

revoke all on function public.crm_followups_dashboard(text, text, date, date, text, boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function public.crm_followups_dashboard(text, text, date, date, text, boolean, integer, integer) to service_role;

commit;
