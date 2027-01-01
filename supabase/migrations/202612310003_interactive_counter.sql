begin;

alter table public.ppz_staff_profiles add column is_owner boolean not null default false;
alter table public.ppz_sessions drop constraint ppz_sessions_order_id_machine_id_key;

create table public.ppz_menu_products (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  name text not null check (length(btrim(name)) between 1 and 100),
  sell_paise bigint not null check (sell_paise between 1 and 9999999999),
  cost_paise bigint not null check (cost_paise between 0 and 9999999999),
  enabled boolean not null default true
);
insert into public.ppz_menu_products (id, name, sell_paise, cost_paise) values ('maggi', 'Maggi', 5000, 2000);

create table public.ppz_food_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ppz_orders (id),
  product_id text not null references public.ppz_menu_products (id),
  name text not null,
  sell_paise bigint not null,
  cost_paise bigint not null,
  quantity integer not null check (quantity between 0 and 9999),
  selling_total_paise bigint generated always as (quantity * sell_paise) stored,
  cost_total_paise bigint generated always as (quantity * cost_paise) stored,
  recorded_at timestamptz not null,
  unique (order_id, product_id, name, sell_paise, cost_paise)
);

create table public.ppz_food_adjustments (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.ppz_orders (id),
  line_id uuid references public.ppz_food_lines (id),
  product_id text not null references public.ppz_menu_products (id),
  operation_id uuid references public.ppz_operations (id),
  actor_id uuid not null,
  recorded_at timestamptz not null,
  reason text not null check (length(btrim(reason)) between 1 and 160),
  old_quantity bigint not null,
  new_quantity bigint not null,
  old_paise bigint not null,
  new_paise bigint not null
);
create index ppz_food_adjustments_order on public.ppz_food_adjustments (order_id, id);

create table public.ppz_refunds (
  id uuid primary key references public.ppz_operations (id),
  order_id uuid not null references public.ppz_orders (id),
  payment_id uuid not null references public.ppz_payments (id),
  paise bigint not null check (paise between 1 and 99999999999999),
  reason text not null check (length(btrim(reason)) between 1 and 160),
  recorded_by uuid not null,
  recorded_at timestamptz not null
);
create index ppz_refunds_order on public.ppz_refunds (order_id, recorded_at);

alter table public.ppz_menu_products enable row level security;
alter table public.ppz_food_lines enable row level security;
alter table public.ppz_food_adjustments enable row level security;
alter table public.ppz_refunds enable row level security;
revoke all on public.ppz_menu_products, public.ppz_food_lines, public.ppz_food_adjustments, public.ppz_refunds from public, anon, authenticated;

create function public.ppz_food_costs(p_order uuid)
returns table (
  line_id uuid, product_id text, product_name text, quantity integer, sell_paise bigint,
  cost_paise bigint, selling_total_paise bigint, cost_total_paise bigint, recorded_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.ppz_staff_profiles where user_id = auth.uid() and active and is_owner) then
    raise exception 'Owner access is required.' using errcode = '42501';
  end if;
  return query select f.id, f.product_id, f.name, f.quantity, f.sell_paise, f.cost_paise,
    f.selling_total_paise, f.cost_total_paise, f.recorded_at
    from public.ppz_food_lines f where f.order_id = p_order order by f.id;
end;
$$;

create function public.ppz_audit_food(
  p_order uuid, p_line uuid, p_product text, p_operation uuid, p_now timestamptz,
  p_reason text, p_old bigint, p_new bigint, p_unit bigint
) returns void language sql set search_path = '' as $$
  insert into public.ppz_food_adjustments
    (order_id, line_id, product_id, operation_id, actor_id, recorded_at, reason, old_quantity, new_quantity, old_paise, new_paise)
  values (p_order, p_line, p_product, p_operation, auth.uid(), p_now, p_reason, p_old, p_new, p_old * p_unit, p_new * p_unit);
$$;

create function public.ppz_add_menu_food(p_order uuid, p_picks jsonb, p_now timestamptz, p_operation uuid)
returns void language plpgsql set search_path = '' as $$
declare
  pick jsonb;
  product public.ppz_menu_products%rowtype;
  line public.ppz_food_lines%rowtype;
  quantity integer;
  previous integer;
