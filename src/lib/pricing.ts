import { getActivity } from "./catalog.ts";
import type { ActivityId, ActivitySelection, Draft, PriceOverride, Tariff, TimeChoice } from "./counter-types.ts";

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const MAGGI_PAISE = 5_000;
export const TOKEN_PACK_PAISE = 1_000;
export const MAX_AMOUNT = 99_999_999_999_999;
export const MAX_MINUTES = 999_999;

export const money = (paise: number) => `₹${rupees.format(paise / 100)}`;
export const amountInput = (paise: number) => String(paise / 100);

export function validAmount(paise: number) {
  return Number.isSafeInteger(paise) && paise >= 0 && paise <= MAX_AMOUNT;
}

export function parseAmount(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(trimmed)) return null;

  const [whole, fraction = ""] = trimmed.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return validAmount(paise) ? paise : null;
}

export function validMinutes(minutes: number) {
  return Number.isSafeInteger(minutes) && minutes > 0 && minutes <= MAX_MINUTES;
}

export function packagePrice(activityId: ActivityId, minutes: number): number | null {
  return tariffPrice(getActivity(activityId), minutes);
}

export function tariffPrice({ short, long }: Tariff, minutes: number): number | null {
  if (!validMinutes(minutes)) return null;

  const remainder = minutes % long.minutes;
  if (remainder !== 0 && remainder !== short.minutes) return null;

  return Math.floor(minutes / long.minutes) * long.paise + (remainder ? short.paise : 0);
}

export function sessionPrice(activityId: ActivityId, time: TimeChoice | null): number | null {
  if (!time || !validMinutes(time.minutes)) return null;
  if (!time.manual) return packagePrice(activityId, time.minutes);

  return validAmount(time.manual.paise) && time.manual.reason.trim() ? time.manual.paise : null;
}

export function tokensPrice(quantity: number, customPaise?: number): number | null {
  if (!Number.isSafeInteger(quantity) || quantity < 0) return null;
  if (quantity === 0) return 0;
  if (customPaise !== undefined) return validAmount(customPaise) ? customPaise : null;
  if (quantity % 3 !== 0) return null;

  const paise = quantity / 3 * TOKEN_PACK_PAISE;
  return validAmount(paise) ? paise : null;
}

export function selectionPrice(selection: ActivitySelection) {
  return selection.machines.reduce(
    (sum, { time }) => sum + (sessionPrice(selection.activityId, time) ?? 0),
    selection.controllers.paise,
  );
}

export function quoteSelection(selection: ActivitySelection) {
  return {
    ...selection,
    machines: selection.machines.map((machine) => ({
      ...machine, expectedPaise: sessionPrice(selection.activityId, machine.time),
    })),
  };
}

export function getBill(draft: Draft) {
  const hasItems = draft.selections.some(({ machines }) => machines.length > 0)
    || draft.extras.maggi > 0 || draft.extras.tokens.quantity > 0 || Boolean(draft.food?.length);
  const tokens = tokensPrice(draft.extras.tokens.quantity, draft.extras.tokens.customPaise);
  const maggi = draft.extras.maggi * MAGGI_PAISE;
  const food = (draft.food ?? []).reduce((total, line) => total + line.quantity * line.unitPaise, 0);
  const calculated = draft.selections.reduce((total, line) => total + selectionPrice(line), maggi + food + (tokens ?? 0));
  const final = draft.override?.finalPaise ?? calculated;
  const paid = draft.payments.reduce((total, payment) => total + payment.paise, 0);
  const complete = hasItems && tokens !== null && validAmount(maggi) && validAmount(calculated)
    && draft.selections.every((selection) => selection.machines.every(({ time }) => sessionPrice(selection.activityId, time) !== null));

  return { calculated, final, paid, due: final - paid, hasItems, complete, maggi, food, tokens: tokens ?? 0 };
}

export function agreePrice(originalPaise: number, finalPaise: number): PriceOverride {
  return { originalPaise, finalPaise, adjustmentPaise: finalPaise - originalPaise };
}

export function durationLabel(minutes: number) {
  if (minutes === 60) return "1 hour";
  if (minutes >= 60 && minutes % 30 === 0) return `${minutes / 60} hours`;
  return `${minutes} min`;
}

export function normalizePhone(input: string): string | null {
  if (!input.trim()) return "";
  const compact = input.replace(/[\s().-]/g, "");
  const local = compact.replace(/^\+91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(local) ? local : null;
}
