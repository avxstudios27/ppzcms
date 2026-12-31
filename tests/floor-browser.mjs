import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const start = Date.parse("2026-12-31T11:00:00Z");
const minute = 60_000;
const desktop = { viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 };
const button = (context, name) => context.getByRole("button", { name, exact: true });
const card = (page, name) => page.getByRole("article", { name, exact: true });
const modal = (page, name) => page.getByRole("dialog", { name, exact: true });

async function toTime(page, at) {
  await page.clock.setFixedTime(new Date(at));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `test-results/live-floor-${name}.png`, animations: "disabled" });
}

async function seeText(context, content) {
  await context.getByText(content, { exact: true }).first().waitFor({ state: "visible" });
}

async function setup(context) {
  await context.addInitScript(() => {
    window.counterTones = 0;
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      window.counterTones++;
      return create.call(this);
    };
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "denied" });
  });
}

async function sound(page) {
  await button(page, "Enable sound").click();
  const settings = modal(page, "Notification sound");
  await settings.getByRole("checkbox", { name: "Sound on", exact: true }).check();
  await seeText(settings, "Desktop notifications are blocked. In-app alerts are still available.");
  await button(settings, "Close dialog").click();
  await button(page, "Sound on").waitFor();
}

async function record(page, amount, method) {
  await button(page, "Record payment").click();
  const dialog = modal(page, "Checkout");
  if (method !== "Cash") await button(dialog, method).click();
  await dialog.getByLabel(`${method} received (₹)`).fill(amount);
  await button(dialog, `Confirm payment · ₹${amount}`).click();
}

async function runSingle(browser, base) {
  const context = await browser.newContext(desktop);
  const page = await context.newPage();
  await toTime(page, start);
  await page.goto(base);
  await seeText(page, "7 available");
  await page.locator(".floor-grid article").last().waitFor();
  assert.equal(await page.locator(".floor-grid article").count(), 8);
  assert.equal(await page.getByRole("link", { name: "Live floor" }).getAttribute("aria-current"), "page");
  await shot(page, "01-empty");

  await button(card(page, "PS5 · 01"), "Start session").click();
  await page.waitForURL("**/new-entry/");
  assert.equal(await button(page, "PS5 · 01").getAttribute("aria-pressed"), "true");
  await page.getByLabel("Customer name").fill("Fixture guest");
  await page.getByRole("link", { name: "Live floor" }).click();
  await button(card(page, "PS5 · 02"), "Start session").click();
  await seeText(modal(page, "New entry draft"), "There’s an unfinished entry. Add PS5 · 02 to that draft or open it as it is.");
  await button(page, "Add to current draft").click();
  await page.waitForURL("**/new-entry/");
  assert.equal(await page.getByLabel("Customer name").inputValue(), "Fixture guest");
  assert.equal(await button(page, "PS5 · 02").getAttribute("aria-pressed"), "true");
  await button(page, "PS5 · 02").click();
  await button(page, "Start 1 session").click();
  await seeText(page, "Order #1001 saved");

  await page.getByRole("link", { name: "Live floor" }).click();
  await seeText(card(page, "PS5 · 01"), "00:30:00");
  await shot(page, "02-active");
  await button(card(page, "PS5 · 01"), "Extend").click();
  await seeText(modal(page, "Manage session"), "₹50");
  await seeText(modal(page, "Manage session"), "₹120");
  await shot(page, "07-extend");
  await button(page, "Extend session").click();
  await seeText(modal(page, "Bill #1001"), "1 hour");
  await button(page, "Close dialog").click();
  await seeText(card(page, "PS5 · 01"), "01:00:00");
  await context.close();
}

