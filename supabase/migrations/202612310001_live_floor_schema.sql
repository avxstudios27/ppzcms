begin;

create table public.ppz_staff_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.ppz_pricing_rules (
  activity text primary key,
  short_minutes integer not null check (short_minutes > 0),
  short_paise bigint not null check (short_paise > 0),
  long_minutes integer not null check (long_minutes = short_minutes * 2),
  long_paise bigint not null check (long_paise > 0),
  controller_quote_paise bigint check (controller_quote_paise > 0)
);

insert into public.ppz_pricing_rules values
  ('ps5', 30, 7000, 60, 12000, 5000),
  ('ps4', 30, 6000, 60, 10000, 4000),
  ('racing', 30, 15000, 60, 22000, null),
  ('pool', 30, 13000, 60, 20000, null),
  ('air-hockey', 15, 5000, 30, 8000, null);

create table public.ppz_machines (
  id text primary key,
  label text not null,
  activity text references public.ppz_pricing_rules (activity),
  position integer not null unique
);

insert into public.ppz_machines values
  ('ps5-01', 'PS5 · 01', 'ps5', 1), ('ps5-02', 'PS5 · 02', 'ps5', 2),
  ('ps5-03', 'PS5 · 03', 'ps5', 3), ('ps4-01', 'PS4 · 01', 'ps4', 4),
  ('racing-01', 'Racing simulator', 'racing', 5), ('pool-01', 'Pool table', 'pool', 6),
  ('air-hockey-01', 'Air hockey', 'air-hockey', 7),
  ('arcade-01', 'Arcade · 01', null, 8), ('arcade-02', 'Arcade · 02', null, 9),
  ('arcade-03', 'Arcade · 03', null, 10), ('arcade-04', 'Arcade · 04', null, 11),
  ('arcade-05', 'Arcade · 05', null, 12);

create table public.ppz_customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  phone text not null check (phone = '' or phone ~ '^[6-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);

create table public.ppz_orders (
  id uuid primary key,
  number integer generated always as identity (start with 1001) unique not null,
  customer_id uuid not null references public.ppz_customers (id),
  created_by uuid not null,
  version integer not null default 0,
  has_override boolean not null default false,
  adjustment_paise bigint not null default 0,
  calculated_paise bigint not null default 0 check (calculated_paise between 0 and 99999999999999),
  final_paise bigint not null default 0 check (final_paise between 0 and 99999999999999),
  balance_paise bigint not null default 0 check (balance_paise between 0 and final_paise),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ppz_sessions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ppz_orders (id),
  selection_id uuid not null,
  machine_id text not null references public.ppz_machines (id),
  minutes integer not null check (minutes between 1 and 999999),
  starts_at timestamptz not null,
  scheduled_end_at timestamptz not null check (scheduled_end_at > starts_at),
  ended_at timestamptz check (ended_at >= starts_at),
  status text generated always as (case when ended_at is null then 'active' else 'ended' end) stored,
  original_minutes integer not null check (original_minutes between 1 and 999999),
  original_calculated_paise bigint check (original_calculated_paise between 0 and 99999999999999),
  original_paise bigint not null check (original_paise between 0 and 99999999999999),
  calculated_paise bigint check (calculated_paise between 0 and 99999999999999),
  price_paise bigint not null check (price_paise between 0 and 99999999999999),
  manual_reason text check (length(btrim(manual_reason)) between 1 and 160),
  short_minutes integer not null,
  short_paise bigint not null,
  long_minutes integer not null,
  long_paise bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, machine_id)
);
create unique index ppz_one_active_session_per_machine on public.ppz_sessions (machine_id) where ended_at is null;
create index ppz_active_by_order on public.ppz_sessions (order_id) where ended_at is null;

create table public.ppz_order_items (
  order_id uuid not null references public.ppz_orders (id),
  line_key text not null,
  kind text not null check (kind in ('controller', 'maggi', 'tokens')),
  selection_id uuid,
  quantity bigint not null check (quantity > 0 and quantity <= 9007199254740991),
  price_paise bigint not null check (price_paise between 0 and 99999999999999),
  custom_price boolean not null default false,
  primary key (order_id, line_key),
  check ((kind = 'controller') = (selection_id is not null))
);

create table public.ppz_payments (
  id uuid primary key,
  order_id uuid not null references public.ppz_orders (id),
  method text not null check (method in ('Cash', 'UPI')),
  paise bigint not null check (paise between 1 and 99999999999999),
  received_at timestamptz not null,
  recorded_by uuid not null
);
create index ppz_payments_by_order on public.ppz_payments (order_id, received_at desc);
create index ppz_recent_payments on public.ppz_payments (received_at desc);
create index ppz_open_balances on public.ppz_orders (number desc) where balance_paise > 0;

create table public.ppz_operations (
  id uuid primary key,
  order_id uuid not null references public.ppz_orders (id),
  kind text not null,
  actor_id uuid not null,
  request jsonb not null,
  created_at timestamptz not null default now()
);

create table public.ppz_session_extensions (
  operation_id uuid not null references public.ppz_operations (id),
  session_id uuid not null references public.ppz_sessions (id),
  added_minutes integer not null check (added_minutes > 0),
  previous_end_at timestamptz not null,
  revised_end_at timestamptz not null,
  previous_paise bigint not null,
  revised_paise bigint not null,
  primary key (operation_id, session_id)
);

do $$
declare
  name text;
begin
  foreach name in array array['staff_profiles', 'pricing_rules', 'machines', 'customers', 'orders', 'sessions',
    'order_items', 'payments', 'operations', 'session_extensions']
  loop
    execute format('alter table public.%I enable row level security', 'ppz_' || name);
    execute format('revoke all on public.%I from public, anon, authenticated', 'ppz_' || name);
  end loop;
end;
$$;

create function public.ppz_is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ppz_staff_profiles where user_id = auth.uid() and active);
$$;

revoke all on function public.ppz_is_staff() from public, anon, authenticated;
grant execute on function public.ppz_is_staff() to authenticated;

-- Realtime publishes the order revision only as an invalidation signal. Sensitive rows are read through checked RPCs.
grant select on public.ppz_orders to authenticated;
create policy ppz_staff_read_order_revisions on public.ppz_orders
  for select to authenticated using ((select public.ppz_is_staff()));

do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.ppz_orders;
  end if;
end;
$$;

commit;
