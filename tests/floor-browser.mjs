import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const start = Date.parse("2026-12-31T11:00:00Z");
const minute = 60_000;
const desktop = { viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 };
const button = (context, name) => context.getByRole("button", { name, exact: true });
const card = (page, name) => page.getByRole("article", { name, exact: true });
const modal = (page) => page.locator("dialog.counter-drawer[open]");

async function toTime(page, at) {
  await page.clock.setFixedTime(new Date(at));
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `test-results/live-floor-${name}.png`, animations: "disabled" });
}

async function seeText(context, content) {
  await context.getByText(content, { exact: true }).filter({ visible: true }).first().waitFor({ state: "visible" });
}

async function amount(page, label, value) {
  const row = modal(page).locator(".drawer-row").filter({ visible: true, has: page.getByText(label, { exact: true }) });
  await seeText(row, value);
}

async function close(page) {
  await page.keyboard.press("Escape");
  await modal(page).waitFor({ state: "hidden" });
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
  const settings = page.getByRole("dialog", { name: "Notification sound" });
  await settings.getByRole("checkbox", { name: "Sound on", exact: true }).check();
  await seeText(settings, "Desktop notifications are blocked. In-app alerts are still available.");
  await button(settings, "Close dialog").click();
  await button(page, "Sound on").waitFor();
}

async function manage(page, machine) {
  await button(card(page, machine), `Manage ${machine}`).click({ position: { x: 17, y: 17 } });
  await modal(page).getByRole("heading", { name: "Manage session", exact: true }).waitFor();
}

async function food(page, units, screenshot) {
  await button(modal(page), "+ Add food").click();
  for (let index = 0; index < units; index++) await button(modal(page), "Add one Maggi").click();
  await amount(page, "Food subtotal", `₹${units * 50}`);
  if (screenshot) await shot(page, screenshot);
}

async function record(page, amount, method, screenshot) {
  await button(modal(page), "Add payment").click();
  if (method !== "Cash") await button(modal(page), method).click();
  await modal(page).getByLabel("Amount received (₹)").fill(amount);
  if (screenshot) await shot(page, screenshot);
  await modal(page).evaluate((drawer, label) => {
    const target = [...drawer.querySelectorAll("button")].find((item) => item.textContent === label && item.getClientRects().length > 0);
    target.click();
    target.click();
  }, `Confirm ₹${amount} received`);
}

