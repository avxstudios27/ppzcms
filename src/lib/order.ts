import { getActivity, getMachine } from "./catalog.ts";
import { getBill, normalizePhone, packagePrice, sessionPrice, validAmount } from "./pricing.ts";
import { addFood, demoMenu } from "./food.ts";
import type { Draft, Order, Session } from "./counter-types.ts";

export class CounterError extends Error {}

export function occupiedMachines(orders: Order[], _at?: number) {
  void _at;
  return new Set(orders.flatMap(({ sessions }) =>
    sessions.filter(({ endedAt }) => endedAt == null).map(({ machineId }) => machineId),
  ));
}

export function createOrder(draft: Draft, existing: Order[], startedAt: number): Order {
  let food;
  try { food = addFood([], draft.food ?? [], demoMenu); }
  catch (error) { throw new CounterError((error as Error).message); }
  const bill = getBill(draft);
  const phone = normalizePhone(draft.phone);
  if (phone === null) throw new CounterError("Enter a valid 10-digit Indian mobile number.");
  if (!bill.complete) throw new CounterError("Add an item and set a duration and price for each selected machine.");
  if (!validAmount(bill.final) || bill.due < 0) {
    throw new CounterError("Correct the recorded payments before saving this bill.");
  }

  if (draft.override && (
    draft.override.originalPaise !== bill.calculated
    || draft.override.adjustmentPaise !== bill.final - bill.calculated
  )) {
    throw new CounterError("Review the agreed price against the updated bill.");
  }

  const paymentIds = new Set<string>();
  for (const payment of draft.payments) {
    if (paymentIds.has(payment.id) || !validAmount(payment.paise) || payment.paise === 0
      || (payment.method !== "Cash" && payment.method !== "UPI")) {
      throw new CounterError("Correct the invalid payment before saving.");
    }
    paymentIds.add(payment.id);
  }

  const occupied = occupiedMachines(existing, startedAt);
  const sessions: Session[] = [];
  const selected = new Set<string>();
  for (const selection of draft.selections) {
    const { quantity, paise } = selection.controllers;
    if (!Number.isSafeInteger(quantity) || quantity < 0 || !validAmount(paise)
      || (quantity === 0 && paise !== 0)
      || (quantity > 0 && (!getActivity(selection.activityId).controllerQuote || selection.machines.length === 0))) {
      throw new CounterError("Review the extra controller quantity and charge.");
    }
    for (const { machineId, time } of selection.machines) {
      const machine = getMachine(machineId);
      const paise = sessionPrice(selection.activityId, time);
      if (!machine || machine.activityId !== selection.activityId || !time || paise === null || selected.has(machineId)) {
        throw new CounterError("Review the machine selections and their durations.");
      }
      if (occupied.has(machineId)) {
        throw new CounterError(`${machine.label} is occupied. Remove it or choose another available machine.`);
      }

      selected.add(machineId);
      sessions.push({
        id: crypto.randomUUID(),
        orderId: draft.id,
        selectionId: selection.id,
        machineId,
        startsAt: startedAt,
        endedAt: null,
        createdAt: startedAt,
        updatedAt: startedAt,
        originalPaise: paise,
        originalMinutes: time.minutes,
        originalCalculatedPaise: packagePrice(selection.activityId, time.minutes),
        calculatedPaise: packagePrice(selection.activityId, time.minutes),
        tariff: { short: getActivity(selection.activityId).short, long: getActivity(selection.activityId).long },
        endsAt: startedAt + time.minutes * 60_000,
        time,
        paise,
      });
    }
  }

  return {
    id: draft.id,
    customerId: draft.customerId,
    version: 0,
    number: draft.number,
    draft: { ...draft, customerName: draft.customerName.trim() || "Walk-in", phone },
    tokenPaise: bill.tokens,
    legacyMaggiPaise: bill.maggi,
    calculatedPaise: bill.calculated,
    finalPaise: bill.final,
    balancePaise: bill.due,
    startedAt,
    sessions,
    food,
    payments: draft.payments.map((payment) => ({ ...payment, receivedAt: startedAt })),
  };
}
