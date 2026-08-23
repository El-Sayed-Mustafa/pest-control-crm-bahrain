begin;

drop function if exists public.crm_visit_reports_dashboard(text, date, date, text, text);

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

commit;