async function runSingle(browser, base) {
  const context = await browser.newContext(desktop);
  const page = await context.newPage();
  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await toTime(page, start);
  await page.goto(base);
  await seeText(page, "7 available");
  assert.equal(await page.locator(".floor-grid article").count(), 8);
  assert.equal(await page.locator(".sidebar").getByRole("link", { name: "New entry" }).count(), 0);
  await shot(page, "01-updated");
  const startCard = button(card(page, "PS5 · 01"), "Start PS5 · 01");
  await startCard.focus();
  await startCard.press("Enter");
  await amount(page, "Total", "₹70");
  await modal(page).getByLabel(/Customer name/).fill("Fixture guest");
  await shot(page, "02-start");
  await close(page);
  assert.equal(await startCard.evaluate((node) => node === document.activeElement), true);
  await startCard.click();
  assert.equal(await modal(page).getByLabel(/Customer name/).inputValue(), "Fixture guest");
  await modal(page).evaluate((drawer) => {
    const start = [...drawer.querySelectorAll("button")].find((item) => item.textContent === "Start session");
    start.click();
    start.click();
  });
  await modal(page).waitFor({ state: "hidden" });
  assert.equal(page.url(), base + "/");
  await seeText(card(page, "PS5 · 01"), "00:30:00");
  await manage(page, "PS5 · 01");
  await shot(page, "03-manage");
  await food(page, 2, "04-add-food");
  await modal(page).getByRole("button", { name: "Back" }).click();
  await button(modal(page), "+ Add food").click();
  await amount(page, "Food subtotal", "₹100");
  await page.keyboard.press("Escape");
  await seeText(modal(page), "Discard unsaved edits?");
  await button(modal(page), "Keep editing").click();
  await amount(page, "Food subtotal", "₹100");
  await button(modal(page), "Add to bill").evaluate((button) => { button.click(); button.click(); });
  await amount(page, "Total bill", "₹170");
  await seeText(modal(page), "Maggi × 2");
  await button(modal(page), "Remove one Maggi").click();
  assert.equal(await button(modal(page), "Save quantity").isEnabled(), false);
  await modal(page).getByLabel("Reason for removal").fill("Customer cancelled one serving");
  await shot(page, "05-edit-food");
  await button(modal(page), "Save quantity").click();
  await amount(page, "Total bill", "₹120");
  await button(modal(page), "Extend time").click();
  await seeText(modal(page), "₹50");
  await shot(page, "06-extend");
  await button(modal(page), "Extend session").click();
  await amount(page, "Total bill", "₹170");
  await record(page, "50", "UPI", "08-payment");
  await amount(page, "Amount left", "₹120");
  await seeText(modal(page), "Partially paid");
  await record(page, "120", "Cash");
  await amount(page, "Amount left", "₹0");
  await seeText(modal(page), "Paid");
  await food(page, 1);
  await button(modal(page), "Add to bill").click();
  await amount(page, "Total bill", "₹220");
  await amount(page, "Amount left", "₹50");
  await seeText(modal(page), "Partially paid");

  await close(page);
  await toTime(page, start + 10 * minute);
  await page.reload();
  await seeText(card(page, "PS5 · 01"), "00:50:00");
  await manage(page, "PS5 · 01");
  await amount(page, "Amount left", "₹50");
  await amount(page, "Already paid", "₹170");
  await button(modal(page), "End play & checkout").click();
  await seeText(modal(page), "Amount to collect");
  await shot(page, "09-checkout");
  await button(modal(page), "Split").click();
  await modal(page).getByLabel("Cash received (₹)").fill("20");
  await modal(page).getByLabel("UPI received (₹)").fill("30");
  await page.evaluate(() => {
    window.savedCounterPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "counter") throw new DOMException("Simulated write error", "QuotaExceededError");
      return window.savedCounterPut.apply(this, args);
    };
  });
  await button(modal(page), "Confirm ₹50 & finish").click();
  await seeText(modal(page), "Couldn't save. Check your connection and try again.");
  assert.equal(await modal(page).getByLabel("UPI received (₹)").inputValue(), "30");
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.savedCounterPut; });
  await button(modal(page), "Confirm ₹50 & finish").click();
  await modal(page).waitFor({ state: "hidden" });
  await seeText(card(page, "PS5 · 01"), "Available");
  await seeText(page, "₹50 received. PS5 · 01 is available.");
  assert.equal(await page.getByRole("region", { name: "Recent payment records" }).locator("tbody tr").count(), 4);

  await page.locator(".sidebar").getByRole("button", { name: "Quick sale" }).click();
  await button(modal(page), "6 · ₹20").click();
  await button(modal(page), "Add one Maggi").click();
  await amount(page, "Total", "₹70");
  await button(modal(page), "Collect payment").click();
  await button(modal(page), "UPI").click();
  await button(modal(page), "Record ₹70 & save sale").click();
  await modal(page).waitFor({ state: "hidden" });
  await seeText(page, "7 available");
  await seeText(page, "Sale #1002 recorded.");
  assert.deepEqual(runtimeErrors, []);
  await context.close();
}

