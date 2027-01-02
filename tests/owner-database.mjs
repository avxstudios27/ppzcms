import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PPZ_PGLITE_MODULE;
const { PGlite } = await import(modulePath ? pathToFileURL(modulePath).href : "@electric-sql/pglite");
const { pgcrypto } = await import(modulePath ? new URL("./contrib/pgcrypto.js", pathToFileURL(modulePath)).href : "@electric-sql/pglite/contrib/pgcrypto");
const fixture = JSON.parse(await readFile(process.env.PPZ_OWNER_FIXTURES, "utf8"));
const db = await PGlite.create({ extensions: { pgcrypto } });
const owner = randomUUID();
const staff = randomUUID();
const session = randomUUID();
const otherSession = randomUUID();
const paise = (rupees) => rupees * 100;
let token;

async function role(name, uid, sid = session, recent = false, source = "203.0.113.19") {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('request.headers', $3, false)", [
    uid ?? "", JSON.stringify({ session_id: sid, amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - (recent ? 0 : 600) }] }),
    JSON.stringify({ "x-forwarded-for": source }),
  ]);
  await db.exec(`set role ${name}`);
}

async function rpc(name, args = []) {
  const { rows: [row] } = await db.query(`select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) as result`, args);
  return row.result;
}

const report = (view, from = fixture.day, to = from, options = {}) =>
  rpc("ppz_owner_read", [token, view, { from, to, ...options }]);
const write = (action, options, id = randomUUID()) => rpc("ppz_owner_write", [token, id, action, options]);

async function addBill(entry) {
  const id = randomUUID();
  const at = `${entry.day ?? fixture.day}T${entry.time ?? "12:00"}:00+05:30`;
  await db.query("insert into public.ppz_orders(id,created_by,created_at) values($1,$2,$3)", [id, staff, at]);
  await db.query("insert into public.ppz_order_customer_snapshots values($1,'Walk-in','')", [id]);
  if (entry.food) {
    const item = entry.food;
    const product = item.name.toLowerCase();
    await db.query("insert into public.ppz_menu_products(id,name,sell_paise,cost_paise) values($1,$2,$3,$4) on conflict do nothing",
      [product, item.name, paise(item.sell), paise(item.cost)]);
    await db.query(`insert into public.ppz_food_lines(order_id,product_id,name,sell_paise,cost_paise,quantity,recorded_at)
      values($1,$2,$3,$4,$5,$6,$7)`, [id, product, item.name, paise(item.sell), paise(item.cost), item.qty, at]);
  } else if (entry.station) {
    await db.query(`insert into public.ppz_sessions(order_id,selection_id,machine_id,minutes,starts_at,scheduled_end_at,ended_at,
      original_minutes,original_paise,price_paise,short_minutes,short_paise,long_minutes,long_paise)
      values($1,$2,$3,30,$4,$4::timestamptz + interval '30 minutes',$4::timestamptz + interval '30 minutes',30,$5,$5,30,7000,60,12000)`,
    [id, randomUUID(), entry.station, at, paise(entry.amount)]);
  } else if (entry.legacy) {
    await db.query("insert into public.ppz_order_items(order_id,line_key,kind,quantity,price_paise) values($1,'maggi','maggi',2,10000)", [id]);
  } else {
    await db.query("insert into public.ppz_order_items(order_id,line_key,kind,quantity,price_paise) values($1,'tokens','tokens',3,$2)", [id, paise(entry.amount)]);
  }
  for (const [method, amount] of Object.entries(entry.payments ?? {})) {
    if (amount > 0) await db.query("insert into public.ppz_payments values($1,$2,$3,$4,$5,$6)", [randomUUID(), id, method, paise(amount), at, staff]);
  }
  await db.query("select public.ppz_reprice($1,$2,false)", [id, at]);
  return id;
}

