import { registerDateLabel, shiftDay } from "../register-date.ts";

export interface Period { from: string; to: string; label: string; month?: boolean }
export interface NamedMoney { name: string; paise: number }
export interface ChartPoint extends NamedMoney { starts: string; ends: string }
export interface AuditRow {
  id: number; at: string; action: string; actor: string; reference: string | null; reason: string | null;
  before_value: Record<string, unknown> | null; after_value: Record<string, unknown> | null;
}
export interface Totals {
  bills: number; billed: number; due: number; due_count: number; active: number;
  cash: number; upi: number; collected: number; gross: number; refunded: number; older: number;
  cash_gross: number; cash_refunded: number; upi_gross: number; upi_refunded: number;
  food_sales: number; food_cost: number; food_profit: number; units: number; unknown_units: number;
  profit: number; expenses: number; drawer_expenses: number; drawer_additions: number; drawer_withdrawals: number;
}
export interface Overview extends Totals {
  chart: ChartPoint[]; categories: NamedMoney[]; activity: AuditRow[]; closed: boolean; asOf: string;
  previous: number | null; previousFrom: string; previousTo: string; previousCutoff: string;
}
export interface Expense {
  id: string; day: string; category: string; source: string; paise: number; description: string; version: number; voided: boolean;
}
export interface ClosingSnapshot extends Totals {
  cash_variance: number; upi_variance: number; expected_cash: number;
  outstanding: { id: string; number: number; due: number }[];
}
export interface Closing { day: string; counted: number; opening: number; upi_confirmed: number; reason: string; snapshot: ClosingSnapshot; saved_at: string }
export interface CloseReview { current: Totals; saved: Closing | null; revision: number; unresolved: number }
export type OwnerRead = <T>(view: string, options?: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;
export type OwnerWrite = <T>(id: string, action: string, options: Record<string, unknown>) => Promise<T>;

export const expenseCategories = ["Rent", "Salary", "Utilities", "Internet", "Maintenance", "Supplies", "Other", "Food procurement", "Drawer addition", "Drawer withdrawal"];
export const sources = ["Cash drawer", "UPI", "Bank", "Owner paid"];

export function periods(today: string): Period[] {
  const start = `${today.slice(0, 7)}-01`;
  const last = shiftDay(start, -1);
  const yesterday = shiftDay(today, -1);
  return [
    { from: today, to: today, label: "Today" },
    { from: yesterday, to: yesterday, label: "Yesterday" },
    { from: shiftDay(today, -6), to: today, label: "Last 7 days" },
    { from: start, to: today, label: "This month", month: true },
    { from: `${last.slice(0, 7)}-01`, to: last, label: "Last month", month: true },
  ];
}

export function datePeriod(from: string, to: string): Period {
  return { from, to, label: from === to ? registerDateLabel(from) : `${from} – ${to}` };
}

export function monthPeriod(month: string, today: string): Period {
  const from = `${month}-01`;
  const date = new Date(`${from}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const to = shiftDay(date.toISOString().slice(0, 10), -1);
  return { from, to: to < today ? to : today, month: true, label: new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(from)) };
}

export const inr = (paise: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2,
}).format(paise / 100);

export function csvText(rows: (string | number | null)[][]) {
  return "\uFEFF" + rows.map((row) => row.map((value) => {
    if (typeof value === "number") return String(value);
    const text = value ?? "";
    return '"' + (/^\s*[=+\-@\t\r\n]/u.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
}

export function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const url = URL.createObjectURL(new Blob([csvText(rows)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
