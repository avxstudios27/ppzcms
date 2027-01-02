begin;

create index ppz_owner_sessions_by_order on public.ppz_sessions (order_id, machine_id, starts_at);

create table ppz_owner.expenses (
  id uuid primary key,
  day date not null,
  category text not null check (category in ('Rent','Salary','Utilities','Internet','Maintenance','Supplies','Other','Food procurement','Drawer addition','Drawer withdrawal')),
  source text not null check (source in ('Cash drawer','UPI','Bank','Owner paid')),
  paise bigint not null check (paise between 1 and 99999999999),
  description text not null check (length(description) <= 250),
  version integer not null default 1,
  voided boolean not null default false,
  check (category not in ('Drawer addition','Drawer withdrawal') or source = 'Cash drawer')
);
create index ppz_owner_expense_day on ppz_owner.expenses (day, id) where not voided;

create table ppz_owner.legacy_costs (
  order_id uuid not null references public.ppz_orders(id),
  line_key text not null,
  unit_paise bigint not null check (unit_paise between 0 and 9999999999),
  primary key (order_id, line_key)
);

create table ppz_owner.audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  actor uuid not null,
  action text not null,
  reference text,
  reason text,
  before_value jsonb,
  after_value jsonb
);
create index ppz_owner_audit_date on ppz_owner.audit (at desc, id desc);
create index ppz_owner_audit_action on ppz_owner.audit (action, at desc);

create table ppz_owner.closings (
  day date primary key,
  operation uuid not null unique,
  saved_at timestamptz not null default clock_timestamp(),
  actor uuid not null,
  opening bigint not null,
  counted bigint not null,
  upi_confirmed bigint not null,
  reason text not null,
  snapshot jsonb not null
);

alter table ppz_owner.expenses enable row level security;
alter table ppz_owner.legacy_costs enable row level security;
alter table ppz_owner.audit enable row level security;
alter table ppz_owner.closings enable row level security;

create function ppz_owner.business_day(at_time timestamptz)
returns date language sql immutable set search_path = '' as $$
  select (at_time at time zone 'Asia/Kolkata')::date;
$$;

create function ppz_owner.bills(p_start timestamptz, p_end timestamptz)
returns table (id uuid, number integer, created_at timestamptz, customer_id uuid, name text, final_paise bigint, balance_paise bigint, active boolean)
language sql stable set search_path = '' as $$
  select o.id, o.number, o.created_at, case when public.ppz_named_customer(b.name, b.phone) then o.customer_id end, coalesce(nullif(btrim(b.name), ''), 'Walk-in'),
    o.final_paise, o.balance_paise, exists(select 1 from public.ppz_sessions s where s.order_id = o.id and s.ended_at is null)
  from public.ppz_orders o
  left join public.ppz_order_customer_snapshots b on b.order_id = o.id
  where o.created_at >= p_start and o.created_at < p_end;
$$;

create function ppz_owner.receipts(p_start timestamptz, p_end timestamptz)
returns table (id uuid, order_id uuid, number integer, at timestamptz, method text, paise bigint, refund boolean, older boolean)
language sql stable set search_path = '' as $$
  select p.id, p.order_id, o.number, p.received_at, p.method, p.paise, false, o.created_at < p_start
  from public.ppz_payments p join public.ppz_orders o on o.id = p.order_id
  where p.received_at >= p_start and p.received_at < p_end
  union all
  select r.id, r.order_id, o.number, r.recorded_at, p.method, -r.paise, true, o.created_at < p_start
  from public.ppz_refunds r join public.ppz_payments p on p.id = r.payment_id join public.ppz_orders o on o.id = r.order_id
  where r.recorded_at >= p_start and r.recorded_at < p_end;
$$;

