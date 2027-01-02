begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema ppz_owner;
revoke all on schema ppz_owner from public, anon, authenticated;

create table ppz_owner.settings (
  singleton boolean primary key default true check (singleton),
  idle_seconds integer not null default 300 check (idle_seconds between 60 and 1800),
  lifetime_seconds integer not null default 1800 check (lifetime_seconds between 300 and 7200),
  check (lifetime_seconds >= idle_seconds)
);
insert into ppz_owner.settings default values;

create table ppz_owner.pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null
);

create table ppz_owner.unlocks (
  token_hash bytea primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  session_id uuid not null,
  touched_at timestamptz not null,
  expires_at timestamptz not null
);

create table ppz_owner.attempts (
  scope text primary key,
  failures integer not null,
  started_at timestamptz not null
);

alter table ppz_owner.settings enable row level security;
alter table ppz_owner.pins enable row level security;
alter table ppz_owner.unlocks enable row level security;
alter table ppz_owner.attempts enable row level security;

create function ppz_owner.session()
returns uuid language sql stable set search_path = '' as $$
  select s.id from auth.sessions s
  join public.ppz_staff_profiles p on p.user_id = s.user_id
  where s.id = nullif(auth.jwt()->>'session_id', '')::uuid and s.user_id = auth.uid()
    and p.active and p.is_owner;
$$;

create function ppz_owner.password_verified()
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) a
    where a->>'method' = 'password'
      and to_timestamp((a->>'timestamp')::double precision) between now() - interval '5 minutes' and now() + interval '10 seconds'
  );
$$;

create function public.ppz_owner_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owner', ppz_owner.session() is not null,
    'configured', ppz_owner.session() is not null and exists (select 1 from ppz_owner.pins where user_id = auth.uid()),
    'passwordVerified', ppz_owner.session() is not null and ppz_owner.password_verified()
  );
$$;

create function public.ppz_owner_set_pin(p_pin text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if ppz_owner.session() is null or not ppz_owner.password_verified() then
    raise exception 'Sign in again with the owner password.' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{6}$' then raise exception 'Enter a six-digit PIN.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ppz-owner:' || auth.uid(), 0));
  insert into ppz_owner.pins values (auth.uid(), extensions.crypt(p_pin, extensions.gen_salt('bf', 11)))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash;
  delete from ppz_owner.unlocks where user_id = auth.uid();
  delete from ppz_owner.attempts where scope = 'account:' || auth.uid();
end;
$$;

create function public.ppz_owner_unlock(p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := ppz_owner.session();
  actor uuid := auth.uid();
  at_time timestamptz := clock_timestamp();
  settings ppz_owner.settings%rowtype;
  account_key text := 'account:' || actor;
  source_key text;
  credential text;
  pin text;
  recent integer;
begin
  if sid is null then raise exception 'Owner access is required.' using errcode = '42501'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{6}$' then return jsonb_build_object('error', 'Enter a six-digit PIN.'); end if;
  source_key := 'source:' || encode(extensions.digest(coalesce(
    substring(nullif(current_setting('request.headers', true), '')::jsonb->>'x-forwarded-for' from '([a-fA-F0-9:.]{1,64})[[:space:]]*$'),
    inet_client_addr()::text, 'unknown'), 'sha256'), 'hex');
  perform pg_advisory_xact_lock(hashtextextended('ppz-owner:' || actor, 0));
  perform pg_advisory_xact_lock(hashtextextended(source_key, 0));
  select max(failures) into recent from ppz_owner.attempts
    where started_at > at_time - interval '15 minutes'
      and ((scope = account_key and failures >= 5) or (scope = source_key and failures >= 20));
  if recent is not null then return jsonb_build_object('error', 'Too many attempts. Try again in 15 minutes.'); end if;
  select pin_hash into pin from ppz_owner.pins where user_id = actor;
  if pin is null then return jsonb_build_object('error', 'Set up the owner PIN first.'); end if;
  if extensions.crypt(p_pin, pin) is distinct from pin then
    delete from ppz_owner.attempts where scope in (account_key, source_key) and started_at <= at_time - interval '15 minutes';
    insert into ppz_owner.attempts values (account_key, 1, at_time), (source_key, 1, at_time)
      on conflict (scope) do update set failures = ppz_owner.attempts.failures + 1;
    return jsonb_build_object('error', 'Incorrect PIN. Try again.');
  end if;
  delete from ppz_owner.attempts where scope = account_key;
  select * into strict settings from ppz_owner.settings;
  credential := encode(extensions.gen_random_bytes(32), 'hex');
  insert into ppz_owner.unlocks values (
    extensions.digest(credential, 'sha256'), actor, sid, at_time, at_time + make_interval(secs => settings.lifetime_seconds)
  ) on conflict (user_id) do update
    set token_hash = excluded.token_hash, session_id = excluded.session_id,
        touched_at = excluded.touched_at, expires_at = excluded.expires_at;
  return jsonb_build_object('token', credential, 'idleSeconds', settings.idle_seconds,
    'lifetimeSeconds', settings.lifetime_seconds);
end;
$$;

create function ppz_owner.require_unlock(p_token text, p_touch boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := ppz_owner.session();
  digest bytea;
  idle integer;
  at_time timestamptz := clock_timestamp();
begin
  if sid is null or p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'Unlock the Owner panel.' using errcode = '42501';
  end if;
  digest := extensions.digest(p_token, 'sha256');
  select idle_seconds into strict idle from ppz_owner.settings;
  if p_touch then
    update ppz_owner.unlocks set touched_at = greatest(touched_at, at_time)
    where token_hash = digest and session_id = sid and user_id = auth.uid() and expires_at > at_time
      and touched_at > at_time - make_interval(secs => idle);
  else
    perform 1 from ppz_owner.unlocks
    where token_hash = digest and session_id = sid and user_id = auth.uid() and expires_at > at_time
      and touched_at > at_time - make_interval(secs => idle);
  end if;
  if not found then raise exception 'Unlock the Owner panel.' using errcode = '42501'; end if;
end;
$$;

create function public.ppz_owner_touch(p_token text)
returns void language sql security definer set search_path = '' as $$
  select ppz_owner.require_unlock(p_token, true);
$$;

create function public.ppz_owner_lock(p_token text)
returns void language sql security definer set search_path = '' as $$
  delete from ppz_owner.unlocks where token_hash = extensions.digest(p_token, 'sha256')
    and user_id = auth.uid() and session_id::text = auth.jwt()->>'session_id';
$$;

revoke all on function public.ppz_food_costs(uuid) from public, anon, authenticated;
revoke all on function public.ppz_owner_status(), public.ppz_owner_set_pin(text), public.ppz_owner_unlock(text),
  public.ppz_owner_touch(text), public.ppz_owner_lock(text) from public, anon, authenticated;
grant execute on function public.ppz_owner_status(), public.ppz_owner_set_pin(text), public.ppz_owner_unlock(text),
  public.ppz_owner_touch(text), public.ppz_owner_lock(text) to authenticated;
revoke all on all functions in schema ppz_owner from public, anon, authenticated;

commit;
