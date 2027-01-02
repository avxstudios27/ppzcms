"use client";

import { useRef, useState, type ReactNode } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Charges } from "@/features/live-floor/manage-drawer";
import { PaymentFields } from "@/features/live-floor/drawer-controls";
import { getActivity } from "@/lib/catalog";
import type { CollectionAttempt } from "@/lib/register";
import { billAmounts, orderReceipts } from "@/lib/register";
import { mapOrder, type OrderRow } from "@/lib/supabase/counter";
import { downloadCsv, expenseCategories, inr, type AuditRow, type Expense, type NamedMoney, type Overview, type OwnerRead, type OwnerWrite, type Period } from "@/lib/owner/report";
import { registerDateLabel, registerDay, registerTime } from "@/lib/register-date";
import { DataState, Metric, MoneyRows, Pager, ReportTable, useOwnerData } from "./owner-controls";
import type { Menu, Product, Rate } from "./owner-forms";
import { describeEvent } from "./owner-overview";

type Cell = string | number | null;
type Row = Record<string, Cell>;
export interface ListProps {
  read: OwnerRead; period: Period; revision: number; refresh: () => void;
}

export const dateCell = (value: string) => registerDateLabel(value.length === 10 ? value : registerDay(Date.parse(value)));
const timestamp = (at: string) => `${dateCell(at)} · ${registerTime(Date.parse(at))}`;
const actions = ["Payment", "Refund", "Price edit", "Item removed", "Extension", "Expense", "Expense void", "Menu update", "Rate update", "Food cost correction", "Day closed", "Food added", "Game added", "Session ended"];
const money = (key: string) => ({ key, money: true });
const fields: Record<string, [string, string | { key: string; money: true } | { key: string; money: boolean } ][]> = {
  sales: [["Bill", "number"], ["Customer", "name"], ["Date", "created_at"], ["Billed", money("final_paise")], ["Paid", money("paid")], ["Amount left", money("balance_paise")]],
  due: [["Bill", "number"], ["Customer", "name"], ["Date", "created_at"], ["Activities", "activities"], ["Billed", money("final_paise")], ["Paid", money("paid")], ["Amount left", money("balance_paise")]],
  collections: [["Receipt date", "at"], ["Bill", "number"], ["Customer", "name"], ["Method", "method"], ["Event", "event"], ["Net amount", money("paise")]],
  stations: [["Station", "name"], ["Billed", money("paise")], ["Sessions", "sessions"], ["Played minutes", "minutes"]],
  customers: [["Customer", "name"], ["Billed", money("billed")], ["Paid", money("paid")], ["Due", money("due")], ["Bills", "bills"]],
  food: [["Menu item", "name"], ["Units", "units"], ["Unit cost", money("unit_cost")], ["Sell price", money("price")], ["Total cost", money("cost")], ["Sales", money("sales")], ["Gross profit", money("profit")]],
  foodBills: [["Bill", "number"], ["Date", "created_at"], ["Units", "units"], ["Sell price", money("price")], ["Unit cost", money("unit_cost")], ["Net sales", money("paise")]],
  expenses: [["Date", "day"], ["Category", "category"], ["Description", "description"], ["Paid from", "source"], ["Amount", money("paise")]],
  activity: [["Time", "at"], ["Activity", "action"], ["Details", "details"], ["Recorded by", "actor"], ["Reference", "reference"]],
  closings: [["Day", "day"], ["Saved at", "saved_at"], ["Cash counted", money("counted")], ["UPI confirmed", money("upi_confirmed")]],
};

function valueOf(row: Row, key: string) {
  const value = row[key];
  if (key === "paid" && value === undefined) return Number(row.final_paise) - Number(row.balance_paise);
  if (key === "event") return row.refund ? "Refund" : row.older ? "Payment · older bill" : "Payment";
  if (key === "details") return describeEvent(row as unknown as AuditRow);
  if (key === "reference" && typeof value === "string" && value.length === 36) return row.number ? `#${row.number}` : "View record";
  if (value !== null && value !== undefined && ["day", "at", "saved_at", "created_at"].includes(key)) return String(value).length === 10 ? dateCell(String(value)) : timestamp(String(value));
  if (key === "number" && value != null) return `#${value}`;
  return value ?? null;
}