async function runGroup(browser, base) {
  const context = await browser.newContext(desktop);
  await setup(context);
  const page = await context.newPage();
  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await toTime(page, start);
  await page.goto(`${base}/new-entry/`);
  await page.getByLabel("Customer name").fill("Fixture group");
  for (const number of ["01", "02", "03"]) await button(page, `PS5 · ${number}`).click();
  await button(page, "2 hours").click();
  await button(page, "Start 3 sessions").click();
  await seeText(page, "Order #1001 saved");
  await page.getByRole("link", { name: "Live floor" }).click();
  await seeText(page, "3 playing");
  await shot(page, "03-group");

  await button(card(page, "PS5 · 01"), "View bill").click();
  await button(page, "Food & coins").click();
  await modal(page, "Food & coins").getByLabel(/Maggi servings/).fill("2");
  await button(page, "Apply to bill").click();
  await seeText(modal(page, "Bill #1001"), "₹820");
  await record(page, "200", "Cash");
  await seeText(modal(page, "Bill #1001"), "₹620");
  await shot(page, "08-view-bill");
  await button(page, "Close dialog").click();
  await seeText(page.getByRole("region", { name: "Recent payment records" }), "Cash");

  await toTime(page, start + 10 * minute);
  await page.reload();
  await seeText(card(page, "PS5 · 01"), "01:50:00");
  await sound(page);

  const other = await context.newPage();
  await toTime(other, start + 10 * minute);
  await other.goto(`${base}/live-floor/`);
  await seeText(other, "3 playing");
  await sound(other);

  const tones = async () => (await page.evaluate(() => window.counterTones)) + (await other.evaluate(() => window.counterTones));
  await Promise.all([toTime(page, start + 115 * minute), toTime(other, start + 115 * minute)]);
  await seeText(page, "3 ending soon");
  await page.getByRole("region", { name: "Ending soon alert" }).waitFor();
  await shot(page, "04-ending-soon");
  for (let attempt = 0; attempt < 40 && await tones() === 0; attempt++) await wait(100);
  assert.equal(await tones(), 2);

  await page.locator(".sidebar").getByRole("link", { name: "New entry" }).click();
  await page.waitForURL("**/new-entry/");
  await Promise.all([toTime(page, start + 119 * minute), toTime(other, start + 119 * minute)]);
  await seeText(page.locator(".floor-toasts"), "1 minute remaining");
  assert.equal(await tones(), 2);

  // Advance both tabs over expiry, as when a laptop wakes after the deadline.
  await Promise.all([toTime(page, start + 123 * minute), toTime(other, start + 123 * minute)]);
  const toast = page.getByRole("region", { name: "Time’s up alert" });
  await toast.waitFor();
  assert.equal(await page.getByRole("region", { name: "Time’s up alert" }).count(), 1);
  await seeText(toast, "3 sessions reached their scheduled end");
  await seeText(other, "3 time up");
  await seeText(card(other, "PS5 · 01"), "3 min overdue");
  await shot(other, "05-time-up");
  for (let attempt = 0; attempt < 40 && await tones() < 4; attempt++) await wait(100);
  assert.equal(await tones(), 4);
  await page.getByRole("button", { name: /^Notifications,/ }).click();
  await seeText(modal(page, "Notifications"), "Time’s up");
  await shot(page, "06-notifications");
  await button(page, "Close dialog").click();
  await button(toast, "Extend sessions").click();
  await page.waitForURL("**/live-floor/");
  await seeText(modal(page, "Manage session"), "₹210");
  await button(modal(page, "Manage session"), "Extend sessions").click();
  await seeText(modal(page, "Bill #1001"), "₹830");
  await button(page, "Close dialog").click();
  await seeText(card(other, "PS5 · 01"), "00:30:00");
  await other.getByRole("region", { name: "Time’s up alert" }).waitFor({ state: "hidden" });

  // If the local commit fails, the confirmation stays open and the same intent can be retried.
  await button(card(page, "PS5 · 01"), "View bill").click();
  await button(modal(page, "Bill #1001"), "End play").first().click();
  await page.evaluate(() => {
    window.savedCounterPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "counter") throw new DOMException("Simulated write error", "QuotaExceededError");
      return window.savedCounterPut.apply(this, args);
    };
  });
  await button(page, "Confirm end play").click();
  await seeText(modal(page, "End play"), "The action could not be confirmed. Retry when connected.");
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.savedCounterPut; });
  await button(page, "Confirm end play").click();
  await seeText(modal(page, "Bill #1001"), "Ended");
  await button(page, "Record payment").click();
  const checkout = modal(page, "Checkout");
  await button(checkout, "Split").click();
  await checkout.getByLabel("Cash received (₹)").fill("300");
  await checkout.getByLabel("UPI received (₹)").fill("200");
  await shot(page, "10-checkout");
  await button(checkout, "Confirm payment · ₹500").click();
  await seeText(modal(page, "Bill #1001"), "₹330");
  await button(page, "Close dialog").click();
  await seeText(page, "2 playing");
  await seeText(card(page, "PS5 · 01"), "Available");

  for (const [width, height] of [[1440, 960], [1366, 768], [1280, 800], [1024, 768], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const result = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      columns: getComputedStyle(document.querySelector(".floor-grid")).gridTemplateColumns.split(" ").length,
    }));
    assert.equal(result.overflow, false);
    assert.ok(width >= 1280 ? result.columns === 4 : result.columns <= 3);
  }
  await shot(page, "09-mobile");
  await button(card(page, "PS5 · 02"), "View bill").click();
  await button(page, "End all play").click();
  await button(page, "Confirm end play").click();
  await button(page, "Close dialog").click();
  await seeText(page.getByRole("region", { name: "Outstanding bills" }), "₹330");
  await button(card(page, "Arcade"), "Sell coins").click();
  await page.waitForURL("**/new-entry/");
  await modal(page, "Food & coins").waitFor();
  assert.deepEqual(runtimeErrors, []);
  await context.close();
}

export async function runFloorBrowser(browser, base) {
  await runSingle(browser, base);
  await runGroup(browser, base);
  console.log("Passed Live Floor cards, draft handoff, shared bills, time recovery, global grouped alerts, audio ownership, failed-write retry, and responsive layouts.");
}

export async function runProtectedExport(browser, base) {
  const page = await browser.newPage();
  for (const path of ["/", "/live-floor/", "/new-entry/", "/login/"]) {
    await page.goto(base + path);
    await page.getByRole("heading", { name: "PowerPlay Zone" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Live floor" }).count(), 0);
    assert.equal(await page.locator(".entry-grid").count(), 0);
  }
  await page.close();
  console.log("Passed unauthenticated protection on all static routes.");
}
