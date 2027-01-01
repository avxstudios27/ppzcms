"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Artwork } from "@/components/portal/artwork";
import { usePortalCounter } from "@/components/portal/portal-context";
import { subscribeFloorClock, floorNow } from "@/lib/floor-clock";
import { money } from "@/lib/pricing";
import { registerCsv, registerRows, registerSummary, selectRegisterRows, type RegisterDay, type RegisterFilter, type RegisterRow } from "@/lib/register";
import { registerDateLabel, registerDay, registerTime, shiftDay, validDay } from "@/lib/register-date";
import { RegisterBill } from "./register-bill";
import { RegisterCalendar } from "./register-calendar";
import { PhoneReveal } from "./phone-reveal";

const pageSize = 7;
const filters: RegisterFilter[] = ["All bills", "Paid", "Partial", "Unpaid"];
const columns = ["S. No.", "Bill", "Customer", "Items", "Time", "Method", "Total", "Status"];
const currentDay = () => registerDay(floorNow());
const prerenderedDay = () => "";

function useRegisterDay(day: string) {
  const { readRegister, dataRevision } = usePortalCounter();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ day: string; data?: RegisterDay; failed?: boolean }>();

  useEffect(() => {
    if (!day) return;
    const controller = new AbortController();
    readRegister(day, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])).then((data) => {
      if (controller.signal.aborted) return;
      registerSummary(day, registerRows(data.orders), data.earlierReceipts);
      setResult({ day, data });
    }).catch(() => {
      if (!controller.signal.aborted) {
        setResult((previous) => ({ day, failed: true, data: previous?.day === day ? previous.data : undefined }));
      }
    });
    return () => controller.abort();
  }, [day, dataRevision, retry, readRegister]);

  return {
    data: result?.day === day ? result?.data : undefined,
    failed: result?.day === day && Boolean(result?.failed),
    retry: () => setRetry((value) => value + 1),
  };
}