export function useOwnerExport(read: OwnerRead) {
  const [state, setState] = useState({ busy: false, error: "" });
  const running = useRef(false);

  async function save(view: string, period: Period, options: Record<string, unknown> = {}) {
    if (running.current) return;
    running.current = true;
    setState({ busy: true, error: "" });
    try {
      const columns = fields[view];
      if (!columns) return;
      const data = await read<Row[]>(view, { from: period.from, to: period.to, ...options, export: true });
      downloadCsv(`ppz-${view}-${period.from}-${period.to}.csv`, [columns.map(([label]) => label),
        ...data.map((entry) => columns.map(([, field]) => {
          if (field === "reference") return entry.number ? `#${entry.number}` : entry.reference ?? null;
          const value = valueOf(entry, typeof field === "string" ? field : field.key);
          return typeof field !== "string" && typeof value === "number" ? value / 100 : value;
        }))]);
    } catch (error) {
      setState({ busy: false, error: error instanceof Error ? error.message : "Export failed." });
      return;
    } finally {
      running.current = false;
    }
    setState({ busy: false, error: "" });
  }
  return { ...state, save };
}

export function OwnerList({ read, period, revision, refresh, view, fixedFilter, queryOptions, choose, onCorrect, exportable = true }: ListProps & {
  view: string; fixedFilter?: string; queryOptions?: Record<string, unknown>; choose?: (row: Row) => void; onCorrect?: (row: Row) => void; exportable?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(fixedFilter ?? "");
  const [page, setPage] = useState(0);
  const exporting = useOwnerExport(read);
  const options = { from: period.from, to: period.to, page, filter: fixedFilter ?? filter, search, ...queryOptions };
  const result = useOwnerData<Row[]>(read, view, options, revision);
  const columns = onCorrect ? [...fields[view], ["Cost correction", "correction"] as const] : fields[view] ?? [];
  const rows = result?.data;
  const filters = view === "expenses" ? expenseCategories : view === "activity" ? actions : view === "collections" ? ["Cash", "UPI"] : view === "due" && !fixedFilter ? ["all"] : [];
  const searchable = ["sales", "customers", "due", "expenses", "collections"].includes(view);
  const linkKey = ["sales", "due", "foodBills", "collections"].includes(view) ? "number" : view === "expenses" ? "description" : view === "activity" ? "reference" : view === "closings" ? "day" : "name";

  function cell(entry: Row, field: string | { key: string; money: boolean }): ReactNode {
    const key = typeof field === "string" ? field : field.key;
    const value = valueOf(entry, key);
    if (key === "correction") return entry.unit_cost === null && entry.key === "item:maggi"
      ? <button className="owner-link" type="button" onClick={() => onCorrect?.(entry)}>Correct missing cost</button> : null;
    if (typeof field !== "string" && typeof value === "number") {
      if (key === "profit" && Number(entry.unknown) > 0) return <span className="owner-amber">{inr(value)} · incomplete</span>;
      return <strong className={key === "profit" ? value < 0 ? "owner-amber" : "owner-green" : ""}>{inr(value)}</strong>;
    }
    if (choose && key === linkKey && (entry.reference || view !== "activity")) {
      return <button className="owner-link" type="button" onClick={() => choose(entry)}>{value || (view === "expenses" ? "Edit expense" : "View")}</button>;
    }
    if (view === "food" && value === null && ["price", "unit_cost"].includes(key)) return key === "unit_cost" && Number(entry.unknown) > 0 ? "Unknown or mixed" : "Varies";
    if (view === "activity" && key === "details" && (entry.before_value || entry.after_value)) return <details><summary>{value || "View changes"}</summary><AuditValues row={entry as unknown as AuditRow} /></details>;
    return value ?? "—";
  }

  return <div className={`owner-list owner-list-${view}`}>
    {(searchable || filters.length > 0 || exportable) && <div className="owner-list-tools">
      {searchable && <input aria-label="Search records" placeholder={view === "expenses" ? "Search expenses" : "Search by name or bill"} className="control" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />}
      {filters.length > 0 && <select aria-label={view === "expenses" ? "Expense category" : "Report filter"} className="control" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }}>
        <option value="">{view === "due" ? "Bills in this period" : view === "expenses" ? "All categories" : view === "collections" ? "All methods" : "All events"}</option>
        {filters.map((entry) => <option value={entry} key={entry}>{entry === "all" ? "All open balances" : entry}</option>)}
      </select>}
      {exportable && <button type="button" className="outline-button owner-export-local" disabled={exporting.busy || !rows?.length} onClick={() => void exporting.save(view, period, options)}><Artwork name="export" size={16} /> Export CSV</button>}
    </div>}
    {exporting.error && <p className="error-banner" role="alert">{exporting.error}</p>}
    <DataState error={result?.error} retry={refresh}>
      {rows && <ReportTable label={view} columns={columns.map(([label]) => label)} rows={rows.slice(0, 25).map((entry) => columns.map(([, field]) => cell(entry, field)))} />}
    </DataState>
    {(page > 0 || (rows?.length ?? 0) > 25) && <Pager page={page} more={(rows?.length ?? 0) > 25} change={setPage} />}
  </div>;
}

