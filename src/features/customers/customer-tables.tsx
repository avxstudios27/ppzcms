import type { MouseEvent } from "react";
import type { CustomerSummary } from "@/lib/customers";
import type { Order } from "@/lib/counter-types";
import { getActivity, getMachine } from "@/lib/catalog";
import { durationLabel, money } from "@/lib/pricing";
import { registerRows, type RegisterRow } from "@/lib/register";
import { registerDateLabel, registerDay, registerTime } from "@/lib/register-date";
import { CustomerPhone } from "./customer-controls";

function activate(event: MouseEvent<HTMLElement>, action: () => void) {
  if (event.target instanceof Element && event.target.closest("button, a")) return;
  event.currentTarget.querySelector<HTMLButtonElement>(".customer-row-action")?.focus();
  action();
}

function BillMoney({ billed, due }: { billed: number; due: number }) {
  return <span className="customer-bill-money"><strong>{money(billed)}</strong>{due > 0 && <small>{money(due)} due</small>}</span>;
}

export function DirectoryTable({ customers, open }: { customers: CustomerSummary[]; open: (id: string) => void }) {
  const action = (item: CustomerSummary) => <button type="button" className="text-button customer-action customer-row-action" onClick={() => open(item.id)}
    aria-label={`View history for ${item.name}`}>View history</button>;
  return <>
    <div className="panel customer-table-shell">
      <table className="customer-table" aria-label="Customer directory">
        <thead><tr>{["Customer", "Visits", "Top activity", "Last visit", "Total billed", "History"].map((name) => <th key={name} scope="col" className={name === "Billed" || name === "Total billed" ? "customer-amount" : undefined}>{name}</th>)}</tr></thead>
        <tbody>{customers.map((item) => <tr key={item.id} onClick={(event) => activate(event, () => open(item.id))}>
          <td><CustomerPhone id={item.id} name={item.name} hasPhone={item.hasPhone} /></td>
          <td>{item.visits}</td><td>{item.topActivity ?? "—"}</td>
          <td>{item.lastVisit === null ? "—" : registerDateLabel(registerDay(item.lastVisit))}</td>
          <td className="customer-amount"><BillMoney billed={item.billed} due={item.due} /></td><td className="customer-row-links">{action(item)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <ul className="customer-mobile-list" aria-label="Customer directory">
      {customers.map((item) => <li className="panel customer-mobile-card" key={item.id} onClick={(event) => activate(event, () => open(item.id))}>
        <CustomerPhone id={item.id} name={item.name} hasPhone={item.hasPhone} /><BillMoney billed={item.billed} due={item.due} />
        <span>{item.visits} {item.visits === 1 ? "visit" : "visits"}{item.topActivity && ` · ${item.topActivity}`}</span>
        <div className="customer-card-bottom"><small>{item.lastVisit === null ? "No visits yet" : registerDateLabel(registerDay(item.lastVisit))}</small>{action(item)}</div>
      </li>)}
    </ul>
  </>;
}

function VisitItems({ row, detailed }: { row: RegisterRow; detailed: boolean }) {
  const grouped = new Map<string, { name: string; duration: number; count: number }>();
  const activities = new Set<string>();
  if (detailed) {
    for (const session of row.order.sessions) {
      const machine = getMachine(session.machineId);
      const name = machine ? getActivity(machine.activityId).label : session.machineId;
      const duration = session.time.minutes;
      activities.add(name);
      const key = `${name}:${duration}`;
      const previous = grouped.get(key);
      grouped.set(key, { name, duration, count: (previous?.count ?? 0) + 1 });
    }
  }
  const labels = detailed ? [
    ...Array.from(grouped.values(), ({ name, count, duration }) => `${name}${count > 1 ? ` × ${count}` : ""} · ${durationLabel(duration)}`),
    ...row.items.slice(activities.size),
  ] : row.items;
  return <span className="customer-visit-items">{labels.join(", ") || "—"}</span>;
}

function VisitStatus({ row }: { row: RegisterRow }) {
  return <span className="register-status"><strong data-status={row.status}>{row.status}</strong>
    {row.due > 0 && <small>{money(row.due)} left</small>}{row.credit > 0 && <small>{money(row.credit)} credit</small>}
  </span>;
}

export function VisitTable({ orders, openBill, openProfile }: {
  orders: Order[]; openBill: (id: string) => void; openProfile?: (id: string) => void;
}) {
  const rows = registerRows(orders);
  const history = !openProfile;
  function links(row: RegisterRow) {
    return <><button type="button" className="text-button customer-action customer-row-action" onClick={() => openBill(row.order.id)}
      aria-label={`View bill #${row.order.number}`}>{history ? `#${row.order.number}` : "View bill"}</button>
      {openProfile && row.order.customerId && <button type="button" className="text-button customer-action" onClick={() => openProfile(row.order.customerId!)}
        aria-label={`View history for ${row.name}`}>View history</button>}</>;
  }

  const customer = (row: RegisterRow) => <div className="customer-visit-name">
    <CustomerPhone id={row.order.customerId ?? ""} orderId={row.order.id} name={row.name} hasPhone={row.order.hasCustomerPhone ?? Boolean(row.order.draft.phone)} />
    {!row.order.customerId && <small className="muted">Unlinked</small>}
  </div>;

  return <>
    <div className="panel customer-table-shell">
      <table className="customer-table customer-visit-table" aria-label={history ? "Visit history" : "Visits by date"}>
        <thead><tr>{(history ? ["Date", "Bill", "Activity and items", "Method", "Billed", "Status"]
          : ["Customer", "Visit time", "Activity and items", "Billed", "Status", "History"]).map((name) => <th key={name} scope="col" className={name === "Billed" || name === "Total billed" ? "customer-amount" : undefined}>{name}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.order.id} onClick={(event) => activate(event, () => openBill(row.order.id))}>
          {history ? <><td>{registerDateLabel(registerDay(row.order.startedAt))}</td><td>{links(row)}</td></>
            : <><td>{customer(row)}</td><td>{registerTime(row.order.startedAt)}</td></>}
          <td><VisitItems row={row} detailed={history} /></td>
          {history && <td>{row.method}</td>}
          <td className="customer-amount"><strong>{money(row.order.finalPaise)}</strong></td>
          <td><VisitStatus row={row} /></td>
          {!history && <td className="customer-row-links">{links(row)}</td>}
        </tr>)}</tbody>
      </table>
    </div>
    <ul className="customer-mobile-list" aria-label={history ? "Visit history" : "Visits by date"}>
      {rows.map((row) => <li className="panel customer-mobile-card" key={row.order.id} onClick={(event) => activate(event, () => openBill(row.order.id))}>
        {history ? <strong>{registerDateLabel(registerDay(row.order.startedAt))}</strong> : customer(row)}
        <BillMoney billed={row.order.finalPaise} due={row.due} />
        <VisitItems row={row} detailed={history} /><VisitStatus row={{ ...row, due: 0 }} />
        <div className="customer-card-bottom"><small>{registerTime(row.order.startedAt)}{history && ` · ${row.method}`}</small><div className="customer-row-links">{links(row)}</div></div>
      </li>)}
    </ul>
  </>;
}