create function ppz_owner.lines(p_start timestamptz, p_end timestamptz)
returns table (order_id uuid, key text, group_name text, station text, product text, name text, units bigint, price bigint, unit_cost bigint, original bigint, paise bigint, sessions integer, minutes integer)
language sql stable set search_path = '' as $$
  with bills as materialized (select id, final_paise from ppz_owner.bills(p_start, p_end)),
  lines as (
    select s.order_id, 'session:' || s.id as key,
      case m.activity when 'ps5' then 'PS5' when 'ps4' then 'PS4' when 'racing' then 'Racing simulator'
        when 'pool' then 'Pool table' when 'air-hockey' then 'Air hockey' else 'Other gaming' end as group_name,
      m.label as station, null::text as product, null::text as name, 0::bigint as units, null::bigint as price,
      null::bigint as unit_cost, s.price_paise as original, 1 as sessions,
      floor(extract(epoch from s.ended_at - s.starts_at) / 60)::integer as minutes
    from bills b join public.ppz_sessions s on s.order_id = b.id join public.ppz_machines m on m.id = s.machine_id
    union all
    select f.order_id, 'food:' || f.id, 'Food & drinks', 'Food & drinks', f.product_id, f.name, f.quantity,
      f.sell_paise, f.cost_paise, f.selling_total_paise, 0, null
    from bills b join public.ppz_food_lines f on f.order_id = b.id and f.quantity > 0
    union all
    select i.order_id, 'item:' || i.line_key,
      case i.kind when 'maggi' then 'Food & drinks' when 'tokens' then 'Arcade' else 'Extra controllers' end,
      case i.kind when 'maggi' then 'Food & drinks' when 'tokens' then 'Arcade' else 'Extra controllers' end,
      case when i.kind = 'maggi' then 'maggi' end, case when i.kind = 'maggi' then 'Maggi' end,
      i.quantity, case when i.kind = 'maggi' then i.price_paise / i.quantity end, c.unit_paise, i.price_paise, 0, null
    from bills b join public.ppz_order_items i on i.order_id = b.id
    left join ppz_owner.legacy_costs c on c.order_id = i.order_id and c.line_key = i.line_key
  ), weighted as (
    select l.*, b.final_paise, sum(l.original) over (partition by l.order_id) as total
    from lines l join bills b on b.id = l.order_id
  ), parts as (
    select w.*, coalesce(div(final_paise::numeric * original, nullif(total, 0)), 0)::bigint as base,
      coalesce(mod(final_paise::numeric * original, nullif(total, 0)), 0) as fraction
    from weighted w
  ), ranked as (
    select p.*, row_number() over (partition by p.order_id order by fraction desc, key) as rank,
      sum(base) over (partition by p.order_id) as bases
    from parts p
  )
  select r.order_id, r.key, r.group_name, r.station, r.product, r.name, r.units, r.price, r.unit_cost, r.original,
    base + case when total > 0 and rank <= final_paise - bases then 1 else 0 end, r.sessions, r.minutes from ranked r
  union all
  select b.id, 'unallocated', 'Unallocated adjustment', 'Unallocated adjustment', null, null, 0, null, null, 0,
    b.final_paise, 0, null
  from bills b
  where b.final_paise <> 0 and not exists (select 1 from lines l where l.order_id = b.id and l.original > 0);
$$;

