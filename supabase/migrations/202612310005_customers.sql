begin;

alter table public.ppz_orders alter column customer_id drop not null;
alter table public.ppz_customers add column created_by uuid;
create index ppz_customer_visits on public.ppz_orders (customer_id, created_at desc, number desc);
create index ppz_customers_phone on public.ppz_customers (phone) where phone <> '';

create table public.ppz_order_customer_snapshots (
  order_id uuid primary key references public.ppz_orders (id),
  name text not null,
  phone text not null
);
alter table public.ppz_order_customer_snapshots enable row level security;
revoke all on public.ppz_order_customer_snapshots from public, anon, authenticated;

-- Legacy records already have IDs. Capture their display details without relinking any bills.
insert into public.ppz_order_customer_snapshots (order_id, name, phone)
select o.id, c.name, c.phone from public.ppz_orders o join public.ppz_customers c on c.id = o.customer_id;

create function public.ppz_named_customer(p_name text, p_phone text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_phone, '') <> '' or lower(btrim(coalesce(p_name, ''))) not in ('', 'walk-in')
$$;

create function public.ppz_customer_match(p_name text, p_phone text, p_query text)
returns boolean language sql immutable set search_path = '' as $$
  with terms as (
    select lower(btrim(regexp_replace(coalesce(p_query, ''), '[[:space:]]+', ' ', 'g'))) as term,
      regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g') as digits
  ), normalized as (
    select term, case
      when starts_with(term, '+91') or (length(digits) = 12 and starts_with(digits, '91')) then substr(digits, 3)
      when length(digits) = 11 and starts_with(digits, '0') then substr(digits, 2)
      else digits end as phone
    from terms
  )
  select term = '' or strpos(lower(btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'))), term) > 0
    or (phone <> '' and term ~ '^[+0-9(). -]+$' and strpos(p_phone, phone) > 0)
  from normalized
$$;

create function public.ppz_insert_customer(p_id uuid, p_name text, p_phone text, p_allow_shared boolean)
returns uuid language plpgsql set search_path = '' as $$
declare
  existing public.ppz_customers%rowtype;
begin
  if p_id is null or p_name is null or length(p_name) not between 1 and 100
    or p_phone is null or (p_phone <> '' and p_phone !~ '^[6-9][0-9]{9}$') then
    raise exception 'Enter a customer name and a valid optional Indian mobile number.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ppz-customer:' || p_id::text, 0));
  select * into existing from public.ppz_customers where id = p_id;
  if found then
    if existing.created_by = auth.uid() and existing.name = p_name and existing.phone = p_phone then
      return p_id;
    end if;
    raise exception 'This customer request was already used. Review the saved profile.';
  end if;
  if p_phone <> '' then
    perform pg_advisory_xact_lock(hashtextextended('ppz-phone:' || p_phone, 0));
    if not coalesce(p_allow_shared, false) and exists (select 1 from public.ppz_customers where phone = p_phone) then
      raise exception 'A saved customer uses this number. Select that customer or choose Different customer.';
    end if;
  end if;
  insert into public.ppz_customers (id, name, phone, created_by) values (p_id, p_name, p_phone, auth.uid());
  return p_id;
end;
$$;

create function public.ppz_create_customer(p_id uuid, p_name text, p_phone text, p_allow_shared boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform public.ppz_assert_staff();
  if not public.ppz_named_customer(p_name, '') then raise exception 'Enter the customer’s name.'; end if;
  return public.ppz_insert_customer(p_id, btrim(p_name), p_phone, p_allow_shared);
end;
$$;

create or replace function public.ppz_order_data(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(o) || jsonb_build_object(
    'customer', jsonb_build_object('name', coalesce(snapshot.name, c.name, 'Walk-in'), 'phone', coalesce(snapshot.phone, c.phone, '')),
    'sessions', coalesce((select jsonb_agg(to_jsonb(s) order by m.position, s.starts_at, s.id) from public.ppz_sessions s
      join public.ppz_machines m on m.id = s.machine_id where s.order_id = o.id), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.line_key) from public.ppz_order_items i where i.order_id = o.id), '[]'::jsonb),
    'food', coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'productId', f.product_id, 'name', f.name, 'quantity', f.quantity, 'unitPaise', f.sell_paise
    ) order by f.name, f.id) from public.ppz_food_lines f where f.order_id = o.id and f.quantity > 0), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'paymentId', r.payment_id, 'paise', r.paise, 'reason', r.reason, 'receivedAt', r.recorded_at
    ) order by r.recorded_at, r.id) from public.ppz_refunds r where r.order_id = o.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.received_at, p.id) from public.ppz_payments p where p.order_id = o.id), '[]'::jsonb)
  )
  from public.ppz_orders o left join public.ppz_customers c on c.id = o.customer_id
  left join public.ppz_order_customer_snapshots snapshot on snapshot.order_id = o.id
  where o.id = p_id;
