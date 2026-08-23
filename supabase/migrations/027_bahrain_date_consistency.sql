-- Date filters must agree with the dates shown on screen.
--
-- crm_customers.created_date and crm_leads.created_at are timestamptz. Reading
-- them as a plain ::date uses UTC, which is three hours behind Bahrain, so a
-- customer registered at 00:30 on 1 May was filtered as 30 April (or the other
-- way round) and the list disagreed with the filter that produced it.
-- Every date comparison is now taken in Asia/Bahrain, the same clock the office
-- reads and the same one the DTOs now format with.
begin;

create or replace function public.crm_leads_dashboard(
  p_query text default '',
  p_status text default '',
  p_direction text default '',
  p_date_from date default null,
  p_date_to date default null,
  p_action_by text default '',
  p_acted_from date default null,
  p_acted_to date default null,
  p_from_no integer default 0,
  p_sort_by text default 'number',
  p_offset integer default 0,
  p_limit integer default 200
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with input as (
    select lower(trim(coalesce(p_query, ''))) as q,
      case when regexp_replace(trim(coalesce(p_query, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce(p_query, '')), '[^0-9]', '', 'g') else '' end as q_digits,
      greatest(coalesce(p_offset, 0), 0) as row_offset,
      least(greatest(coalesce(p_limit, 200), 1), 500) as row_limit,
      (now() at time zone 'Asia/Bahrain')::date as today
  ), filtered as (
    select lead.*
    from public.crm_leads lead cross join input
    where (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(lead.status, ''))) = lower(trim(p_status)))
      and (trim(coalesce(p_direction, '')) = '' or lower(trim(coalesce(lead.direction, ''))) = lower(trim(p_direction)))
      and (p_date_from is null or (lead.created_at at time zone 'Asia/Bahrain')::date >= p_date_from)
      and (p_date_to is null or (lead.created_at at time zone 'Asia/Bahrain')::date <= p_date_to)
      and (trim(coalesce(p_action_by, '')) = ''
        or lower(trim(coalesce(lead.last_action_by, ''))) = lower(trim(p_action_by)))
      and (p_acted_from is null or (lead.last_action_at at time zone 'Asia/Bahrain')::date >= p_acted_from)
      and (p_acted_to is null or (lead.last_action_at at time zone 'Asia/Bahrain')::date <= p_acted_to)
      and (coalesce(p_from_no, 0) = 0 or coalesce(lead.lead_no, 0) >= p_from_no)
      and (input.q = ''
        or (input.q_digits <> '' and public.crm_phone_matches(lead.whatsapp_number, input.q_digits))
        or lower(concat_ws(' ', lead.lead_id, lead.customer_name, lead.display_name, lead.whatsapp_number,
          lead.last_message, lead.notes, lead.status, lead.lead_result, lead.last_action_by)) like '%' || input.q || '%')
  ), ordered as (
    select filtered.*
    from filtered
    order by
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then
        case when whatsapp_sort is null then 999999999::numeric else whatsapp_sort end
      end asc,
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp'
        then coalesce(last_contact_date, created_at)
      end desc nulls last,
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then source_row end desc,
      case when lower(trim(coalesce(p_sort_by, ''))) <> 'whatsapp'
        then case when coalesce(lead_no, 0) = 0 then 999999999 else lead_no end
      end asc,
      case when lower(trim(coalesce(p_sort_by, ''))) <> 'whatsapp' then source_row end asc
  ), page as (
    select ordered.* from ordered cross join input
    offset (select row_offset from input)
    limit (select row_limit from input)
  ), filtered_counts as (
    select
      count(*)::integer as total,
      count(*) filter (where lower(trim(coalesce(status, ''))) = 'new')::integer as new_leads,
      count(*) filter (where lower(trim(coalesce(status, ''))) = 'existing customer')::integer as existing_customers,
      count(*) filter (where lower(trim(coalesce(lead_result, ''))) = 'potential'
        or lower(trim(coalesce(status, ''))) = 'potential')::integer as potential,
      count(*) filter (where lower(trim(coalesce(direction, ''))) = 'incoming')::integer as inbound,
      count(*) filter (where lower(trim(coalesce(direction, ''))) = 'outgoing')::integer as outbound
    from filtered
  ), all_stats as (
    select
      count(*)::integer as all_leads,
      count(*) filter (where last_action_at is null)::integer as never_worked,
      count(*) filter (where (last_action_at at time zone 'Asia/Bahrain')::date =
        (now() at time zone 'Asia/Bahrain')::date)::integer as worked_today,
      count(*) filter (where coalesce(lead_no, 0) = 0)::integer as unnumbered
    from public.crm_leads
  ), employees as (
    select coalesce(jsonb_agg(last_action_by order by last_action_by), '[]'::jsonb) as value
    from (
      select distinct trim(last_action_by) as last_action_by
      from public.crm_leads
      where trim(coalesce(last_action_by, '')) <> ''
    ) names
  ), today_by_employee as (
    select coalesce(jsonb_agg(jsonb_build_object('name', employee, 'count', total) order by employee), '[]'::jsonb) as value
    from (
      select coalesce(nullif(trim(last_action_by), ''), '—') as employee, count(*)::integer as total
      from public.crm_leads
      where (last_action_at at time zone 'Asia/Bahrain')::date = (now() at time zone 'Asia/Bahrain')::date
      group by 1
    ) rows
  )
  select jsonb_build_object(
    'leads', coalesce((select jsonb_agg(to_jsonb(page)) from page), '[]'::jsonb),
    'totalMatches', filtered_counts.total,
    'offset', (select row_offset from input),
    'hasMore', (select row_offset from input) + (select count(*) from page) < filtered_counts.total,
    'counts', jsonb_build_object(
      'total', filtered_counts.total,
      'newLeads', filtered_counts.new_leads,
      'existingCustomers', filtered_counts.existing_customers,
      'potential', filtered_counts.potential,
      'inbound', filtered_counts.inbound,
      'outbound', filtered_counts.outbound
    ),
    'progress', jsonb_build_object(
      'today', (select today from input),
      'allLeads', all_stats.all_leads,
      'workedToday', all_stats.worked_today,
      'neverWorked', all_stats.never_worked,
      'byEmployeeToday', (select value from today_by_employee)
    ),
    'employees', (select value from employees),
    'unnumbered', all_stats.unnumbered,
    'sortBy', case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then 'whatsapp' else 'number' end
  )
  from filtered_counts, all_stats;
$$;

revoke all on function public.crm_leads_dashboard(text, text, text, date, date, text, date, date, integer, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.crm_leads_dashboard(text, text, text, date, date, text, date, date, integer, text, integer, integer)
  to service_role;

commit;