begin
  if coalesce(jsonb_array_length(p_picks), 0) > 100 then raise exception 'Review the selected food quantities.'; end if;
  for pick in select value from jsonb_array_elements(p_picks)
  loop
    select * into product from public.ppz_menu_products where id = pick->>'productId' and enabled;
    if not found or product.sell_paise is distinct from (pick->>'unitPaise')::bigint then
      raise exception 'The menu changed. Review the current price and try again.';
    end if;
    quantity := (pick->>'quantity')::integer;
    if quantity is null or quantity not between 1 and 9999 then raise exception 'Enter a valid food quantity.'; end if;
    select * into line from public.ppz_food_lines where order_id = p_order and product_id = product.id
      and name = product.name and sell_paise = product.sell_paise and cost_paise = product.cost_paise;
    previous := coalesce(line.quantity, 0);
    if quantity + previous > 9999 then raise exception 'Enter a valid food quantity.'; end if;
    if line.id is null then
      insert into public.ppz_food_lines (order_id, product_id, name, sell_paise, cost_paise, quantity, recorded_at)
        values (p_order, product.id, product.name, product.sell_paise, product.cost_paise, quantity, p_now) returning * into line;
    else
      update public.ppz_food_lines set quantity = previous + quantity where id = line.id returning * into line;
    end if;
    perform public.ppz_audit_food(p_order, line.id, product.id, p_operation, p_now, 'Added to bill', previous, line.quantity, line.sell_paise);
  end loop;
end;
$$;

create function public.ppz_change_food(p_order uuid, p_change jsonb, p_now timestamptz, p_operation uuid)
returns void language plpgsql set search_path = '' as $$
declare
  line public.ppz_food_lines%rowtype;
  old_quantity bigint;
  new_quantity integer := (p_change->>'quantity')::integer;
  reason text := nullif(btrim(p_change->>'reason'), '');
  legacy boolean := p_change->>'lineId' = 'legacy-maggi';
begin
  if legacy then
    select quantity into old_quantity from public.ppz_order_items where order_id = p_order and line_key = 'maggi';
  else
    select * into line from public.ppz_food_lines where order_id = p_order and id = (p_change->>'lineId')::uuid;
    old_quantity := line.quantity;
  end if;
  if coalesce(old_quantity, 0) < 1 or new_quantity is null or new_quantity not between 0 and 9999
    or (new_quantity < old_quantity and reason is null) or length(reason) > 160 then
    raise exception 'Review the food quantity and give a reason for removing an item.';
  end if;
  if new_quantity = old_quantity then return; end if;
  if legacy then
    if new_quantity = 0 then delete from public.ppz_order_items where order_id = p_order and line_key = 'maggi';
    else update public.ppz_order_items set quantity = new_quantity, price_paise = new_quantity * 5000
      where order_id = p_order and line_key = 'maggi';
    end if;
    perform public.ppz_audit_food(p_order, null, 'maggi', p_operation, p_now, coalesce(reason, 'Quantity increased'), old_quantity, new_quantity, 5000);
  else
    update public.ppz_food_lines set quantity = new_quantity where id = line.id;
    perform public.ppz_audit_food(p_order, line.id, line.product_id, p_operation, p_now, coalesce(reason, 'Quantity increased'), old_quantity, new_quantity, line.sell_paise);
  end if;
end;
$$;

