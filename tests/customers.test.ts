import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraft, createSelection } from "../src/lib/catalog.ts";
import { customerMatches, localDirectory, localHistory, localSuggestions, summarizeCustomer } from "../src/lib/customers.ts";
import { createOrder } from "../src/lib/order.ts";

const midnight = Date.parse("2026-12-31T18:30:00Z");
const contact = { id: crypto.randomUUID(), name: 'आशा, Mehta', phone: "9876543210" };

test("one shared bill is one visit and a credit cannot hide debt on another bill", () => {
  const ps5 = createSelection("ps5");
  ps5.machines = ["ps5-01", "ps5-02", "ps5-03"].map((machineId) => ({ machineId, time: { minutes: 120 } }));
  const draft = { ...createDraft(1004), customerName: contact.name, customerId: contact.id, phone: contact.phone, selections: [ps5],
    food: [{ productId: "maggi", unitPaise: 5000, quantity: 2 }] };
  const group = createOrder(draft, [], midnight - 1);
  group.payments = [{ id: "deposit", method: "UPI", paise: 20000 }, { id: "cash", method: "Cash", paise: 10000 }];
  const sale = createOrder({ ...createDraft(1005), selections: [], customerId: contact.id, extras: { maggi: 0, tokens: { quantity: 6 } } }, [], midnight - 5);
  sale.payments = [{ id: "credit", method: "Cash", paise: 5000 }];
  assert.deepEqual(summarizeCustomer(contact, [group, sale]),
    { id: contact.id, name: contact.name, hasPhone: true, visits: 2, billed: 84000, due: 52000,
      lastVisit: midnight - 1, topActivity: "PS5" });
  group.payments.push({ id: "settle", method: "Cash", paise: 52000, receivedAt: midnight });
  assert.equal(summarizeCustomer(contact, [group, sale]).due, 0);
  assert.equal(localHistory(contact, [group, sale], 0, "2027-01-01").total, 0);
});

test("profile ID distinguishes matching names and preserves unlinked dated visits", () => {
  const shared = { ...contact, id: crypto.randomUUID() };
  const sale = (number: number, id?: string, name = contact.name) => createOrder({
    ...createDraft(number), customerId: id, customerName: name, selections: [], extras: { maggi: 0, tokens: { quantity: 3 } },
  }, [], midnight - 1);
  const orders = [sale(1, contact.id), sale(2, contact.id), sale(3, shared.id), sale(4), sale(5, undefined, "")];
  const directory = localDirectory([contact, shared], orders, "3210", 0);
  assert.equal(directory.total, 2);
  assert.deepEqual(directory.customers.map(({ visits }) => visits).sort(), [1, 2]);
  assert.equal("phone" in directory.customers[0], false);
  const dated = localDirectory([contact, shared], orders, "", 0, "2026-12-31");
  assert.deepEqual([dated.total, dated.distinctCustomers, dated.unlinked], [4, 2, 1]);
  assert.equal(dated.orders.every((order) => order.draft.phone === ""), true);
  const suggestions = localSuggestions([contact, shared], orders, "Mehta", contact.phone, false);
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].maskedPhone, "•••• 3210");
  assert.equal(suggestions.every(({ exactPhone }) => exactPhone), true);
  assert.ok(customerMatches("  आशा,   Mehta ", contact.phone, "+91 98765-43210"));
});
