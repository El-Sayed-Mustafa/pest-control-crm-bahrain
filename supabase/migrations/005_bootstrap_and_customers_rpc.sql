-- Phase 4 continued: one fast bootstrap query plus paged customer queries.

create index if not exists crm_customers_dashboard_order_idx
  on public.crm_customers(created_date desc nulls last, source_row desc);
create index if not exists crm_customers_dashboard_local_order_idx
  on public.crm_customers(((created_date at time zone 'Asia/Bahrain')::date) desc, source_row desc);
create index if not exists crm_customers_area_idx on public.crm_customers(area);
create index if not exists crm_customers_contact_idx on public.crm_customers(contact_status);

create or replace function public.crm_bootstrap_data()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with setting_groups as (
    select category,
      jsonb_agg(value order by sort_order, source_row) as values,
      jsonb_agg(code order by sort_order, source_row) as codes
    from public.crm_settings
    where active
    group by category
  ), active_technicians as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'technicianId', technician_id, 'name', name, 'email', lower(coalesce(email, '')),
      'type', coalesce(type, ''), 'phone', coalesce(phone, ''),
      'vehicle', coalesce(vehicle, ''), 'status', coalesce(status, ''),
      'notes', coalesce(notes, ''), 'row', source_row
    ) order by source_row), '[]'::jsonb) as value
    from public.crm_technicians
    where lower(trim(coalesce(status, ''))) = 'active'
  ), summary as (
    select jsonb_build_object(
      'todayAppointments', (select count(*)::integer from public.crm_appointments
        where appointment_date = (now() at time zone 'Asia/Bahrain')::date
          and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'),
      'pendingFollowUps', (select count(*)::integer from public.crm_follow_ups
        where lower(trim(coalesce(follow_up_status, ''))) = 'pending'),
      'overdueFollowUps', (select count(*)::integer from public.crm_follow_ups
        where lower(trim(coalesce(follow_up_status, ''))) = 'pending'
          and follow_up_date < (now() at time zone 'Asia/Bahrain')::date),
      'requiredReports', (select count(*)::integer from public.crm_appointments
        where appointment_date <= (now() at time zone 'Asia/Bahrain')::date
          and lower(trim(coalesce(appointment_status, ''))) <> 'cancelled'
          and lower(trim(coalesce(report_status, ''))) <> 'filed'),
      'lowStockItems', (select count(*)::integer from public.crm_inventory_items
        where lower(trim(coalesce(status, ''))) = 'active' and quantity_on_hand <= minimum_level),
      'todayExpenses', coalesce((select sum(amount) from public.crm_technician_expenses
        where expense_date = (now() at time zone 'Asia/Bahrain')::date), 0),
      'today', to_char((now() at time zone 'Asia/Bahrain')::date, 'YYYY-MM-DD')
    ) as value
  )
  select jsonb_build_object(
    'reference', jsonb_build_object(
      'services', coalesce((select values from setting_groups where category = 'Services'), '[]'::jsonb),
      'serviceCodes', coalesce((select codes from setting_groups where category = 'Services'), '[]'::jsonb),
      'areas', coalesce((select values from setting_groups where category = 'Areas'), '[]'::jsonb),
      'employees', coalesce((select values from setting_groups where category = 'Employees'), '[]'::jsonb),
      'leadSources', coalesce((select values from setting_groups where category = 'Lead Sources'), '[]'::jsonb),
      'customerTypes', coalesce((select values from setting_groups where category = 'Customer Types'), '[]'::jsonb),
      'contactStatuses', coalesce((select values from setting_groups where category = 'Contact Statuses'), '[]'::jsonb),
      'appointmentStatuses', coalesce((select values from setting_groups where category = 'Appointment Statuses'), '[]'::jsonb),
      'paymentStatuses', coalesce((select values from setting_groups where category = 'Payment Statuses'), '[]'::jsonb),
      'paymentMethods', coalesce((select values from setting_groups where category = 'Payment Methods'), '[]'::jsonb),
      'visitStatuses', coalesce((select values from setting_groups where category = 'Visit Statuses'), '[]'::jsonb),
      'expenseCategories', coalesce((select values from setting_groups where category = 'Expense Categories'), '[]'::jsonb),
      'inventoryCategories', coalesce((select values from setting_groups where category = 'Inventory Categories'), '[]'::jsonb),
      'inventoryUnits', coalesce((select values from setting_groups where category = 'Inventory Units'), '[]'::jsonb),
      'technicianDetails', (select value from active_technicians)
    ),
    'summary', (select value from summary)
  );
$$;

create or replace function public.crm_customers_dashboard(
  p_query text default '',
  p_date_from date default null,
  p_date_to date default null,
  p_area text default '',
  p_payment_state text default '',
  p_contact_status text default '',
  p_customer_type text default '',
  p_offset integer default 0,
  p_limit integer default 120
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with input as (
    select lower(trim(coalesce($1, ''))) as q,
      case when regexp_replace(trim(coalesce($1, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce($1, '')), '[^0-9]', '', 'g') else '' end as q_digits,
      greatest(coalesce(p_offset, 0), 0) as row_offset,
      least(greatest(coalesce(p_limit, 120), 1), 500) as row_limit
  ), appointment_stats as (
    select customer_id,
      count(*)::integer as appointment_count,
      coalesce(sum(price), 0) as total_billed,
      count(*) filter (where lower(trim(coalesce(appointment_status, ''))) = 'completed'
        and price > 0 and lower(trim(coalesce(payment_status, ''))) not in ('paid', 'cash', 'invoiced'))::integer as outstanding_count,
      count(*) filter (where lower(trim(coalesce(appointment_status, ''))) = 'completed'
        and lower(trim(coalesce(payment_status, ''))) in ('paid', 'cash', 'invoiced'))::integer as paid_count
    from public.crm_appointments
    group by customer_id
  ), base as (
    select c.customer_id, c.customer_name, c.phone, c.secondary_phone, c.area, c.governorate,
      c.address, c.secondary_address, c.address_3, c.address_4, c.address_5,
      c.google_maps_link, c.secondary_google_maps_link, c.google_maps_link_3,
      c.google_maps_link_4, c.google_maps_link_5, c.building, c.road, c.block, c.apartment,
      c.lead_source, c.contact_status, c.notes, c.created_date, c.last_updated, c.source_row,
      coalesce(a.appointment_count, 0) as appointment_count,
      coalesce(a.total_billed, 0) as total_billed,
      case when coalesce(a.appointment_count, 0) = 0 then 'No appointments'
        when coalesce(a.outstanding_count, 0) > 0 then 'Outstanding'
        when coalesce(a.paid_count, 0) > 0 then 'Paid'
        else 'No dues' end as payment_state,
      case when coalesce(a.appointment_count, 0) > 0 then 'Customer' else 'Potential' end as computed_customer_type
    from public.crm_customers c
    left join appointment_stats a on a.customer_id = c.customer_id
  ), filtered as (
    select base.* from base cross join input
    where (input.q = ''
      or (input.q_digits <> '' and (public.crm_phone_matches(phone, input.q_digits)
        or public.crm_phone_matches(secondary_phone, input.q_digits)))
      or lower(concat_ws(' ', customer_id, customer_name, phone, secondary_phone, area, address,
        secondary_address, address_3, address_4, address_5, block, lead_source,
        contact_status, computed_customer_type)) like '%' || input.q || '%')
      and (p_date_from is null or (created_date at time zone 'Asia/Bahrain')::date >= p_date_from)
      and (p_date_to is null or (created_date at time zone 'Asia/Bahrain')::date <= p_date_to)
      and (trim(coalesce(p_area, '')) = '' or lower(trim(coalesce(area, ''))) = lower(trim(p_area)))
      and (trim(coalesce(p_payment_state, '')) = '' or lower(payment_state) = lower(trim(p_payment_state)))
      and (trim(coalesce(p_contact_status, '')) = '' or lower(trim(coalesce(contact_status, ''))) = lower(trim(p_contact_status)))
      and (trim(coalesce(p_customer_type, '')) = '' or lower(computed_customer_type) = lower(trim(p_customer_type)))
  ), ordered as (
    select * from filtered order by (created_date at time zone 'Asia/Bahrain')::date desc nulls last, source_row desc
  ), page as (
    select ordered.* from ordered cross join input
    offset (select row_offset from input) limit (select row_limit from input)
  ), counts as (
    select count(*)::integer as total,
      count(*) filter (where appointment_count > 0)::integer as with_appointments,
      count(*) filter (where payment_state = 'Paid')::integer as paid,
      count(*) filter (where payment_state = 'Outstanding')::integer as outstanding,
      count(*) filter (where payment_state = 'No dues')::integer as no_dues,
      count(*) filter (where payment_state = 'No appointments')::integer as no_appointments
    from filtered
  )
  select jsonb_build_object(
    'customers', coalesce((select jsonb_agg(to_jsonb(page) order by (created_date at time zone 'Asia/Bahrain')::date desc nulls last, source_row desc) from page), '[]'::jsonb),
    'counts', jsonb_build_object('total', (select total from counts),
      'withAppointments', (select with_appointments from counts), 'paid', (select paid from counts),
      'outstanding', (select outstanding from counts), 'noDues', (select no_dues from counts),
      'noAppointments', (select no_appointments from counts)),
    'totalMatches', (select total from counts), 'offset', (select row_offset from input),
    'hasMore', (select row_offset from input) + (select count(*) from page) < (select total from counts)
  );
$$;

create or replace function public.crm_customer_search(p_query text default '', p_limit integer default 25)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with input as (
    select lower(trim(coalesce($1, ''))) as q,
      case when regexp_replace(trim(coalesce($1, '')), '[[:space:]()+.\-]', '', 'g') ~ '^[0-9]{6,}$'
        then regexp_replace(trim(coalesce($1, '')), '[^0-9]', '', 'g') else '' end as q_digits
  ), matched as (
    select c.customer_id, c.customer_name, c.phone, c.secondary_phone, c.area, c.governorate,
      c.address, c.secondary_address, c.address_3, c.address_4, c.address_5,
      c.google_maps_link, c.secondary_google_maps_link, c.google_maps_link_3,
      c.google_maps_link_4, c.google_maps_link_5, c.building, c.road, c.block, c.apartment,
      c.lead_source, c.contact_status, c.notes, c.created_date, c.last_updated, c.source_row,
      exists(select 1 from public.crm_appointments a where a.customer_id = c.customer_id) as has_appointment
    from public.crm_customers c cross join input
    where input.q = ''
      or (input.q_digits <> '' and (public.crm_phone_matches(c.phone, input.q_digits)
        or public.crm_phone_matches(c.secondary_phone, input.q_digits)))
      or lower(concat_ws(' ', c.customer_name, c.phone, c.secondary_phone, c.area, c.customer_id,
        c.address, c.secondary_address, c.address_3, c.address_4, c.address_5)) like '%' || input.q || '%'
    order by c.source_row desc
    limit least(greatest(coalesce(p_limit, 25), 1), 100)
  )
  select coalesce(jsonb_agg(to_jsonb(matched) order by source_row desc), '[]'::jsonb) from matched;
$$;

revoke all on function public.crm_bootstrap_data() from public, anon, authenticated;
revoke all on function public.crm_customers_dashboard(text, date, date, text, text, text, text, integer, integer)
  from public, anon, authenticated;
revoke all on function public.crm_customer_search(text, integer) from public, anon, authenticated;
grant execute on function public.crm_bootstrap_data() to service_role;
grant execute on function public.crm_customers_dashboard(text, date, date, text, text, text, text, integer, integer) to service_role;
grant execute on function public.crm_customer_search(text, integer) to service_role;
