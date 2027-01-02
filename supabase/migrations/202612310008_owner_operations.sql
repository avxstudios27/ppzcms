begin;

alter table public.ppz_menu_products add column category text not null default 'Food' check (category in ('Food','Drink','Snack','Other'));
alter table public.ppz_menu_products add column version integer not null default 1;
alter table public.ppz_pricing_rules add column version integer not null default 1;

create table ppz_owner.commands (
  id uuid primary key,
  actor uuid not null,
  action text not null,
  payload jsonb not null,
  result jsonb not null
);
alter table ppz_owner.commands enable row level security;

create function ppz_owner.bump(p_day date, p_allow_closed boolean default false)
returns void language plpgsql set search_path = '' as $$
begin
  if p_day is null then return; end if;
  if exists(select 1 from ppz_owner.closings where day = p_day) then
    if p_allow_closed then return; end if;
    raise exception 'This business day is closed. Its sales and records are locked.';
  end if;
  insert into ppz_owner.day_revisions values (p_day, 1)
    on conflict (day) do update set version = ppz_owner.day_revisions.version + 1;
end;
$$;

create function ppz_owner.guard_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  prior jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  next_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  old_day date;
  new_day date;
  payment_only boolean := false;
begin
  -- Closing and counter mutations share a transaction lock. The café has one register.
  perform pg_advisory_xact_lock(648124, 1);
  case tg_table_name
    when 'ppz_orders' then
      old_day := ppz_owner.business_day((prior->>'created_at')::timestamptz);
      new_day := ppz_owner.business_day((next_row->>'created_at')::timestamptz);
      payment_only := tg_op = 'UPDATE' and
        prior - array['balance_paise','version','updated_at'] = next_row - array['balance_paise','version','updated_at'];
    when 'ppz_payments' then
      old_day := ppz_owner.business_day((prior->>'received_at')::timestamptz);
      new_day := ppz_owner.business_day((next_row->>'received_at')::timestamptz);
    when 'ppz_refunds' then
      old_day := ppz_owner.business_day((prior->>'recorded_at')::timestamptz);
      new_day := ppz_owner.business_day((next_row->>'recorded_at')::timestamptz);
    when 'expenses' then
      old_day := (prior->>'day')::date;
      new_day := (next_row->>'day')::date;
    else
      select ppz_owner.business_day(created_at) into old_day from public.ppz_orders where id = (prior->>'order_id')::uuid;
      select ppz_owner.business_day(created_at) into new_day from public.ppz_orders where id = (next_row->>'order_id')::uuid;
  end case;
  perform ppz_owner.bump(old_day, payment_only);
  if new_day is distinct from old_day then perform ppz_owner.bump(new_day, payment_only); end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

do $$
declare
  relation regclass;
begin
  foreach relation in array array[
    'public.ppz_orders', 'public.ppz_sessions', 'public.ppz_order_items', 'public.ppz_food_lines',
    'public.ppz_payments', 'public.ppz_refunds', 'public.ppz_order_customer_snapshots', 'ppz_owner.expenses'
  ]::regclass[] loop
    execute format('create trigger ppz_guard_day before insert or update or delete on %s for each row execute function ppz_owner.guard_day()', relation);
  end loop;
end;
$$;

create function ppz_owner.record(p_action text, p_reference text, p_reason text, p_old jsonb, p_new jsonb, p_actor uuid default auth.uid())
returns void language sql set search_path = '' as $$
  insert into ppz_owner.audit (actor, action, reference, reason, before_value, after_value)
  select p_actor, p_action, p_reference, p_reason, p_old, p_new where p_actor is not null;
$$;

