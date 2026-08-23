-- Day numbering belongs in the primary database. Both routines lock the day's
-- rows and update the complete order atomically in one request.

create or replace function public.crm_renumber_appointment_day(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare result jsonb;
begin
  perform 1 from public.crm_appointments where appointment_date = p_date for update;
  with ranked as (
    select appointment_id, row_number() over (
      order by day_order nulls last, start_time nulls last, appointment_id
    )::integer as wanted
    from public.crm_appointments where appointment_date = p_date
  ), changed as (
    update public.crm_appointments a
      set day_order = ranked.wanted, record_updated_at = now()
      from ranked
      where a.appointment_id = ranked.appointment_id and a.day_order is distinct from ranked.wanted
      returning a.*
  )
  select jsonb_build_object(
    'count', (select count(*)::integer from public.crm_appointments where appointment_date = p_date),
    'changed', coalesce((select jsonb_agg(to_jsonb(changed) order by day_order) from changed), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.crm_set_appointment_day_order(p_appointment_id text, p_target integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  visit_date date;
  ordered_ids text[];
  without_moving text[];
  final_ids text[];
  target_position integer;
  item text;
  idx integer := 1;
  result jsonb;
begin
  select appointment_date into visit_date from public.crm_appointments
    where appointment_id = p_appointment_id for update;
  if visit_date is null then return null; end if;
  perform 1 from public.crm_appointments where appointment_date = visit_date for update;
  select array_agg(appointment_id order by day_order nulls last, start_time nulls last, appointment_id)
    into ordered_ids from public.crm_appointments where appointment_date = visit_date;
  without_moving := array_remove(ordered_ids, p_appointment_id);
  target_position := least(greatest(coalesce(p_target, 1), 1), coalesce(array_length(ordered_ids, 1), 1));
  final_ids := coalesce(without_moving[1:target_position-1], array[]::text[])
    || array[p_appointment_id]
    || coalesce(without_moving[target_position:array_length(without_moving,1)], array[]::text[]);
  foreach item in array final_ids loop
    update public.crm_appointments set day_order = idx, record_updated_at = now()
      where appointment_id = item and day_order is distinct from idx;
    idx := idx + 1;
  end loop;
  select jsonb_build_object(
    'appointmentId', p_appointment_id, 'date', visit_date, 'dayOrder', target_position,
    'rows', coalesce(jsonb_agg(to_jsonb(a) order by a.day_order), '[]'::jsonb)
  ) into result
  from public.crm_appointments a where a.appointment_date = visit_date;
  return result;
end;
$$;

revoke all on function public.crm_renumber_appointment_day(date) from public, anon, authenticated;
revoke all on function public.crm_set_appointment_day_order(text, integer) from public, anon, authenticated;
grant execute on function public.crm_renumber_appointment_day(date) to service_role;
grant execute on function public.crm_set_appointment_day_order(text, integer) to service_role;
