-- Keep denormalized customer identity fields synchronized with one database
-- call. This replaces row-by-row Apps Script updates after editing a customer.

create index if not exists crm_leads_existing_customer_idx
  on public.crm_leads(existing_customer_id) where existing_customer_id is not null;
create index if not exists crm_leads_converted_customer_idx
  on public.crm_leads(converted_customer_id) where converted_customer_id is not null;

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
begin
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
         source_payload = coalesce(source_payload, '{}'::jsonb) || jsonb_build_object('Customer Name', p_customer_name),
         record_updated_at = now()
   where existing_customer_id = p_customer_id or converted_customer_id = p_customer_id;
  get diagnostics lead_count = row_count;

  return jsonb_build_object('appointments', appointment_count, 'followUps', followup_count,
    'calls', call_count, 'leads', lead_count);
end;
$$;

revoke all on function public.crm_sync_customer_identity(text, text, text) from public, anon, authenticated;
grant execute on function public.crm_sync_customer_identity(text, text, text) to service_role;
