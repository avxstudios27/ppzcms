"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Artwork } from "@/components/portal/artwork";
import { useOptionalPortalCounter } from "@/components/portal/portal-context";
import { datePeriod, inr, periods, type ChartPoint, type CloseReview, type Expense, type Overview, type Period } from "@/lib/owner/report";
import { registerDay } from "@/lib/register-date";
import type { OrderRow } from "@/lib/supabase/counter";
import { OwnerHeader, OwnerLock, useOwnerAccess } from "./owner-access";
import { DataState, MoneyRows, OwnerSheet, PeriodPicker, useOwnerData } from "./owner-controls";
import { CloseForm, CostForm, ExpenseForm, MenuForm, RateForm, type Menu, type Product, type Rate } from "./owner-forms";
import { ExpenseTab, FoodTab, MenuTab, OwnerBill, OwnerList, useOwnerExport, type ListProps } from "./owner-lists";
import { OverviewPage, SalesChart } from "./owner-overview";

const tabs = [
  { full: "Overview", short: "Overview", icon: "floor", title: "Owner overview" },
  { full: "Food profit", short: "Food", icon: "cup", title: "Food profit" },
  { full: "Expenses", short: "Expenses", icon: "coins", title: "Expenses" },
  { full: "Rates & menu", short: "Menu", icon: "book", title: "Rates & menu" },
  { full: "Activity log", short: "Activity", icon: "time", title: "Activity log" },
] as const;
type Tab = typeof tabs[number]["full"];
export type OwnerSheetName = "period" | "profit" | "collections" | "due" | "sales" | "salesSlot" | "foodSummary" | "foodBills" | "expenseSummary"
  | "expenseForm" | "product" | "rate" | "activity" | "bill" | "close" | "closings" | "legacyCost";
interface Sheet { name: OwnerSheetName; id?: string; period?: Period; product?: Product; rate?: Rate; slot?: ChartPoint;
  legacy?: { order_id: string; number: number; name: string; units: number };
}
const sheetLabels: Record<OwnerSheetName, string> = {
  period: "Reporting period", profit: "Profit calculation", collections: "Collections", due: "Outstanding bills",
  sales: "Sales details", salesSlot: "Bills in this time slot", foodSummary: "Food gross profit", foodBills: "Food sales by bill",
  expenseSummary: "Recorded expenses", expenseForm: "Add expense", product: "Add food item", rate: "Edit game rates", activity: "Activity log",
  bill: "Bill details", close: "Review & close day", closings: "Previous closings", legacyCost: "Correct missing food cost",
};

export function OwnerPanel() {
  const access = useOwnerAccess();
  return <div className="owner-page">
    {access.open ? <OwnerWorkspace access={access} /> : <><OwnerHeader /><OwnerLock access={access} /></>}
  </div>;
}