function dailyEntries() {
  const stations = { PS5: "ps5-01", PS4: "ps4-01", "Racing simulator": "racing-01", "Pool table": "pool-01", "Air hockey": "air-hockey-01" };
  const categories = Object.entries(fixture.salesByCategory).filter(([name]) => name !== "Food & drinks");
  const slots = [...fixture.salesByTwoHoursFrom10am];
  const entries = fixture.food.map((food) => ({ food, amount: food.qty * food.sell, time: "20:30" }));
  slots[5] -= fixture.dayTotals.foodRevenue;
  for (let slot = 0; slot < slots.length; slot++) {
    let remaining = slots[slot];
    while (remaining > 0) {
      const category = categories[0];
      const amount = Math.min(remaining, category[1]);
      entries.push({ amount, station: stations[category[0]], time: `${10 + slot * 2}:30` });
      category[1] -= amount;
      remaining -= amount;
      if (!category[1]) categories.shift();
    }
  }
  while (entries.length < fixture.dayTotals.billCount) {
    const biggest = entries.filter((entry) => !entry.food).sort((a, b) => b.amount - a.amount)[0];
    const split = Math.min(50, Math.floor(biggest.amount / 2));
    biggest.amount -= split;
    entries.push({ ...biggest, amount: split });
  }
  return entries;
}

function distribute(entries, cash, debts) {
  const eligible = [...entries].sort((a, b) => b.amount - a.amount);
  debts.forEach((debt, index) => { eligible[index].due = debt; assert.ok(eligible[index].amount >= debt); });
  return entries.map((entry) => {
    const paid = entry.amount - (entry.due ?? 0);
    const cashLeg = Math.min(cash, paid);
    cash -= cashLeg;
    return { ...entry, payments: { Cash: cashLeg, UPI: paid - cashLeg } };
  });
}

