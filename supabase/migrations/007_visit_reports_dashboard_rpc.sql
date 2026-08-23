-- Fast, filtered Visit Reports dashboard. Only the first 500 matching rows are returned.
create index if not exists crm_visit_reports_dashboard_idx
  on public.crm_visit_reports(created_date desc nulls last, source_row desc);
create index if not exists crm_visit_reports_technician_status_idx
  on public.crm_visit_reports(technician_id, visit_status);

create or replace function public.crm_visit_reports_dashboard(
  p_query text default '', p_date_from date default null, p_date_to date default null,
  p_technician_id text default '', p_visit_status text default ''
)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with input as (
    select lower(trim(coalesce($1, ''))) as q,
      case when regexp_replace(trim(coalesce($1, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce($1, '')), '[^0-9]', '', 'g') else '' end as q_digits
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
    select * from filtered
    -- The live Sheets dashboard compares the displayed Created Date text.
    -- Preserve that exact ordering (including its stable source-row tie break)
    -- so switching data sources never reshuffles reports for office users.
    order by report_date desc nulls last,
      coalesce(source_payload ->> 'Created Date', created_date::text) collate "C" desc nulls last,
      source_row asc
    limit 500
  )
  select jsonb_build_object(
    'reports', coalesce((select jsonb_agg(to_jsonb(page)
      order by report_date desc nulls last,
        coalesce(source_payload ->> 'Created Date', created_date::text) collate "C" desc nulls last,
        source_row asc) from page), '[]'::jsonb),
    'counts', jsonb_build_object(
      'total', (select count(*)::integer from filtered),
      'completed', (select count(*)::integer from filtered where service_completed is true),
      'paid', (select count(*)::integer from filtered where payment_received is true)
    ),
    'totalCollected', coalesce((select sum(collected_amount) from filtered), 0),
    'truncated', (select count(*) from filtered) > 500
  );
$$;

revoke all on function public.crm_visit_reports_dashboard(text, date, date, text, text)
  from public, anon, authenticated;
grant execute on function public.crm_visit_reports_dashboard(text, date, date, text, text) to service_role;
