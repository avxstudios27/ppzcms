begin;

create function public.ppz_assert_staff()
returns void language plpgsql stable set search_path = '' as $$
begin
  if not public.ppz_is_staff() then
    raise exception 'Staff access is required.' using errcode = '42501';
  end if;
end;
$$;

create function public.ppz_tariff_price(minutes integer, short_min integer, short_price bigint, long_min integer, long_price bigint)
returns bigint language sql immutable strict set search_path = '' as $$
  select case when minutes between 1 and 999999 and minutes % long_min in (0, short_min)
    then minutes / long_min * long_price + case when minutes % long_min = 0 then 0 else short_price end end;
$$;

create function public.ppz_order_data(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(o) || jsonb_build_object(
    'customer', jsonb_build_object('name', c.name, 'phone', c.phone),
    'sessions', coalesce((select jsonb_agg(to_jsonb(s) order by m.position) from public.ppz_sessions s
      join public.ppz_machines m on m.id = s.machine_id where s.order_id = o.id), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.line_key) from public.ppz_order_items i where i.order_id = o.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.received_at, p.id) from public.ppz_payments p where p.order_id = o.id), '[]'::jsonb)
  )
  from public.ppz_orders o join public.ppz_customers c on c.id = o.customer_id
  where o.id = p_id;
$$;

create function public.ppz_reprice(p_id uuid, p_now timestamptz, p_bump boolean)
returns void language plpgsql set search_path = '' as $$
declare
  subtotal numeric;
  total numeric;
  paid numeric;
begin
  select coalesce((select sum(price_paise) from public.ppz_sessions where order_id = p_id), 0)
    + coalesce((select sum(price_paise) from public.ppz_order_items where order_id = p_id), 0)
    into subtotal;
  select subtotal + adjustment_paise into total from public.ppz_orders where id = p_id;
  select coalesce(sum(paise), 0) into paid from public.ppz_payments where order_id = p_id;
  if subtotal > 99999999999999 or total > 99999999999999 or total < paid then
    raise exception 'The revised bill must cover payments already received and stay within the supported amount.';
  end if;

  update public.ppz_orders set calculated_paise = subtotal, final_paise = total, balance_paise = total - paid,
    updated_at = p_now, version = version + case when p_bump then 1 else 0 end
  where id = p_id;
end;
$$;

create function public.ppz_set_extras(p_id uuid, p_extras jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  maggi bigint := coalesce((p_extras->>'maggi')::bigint, 0);
  tokens bigint := coalesce((p_extras#>>'{tokens,quantity}')::bigint, 0);
  custom_paise bigint := (p_extras#>>'{tokens,customPaise}')::bigint;
begin
  if maggi < 0 or maggi > 19999999999 or tokens < 0 or tokens > 9007199254740991
    or (tokens > 0 and custom_paise is null and (tokens % 3 <> 0 or tokens / 3 > 99999999999))
  then raise exception 'Review the quantity and price of food and coins.'; end if;
  delete from public.ppz_order_items where order_id = p_id and kind in ('maggi', 'tokens');
  if maggi > 0 then
    insert into public.ppz_order_items (order_id, line_key, kind, quantity, price_paise)
    values (p_id, 'maggi', 'maggi', maggi, maggi * 5000);
  end if;
  if tokens > 0 then
    insert into public.ppz_order_items (order_id, line_key, kind, quantity, price_paise, custom_price)
    values (p_id, 'tokens', 'tokens', tokens, coalesce(custom_paise, tokens / 3 * 1000), custom_paise is not null);
  end if;
end;
$$;

create function public.ppz_add_payment(p_id uuid, p_payment jsonb, p_now timestamptz)
returns void language sql set search_path = '' as $$
  insert into public.ppz_payments (id, order_id, method, paise, received_at, recorded_by)
  values ((p_payment->>'id')::uuid, p_id, p_payment->>'method', (p_payment->>'paise')::bigint, p_now, auth.uid());
$$;

create function public.ppz_snapshot()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ppz_assert_staff();
  return jsonb_build_object(
    'serverNow', statement_timestamp(),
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

create function public.ppz_start(p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p_id uuid := (p_draft->>'id')::uuid;
  created timestamptz := statement_timestamp();
  person uuid;
  line jsonb;
  choice jsonb;
  payment jsonb;
  tariff public.ppz_pricing_rules%rowtype;
  mins integer;
  computed bigint;
  price bigint;
  agreed bigint;
  reason text;
  count_selected integer;
  controller_count bigint;
  controller_price bigint;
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
    select * into strict tariff from public.ppz_pricing_rules where activity = line->>'activityId';
    count_selected := jsonb_array_length(line->'machines');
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
  end loop;

  perform public.ppz_set_extras(p_id, p_draft->'extras');
  if not exists (select 1 from public.ppz_sessions where order_id = p_id)
    and not exists (select 1 from public.ppz_order_items where order_id = p_id) then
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

create function public.ppz_apply(p_command jsonb)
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
  session_id uuid;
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
    when 'end' then
      if coalesce(jsonb_array_length(change->'ids'), 0) not between 1 and 7 then raise exception 'Choose the machines to end.'; end if;
      for session_id in select value::uuid from jsonb_array_elements_text(change->'ids')
      loop
        update public.ppz_sessions set ended_at = command_time, updated_at = command_time
          where id = session_id and order_id = p_id and ended_at is null;
        if not found then raise exception 'One of these sessions has already ended.'; end if;
      end loop;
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
      perform public.ppz_set_extras(p_id, change->'extras');
    else raise exception 'Unsupported counter operation.';
  end case;

  perform public.ppz_reprice(p_id, command_time, true);
  return public.ppz_order_data(p_id);
end;
$$;

revoke all on function
  public.ppz_assert_staff(),
  public.ppz_tariff_price(integer, integer, bigint, integer, bigint),
  public.ppz_order_data(uuid),
  public.ppz_reprice(uuid, timestamptz, boolean),
  public.ppz_set_extras(uuid, jsonb),
  public.ppz_add_payment(uuid, jsonb, timestamptz),
  public.ppz_snapshot(), public.ppz_start(jsonb), public.ppz_apply(jsonb)
from public, anon, authenticated;

grant execute on function public.ppz_snapshot(), public.ppz_start(jsonb), public.ppz_apply(jsonb) to authenticated;

commit;
