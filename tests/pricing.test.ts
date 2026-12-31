import assert from "node:assert/strict";
import test from "node:test";
import { createDraft, createSelection } from "../src/lib/catalog.ts";
import type { ActivityId, Draft } from "../src/lib/counter-types.ts";
import { createOrder, occupiedMachines } from "../src/lib/order.ts";
import { agreePrice, getBill, money, normalizePhone, packagePrice, parseAmount, sessionPrice, tokensPrice } from "../src/lib/pricing.ts";

const start = Date.parse("2026-12-31T11:00:00Z");

function ps5Draft(): Draft {
  const draft = createDraft(1042);
  draft.selections[0].machines = ["ps5-01", "ps5-02", "ps5-03"].map((machineId) => ({ machineId, time: { minutes: 120 } }));
  return draft;
}

test("each tariff charges full long packages and only the exact short remainder", () => {
  const cases: [ActivityId, number, number][] = [
    ["ps5", 30, 7_000], ["ps5", 60, 12_000], ["ps5", 90, 19_000], ["ps5", 120, 24_000],
    ["ps5", 150, 31_000], ["ps5", 300, 60_000], ["ps4", 90, 16_000],
    ["racing", 120, 44_000], ["pool", 90, 33_000], ["air-hockey", 45, 13_000],
  ];
  for (const [activity, minutes, expected] of cases) assert.equal(packagePrice(activity, minutes), expected);
  assert.equal(packagePrice("ps5", 75), null);
  assert.equal(packagePrice("ps5", 0), null);
  assert.equal(packagePrice("ps5", 90.5), null);
  assert.equal(packagePrice("air-hockey", 10), null);
});

test("custom prices belong to one machine and require a reason", () => {
  assert.equal(sessionPrice("ps5", { minutes: 75 }), null);
  assert.equal(sessionPrice("ps5", { minutes: 75, manual: { paise: 15_000, reason: " " } }), null);
  assert.equal(sessionPrice("ps5", { minutes: 75, manual: { paise: 15_000, reason: "Agreed" } }), 15_000);
  const draft = ps5Draft();
  draft.selections[0].machines[0].time = { minutes: 75, manual: { paise: 15_000, reason: "Agreed" } };
  assert.equal(getBill(draft).calculated, 63_000);
});

test("group quantities, controller amounts, and extras are charged once", () => {
  const draft = ps5Draft();
  assert.equal(getBill(draft).calculated, 72_000);
  for (const choice of draft.selections[0].machines) choice.time = { minutes: 150 };
  assert.equal(getBill(draft).calculated, 93_000);
  for (const choice of draft.selections[0].machines) choice.time = { minutes: 120 };
  draft.extras = { maggi: 2, tokens: { quantity: 6 } };
  assert.equal(getBill(draft).calculated, 84_000);
  assert.equal(tokensPrice(12), 4_000);
  assert.equal(tokensPrice(4), null);
  assert.equal(tokensPrice(4, 1_500), 1_500);
  draft.selections[0].controllers = { quantity: 2, paise: 3_500 };
  assert.equal(getBill(draft).calculated, 87_500);
});

test("agreed price, advances and reset use integer paise", () => {
  const draft = ps5Draft();
  draft.override = agreePrice(72_000, 65_000);
  assert.deepEqual(draft.override, { originalPaise: 72_000, finalPaise: 65_000, adjustmentPaise: -7_000 });
  assert.equal(getBill(draft).due, 65_000);
  draft.payments = [
    { id: "cash-payment", method: "Cash", paise: 20_000 },
    { id: "upi-payment", method: "UPI", paise: 10_000 },
  ];
  assert.equal(getBill(draft).due, 35_000);
  assert.equal(getBill({ ...draft, override: null }).due, 42_000);
  assert.equal(parseAmount(" 250.05 "), 25_005);
  assert.equal(parseAmount("10.1"), 1_010);
  for (const invalid of ["", "1e3", "-5", "1.009", "2,000", "NaN"]) assert.equal(parseAmount(invalid), null);
  assert.equal(money(12_345_678), "₹1,23,456.78");
});

test("Walk-in phone validation supports +91 and common separators", () => {
  assert.equal(normalizePhone("  "), "");
  assert.equal(normalizePhone("+91 (60000)-00000"), "6000000000");
  assert.equal(normalizePhone("60000 00000"), "6000000000");
  for (const invalid of ["12345", "0000000000", "+44 6000000000", "6000000000ext1"]) assert.equal(normalizePhone(invalid), null);
});

test("order, payments and independent sessions represent one checked commit", () => {
  const draft = ps5Draft();
  draft.payments = [{ id: "cash", method: "Cash", paise: 10_000 }];
  draft.selections[0].machines[1].time = { minutes: 90 };
  const order = createOrder(draft, [], start);

  assert.equal(order.draft.customerName, "Walk-in");
  assert.equal(order.balancePaise, 57_000);
  assert.equal(order.payments.length, 1);
  assert.equal(new Set(order.sessions.map(({ id }) => id)).size, 3);
  assert.equal(new Set(order.sessions.map(({ startsAt }) => startsAt)).size, 1);
  assert.equal(order.sessions[1].endsAt, start + 90 * 60_000);
  assert.equal(occupiedMachines([order], order.sessions[1].endsAt).has("ps5-02"), true);
  order.sessions[1].endedAt = order.sessions[1].endsAt;
  assert.equal(occupiedMachines([order], order.sessions[1].endsAt).has("ps5-02"), false);
  assert.throws(() => createOrder(draft, [order], start + 1), /occupied/);
});

test("commit rejects duplicate machines, stale overrides and overpayments", () => {
  const draft = ps5Draft();
  const duplicate = createSelection();
  duplicate.machines = [draft.selections[0].machines[0]];
  assert.throws(() => createOrder({ ...draft, selections: [...draft.selections, duplicate] }, [], start), /machine selections/);
  assert.throws(() => createOrder({ ...draft, override: agreePrice(70_000, 65_000) }, [], start), /agreed price/);
  assert.throws(() => createOrder({ ...draft, payments: [{ id: "excess", method: "Cash", paise: 72_001 }] }, [], start), /payments/);
  assert.throws(() => createOrder({ ...draft, payments: [{ id: "negative", method: "Cash", paise: -1 }] }, [], start), /invalid payment/);
});

test("an extras-only order has no timed sessions", () => {
  const draft = createDraft(1042);
  draft.extras = { maggi: 2, tokens: { quantity: 6 } };
  const order = createOrder(draft, [], start);
  assert.equal(order.sessions.length, 0);
  assert.equal(order.balancePaise, 12_000);
});