function OwnerWorkspace({ access }: { access: ReturnType<typeof useOwnerAccess> }) {
  const { read, write } = access;
  const counter = useOptionalPortalCounter();
  const counterRevision = counter?.dataRevision ?? 0;
  const [today, setToday] = useState(() => registerDay(Date.now()));
  const [period, setPeriod] = useState(() => periods(today)[0]);
  const [tab, setTab] = useState<Tab>("Overview");
  const [revision, setRevision] = useState(0);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const sheet = sheets.at(-1);
  const depth = useRef(0);
  const refresh = useCallback(() => {
    const day = registerDay(Date.now());
    setToday(day);
    setPeriod((prior) => {
      const preset = periods(day).find((entry) => entry.label === prior.label);
      return preset && (preset.from !== prior.from || preset.to !== prior.to) ? preset : prior;
    });
    setRevision((old) => old + 1);
  }, []);
  const tick = revision + counterRevision;
  const current = useOwnerData<Overview>(read, "overview", { ...period }, tick);
  const exporting = useOwnerExport(read);

  useEffect(() => {
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    const back = () => {
      if (depth.current > 0) {
        depth.current--;
        setSheets((old) => old.slice(0, -1));
      }
    };
    window.addEventListener("popstate", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("popstate", back);
    };
  }, [refresh]);

  function show(entry: Sheet) {
    history.pushState(history.state, "");
    depth.current++;
    setSheets((old) => [...old, entry]);
  }

  function close() {
    if (depth.current) history.back();
  }

  function lock() {
    if (depth.current) history.go(-depth.current);
    access.lock();
  }

  function chooseTab(next: Tab) {
    setTab(next);
  }

  const open = (name: OwnerSheetName, id?: string) => show({ name, id });
  const title = tabs.find((entry) => entry.full === tab)!.title;
  const list = { read, period, revision: tick, refresh };
  const exportView = tab === "Food profit" ? "food" : tab === "Activity log" ? "activity" : "sales";

  return <><OwnerHeader lock={lock} /><div className="owner-unlocked">
    <div className="owner-title-row">
      <h1>{title}</h1>
      <div className="owner-title-actions">
        {tab !== "Rates & menu" && <button className="outline-button" type="button" onClick={() => open("period")}><Artwork name="cal" size={17} />{period.label}</button>}
        {tab === "Expenses" ? <button className="primary-button" type="button" onClick={() => open("expenseForm")}>＋ Add expense</button>
          : tab === "Rates & menu" ? <button className="primary-button" type="button" onClick={() => open("product")}>＋ Add food item</button>
            : tab === "Overview" && <button type="button" className="primary-button owner-desktop" disabled={exporting.busy || !current?.data} onClick={() => void exporting.save(exportView, period)}><Artwork name="export" size={16} /> Export CSV</button>}
        <button className="outline-button owner-desktop" type="button" onClick={lock}><Artwork name="lock" size={16} /> Lock panel</button>
      </div>
    </div>
    <nav className="owner-tabs" aria-label="Owner panel sections">
      {tabs.map((item) => <button key={item.full} type="button" aria-current={tab === item.full ? "page" : undefined} onClick={() => chooseTab(item.full)}>
        <span className="owner-tab-icon"><Artwork name={item.icon} size={19} /></span><span className="owner-desktop">{item.full}</span><span className="owner-phone">{item.short}</span>
      </button>)}
      {tab === "Overview" && <button className="owner-link owner-close-shortcut" type="button" onClick={() => open("close")}>{current?.data?.closed ? "Closing report" : "Close day"} ›</button>}
    </nav>
    {exporting.error && <p className="error-banner" role="alert">{exporting.error}</p>}
    {tab === "Overview" && <DataState error={current?.error} retry={refresh}>{current?.data && <OverviewPage data={current.data} period={period}
      show={open} onPoint={(slot) => show({ name: "salesSlot", slot })} changeTab={chooseTab} />}</DataState>}
    {tab === "Food profit" && <DataState error={current?.error} retry={refresh}>{current?.data && <FoodTab data={current.data} list={list}
      openFood={(id) => open("foodBills", id)} openMenu={() => chooseTab("Rates & menu")} />}</DataState>}
    {tab === "Expenses" && <DataState error={current?.error} retry={refresh}>{current?.data && <ExpenseTab data={current.data} list={list} edit={(id) => open("expenseForm", id)} />}</DataState>}
    {tab === "Rates & menu" && <OwnerMenu read={read} revision={tick} refresh={refresh} show={show} />}
    {tab === "Activity log" && <>
      <OwnerList {...list} view="activity" choose={(row) => {
        const id = String(row.reference);
        const action = String(row.action);
        if (action.startsWith("Expense")) open("expenseForm", id);
        else if (action === "Day closed") show({ name: "close", period: datePeriod(id, id) });
        else if (["Rate update", "Menu update"].includes(action)) chooseTab("Rates & menu");
        else open("bill", id);
      }} />
      <p className="owner-note muted">Audit tracking starts when the Owner Panel migrations are applied. Older counter activity may be unavailable.</p>
    </>}
    {tab === "Overview" && <div className="owner-end-actions">
      <button className="owner-link" type="button" onClick={() => open("closings")}>Previous closings ›</button>
      <button type="button" className="owner-link owner-phone" disabled={exporting.busy || !current?.data} onClick={() => void exporting.save("sales", period)}>Export sales CSV</button>
    </div>}
    {sheets.map((entry, index) => {
      if (entry.name === "period") return <PeriodPicker key={index} value={period} today={today} close={close} apply={(value) => { setPeriod(value); close(); }} />;
      return <OwnerDetails key={index} sheet={entry} list={list} write={write} show={show} close={close} overview={entry.period ? undefined : current?.data} today={today} pending={Boolean(counter?.busy)} />;
    })}
    {!sheet && <span className="sr-only">Owner panel unlocked</span>}
  </div></>;
}

