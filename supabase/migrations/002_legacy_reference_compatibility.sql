begin;

alter table public.crm_leads
  drop constraint if exists crm_leads_existing_customer_id_fkey,
  drop constraint if exists crm_leads_converted_customer_id_fkey;

alter table public.crm_follow_ups
  alter column customer_id drop not null,
  add column if not exists lead_id text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'crm_follow_ups_lead_id_fkey'
      and conrelid = 'public.crm_follow_ups'::regclass
  ) then
    alter table public.crm_follow_ups
      add constraint crm_follow_ups_lead_id_fkey
      foreign key (lead_id) references public.crm_leads(lead_id)
      on update cascade on delete cascade;
  end if;
end;
$$;

alter table public.crm_inventory_movements
  drop constraint if exists crm_inventory_movements_appointment_id_fkey;

create index if not exists crm_followups_lead_idx
  on public.crm_follow_ups(lead_id, follow_up_date desc);

commit;