create function ppz_owner.counter_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  trail text := new.order_id::text;
begin
  case tg_table_name
    when 'ppz_payments' then
      perform ppz_owner.record('Payment', trail, null, null, jsonb_build_object('method', new.method, 'paise', new.paise), new.recorded_by);
    when 'ppz_refunds' then
      perform ppz_owner.record('Refund', trail, new.reason, null, jsonb_build_object('paise', new.paise), new.recorded_by);
    when 'ppz_food_adjustments' then
      if new.old_quantity <> new.new_quantity then
        perform ppz_owner.record(case when new.new_quantity < new.old_quantity then 'Item removed' else 'Food added' end, trail,
          new.reason, jsonb_build_object('quantity', new.old_quantity, 'paise', new.old_paise),
          jsonb_build_object('quantity', new.new_quantity, 'paise', new.new_paise, 'item', new.product_id), new.actor_id);
      end if;
    when 'ppz_operations' then
      if new.kind = 'price' then
        perform ppz_owner.record('Price edit', trail, new.request#>>'{action,reason}',
          (select jsonb_build_object('paise', final_paise) from public.ppz_orders where id = new.order_id),
          jsonb_build_object('paise', new.request#>'{action,finalPaise}'), new.actor_id);
      elsif new.kind in ('end','finish','game') then
        perform ppz_owner.record(case when new.kind = 'game' then 'Game added' else 'Session ended' end, trail, null, null, null, new.actor_id);
      end if;
    else raise exception 'Unknown audit source %.', tg_table_name;
  end case;
  return new;
end;
$$;

create trigger ppz_owner_audit_payment after insert on public.ppz_payments for each row execute function ppz_owner.counter_audit();
create trigger ppz_owner_audit_refund after insert on public.ppz_refunds for each row execute function ppz_owner.counter_audit();
create trigger ppz_owner_audit_food after insert on public.ppz_food_adjustments for each row execute function ppz_owner.counter_audit();
create trigger ppz_owner_audit_operation after insert on public.ppz_operations for each row execute function ppz_owner.counter_audit();

create function ppz_owner.extension_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform ppz_owner.record('Extension', (select order_id::text from public.ppz_sessions where id = new.session_id), null,
    jsonb_build_object('paise', new.previous_paise, 'end', new.previous_end_at),
    jsonb_build_object('paise', new.revised_paise, 'end', new.revised_end_at, 'minutes', new.added_minutes));
  return new;
end;
$$;
create trigger ppz_owner_audit_extension after insert on public.ppz_session_extensions for each row execute function ppz_owner.extension_audit();

create function ppz_owner.amount(p text, p_min bigint default 0)
returns bigint language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p !~ '^[0-9]{1,11}$' or p::bigint < p_min then raise exception 'Enter a valid amount.'; end if;
  return p::bigint;
end;
$$;

create function public.ppz_owner_write(p_token text, p_id uuid, p_action text, p_options jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  today date := ppz_owner.business_day(now());
  record_day date := (p_options->>'day')::date;
  reference uuid := (p_options->>'id')::uuid;
  expected_version integer := (p_options->>'version')::integer;
  reason text := btrim(coalesce(p_options->>'reason',''));
  before_value jsonb;
  after_value jsonb;
  saved ppz_owner.commands%rowtype;
  expense ppz_owner.expenses%rowtype;
  product public.ppz_menu_products%rowtype;
  tariff public.ppz_pricing_rules%rowtype;
  item text := p_options->>'item';
  title text := btrim(coalesce(p_options->>'name',''));
  selected_category text := p_options->>'category';
  selected_source text := p_options->>'source';
  memo text := btrim(coalesce(p_options->>'description',''));
  amount bigint;
  short_price bigint;
  long_price bigint;
  opening bigint;
  counted bigint;
  upi bigint;
  expected_cash bigint;
  sales jsonb;
  closing ppz_owner.closings%rowtype;
begin
  perform ppz_owner.require_unlock(p_token);
  if p_id is null or length(reason) > 250 or jsonb_typeof(p_options) is distinct from 'object' then raise exception 'Review the action details.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ppz-owner-command:' || p_id, 0));
  select * into saved from ppz_owner.commands where id = p_id;
  if found then
    if saved.actor <> auth.uid() or saved.action <> p_action or saved.payload <> p_options then raise exception 'This request was already used.'; end if;
    return saved.result;
  end if;

  case p_action
    when 'expense', 'voidExpense' then
      if reference is not null then
        select * into strict expense from ppz_owner.expenses where id = reference for update;
        if expected_version is distinct from expense.version or expense.voided then
          raise exception 'This expense changed. Open the latest entry.' using errcode = '40001';
        end if;
        before_value := to_jsonb(expense);
      end if;
      if p_action = 'voidExpense' then
        if reference is null or reason = '' then raise exception 'Provide a reason for voiding the expense.'; end if;
        update ppz_owner.expenses set voided = true, version = version + 1 where id = reference returning * into expense;
      else
        if record_day is null or record_day not between date '1900-01-01' and today or length(memo) > 250 then raise exception 'Review the expense date and description.'; end if;
        amount := ppz_owner.amount(p_options->>'paise', 1);
        perform pg_advisory_xact_lock(648124, 1);
        if not coalesce((p_options->>'allowDuplicate')::boolean, false)
          and exists (select 1 from ppz_owner.expenses e where not e.voided and (reference is null or e.id <> reference)
            and e.day = record_day and e.category = selected_category and e.source = selected_source and e.paise = amount) then
          return jsonb_build_object('duplicate', true);
        end if;
        if reference is null then
          insert into ppz_owner.expenses(id, day, category, source, paise, description)
            values (p_id, record_day, selected_category, selected_source, amount, memo) returning * into expense;
        else
          update ppz_owner.expenses set day = record_day, category = selected_category,
            source = p_options->>'source', paise = amount, description = memo, version = version + 1
            where id = reference returning * into expense;
        end if;
      end if;
      after_value := to_jsonb(expense);
      perform ppz_owner.record(case when p_action = 'voidExpense' then 'Expense void' else 'Expense' end, expense.id::text, nullif(reason,''), before_value, after_value);
    when 'menu' then
      if item is null or length(title) not between 1 and 100 then raise exception 'Enter an item name.'; end if;
      amount := ppz_owner.amount(p_options->>'cost');
      short_price := ppz_owner.amount(p_options->>'sell', 1);
      if short_price < amount and not coalesce((p_options->>'confirmLoss')::boolean, false) then
        raise exception 'Confirm the selling price is below cost.';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('ppz-menu:' || item, 0));
      select * into product from public.ppz_menu_products where id = item for update;
      if found then
        if expected_version is distinct from product.version then raise exception 'This item changed. Open the latest item.' using errcode = '40001'; end if;
        before_value := to_jsonb(product);
        update public.ppz_menu_products set name = title, category = p_options->>'category', cost_paise = amount, sell_paise = short_price,
          enabled = coalesce((p_options->>'enabled')::boolean, true), version = version + 1 where id = item returning * into product;
      else
        if expected_version is not null then raise exception 'This item is unavailable.'; end if;
        insert into public.ppz_menu_products(id, name, category, cost_paise, sell_paise, enabled)
          values (item, title, selected_category, amount, short_price, coalesce((p_options->>'enabled')::boolean, true)) returning * into product;
      end if;
      after_value := to_jsonb(product);
      perform ppz_owner.record('Menu update', item, nullif(reason,''), before_value, after_value);
    when 'rate' then
      select * into strict tariff from public.ppz_pricing_rules where activity = item for update;
      if expected_version is distinct from tariff.version then raise exception 'This rate changed. Open the latest rates.' using errcode = '40001'; end if;
      if not coalesce((p_options->>'confirmed')::boolean, false) then raise exception 'Review and confirm the new tariff.'; end if;
      short_price := ppz_owner.amount(p_options->>'short', 1);
      long_price := ppz_owner.amount(p_options->>'long', 1);
      before_value := to_jsonb(tariff);
      update public.ppz_pricing_rules set short_paise = short_price, long_paise = long_price, version = version + 1
        where activity = item returning * into tariff;
      after_value := to_jsonb(tariff);
      perform ppz_owner.record('Rate update', item, nullif(reason,''), before_value, after_value);
    when 'legacyCost' then
      if reason = '' or not coalesce((p_options->>'confirmed')::boolean, false) then raise exception 'Review the specific bill and enter the source of the cost.'; end if;
      perform pg_advisory_xact_lock(648124, 1);
      select ppz_owner.business_day(o.created_at) into record_day from public.ppz_orders o
        join public.ppz_order_items i on i.order_id = o.id where o.id = reference and i.line_key = 'maggi';
      if record_day is null then raise exception 'This bill has no legacy food cost to fill in.'; end if;
      perform ppz_owner.bump(record_day);
      amount := ppz_owner.amount(p_options->>'cost');
      insert into ppz_owner.legacy_costs values(reference, 'maggi', amount) returning to_jsonb(legacy_costs) into after_value;
      perform ppz_owner.record('Food cost correction', reference::text, reason, null, after_value);
    when 'payment' then
      if p_options#>>'{command,action,kind}' not in ('payment','payments') or p_options#>>'{command,action,kind}' is null then
        raise exception 'Choose a payment to collect.';
      end if;
      after_value := public.ppz_apply(p_options->'command') #- '{customer,phone}';
      -- The counter payment RPC already owns payment idempotency and audit.
      return after_value;
    when 'close' then
      if record_day is null or record_day not between date '1900-01-01' and today then raise exception 'Choose one eligible date.'; end if;
      perform pg_advisory_xact_lock(648124, 1);
      if exists (select 1 from ppz_owner.closings where day = record_day) then raise exception 'This day has already closed.' using errcode = '40001'; end if;
      if (p_options->>'revision')::bigint is distinct from coalesce((select version from ppz_owner.day_revisions where day = record_day), 0) then
        raise exception 'The register changed. Reload the review and check the latest totals.' using errcode = '40001';
      end if;
      if exists (select 1 from public.ppz_sessions where ended_at is null and starts_at < (record_day + 1)::timestamp at time zone 'Asia/Kolkata') then
        raise exception 'End all open sessions for this day before closing.';
      end if;
      if not coalesce((p_options->>'confirmed')::boolean, false) then raise exception 'Review the outstanding bills and confirm closing.'; end if;
      opening := ppz_owner.amount(p_options->>'opening');
      counted := ppz_owner.amount(p_options->>'counted');
      upi := ppz_owner.amount(p_options->>'upi');
      sales := ppz_owner.summary(record_day, record_day);
      expected_cash := opening + (sales->>'cash')::bigint - (sales->>'drawer_expenses')::bigint
        + (sales->>'drawer_additions')::bigint - (sales->>'drawer_withdrawals')::bigint;
      if (counted <> expected_cash or upi <> (sales->>'upi')::bigint) and reason = '' then
        raise exception 'Enter a reason for the cash or UPI difference.';
      end if;
      sales := sales || jsonb_build_object('expected_cash', expected_cash, 'cash_variance', counted - expected_cash,
        'upi_variance', upi - (sales->>'upi')::bigint, 'outstanding', (select coalesce(jsonb_agg(
          jsonb_build_object('id', b.id, 'number', b.number, 'due', b.balance_paise) order by b.number), '[]')
          from ppz_owner.bills(record_day::timestamp at time zone 'Asia/Kolkata', (record_day+1)::timestamp at time zone 'Asia/Kolkata') b
          where b.balance_paise > 0));
      insert into ppz_owner.closings(day, operation, actor, opening, counted, upi_confirmed, reason, snapshot)
        values(record_day, p_id, auth.uid(), opening, counted, upi, reason, sales) returning * into closing;
      after_value := to_jsonb(closing) - 'actor' - 'operation';
      perform ppz_owner.record('Day closed', record_day::text, nullif(reason,''), null, after_value - 'snapshot');
    else raise exception 'Choose a valid owner action.';
  end case;

  insert into ppz_owner.commands values (p_id, auth.uid(), p_action, p_options, after_value);
  return after_value;