function OwnerMenu({ read, revision, refresh, show }: Pick<ReturnType<typeof useOwnerAccess>, "read"> & {
  revision: number; refresh: () => void; show: (sheet: Sheet) => void;
}) {
  const menu = useOwnerData<Menu>(read, "menu", {}, revision);
  return <DataState error={menu?.error} retry={refresh}>{menu?.data && <MenuTab menu={menu.data}
    editProduct={(product) => show({ name: "product", product })} editRate={(rate) => show({ name: "rate", rate })} />}</DataState>;
}

function OwnerDetails({ sheet, list, write, show, close, overview, today, pending }: {
  sheet: Sheet; list: ListProps;
  write: ReturnType<typeof useOwnerAccess>["write"]; show: (sheet: Sheet) => void; close: () => void; overview?: Overview; today: string; pending: boolean;
}) {
  const { name, id } = sheet;
  const period = sheet.period ?? list.period;
  const [closeDay, setCloseDay] = useState(period.from === period.to ? period.from : today);
  const [saleGroup, setSaleGroup] = useState("stations");
  const [customer, setCustomer] = useState("");
  const [receiptList, setReceiptList] = useState(false);
  const edit = { write, refresh: list.refresh, close };
  const openBill = (id: unknown) => show({ name: "bill", id: String(id), period });
  const detail = <T,>(view: string, options: Record<string, unknown>, render: (entry: T) => React.ReactNode) =>
    <DetailResource key={JSON.stringify(options)} list={list} view={view} options={options} render={render} />;
  const title = name === "expenseForm" && id ? "Edit expense" : name === "product" && sheet.product ? "Edit food item" : sheetLabels[name];
  return <OwnerSheet title={title} subtitle={["expenseForm", "product", "rate", "bill", "closings"].includes(name) ? undefined : period.label} close={close}>
    {name === "profit" && overview && <>
      <MoneyRows rows={[["Gaming, arcade & adjustments", inr(overview.billed - overview.food_sales)], ["Food sales", inr(overview.food_sales)],
        ["Billed sales", inr(overview.billed)], ["Food cost", inr(-overview.food_cost)], ["Recorded expenses", inr(-overview.expenses)]]} />
      <p className="owner-success">Estimated profit <strong>{inr(overview.profit)}</strong></p>
      <h3>Why this differs from collections</h3>
      <p className="muted">{inr(overview.due)} is still due on these bills. Estimated profit includes unpaid bill amounts and the costs recorded for this period.</p>
      {overview.unknown_units > 0 && <p className="owner-warning">Cost is unknown for {overview.unknown_units} units. The estimate is incomplete.</p>}
      <p className="owner-info">Check the monthly view for rent, salaries and utilities.</p>
      <div className="owner-form-actions"><button className="outline-button" type="button" onClick={() => show({ name: "foodSummary" })}>View food profit</button>
        <button className="primary-button" type="button" onClick={() => show({ name: "expenseSummary" })}>View expenses</button></div>
    </>}
    {name === "collections" && <>
      {overview && <><p className="owner-info">Collected <strong>{inr(overview.collected)}</strong></p>
        <MoneyRows rows={[["Cash received", inr(overview.cash_gross)], ["UPI received", inr(overview.upi_gross)], ["Gross received", inr(overview.gross)],
          ["Cash refunds", inr(-overview.cash_refunded)], ["UPI refunds", inr(-overview.upi_refunded)], ["Refunds", inr(-overview.refunded)],
          ["Payments on bills in this period", inr(overview.collected - overview.older)], ["Payments on older bills", inr(overview.older)]]} />
        <p className="owner-info">Drawer cash is reconciled separately in Close day.</p></>}
      {receiptList ? <OwnerList {...list} period={period} view="collections" choose={(row) => openBill(row.order_id)} />
        : <button type="button" className="primary-button owner-full" onClick={() => setReceiptList(true)}>View payments</button>}
    </>}
    {name === "due" && <>
      {overview && <p className="owner-warning">Still due <strong>{inr(overview.due)}</strong></p>}
      <p className="muted">Balances reflect current payments on bills opened in this period. Use All open balances to include older bills.</p>
      <OwnerList {...list} period={period} view="due" choose={(row) => openBill(row.id)} />
    </>}
    {name === "sales" && <>
      {overview && <><p className="owner-info">Billed sales <strong>{inr(overview.billed)}</strong></p>
        <SalesChart points={overview.chart} period={period} onPoint={(slot) => show({ name: "salesSlot", slot })} />
        <MoneyRows rows={[["Gaming, arcade & adjustments", inr(overview.billed - overview.food_sales)], ["Food & drinks", inr(overview.food_sales)],
          ["Average bill", inr(overview.bills ? Math.round(overview.billed / overview.bills) : 0)]]} /></>}
      <div className="owner-list-tools">{[["stations", "By station"], ["customers", "By customer"], ["sales", "All bills"]].map(([key, label]) => <button
        className={key === saleGroup ? "primary-button" : "outline-button"} type="button" key={key} onClick={() => { setSaleGroup(key); setCustomer(""); }}>{label}</button>)}</div>
      {saleGroup === "customers" && <p className="muted">Paid is the net received against these bills. Walk-ins are listed by bill.</p>}
      {customer && <button className="owner-link" type="button" onClick={() => setCustomer("")}>‹ Back to customers</button>}
      <OwnerList key={customer || saleGroup} {...list} period={period} view={customer ? "sales" : saleGroup} fixedFilter={customer || undefined}
        choose={saleGroup === "customers" && !customer ? (row) => setCustomer(String(row.id)) : saleGroup === "stations" ? undefined : (row) => openBill(row.id)} />
    </>}
    {name === "salesSlot" && sheet.slot && <OwnerList {...list} period={period} view="sales" queryOptions={{ slotStart: sheet.slot.starts, slotEnd: sheet.slot.ends }} choose={(row) => openBill(row.id)} />}
    {(name === "foodSummary" || name === "foodBills") && <>
      {name === "foodSummary" && <OwnerList {...list} period={period} view="food" choose={(row) => show({ name: "foodBills", id: String(row.id) })} />}
      {name === "foodBills" && <OwnerList {...list} period={period} view="foodBills" fixedFilter={id} choose={(row) => openBill(row.order_id)}
        onCorrect={(row) => show({ name: "legacyCost", legacy: { order_id: String(row.order_id), number: Number(row.number), name: String(row.name), units: Number(row.units) } })} />}
    </>}
    {name === "legacyCost" && sheet.legacy && <CostForm {...edit} line={sheet.legacy} />}
    {name === "expenseSummary" && <OwnerList {...list} period={period} view="expenses" choose={(row) => show({ name: "expenseForm", id: String(row.id) })} />}
    {name === "expenseForm" && (id ? detail<Expense>("expense", { id }, (value) => <ExpenseForm {...edit} key={value.version} value={value} today={today} />) : <ExpenseForm {...edit} today={today} />)}
    {name === "product" && <MenuForm {...edit} product={sheet.product} />}
    {name === "rate" && sheet.rate && <RateForm {...edit} rate={sheet.rate} />}
    {name === "bill" && detail<OrderRow>("bill", { id }, (data) => <OwnerBill data={data} read={list.read} write={write} refresh={list.refresh} />)}
    {name === "closings" && <OwnerList {...list} period={period} view="closings" choose={(row) => show({ name: "close", period: datePeriod(String(row.day), String(row.day)) })} />}
    {name === "close" && <>
      {period.from !== period.to && <label className="field">Day to close<input type="date" className="control" max={today} min="1900-01-01" value={closeDay} onChange={(event) => { if (event.target.value) setCloseDay(event.target.value); }} /></label>}
      {detail<CloseReview>("close", { from: closeDay, to: closeDay }, (value) => <CloseForm {...edit} day={closeDay} value={value} pending={pending}
        reviewDue={() => show({ name: "due", period: datePeriod(closeDay, closeDay) })} />)}
      <button type="button" className="owner-link" onClick={() => show({ name: "closings" })}>Previous closings ›</button>
    </>}
  </OwnerSheet>;
}

function DetailResource<T>({ list, view, options, render }: {
  list: Pick<Parameters<typeof OwnerList>[0], "read" | "revision" | "refresh">; view: string; options: Record<string, unknown>;
  render: (entry: T) => React.ReactNode;
}) {
  const data = useOwnerData<T>(list.read, view, options, list.revision);
  return <DataState error={data?.error} retry={list.refresh}>{data?.data != null && render(data.data)}</DataState>;
}