function AuditValues({ row }: { row: AuditRow }) {
  const keys = [...new Set([...Object.keys(row.before_value ?? {}), ...Object.keys(row.after_value ?? {})])]
    .filter((field) => !["id", "actor", "version", "voided"].includes(field));
  const format = (key: string, value: unknown) => value == null ? "—" : typeof value === "number" && key.includes("paise") ? inr(value) : String(value);
  return <MoneyRows rows={keys.map((key) => [key.replaceAll("_", " "), `${format(key, row.before_value?.[key])} → ${format(key, row.after_value?.[key])}`])} />;
}

export function FoodTab({ data, list, openFood, openMenu }: { data: Overview; list: ListProps; openFood: (id: string) => void; openMenu: () => void }) {
  const ranking = useOwnerData<{ name: string; profit: number; units: number; unknown: number }[]>(list.read, "foodRanks", { ...list.period }, list.revision)?.data;
  const margin = data.food_sales > 0 && data.unknown_units === 0 ? `${(data.food_profit / data.food_sales * 100).toFixed(1)}% of food sales` : "Recorded costs";
  return <>
    <div className="owner-metrics owner-food-metrics">
      <Metric label="Food gross profit" value={data.food_profit} note={margin} colour="owner-blue" />
      <Metric label="Food sales" value={data.food_sales} note="After adjustments" />
      <Metric label="Food cost" value={data.food_cost} note={data.unknown_units ? `${data.unknown_units} units with unknown cost` : "Cost of items sold"} />
      <section className="panel owner-metric"><span>Units sold</span><strong>{data.units}</strong><small>Food and drinks</small></section>
    </div>
    <div className="owner-food-mobile-totals panel"><MoneyRows rows={[["Food sales", inr(data.food_sales)], ["Food cost", inr(data.food_cost)]]} /></div>
    {data.unknown_units > 0 && <p className="owner-warning">Gross profit is incomplete. Open an item to review missing historical costs.</p>}
    <div className="owner-section-heading"><h2><span className="owner-desktop">Item performance</span><span className="owner-phone">{data.units} units sold</span></h2><button type="button" className="owner-link" onClick={openMenu}>Manage menu ›</button></div>
    <OwnerList {...list} view="food" choose={(row) => openFood(String(row.id))} />
    {ranking?.length ? <p className="owner-info">{ranking[0].unknown ? "Some costs are unknown. " : ""}Highest recorded gross profit · {ranking[0].name} ({inr(ranking[0].profit)}). Most units · {ranking[1]?.name ?? ranking[0].name} ({ranking[1]?.units ?? ranking[0].units}).</p> : null}
  </>;
}

export function ExpenseTab({ data, list, edit }: { data: Overview; list: ListProps; edit: (id: string) => void }) {
  const summary = useOwnerData<{ categories: NamedMoney[]; sources: NamedMoney[] }>(list.read, "expenseSummary", { ...list.period }, list.revision);
  const largest = summary?.data?.categories[0];
  const from = (name: string) => summary?.data?.sources.find((item) => item.name === name)?.paise ?? 0;
  return <>
    <div className="owner-metrics">
      <Metric label="Recorded expenses" value={data.expenses} note={list.period.label} colour="owner-blue" />
      <Metric label="From cash drawer" value={from("Cash drawer")} note="Operating expenses" />
      <Metric label="Paid by UPI" value={from("UPI")} note={`Bank ${inr(from("Bank"))} · Owner paid ${inr(from("Owner paid"))}`} />
      <Metric label="Largest category" value={largest?.paise ?? 0} note={largest?.name ?? "No expenses"} />
    </div>
    <div className="owner-section-heading"><h2>Expense ledger</h2></div>
    <OwnerList {...list} view="expenses" choose={(row) => edit(String(row.id))} />
    <p className="owner-note muted">Food costs are deducted when food is sold. Food procurement and drawer movements are listed separately from operating expenses.</p>
  </>;
}