end;
$$;

revoke all on function public.ppz_owner_write(text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.ppz_owner_write(text, uuid, text, jsonb) to authenticated;
revoke all on all functions in schema ppz_owner from public, anon, authenticated;

create or replace function public.ppz_add_game(p_id uuid, line jsonb, created timestamptz)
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
  select * into strict tariff from public.ppz_pricing_rules where activity = line->>'activityId' for share;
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
    if choice ? 'expectedPaise' and (choice->>'expectedPaise')::bigint is distinct from coalesce(price, computed) then
      raise exception 'The game rate changed. Review the updated price and try again.' using errcode = '40001';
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

create or replace function public.ppz_snapshot()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ppz_assert_staff();
  return jsonb_build_object(
    'serverNow', statement_timestamp(),
    'tariffs', (select jsonb_agg(to_jsonb(r) - 'version') from public.ppz_pricing_rules r),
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

create or replace function public.ppz_change_food(p_order uuid, p_change jsonb, p_now timestamptz, p_operation uuid)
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
  if new_quantity > old_quantity then
    perform public.ppz_add_menu_food(p_order, jsonb_build_array(jsonb_build_object(
      'productId', case when legacy then 'maggi' else line.product_id end,
      'unitPaise', case when legacy then 5000 else line.sell_paise end,
      'quantity', new_quantity - old_quantity
    )), p_now, p_operation);
    return;
  end if;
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

commit;
