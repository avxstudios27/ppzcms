import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const before = Date.parse("2026-12-31T17:55:00Z");
const midnight = Date.parse("2026-12-31T18:30:00Z");
const button = (root, name) => root.getByRole("button", { name, exact: true });
const card = (page, name) => page.getByRole("article", { name, exact: true });
const drawer = (page) => page.locator("dialog.counter-drawer[open]");
const table = (page) => page.locator(".register-table");
const text = (root, value) => root.getByText(value, { exact: true }).filter({ visible: true }).first();

async function time(page, timestamp) {
  await page.clock.setFixedTime(new Date(timestamp));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}
async function totals(page, values) {
  const strip = page.locator(".register-summary");
  for (const [index, value] of values.entries()) {
    await strip.locator("dd").nth(index).filter({ hasText: new RegExp(`^${value}$`) }).waitFor();
  }
}
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `test-results/daily-register-${name}.png`, animations: "disabled" });
}

async function groupBill(page) {
  await button(card(page, "PS5 · 01"), "Start session").click();
  await drawer(page).getByLabel(/Customer name/).fill('आशा, "Patel"');
  await drawer(page).getByLabel(/Phone number/).fill("+91 98765 43210");
  await button(drawer(page), "2 hours").click();
  for (const name of ["PS5 · 02", "PS5 · 03"]) {
    await button(drawer(page), "+ Add another machine").click();
    await button(drawer(page), name).click();
    await button(drawer(page), "2 hours").last().click();
  }
  await button(drawer(page), "+ Add food or coins").click();
  await button(drawer(page), "Add one Maggi").click();
  await button(drawer(page), "Add one Maggi").click();
  await button(drawer(page), "Done").click();
  await button(drawer(page), "+ Add payment").click();
  await button(drawer(page), "UPI").click();
  await drawer(page).getByLabel("Amount received (₹)").fill("200");
  await button(drawer(page), "Add ₹200 advance").click();
  await button(drawer(page), "Start session").click();
  await text(page, "3 playing").waitFor();
}
async function sale(page, entry) {
  await entry.click();
  await button(drawer(page), "6 · ₹20").click();
  await button(drawer(page), "Collect payment").click();
  await button(drawer(page), "Record ₹20 & save sale").click();
  await drawer(page).waitFor({ state: "hidden" });
}

async function seedPage(page) {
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
        const template = state.orders.find((order) => !order.sessions.length);
        for (let index = 0; index < 8; index++) {
          const order = structuredClone(template);
          order.id = crypto.randomUUID();
          order.number = state.nextNumber++;
          order.startedAt += index * 1000;
          order.draft.customerName = `Fixture ${index + 1}`;
          order.payments[0].id = crypto.randomUUID();
          order.payments[0].receivedAt = order.startedAt;
          state.orders.push(order);
        }
        store.put(state, "state");
      };
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }));
}