function assertTotals(reportData, totals) {
  const keys = { billed: "billed", cash: "cash", upi: "upi", collected: "collected", due: "balance", food_sales: "foodRevenue",
    food_cost: "foodCost", food_profit: "foodGrossProfit", expenses: "expense", profit: "estimatedProfit" };
  for (const [key, field] of Object.entries(keys)) assert.equal(reportData[key], paise(totals[field]), key);
  assert.equal(reportData.bills, totals.billCount);
  assert.equal(reportData.due_count, totals.billsWithBalance);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create table auth.sessions (id uuid primary key, user_id uuid not null);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb
    $$;
  `);
  for (const file of (await readdir("supabase/migrations")).sort()) await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  await db.query("insert into auth.users(id) values($1),($2)", [owner, staff]);
  await db.query("insert into auth.sessions values($1,$2),($3,$2)", [session, owner, otherSession]);
  await db.query("insert into public.ppz_staff_profiles(user_id,is_owner) values($1,true),($2,false)", [owner, staff]);

  await role("anon");
  await assert.rejects(report("overview"), /permission denied/);
  await role("authenticated", staff);
  await assert.rejects(report("menu"), /Unlock/);
  await assert.rejects(rpc("ppz_owner_set_pin", ["468102"]), /Sign in again/);
  await assert.rejects(db.query("select * from public.ppz_menu_products"), /permission denied/);
  await assert.rejects(db.query("select * from ppz_owner.expenses"), /permission denied/);
  await assert.rejects(db.query("select * from public.ppz_food_costs(null)"), /permission denied/);
  assert.doesNotMatch(JSON.stringify(await rpc("ppz_snapshot")), /cost_paise|costPaise/);
  await role("authenticated", owner);
  assert.equal((await rpc("ppz_owner_status")).owner, true);
  await assert.rejects(rpc("ppz_owner_set_pin", ["468102"]), /Sign in again/);
  await assert.rejects(report("sales", fixture.day, fixture.day, { export: true }), /Unlock/);
  await role("authenticated", owner, session, true);
  await rpc("ppz_owner_set_pin", ["468102"]);
  for (let n = 0; n < 5; n++) assert.match((await rpc("ppz_owner_unlock", ["000001"])).error, /Incorrect/);
  await role("authenticated", owner, session, true, "203.0.113.51");
  assert.match((await rpc("ppz_owner_unlock", ["468102"])).error, /Too many/);
  await rpc("ppz_owner_set_pin", ["468102"]);
  token = (await rpc("ppz_owner_unlock", ["468102"])).token;
  assert.match(token, /^[a-f0-9]{64}$/);
  await role("authenticated", owner, otherSession);
  await assert.rejects(report("menu"), /Unlock/);
  await role("authenticated", owner);

  await db.exec("reset role");
  await db.exec("begin");
  for (const entry of distribute(dailyEntries(), fixture.dayTotals.cash, [200,100,200])) await addBill(entry);
  const previous = fixture.day.slice(0, 7) + "-10";
  const monthEntries = [
    { day: previous, amount: fixture.monthTotals.foodRevenue - fixture.dayTotals.foodRevenue, food: {
      name: "Monthly", qty: 1, sell: fixture.monthTotals.foodRevenue - fixture.dayTotals.foodRevenue, cost: fixture.monthTotals.foodCost - fixture.dayTotals.foodCost,
    } },
    ...Array.from({ length: 8 }, () => ({ day: previous, amount: 250 })),
  ];
  const remainder = fixture.monthTotals.billed - fixture.dayTotals.billed - monthEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const count = fixture.monthTotals.billCount - fixture.dayTotals.billCount - monthEntries.length;
  for (let i = 0; i < count; i++) monthEntries.push({ day: previous, amount: Math.floor(remainder / count) + (i < remainder % count ? 1 : 0) });
  for (const entry of distribute(monthEntries, fixture.monthTotals.cash - fixture.dayTotals.cash, [400, ...Array(8).fill(200)])) await addBill(entry);
  await db.exec("commit");
  await role("authenticated", owner);

  for (const expense of fixture.monthExpenses) {
    const day = fixture.day.slice(0,7) + "-" + expense.date.split(" ")[0].padStart(2,"0");
    const input = { day, category: expense.category, description: expense.note, source: expense.source, paise: paise(expense.amount) };
    const request = randomUUID();
    const saved = await write("expense", input, request);
    assert.deepEqual(await write("expense", input, request), saved);
    assert.deepEqual(await write("expense", input), { duplicate: true });
  }
  const daily = await report("overview");
  assertTotals(daily, fixture.dayTotals);
  assert.deepEqual(daily.chart.slice(5, 11).map((point) => point.paise), fixture.salesByTwoHoursFrom10am.map(paise));
  assert.deepEqual(Object.fromEntries(daily.categories.map(({name, paise: value}) => [name, value / 100])), fixture.salesByCategory);
  const month = await report("overview", fixture.day.slice(0,7)+"-01", fixture.day);
  assertTotals(month, fixture.monthTotals);
  assert.equal((await report("sales")).length, 26);
  assert.equal((await report("sales", fixture.day, fixture.day, { page: 1 })).length, 7);
  assert.equal((await report("sales", fixture.day, fixture.day, { export: true })).length, 32);
  assert.equal((await report("food")).length, 5);
  const review = await report("close");
  const closeId = randomUUID();
  const closing = { day: fixture.day, opening: paise(fixture.closing.opening), counted: paise(fixture.closing.counted),
    upi: paise(fixture.closing.upiConfirmed), confirmed: true, revision: review.revision };
  await assert.rejects(write("close", closing, closeId), /reason/);
  await assert.rejects(write("close", { ...closing, reason: "Counted twice", revision: closing.revision - 1 }), /register changed/);
  const locked = await write("close", { ...closing, reason: "Counted twice" }, closeId);
  assert.equal(locked.snapshot.expected_cash, paise(fixture.closing.expected));
  assert.equal(locked.snapshot.cash_variance, paise(fixture.closing.difference));
  assert.equal(locked.snapshot.upi_variance, 0);
  assert.deepEqual(await write("close", { ...closing, reason: "Counted twice" }, closeId), locked);
  await assert.rejects(write("close", { ...closing, reason: "Counted twice" }), /already closed/);
  await assert.rejects(write("expense", { day: fixture.day, category: "Other", source: "UPI", paise: 225 }), /day is closed/);
  const due = (await report("due"))[0];
  const written = await write("payment", { command: { id: randomUUID(), orderId: due.id, version: 0,
    action: { kind: "payment", payment: { id: randomUUID(), method: "Cash", paise: due.balance_paise } } } });
  assert.equal(written.balance_paise, 0);
  assert.equal((await report("close")).saved.snapshot.due, paise(fixture.dayTotals.balance));
  assert.equal((await report("overview")).due, paise(fixture.dayTotals.balance) - due.balance_paise);
  assert.equal((await report("overview")).billed, paise(fixture.dayTotals.billed));
  assert.equal((await report("overview")).collected, paise(fixture.dayTotals.collected));
  await assert.rejects(rpc("ppz_apply", [{ id: randomUUID(), orderId: due.id, version: written.version,
    action: { kind: "price", finalPaise: due.final_paise + 50, reason: "Closed date test" } }]), /day is closed/);
  assert.ok((await report("activity", new Date().toISOString().slice(0,10))).some((row) => row.action === "Day closed"));


  const systemDay = (await db.query("select (now() at time zone 'Asia/Kolkata')::date::text as day")).rows[0].day;
  const groupId = randomUUID();
  let group = await rpc("ppz_start", [{
    id: groupId, customerName: "", phone: "", selections: [{
      id: randomUUID(), activityId: "ps5", controllers: { quantity: 0, paise: 0 },
      machines: ["ps5-01", "ps5-02", "ps5-03"].map((machineId) => ({ machineId, time: { minutes: 120 }, expectedPaise: 24000 })),
    }], extras: { maggi: 0, tokens: { quantity: 0 } }, food: [{ productId: "maggi", unitPaise: 5000, quantity: 2 }],
    payments: [{ id: randomUUID(), method: "UPI", paise: 20000 }, { id: randomUUID(), method: "Cash", paise: 10000 }],
  }]);
  assert.equal(group.final_paise, 82000);
  assert.equal(group.balance_paise, 52000);
  assert.deepEqual(group.sessions.map(({ price_paise }) => price_paise), [24000, 24000, 24000]);
  await assert.rejects(write("close", {
    day: systemDay, revision: (await report("close", systemDay)).revision, confirmed: true, opening: 0, counted: 0, upi: 0,
  }), /End all open sessions/);
  group = await rpc("ppz_apply", [{ id: randomUUID(), orderId: groupId, version: group.version,
    action: { kind: "end", ids: group.sessions.map((entry) => entry.id) } }]);
  const groupDay = "2026-11-11";
  const later = "2026-11-12";
  await db.exec("reset role");
  await db.query("update public.ppz_orders set created_at=$2 where id=$1", [groupId, groupDay + "T12:00:00+05:30"]);
  await db.query("update public.ppz_payments set received_at=$2 where order_id=$1", [groupId, groupDay + "T12:00:00+05:30"]);
  await role("authenticated", owner);
  assert.equal((await report("overview", groupDay)).bills, 1);
  assert.deepEqual((await report("stations", groupDay)).filter(({ name }) => name.startsWith("PS5"))
    .map(({ paise: amount }) => amount), [24000, 24000, 24000]);
  const groupClose = await write("close", { day: groupDay, opening: 0, counted: 10000, upi: 20000, confirmed: true,
    revision: (await report("close", groupDay)).revision });
  assert.equal(groupClose.snapshot.due, 52000);
  await db.exec("reset role");
  await db.query("insert into public.ppz_payments values($1,$2,'UPI',52000,$3,$4)", [randomUUID(), groupId, later + "T12:00:00+05:30", staff]);
  await db.query("select public.ppz_reprice($1,now(),true)", [groupId]);
  await role("authenticated", owner);
  const previousDay = await report("overview", groupDay);
  const nextDay = await report("overview", later);
  assert.deepEqual([previousDay.billed, previousDay.collected, previousDay.due], [82000,30000,0]);
  assert.deepEqual([nextDay.billed, nextDay.collected, nextDay.older], [0,52000,52000]);
  assert.equal((await report("close", groupDay)).saved.snapshot.due, 52000);

  const ten = await rpc("ppz_start", [{
    id: randomUUID(), customerName: "", phone: "", selections: [], extras: { maggi: 0, tokens: { quantity: 0 } },
    food: [{ productId: "maggi", unitPaise: 5000, quantity: 10 }], payments: [],
  }]);
  const menu = await report("menu");
  const maggi = menu.products.find((item) => item.id === "maggi");
  await write("menu", { item: maggi.id, name: maggi.name, version: maggi.version, category: "Food", sell: 5000, cost: 2500 });
  const eleven = await rpc("ppz_apply", [{ id: randomUUID(), orderId: ten.id, version: ten.version,
    action: { kind: "foodQuantity", lineId: ten.food[0].id, quantity: 11 } }]);
  assert.equal(eleven.final_paise, 55000);
  const costs = (await report("foodBills", systemDay, systemDay, { filter: "maggi" })).filter((row) => row.order_id === eleven.id);
  assert.deepEqual(costs.map((row) => [row.units, row.unit_cost]).sort((a, b) => a[0] - b[0]), [[1,2500],[10,2000]]);
  assert.equal(costs.reduce((sum, row) => sum + row.paise - row.units * row.unit_cost, 0), 32500);
  await assert.rejects(write("menu", { item: maggi.id, name: maggi.name, version: maggi.version,
    category: "Food", sell: 5000, cost: 2500 }), /item changed/);
  await assert.rejects(write("menu", { item: "loss", name: "Loss", category: "Food", sell: 1000, cost: 2000 }), /below cost/);
  await write("menu", { item: "loss", name: "Loss", category: "Food", sell: 1000, cost: 2000, confirmLoss: true });

  const legacyDay = "2026-11-13";
  await db.exec("reset role");
  const legacy = await addBill({ day: legacyDay, legacy: true });
  await role("authenticated", owner);
  assert.equal((await report("overview", legacyDay)).unknown_units, 2);
  await write("legacyCost", { id: legacy, cost: 0, confirmed: true, reason: "Verified complimentary supply" });
  assert.equal((await report("overview", legacyDay)).unknown_units, 0);
  await assert.rejects(write("legacyCost", { id: legacy, cost: 20, confirmed: true, reason: "Repeat" }), /duplicate key/);

  const ps5 = menu.rates.find((rate) => rate.activity === "ps5");
  await write("rate", { item: ps5.activity, version: ps5.version, short: 7500, long: 12500, confirmed: true });
  await assert.rejects(write("rate", { item: ps5.activity, version: ps5.version, short: 8000, long: 13000, confirmed: true }), /rate changed/);
  await assert.rejects(rpc("ppz_start", [{
    id: randomUUID(), customerName: "", phone: "", selections: [{
      id: randomUUID(), activityId: "ps5", controllers: { quantity: 0, paise: 0 },
      machines: [{ machineId: "ps5-01", time: { minutes: 30 }, expectedPaise: 7000 }],
    }], extras: { maggi: 0, tokens: { quantity: 0 } }, payments: [],
  }]), /game rate changed/);
  await role("authenticated", staff);
  assert.equal((await rpc("ppz_snapshot")).tariffs.find((rate) => rate.activity === "ps5").short_paise, 7500);
  await role("authenticated", owner);

  const operating = await write("expense", { day: legacyDay, category: "Maintenance", source: "Bank", paise: 1200 });
  const edited = await write("expense", { id: operating.id, version: operating.version, day: legacyDay, category: "Maintenance", source: "Bank", paise: 1500 });
  assert.equal((await report("overview", legacyDay)).expenses, 1500);
  await assert.rejects(write("voidExpense", { id: edited.id, version: edited.version }), /reason/);
  await write("voidExpense", { id: edited.id, version: edited.version, reason: "Duplicate receipt" });
  await write("expense", { day: legacyDay, category: "Food procurement", source: "Cash drawer", paise: 2300 });
  await write("expense", { day: legacyDay, category: "Drawer addition", source: "Cash drawer", paise: 800 });
  const movements = await report("overview", legacyDay);
  assert.deepEqual([movements.expenses, movements.drawer_expenses, movements.drawer_additions], [0,2300,800]);

  await rpc("ppz_owner_lock", [token]);
  await assert.rejects(report("bill", fixture.day, fixture.day, { id: due.id }), /Unlock/);
  token = (await rpc("ppz_owner_unlock", ["468102"])).token;
  await db.exec("reset role");
  await db.query("update ppz_owner.unlocks set expires_at = now() - interval '1 second'");
  await role("authenticated", owner);
  await assert.rejects(report("sales"), /Unlock/);
  token = (await rpc("ppz_owner_unlock", ["468102"])).token;
  await db.exec("reset role");
  await db.query("update public.ppz_staff_profiles set is_owner = false where user_id = $1", [owner]);
  await role("authenticated", owner);
  await assert.rejects(report("sales"), /Unlock/);
  console.log("Owner PostgreSQL checks passed: supplied daily/monthly totals, chart and categories, pagination, auth and revocation, close, next-day receipts, group pricing, historical costs, rate conflicts, voided expenses, cash movements and idempotency.");
} finally { await db.close(); }
