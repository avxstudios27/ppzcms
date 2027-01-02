import assert from "node:assert/strict";

const start = Date.parse("2026-12-31T17:55:00Z");
const midnight = Date.parse("2026-12-31T18:30:00Z");
const guest = "आशा सेन";
const mobile = "9876543210";
const exactButton = (root, name) => root.getByRole("button", { name, exact: true });
const exactText = (root, content) => root.getByText(content, { exact: true }).filter({ visible: true }).first();
const drawer = (page) => page.locator("dialog.counter-drawer[open]");
const machine = (page, name) => page.getByRole("article", { name, exact: true });
const directory = (page) => page.locator(".customer-table:not(.customer-visit-table)");
const profile = (page) => page.getByRole("region", { name: "Customer history" });

async function time(page, at) {
  await page.clock.setFixedTime(new Date(at));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

async function shot(page, name, scrollTop = false) {
  await page.evaluate(async (scrollTop) => {
    if (scrollTop) window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, scrollTop);
  await page.screenshot({ path: `test-results/customers-${name}.png`, animations: "disabled" });
}

async function addProfile(page, name, phone) {
  await exactButton(page, "Add customer").click();
  await drawer(page).getByLabel("Customer name").fill(name);
  if (phone) await drawer(page).getByLabel(/Phone number/).fill(phone);
}

async function sale(page, { entry = "Quick sale", name } = {}) {
  await (entry === "Sell coins" ? exactButton(machine(page, "Arcade"), entry) : exactButton(page, entry)).click();
  if (name) {
    await drawer(page).getByLabel(/Customer name/).fill(name);
    await drawer(page).getByRole("listbox", { name: "Returning customers" }).getByRole("option", { name: new RegExp(name) }).click();
    await exactButton(drawer(page), "Change").waitFor();
  }
  await exactButton(drawer(page), "6 · ₹20").click();
  await exactButton(drawer(page), "Collect payment").click();
  await exactButton(drawer(page), "Record ₹20 & save sale").click();
  await drawer(page).waitFor({ state: "hidden" });
}

async function addDirectoryFixtures(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("powerplay-zone-counter", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("counter", "readwrite");
      const store = transaction.objectStore("counter");
      const request = store.get("state");
      request.onsuccess = () => {
        const state = request.result;
        for (let index = 1; index <= 8; index++) {
          state.customers.push({ id: crypto.randomUUID(), name: index === 7 ? "A long fixture customer name for the narrow table and mobile cards".repeat(2).slice(0, 96) : `Fixture customer ${index}`, phone: "" });
        }
        const anonymous = state.orders.find(({ customerId, sessions }) => !customerId && !sessions.length);
        const order = structuredClone(anonymous);
        order.id = crypto.randomUUID();
        order.number = state.nextNumber++;
        order.draft.customerName = "Archived customer";
        state.orders.push(order);
        store.put(state, "state");
      };
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }));
}

