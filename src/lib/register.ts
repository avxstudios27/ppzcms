import { getActivity, getMachine } from "./catalog.ts";
import type { FloorCommand, Order, PaymentMethod, RecordedPayment } from "./counter-types.ts";
import { foodLines } from "./food.ts";
import { dayRange, registerTime } from "./register-date.ts";

export interface CollectionAttempt {
  command: FloorCommand;
  payments: RecordedPayment[];
  key: string;
}

export interface RegisterReceipt {
  id: string;
  orderId: string;
  number: number;
  method: PaymentMethod;
  paise: number;
  receivedAt: number;
  refund: boolean;
  reason?: string;
}

export interface RegisterDay {
  orders: Order[];
  earlierReceipts: RegisterReceipt[];
  canExport: boolean;
}

export type RegisterStatus = "Paid" | "Partial" | "Unpaid" | "Credit";
export type RegisterFilter = "All bills" | "Paid" | "Partial" | "Unpaid";

export function orderReceipts(order: Order): RegisterReceipt[] {
  const base = { orderId: order.id, number: order.number };
  const payments = order.payments.map((payment) => ({
    ...base, id: payment.id, method: payment.method, paise: payment.paise,
    receivedAt: payment.receivedAt ?? order.startedAt, refund: false,
  }));
  const refunds = (order.refunds ?? []).map((refund) => ({
    ...base, id: refund.id, method: payments.find(({ id }) => id === refund.paymentId)!.method,
    paise: -refund.paise, receivedAt: refund.receivedAt, refund: true, reason: refund.reason,
  }));
  return [...payments, ...refunds].sort((a, b) => a.receivedAt - b.receivedAt || a.id.localeCompare(b.id));
}

export function billAmounts(order: Order, receipts = orderReceipts(order)) {
  const received = receipts.reduce((sum, receipt) => sum + receipt.paise, 0);
  const balance = order.finalPaise - received;
  return { received, due: Math.max(0, balance), credit: Math.max(0, -balance) };
}

function orderItems(order: Order) {
  const quantities = new Map<string, number>();
  const add = (name: string, quantity: number) => quantities.set(name, (quantities.get(name) ?? 0) + quantity);
  for (const session of order.sessions) {
    const machine = getMachine(session.machineId);
    add(machine ? getActivity(machine.activityId).label : session.machineId, 1);
  }
  for (const line of foodLines(order)) add(line.name, line.quantity);
  const controllers = order.draft.selections.reduce((sum, { controllers }) => sum + controllers.quantity, 0);
  if (controllers) add("Extra controllers", controllers);
  const labels = Array.from(quantities, ([name, quantity]) => `${name} × ${quantity}`);
  const coins = order.draft.extras.tokens.quantity;
  return coins ? [...labels, `Arcade · ${coins} coins`] : labels;
}

export function registerRows(orders: Order[]) {
  return [...orders].sort((a, b) => a.startedAt - b.startedAt || a.number - b.number || a.id.localeCompare(b.id)).map((order, index) => {
    const receipts = orderReceipts(order);
    const amounts = billAmounts(order, receipts);
    const methods = new Set(order.payments.map(({ method }) => method));
    const status: RegisterStatus = amounts.credit ? "Credit" : !amounts.due ? "Paid" : amounts.received > 0 ? "Partial" : "Unpaid";
    return {
      order, serial: index + 1, items: orderItems(order),
      name: order.draft.customerName.trim() || "Walk-in",
      method: methods.size > 1 ? "Split" : methods.values().next().value ?? "—",
      status, ...amounts, receipts,
    };
  }).reverse();
}

export type RegisterRow = ReturnType<typeof registerRows>[number];

export function selectRegisterRows(rows: RegisterRow[], filter: RegisterFilter, query: string) {
  const term = query.normalize("NFKC").toLocaleLowerCase("en-IN").trim();
  const digits = term.replace(/[()+.\s-]/g, "");
  const localPhone = term.startsWith("+91") || (digits.length === 12 && digits.startsWith("91"))
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  const bill = term.replace(/^(?:bill\s*)?#?\s*/, "");
  return rows.filter((row) => {
    if (filter !== "All bills" && row.status !== filter) return false;
    return !term || row.name.toLocaleLowerCase("en-IN").includes(term)
      || row.items.some((item) => item.toLocaleLowerCase("en-IN").includes(term))
      || (/^\d+$/.test(bill) && String(row.order.number).includes(bill))
      || (/^\d+$/.test(localPhone) && row.order.draft.phone.includes(localPhone));
  });
}

export function registerSummary(day: string, rows: RegisterRow[], earlierReceipts: RegisterReceipt[]) {
  const { start, end } = dayRange(day);
  const summary = { billed: 0, outstanding: 0, Cash: 0, UPI: 0 };
  for (const row of rows) {
    summary.billed += row.order.finalPaise;
    summary.outstanding += row.due;
  }
  const receipts = [...rows.flatMap((row) => row.receipts), ...earlierReceipts];
  for (const receipt of receipts) {
    if (receipt.receivedAt >= start && receipt.receivedAt < end) summary[receipt.method] += receipt.paise;
  }
  if (Object.values(summary).some((value) => !Number.isSafeInteger(value))) throw new Error("This day exceeds the supported register total.");
  return summary;
}

export function localRegisterDay(orders: Order[], day: string): RegisterDay {
  const { start, end } = dayRange(day);
  return {
    orders: orders.filter(({ startedAt }) => startedAt >= start && startedAt < end),
    earlierReceipts: orders.filter(({ startedAt }) => startedAt < start).flatMap(orderReceipts)
      .filter(({ receivedAt }) => receivedAt >= start && receivedAt < end)
      .sort((a, b) => b.receivedAt - a.receivedAt || b.id.localeCompare(a.id)),
    canExport: true,
  };
}

function csvCell(value: string | number) {
  const text = String(value);
  const formula = typeof value === "string" && /^[\s\uFEFF\u200B]*[=+\-@\t\r\n]/u.test(text.normalize("NFKC"));
  return `"${(formula ? "'" + text : text).replaceAll('"', '""')}"`;
}

export function registerCsv(day: string, rows: RegisterRow[]) {
  const header = ["Date", "S. No.", "Bill", "Customer", "Items", "Time (IST)", "Method", "Bill total (₹)", "Received (₹)", "Outstanding (₹)", "Status"];
  const data = rows.map((row) => [
    day, row.serial, `#${row.order.number}`, row.name, row.items.join(", "), registerTime(row.order.startedAt), row.method,
    row.order.finalPaise / 100, row.received / 100, row.due / 100, row.status,
  ]);
  return "\uFEFF" + [header, ...data].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
