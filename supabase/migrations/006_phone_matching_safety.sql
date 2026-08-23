-- Empty optional phone fields must never match a real phone query.
create or replace function public.crm_phone_matches(stored_value text, query_value text)
returns boolean
language sql
immutable
as $$
  with values_normalized as (
    select
      regexp_replace(coalesce(stored_value, ''), '[^0-9]', '', 'g') as stored_digits,
      regexp_replace(coalesce(query_value, ''), '[^0-9]', '', 'g') as query_digits
  ), variants as (
    select
      array_remove(array[
        stored_digits,
        case when length(stored_digits) = 8 then '973' || stored_digits end,
        case when stored_digits like '973%' and length(stored_digits) > 3 then substring(stored_digits from 4) end,
        case when stored_digits like '0%' and length(stored_digits) > 8 then regexp_replace(stored_digits, '^0+', '') end
      ], null) as stored_variants,
      array_remove(array[
        query_digits,
        case when length(query_digits) = 8 then '973' || query_digits end,
        case when query_digits like '973%' and length(query_digits) > 3 then substring(query_digits from 4) end,
        case when query_digits like '0%' and length(query_digits) > 8 then regexp_replace(query_digits, '^0+', '') end
      ], null) as query_variants
    from values_normalized
  )
  select exists (
    select 1
    from variants, unnest(stored_variants) s, unnest(query_variants) q
    where s <> '' and q <> '' and (s = q or position(q in s) > 0 or position(s in q) > 0)
  )
  from variants;
$$;

revoke all on function public.crm_phone_matches(text, text) from public, anon, authenticated;
