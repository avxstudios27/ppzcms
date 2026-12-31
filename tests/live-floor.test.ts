import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraft } from "../src/lib/catalog.ts";
import { applyFloorAction, floorStatus, sessionProgress, timeLeft } from "../src/lib/floor.ts";
import { createOrder, occupiedMachines } from "../src/lib/order.ts";
import { currentAlerts, reconcileAlerts } from "../src/features/notifications/alerts.ts";

const start = Date.parse("2026-12-31T11:00:00Z");
const minute = 60_000;
const audio = { audio: true, warning: true, desktop: false };

function ps5(minutes = 120, count = 3) {
  const draft = createDraft(1042);
  draft.customerName = "Fixture guest";
  draft.selections[0].machines = ["ps5-01", "ps5-02", "ps5-03"].slice(0, count)
    .map((machineId) => ({ machineId, time: { minutes } }));
  return createOrder(draft, [], start);
}

test("a shared ₹720 order has three independent timestamp-based sessions", () => {
  const order = ps5();
  const now = start + 10 * minute;
  assert.equal(order.sessions.length, 3);
  assert.equal(order.finalPaise, 72_000);
  assert.equal(occupiedMachines([order]).size, 3);
  for (const session of order.sessions) {
    assert.equal(timeLeft(session.endsAt, now), "01:50:00");
    assert.equal(session.paise, 24_000);
    assert.equal(floorStatus(session, now), "playing");
    assert.ok(Math.abs(sessionProgress(session, now) - 1 / 12) < 0.00001);
  }
});

test("extending a 30-minute PS5 by 30 minutes costs ₹50 more", () => {
  const order = ps5(30, 1);
  const action = { kind: "extend", sessions: [{ id: order.sessions[0].id, minutes: 30 }], confirmAdjustment: false } as const;
  const updated = applyFloorAction(order, { ...action, sessions: [...action.sessions] }, start + 4 * minute);
  assert.equal(updated.finalPaise, 12_000);
  assert.equal(updated.finalPaise - order.finalPaise, 5_000);
  assert.equal(updated.sessions[0].endsAt, start + 60 * minute);
});

test("expiry reconciles once, groups deadlines and keeps machines occupied", () => {
  const order = ps5();
  const deadline = order.sessions[0].endsAt;
  const warnings = reconcileAlerts([], currentAlerts([order], deadline - 5 * minute), deadline - 5 * minute, audio);
  assert.equal(warnings.alerts.length, 1);
  assert.equal(warnings.audio.length, 1);
  assert.equal(floorStatus(order.sessions[0], deadline - 5 * minute), "ending");
  assert.equal(reconcileAlerts(warnings.alerts, currentAlerts([order], deadline - 5 * minute), deadline - 5 * minute, audio).audio.length, 0);
  const one = reconcileAlerts(warnings.alerts, currentAlerts([order], deadline - minute), deadline - minute, audio);
  assert.equal(one.alerts[0].kind, "one");
  assert.equal(one.audio.length, 0);
  const expiry = reconcileAlerts(one.alerts, currentAlerts([order], deadline + 2 * minute), deadline + 2 * minute, audio);
  assert.equal(expiry.alerts[0].kind, "expired");
  assert.equal(expiry.alerts[0].sessionIds.length, 3);
  assert.equal(expiry.audio.length, 1);
  assert.equal(occupiedMachines([order]).size, 3);
  assert.equal(floorStatus(order.sessions[0], deadline), "expired");
  assert.equal(timeLeft(deadline, deadline + 3 * minute), "00:00:00");
  assert.equal(sessionProgress(order.sessions[0], deadline), 1);
});

test("expiry reminders repeat at 30-second intervals at most three times", () => {
  const order = ps5(30, 1);
  const deadline = order.sessions[0].endsAt;
  const alerts = currentAlerts([order], deadline);
  let reconciliation = reconcileAlerts([], alerts, deadline, audio);
  assert.equal(reconciliation.audio.length, 1);
  assert.equal(reconcileAlerts(reconciliation.alerts, alerts, deadline + 29_999, audio).audio.length, 0);
  for (let reminder = 1; reminder <= 3; reminder++) {
    reconciliation = reconcileAlerts(reconciliation.alerts, alerts, deadline + 30_000 * reminder, audio);
    assert.equal(reconciliation.audio[0].reminder, true);
  }
  assert.equal(reconcileAlerts(reconciliation.alerts, alerts, deadline + 120_000, audio).audio.length, 0);
  assert.equal(reconcileAlerts([{ ...reconciliation.alerts[0], dismissed: true, soundCount: 1 }], alerts, deadline + 120_000, audio).audio.length, 0);
});

test("extension after expiry uses confirmation time and permits revised alerts only when due", () => {
  const order = ps5(120, 1);
  const deadline = order.sessions[0].endsAt;
  const now = deadline + 3 * minute;
  const before = reconcileAlerts([], currentAlerts([order], now), now, audio);
  const updated = applyFloorAction(order, {
    kind: "extend", confirmAdjustment: false, sessions: [{ id: order.sessions[0].id, minutes: 30 }],
  }, now);
  assert.equal(updated.sessions[0].endsAt, now + 30 * minute);
  assert.equal(updated.sessions[0].time.minutes, 150);
  assert.equal(updated.finalPaise, 31_000);
  const after = reconcileAlerts(before.alerts, currentAlerts([updated], now), now, audio);
  assert.equal(after.alerts[0].resolved, true);
  assert.equal(after.audio.length, 0);
});

test("separate deadlines do not group different machines and old manual prices need confirmation", () => {
  const order = ps5(120, 2);
  const manual = order.sessions[0];
  manual.time.manual = { paise: 24_000, reason: "Agreed" };
  order.sessions[1].endsAt -= 10 * minute;
  assert.equal(Array.from(currentAlerts([order], order.sessions[1].endsAt).values())[0].sessionIds.length, 1);
  assert.throws(() => applyFloorAction(order, {
    kind: "extend", confirmAdjustment: false, sessions: [{ id: manual.id, minutes: 30 }],
  }, start), /agreed|price/);
});

test("adding ₹100 food and ₹200 cash leaves ₹620, and ending one machine releases it only", () => {
  const order = ps5();
  const withFood = applyFloorAction(order, { kind: "extras", extras: { maggi: 2, tokens: { quantity: 0 } } }, start);
  const paid = applyFloorAction(withFood, { kind: "payment", payment: { id: "advance", method: "Cash", paise: 20_000 } }, start);
  assert.equal(paid.finalPaise, 82_000);
  assert.equal(paid.balancePaise, 62_000);
  const ended = applyFloorAction(paid, { kind: "end", ids: [order.sessions[0].id] }, start + minute);
  assert.equal(occupiedMachines([ended]).size, 2);
  assert.equal(ended.balancePaise, 62_000);
  assert.equal(ended.payments.length, 1);
});

test("split payments are applied as one change and rejected if either method is missing", () => {
  const order = ps5(60, 1);
  const split = { kind: "payments", payments: [
    { id: "cash", method: "Cash", paise: 1_000 },
    { id: "upi", method: "UPI", paise: 3_000 },
  ] } as const;
  const updated = applyFloorAction(order, { ...split, payments: [...split.payments] }, start);
  assert.equal(updated.balancePaise, 8_000);
  assert.equal(updated.version, 1);
  assert.equal(updated.payments.length, 2);
  assert.throws(() => applyFloorAction(order, { ...split, payments: [split.payments[0]] }, start), /one Cash amount and one UPI amount/);
});
