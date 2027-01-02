"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import { RegisterCalendar } from "@/features/daily-register/register-calendar";
import { datePeriod, inr, monthPeriod, periods, type OwnerRead, type OwnerWrite, type Period } from "@/lib/owner/report";
import { validDay } from "@/lib/register-date";

export function useOwnerData<T>(read: OwnerRead, view: string, options: Record<string, unknown>, revision: number) {
  const key = JSON.stringify(options);
  const [result, setResult] = useState<{ key: string; view: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    read<T>(view, JSON.parse(key), controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ key, view, data });
    }, (problem: Error) => {
      if (!controller.signal.aborted) setResult((previous) => ({
        key, view, data: previous?.key === key && previous.view === view ? previous.data : undefined, error: problem.message,
      }));
    });
    return () => controller.abort();
  }, [read, view, key, revision]);
  return result?.key === key && result.view === view ? result : null;
}

export function DataState({ error, retry, children }: { error?: string; retry: () => void; children?: ReactNode }) {
  return <>
    {error && <div className="error-banner owner-error" role="alert">{error} <button className="owner-link" type="button" onClick={retry}>Retry</button></div>}
    {children ?? (!error && <p className="owner-empty muted" role="status">Loading report…</p>)}
  </>;
}

export function OwnerSheet({ title, subtitle, close, children }: { title: string; subtitle?: string; close: () => void; children: ReactNode }) {
  return <Dialog drawer title={title} onClose={close} className="owner-sheet">
    <header><div><h2>{title}</h2>{subtitle && <p className="muted">{subtitle}</p>}</div>
      <button className="icon-button" aria-label="Close details" type="button" onClick={close}><Artwork name="x" size={22} /></button>
    </header>
    <div className="owner-sheet-body">{children}</div>
  </Dialog>;
}

export function MoneyRows({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return <dl className="owner-money-rows">{rows.map(([name, value], index) => <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Metric({ label, value, note, colour = "", action }: { label: string; value: number; note: string; colour?: string; action?: () => void }) {
  const content = <><span>{label}{action && <Artwork name="right" size={15} />}</span><strong>{inr(value)}</strong><small>{note}</small></>;
  return action ? <button type="button" className={`panel owner-metric ${colour}`} onClick={action}>{content}</button>
    : <div className={`panel owner-metric ${colour}`}>{content}</div>;
}

export function PeriodPicker({ value, today, close, apply }: { value: Period; today: string; close: () => void; apply: (period: Period) => void }) {
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const [month, setMonth] = useState(value.from.slice(0, 7));
  const [calendar, setCalendar] = useState(false);
  return <>
    <Dialog title="Reporting period" className="owner-period" onClose={close} dismissOutside>
      <div className="owner-period-layout">
        <div className="owner-period-presets">{periods(today).map((period) => <button type="button" className={`outline-button ${value.label === period.label ? "owner-chosen" : ""}`} key={period.label} onClick={() => apply(period)}>{period.label}</button>)}</div>
        <form className="owner-form-fields" onSubmit={(event) => {
          event.preventDefault();
          if (validDay(from) && validDay(to) && from <= to && to <= today) apply(datePeriod(from, to));
        }}>
          <button type="button" className="outline-button" onClick={() => setCalendar(true)}>Choose a day on the calendar</button>
          <div className="owner-inline-fields">
            <label className="field">From<input aria-label="From date" className="control" type="date" min="1900-01-01" max={today} required value={from} onChange={(event) => setFrom(event.target.value)} /></label>
            <label className="field">To<input aria-label="To date" className="control" type="date" min={from} max={today} required value={to} onChange={(event) => setTo(event.target.value)} /></label>
          </div>
          <button type="submit" className="primary-button">Apply date range</button>
          <label className="field">Month and year<input className="control" type="month" min="1900-01" max={today.slice(0, 7)} value={month} onChange={(event) => setMonth(event.target.value)} /></label>
          <button type="button" className="outline-button" disabled={!/^\d{4}-\d\d$/.test(month) || month > today.slice(0, 7) || month < "1900-01"} onClick={() => apply(monthPeriod(month, today))}>Apply month</button>
        </form>
      </div>
    </Dialog>
    {calendar && <RegisterCalendar day={validDay(from) ? from : today} today={today} onClose={() => setCalendar(false)} onApply={(day) => apply(datePeriod(day, day))} />}
  </>;
}

export function Pager({ page, more, change }: { page: number; more: boolean; change: (page: number) => void }) {
  return <div className="owner-pager"><span className="muted">Page {page + 1}</span>
    <button className="outline-button" type="button" disabled={!page} onClick={() => change(page - 1)}>Previous</button>
    <button className="outline-button" type="button" disabled={!more} onClick={() => change(page + 1)}>Next</button>
  </div>;
}

export function ReportTable({ columns, rows, label }: { columns: string[]; rows: ReactNode[][]; label: string }) {
  if (!rows.length) return <p className="owner-empty panel muted">No records for this selection.</p>;
  return <div className="panel owner-table-wrap"><table className="owner-table" aria-label={label}>
    <thead><tr>{columns.map((title, index) => <th scope="col" key={index}>{title}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column} data-label={columns[column]}>{value}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function useOwnerCommand(write: OwnerWrite, refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  const pending = useRef({ key: "", id: "", busy: false });

  async function submit(action: string, options: Record<string, unknown>, done: () => void) {
    const attempt = pending.current;
    if (attempt.busy) return;
    const key = JSON.stringify([action, options]);
    if (key !== attempt.key) { attempt.key = key; attempt.id = crypto.randomUUID(); }
    attempt.busy = true;
    setBusy(true);
    setError("");
    try {
      const saved = await write<{ duplicate?: boolean }>(attempt.id, action, options);
      if (saved?.duplicate) { setDuplicate(true); return; }
      attempt.key = "";
      refresh();
      done();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The action could not be confirmed.");
    } finally {
      attempt.busy = false;
      setBusy(false);
    }
  }
  return { busy, error, duplicate, setDuplicate, submit };
}
