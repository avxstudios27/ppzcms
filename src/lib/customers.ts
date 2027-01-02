import { getActivity, getMachine } from "./catalog.ts";
import type { Draft, Order } from "./counter-types.ts";
import { dayRange } from "./register-date.ts";
import { billAmounts } from "./register.ts";

export const customerPageSize = 7;
export const sharedPhoneMessage = "A saved customer uses this number. Select that customer or choose Different customer.";
export interface CustomerContact { id: string; name: string; phone: string }
export interface CustomerCandidate { id: string; name: string; lastVisit: number | null; maskedPhone: string; exactPhone: boolean }
export interface CustomerSummary {
  id: string; name: string; hasPhone: boolean; visits: number; lastVisit: number | null;
  topActivity: string | null; billed: number; due: number;
}
export interface CustomerDirectory { customers: CustomerSummary[]; orders: Order[]; total: number; distinctCustomers: number; unlinked: number }
export interface CustomerHistory { customer: CustomerSummary; orders: Order[]; total: number }
export interface CreateCustomer { id: string; name: string; phone: string; allowSharedPhone?: boolean }

export function isIdentified(name: string, phone: string) {
  return Boolean(phone || (name.trim() && name.trim().toLowerCase() !== "walk-in"));
}

export function customerMatches(name: string, phone: string, query: string) {
  const term = query.trim().replace(/\s+/g, " ").toLowerCase();
  const digits = term.replace(/[^0-9]/g, "");
  const number = term.startsWith("+91") || (digits.length === 12 && digits.startsWith("91")) ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return !term || name.trim().replace(/\s+/g, " ").toLowerCase().includes(term)
    || (Boolean(number) && /^[+\d().\s-]+$/.test(term) && phone.includes(number));
}

function visitCategories(order: Order) {
  const categories = new Map<string, number>();
  for (const session of order.sessions) {
    const machine = getMachine(session.machineId);
    if (machine) {
      const category = getActivity(machine.activityId).label;
      categories.set(category, Math.max(categories.get(category) ?? session.startsAt, session.startsAt));
    }
  }
  if (order.draft.extras.tokens.quantity) categories.set("Arcade", order.startedAt);
  return categories;
}

function lastVisit(orders: Order[]) {
  return orders.reduce<number | null>((latest, order) => latest === null || order.startedAt > latest ? order.startedAt : latest, null);
}

export function summarizeCustomer(customer: CustomerContact, orders: Order[]): CustomerSummary {
  const categories = new Map<string, { count: number; latest: number }>();
  let billed = 0;
  let due = 0;
  for (const order of orders) {
    billed += order.finalPaise;
    due += billAmounts(order).due;
    for (const [name, occurredAt] of visitCategories(order)) {
      const prior = categories.get(name);
      categories.set(name, { count: (prior?.count ?? 0) + 1, latest: Math.max(prior?.latest ?? occurredAt, occurredAt) });
    }
  }
  const ranked = Array.from(categories).sort(([a, first], [b, second]) => second.count - first.count || second.latest - first.latest || (a < b ? -1 : a > b ? 1 : 0));
  return { id: customer.id, name: customer.name, hasPhone: Boolean(customer.phone), lastVisit: lastVisit(orders), visits: orders.length, topActivity: ranked[0]?.[0] ?? null, billed, due };
}

const newest = (a: Order, b: Order) => b.startedAt - a.startedAt || b.number - a.number || a.id.localeCompare(b.id);
const newestCustomer = (a: { lastVisit: number | null; id: string }, b: { lastVisit: number | null; id: string }) =>
  (b.lastVisit ?? -Infinity) - (a.lastVisit ?? -Infinity) || a.id.localeCompare(b.id);
const pageSlice = <T>(items: T[], page: number) => items.slice(page * customerPageSize, (page + 1) * customerPageSize);
const privateVisit = (order: Order): Order => ({ ...order, hasCustomerPhone: Boolean(order.draft.phone), draft: { ...order.draft, phone: "" } });

function dated(orders: Order[], day?: string) {
  if (!day) return orders;
  const { start, end } = dayRange(day);
  return orders.filter(({ startedAt }) => startedAt >= start && startedAt < end);
}

export function localDirectory(customers: CustomerContact[], orders: Order[], query: string, page: number, day?: string): CustomerDirectory {
  if (day) {
    const matching = dated(orders, day).filter((order) =>
      isIdentified(order.draft.customerName, order.draft.phone) && customerMatches(order.draft.customerName, order.draft.phone, query),
    ).sort(newest);
    return { customers: [], orders: pageSlice(matching, page).map(privateVisit), total: matching.length,
      distinctCustomers: new Set(matching.flatMap(({ customerId }) => customerId ? [customerId] : [])).size,
      unlinked: matching.filter(({ customerId }) => !customerId).length };
  }
  const all = customers.filter((customer) => customerMatches(customer.name, customer.phone, query))
    .map((customer) => summarizeCustomer(customer, orders.filter(({ customerId }) => customerId === customer.id))).sort(newestCustomer);
  return { customers: pageSlice(all, page), orders: [], total: all.length, distinctCustomers: all.length, unlinked: 0 };
}

export function localHistory(customer: CustomerContact, orders: Order[], page: number, day?: string): CustomerHistory {
  const all = orders.filter(({ customerId }) => customerId === customer.id);
  const visits = dated(all, day).sort(newest);
  return { customer: summarizeCustomer(customer, all), orders: pageSlice(visits, page).map(privateVisit), total: visits.length };
}

export function localSuggestions(customers: CustomerContact[], orders: Order[], query: string, exact: string, exactOnly: boolean) {
  return customers.filter((customer) => exactOnly ? Boolean(exact && customer.phone === exact) : customerMatches(customer.name, customer.phone, query))
    .map(({ id, name, phone }): CustomerCandidate => ({ id, name, lastVisit: lastVisit(orders.filter(({ customerId }) => id === customerId)),
      maskedPhone: phone ? `•••• ${phone.slice(-4)}` : "", exactPhone: Boolean(exact && phone === exact) }))
    .sort((a, b) => Number(b.exactPhone) - Number(a.exactPhone) || newestCustomer(a, b)).slice(0, 5);
}

export function linkCustomerToDraft(draft: Draft, contact: CustomerContact): Draft {
  return { ...draft, customerId: contact.id, customerName: contact.name, phone: contact.phone, allowSharedPhone: false };
}
