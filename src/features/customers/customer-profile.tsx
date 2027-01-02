import { useCallback, useState } from "react";
import { Artwork } from "@/components/portal/artwork";
import { usePortalCounter } from "@/components/portal/portal-context";
import type { Order } from "@/lib/counter-types";
import { money } from "@/lib/pricing";
import { CustomerDate, CustomerPagination, CustomerPhone, useToday } from "./customer-controls";
import { VisitTable } from "./customer-tables";
import { useCustomerResource } from "./use-customer-resource";

export function CustomerProfileView({ id, back, openBill }: { id: string; back: () => void; openBill: (id: string, order?: Order) => void }) {
  const { readCustomerHistory, dataRevision, connection } = usePortalCounter();
  const today = useToday();
  const [date, setDate] = useState("");
  const [page, setPage] = useState(0);
  const read = useCallback((signal: AbortSignal) => readCustomerHistory(id, page, date || undefined, signal), [id, page, date, readCustomerHistory]);
  const { data, previous, failed, retry } = useCustomerResource(`${id}:${page}:${date}`, read, 0, dataRevision);
  const customer = (data ?? previous)?.customer;
  return <section className="customer-profile" aria-label="Customer history">
    <button type="button" className="text-button customer-action" onClick={back}><Artwork name="back" size={17} /> Back to customers</button>
    {failed && <div className="error-banner register-inline-alert" role="alert"><span>Couldn’t load customer history</span><button type="button" className="text-button" onClick={retry}>Retry</button></div>}
    {connection === "offline" && <p className="muted" role="status">Offline · Showing the last loaded history.</p>}
    {!customer && !failed && <p className="muted" role="status">Loading customer history…</p>}
    {customer && <>
      <div className="panel customer-profile-header">
        <span className="customer-avatar" aria-hidden="true">{Array.from(customer.name.trim())[0]?.toLocaleUpperCase("en-IN")}</span>
        <div>
          <h1 className="register-title"><CustomerPhone id={id} name={customer.name} hasPhone={customer.hasPhone} /></h1>
          <span className="muted">Customer history · All-time totals</span>
        </div>
      </div>
      <dl className="register-summary panel" aria-label="All-time totals">
        <div><dt>Visits</dt><dd>{customer.visits}</dd></div>
        <div><dt>Total billed</dt><dd>{money(customer.billed)}</dd></div>
        <div><dt>Top activity</dt><dd>{customer.topActivity ?? "—"}</dd></div>
        <div><dt>Amount due</dt><dd className={customer.due ? "register-warning" : undefined}>{money(customer.due)}</dd></div>
      </dl>
      <header className="customer-view-heading"><h2>Visit history</h2>
        <CustomerDate day={date} today={today} optional onChange={(next) => { setDate(next); setPage(0); }} /></header>
      {data ? <>
        {data.orders.length ? <VisitTable orders={data.orders} openBill={(billId) => openBill(billId, data.orders.find(({ id }) => id === billId))} />
          : <div className="panel register-empty"><strong>{date ? "No visits on this date" : "No visits yet"}</strong></div>}
        <CustomerPagination page={page} total={data.total} noun="visit" onChange={setPage} />
      </> : !failed && <p role="status" className="muted">Loading visits…</p>}
    </>}
  </section>;
}
