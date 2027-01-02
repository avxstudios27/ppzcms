import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { runFloorBrowser, runProtectedExport } from "./floor-browser.mjs";
import { runCustomersBrowser } from "./customers-browser.mjs";
import { runRegisterBrowser } from "./register-browser.mjs";
import { runConnectionBrowser } from "./connection-browser.mjs";
import { runOwnerBrowser } from "./owner-browser.mjs";

const results = "test-results";
const exportPath = resolve(process.env.PPZ_BROWSER_EXPORT_DIRECTORY ?? "out");
const time = new Date("2026-12-31T11:00:00Z");
const png = (directory, frame) => `${directory}/${frame}.png`;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".txt": "text/plain" };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    const path = resolve(exportPath, `.${decodeURIComponent(url.pathname)}${url.pathname.endsWith("/") ? "index.html" : ""}`);
    if (!path.startsWith(exportPath + sep)) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(path);
    response.setHeader("Content-Type", types[extname(path)] ?? "application/octet-stream");
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});

function localState(page, patch) {
  return page.evaluate((changes) => new Promise((resolve, reject) => {
    const open = indexedDB.open("powerplay-zone-counter", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("counter", changes ? "readwrite" : "readonly");
      const store = tx.objectStore("counter");
      const read = store.get("state");
      let state;
      read.onsuccess = () => {
        state = read.result;
        if (changes) {
          Object.assign(state.draft, changes.draft);
          Object.assign(state.draft.selections[0], changes.selection);
          state.nextNumber = 1043;
          store.put(state, "state");
        }
      };
      tx.onerror = () => reject(tx.error);
      tx.oncomplete = () => { db.close(); resolve(state); };
    };
  }), patch);
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name });
const bill = (page) => page.locator("#current-bill");
const saved = (page) => page.getByText("Draft saved on this device", { exact: true }).waitFor();

async function see(locator, expected) {
  await locator.filter({ hasText: expected }).waitFor({ state: "visible" });
  assert.equal((await locator.textContent()).trim(), expected);
}

async function due(page, expected) {
  await see(bill(page).locator(".total-due output"), expected);
}

async function comparison(page, frame, report) {
  await page.evaluate(() => document.fonts.ready);
  const screenshot = await page.screenshot({ path: png(results, frame), animations: "disabled" });
  const reference = await readFile(png("design/references", frame));

  const comparison = await page.evaluate(async ({ actual, expected }) => {
    async function decode(source) {
      const image = new Image();
      image.src = `data:image/png;base64,${source}`;
      await image.decode();
      return image;
    }

    const [left, right] = await Promise.all([decode(expected), decode(actual)]);
    const { width, height } = left;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(left, 0, 0);
    const referencePixels = context.getImageData(0, 0, width, height).data;
    context.drawImage(right, 0, 0);
    const actualPixels = context.getImageData(0, 0, width, height).data;
    let difference = 0;
    let beyondTolerance = 0;
    for (let index = 0; index < actualPixels.length; index += 4) {
      const differenceAtPixel = [0, 1, 2].map((channel) => Math.abs(referencePixels[index + channel] - actualPixels[index + channel]));
      difference += differenceAtPixel[0] + differenceAtPixel[1] + differenceAtPixel[2];
      if (Math.max(...differenceAtPixel) > 24) beyondTolerance += 1;
    }

    canvas.width = width * 2;
    context.drawImage(left, 0, 0);
    context.drawImage(right, width, 0);
    return {
      meanChannelDifference: difference / (width * height * 3),
      percentAboveTolerance: 100 * beyondTolerance / (width * height),
      sideBySide: canvas.toDataURL().split(",")[1],
    };
  }, { actual: screenshot.toString("base64"), expected: reference.toString("base64") });

  const { sideBySide, ...measurements } = comparison;
  report[frame] = measurements;
  assert.ok(measurements.percentAboveTolerance < 12, `${frame} has a major visual regression`);
  await writeFile(png(results, `${frame}-comparison`), Buffer.from(sideBySide, "base64"));
}

async function captureGroup(page, base) {
  await page.clock.setFixedTime(time);
  await page.goto(`${base}/new-entry/`);
  await saved(page);
  await localState(page, {
    draft: { number: 1042, customerName: "Kinshuk" },
    selection: {
      presetMinutes: 120,
      machines: ["ps5-01", "ps5-02", "ps5-03"].map((machineId) => ({ machineId, time: { minutes: 120 } })),
    },
  });
  await page.reload();
  await due(page, "₹720");
}

async function addPayment(page, amount, method) {
  await button(page, "+ Add payment").click();
  const modal = dialog(page, "Add payment");
  await modal.getByLabel("Amount received (₹)").fill(amount);
  await modal.getByLabel("Payment method").selectOption(method);
  await button(modal, "Record payment").click();
}