export async function runCustomersBrowser(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: "America/Los_Angeles", hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await time(page, start);
  await page.goto(`${base}/customers/`);
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const customers = nav.getByRole("link", { name: "Customers" });
  const live = nav.getByRole("link", { name: "Live floor" });
  const register = nav.getByRole("link", { name: "Daily register" });
  const search = page.getByRole("searchbox", { name: "Search customers by name or phone" });
  await exactText(page, "No customers yet").waitFor();
  assert.equal(await customers.getAttribute("aria-current"), "page");
  await addProfile(page, guest);
  await shot(page, "06-add-customer");
  await exactButton(drawer(page), "Save customer").evaluate((button) => { button.click(); button.click(); });
  await exactText(profile(page), "No visits yet").waitFor();
  assert.equal(await profile(page).getByRole("button", { name: /^Show phone/ }).count(), 0);
  await exactButton(page, "Back to customers").click();
  assert.equal(await directory(page).locator("tbody tr").count(), 1);

  await live.click();
  await exactButton(machine(page, "PS5 · 01"), "Start session").click();
  const name = drawer(page).getByLabel(/Customer name/);
  await name.fill("आशा");
  await drawer(page).getByRole("option", { name: new RegExp(guest) }).waitFor();
  await name.press("ArrowDown");
  await name.press("Enter");
  await exactButton(drawer(page), "Change").waitFor();
  await exactButton(drawer(page), "2 hours").click();
  for (const label of ["PS5 · 02", "PS5 · 03"]) {
    await exactButton(drawer(page), "+ Add another machine").click();
    await exactButton(drawer(page), label).click();
    await exactButton(drawer(page), "2 hours").last().click();
  }
  await exactButton(drawer(page), "+ Add food or coins").click();
  await exactButton(drawer(page), "Add one Maggi").click();
  await exactButton(drawer(page), "Add one Maggi").click();
  await exactButton(drawer(page), "Done").click();
  await exactButton(drawer(page), "+ Add payment").click();
  await exactButton(drawer(page), "Split").click();
  await drawer(page).getByLabel("Cash received (₹)").fill("100");
  await drawer(page).getByLabel("UPI received (₹)").fill("200");
  await exactButton(drawer(page), "Add ₹300 advance").click();
  await exactButton(drawer(page), "Start session").evaluate((button) => { button.click(); button.click(); });
  await exactText(page, "3 playing").waitFor();
  await customers.click();
  await exactText(directory(page), "₹520 due").waitFor();
  await exactButton(directory(page), `View history for ${guest}`).click();
  await exactText(profile(page), "₹820").waitFor();
  await exactText(profile(page), "PS5").waitFor();
  await exactText(profile(page), "₹520 left").waitFor();
  await shot(page, "05-history");
  await exactButton(page, "Back to customers").click();

  await addProfile(page, "Manya Shah", mobile);
  await exactButton(drawer(page), "Save customer").click();
  await exactText(profile(page), "No visits yet").waitFor();
  await exactButton(page, "Back to customers").click();
  await addProfile(page, "Meera Shah", "+91 98765-43210");
  await exactText(drawer(page), "Existing customers with this number").waitFor();
  assert.equal(await exactButton(drawer(page), "Save customer").isEnabled(), false);
  await shot(page, "07-existing-match");
  await exactButton(drawer(page), "Use this customer").click();
  await exactText(profile(page), "Manya Shah").waitFor();
  await exactButton(page, "Back to customers").click();
  await addProfile(page, "Meera Shah", mobile);
  await exactButton(drawer(page), "Different customer").click();
  await exactButton(drawer(page), "Save customer").click();
  await exactText(profile(page), "Meera Shah").waitFor();
  await exactButton(page, "Back to customers").click();

  await live.click();
  await exactButton(machine(page, "PS4 · 01"), "Start session").click();
  await drawer(page).getByLabel(/Phone number/).fill("+91 (98765) 43210");
  await drawer(page).getByRole("option", { name: /^Manya Shah/ }).click();
  await exactButton(drawer(page), "Change").waitFor();
  await exactButton(drawer(page), "Start session").click();
  await exactText(page, "4 playing").waitFor();
  await sale(page, { name: guest });
  await sale(page, { name: "Meera Shah" });
  await sale(page, { entry: "Sell coins" });
  await customers.click();
  await exactText(directory(page), "₹840").waitFor();
  assert.equal(await directory(page).locator("tbody tr").count(), 3);

  await addProfile(page, guest);
  await exactButton(drawer(page), "Save customer").click();
  await exactText(profile(page), "No visits yet").waitFor();
  await exactButton(page, "Back to customers").click();
  await exactText(page, "1–4 of 4 customers").waitFor();
  await page.keyboard.press("/");
  assert.equal(await search.evaluate((input) => input === document.activeElement), true);
  await search.fill("3210");
  await exactText(page, "1–2 of 2 customers").waitFor();
  assert.equal(page.url().includes("3210"), false);
  const phone = exactButton(directory(page), "Show phone number for Manya Shah");
  await phone.hover();
  await page.getByRole("tooltip").filter({ hasText: "+91 9876543210" }).waitFor();
  await shot(page, "04-hover-phone");
  await phone.focus();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await exactButton(page, "Clear").click();
  await shot(page, "01-customers", true);

  await exactButton(page, "By visit date").click();
  await exactText(page, "4 visits · 3 customers").waitFor();
  await shot(page, "02-by-visit-date");
  await exactButton(page, "Thu, 31 Dec 2026").click();
  const calendar = page.getByRole("dialog", { name: "Choose a date" });
  await shot(page, "03-calendar");
  await calendar.getByLabel("Year").selectOption("2025");
  await page.keyboard.press("Escape");
  await exactText(page, "4 visits · 3 customers").waitFor();

  await time(page, midnight);
  await exactButton(page, "Fri, 1 Jan 2027").waitFor();
  await exactText(page, "No saved customers visited on this date").waitFor();
  await exactButton(page, "Previous day").click();
  await exactText(page, "4 visits · 3 customers").waitFor();
  await exactButton(page.locator(".customer-table"), "View bill #1001").click();
  await exactButton(drawer(page), "Add payment").click();
  assert.equal(await drawer(page).getByLabel("Amount received (₹)").inputValue(), "520");
  await exactButton(drawer(page), "Confirm ₹520 received").click();
  await exactText(drawer(page), "₹520 received.").waitFor();
  await exactButton(drawer(page), "Close drawer").click();
  await exactText(page, "4 visits · 3 customers").waitFor();
  await register.click();
  await page.getByRole("region", { name: "Payments for earlier bills" }).getByText("₹520", { exact: true }).waitFor();
  await exactText(page, "No bills on this date").waitFor();
  await customers.click();

  await addDirectoryFixtures(page);
  await page.reload();
  await exactText(page, "1–7 of 12 customers").waitFor();
  await exactButton(page, "Next").click();
  await exactText(page, "8–12 of 12 customers").waitFor();
  const visible = await directory(page).getByRole("button", { name: /^View history for/ }).first().getAttribute("aria-label");
  await exactButton(directory(page), visible).click();
  await exactButton(page, "Back to customers").click();
  await exactText(page, "8–12 of 12 customers").waitFor();
  await search.fill("Fixture customer 8");
  await exactText(page, "1–1 of 1 customer").waitFor();
  await search.fill("No such customer");
  await exactText(page, "No matching customers").waitFor();
  await exactButton(page, "Clear search").click();

  await page.evaluate(() => {
    window.counterGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      if (this.name === "counter") throw new DOMException("Fixture cannot load", "InvalidStateError");
      return window.counterGet.apply(this, args);
    };
  });
  await search.fill("Manya");
  await exactText(page, "Couldn’t load customers").waitFor();
  await page.evaluate(() => { IDBObjectStore.prototype.get = window.counterGet; });
  await exactButton(page, "Retry").click();
  await exactText(directory(page), "Manya Shah").waitFor();
  await exactButton(page, "Clear").click();

  const expired = page.getByRole("region", { name: "Time’s up alert" });
  if (await expired.count()) {
    await exactButton(expired.first(), "Dismiss").click();
    await expired.waitFor({ state: "hidden" });
  }
  for (const [width, height] of [[1440, 960], [1366, 768], [1280, 800], [390, 844], [402, 874]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.activeElement?.blur());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await shot(page, `viewport-${width}`, true);
  }
  await shot(page, "08-mobile-all", true);
  await exactButton(page, "By visit date").click();
  await exactButton(page, "Previous day").click();
  await exactText(page, "5 visits · 3 customers · 1 unlinked").waitFor();
  const mobileList = page.getByRole("list", { name: "Visits by date" });
  await exactButton(mobileList, "Show phone number for Meera Shah").tap();
  await page.getByRole("tooltip").filter({ hasText: "+91 9876543210" }).waitFor();
  assert.equal(await drawer(page).count(), 0);
  await shot(page, "09-mobile-phone");
  await page.locator(".register-title").click();
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await time(page, start + 121 * 60_000);
  await page.getByRole("region", { name: "Time’s up alert" }).first().waitFor();
  assert.match(page.url(), /customers/);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Passed Customers creation, identity suggestions, shared phones, group balances, later payment, unlinked visits, search, pagination, phone reveal, retry, alerts, and five viewports.");
}