create function ppz_owner.summary(p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$
  with bounds as (
    select p_from::timestamp at time zone 'Asia/Kolkata' as start_at,
      least((p_to + 1)::timestamp at time zone 'Asia/Kolkata', statement_timestamp()) as end_at
  ), bills as materialized (select b.* from bounds x, lateral ppz_owner.bills(x.start_at, x.end_at) b),
  receipts as (select r.* from bounds x, lateral ppz_owner.receipts(x.start_at, x.end_at) r),
  lines as materialized (select l.* from bounds x, lateral ppz_owner.lines(x.start_at, x.end_at) l),
  expenses as (select * from ppz_owner.expenses where day between p_from and p_to and not voided),
  b as (select count(*) as bills, coalesce(sum(final_paise), 0) as billed, coalesce(sum(balance_paise), 0) as due,
    count(*) filter (where balance_paise > 0) as due_count, count(*) filter (where active) as active from bills),
  r as (select coalesce(sum(paise), 0) as collected, coalesce(sum(paise) filter (where not refund), 0) as gross,
    coalesce(-sum(paise) filter (where refund), 0) as refunded, coalesce(sum(paise) filter (where older), 0) as older,
    coalesce(sum(paise) filter (where method = 'Cash'), 0) as cash, coalesce(sum(paise) filter (where method = 'UPI'), 0) as upi,
    coalesce(sum(paise) filter (where method = 'Cash' and not refund), 0) as cash_gross,
    coalesce(-sum(paise) filter (where method = 'Cash' and refund), 0) as cash_refunded,
    coalesce(sum(paise) filter (where method = 'UPI' and not refund), 0) as upi_gross,
    coalesce(-sum(paise) filter (where method = 'UPI' and refund), 0) as upi_refunded from receipts),
  f as (select coalesce(sum(paise) filter (where product is not null), 0) as food_sales,
    coalesce(sum(units::numeric * unit_cost) filter (where product is not null), 0) as food_cost,
    coalesce(sum(units) filter (where product is not null), 0) as units,
    coalesce(sum(units) filter (where product is not null and unit_cost is null), 0) as unknown_units from lines),
  e as (select coalesce(sum(paise) filter (where category not in ('Food procurement','Drawer addition','Drawer withdrawal')), 0) as expenses,
    coalesce(sum(paise) filter (where source = 'Cash drawer' and category not in ('Drawer addition','Drawer withdrawal')), 0) as drawer_expenses,
    coalesce(sum(paise) filter (where category = 'Drawer addition'), 0) as drawer_additions,
    coalesce(sum(paise) filter (where category = 'Drawer withdrawal'), 0) as drawer_withdrawals from expenses)
  select to_jsonb(b) || to_jsonb(r) || to_jsonb(f) || to_jsonb(e)
    || jsonb_build_object('profit', b.billed - f.food_cost - e.expenses, 'food_profit', f.food_sales - f.food_cost)
  from b, r, f, e;
$$;

create function ppz_owner.report_rows(p_view text, p_from date, p_to date, p_options jsonb)
returns setof jsonb language plpgsql stable set search_path = '' as $$
declare
  low timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  high timestamptz := least((p_to + 1)::timestamp at time zone 'Asia/Kolkata', statement_timestamp());
  search text := lower(btrim(left(coalesce(p_options->>'search', ''), 140)));
  pick text := nullif(p_options->>'filter', '');
  all_rows boolean := coalesce((p_options->>'export')::boolean, false);
  row_skip bigint := case when all_rows then 0 else greatest(0, coalesce((p_options->>'page')::integer, 0))::bigint * 25 end;
  row_limit integer := case when not all_rows then 26 end;
begin
  case p_view
  when 'sales' then
    return query select to_jsonb(x) from ppz_owner.bills(
      greatest(low, coalesce((p_options->>'slotStart')::timestamp at time zone 'Asia/Kolkata', low)),
      least(high, coalesce((p_options->>'slotEnd')::timestamp at time zone 'Asia/Kolkata', high))
      ) x
      where strpos(lower(x.name || ' #' || x.number), search) > 0
      and (pick is null or x.customer_id::text = pick or x.id::text = pick)
      order by x.created_at desc, x.number desc offset row_skip limit row_limit;
  when 'due' then
    return query select to_jsonb(x) || jsonb_build_object('activities', (
      select string_agg(distinct m.label, ', ') from public.ppz_sessions s join public.ppz_machines m on m.id = s.machine_id where s.order_id = x.id
    )) from ppz_owner.bills(case when pick = 'all' then '-infinity'::timestamptz else low end,
      case when pick = 'all' then statement_timestamp() else high end) x
      where x.balance_paise > 0 and strpos(lower(x.name || ' #' || x.number), search) > 0
      order by x.created_at desc, x.number desc offset row_skip limit row_limit;
  when 'collections' then
    return query select to_jsonb(x) || jsonb_build_object('name', coalesce(b.name, 'Walk-in'))
      from ppz_owner.receipts(low, high) x left join public.ppz_order_customer_snapshots b on b.order_id = x.order_id
      where (pick is null or x.method = pick) and strpos(lower(coalesce(b.name, '') || ' #' || x.number), search) > 0
      order by x.at desc, x.id offset row_skip limit row_limit;
  when 'stations' then
    return query select to_jsonb(x) from (
      select station as name, sum(paise) as paise, sum(sessions) as sessions, sum(minutes) as minutes
      from ppz_owner.lines(low, high) group by station order by sum(paise) desc, station
    ) x offset row_skip limit row_limit;
  when 'categories' then
    return query select to_jsonb(x) from (
      select group_name as name, sum(paise) as paise
      from ppz_owner.lines(low, high) group by group_name order by sum(paise) desc, group_name
    ) x offset row_skip limit row_limit;
  when 'customers' then
    return query select to_jsonb(x) from (
      select coalesce(b.customer_id, b.id) as id, (array_agg(b.name order by b.created_at desc, b.number desc))[1] as name,
        sum(b.final_paise) as billed, sum(b.final_paise - b.balance_paise) as paid, sum(b.balance_paise) as due, count(*) as bills
      from ppz_owner.bills(low, high) b
      where strpos(lower(b.name), search) > 0
      group by coalesce(b.customer_id, b.id) order by sum(b.final_paise) desc, coalesce(b.customer_id, b.id)
    ) x offset row_skip limit row_limit;
  when 'food' then
    return query select to_jsonb(x) from (
      select product as id, (array_agg(name order by name))[1] as name, sum(units) as units, sum(paise) as sales,
        sum(units::numeric * unit_cost) as cost, sum(paise) - coalesce(sum(units::numeric * unit_cost), 0) as profit,
        coalesce(sum(units) filter (where unit_cost is null), 0) as unknown,
        case when count(distinct price) = 1 then min(price) end as price,
        case when count(distinct unit_cost) = 1 and count(*) filter (where unit_cost is null) = 0 then min(unit_cost) end as unit_cost
        from ppz_owner.lines(low, high) where product is not null group by product order by sum(paise) desc, product
    ) x offset row_skip limit row_limit;
  when 'foodBills' then
    return query select to_jsonb(x) from (
      select l.order_id, l.key, b.number, b.created_at, l.name, l.units, l.price, l.unit_cost, l.paise
      from ppz_owner.lines(low, high) l join ppz_owner.bills(low, high) b on b.id = l.order_id
      where l.product = pick order by b.number desc, l.key
    ) x offset row_skip limit row_limit;
  when 'expenses' then
    return query select to_jsonb(x) from ppz_owner.expenses x where x.day between p_from and p_to and not x.voided
      and (pick is null or x.category = pick) and strpos(lower(x.category || ' ' || x.description || ' ' || x.source), search) > 0
      order by x.day desc, x.id offset row_skip limit row_limit;
  when 'activity' then
    return query select to_jsonb(x) - 'actor' || jsonb_build_object('actor',
      coalesce(nullif(u.raw_user_meta_data->>'display_name', ''), case when p.is_owner then 'Owner' else 'Counter' end), 'number', (select o.number from public.ppz_orders o where o.id::text = x.reference))
      from ppz_owner.audit x left join auth.users u on u.id = x.actor left join public.ppz_staff_profiles p on p.user_id = x.actor
      where x.at >= low and x.at < high and (pick is null or x.action = pick)
      order by x.at desc, x.id desc offset row_skip limit row_limit;
  when 'closings' then
    return query select jsonb_build_object('day', x.day, 'saved_at', x.saved_at, 'snapshot', x.snapshot,
      'opening', x.opening, 'counted', x.counted, 'upi_confirmed', x.upi_confirmed, 'reason', x.reason)
      from ppz_owner.closings x order by x.day desc offset row_skip limit row_limit;
  else raise exception 'Choose a valid report.';
  end case;
end;
$$;

create function ppz_owner.chart(p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$
  with limits as (
    select p_to - p_from + 1 as days, p_from::timestamp as first, (p_to + 1)::timestamp as last
  ), steps as (
    select *, case when days = 1 then interval '2 hours' when days <= 14 then interval '1 day'
      when days <= 35 then interval '7 days' else interval '1 month' end as step from limits
  ), segments as (
    select greatest(slot, first) as starts, least(slot + step, last) as ends, days
    from steps, lateral generate_series(case when days > 35 then date_trunc('month', first) else first end, last - interval '1 second', step) slot
  ), series as (
    select case when s.days = 1 then to_char(s.starts, 'HH24:MI') || '–' || to_char(s.ends, 'HH24:MI')
      when s.days <= 14 then to_char(s.starts, 'DD Mon')
      when s.days <= 35 then to_char(s.starts, 'DD Mon') || '–' || to_char(s.ends - interval '1 day', 'DD Mon')
      else to_char(s.starts, 'Mon YYYY') end as name,
      s.starts, s.ends, coalesce(sum(b.final_paise), 0) as paise
    from segments s left join public.ppz_orders b
      on b.created_at >= s.starts at time zone 'Asia/Kolkata' and b.created_at < least(s.ends at time zone 'Asia/Kolkata', statement_timestamp())
    group by s.starts, s.ends, s.days
  )
  select coalesce(jsonb_agg(to_jsonb(series) order by starts), '[]') from series;
$$;

create function public.ppz_owner_read(p_token text, p_view text, p_options jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  from_day date := coalesce((p_options->>'from')::date, ppz_owner.business_day(now()));
  to_day date := coalesce((p_options->>'to')::date, from_day);
  low timestamptz := from_day::timestamp at time zone 'Asia/Kolkata';
  high timestamptz := least((to_day + 1)::timestamp at time zone 'Asia/Kolkata', statement_timestamp());
  previous_from timestamptz := low - (to_day - from_day + 1) * interval '24 hours';
  previous_to timestamptz := previous_from + (high - low);
  previous_sales bigint;
  bill jsonb;
  bill_id uuid;
  result jsonb;
begin
  perform ppz_owner.require_unlock(p_token);
  if from_day < date '1900-01-01' or to_day < from_day or to_day > ppz_owner.business_day(now()) then
    raise exception 'Choose a valid reporting period.';
  end if;
  if p_view = 'overview' then
    if coalesce((p_options->>'month')::boolean, false) and extract(day from from_day) = 1
      and to_day < (from_day + interval '1 month')::date then
      previous_from := (from_day - interval '1 month') at time zone 'Asia/Kolkata';
      previous_to := case when to_day = (from_day + interval '1 month')::date - 1 then low
        else least(low, previous_from + (high - low)) end;
    end if;
    select sum(final_paise) into previous_sales from ppz_owner.bills(previous_from, previous_to);
    return ppz_owner.summary(from_day, to_day) || jsonb_build_object(
      'chart', ppz_owner.chart(from_day, to_day), 'asOf', statement_timestamp(),
      'previous', previous_sales, 'previousFrom', ppz_owner.business_day(previous_from),
      'previousTo', ppz_owner.business_day(previous_to - interval '1 microsecond'),
      'previousCutoff', previous_to,
      'categories', (select coalesce(jsonb_agg(x), '[]') from ppz_owner.report_rows('categories', from_day, to_day, '{}') x),
      'activity', (select coalesce(jsonb_agg(x), '[]') from (select * from ppz_owner.report_rows('activity', from_day, to_day, '{}') limit 3) a(x)),
      'closed', exists(select 1 from ppz_owner.closings where day = from_day and from_day = to_day)
    );
  elsif p_view = 'foodRanks' then
    with items as materialized (select * from ppz_owner.report_rows('food', from_day, to_day, '{"export":true}') x)
    select jsonb_build_array((select x from items order by (x->>'profit')::numeric desc, x->>'name' limit 1),
      (select x from items order by (x->>'units')::numeric desc, x->>'name' limit 1)) into result;
    return case when result->0 = 'null'::jsonb then '[]'::jsonb else result end;
  elsif p_view = 'expenseSummary' then
    select jsonb_build_object('sources', coalesce((select jsonb_agg(to_jsonb(s)) from (
      select source as name, sum(paise) as paise, count(*) as count from ppz_owner.expenses
      where day between from_day and to_day and not voided and category not in ('Food procurement','Drawer addition','Drawer withdrawal')
      group by source order by sum(paise) desc, source) s), '[]'),
      'categories', coalesce((select jsonb_agg(to_jsonb(s)) from (
      select category as name, sum(paise) as paise from ppz_owner.expenses
      where day between from_day and to_day and not voided and category not in ('Food procurement','Drawer addition','Drawer withdrawal')
      group by category order by sum(paise) desc, category) s), '[]'))
      into result;
    return result;
  elsif p_view = 'menu' then
    return jsonb_build_object(
      'rates', (select jsonb_agg(to_jsonb(x) order by array_position(array['ps5','ps4','racing','pool','air-hockey'], activity)) from public.ppz_pricing_rules x),
      'products', (select coalesce(jsonb_agg(to_jsonb(x) order by enabled desc, name, id), '[]') from public.ppz_menu_products x)
    );
  elsif p_view in ('bill', 'phone') then
    bill_id := (p_options->>'id')::uuid;
    bill := public.ppz_order_data(bill_id);
    if bill is null then raise exception 'This bill is unavailable.'; end if;
    if p_view = 'phone' then
      return jsonb_build_object('phone', bill#>>'{customer,phone}');
    end if;
    return bill #- '{customer,phone}';
  elsif p_view = 'expense' then
    select to_jsonb(e) into result from ppz_owner.expenses e where e.id = (p_options->>'id')::uuid;
    if result is null then raise exception 'This expense is unavailable.'; end if;
    return result;
  elsif p_view = 'close' then
    if from_day <> to_day then raise exception 'Choose one day to close.'; end if;
    select to_jsonb(c) - 'actor' - 'operation' into result from ppz_owner.closings c where c.day = from_day;
    bill := ppz_owner.summary(from_day, to_day);
    return jsonb_build_object('current', bill, 'saved', result, 'revision', coalesce((
      select version from ppz_owner.day_revisions where day = from_day), 0), 'unresolved', (
        select count(*) from public.ppz_sessions s where s.ended_at is null and s.starts_at < (from_day + 1)::timestamp at time zone 'Asia/Kolkata'
      ));
  end if;
  select coalesce(jsonb_agg(x), '[]') into result
  from ppz_owner.report_rows(p_view, from_day, to_day, p_options) x;
  return result;
end;
$$;

-- Reporting and reconciliation use this same revision, updated by the write guards in the next migration.
create table ppz_owner.day_revisions (day date primary key, version bigint not null);
alter table ppz_owner.day_revisions enable row level security;

revoke all on function public.ppz_owner_read(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.ppz_owner_read(text, text, jsonb) to authenticated;
revoke all on all functions in schema ppz_owner from public, anon, authenticated;

commit;
