import { getActivity, getMachine } from "./catalog.ts";
import type { FloorAction, Order, Session } from "./counter-types.ts";
import { addFood, demoMenu, validFoodQuantity } from "./food.ts";
import { CounterError, createOrder, occupiedMachines } from "./order.ts";
import { agreePrice, MAGGI_PAISE, tariffPrice, tokensPrice, validAmount, validMinutes } from "./pricing.ts";

export const FIVE_MINUTES = 300_000;
export const ONE_MINUTE = 60_000;
export const activeSession = (session: Session) => session.endedAt == null;

export function floorStatus(session: Session | undefined, now: number) {
  if (!session || !activeSession(session)) return "available";
  const remaining = session.endsAt - now;
  if (remaining <= 0) return "expired";
  return remaining <= FIVE_MINUTES ? "ending" : "playing";
}

export function timeLeft(endsAt: number, now: number) {
  const seconds = Math.ceil(Math.max(0, endsAt - now) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

export function sessionProgress(session: Session, now: number) {
  const allocated = session.time.minutes * 60_000;
  return Math.max(0, Math.min(1, 1 - (session.endsAt - now) / allocated));
}

export function machineName(machineId: string) {
  const label = { "racing-01": "Racing simulator", "pool-01": "Pool table", "air-hockey-01": "Air hockey" };
  return label[machineId as keyof typeof label] ?? getMachine(machineId)?.label ?? machineId;
}

export function extendSession(session: Session, minutes: number, now: number, paise?: number, reason?: string): Session {
  const machine = getMachine(session.machineId);
  const total = session.time.minutes + minutes;
  if (!machine || !activeSession(session) || !validMinutes(minutes) || !validMinutes(total)) {
    throw new CounterError("Choose an active machine and enter whole extension minutes.");
  }
  const tariff = session.tariff ?? getActivity(machine.activityId);
  const calculated = tariffPrice(tariff, total);
  if ((session.time.manual || calculated === null || paise !== undefined) && (
    paise === undefined || !validAmount(paise) || !reason?.trim()
  )) throw new CounterError("Confirm the revised machine price and its reason.");
  const manual = paise === undefined ? undefined : { paise, reason: reason!.trim() };
  return {
    ...session,
    tariff,
    originalPaise: session.originalPaise ?? session.paise,
    originalMinutes: session.originalMinutes ?? session.time.minutes,
    originalCalculatedPaise: session.originalCalculatedPaise === undefined ? tariffPrice(tariff, session.time.minutes) : session.originalCalculatedPaise,
    calculatedPaise: calculated,
    paise: manual?.paise ?? calculated!,
    time: { minutes: total, ...(manual ? { manual } : {}) },
    endsAt: Math.max(now, session.endsAt) + minutes * 60_000,
    updatedAt: now,
  };
}

export function applyFloorAction(order: Order, action: FloorAction, now: number, existing = [order]): Order {
  let sessions = order.sessions;
  let payments = order.payments;
  let draft = order.draft;
  let food = order.food ?? [];
  let refunds = order.refunds ?? [];
  const paid = () => payments.reduce((sum, payment) => sum + payment.paise, 0) - refunds.reduce((sum, refund) => sum + refund.paise, 0);

  function end(ids: string[]) {
    const selected = new Set(ids);
    if (!ids.length || selected.size !== ids.length || ids.some((id) => !sessions.some((session) => session.id === id && activeSession(session)))) {
      throw new CounterError("One of these sessions has already ended. Review the current bill.");
    }
    sessions = sessions.map((session) => selected.has(session.id) ? { ...session, endedAt: now, updatedAt: now } : session);
  }

  function collect(received: typeof payments) {
    if (received.length > 2 || new Set(received.map(({ method }) => method)).size !== received.length) {
      throw new CounterError("Split payments require one Cash amount and one UPI amount.");
    }
    const ids = new Set(payments.map(({ id }) => id));
    for (const payment of received) {
      if (ids.has(payment.id) || !["Cash", "UPI"].includes(payment.method) || !validAmount(payment.paise) || payment.paise === 0) {
        throw new CounterError("Enter a positive Cash or UPI payment that has not been recorded.");
      }
      ids.add(payment.id);
    }
    payments = [...payments, ...received.map((payment) => ({ ...payment, receivedAt: now }))];
  }

  switch (action.kind) {
    case "extend": {
      const byId = new Map(action.sessions.map((session) => [session.id, session]));
      if (!byId.size || byId.size !== action.sessions.length || [...byId.keys()].some((id) => !sessions.some((session) => session.id === id))) {
        throw new CounterError("Choose the machines to extend.");
      }
      if (draft.override && !action.confirmAdjustment) throw new CounterError("Confirm the existing bill adjustment.");
      sessions = sessions.map((session) => {
        const selected = byId.get(session.id);
        return selected ? extendSession(session, selected.minutes, now, selected.paise, selected.reason) : session;
      });
      break;
    }
    case "end":
      end(action.ids);
      break;
    case "finish":
      collect(action.payments);
      if (order.finalPaise > paid() && !action.collectLater) throw new CounterError("Collect the full balance or confirm collection later.");
      end(action.ids);
      break;
    case "payment":
      collect([action.payment]);
      break;
    case "payments":
      if (action.payments.length !== 2) throw new CounterError("Split payments require one Cash amount and one UPI amount.");
      collect(action.payments);
      break;
    case "food":
      try { food = addFood(food, action.picks, demoMenu); }
      catch (error) { throw new CounterError((error as Error).message); }
      if (action.tokens) {
        const old = draft.extras.tokens;
        const added = tokensPrice(action.tokens.quantity, action.tokens.customPaise);
        if (!action.tokens.quantity || added === null) throw new CounterError("Review the coin quantity and price.");
        draft = { ...draft, extras: { ...draft.extras, tokens: {
          quantity: old.quantity + action.tokens.quantity,
          customPaise: (tokensPrice(old.quantity, old.customPaise) ?? 0) + added,
        } } };
      }
      break;
    case "foodQuantity": {
      const legacy = action.lineId === "legacy-maggi";
      const line = food.find(({ id }) => id === action.lineId);
      const old = legacy ? draft.extras.maggi : line?.quantity ?? 0;
      if (!old || !validFoodQuantity(action.quantity) || (action.quantity < old && !action.reason.trim())) {
        throw new CounterError("Review the food quantity and give a reason for removing an item.");
      }
      if (legacy) draft = { ...draft, extras: { ...draft.extras, maggi: action.quantity } };
      else food = food.map((entry) => entry.id === action.lineId ? { ...entry, quantity: action.quantity } : entry);
      break;
    }
    case "game": {
      if (action.replaceId) end([action.replaceId]);
      const others = existing.filter(({ id }) => id !== order.id);
      const add = { ...draft, selections: [action.selection], extras: { maggi: 0, tokens: { quantity: 0 } }, food: [], payments: [], override: null };
      if (action.selection.machines.some(({ machineId }) => occupiedMachines([...others, { ...order, sessions }]).has(machineId))) {
        throw new CounterError("This machine is already occupied. Choose an available machine.");
      }
      const created = createOrder(add, [], now);
      sessions = [...sessions, ...created.sessions];
      draft = { ...draft, selections: [...draft.selections, action.selection] };
      break;
    }
    case "price":
      if (!validAmount(action.finalPaise) || !action.reason.trim()) throw new CounterError("Enter the agreed total and a reason.");
      draft = { ...draft, override: agreePrice(order.calculatedPaise, action.finalPaise) };
      break;
    case "refund": {
      const payment = payments.find(({ id }) => id === action.paymentId);
      const past = refunds.filter(({ paymentId }) => paymentId === action.paymentId).reduce((sum, item) => sum + item.paise, 0);
      if (!payment || !action.reason.trim() || !validAmount(action.paise) || !action.paise || action.paise + past > payment.paise) {
        throw new CounterError("Enter a refund within the amount still refundable and provide a reason.");
      }
      refunds = [...refunds, { ...action, id: crypto.randomUUID(), receivedAt: now }];
      break;
    }
    case "extras":
      draft = { ...draft, extras: action.extras };
      break;
  }

  const tokens = tokensPrice(draft.extras.tokens.quantity, draft.extras.tokens.customPaise);
  const maggi = draft.extras.maggi * MAGGI_PAISE;
  if (tokens === null || !validAmount(maggi)) throw new CounterError("Review the quantity and price of food and coins.");
  const controllers = draft.selections.reduce((sum, selection) => sum + selection.controllers.paise, 0);
  const calculatedPaise = sessions.reduce((sum, session) => sum + session.paise, maggi + tokens + controllers + food.reduce((sum, line) => sum + line.quantity * line.unitPaise, 0));
  const finalPaise = calculatedPaise + (draft.override?.adjustmentPaise ?? 0);
  const balancePaise = finalPaise - paid();
  if (!validAmount(calculatedPaise) || !validAmount(finalPaise) || balancePaise < 0) {
    throw new CounterError("The revised bill must cover the payments already received.");
  }

  return {
    ...order,
    version: (order.version ?? 0) + 1,
    draft: {
      ...draft,
      override: draft.override ? agreePrice(calculatedPaise, finalPaise) : null,
      selections: draft.selections.map((selection) => ({
        ...selection,
        machines: selection.machines.map((choice) => ({
          ...choice, time: sessions.find(({ machineId, selectionId }) => machineId === choice.machineId && (!selectionId || selectionId === selection.id))?.time ?? choice.time,
        })),
      })),
    },
    payments,
    sessions,
    food,
    refunds,
    calculatedPaise,
    finalPaise,
    balancePaise,
    tokenPaise: tokens,
    legacyMaggiPaise: maggi,
  };
}

export const indiaTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
