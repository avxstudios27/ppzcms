import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PPZ_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(modulePath).href : "@electric-sql/pglite");
const db = await PGlite.create();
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
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create publication supabase_realtime;
  `);
  for (const file of (await readdir("supabase/migrations")).sort()) {
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
  await db.query("insert into auth.users values ($1), ($2), ($3)", [first, second, outsider]);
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

  console.log("Passed PostgreSQL migrations, RLS and grants, authorized staff writes, atomic start, active-machine exclusion, extension pricing, order versions, and payment idempotency.");
} finally {
  await db.close();
}
