import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PPZ_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(modulePath).href : "@electric-sql/pglite");
const { pgcrypto } = await import(modulePath ? new URL("./contrib/pgcrypto.js", pathToFileURL(modulePath)).href : "@electric-sql/pglite/contrib/pgcrypto");
const db = await PGlite.create({ extensions: { pgcrypto } });
const first = randomUUID();
const second = randomUUID();
const outsider = randomUUID();

async function role(name, uid) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await db.exec(`set role ${name}`);
}

async function rpc(name, data) {
  const query = data === undefined ? `select public.${name}() as result` : `select public.${name}($1::jsonb) as result`;
  const { rows: [row] } = await db.query(query, data === undefined ? [] : [JSON.stringify(data)]);
  return row.result;
}

function draft(ids, minutes = 120) {
  const id = randomUUID();
  return {
    id, customerName: "Database fixture", phone: "", selections: [{
      id: randomUUID(), activityId: "ps5", controllers: { quantity: 0, paise: 0 },
      machines: ids.map((machineId) => ({ machineId, time: { minutes } })),
    }], payments: [], extras: { maggi: 0, tokens: { quantity: 0 } },
  };
}

function command(order, action) { return { id: randomUUID(), orderId: order.id, version: order.version, action }; }

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create table auth.sessions (id uuid primary key, user_id uuid not null);
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create publication supabase_realtime;
  `);
  for (const file of (await readdir("supabase/migrations")).sort()) {
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
  await db.query("insert into auth.users(id) values ($1), ($2), ($3)", [first, second, outsider]);
  await db.query("insert into public.ppz_staff_profiles (user_id) values ($1), ($2)", [first, second]);
  const { rows: [{ count }] } = await db.query("select count(*)::integer from public.ppz_machines");
  assert.equal(count, 12);
  await role("anon");
  await assert.rejects(rpc("ppz_snapshot"), /permission denied/);
  await role("authenticated", outsider);
  assert.equal(await rpc("ppz_is_staff"), false);
  await assert.rejects(rpc("ppz_snapshot"), /Staff access is required/);
  await assert.rejects(db.query("insert into public.ppz_staff_profiles (user_id) values ($1)", [outsider]), /permission denied/);
  assert.equal((await db.query("select * from public.ppz_orders")).rows.length, 0);

  await role("authenticated", first);
  assert.equal(await rpc("ppz_is_staff"), true);
  const groupDraft = draft(["ps5-01", "ps5-02", "ps5-03"]);
  let order = await rpc("ppz_start", groupDraft);
  assert.equal(order.final_paise, 72_000);
  assert.equal(order.sessions.length, 3);
  assert.equal(new Set(order.sessions.map(({ starts_at }) => starts_at)).size, 1);
  assert.equal((await rpc("ppz_start", groupDraft)).id, order.id);

  await role("authenticated", second);
  await assert.rejects(rpc("ppz_start", draft(["ps5-01"], 30)), /already occupied/);
  assert.equal((await rpc("ppz_snapshot")).orders.length, 1);
  await assert.rejects(db.query("update public.ppz_orders set final_paise = 1"), /permission denied/);

  // Expire one machine without ending it. The database must still reject another start.
  await db.exec("reset role");
  await db.query(`update public.ppz_sessions set starts_at = now() - interval '121 minutes',
    scheduled_end_at = now() - interval '1 minute' where id = $1`, [order.sessions[0].id]);
  await role("authenticated", second);
  await assert.rejects(rpc("ppz_start", draft(["ps5-01"], 30)), /already occupied/);

  order = await rpc("ppz_apply", command(order, { kind: "extras", extras: { maggi: 2, tokens: { quantity: 0 } } }));
  assert.equal(order.final_paise, 82_000);
  const payment = command(order, { kind: "payment", payment: { id: randomUUID(), method: "Cash", paise: 20_000 } });
  const paid = await rpc("ppz_apply", payment);
  assert.equal(paid.balance_paise, 62_000);
  assert.equal((await rpc("ppz_apply", payment)).payments.length, 1);
  await assert.rejects(rpc("ppz_apply", { ...payment, id: randomUUID() }), /bill changed/);
  await assert.rejects(rpc("ppz_apply", command(paid, { kind: "payment", payment: { id: randomUUID(), method: "UPI", paise: 62_001 } })), /cover payments/);

  const extension = command(paid, { kind: "extend", sessions: [{ id: order.sessions[0].id, minutes: 30 }], confirmAdjustment: false });
  order = await rpc("ppz_apply", extension);
  assert.equal(order.final_paise, 89_000);
  assert.equal(order.balance_paise, 69_000);
  assert.equal(order.sessions[0].minutes, 150);
  assert.ok(Date.parse(order.sessions[0].scheduled_end_at) - Date.now() > 29 * 60_000);
  assert.equal((await rpc("ppz_apply", extension)).sessions[0].minutes, 150);

  order = await rpc("ppz_apply", command(order, { kind: "end", ids: [order.sessions[0].id] }));
  assert.equal(order.sessions.filter(({ ended_at }) => ended_at === null).length, 2);
  assert.equal(order.balance_paise, 69_000);
  let single = await rpc("ppz_start", draft(["ps5-01"], 30));
  const singleId = single.sessions[0].id;
  single = await rpc("ppz_apply", command(single, { kind: "extend", sessions: [{ id: singleId, minutes: 30 }], confirmAdjustment: false }));
  assert.equal(single.final_paise, 12_000);
  assert.equal(single.sessions[0].original_paise, 7_000);
  assert.equal((await rpc("ppz_snapshot")).orders.length, 2);
  const split = command(single, { kind: "payments", payments: [
    { id: randomUUID(), method: "Cash", paise: 2000 }, { id: randomUUID(), method: "UPI", paise: 4000 },
  ] });
  const splitOrder = await rpc("ppz_apply", split);
  assert.equal(splitOrder.version, single.version + 1);
  assert.equal(splitOrder.payments.length, 2);
  assert.equal(splitOrder.balance_paise, 6000);
  assert.equal((await rpc("ppz_apply", split)).payments.length, 2);

  const menu = (await rpc("ppz_snapshot")).menu;
  assert.deepEqual(menu, [{ id: "maggi", name: "Maggi", unitPaise: 5000 }]);
  await assert.rejects(db.query("select cost_paise from public.ppz_menu_products"), /permission denied/);
  await assert.rejects(db.query("select * from public.ppz_food_costs($1::uuid)", [single.id]), /permission denied/);

  const pick = (quantity, unitPaise = 5000) => ({ productId: "maggi", quantity, unitPaise });
  const adding = command(splitOrder, { kind: "food", picks: [pick(2)] });
  single = await rpc("ppz_apply", adding);
  assert.equal(single.final_paise, 22_000);
  assert.equal((await rpc("ppz_apply", adding)).food[0].quantity, 2);
  const line = single.food[0];
  assert.deepEqual(Object.keys(line).sort(), ["id", "name", "productId", "quantity", "unitPaise"]);
  await assert.rejects(rpc("ppz_apply", command(single, { kind: "foodQuantity", lineId: line.id, quantity: 1, reason: "" })), /give a reason/);
  single = await rpc("ppz_apply", command(single, { kind: "foodQuantity", lineId: line.id, quantity: 1, reason: "Customer cancelled" }));
  assert.equal(single.final_paise, 17_000);

  await db.exec("reset role");
  const { rows: audit } = await db.query("select old_quantity, new_quantity, old_paise, new_paise, reason, actor_id from public.ppz_food_adjustments where line_id = $1 order by id", [line.id]);
  assert.deepEqual(audit.map((event) => [Number(event.old_quantity), Number(event.new_quantity), Number(event.old_paise), Number(event.new_paise), event.reason, event.actor_id]), [
    [0, 2, 0, 10_000, "Added to bill", second], [2, 1, 10_000, 5000, "Customer cancelled", second],
  ]);
  await db.query("update public.ppz_menu_products set sell_paise=5500, cost_paise=2500 where id='maggi'");
  await db.query("update public.ppz_staff_profiles set is_owner=true where user_id=$1", [first]);
  await role("authenticated", second);
  await assert.rejects(rpc("ppz_apply", command(single, { kind: "food", picks: [pick(1)] })), /menu changed/);
  single = await rpc("ppz_apply", command(single, { kind: "food", picks: [pick(1, 5500)] }));
  assert.equal(single.final_paise, 22_500);
  assert.equal(single.food.length, 2);
  await role("authenticated", first);
  await assert.rejects(db.query("select * from public.ppz_food_costs($1::uuid)", [single.id]), /permission denied/);
  await db.exec("reset role");
  const { rows: costs } = await db.query("select * from public.ppz_food_lines where order_id=$1 order by sell_paise", [single.id]);
  assert.deepEqual(costs.map(({ sell_paise, cost_paise, selling_total_paise, cost_total_paise }) =>
    [Number(sell_paise), Number(cost_paise), Number(selling_total_paise), Number(cost_total_paise)]),
  [[5000, 2000, 5000, 2000], [5500, 2500, 5500, 2500]]);
  assert.ok(costs.every(({ recorded_at }) => Number.isFinite(Date.parse(recorded_at))));
  await role("authenticated", second);

  const replace = (machineId, activityId) => ({
    kind: "game", replaceId: singleId, selection: {
      id: randomUUID(), activityId, controllers: { quantity: 0, paise: 0 },
      machines: [{ machineId, time: { minutes: 30 } }],
    },
  });
  await assert.rejects(rpc("ppz_apply", command(single, replace("ps5-02", "ps5"))), /already occupied/);
  assert.equal((await rpc("ppz_snapshot")).orders.find(({ id }) => id === single.id).sessions[0].ended_at, null);
  single = await rpc("ppz_apply", command(single, replace("pool-01", "pool")));
  assert.equal(single.final_paise, 35_500);
  assert.equal(single.customer.name, "Database fixture");
  assert.ok(single.sessions.find(({ id }) => id === singleId).ended_at);
  const poolId = single.sessions.find(({ machine_id }) => machine_id === "pool-01").id;
  const insufficient = command(single, { kind: "finish", ids: [poolId], collectLater: false, payments: [{ id: randomUUID(), method: "UPI", paise: 50 }] });
  await assert.rejects(rpc("ppz_apply", insufficient), /Collect the full balance/);
  assert.equal((await rpc("ppz_snapshot")).orders.find(({ id }) => id === single.id).payments.length, 2);
  const checkout = command(single, { kind: "finish", ids: [poolId], collectLater: false, payments: [
    { id: randomUUID(), method: "Cash", paise: 20_000 }, { id: randomUUID(), method: "UPI", paise: 9500 },
  ] });
  single = await rpc("ppz_apply", checkout);
  assert.equal(single.balance_paise, 0);
  assert.ok(single.sessions.every(({ ended_at }) => ended_at));
  assert.equal((await rpc("ppz_apply", checkout)).payments.length, 4);

  const remove = (current) => command(current, { kind: "foodQuantity", lineId: line.id, quantity: 0, reason: "Customer cancelled" });
  await assert.rejects(rpc("ppz_apply", remove(single)), /cover payments/);
  const refund = command(single, { kind: "refund", paymentId: checkout.action.payments[0].id, paise: 5000, reason: "Returned in cash" });
  single = await rpc("ppz_apply", refund);
  assert.equal(single.balance_paise, 5000);
  assert.equal((await rpc("ppz_apply", refund)).refunds.length, 1);
  single = await rpc("ppz_apply", remove(single));
  assert.equal(single.balance_paise, 0);

  const sale = { ...draft([]), selections: [], food: [pick(1, 5500)], extras: { maggi: 0, tokens: { quantity: 3 } } };
  const saleOrder = await rpc("ppz_start", sale);
  assert.equal(saleOrder.sessions.length, 0);
  assert.equal(saleOrder.final_paise, 6500);
  let attached = await rpc("ppz_apply", command(order, { kind: "food", picks: [], tokens: { quantity: 3 } }));
  assert.equal(attached.final_paise, 90_000);
  attached = await rpc("ppz_apply", command(attached, { kind: "finish", ids: attached.sessions.filter(({ ended_at }) => !ended_at).map(({ id }) => id), payments: [], collectLater: true }));
  assert.equal(attached.balance_paise, 70_000);
  assert.ok(attached.sessions.every(({ ended_at }) => ended_at));

  async function register(pDay, exporting = false) {
    const { rows: [row] } = await db.query("select public.ppz_register_day($1::date, $2) as result", [pDay, exporting]);
    return row.result;
  }
  async function registerBill(id) {
    const { rows: [row] } = await db.query("select public.ppz_register_bill($1::uuid) as result", [id]);
    return row.result;
  }
  const opening = "2025-12-31T18:29:59Z";
  const settlement = "2025-12-31T18:30:00Z";
  const deposit = { id: randomUUID(), method: "UPI", paise: 20_000 };
  const historicalDraft = draft(["ps5-01", "ps5-02", "ps5-03"]);
  historicalDraft.extras.maggi = 2;
  historicalDraft.phone = "9876543210";
  historicalDraft.payments = [deposit];
  const archive = await rpc("ppz_start", historicalDraft);
  assert.equal(archive.final_paise, 82_000);
  const receipt = { id: randomUUID(), method: "Cash", paise: 62_000 };
  const pay = command(archive, { kind: "payment", payment: receipt });
  await role("authenticated", first);
  const settled = await rpc("ppz_apply", pay);
  assert.equal(settled.balance_paise, 0);
  assert.equal(settled.sessions.filter(({ ended_at }) => ended_at === null).length, 3);
  assert.equal((await rpc("ppz_apply", pay)).payments.length, 2);
  await role("authenticated", second);
  await assert.rejects(rpc("ppz_apply", command(archive, { kind: "payment", payment: { ...receipt, id: randomUUID() } })), /bill changed/);
  await db.exec("reset role; set timezone = 'America/Los_Angeles'");
  await db.query("update public.ppz_orders set created_at = $1 where id = $2", [opening, archive.id]);
  await db.query("update public.ppz_payments set received_at = $1 where id = $2", [opening, deposit.id]);
  await db.query("update public.ppz_payments set received_at = $1 where id = $2", [settlement, receipt.id]);

  await role("authenticated", second);
  const priorDay = await register("2025-12-31");
  assert.equal(priorDay.canExport, false);
  assert.equal(priorDay.orders.length, 1);
  assert.equal(priorDay.orders[0].id, archive.id);
  assert.equal(priorDay.orders[0].customer.phone, historicalDraft.phone);
  assert.equal(priorDay.orders[0].payments.length, 2);
  assert.equal(priorDay.earlierReceipts.length, 0);
  const laterDay = await register("2026-01-01");
  assert.deepEqual(laterDay.orders, []);
  assert.equal(laterDay.earlierReceipts.length, 1);
  assert.deepEqual([laterDay.earlierReceipts[0].orderId, laterDay.earlierReceipts[0].method, laterDay.earlierReceipts[0].paise], [archive.id, "Cash", 62_000]);
  assert.equal((await registerBill(archive.id)).balance_paise, 0);
  await assert.rejects(register("2026-01-01", true), /Owner access/);
  await assert.rejects(register("2999-01-01"), /past date/);
  await role("authenticated", first);
  const exported = await register("2025-12-31", true);
  assert.equal(exported.canExport, true);
  assert.equal(exported.orders[0].customer.phone, undefined);
  await role("authenticated", outsider);
  await assert.rejects(register("2025-12-31"), /Staff access/);
  await assert.rejects(registerBill(archive.id), /Staff access/);
  await role("anon");
  await assert.rejects(register("2025-12-31"), /permission denied/);

  async function customers(query = "", day = null, page = 0) {
    const { rows: [row] } = await db.query("select public.ppz_customer_directory($1, $2, $3::date) as result", [query, page, day]);
    return row.result;
  }
  async function history(customerId, day = null) {
    const { rows: [row] } = await db.query("select public.ppz_customer_history($1::uuid, 0, $2::date) as result", [customerId, day]);
    return row.result;
  }
  function createProfile(id, name, phone = "", shared = false) {
    return db.query("select public.ppz_create_customer($1::uuid, $2, $3, $4)", [id, name, phone, shared]);
  }
  const add = (name, paise, options = {}) => ({
    id: randomUUID(), customerName: name, phone: "", selections: [], payments: [],
    extras: { maggi: 0, tokens: { quantity: 3, customPaise: paise } }, ...options,
  });

  await assert.rejects(customers(), /permission denied/);
  await role("authenticated", outsider);
  await assert.rejects(customers(), /Staff access/);
  await assert.rejects(db.query("select public.ppz_customer_contact($1::uuid, null)", [archive.customer_id]), /Staff access/);
  await role("authenticated", second);
  const groupProfile = await history(archive.customer_id, "2025-12-31");
  assert.deepEqual([groupProfile.customer.visits, groupProfile.customer.billed, groupProfile.customer.due, groupProfile.customer.topActivity], [1, 82_000, 0, "PS5"]);
  const phoneSearch = await customers("+91 (98765) 43210");
  assert.equal(phoneSearch.total, 1);
  assert.equal(phoneSearch.customers[0].hasPhone, true);
  assert.equal(phoneSearch.customers[0].phone, undefined);
  assert.equal(groupProfile.orders[0].customer.phone, undefined);
  assert.equal(groupProfile.orders[0].hasCustomerPhone, true);
  const suggestion = (await db.query("select public.ppz_customer_suggestions($1, $2) as result", ["3210", ""])).rows[0].result[0];
  assert.equal(suggestion.id, archive.customer_id);
  assert.equal(suggestion.maskedPhone, "•••• 3210");
  await assert.rejects(db.query("select phone from public.ppz_customers"), /permission denied/);
  await assert.rejects(db.query("select phone from public.ppz_order_customer_snapshots"), /permission denied/);

  const reusable = randomUUID();
  await createProfile(reusable, 'आशा "Patel"');
  await createProfile(reusable, 'आशा "Patel"');
  assert.equal((await customers("आशा")).total, 1);
  assert.equal((await history(reusable)).customer.visits, 0);
  await assert.rejects(createProfile(randomUUID(), "Shared member", "9876543210"), /saved customer uses/);
  const shared = randomUUID();
  await createProfile(shared, "Shared member", "9876543210", true);
  assert.equal((await customers("3210")).total, 2);
  await assert.rejects(rpc("ppz_start", add("New person", 2000, { phone: "9876543210" })), /saved customer uses/);
  await assert.rejects(rpc("ppz_start", add("Shared member", 2000, { phone: "9876543210", customerId: archive.customer_id })), /details changed/);

  const linkedBills = [];
  for (const total of [22_000, 2000, 34_000, 25_000]) {
    const saleDraft = add('आशा "Patel"', total, { customerId: reusable });
    const created = await rpc("ppz_start", saleDraft);
    assert.equal(created.customer_id, reusable);
    assert.equal((await rpc("ppz_start", saleDraft)).id, created.id);
    linkedBills.push(created);
  }
  const relative = await rpc("ppz_start", add("Shared member", 2000, { customerId: shared, phone: "9876543210" }));
  const stranger = await rpc("ppz_start", add('आशा "Patel"', 2000));
  assert.notEqual(stranger.customer_id, reusable);
  const anonymous = await rpc("ppz_start", add("", 2000));
  assert.equal(anonymous.customer_id, null);
  assert.equal(anonymous.customer.name, "Walk-in");
  const profile = await history(reusable);
  assert.deepEqual([profile.customer.billed, profile.customer.visits, profile.customer.topActivity], [83_000, 4, "Arcade"]);
  assert.equal((await customers("आशा")).total, 2);

  await db.exec("reset role");
  const unlinked = await db.query("insert into public.ppz_orders (id, customer_id, created_by, created_at) values (gen_random_uuid(), null, $1, $2) returning id", [second, opening]);
  await db.query("insert into public.ppz_order_customer_snapshots values ($1, $2, '')", [unlinked.rows[0].id, 'आशा "Patel"']);
  await db.query("update public.ppz_orders set created_at = $1 where id in ($2, $3, $4, $5)", [opening, linkedBills[0].id, relative.id, anonymous.id, stranger.id]);
  await role("authenticated", second);
  const datedCustomers = await customers("", "2025-12-31");
  assert.deepEqual([datedCustomers.total, datedCustomers.distinctCustomers, datedCustomers.unlinked], [5, 4, 1]);
  assert.equal(datedCustomers.orders.find(({ id }) => id === unlinked.rows[0].id).customer_id, null);
  assert.equal((await history(reusable, "2025-12-31")).total, 1);
  assert.equal((await history(reusable, "2025-12-31")).customer.visits, 4);

  console.log("Passed PostgreSQL migrations, RLS and grants, authorized staff writes, atomic start, active-machine exclusion, historical food costs, audited corrections, atomic game switching, checkout, refunds, Quick Sale, payment idempotency, IST register boundaries, day-of-collection attribution, owner-only export, customer authorization and identity, private phone lookup, and visit aggregation.");
} finally {
  await db.close();
}
