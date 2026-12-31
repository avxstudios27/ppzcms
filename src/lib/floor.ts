import { getActivity, getMachine } from "./catalog.ts";
import type { FloorAction, Order, Session } from "./counter-types.ts";
import { CounterError } from "./order.ts";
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

export function applyFloorAction(order: Order, action: FloorAction, now: number): Order {
  let sessions = order.sessions;
  let payments = order.payments;
  let draft = order.draft;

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
    case "end": {
      const ids = new Set(action.ids);
      if (!ids.size || [...ids].some((id) => !sessions.some((session) => session.id === id && activeSession(session)))) {
        throw new CounterError("One of these sessions has already ended. Review the current bill.");
      }
      sessions = sessions.map((session) => ids.has(session.id) ? { ...session, endedAt: now, updatedAt: now } : session);
      break;
    }
    case "payment":
    case "payments": {
      const received = action.kind === "payment" ? [action.payment] : action.payments;
      if (action.kind === "payments" && (received.length !== 2 || new Set(received.map(({ method }) => method)).size !== 2)) {
        throw new CounterError("Split payments require one Cash amount and one UPI amount.");
      }
      const paymentIds = new Set(payments.map(({ id }) => id));
      for (const payment of received) {
        if (paymentIds.has(payment.id)) throw new CounterError("This payment was already recorded.");
        if ((payment.method !== "Cash" && payment.method !== "UPI") || !validAmount(payment.paise) || payment.paise === 0) {
          throw new CounterError("Enter a positive Cash or UPI payment.");
        }
        paymentIds.add(payment.id);
      }
      payments = [...payments, ...received.map((payment) => ({ ...payment, receivedAt: now }))];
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
  const calculatedPaise = sessions.reduce((sum, session) => sum + session.paise, maggi + tokens + controllers);
  const finalPaise = calculatedPaise + (draft.override?.adjustmentPaise ?? 0);
  const balancePaise = finalPaise - payments.reduce((sum, payment) => sum + payment.paise, 0);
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
          ...choice, time: sessions.find(({ machineId }) => machineId === choice.machineId)?.time ?? choice.time,
        })),
      })),
    },
    payments,
    sessions,
    calculatedPaise,
    finalPaise,
    balancePaise,
  };
}

export const indiaTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