export function MenuTab({ menu, editRate, editProduct }: { menu: Menu; editRate: (rate: Rate) => void; editProduct: (product: Product) => void }) {
  return <div className="owner-menu-grid">
    <section className="panel owner-block"><header><h2>Game rates</h2></header>
      <ReportTable label="Game rates" columns={["Activity", "Short package", "Long package", "Action"]} rows={[
        ...menu.rates.map((rate) => [getActivity(rate.activity).label, `${rate.short_minutes} min ${inr(rate.short_paise)}`,
          `${rate.long_minutes} min ${inr(rate.long_paise)}`, <button className="owner-link" type="button" key={rate.activity} onClick={() => editRate(rate)}>Edit</button>]),
        ["Arcade", "3 coins ₹10", "6 coins ₹20", ""]]} />
      <div className="owner-section-heading"><h3>Extra controllers</h3><span className="owner-warning">Manual price</span></div>
      <p className="muted">{menu.rates.filter((rate) => rate.controller_quote_paise).map((rate) => `${getActivity(rate.activity).label} ${inr(rate.controller_quote_paise ?? 0)}`).join(" · ")}</p>
    </section>
    <section className="panel owner-block"><header><h2>Food menu</h2></header>
      <ReportTable label="Food menu" columns={["Item", "Cost", "Sell", "Profit", "Action"]} rows={menu.products.map((product) => [
        `${product.name}${product.enabled ? "" : " · Archived"}`, inr(product.cost_paise), inr(product.sell_paise),
        <strong key="profit" className={product.sell_paise < product.cost_paise ? "owner-amber" : "owner-green"}>{inr(product.sell_paise - product.cost_paise)}</strong>,
        <button type="button" className="owner-link" key={product.id} onClick={() => editProduct(product)}>Edit</button>,
      ])} />
      <p className="owner-note muted">New prices apply to future sales. Previous bills keep their prices.</p>
    </section>
  </div>;
}

export function OwnerBill({ data, read, write, refresh }: { data: OrderRow; read: OwnerRead; write: OwnerWrite; refresh: () => void }) {
  const [phone, setPhone] = useState<string>();
  const [error, setError] = useState("");
  const [receiving, setReceiving] = useState(false);
  const [notice, setNotice] = useState("");
  const attempt = useRef<CollectionAttempt | null>(null);
  const inFlight = useRef(false);
  const order = mapOrder(data);
  const amounts = billAmounts(order);
  async function reveal() {
    try { setPhone((await read<{ phone: string }>("phone", { id: order.id })).phone || "No phone saved"); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Could not reveal phone."); }
  }
  return <div className="owner-form-fields">
    <div><h3>{order.draft.customerName || "Walk-in"}</h3><p className="muted">#{order.number} · {timestamp(data.created_at)}</p>
      <button className="owner-link" onClick={() => { if (phone) setPhone(undefined); else void reveal(); }} type="button">{phone ? "Hide phone" : "Reveal phone"}</button>
      {phone && <p>{phone}</p>}{error && <p role="alert" className="field-error">{error}</p>}</div>
    <section className="drawer-fields drawer-bill"><h3>Items</h3><Charges order={order} includeSessions /></section>
    <section><h3>Payment history</h3>
      <MoneyRows rows={orderReceipts(order).map((receipt) => [`${receipt.refund ? "Refund · " : ""}${receipt.method} · ${registerDateLabel(registerDay(receipt.receivedAt))}`, inr(receipt.paise)])} />
      <MoneyRows rows={[["Bill total", inr(order.finalPaise)], ["Total received", inr(amounts.received)], [amounts.credit ? "Credit" : "Amount left", inr(amounts.credit || amounts.due)]]} />
    </section>
    {notice && <p className="owner-success" role="status">{notice}</p>}
    {amounts.due > 0 && (receiving ? <PaymentFields ceiling={amounts.due} label={(paise) => `Confirm ${inr(paise)} received`} onConfirm={async (payments) => {
      if (inFlight.current) return "A payment is being confirmed.";
      inFlight.current = true;
      const key = JSON.stringify(payments.map(({ method, paise }) => [method, paise]));
      try {
        if (attempt.current) {
          const current = await read<OrderRow>("bill", { id: order.id });
          if (attempt.current.payments.every((payment) => current.payments.some((saved) => saved.id === payment.id))) {
            attempt.current = null;
            setReceiving(false); refresh(); setNotice("Payment confirmed."); return;
          }
          if (current.version !== attempt.current.command.version) { attempt.current = null; refresh(); return "The bill changed. Review the new balance."; }
          if (attempt.current.key !== key) return "Retry with the original amounts to verify the earlier payment.";
        }
        if (!attempt.current) attempt.current = { key, payments, command: {
          id: crypto.randomUUID(), orderId: order.id, version: data.version,
          action: payments.length === 1 ? { kind: "payment", payment: payments[0] } : { kind: "payments", payments },
        } };
        await write(attempt.current.command.id, "payment", { command: attempt.current.command });
        attempt.current = null;
        setReceiving(false); refresh(); setNotice("Payment confirmed.");
      } catch (err) {
        return err instanceof Error ? err.message : "Payment could not be confirmed. Retry with the same amounts.";
      } finally { inFlight.current = false; }
    }} /> : <button type="button" className="primary-button" onClick={() => setReceiving(true)}>Add payment</button>)}
  </div>;
}

export function ExpenseDetail({ data }: { data: Expense }) {
  return <MoneyRows rows={[["Date", dateCell(data.day)], ["Category", data.category], ["Amount", inr(data.paise)], ["Paid from", data.source], ["Description", data.description || "—"]]} />;
}