async function runGroup(browser, base) {
  const context = await browser.newContext(desktop);
  await setup(context);
  const page = await context.newPage();
  const other = await context.newPage();
  await toTime(page, start);
  await toTime(other, start);
  await page.goto(`${base}/live-floor/`);
  await other.goto(`${base}/live-floor/`);
  await seeText(page, "7 available");
  await seeText(other, "7 available");
  await button(card(page, "PS5 · 01"), "Start session").click();
  await modal(page).getByLabel(/Customer name/).fill("Fixture group");
  await button(modal(page), "2 hours").click();
  for (const name of ["PS5 · 02", "PS5 · 03"]) {
    await button(modal(page), "+ Add another machine").click();
    await button(modal(page), name).click();
    await button(modal(page), "2 hours").last().click();
  }
  await amount(page, "Total", "₹720");
  await button(modal(page), "Start session").click();
  await seeText(page, "3 playing");
  await seeText(other, "3 playing");
  await manage(page, "PS5 · 01");
  await food(page, 2);
  await button(modal(page), "Add to bill").click();
  await amount(page, "Total bill", "₹820");
  await shot(page, "07-group");
  await close(page);
  await button(card(page, "PS5 · 02"), "Extend").click();
  await seeText(modal(page), "₹890");
  await button(modal(page), "Extend session").click();
  await amount(page, "Total bill", "₹890");
  await seeText(modal(page), "₹310");
  await seeText(modal(page), "Bill #1001");
  await button(modal(page), "+ Add game").click();
  await button(modal(page), "Pool table").click();
  await modal(page).getByLabel("What should happen to the current game?").selectOption({ label: "Switch from PS5 · 02" });
  await button(modal(page), "Switch machine").click();
  await amount(page, "Total bill", "₹1,020");
  await seeText(modal(page), "Bill #1001");
  await close(page);
  await seeText(card(page, "PS5 · 02"), "Available");
  await seeText(card(page, "Pool table"), "Playing");

  await toTime(page, start + 20 * minute);
  await toTime(other, start + 20 * minute);
  await sound(page);
  await sound(other);
  await button(card(page, "PS5 · 02"), "Start session").click();
  await button(modal(page), "Start session").click();
  await seeText(page, "4 playing");
  await seeText(other, "4 playing");
  await manage(page, "PS5 · 02");
  await food(page, 1);
  await Promise.all([toTime(page, start + 31 * minute), toTime(other, start + 31 * minute)]);
  const toast = page.getByRole("region", { name: "Time’s up alert" });
  await toast.waitFor();
  await shot(page, "10-expired-notification");
  const tones = async () => (await page.evaluate(() => window.counterTones)) + (await other.evaluate(() => window.counterTones));
  for (let attempt = 0; attempt < 40 && await tones() === 0; attempt++) await wait(100);
  assert.equal(await tones(), 2);
  await button(toast, "Manage").click();
  await seeText(modal(page), "Bill #1001");
  assert.equal(await modal(page).count(), 1);
  await button(modal(page), "Close drawer").click();
  await amount(page, "Food subtotal", "₹50");
  await button(modal(page), "Add to bill").click();
  await amount(page, "Total bill", "₹120");
  await close(page);

  for (const [width, height] of [[1440, 960], [1366, 768], [1280, 800], [1024, 768], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await manage(page, "PS5 · 02");
    const result = await modal(page).evaluate((drawer) => {
      const content = [...drawer.querySelectorAll(".drawer-content")].find((item) => item.getClientRects().length > 0);
      return {
        width: drawer.getBoundingClientRect().width, page: innerWidth,
        overflow: document.documentElement.scrollWidth > innerWidth || content.scrollWidth > content.clientWidth,
        sticky: content.querySelector(".counter-drawer-footer").getBoundingClientRect().bottom <= innerHeight,
      };
    });
    assert.equal(result.overflow, false);
    assert.equal(result.sticky, true);
    assert.equal(result.width, Math.min(510, width));
    if (width === 390) await shot(page, "11-mobile");
    await close(page);
  }

  for (let cycle = 0; cycle < 50; cycle++) {
    const cardButton = button(card(page, "PS5 · 02"), "Manage PS5 · 02");
    await cardButton.focus();
    await cardButton.press("Enter");
    await modal(page).waitFor();
    await close(page);
  }
  assert.equal(await page.locator("dialog.counter-drawer").count(), 0);
  assert.equal(await tones(), 2);
  const expired = other.getByRole("region", { name: "Time’s up alert" });
  await button(expired, "Dismiss").click();
  await button(card(other, "Pool table"), "Checkout").click();
  await button(modal(other), "End play, collect later").click();
  await button(modal(other), "Confirm end play").click();
  await modal(other).waitFor({ state: "hidden" });
  await seeText(card(other, "Pool table"), "Available");

  await manage(page, "PS5 · 02");
  await button(modal(page), "End play & checkout").click();
  await button(modal(page), "End play, collect later").click();
  await button(modal(page), "Confirm end play").click();
  await modal(page).waitFor({ state: "hidden" });
  await seeText(page.getByRole("region", { name: "Outstanding bills" }), "₹120");
  await context.close();
}

export async function runFloorBrowser(browser, base) {
  await runSingle(browser, base);
  await runGroup(browser, base);
  console.log("Passed interactive floor, durable drafts, food correction, billing, group switching, split checkout, Quick Sale, alert handoff, failed-write retry, 50 drawer cycles, and six viewport sizes.");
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