export function DailyRegister() {
  const { registerSearch, setRegisterSearch, readRegister, connection } = usePortalCounter();
  const today = useSyncExternalStore(subscribeFloorClock, currentDay, prerenderedDay);
  const date = useSearchParams().get("date");
  const day = today && date && validDay(date) && date <= today ? date : today;
  const { data, failed, retry } = useRegisterDay(day);
  const [filter, setFilter] = useState<RegisterFilter>("All bills");
  const [calendar, setCalendar] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [pageState, setPage] = useState({ key: "", index: 0 });
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const exportInFlight = useRef(false);
  const rows = useMemo(() => data ? registerRows(data.orders) : [], [data]);
  const summary = useMemo(() => data ? registerSummary(day, rows, data.earlierReceipts) : undefined, [data, day, rows]);
  const matching = useMemo(() => selectRegisterRows(rows, filter, registerSearch.text), [rows, filter, registerSearch.text]);
  const pageKey = `${day}:${registerSearch.revision}`;
  const lastPage = Math.max(0, Math.ceil(matching.length / pageSize) - 1);
  const page = pageState.key === pageKey ? Math.min(pageState.index, lastPage) : 0;
  const shown = matching.slice(page * pageSize, (page + 1) * pageSize);

  function jump(next: string) {
    setCalendar(false);
    setPage({ key: "", index: 0 });
    setExportError("");
    window.history.replaceState(null, "", next === today ? "/daily-register/" : `/daily-register/?date=${next}`);
  }

  function clear() {
    setRegisterSearch("");
    setFilter("All bills");
    setPage({ key: "", index: 0 });
  }

  async function exportCsv() {
    if (!data?.canExport || !matching.length || exportInFlight.current) return;
    exportInFlight.current = true;
    setExporting(true);
    setExportError("");
    try {
      const authorized = await readRegister(day, AbortSignal.timeout(10_000), true);
      if (!authorized.canExport) throw new Error("Owner access required");
      const matchingIds = new Set(matching.map(({ order }) => order.id));
      const records = registerRows(authorized.orders).filter(({ order }) => matchingIds.has(order.id));
      const url = URL.createObjectURL(new Blob([registerCsv(day, records)], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `PPZ-Register-${day}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError("Couldn’t export this day. Check your connection and owner access.");
    } finally {
      exportInFlight.current = false;
      setExporting(false);
    }
  }

  return <div className="daily-register">
    <header className="register-header">
      <h1 className="register-title">Daily register</h1>
      {data?.canExport && <button className="outline-button" type="button" onClick={() => void exportCsv()} disabled={!matching.length || failed || exporting}>
        <Artwork name="export" size={18} />{exporting ? "Exporting…" : "Export CSV"}
      </button>}
    </header>
    <div className="register-dates">
      <div className="register-date-controls" aria-label="Register date">
        <button className="outline-button" type="button" aria-label="Previous day" disabled={!day || day <= "1900-01-01"} onClick={() => jump(shiftDay(day, -1))}><Artwork name="back" size={18} /></button>
        <button className="outline-button register-date-button" type="button" aria-haspopup="dialog" disabled={!day} onClick={() => setCalendar(true)}>
          <Artwork name="cal" size={19} />{day ? registerDateLabel(day) : "Date"}
        </button>
        <button className="outline-button" type="button" aria-label="Next day" disabled={!day || day >= today} onClick={() => jump(shiftDay(day, 1))}><Artwork name="right" size={18} /></button>
      </div>
      <button className="outline-button register-today" type="button" disabled={!day || day === today} onClick={() => jump(today)}>Today</button>
      {data && <span className="muted register-bill-count">{rows.length} {rows.length === 1 ? "bill" : "bills"}</span>}
    </div>
    {exportError && <p className="error-banner" role="alert">{exportError}</p>}
    {failed && <div className="error-banner register-inline-alert" role="alert">
      <span>{data ? "Couldn’t refresh this day. Showing the last loaded figures." : "Couldn’t load this day"}</span>
      <button type="button" className="text-button" onClick={retry}>Retry</button>
    </div>}
    {!failed && data && connection === "offline" && <p className="error-banner" role="status">Offline · Showing the last loaded figures.</p>}
    {!data && !failed && <div className="register-empty panel" role="status">Loading this day…</div>}
    {data && summary && <>
      <dl className="register-summary panel" aria-label="Whole day totals">
        <div><dt>Billed sales</dt><dd>{money(summary.billed)}</dd></div>
        <div><dt>Cash received</dt><dd>{money(summary.Cash)}</dd></div>
        <div><dt>UPI received</dt><dd>{money(summary.UPI)}</dd></div>
        <div><dt>Outstanding <OutstandingExplanation /></dt><dd className={summary.outstanding ? "register-warning" : undefined}>{money(summary.outstanding)}</dd></div>
      </dl>
      <section className="register-ledger" aria-label="Daily bills">
        <div className="register-filters">
          <div className="register-filter-buttons" role="group" aria-label="Filter bills by payment status">
            {filters.map((item) => <button key={item} type="button" aria-pressed={item === filter} onClick={() => {
              setFilter(item);
              setPage({ key: "", index: 0 });
            }}>{item}</button>)}
          </div>
          {shown.some(({ order }) => order.draft.phone) && <span className="muted register-phone-help">Hover over a name to see the phone number</span>}
        </div>
        {shown.length ? <>
          <RegisterTable rows={shown} openBill={setSelectedId} />
          <div className="register-pagination">
            <span className="muted" role="status">{page * pageSize + 1}–{Math.min((page + 1) * pageSize, matching.length)} of {matching.length} {matching.length === 1 ? "bill" : "bills"}</span>
            <div>
              <button type="button" className="outline-button" disabled={page === 0} onClick={() => setPage({ key: pageKey, index: page - 1 })}><Artwork name="back" size={15} />Previous</button>
              <button type="button" className="outline-button" disabled={page >= lastPage} onClick={() => setPage({ key: pageKey, index: page + 1 })}>Next<Artwork name="right" size={15} /></button>
            </div>
          </div>
        </> : <div className="register-empty panel">
          <strong>{rows.length ? "No matching bills" : "No bills on this date"}</strong>
          {rows.length ? <button type="button" className="outline-button" onClick={clear}>Clear filters</button>
            : <button type="button" className="outline-button" onClick={() => day === today ? retry() : jump(today)}>Today</button>}
        </div>}
      </section>
      {data.earlierReceipts.length > 0 && <section className="panel register-earlier" aria-labelledby="earlier-title">
        <h2 id="earlier-title">Payments for earlier bills</h2>
        <ul>{data.earlierReceipts.map((receipt) => <li key={receipt.id}>
          <button className="text-button" type="button" onClick={() => setSelectedId(receipt.orderId)}>#{receipt.number}</button>
          <span>{receipt.refund ? `Refund · ${receipt.method}` : receipt.method}</span>
          <time dateTime={new Date(receipt.receivedAt).toISOString()}>{registerTime(receipt.receivedAt)}</time>
          <strong>{money(receipt.paise)}</strong>
        </li>)}</ul>
      </section>}
    </>}
    {calendar && <RegisterCalendar day={day} today={today} onClose={() => setCalendar(false)} onApply={jump} />}
    {selectedId && <RegisterBill key={selectedId} id={selectedId} initial={data?.orders.find(({ id }) => id === selectedId)}
      dayUnavailable={Boolean(failed)} onClose={() => setSelectedId("")} />}
  </div>;
}

function OutstandingExplanation() {
  const [open, setOpen] = useState(false);
  return <span className="register-info">
    <button type="button" aria-label="About outstanding" aria-expanded={open} aria-describedby={open ? "register-outstanding-tip" : undefined}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={(event) => { if (event.pointerType === "mouse" && event.currentTarget !== document.activeElement) setOpen(false); }}
      onClick={() => setOpen(true)} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>i</button>
    {open && <span id="register-outstanding-tip" role="tooltip">Amount still due today on bills opened on this date. Later payments update this balance.</span>}
  </span>;
}

function ItemLabels({ items }: { items: string[] }) {
  const extra = items.length - 2;
  return <span className="register-item-labels"><span>{items.slice(0, 2).join(", ") || "—"}</span>{extra > 0 && <small>+{extra} more</small>}</span>;
}

function Status({ row }: { row: RegisterRow }) {
  return <span className="register-status"><strong data-status={row.status}>{row.status}</strong>
    {row.due > 0 && <small>{money(row.due)} left</small>}{row.credit > 0 && <small>{money(row.credit)} credit</small>}
  </span>;
}

function RegisterTable({ rows, openBill }: { rows: RegisterRow[]; openBill: (id: string) => void }) {
  return <>
    <div className="register-table-wrap panel">
      <table className="register-table">
        <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.order.id} onClick={(event) => { event.currentTarget.querySelector<HTMLButtonElement>(".register-bill-link")?.focus(); openBill(row.order.id); }}>
          <td>{row.serial}</td>
          <td><button className="text-button register-bill-link" type="button" onClick={(event) => { event.stopPropagation(); openBill(row.order.id); }}>#{row.order.number}</button></td>
          <td><PhoneReveal name={row.name} phone={row.order.draft.phone} /></td>
          <td><ItemLabels items={row.items} /></td>
          <td>{registerTime(row.order.startedAt)}</td>
          <td>{row.method}</td>
          <td>{money(row.order.finalPaise)}</td>
          <td><Status row={row} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    <ul className="register-mobile-list" aria-label="Bills on this page">
      {rows.map((row) => <li className="panel register-mobile-bill" key={row.order.id} onClick={(event) => { event.currentTarget.querySelector<HTMLButtonElement>(".register-bill-link")?.focus(); openBill(row.order.id); }}>
        <PhoneReveal name={row.name} phone={row.order.draft.phone} />
        <strong>{money(row.order.finalPaise)}</strong>
        <ItemLabels items={row.items} />
        <Status row={row} />
        <div className="register-mobile-meta">
          <span className="muted">{row.serial}. · {registerTime(row.order.startedAt)}</span>
          <button className="text-button register-bill-link" type="button" onClick={(event) => { event.stopPropagation(); openBill(row.order.id); }}>#{row.order.number}</button>
        </div>
      </li>)}
    </ul>
  </>;
}