$$;

create or replace function public.ppz_start(p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p_id uuid := (p_draft->>'id')::uuid;
  created timestamptz := statement_timestamp();
  person uuid := nullif(p_draft->>'customerId', '')::uuid;
  customer_name text := coalesce(nullif(btrim(p_draft->>'customerName'), ''), 'Walk-in');
  customer_phone text := coalesce(p_draft->>'phone', '');
  line jsonb;
  payment jsonb;
  agreed bigint;
begin
  perform public.ppz_assert_staff();
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  if exists (select 1 from public.ppz_orders where id = p_id) then
    if not exists (select 1 from public.ppz_orders where id = p_id and created_by = auth.uid()) then
      raise exception 'This order identifier is already in use.';
    end if;
    return public.ppz_order_data(p_id);
  end if;

  if person is not null then
    if not exists (select 1 from public.ppz_customers where id = person
      and name = customer_name and phone = customer_phone and public.ppz_named_customer(name, phone)) then
      raise exception 'Customer details changed. Choose the saved customer again.';
    end if;
  elsif public.ppz_named_customer(customer_name, customer_phone) then
    person := public.ppz_insert_customer(gen_random_uuid(), customer_name, customer_phone, (p_draft->>'allowSharedPhone')::boolean);
  end if;
  insert into public.ppz_orders (id, customer_id, created_by, created_at, updated_at)
  values (p_id, person, auth.uid(), created, created);
  insert into public.ppz_order_customer_snapshots (order_id, name, phone) values (p_id, customer_name, customer_phone);

  for line in select value from jsonb_array_elements(p_draft->'selections')
  loop
    perform public.ppz_add_game(p_id, line, created);
  end loop;

  perform public.ppz_set_extras(p_id, p_draft->'extras');
  if coalesce((p_draft#>>'{extras,maggi}')::bigint, 0) > 0 then
    perform public.ppz_audit_food(p_id, null, 'maggi', null, created, 'Added to bill', 0, (p_draft#>>'{extras,maggi}')::bigint, 5000);
  end if;
  perform public.ppz_add_menu_food(p_id, p_draft->'food', created, null);
  if not exists (select 1 from public.ppz_sessions where order_id = p_id)
    and not exists (select 1 from public.ppz_order_items where order_id = p_id)
    and not exists (select 1 from public.ppz_food_lines where order_id = p_id) then
    raise exception 'Add a session, food or coins before saving.';
  end if;

  perform public.ppz_reprice(p_id, created, false);
  agreed := (p_draft#>>'{override,finalPaise}')::bigint;
  if agreed is not null then
    update public.ppz_orders set has_override = true, adjustment_paise = agreed - calculated_paise
    where id = p_id and calculated_paise = (p_draft#>>'{override,originalPaise}')::bigint
      and agreed between 0 and 99999999999999;
    if not found then raise exception 'The calculated price changed. Review and reapply the agreed total.'; end if;
  end if;
  for payment in select value from jsonb_array_elements(p_draft->'payments')
  loop
    perform public.ppz_add_payment(p_id, payment, created);
  end loop;

  perform public.ppz_reprice(p_id, created, false);
  return public.ppz_order_data(p_id);
end;
$$;

create function public.ppz_customer_contact(p_customer uuid, p_order uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  perform public.ppz_assert_staff();
  if p_order is not null then
    select jsonb_build_object('id', o.id, 'name', coalesce(s.name, c.name, 'Walk-in'), 'phone', coalesce(s.phone, c.phone, ''))
    into result from public.ppz_orders o left join public.ppz_customers c on c.id = o.customer_id
      left join public.ppz_order_customer_snapshots s on s.order_id = o.id where o.id = p_order;
  else
    select jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone)
    into result from public.ppz_customers c where c.id = p_customer and public.ppz_named_customer(c.name, c.phone);
  end if;
  if result is null then raise exception 'This customer is unavailable.'; end if;
  return result;
end;
$$;

create function public.ppz_customer_summary(p_customer uuid)
returns jsonb language sql stable set search_path = '' as $$
  with visits as materialized (
    select id, created_at, final_paise, balance_paise from public.ppz_orders where customer_id = p_customer
  ), categories as (
    select v.id, max(s.starts_at) as occurred_at, case m.activity
      when 'ps5' then 'PS5' when 'ps4' then 'PS4' when 'racing' then 'Racing'
      when 'pool' then 'Pool' when 'air-hockey' then 'Air hockey' end as category
    from visits v join public.ppz_sessions s on s.order_id = v.id join public.ppz_machines m on m.id = s.machine_id
    where m.activity in ('ps5', 'ps4', 'racing', 'pool', 'air-hockey')
    group by v.id, m.activity
    union all
    select v.id, v.created_at, 'Arcade'
    from visits v join public.ppz_order_items i on i.order_id = v.id where i.kind = 'tokens' and i.quantity > 0
  )
  select jsonb_build_object('id', c.id, 'name', c.name, 'hasPhone', c.phone <> '',
    'visits', totals.visits, 'billed', totals.billed, 'due', totals.due,
    'lastVisit', floor(extract(epoch from totals.latest) * 1000)::bigint,
    'topActivity', (select category from categories group by category
      order by count(*) desc, max(occurred_at) desc, category collate "C" limit 1))
  from public.ppz_customers c cross join lateral (
    select count(*) as visits, coalesce(sum(final_paise), 0) as billed,
      coalesce(sum(balance_paise), 0) as due, max(created_at) as latest from visits
  ) totals
  where c.id = p_customer and public.ppz_named_customer(c.name, c.phone)
$$;

create function public.ppz_customer_suggestions(p_query text, p_phone text, p_exact_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  suggestions jsonb;
begin
  perform public.ppz_assert_staff();
  if length(btrim(coalesce(p_query, ''))) < 2 and not p_exact_only then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', entry.id, 'name', entry.name, 'maskedPhone', case when entry.phone = '' then '' else '•••• ' || right(entry.phone, 4) end,
    'exactPhone', entry.exact_phone, 'lastVisit', floor(extract(epoch from entry.latest) * 1000)::bigint
  ) order by entry.exact_phone desc, entry.latest desc nulls last, entry.id), '[]'::jsonb)
  into suggestions
  from (
    select c.id, c.name, c.phone, (c.phone <> '' and c.phone = coalesce(p_phone, '')) as exact_phone,
      (select max(o.created_at) from public.ppz_orders o where o.customer_id = c.id) as latest
    from public.ppz_customers c where public.ppz_named_customer(c.name, c.phone)
      and (case when p_exact_only then c.phone <> '' and c.phone = p_phone
        else public.ppz_customer_match(c.name, c.phone, p_query) end)
    order by exact_phone desc, latest desc nulls last, c.id limit 5
  ) entry;
  return suggestions;
end;
$$;

create function public.ppz_customer_private_visit(p_order uuid)
returns jsonb language sql stable set search_path = '' as $$
  select (data #- '{customer,phone}') || jsonb_build_object('hasCustomerPhone', coalesce(data#>>'{customer,phone}', '') <> '')
  from (select public.ppz_order_data(p_order) as data) bill
$$;

create function public.ppz_customer_directory(p_query text, p_page integer default 0, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  start_time timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  end_time timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  start_row bigint := greatest(0, p_page)::bigint * 7;
begin
  perform public.ppz_assert_staff();
  if p_day is null then
    with matches as materialized (
      select c.id, (select max(o.created_at) from public.ppz_orders o where o.customer_id = c.id) as latest
      from public.ppz_customers c where public.ppz_named_customer(c.name, c.phone)
        and public.ppz_customer_match(c.name, c.phone, p_query)
    ), page as (select * from matches order by latest desc nulls last, id limit 7 offset start_row)
    select jsonb_build_object('customers', coalesce((select jsonb_agg(public.ppz_customer_summary(id) order by latest desc nulls last, id) from page), '[]'::jsonb),
      'orders', '[]'::jsonb, 'total', (select count(*) from matches), 'distinctCustomers', (select count(*) from matches), 'unlinked', 0)
    into result;
  else
    if p_day < date '1900-01-01' or p_day > (statement_timestamp() at time zone 'Asia/Kolkata')::date then
      raise exception 'Choose today or a past date.';
    end if;
    with matches as materialized (
      select o.id, o.number, o.customer_id, o.created_at
      from public.ppz_orders o left join public.ppz_customers c on c.id = o.customer_id
        left join public.ppz_order_customer_snapshots s on s.order_id = o.id
      where o.created_at >= start_time and o.created_at < end_time
        and public.ppz_named_customer(coalesce(s.name, c.name), coalesce(s.phone, c.phone))
        and public.ppz_customer_match(coalesce(s.name, c.name, 'Walk-in'), coalesce(s.phone, c.phone, ''), p_query)
    ), page as (select * from matches order by created_at desc, number desc limit 7 offset start_row)
    select jsonb_build_object('customers', '[]'::jsonb,
      'orders', coalesce((select jsonb_agg(public.ppz_customer_private_visit(id) order by created_at desc, number desc) from page), '[]'::jsonb),
      'total', (select count(*) from matches),
      'distinctCustomers', (select count(distinct customer_id) from matches),
      'unlinked', (select count(*) from matches where customer_id is null))
    into result;
  end if;
  return result;
end;
$$;

create function public.ppz_customer_history(p_customer uuid, p_page integer default 0, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  profile jsonb;
  result jsonb;
  start_time timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  end_time timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  perform public.ppz_assert_staff();
  if p_day is not null and (p_day < date '1900-01-01' or p_day > (statement_timestamp() at time zone 'Asia/Kolkata')::date) then
    raise exception 'Choose today or a past date.';
  end if;
  profile := public.ppz_customer_summary(p_customer);
  if profile is null then raise exception 'This customer is unavailable.'; end if;
  with matches as materialized (
    select o.id, o.number, o.created_at from public.ppz_orders o where o.customer_id = p_customer
      and (p_day is null or (o.created_at >= start_time and o.created_at < end_time))
  ), page as (select * from matches order by created_at desc, number desc limit 7 offset greatest(0, p_page)::bigint * 7)
  select jsonb_build_object('customer', profile, 'total', (select count(*) from matches),
    'orders', coalesce((select jsonb_agg(public.ppz_customer_private_visit(id) order by created_at desc, number desc) from page), '[]'::jsonb))
  into result;
  return result;
end;
$$;

revoke all on function public.ppz_named_customer(text, text), public.ppz_customer_match(text, text, text),
  public.ppz_insert_customer(uuid, text, text, boolean), public.ppz_customer_summary(uuid),
  public.ppz_customer_private_visit(uuid), public.ppz_create_customer(uuid, text, text, boolean),
  public.ppz_customer_contact(uuid, uuid), public.ppz_customer_suggestions(text, text, boolean),
  public.ppz_customer_directory(text, integer, date), public.ppz_customer_history(uuid, integer, date)
from public, anon, authenticated;

grant execute on function public.ppz_create_customer(uuid, text, text, boolean), public.ppz_customer_contact(uuid, uuid),
  public.ppz_customer_suggestions(text, text, boolean), public.ppz_customer_directory(text, integer, date),
  public.ppz_customer_history(uuid, integer, date) to authenticated;

commit;
