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
         or (c.phone_digits <> '' and l.whatsapp_digits = c.phone_digits)
         or (c.secondary_phone_digits <> '' and l.whatsapp_digits = c.secondary_phone_digits)
      order by l.last_contact_date desc nulls last, l.lead_id desc
      limit 1
    )
  )
  from public.crm_customers c
  where c.customer_id = p_customer_id;
$$;

revoke all on function public.crm_customer_profile(text) from public, anon, authenticated;
grant execute on function public.crm_customer_profile(text) to service_role;

commit;