export async function runRegisterBrowser(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: "America/Los_Angeles", hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await time(page, before);
  await page.goto(base);
  const sidebar = page.getByRole("navigation", { name: "Workspace" });
  const register = sidebar.getByRole("link", { name: "Daily register" });
  const floor = sidebar.getByRole("link", { name: "Live floor" });
  const search = page.getByRole("searchbox", { name: "Search bills by name, phone, number or item" });
  assert.deepEqual(await sidebar.getByRole("link").allTextContents(), ["Live floor", "Daily register", "Customers", "Owner panel"]);
  assert.equal(await sidebar.getByRole("button", { name: "Quick sale" }).count(), 0);
  await page.getByRole("link", { name: "Open daily register" }).click();
  await page.waitForURL("**/daily-register/");
  await text(page, "No bills on this date").waitFor();
  await floor.click();
  await button(page, "Quick sale").click();
  await drawer(page).getByRole("heading", { name: "Quick sale" }).waitFor();
  await page.keyboard.press("Escape");
  await groupBill(page);
  await register.click();
  await totals(page, ["₹820", "₹0", "₹200", "₹620"]);
  await text(table(page), "Partial").waitFor();
  assert.equal(await table(page).locator("tbody tr").count(), 1);
  assert.equal(await register.getAttribute("aria-current"), "page");
  await shot(page, "today");
  const phone = button(table(page), 'Show phone number for आशा, "Patel"');
  assert.equal(await page.getByText("+91 9876543210", { exact: true }).count(), 0);
  await phone.hover();
  await page.getByRole("tooltip").filter({ hasText: "+91 9876543210" }).waitFor();
  await shot(page, "phone");
  await phone.focus();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await page.keyboard.press("/");
  assert.equal(await search.evaluate((input) => input === document.activeElement), true);
  await search.fill("+91 (98765) 43210");
  await text(page, "1–1 of 1 bill").waitFor();
  await search.fill("#1004");
  await text(page, "No matching bills").waitFor();
  assert.equal(page.url().includes("1004"), false);
  await totals(page, ["₹820", "₹0", "₹200", "₹620"]);
  await button(page, "Clear filters").click();
  await button(page, "Paid").click();
  await text(page, "No matching bills").waitFor();
  await totals(page, ["₹820", "₹0", "₹200", "₹620"]);
  await button(page, "Partial").click();
  await text(table(page), "Partial").waitFor();
  await button(page, "All bills").click();
  await time(page, midnight - 1000);
  await button(page, "Thu, 31 Dec 2026").waitFor();
  await time(page, midnight);
  await button(page, "Fri, 1 Jan 2027").waitFor();
  await totals(page, ["₹0", "₹0", "₹0", "₹0"]);
  assert.equal(await button(page, "Next day").isEnabled(), false);
  await button(page, "Previous day").click();
  await page.waitForURL("**/daily-register/?date=2026-12-31");
  await page.reload();
  await totals(page, ["₹820", "₹0", "₹200", "₹620"]);
  await button(table(page), "#1001").press("Enter");
  await text(drawer(page), "Maggi × 2").waitFor();
  await button(drawer(page), "Add payment").click();
  assert.equal(await drawer(page).getByLabel("Amount received (₹)").inputValue(), "620");
  await drawer(page).getByLabel("Amount received (₹)").fill("600");
  await button(drawer(page), "Close drawer").click();
  await button(table(page), "#1001").click();
  assert.equal(await drawer(page).getByLabel("Amount received (₹)").inputValue(), "600");
  await button(drawer(page), "Full").click();
  await page.evaluate(() => {
    window.counterPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "counter") throw new DOMException("Fixture write failed", "QuotaExceededError");
      return window.counterPut.apply(this, args);
    };
  });
  await button(drawer(page), "Confirm ₹620 received").click();
  await text(drawer(page), "Couldn’t confirm payment. Your amounts are here. Retry to check whether payment was recorded.").waitFor();
  assert.equal(await drawer(page).getByLabel("Amount received (₹)").inputValue(), "620");
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.counterPut; });
  await button(drawer(page), "Confirm ₹620 received").evaluate((button) => { button.click(); button.click(); });
  await text(drawer(page), "₹620 received.").waitFor();
  await text(drawer(page), "Fri, 1 Jan 2027 · 12:00 AM").waitFor();
  await text(drawer(page), "Thu, 31 Dec 2026 · 11:25 PM").waitFor();
  await shot(page, "bill");
  await button(drawer(page), "Close drawer").click();
  await totals(page, ["₹820", "₹0", "₹200", "₹0"]);
  await text(table(page), "Split").waitFor();
  await text(table(page), "Paid").waitFor();
  await shot(page, "past");
  await button(page, "Today").click();
  await totals(page, ["₹0", "₹620", "₹0", "₹0"]);
  const earlier = page.getByRole("region", { name: "Payments for earlier bills" });
  await button(earlier, "#1001").click();
  await text(drawer(page), "₹820").waitFor();
  await button(drawer(page), "Manage session").click();
  await page.waitForURL("**/live-floor/");
  await drawer(page).getByRole("heading", { name: "Manage session" }).waitFor();
  await button(drawer(page), "Close drawer").click();
  await text(page, "3 playing").waitFor();

  await sale(page, button(card(page, "Arcade"), "Sell coins"));
  await page.setViewportSize({ width: 390, height: 844 });
  await sale(page, button(page, "Quick sale"));
  await register.click();
  await totals(page, ["₹40", "₹660", "₹0", "₹0"]);
  const mobile = page.getByRole("list", { name: "Bills on this page" });
  assert.equal(await mobile.getByRole("button", { name: /^Show phone/ }).count(), 0);
  assert.equal(await mobile.getByRole("button", { name: /^#\d/ }).count(), 2);
  await button(page, "Previous day").click();
  await button(mobile, 'Show phone number for आशा, "Patel"').tap();
  await page.getByRole("tooltip").filter({ hasText: "+91 9876543210" }).waitFor();
  assert.equal(await drawer(page).count(), 0);
  await page.locator(".register-title").click();
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await button(page, "Thu, 31 Dec 2026").click();
  const calendar = page.getByRole("dialog", { name: "Choose a date" });
  await calendar.getByLabel("Year").selectOption("2025");
  await calendar.getByLabel("Month", { exact: true }).selectOption("2");
  await button(calendar, "Fri, 28 Feb 2025").click();
  await page.keyboard.press("Escape");
  await button(page, "Thu, 31 Dec 2026").click();
  await calendar.getByLabel("Year").selectOption("2025");
  await calendar.getByLabel("Month", { exact: true }).selectOption("2");
  await button(calendar, "Fri, 28 Feb 2025").click();
  await page.keyboard.press("ArrowLeft");
  await calendar.locator("button:focus").filter({ hasText: /^27$/ }).waitFor();
  await page.keyboard.press("Enter");
  await shot(page, "calendar-mobile");
  await button(calendar, "Apply date").click();
  await button(page, "Thu, 27 Feb 2025").waitFor();
  await text(page, "No bills on this date").waitFor();
  await button(page, "Today").first().click();
  await totals(page, ["₹40", "₹660", "₹0", "₹0"]);

  await seedPage(page);
  await page.reload();
  await totals(page, ["₹200", "₹820", "₹0", "₹0"]);
  await button(page.getByRole("main"), "Next").click();
  await text(page, "8–10 of 10 bills").waitFor();
  await button(mobile, "#1002").click();
  await text(drawer(page), "Arcade coins × 6").waitFor();
  await button(drawer(page), "Close drawer").click();
  await text(page, "8–10 of 10 bills").waitFor();
  await search.fill("arcade");
  await text(page, "1–7 of 10 bills").waitFor();
  let downloaded = page.waitForEvent("download");
  await button(page, "Export CSV").click();
  let file = await downloaded;
  assert.equal(file.suggestedFilename(), "PPZ-Register-2027-01-01.csv");
  assert.equal((await readFile(await file.path(), "utf8")).trimEnd().split("\r\n").length, 11);
  await search.fill("Fixture 5");
  await text(page, "1–1 of 1 bill").waitFor();
  downloaded = page.waitForEvent("download");
  await button(page, "Export CSV").click();
  file = await downloaded;
  const csv = await readFile(await file.path(), "utf8");
  assert.equal(csv.trimEnd().split("\r\n").length, 2);
  assert.match(csv, /Fixture 5/);
  assert.doesNotMatch(csv, /Fixture 6|9876543210/);
  await button(page, "Clear").click();

  for (const [width, height] of [[1440, 960], [1366, 768], [1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      document.activeElement?.blur();
      window.scrollTo(0, 0);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await page.locator(".sidebar").count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await shot(page, `viewport-${width}`);
  }
  await time(page, before + 121 * 60_000);
  await page.getByRole("region", { name: "Time’s up alert" }).waitFor();
  assert.match(page.url(), /daily-register/);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Passed Daily Register navigation, IST midnight, later collection, failed-write retry, phone reveal, Quick Sale, calendar, pagination, CSV, expiry alerts, and four viewports.");
}
