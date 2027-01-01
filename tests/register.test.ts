import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraft, createSelection } from "../src/lib/catalog.ts";
import type { Draft, RecordedPayment } from "../src/lib/counter-types.ts";
import { createOrder } from "../src/lib/order.ts";
import { registerCsv, registerRows, registerSummary, selectRegisterRows, localRegisterDay } from "../src/lib/register.ts";
import { dayRange, registerDay, shiftDay, validDay } from "../src/lib/register-date.ts";

const before = Date.parse("2026-12-31T18:29:59Z");
const after = Date.parse("2026-12-31T18:30:00Z");
const payment = (method: RecordedPayment["method"], paise: number, receivedAt: number): RecordedPayment =>
  ({ id: crypto.randomUUID(), method, paise, receivedAt });

function group(at = before) {
  const selection = createSelection("ps5");
  selection.machines = [1, 2, 3].map((index) => ({ machineId: `ps5-0${index}`, time: { minutes: 120 } }));
  const draft = { ...createDraft(1004), customerName: 'आशा, "Patel"', phone: "9876543210", selections: [selection],
    food: [{ productId: "maggi", quantity: 2, unitPaise: 5000 }],
  };
  return createOrder(draft, [], at);
}

function coinSale(number: number, at = after) {
  const draft: Draft = { ...createDraft(number), selections: [], extras: { maggi: 0, tokens: { quantity: 6 } } };
  return createOrder(draft, [], at);
}

test("calendar uses IST midnight and validates leap days across years", () => {
  assert.equal(registerDay(before), "2026-12-31");
  assert.equal(registerDay(after), "2027-01-01");
  assert.equal(dayRange("2026-12-31").end, after);
  assert.equal(dayRange("2027-01-01").start, after);
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2028-03-01", -1), "2028-02-29");
  assert.equal(validDay("2028-02-29"), true);
  assert.equal(validDay("2027-02-29"), false);
});

test("a group is one bill and a later receipt belongs to its actual day", () => {
  const order = group();
  order.payments = [payment("UPI", 20_000, before)];
  const first = localRegisterDay([order], "2026-12-31");
  const row = registerRows(first.orders)[0];
  assert.deepEqual(row.items, ["PS5 × 3", "Maggi × 2"]);
  assert.equal(row.due, 62_000);
  assert.equal(row.status, "Partial");
  assert.deepEqual(registerSummary("2026-12-31", [row], []), { billed: 82_000, outstanding: 62_000, Cash: 0, UPI: 20_000 });

  order.payments.push(payment("Cash", 62_000, after));
  const ordered = registerRows(localRegisterDay([order], "2026-12-31").orders);
  assert.equal(ordered[0].status, "Paid");
  assert.equal(ordered[0].method, "Split");
  assert.equal(ordered.length, 1);
  assert.deepEqual(registerSummary("2026-12-31", ordered, []), { billed: 82_000, outstanding: 0, Cash: 0, UPI: 20_000 });

  const later = localRegisterDay([order], "2027-01-01");
  assert.equal(later.orders.length, 0);
  assert.equal(later.earlierReceipts[0].orderId, order.id);
  assert.deepEqual(registerSummary("2027-01-01", [], later.earlierReceipts), { billed: 0, outstanding: 0, Cash: 62_000, UPI: 0 });
  const sameDay = group(after);
  sameDay.payments = [payment("UPI", 20_000, after), payment("Cash", 62_000, after)];
  assert.deepEqual(registerSummary("2027-01-01", registerRows([sameDay]), []),
    { billed: 82_000, outstanding: 0, Cash: 62_000, UPI: 20_000 });
});

test("advances, new food, refunds, and credits change status with integer paise", () => {
  const sale = coinSale(1001, before);
  const first = payment("UPI", 1200, before);
  sale.payments = [first, payment("UPI", 800, before)];
  assert.equal(registerRows([sale])[0].method, "UPI");
  assert.equal(registerRows([sale])[0].status, "Paid");
  sale.finalPaise += 5000;
  assert.equal(registerRows([sale])[0].due, 5000);
  assert.equal(registerRows([sale])[0].status, "Partial");
  sale.refunds = [{ id: crypto.randomUUID(), paymentId: first.id, paise: 300, receivedAt: after, reason: "Returned" }];
  const later = localRegisterDay([sale], "2027-01-01");
  assert.deepEqual(registerSummary("2027-01-01", [], later.earlierReceipts), { billed: 0, outstanding: 0, Cash: 0, UPI: -300 });
  sale.finalPaise = 1000;
  assert.equal(registerRows([sale])[0].status, "Credit");
  assert.equal(registerRows([sale])[0].credit, 700);
});

test("search preserves chronological serials and CSV omits private fields", () => {
  const groupOrder = group();
  const sale = coinSale(1005, before);
  const another = coinSale(1006, before);
  another.draft.customerName = " \t＝1+1";
  const rows = registerRows([sale, groupOrder, another]);
  assert.deepEqual(rows.map(({ serial }) => serial), [3, 2, 1]);
  assert.equal(rows[1].name, "Walk-in");
  assert.deepEqual(rows[1].items, ["Arcade · 6 coins"]);
  assert.deepEqual(selectRegisterRows(rows, "All bills", "+91 (98765) 43210").map(({ serial }) => serial), [1]);
  assert.deepEqual(selectRegisterRows(rows, "Unpaid", "#1004").map(({ serial }) => serial), [1]);
  assert.equal(selectRegisterRows(rows, "Paid", "MAGGI").length, 0);
  assert.equal(selectRegisterRows(rows, "All bills", "MAGGI").length, 1);
  const csv = registerCsv("2026-12-31", rows);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /आशा, ""Patel""/);
  assert.ok(csv.includes("'＝1+1"));
  assert.doesNotMatch(csv, /9876543210|cost|profit/i);
});
