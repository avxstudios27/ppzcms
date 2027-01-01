begin;

create index ppz_register_orders_by_date on public.ppz_orders (created_at, number);
create index ppz_register_refunds_by_date on public.ppz_refunds (recorded_at, id);

-- Day bounds follow the business timezone regardless of the browser or server timezone.
create function public.ppz_register_day(p_day date, p_export boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  day_start timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  owner_access boolean;
  bills jsonb;
  earlier jsonb;
begin
  perform public.ppz_assert_staff();
  if p_day is null or p_day < date '1900-01-01'
    or p_day > (statement_timestamp() at time zone 'Asia/Kolkata')::date then
    raise exception 'Choose today or a past date.';
  end if;
  select exists (select 1 from public.ppz_staff_profiles where user_id = auth.uid() and active and is_owner)
    into owner_access;
  if p_export and not owner_access then
    raise exception 'Owner access is required to export the register.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    case when p_export then bill.data #- '{customer,phone}' else bill.data end
    order by bill.created_at, bill.number
  ), '[]'::jsonb)
  into bills
  from (
    select o.created_at, o.number, public.ppz_order_data(o.id) as data
    from public.ppz_orders o where o.created_at >= day_start and o.created_at < day_end
  ) bill;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', receipt.id, 'orderId', receipt.order_id, 'number', receipt.number,
    'method', receipt.method, 'paise', receipt.paise, 'receivedAt', receipt.received_at,
    'refund', receipt.refund
  ) order by receipt.received_at desc, receipt.id desc), '[]'::jsonb)
  into earlier
  from (
    select p.id, p.order_id, o.number, p.method, p.paise, p.received_at, false as refund
    from public.ppz_payments p join public.ppz_orders o on o.id = p.order_id
    where p.received_at >= day_start and p.received_at < day_end and o.created_at < day_start
    union all
    select r.id, r.order_id, o.number, p.method, -r.paise, r.recorded_at, true
    from public.ppz_refunds r join public.ppz_payments p on p.id = r.payment_id
    join public.ppz_orders o on o.id = r.order_id
    where r.recorded_at >= day_start and r.recorded_at < day_end and o.created_at < day_start
  ) receipt;

  return jsonb_build_object('orders', bills, 'earlierReceipts', earlier, 'canExport', owner_access);
end;
$$;

create function public.ppz_register_bill(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  bill jsonb;
begin
  perform public.ppz_assert_staff();
  bill := public.ppz_order_data(p_order);
  if bill is null then raise exception 'This bill is unavailable.'; end if;
  return bill;
end;
$$;

revoke all on function public.ppz_register_day(date, boolean), public.ppz_register_bill(uuid) from public, anon, authenticated;
grant execute on function public.ppz_register_day(date, boolean), public.ppz_register_bill(uuid) to authenticated;

commit;
