import assert from "node:assert/strict";

const fixtureOrigin = "http://127.0.0.1:54555";
const customerId = "ad068bd6-c1f4-4ba9-8e45-499e72e07bf1";
const user = {
  id: "6659a7a0-18c9-4f5e-b04f-ffc84ffc3c94", aud: "authenticated",
  role: "authenticated", email: "operator@example.test", app_metadata: {}, user_metadata: {},
};

export async function runConnectionBrowser(browser, base) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const browserErrors = [];
  const expires = Math.floor(Date.now() / 1000) + 1800;
  const tokenPart = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  // The SDK only sees this session through intercepted fixture endpoints.
  const session = {
    access_token: `${tokenPart({ alg: "HS256", typ: "JWT" })}.${tokenPart({ sub: user.id, exp: expires, role: user.role })}.fixture`,
    expires_in: 1800, refresh_token: "fixture-refresh", token_type: "bearer", user,
  };
  let dropped = 0;
  let writes = 0;
  let liveAvailable = false;
  let waitingForConfirmation = false;
  let databaseReady = true;
  let orders = [];
  let contactReads = 0;
  let registerReady = false;
  let collectWrites = 0;
  let allowPaymentLookup = true;
  let resolveOldDay;
  const oldDayWait = new Promise((resolve) => { resolveOldDay = resolve; });
  let oldDayRequested;
  const oldDayObserved = new Promise((resolve) => { oldDayRequested = resolve; });
  const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

  page.on("pageerror", (error) => browserErrors.push(error.message));
  await context.routeWebSocket(/^ws:\/\/127\.0\.0\.1:54555\//, (socket) => {
    if (!liveAvailable) {
      dropped++;
      socket.close({ code: 1001, reason: "Fixture live connection closed" });
      return;
    }
    socket.onMessage((wire) => {
      const [joinRef, messageRef, topic, event, payload] = JSON.parse(wire);
      if (event === "phx_join") {
        waitingForConfirmation = payload.config.postgres_changes_options?.wait === true;
        const sources = payload.config.postgres_changes.map((source, index) => ({ ...source, id: index + 1 }));
        socket.send(JSON.stringify([joinRef, messageRef, topic, "phx_reply", { status: "ok", response: { postgres_changes: sources } }]));
      } else if (event === "heartbeat") {
        socket.send(JSON.stringify([joinRef, messageRef, topic, "phx_reply", { status: "ok", response: {} }]));
      }
    });
  });
  await context.route(`${fixtureOrigin}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    const respond = (json, status = 200) => route.fulfill({ headers, status, json });
    if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    if (path === "/auth/v1/token") return respond(session);
    if (path === "/auth/v1/user") return respond(user);
    if (path.endsWith("/ppz_is_staff")) return respond(true);
    if (path.endsWith("/ppz_snapshot")) {
      return databaseReady
        ? respond({ serverNow: new Date().toISOString(), orders })
        : respond({ message: "Fixture database unavailable" }, 503);
    }
    if (path.endsWith("/ppz_start")) {
      writes++;
      const { p_draft: draft } = request.postDataJSON();
      assert.equal(draft.customerName, "Counter connection fixture");
      assert.equal(draft.selections[0].machines[0].machineId, "ps5-01");
      const order = {
        id: draft.id, customer_id: customerId, number: 1001, version: 0, calculated_paise: 7000, final_paise: 7000,
        balance_paise: 7000, adjustment_paise: 0, has_override: false, customer: { name: draft.customerName, phone: "" },
        created_at: new Date().toISOString(), items: [], payments: [],
        sessions: [{
          id: "4ce45ffe-32f7-40b9-ae17-d5da8d850131", machine_id: "ps5-01", selection_id: draft.selections[0].id,
          minutes: 30, starts_at: new Date().toISOString(), scheduled_end_at: new Date(Date.now() + 1800_000).toISOString(),
          ended_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          original_paise: 7000, original_minutes: 30, original_calculated_paise: 7000, calculated_paise: 7000,
          price_paise: 7000, manual_reason: null, short_minutes: 30, short_paise: 7000, long_minutes: 60, long_paise: 12000,
        }],
      };
      orders = [order];
      return respond(order);
    }
    if (path.endsWith("/ppz_register_day")) {
      const { p_day: day, p_export: exporting } = request.postDataJSON();
      if (exporting) return respond({ message: "Owner access is required.", code: "42501" }, 403);
      if (!registerReady) return respond({ message: "Fixture register unavailable" }, 503);
      const chosen = orders.filter((order) => ist.format(new Date(order.created_at)) === day);
      if (!chosen.length) {
        oldDayRequested();
        await oldDayWait;
      }
      await respond({ orders: chosen, earlierReceipts: [], canExport: false }).catch(() => {});
      return;
    }
    if (path.endsWith("/ppz_register_bill")) {
      const { p_order: id } = request.postDataJSON();
      return allowPaymentLookup ? respond(orders.find((order) => order.id === id)) : respond({ message: "Fixture receipt lookup unavailable" }, 503);
    }
    if (path.endsWith("/ppz_apply")) {
      collectWrites++;
      const { p_command: command } = request.postDataJSON();
      const order = orders.find((order) => order.id === command.orderId);
      assert.equal(command.action.kind, "payment");
      assert.equal(command.action.payment.paise, 5000);
      const payment = command.action.payment;
      if (!order.payments.some(({ id }) => id === payment.id)) {
        order.payments.push({ id: payment.id, method: payment.method, paise: payment.paise, received_at: new Date().toISOString() });
        order.balance_paise -= payment.paise;
        order.version++;
      }
      return respond({ message: "Fixture response lost after saving" }, 503);
    }
    if (path.endsWith("/ppz_customer_directory") || path.endsWith("/ppz_customer_history")) {
      const order = orders[0];
      const summary = {
        id: customerId, name: order.customer.name, hasPhone: true, visits: 1, lastVisit: Date.parse(order.created_at),
        topActivity: "PS5", billed: order.final_paise, due: order.balance_paise,
      };
      if (path.endsWith("/ppz_customer_history")) return respond({ customer: summary, orders, total: 1 });
      const { p_query: query } = request.postDataJSON();
      assert.ok(query === "" || query === "3210");
      return respond({ customers: [summary], orders: [], total: 1, distinctCustomers: 1, unlinked: 0 });
    }
    if (path.endsWith("/ppz_customer_contact")) {
      assert.equal(request.postDataJSON().p_customer, customerId);
      contactReads++;
      return respond({ id: customerId, name: orders[0].customer.name, phone: "9876543210" });
    }
    return respond({ message: "Unexpected fixture request" }, 404);
  });

  await page.goto(`${base}/new-entry/`);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password").fill("fixture-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  const delayed = page.getByText("Live updates delayed. This counter refreshes every 5 seconds.");
  await delayed.waitFor();
  assert.ok(dropped > 0);
  await page.getByLabel("Customer name").fill("Counter connection fixture");
  await page.getByRole("button", { name: "PS5 · 01", exact: true }).click();
  await page.getByRole("button", { name: "30 min", exact: true }).click();

  databaseReady = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Reconnecting · Draft edits stay on this counter.").waitFor();
  await page.getByRole("button", { name: "Start 1 session" }).click();
  await page.getByText("Supabase is unavailable. Your draft is still on this counter. Retry once connected.").waitFor();
  assert.equal(await page.getByLabel("Customer name").inputValue(), "Counter connection fixture");
  assert.equal(writes, 0);

  databaseReady = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await delayed.waitFor();
  await page.getByRole("button", { name: "Start 1 session" }).click();
  await page.getByRole("heading", { name: "Order #1001 saved" }).waitFor();
  assert.equal(writes, 1);
  liveAvailable = true;
  await page.goto(`${base}/live-floor/`);
  await page.getByText("Connected", { exact: true }).waitFor();
  assert.equal(waitingForConfirmation, true);
  await page.getByRole("article", { name: "PS5 · 01" }).getByText("Playing", { exact: true }).waitFor();
  const button = (root, name) => root.getByRole("button", { name, exact: true });
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Daily register" }).click();
  await page.getByRole("alert").getByText("Couldn’t load this day", { exact: true }).waitFor();
  assert.equal(await page.locator(".register-summary").count(), 0);
  registerReady = true;
  await button(page, "Retry").click();
  await page.locator(".register-table").getByText("Unpaid", { exact: true }).waitFor();
  assert.equal(await button(page, "Export CSV").count(), 0);
  await button(page, "Previous day").click();
  await oldDayObserved;
  await button(page, "Today").click();
  await button(page, "#1001").waitFor();
  resolveOldDay();
  await button(page, "#1001").click();
  const drawer = page.getByRole("dialog", { name: "Bill #1001" });
  await button(drawer, "Add payment").click();
  await drawer.getByLabel("Amount received (₹)").fill("50");
  allowPaymentLookup = false;
  await button(drawer, "Confirm ₹50 received").click();
  await drawer.getByText("A payment response is pending.", { exact: true }).waitFor();
  allowPaymentLookup = true;
  await button(drawer, "Verify payment").click();
  await drawer.getByText("₹50 received.", { exact: true }).waitFor();
  assert.equal(collectWrites, 1);
  assert.equal(orders[0].payments.length, 1);
  await button(drawer, "Close drawer").click();
  await page.locator(".register-table").getByText("₹20 left", { exact: true }).waitFor();

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Customers" }).click();
  await page.getByRole("searchbox", { name: "Search customers by name or phone" }).fill("3210");
  const directory = page.getByRole("table", { name: "Customer directory" });
  const reveal = button(directory, "Show phone number for Counter connection fixture");
  await reveal.waitFor();
  assert.equal(contactReads, 0);
  await reveal.hover();
  await page.getByRole("tooltip").filter({ hasText: "+91 9876543210" }).waitFor();
  assert.equal(contactReads, 1);
  await button(directory, "View history for Counter connection fixture").click();
  await page.getByRole("region", { name: "Customer history" }).getByText("₹20 left", { exact: true }).waitFor();

  assert.deepEqual(browserErrors, []);
  await context.close();
  console.log("Passed Realtime failure fallback, database-offline draft protection, and successful retry over authenticated REST, confirmed Realtime reconnection, and register failure, stale-query, staff export, uncertain-payment handling, and authenticated customer search, contact reveal, and history.");
}