create function public.ppz_add_coins(p_order uuid, p_tokens jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  quantity bigint := (p_tokens->>'quantity')::bigint;
  price bigint := (p_tokens->>'customPaise')::bigint;
begin
  if quantity is null or quantity not between 1 and 9007199254740991
    or (price is null and (quantity % 3 <> 0 or quantity / 3 > 99999999999))
    or price not between 0 and 99999999999999 then raise exception 'Review the coin quantity and price.'; end if;
  insert into public.ppz_order_items as i (order_id, line_key, kind, quantity, price_paise, custom_price)
    values (p_order, 'tokens', 'tokens', quantity, coalesce(price, quantity / 3 * 1000), price is not null)
    on conflict (order_id, line_key) do update set quantity = i.quantity + excluded.quantity,
      price_paise = i.price_paise + excluded.price_paise, custom_price = i.custom_price or excluded.custom_price;
end;
$$;

create function public.ppz_end_sessions(p_order uuid, p_ids jsonb, p_now timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  session_id uuid;
begin
  if coalesce(jsonb_array_length(p_ids), 0) not between 1 and 7 then raise exception 'Choose the machines to end.'; end if;
  for session_id in select value::uuid from jsonb_array_elements_text(p_ids)
  loop
    update public.ppz_sessions set ended_at = p_now, updated_at = p_now
      where id = session_id and order_id = p_order and ended_at is null;
    if not found then raise exception 'One of these sessions has already ended.'; end if;
  end loop;
end;
$$;

create function public.ppz_add_game(p_id uuid, line jsonb, created timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  choice jsonb;
  tariff public.ppz_pricing_rules%rowtype;
  mins integer;
  computed bigint;
  price bigint;
  reason text;
  count_selected integer;
  controller_count bigint;
  controller_price bigint;
begin
  select * into strict tariff from public.ppz_pricing_rules where activity = line->>'activityId';
  if exists (select 1 from public.ppz_sessions where order_id = p_id and selection_id = (line->>'id')::uuid) then
    raise exception 'This game selection is already on the bill.';
  end if;
  count_selected := jsonb_array_length(line->'machines');
  if count_selected is null or count_selected > 7 then raise exception 'Choose the machines to start.'; end if;
  for choice in select value from jsonb_array_elements(line->'machines')
  loop
    if not exists (select 1 from public.ppz_machines where id = choice->>'machineId' and activity = tariff.activity) then
      raise exception 'Choose machines that belong to the selected activity.';
    end if;
    mins := (choice#>>'{time,minutes}')::integer;
    computed := public.ppz_tariff_price(mins, tariff.short_minutes, tariff.short_paise, tariff.long_minutes, tariff.long_paise);
    reason := nullif(btrim(choice#>>'{time,manual,reason}'), '');
    price := (choice#>>'{time,manual,paise}')::bigint;
    if (price is not null and reason is null) or (price is null and (computed is null or reason is not null)) then
      raise exception 'Confirm a valid duration or agreed machine price.';
    end if;
    begin
      insert into public.ppz_sessions (order_id, selection_id, machine_id, minutes, starts_at, scheduled_end_at, original_minutes, original_calculated_paise, original_paise,
        calculated_paise, price_paise, manual_reason, short_minutes, short_paise, long_minutes, long_paise, created_at, updated_at)
      values (p_id, (line->>'id')::uuid, choice->>'machineId', mins, created, created + mins * interval '1 minute',
        mins, computed, coalesce(price, computed), computed, coalesce(price, computed), reason, tariff.short_minutes, tariff.short_paise,
        tariff.long_minutes, tariff.long_paise, created, created);
    exception when unique_violation then
      raise exception 'This machine is already occupied or is listed twice. Review machine availability.' using errcode = '23505';
    end;
  end loop;
  controller_count := (line#>>'{controllers,quantity}')::bigint;
  controller_price := (line#>>'{controllers,paise}')::bigint;
  if controller_count > 0 and count_selected > 0 and tariff.controller_quote_paise is not null then
    insert into public.ppz_order_items (order_id, line_key, kind, selection_id, quantity, price_paise)
    values (p_id, 'controller:' || (line->>'id'), 'controller', (line->>'id')::uuid, controller_count, controller_price);
  elsif controller_count is distinct from 0 or controller_price is distinct from 0 then
    raise exception 'Review the extra controller quantity and charge.';
  end if;
end;
$$;

create or replace function public.ppz_order_data(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(o) || jsonb_build_object(
    'customer', jsonb_build_object('name', c.name, 'phone', c.phone),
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
  from public.ppz_orders o join public.ppz_customers c on c.id = o.customer_id
  where o.id = p_id;
$$;

create or replace function public.ppz_reprice(p_id uuid, p_now timestamptz, p_bump boolean)
returns void language plpgsql set search_path = '' as $$
declare
  subtotal numeric;
  total numeric;
  paid numeric;
begin
  select coalesce((select sum(price_paise) from public.ppz_sessions where order_id = p_id), 0)
    + coalesce((select sum(price_paise) from public.ppz_order_items where order_id = p_id), 0)
    + coalesce((select sum(selling_total_paise) from public.ppz_food_lines where order_id = p_id), 0)
    into subtotal;
  select subtotal + adjustment_paise into total from public.ppz_orders where id = p_id;
  select coalesce((select sum(paise) from public.ppz_payments where order_id = p_id), 0)
    - coalesce((select sum(paise) from public.ppz_refunds where order_id = p_id), 0) into paid;
  if subtotal > 99999999999999 or total > 99999999999999 or total < paid then
    raise exception 'The revised bill must cover payments already received and stay within the supported amount.';
  end if;

  update public.ppz_orders set calculated_paise = subtotal, final_paise = total, balance_paise = total - paid,
    updated_at = p_now, version = version + case when p_bump then 1 else 0 end
  where id = p_id;
end;
$$;

create or replace function public.ppz_snapshot()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ppz_assert_staff();
  return jsonb_build_object(
    'serverNow', statement_timestamp(),
    'menu', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'unitPaise', sell_paise) order by name)
      from public.ppz_menu_products where enabled), '[]'::jsonb),
    'orders', coalesce((
      select jsonb_agg(public.ppz_order_data(x.id) order by x.number) from (
        select o.id, o.number from public.ppz_orders o where o.balance_paise > 0
        union
        select o.id, o.number from public.ppz_orders o
          where exists (select 1 from public.ppz_sessions s where s.order_id = o.id and s.ended_at is null)
        union
        (select id, number from public.ppz_orders order by number desc limit 50)
        union
        (select o.id, o.number from public.ppz_payments p join public.ppz_orders o on o.id = p.order_id
          order by p.received_at desc, p.id desc limit 5)
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.ppz_start(p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p_id uuid := (p_draft->>'id')::uuid;
  created timestamptz := statement_timestamp();
  person uuid;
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

  insert into public.ppz_customers (name, phone)
  values (coalesce(nullif(btrim(p_draft->>'customerName'), ''), 'Walk-in'), coalesce(p_draft->>'phone', ''))
  returning id into person;
  insert into public.ppz_orders (id, customer_id, created_by, created_at, updated_at)
  values (p_id, person, auth.uid(), created, created);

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

create or replace function public.ppz_apply(p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p_id uuid := (p_command->>'orderId')::uuid;
  operation_id uuid := (p_command->>'id')::uuid;
  change jsonb := p_command->'action';
  kind text := change->>'kind';
  current_order public.ppz_orders%rowtype;
  playing public.ppz_sessions%rowtype;
  command_time timestamptz;
  selected jsonb;
  refundable bigint;
  previous_maggi bigint;
  next_maggi bigint;
  extra integer;
  mins integer;
  computed bigint;
  price bigint;
  reason text;
  deadline timestamptz;
  stored public.ppz_operations%rowtype;
begin
  perform public.ppz_assert_staff();
  select * into strict current_order from public.ppz_orders where id = p_id for update;
  select * into stored from public.ppz_operations where id = operation_id;
  if found then
    if stored.order_id <> p_id or stored.request <> p_command or stored.actor_id <> auth.uid() then
      raise exception 'This action identifier is already in use.';
    end if;
    return public.ppz_order_data(p_id);
  end if;
  if current_order.version is distinct from (p_command->>'version')::integer then
    raise exception 'The bill changed at another counter. Review the latest bill before retrying.' using errcode = '40001';
  end if;
  command_time := clock_timestamp();
  insert into public.ppz_operations values (operation_id, p_id, kind, auth.uid(), p_command, command_time);

  case kind
    when 'extend' then
      if current_order.has_override and not coalesce((change->>'confirmAdjustment')::boolean, false) then
        raise exception 'Confirm the existing bill adjustment.';
      end if;
      if coalesce(jsonb_array_length(change->'sessions'), 0) not between 1 and 7 then raise exception 'Choose the machines to extend.'; end if;
      if (select count(distinct value->>'id') from jsonb_array_elements(change->'sessions')) <> jsonb_array_length(change->'sessions')
        then raise exception 'Choose each machine only once.'; end if;
      for selected in select value from jsonb_array_elements(change->'sessions')
      loop
        select * into playing from public.ppz_sessions
          where id = (selected->>'id')::uuid and order_id = p_id and ended_at is null for update;
        if not found then raise exception 'This session has ended.'; end if;
        extra := (selected->>'minutes')::integer;
        if extra is null or extra not between 1 and 999999 or playing.minutes + extra > 999999
          then raise exception 'Enter a valid number of extension minutes.'; end if;
        mins := playing.minutes + extra;
        computed := public.ppz_tariff_price(mins, playing.short_minutes, playing.short_paise, playing.long_minutes, playing.long_paise);
        price := (selected->>'paise')::bigint;
        reason := nullif(btrim(selected->>'reason'), '');
        if (price is null and (computed is null or playing.manual_reason is not null or reason is not null))
          or (price is not null and reason is null) then
          raise exception 'Confirm the revised machine price and its reason.';
        end if;
        deadline := greatest(command_time, playing.scheduled_end_at) + extra * interval '1 minute';
        insert into public.ppz_session_extensions (operation_id, session_id, added_minutes, previous_end_at, revised_end_at, previous_paise, revised_paise)
        values (operation_id, playing.id, extra, playing.scheduled_end_at, deadline, playing.price_paise, coalesce(price, computed));
        update public.ppz_sessions set minutes = mins, scheduled_end_at = deadline, calculated_paise = computed,
          price_paise = coalesce(price, computed), manual_reason = reason, updated_at = command_time where id = playing.id;
      end loop;
    when 'end' then perform public.ppz_end_sessions(p_id, change->'ids', command_time);
    when 'finish' then
      if coalesce(jsonb_array_length(change->'payments'), 0) > 2
        or (select count(distinct value->>'method') from jsonb_array_elements(change->'payments')) <> coalesce(jsonb_array_length(change->'payments'), 0)
        then raise exception 'Split payments require one Cash amount and one UPI amount.'; end if;
      for selected in select value from jsonb_array_elements(change->'payments')
      loop
        perform public.ppz_add_payment(p_id, selected, command_time);
      end loop;
      if not coalesce((change->>'collectLater')::boolean, false)
        and current_order.balance_paise > coalesce((select sum((value->>'paise')::bigint) from jsonb_array_elements(change->'payments')), 0)
        then raise exception 'Collect the full balance or confirm collection later.'; end if;
      perform public.ppz_end_sessions(p_id, change->'ids', command_time);
    when 'game' then
      if coalesce(jsonb_array_length(change#>'{selection,machines}'), 0) = 0
        then raise exception 'Choose an available machine.'; end if;
      if change->>'replaceId' is not null then
        perform public.ppz_end_sessions(p_id, jsonb_build_array(change->>'replaceId'), command_time);
      end if;
      perform public.ppz_add_game(p_id, change->'selection', command_time);
    when 'food' then
      perform public.ppz_add_menu_food(p_id, change->'picks', command_time, operation_id);
      if change->'tokens' is not null then perform public.ppz_add_coins(p_id, change->'tokens'); end if;
    when 'foodQuantity' then perform public.ppz_change_food(p_id, change, command_time, operation_id);
    when 'price' then
      price := (change->>'finalPaise')::bigint;
      reason := nullif(btrim(change->>'reason'), '');
      if price is null or price not between 0 and 99999999999999 or reason is null or length(reason) > 160
        then raise exception 'Enter the agreed total and a reason.'; end if;
      update public.ppz_orders set has_override = true, adjustment_paise = price - current_order.calculated_paise where id = p_id;
    when 'refund' then
      price := (change->>'paise')::bigint;
      reason := nullif(btrim(change->>'reason'), '');
      select p.paise - coalesce((select sum(r.paise) from public.ppz_refunds r where r.payment_id = p.id), 0)
        into refundable from public.ppz_payments p where p.order_id = p_id and p.id = (change->>'paymentId')::uuid;
      if refundable is null or price is null or price not between 1 and refundable or reason is null or length(reason) > 160
        then raise exception 'Enter a refund within the amount still refundable and provide a reason.'; end if;
      insert into public.ppz_refunds values
        (operation_id, p_id, (change->>'paymentId')::uuid, price, reason, auth.uid(), command_time);
    when 'payment' then perform public.ppz_add_payment(p_id, change->'payment', command_time);
    when 'payments' then
      if coalesce(jsonb_array_length(change->'payments'), 0) <> 2
        or (select count(distinct value->>'method') from jsonb_array_elements(change->'payments')) <> 2
        then raise exception 'Split payments require one Cash amount and one UPI amount.'; end if;
      for selected in select value from jsonb_array_elements(change->'payments')
      loop
        perform public.ppz_add_payment(p_id, selected, command_time);
      end loop;
    when 'extras' then
      if jsonb_typeof(change->'extras') is distinct from 'object' then raise exception 'Enter food and coin quantities.'; end if;
      select coalesce((select quantity from public.ppz_order_items where order_id = p_id and line_key = 'maggi'), 0) into previous_maggi;
      next_maggi := coalesce((change#>>'{extras,maggi}')::bigint, 0);
      if next_maggi < previous_maggi then raise exception 'Use the food correction action and provide a reason.'; end if;
      perform public.ppz_set_extras(p_id, change->'extras');
      if next_maggi <> previous_maggi then
        perform public.ppz_audit_food(p_id, null, 'maggi', operation_id, command_time, 'Added to bill', previous_maggi, next_maggi, 5000);
      end if;
    else raise exception 'Unsupported counter operation.';
  end case;

  perform public.ppz_reprice(p_id, command_time, true);
  return public.ppz_order_data(p_id);
end;
$$;

revoke all on function
  public.ppz_food_costs(uuid),
  public.ppz_audit_food(uuid, uuid, text, uuid, timestamptz, text, bigint, bigint, bigint),
  public.ppz_add_menu_food(uuid, jsonb, timestamptz, uuid),
  public.ppz_change_food(uuid, jsonb, timestamptz, uuid),
  public.ppz_add_coins(uuid, jsonb),
  public.ppz_end_sessions(uuid, jsonb, timestamptz),
  public.ppz_add_game(uuid, jsonb, timestamptz)
from public, anon, authenticated;

grant execute on function public.ppz_food_costs(uuid) to authenticated;

commit;