async function runVisualAndGroupWorkflow(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const report = {};
  await captureGroup(page, base);
  await see(page.locator(".page-heading strong"), "Order #1042");
  assert.equal(await page.evaluate(() => document.fonts.check('700 31px "IBM Plex Sans"')), true);
  assert.equal(await page.locator(".machine-lines li").count(), 3);
  await comparison(page, "02-group-entry", report);

  await page.keyboard.press("/");
  assert.equal(await page.getByRole("searchbox").evaluate((node) => document.activeElement === node), true);
  await page.getByRole("searchbox").fill("unrecorded fixture");
  await page.getByText("No matching orders on this counter.").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "Edit price").click();
  await page.getByLabel("Final price (₹)").fill("650");
  await due(page, "₹650");
  await page.getByText("− ₹70", { exact: true }).waitFor();
  await page.locator("#bill-heading").click();
  await comparison(page, "03-edit-price", report);
  await button(page, "Apply new price").click();
  await addPayment(page, "200", "Cash");
  await addPayment(page, "100", "UPI");
  await due(page, "₹350");
  await page.getByText("Partially paid", { exact: true }).waitFor();

  await button(page, "Edit price").click();
  await page.getByLabel("Final price (₹)").fill("299.99");
  await button(page, "Apply new price").click();
  await page.getByText("Final price cannot be below recorded payments.").waitFor();
  await button(page, "Reset to automatic price").click();
  await due(page, "₹420");
  await button(page, "+ Add payment").click();
  const payment = dialog(page, "Add payment");
  await payment.getByLabel("Amount received (₹)").fill("0");
  await button(payment, "Record payment").click();
  await payment.getByText("Enter a payment greater than ₹0.").waitFor();
  await payment.getByLabel("Amount received (₹)").fill("421");
  await button(payment, "Record payment").click();
  await payment.getByText("Enter a payment of ₹420 or less.").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "Edit Cash payment of ₹200").click();
  await dialog(page, "Edit payment").getByLabel("Amount received (₹)").fill("125");
  await button(page, "Record payment").click();
  await due(page, "₹495");
  await button(page, "Remove Cash payment of ₹125").click();
  await button(page, "Remove UPI payment of ₹100").click();
  await due(page, "₹720");
  await saved(page);

  await button(page, "Custom").click();
  const custom = dialog(page, "Custom session");
  await custom.getByLabel("Duration in minutes").fill("75");
  await button(custom, "Apply to bill").click();
  await custom.getByText("Enter the agreed price per machine and a reason").waitFor();
  // Escape should preserve the original bill and restore focus to Custom.
  await page.keyboard.press("Escape");
  assert.equal(await button(page, "Custom").evaluate((node) => document.activeElement === node), true);
  await due(page, "₹720");
  await button(page, "Custom").click();
  await custom.getByLabel("Duration in minutes").fill("75");
  await custom.getByLabel(/Agreed price/).fill("150");
  await custom.getByLabel("Reason for manual price").fill("Non-standard duration");
  await custom.getByRole("heading").click();
  await comparison(page, "23-custom-session", report);
  await button(custom, "Cancel").click();
  await due(page, "₹720");

  await button(page, "Food & coins").click();
  const food = dialog(page, "Food & coins");
  await food.getByLabel(/Maggi servings/).fill("2");
  await food.getByLabel(/Arcade tokens/).fill("6");
  await button(food, "Apply to bill").click();
  await due(page, "₹840");

  await button(page, "Edit price").click();
  await page.getByLabel("Final price (₹)").fill("800");
  await button(page, "Apply new price").click();
  await button(page, "1.5 hours").click();
  const review = dialog(page, "Review agreed price");
  await button(review, "Cancel change").click();
  await due(page, "₹800");
  await button(page, "1.5 hours").click();
  await button(review, "Keep agreed total · ₹800").click();
  await due(page, "₹800");
  await page.getByText("+ ₹110", { exact: true }).waitFor();
  await button(page, "2 hours").click();
  await button(review, "Recalculate · ₹840").click();
  await due(page, "₹840");

  await button(page, "Add activity").click();
  await button(page, "PS4").click();
  await button(page, "PS4 · 01").click();
  await button(page, "1.5 hours").click();
  await due(page, "₹1,000");
  await button(page, "Add extra controller").click();
  const controllers = dialog(page, "Extra controllers");
  await button(controllers, "Apply to bill").click();
  await controllers.getByText("Enter the total agreed controller charge.").waitFor();
  await controllers.getByLabel("Total controller charge (₹)").fill("25");
  await button(controllers, "Apply to bill").click();
  await due(page, "₹1,025");
  await button(page, "Remove PS4 · 01").click();
  await due(page, "₹840");
  await saved(page);
  await page.reload();
  await due(page, "₹840");
  await saved(page);

  const phone = page.getByLabel("Phone · optional");
  await phone.fill("1234");
  await button(page, "Start 3 sessions").click();
  await page.getByText("Enter a valid 10-digit Indian mobile number.").waitFor();
  await phone.fill("");
  await saved(page);

  for (const [width, height] of [[1366, 768], [1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const measurement = await page.evaluate(() => ({
      hasHorizontalScroll: document.documentElement.scrollWidth > innerWidth,
      columns: getComputedStyle(document.querySelector(".entry-grid")).gridTemplateColumns.split(" ").length,
    }));
    assert.deepEqual(measurement, { hasHorizontalScroll: false, columns: width === 390 ? 1 : 2 });
    if (width === 390) {
      await page.getByRole("link", { name: "Current bill ₹840" }).click();
      assert.equal(await bill(page).evaluate((element) => {
        const heading = element.querySelector("h2").getBoundingClientRect();
        return heading.top >= 0 && heading.bottom < innerHeight && document.activeElement === element;
      }), true);
    }
    await page.screenshot({ path: png(results, `responsive-${width}x${height}`), fullPage: true });
  }

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.evaluate(() => {
    window.originalCounterPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () { throw new DOMException("Simulated full storage", "QuotaExceededError"); };
  });
  await button(page, "Start 3 sessions").click();
  await page.getByText("The order could not be saved.", { exact: false }).waitFor();
  await due(page, "₹840");
  assert.equal((await localState(page)).orders.length, 0);
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalCounterPut; });

  const secondTab = await context.newPage();
  await secondTab.clock.setFixedTime(time);
  await secondTab.goto(`${base}/new-entry/`);
  await due(secondTab, "₹840");
  await Promise.all([
    button(page, "Start 3 sessions").dblclick(),
    button(secondTab, "Start 3 sessions").click(),
  ]);
  await page.getByRole("heading", { name: "Order #1042 saved" }).waitFor();
  await secondTab.getByRole("heading", { name: "Order #1042 saved" }).waitFor();
  const state = await localState(page);
  assert.equal(state.orders.length, 1);
  assert.equal(state.orders[0].sessions.length, 3);
  assert.equal(state.orders[0].startedAt, time.valueOf());

  await button(page, "Start another entry").click();
  await see(page.locator(".page-heading strong"), "Order #1043");
  assert.equal(await button(page, "PS5 · 01 Occupied").isDisabled(), true);
  await page.keyboard.press("/");
  await page.getByRole("searchbox").fill("#1042");
  await page.getByText("#1042 · Kinshuk", { exact: true }).waitFor();

  assert.deepEqual(errors, []);
  await writeFile(`${results}/visual-comparison.json`, JSON.stringify(report, null, 2) + "\n");
  await context.close();
  console.log("Passed desktop reference states, payments, add-ons, override review, recovery, responsive layout and concurrent start.");
}

