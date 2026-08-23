insert into public.crm_settings (category, value, code, sort_order, active, metadata)
values ('Manager Password', '3047', null, 1, true, '{"system":"manager_access"}'::jsonb)
on conflict (category, value) do update
set code = excluded.code,
    sort_order = excluded.sort_order,
    active = excluded.active,
    metadata = excluded.metadata;
