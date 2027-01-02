import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const origin = "http://127.0.0.1:54555";
const email = "owner@example.test";
const id = "876d9623-805d-4d63-ae3a-5eb2cfe7a3e5";
const unique = "123456-fixture-capability";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const heading = (root, name) => root.getByRole("heading", { name, exact: true });
const sheet = (page, name) => page.getByRole("dialog", { name, exact: true });

export async function runOwnerBrowser(browser, base) {
  const fixture = JSON.parse(await readFile(process.env.PPZ_OWNER_FIXTURES, "utf8"));
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
  const errors = [];
  let reads = 0;
  let writes = 0;
  let closed = null;
  let unlocked = false;
  let configured = false;
  let signedOut = 0;
  let expense = { id, day: fixture.day, category: "Supplies", description: "Cleaning supplies", source: "Cash drawer", paise: 24000, version: 1 };
  const rates = [{ activity: "ps5", short_minutes: 30, short_paise: 7000, long_minutes: 60, long_paise: 12000, controller_quote_paise: 5000, version: 1 }];
  const products = [{ id: "maggi", name: "Maggi", category: "Food", sell_paise: 5000, cost_paise: 2000, enabled: true, version: 1 }];
  const day = fixture.day;
  const now = day + "T16:15:00Z";
  const money = (value) => value * 100;
  const fixtureSummary = (daily) => {
    const t = daily ? fixture.dayTotals : fixture.monthTotals;
    return {
      bills: t.billCount, billed: money(t.billed), collected: money(t.collected), due: money(t.balance), due_count: t.billsWithBalance,
      cash: money(t.cash), upi: money(t.upi), cash_gross: money(t.cash), upi_gross: money(t.upi), gross: money(t.collected),
      older: 0, refunded: 0, cash_refunded: 0, upi_refunded: 0, active: 0, closed: Boolean(closed),
      food_sales: money(t.foodRevenue), food_cost: money(t.foodCost), food_profit: money(t.foodGrossProfit),
      units: 25, unknown_units: 0, expenses: money(t.expense), drawer_expenses: 24000, drawer_additions: 0, drawer_withdrawals: 0,
      profit: money(t.estimatedProfit), previous: null, asOf: now,
      chart: fixture.salesByTwoHoursFrom10am.map((n, i) => ({ name: `${10 + 2*i}:00`, starts: `${day}T${10 + 2*i}:00:00`, ends: `${day}T${12 + 2*i}:00:00`, paise: money(n) })),
      categories: Object.entries(fixture.salesByCategory).map(([name, amount]) => ({ name, paise: money(amount) })),
      activity: [{ id: 1, at: now, action: "Payment", actor: "Counter", reference: id, reason: null, after_value: { paise: 17000, method: "UPI" }, before_value: null }],
    };
  };
  const summary = fixtureSummary(true);
  const bill = { id, number: 1041, version: 1, calculated_paise: 35000, final_paise: 35000, balance_paise: 20000,
    adjustment_paise: 0, has_override: false, created_at: now, customer: { name: "आशा सेन" }, items: [],
    sessions: [], food: [{ id, productId: "maggi", name: "Maggi", quantity: 7, unitPaise: 5000 }],
    payments: [{ id, method: "Cash", paise: 15000, received_at: now }],
  };

  const user = { id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

  await context.routeWebSocket(/^ws:\/\/127\.0\.0\.1:54555\//, (socket) => socket.close());
  await context.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };
    const reply = (json, status = 200) => route.fulfill({ headers, status, json }).catch(() => {});
    if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    if (path === "/auth/v1/token") return reply({
      access_token: `${part({ alg: "HS256" })}.${part({ sub: id, exp: Date.parse(now) / 1000 + 3600, role: user.role })}.fixture`,
      refresh_token: "browser-fixture-refresh", expires_in: 3600, user,
    });
    if (path === "/auth/v1/logout") { signedOut++; return reply({}); }
    if (path.endsWith("/ppz_owner_status")) return reply({ owner: true, configured, passwordVerified: true });
    if (path.endsWith("/ppz_owner_set_pin")) { configured = true; return reply(null); }
    if (path.endsWith("/ppz_owner_unlock")) {
      if (request.postDataJSON().p_pin !== "438017") return reply({ error: "Incorrect PIN. Try again." });
      unlocked = true;
      return reply({ token: unique, idleSeconds: 300, lifetimeSeconds: 1800 });
    }
    if (path.endsWith("/ppz_owner_lock")) { unlocked = false; return reply(null); }
    if (path.endsWith("/ppz_owner_touch")) return reply(null);
    if (path.endsWith("/ppz_owner_read")) {
      reads++;
      const { p_token: token, p_view: view, p_options: options } = request.postDataJSON();
      assert.equal(token, unique);
      assert.equal(unlocked, true);
      switch (view) {
        case "overview": return reply(fixtureSummary(options.from === options.to));
        case "collections": return reply([{ id, order_id: id, number: 1041, name: bill.customer.name, at: now, method: "Cash", paise: 15000 }]);
        case "due": case "sales": return reply([{ ...bill, name: bill.customer.name }]);
        case "bill": return reply(bill);
        case "phone": return reply({ phone: "9876543210" });
        case "food": return reply(fixture.food.map((food) => ({ id: food.name.toLowerCase(), name: food.name, units: food.qty,
          sales: money(food.qty * food.sell), cost: money(food.qty * food.cost), profit: money(food.qty * (food.sell - food.cost)), unit_cost: money(food.cost), price: money(food.sell) })));
        case "foodBills": return reply([{ order_id: id, number: 1041, created_at: now, name: "Maggi", key: "food:maggi", units: 7, paise: 35000, price: 5000, unit_cost: 2000 }]);
        case "foodRanks": return reply([{ name: "Maggi", profit: 30000, units: 10 }, { name: "Maggi", profit: 30000, units: 10 }]);
        case "expenses": return reply([expense]);
        case "expense": return reply(expense);
        case "expenseSummary": return reply({ categories: [{ name: "Supplies", paise: 24000 }], sources: [{ name: "Cash drawer", paise: 24000 }] });
        case "menu": return reply({ rates, products });
        case "activity": return reply(summary.activity);
        case "close": return reply({ current: summary, saved: closed, revision: 1, unresolved: 0 });
        case "closings": return reply(closed ? [closed] : []);
        case "stations": return reply([{ name: "PS5 · 01", paise: 24000, sessions: 1, minutes: 120 }]);
        case "customers": return reply([{ name: bill.customer.name, id, billed: 35000, paid: 15000, due: 20000, bills: 1 }]);
        default: throw new Error(`Unexpected owner read ${view}`);
      }
    }
    if (path.endsWith("/ppz_owner_write")) {
      const { p_token: token, p_action: action, p_options: options } = request.postDataJSON();
      assert.equal(token, unique);
      writes++;
      if (action === "expense") { expense = { ...expense, ...options }; return reply(expense); }
      if (action === "menu") { Object.assign(products[0], { name: options.name, sell_paise: options.sell, cost_paise: options.cost, version: 2 }); return reply(products[0]); }
      if (action === "rate") { Object.assign(rates[0], { short_paise: options.short, long_paise: options.long, version: 2 }); return reply(rates[0]); }
      if (action === "close") {
        assert.equal(options.opening, 50000);
        assert.equal(options.counted, 250000);
        assert.equal(options.upi, 408000);
        assert.ok(options.confirmed);
        closed = { day, opening: options.opening, counted: options.counted, upi_confirmed: options.upi, reason: options.reason, saved_at: now,
          snapshot: { ...summary, expected_cash: 252000, cash_variance: -2000, upi_variance: 0, outstanding: [] } };
        return reply(closed);
      }
    }
    throw new Error(`Unexpected request ${path}`);
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  const response = await page.goto(`${base}/owner/`);
  assert.equal(response.status(), 200);
  assert.doesNotMatch(await response.text(), /₹6,340|fixture-capability|Recorded expenses/);
  await heading(page, "Owner panel").waitFor();

  async function signIn() {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill("fixture-password");
    await button(page, "Sign in as owner").click();
    await page.getByLabel("Six-digit PIN").waitFor();
  }
  async function screenshot(name) {
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: `test-results/owner-${name}.png`, animations: "disabled" });
  }

  assert.equal(reads, 0);
  await signIn();
  await page.getByLabel("Six-digit PIN").fill("438017");
  await button(page, "Continue").click();
  await page.getByLabel("Six-digit PIN").fill("438017");
  await button(page, "Unlock panel").click();
  await heading(page, "Owner overview").waitFor();
  await page.getByText("₹6,340", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => Object.values(localStorage).some((entry) => entry.includes("fixture-refresh") || entry.includes("fixture-capability"))), false);
  await screenshot("desktop-overview");

  await page.getByRole("button", { name: /^Collected / }).click();
  await button(sheet(page, "Collections"), "View payments").click();
  await button(sheet(page, "Collections"), "#1041").click();
  const billSheet = sheet(page, "Bill details");
  await billSheet.getByText("आशा सेन", { exact: true }).waitFor();
  assert.equal(await billSheet.getByText("9876543210", { exact: true }).count(), 0);
  await button(billSheet, "Reveal phone").click();
  await billSheet.getByText("9876543210", { exact: true }).waitFor();
  await page.goBack();
  await billSheet.waitFor({ state: "hidden" });
  await button(sheet(page, "Collections"), "Close details").click();
  await sheet(page, "Collections").waitFor({ state: "hidden" });

  await button(page, "Today").click();
  await button(page, "This month").click();
  await page.getByText("₹1,78,700", { exact: true }).waitFor();
  await screenshot("desktop-month");
  const exportEvent = page.waitForEvent("download");
  await button(page, "Export CSV").click();
  const download = await exportEvent;
  const csv = await readFile(await download.path(), "utf8");
  assert.match(csv, /आशा सेन/);
  assert.doesNotMatch(csv, /9876543210|fixture-capability/);
  await button(page, "This month").click();
  await button(page, "Today").click();
  await button(page, "Food profit").click();
  await heading(page, "Food profit").waitFor();
  await button(page, "Maggi").click();
  await sheet(page, "Food sales by bill").waitFor();
  await button(sheet(page, "Food sales by bill"), "Close details").click();
  await button(page, "Expenses").click();
  await button(page, "＋ Add expense").click();
  const add = sheet(page, "Add expense");
  await add.getByLabel("Amount (₹)").fill("450");
  await add.getByLabel("Description").fill("Controller repair");
  await button(add, "Save expense").click();
  await button(page, "Controller repair").waitFor();

  await button(page, "Rates & menu").click();
  await button(page.getByRole("table", { name: "Food menu" }), "Edit").click();
  const menu = sheet(page, "Edit food item");
  await menu.getByLabel("Cost per serving (₹)").fill("25");
  await button(menu, "Save item").click();
  await menu.waitFor({ state: "hidden" });
  await button(page.getByRole("table", { name: "Game rates" }), "Edit").click();
  const rate = sheet(page, "Edit game rates");
  await rate.getByLabel("30 minute price (₹)").fill("75");
  await button(rate, "Review change").click();
  await rate.getByText("₹70 → ₹75", { exact: true }).waitFor();
  await button(rate, "Confirm rates").click();
  await rate.waitFor({ state: "hidden" });

  await button(page, "Activity log").click();
  await page.getByRole("table", { name: "activity" }).waitFor();
  await button(page, "Overview").click();
  await button(page, "Close day ›").click();
  const close = sheet(page, "Review & close day");
  await close.getByLabel("Opening cash (₹)").fill("500");
  await close.getByLabel("Cash counted (₹)").fill("2500");
  await close.getByLabel("UPI confirmed in payment app (₹)").fill("4080");
  await close.getByLabel("Reason for difference").fill("Counted twice");
  await close.getByText("₹20 short", { exact: true }).waitFor();
  await close.getByLabel("I reviewed the active sessions and outstanding bills.").check();
  await button(close, "Review & confirm").click();
  await button(close, "Save closing report").click();
  await close.getByText(/Closing report saved/).waitFor();
  await button(close, "Close details").click();
  await close.waitFor({ state: "hidden" });
  assert.equal(writes, 4);

  for (const [width, height] of [[1366,768],[402,874],[320,800],[430,874]]) {
    await page.setViewportSize({ width, height });
    const previous = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(previous <= width, `Owner layout overflows at ${width}px (${previous}px)`);
    await screenshot(width === 402 ? "mobile-overview" : `width-${width}`);
  }
  await button(page, "Food").click();
  await heading(page, "Food profit").waitFor();
  await screenshot("mobile-food");
  await button(page, "Lock").click();
  await heading(page, "Owner panel").waitFor();
  await signIn();
  await screenshot("mobile-unlock");
  await page.getByLabel("Six-digit PIN").fill("111111");
  await button(page, "Unlock panel").click();
  await page.getByText("Incorrect PIN. Try again.", { exact: true }).waitFor();
  await page.getByLabel("Six-digit PIN").fill("438017");
  await button(page, "Unlock panel").click();
  await heading(page, "Owner overview").waitFor();
  await page.evaluate(() => {
    const channel = new BroadcastChannel("ppz-owner-lock");
    channel.postMessage("lock");
    channel.close();
  });
  await heading(page, "Owner panel").waitFor();
  assert.equal(await page.getByText("₹6,340", { exact: true }).count(), 0);
  await page.reload();
  await heading(page, "Owner panel").waitFor();
  assert.ok(signedOut > 0);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Owner browser checks passed: direct static route, isolated sign-in and PIN setup, reporting, date change, bill and phone, CSV, expenses, menu and rates, closing, lock, mobile and reload.");
}
