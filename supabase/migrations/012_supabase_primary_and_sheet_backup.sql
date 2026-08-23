begin;

create index if not exists crm_outbox_sheet_backup_idx
  on public.crm_sync_outbox(entity_type, status, outbox_id)
  where entity_type = 'sheet_backup';

create or replace function public.crm_verify_technician_password(
  p_technician_id text,
  p_password text
)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.crm_technicians t
    where t.technician_id = p_technician_id
      and t.portal_password_hash is not null
      and t.portal_password_hash = crypt(coalesce(p_password, ''), t.portal_password_hash)
  );
$$;

revoke all on function public.crm_verify_technician_password(text, text) from public, anon, authenticated;
grant execute on function public.crm_verify_technician_password(text, text) to service_role;

commit;