async function runBlankWorkflow(browser, base) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${base}/new-entry/`);
  await saved(page);
  assert.equal(await page.getByLabel("Customer name").inputValue(), "");
  assert.equal(await page.getByLabel("Phone · optional").inputValue(), "");
  await due(page, "₹0");

  await button(page, "Custom").click();
  const custom = dialog(page, "Custom session");
  await custom.getByLabel("Duration in minutes").fill("75");
  await custom.getByLabel(/Agreed price/).fill("150");
  await custom.getByLabel("Reason for manual price").fill("Agreed at counter");
  await button(custom, "Apply to bill").click();
  await due(page, "₹150");

  await button(page, "+ Add payment").click();
  await dialog(page, "Add payment").getByLabel("Amount received (₹)").fill("150");
  await button(page, "Record payment").click();
  await page.getByText("Paid", { exact: true }).waitFor();
  await due(page, "₹0");
  await button(page, "PS5 · 01").click();
  await page.getByText("Correct the recorded payments before making this change.").waitFor();
  await button(page, "Start 1 session").click();
  await page.getByRole("heading", { name: "Order #1001 saved" }).waitFor();

  const { orders: [order] } = await localState(page);
  assert.equal(order.draft.customerName, "Walk-in");
  assert.equal(order.draft.phone, "");
  assert.equal(order.sessions[0].endsAt - order.startedAt, 75 * 60_000);
  assert.equal(order.payments.length, 1);
  await context.close();
  console.log("Passed blank New entry route, custom Walk-in, fully paid label and singular timed session.");
}

await mkdir(results, { recursive: true });
await readFile(resolve(exportPath, "new-entry", "index.html"));
await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ channel: process.env.PPZ_BROWSER_CHANNEL ?? (process.platform === "darwin" ? "chrome" : undefined) });
  if (process.env.PPZ_OWNER_ONLY === "1") await runOwnerBrowser(browser, base);
  else if (process.env.PPZ_CHECK_CONNECTION === "1") await runConnectionBrowser(browser, base);
  else if (process.env.PPZ_CHECK_AUTH === "1") await runProtectedExport(browser, base);
  else if (process.env.PPZ_CUSTOMERS_ONLY === "1") await runCustomersBrowser(browser, base);
  else if (process.env.PPZ_REGISTER_ONLY === "1") await runRegisterBrowser(browser, base);
  else if (process.env.PPZ_FLOOR_ONLY === "1") await runFloorBrowser(browser, base);
  else {
    await runVisualAndGroupWorkflow(browser, base);
    await runBlankWorkflow(browser, base);
    await runFloorBrowser(browser, base);
    await runRegisterBrowser(browser, base);
    await runCustomersBrowser(browser, base);
  }
} finally {
  await browser?.close();
  server.close();
}
