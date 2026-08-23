-- Phase 4: fast, read-only lead dashboard query.
-- Filtering, totals and ordering happen inside Postgres; the web app receives
-- only the requested page instead of downloading every lead on each refresh.

create index if not exists crm_leads_number_order_idx
  on public.crm_leads(lead_no asc nulls last, source_row asc);
create index if not exists crm_leads_whatsapp_dashboard_order_idx
  on public.crm_leads(whatsapp_sort asc nulls last, (coalesce(last_contact_date, created_at)) desc, source_row desc);
create index if not exists crm_leads_direction_idx on public.crm_leads(direction);
create index if not exists crm_leads_last_action_idx on public.crm_leads(last_action_by, last_action_at);

create or replace function public.crm_phone_matches(stored_value text, query_value text)
returns boolean
language sql
immutable
as $$
  with values_normalized as (
    select
      regexp_replace(coalesce(stored_value, ''), '[^0-9]', '', 'g') as stored_digits,
      regexp_replace(coalesce(query_value, ''), '[^0-9]', '', 'g') as query_digits
  ), variants as (
    select
      array_remove(array[
        stored_digits,
        case when length(stored_digits) = 8 then '973' || stored_digits end,
        case when stored_digits like '973%' and length(stored_digits) > 3 then substring(stored_digits from 4) end,
        case when stored_digits like '0%' and length(stored_digits) > 8 then regexp_replace(stored_digits, '^0+', '') end
      ], null) as stored_variants,
      array_remove(array[
        query_digits,
        case when length(query_digits) = 8 then '973' || query_digits end,
        case when query_digits like '973%' and length(query_digits) > 3 then substring(query_digits from 4) end,
        case when query_digits like '0%' and length(query_digits) > 8 then regexp_replace(query_digits, '^0+', '') end
      ], null) as query_variants
    from values_normalized
  )
  select exists (
    select 1
    from variants, unnest(stored_variants) s, unnest(query_variants) q
    where s = q or position(q in s) > 0 or position(s in q) > 0
  )
  from variants;
$$;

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
    select
      lower(trim(coalesce(p_query, ''))) as q,
      case
        when regexp_replace(trim(coalesce(p_query, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce(p_query, '')), '[^0-9]', '', 'g')
        else ''
      end as q_digits,
      greatest(coalesce(p_offset, 0), 0) as row_offset,
      least(greatest(coalesce(p_limit, 200), 1), 500) as row_limit
  ), filtered as (
    select lead.*
    from public.crm_leads lead
    cross join input
    where
      (coalesce(p_from_no, 0) = 0 or coalesce(lead.lead_no, 0) >= p_from_no)
      and (trim(coalesce(p_action_by, '')) = '' or lower(trim(coalesce(lead.last_action_by, ''))) = lower(trim(p_action_by)))
      and (p_acted_from is null or lead.last_action_at::date >= p_acted_from)
      and (p_acted_to is null or lead.last_action_at::date <= p_acted_to)
      and (
        input.q = ''
        or (input.q_digits <> '' and public.crm_phone_matches(lead.whatsapp_number, input.q_digits))
        or lower(concat_ws(' ', lead.lead_id, lead.whatsapp_number, lead.customer_name,
          lead.display_name, lead.last_message, lead.status, lead.direction,
          lead.lead_result, lead.notes)) like '%' || input.q || '%'
      )
      and (trim(coalesce(p_status, '')) = '' or lower(trim(coalesce(lead.status, ''))) = lower(trim(p_status)))
      and (trim(coalesce(p_direction, '')) = '' or lower(trim(coalesce(lead.direction, ''))) = lower(trim(p_direction)))
      and (p_date_from is null or lead.created_at::date >= p_date_from)
      and (p_date_to is null or lead.created_at::date <= p_date_to)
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
    select ordered.*
    from ordered
    cross join input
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
  ), global_counts as (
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
      group by coalesce(nullif(trim(last_action_by), ''), '—')
    ) grouped
  )
  select jsonb_build_object(
    'leads', coalesce((select jsonb_agg(to_jsonb(page) order by
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then
        case when whatsapp_sort is null then 999999999::numeric else whatsapp_sort end
      end asc,
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then coalesce(last_contact_date, created_at) end desc nulls last,
      case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then source_row end desc,
      case when lower(trim(coalesce(p_sort_by, ''))) <> 'whatsapp' then
        case when coalesce(lead_no, 0) = 0 then 999999999 else lead_no end end asc,
      case when lower(trim(coalesce(p_sort_by, ''))) <> 'whatsapp' then source_row end asc) from page), '[]'::jsonb),
    'totalMatches', (select total from filtered_counts),
    'offset', (select row_offset from input),
    'hasMore', (select row_offset from input) + (select count(*) from page) < (select total from filtered_counts),
    'counts', jsonb_build_object(
      'total', (select total from filtered_counts),
      'newLeads', (select new_leads from filtered_counts),
      'existingCustomers', (select existing_customers from filtered_counts),
      'potential', (select potential from filtered_counts),
      'inbound', (select inbound from filtered_counts),
      'outbound', (select outbound from filtered_counts)
    ),
    'progress', jsonb_build_object(
      'today', to_char((now() at time zone 'Asia/Bahrain')::date, 'YYYY-MM-DD'),
      'allLeads', (select all_leads from global_counts),
      'workedToday', (select worked_today from global_counts),
      'neverWorked', (select never_worked from global_counts),
      'byEmployeeToday', (select value from today_by_employee)
    ),
    'employees', (select value from employees),
    'unnumbered', (select unnumbered from global_counts),
    'sortBy', case when lower(trim(coalesce(p_sort_by, ''))) = 'whatsapp' then 'whatsapp' else 'number' end
  );
$$;

revoke all on function public.crm_phone_matches(text, text) from public, anon, authenticated;
revoke all on function public.crm_leads_dashboard(text, text, text, date, date, text, date, date, integer, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.crm_leads_dashboard(text, text, text, date, date, text, date, date, integer, text, integer, integer)
  to service_role;
