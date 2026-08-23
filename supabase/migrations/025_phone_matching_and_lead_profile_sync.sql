begin;

create or replace function public.crm_customer_profile(p_customer_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'customer', to_jsonb(c),
    'appointments', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.appointment_date desc, a.start_time desc nulls last)
      from public.crm_appointments a where a.customer_id = c.customer_id
    ), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_date desc nulls last)
      from public.crm_visit_reports r where r.customer_id = c.customer_id
    ), '[]'::jsonb),
    'followups', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.follow_up_date desc nulls last)
      from public.crm_follow_ups f where f.customer_id = c.customer_id
    ), '[]'::jsonb),
    'calls', coalesce((
      select jsonb_agg(to_jsonb(cc) order by cc.call_date desc nulls last)
      from public.crm_customer_calls cc where cc.customer_id = c.customer_id
    ), '[]'::jsonb),
    'contracts', coalesce((
      select jsonb_agg(to_jsonb(ac) order by ac.start_date desc nulls last)
      from public.crm_annual_contracts ac where ac.customer_id = c.customer_id
    ), '[]'::jsonb),
    'lead', (
      select to_jsonb(l)
      from public.crm_leads l
      where l.existing_customer_id = c.customer_id
         or l.converted_customer_id = c.customer_id
         or (coalesce(c.phone, '') <> '' and public.crm_phone_matches(c.phone, l.whatsapp_number))
         or (coalesce(c.secondary_phone, '') <> '' and public.crm_phone_matches(c.secondary_phone, l.whatsapp_number))
      order by l.last_contact_date desc nulls last, l.lead_id desc
      limit 1
    )
  )
  from public.crm_customers c
  where c.customer_id = p_customer_id;
$$;

create or replace function public.crm_sync_customer_identity(
  p_customer_id text, p_customer_name text, p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  appointment_count integer := 0;
  followup_count integer := 0;
  call_count integer := 0;
  lead_count integer := 0;
  customer_row public.crm_customers%rowtype;
begin
  select * into customer_row from public.crm_customers where customer_id = p_customer_id;

  update public.crm_appointments
     set customer_name = p_customer_name, phone = p_phone,
         source_payload = coalesce(source_payload, '{}'::jsonb) || jsonb_build_object('Customer Name', p_customer_name, 'Phone', p_phone),
         record_updated_at = now()
   where customer_id = p_customer_id;
  get diagnostics appointment_count = row_count;

  update public.crm_follow_ups
     set customer_name = p_customer_name, phone = p_phone,
         source_payload = coalesce(source_payload, '{}'::jsonb) || jsonb_build_object('Customer Name', p_customer_name, 'Phone', p_phone),
         record_updated_at = now()
   where customer_id = p_customer_id;
  get diagnostics followup_count = row_count;

  update public.crm_customer_calls
     set customer_name = p_customer_name, phone = p_phone,
         source_payload = coalesce(source_payload, '{}'::jsonb) || jsonb_build_object('Customer Name', p_customer_name, 'Phone', p_phone),
         record_updated_at = now()
   where customer_id = p_customer_id;
  get diagnostics call_count = row_count;

  update public.crm_leads
     set customer_name = p_customer_name,
         display_name = coalesce(nullif(display_name, ''), p_customer_name),
         existing_customer_id = p_customer_id,
         converted_customer_id = coalesce(converted_customer_id, p_customer_id),
         status = case when status = 'New' then 'Existing Customer' else status end,
         lead_type = case when lead_type in ('New', 'Extracted WhatsApp', '') or lead_type is null then 'Existing Customer' else lead_type end,
         source_payload = coalesce(source_payload, '{}'::jsonb) || jsonb_build_object('Customer Name', p_customer_name),
         record_updated_at = now()
   where existing_customer_id = p_customer_id
      or converted_customer_id = p_customer_id
      or (coalesce(customer_row.phone, '') <> '' and public.crm_phone_matches(customer_row.phone, whatsapp_number))
      or (coalesce(customer_row.secondary_phone, '') <> '' and public.crm_phone_matches(customer_row.secondary_phone, whatsapp_number));
  get diagnostics lead_count = row_count;

  return jsonb_build_object('appointments', appointment_count, 'followUps', followup_count,
    'calls', call_count, 'leads', lead_count);
end;
$$;

revoke all on function public.crm_customer_profile(text) from public, anon, authenticated;
revoke all on function public.crm_sync_customer_identity(text, text, text) from public, anon, authenticated;
grant execute on function public.crm_customer_profile(text) to service_role;
grant execute on function public.crm_sync_customer_identity(text, text, text) to service_role;

commit;
