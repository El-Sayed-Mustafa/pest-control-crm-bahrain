alter table public.crm_id_counters enable row level security;
revoke all privileges on table public.crm_id_counters from anon, authenticated;
