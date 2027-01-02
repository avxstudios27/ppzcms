"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { Artwork } from "@/components/portal/artwork";
import { usePortalCounter } from "@/components/portal/portal-context";
import { RegisterBill } from "@/features/daily-register/register-bill";
import type { Order } from "@/lib/counter-types";
import { AddCustomer } from "./add-customer";
import { CustomerDate, CustomerPagination, useToday } from "./customer-controls";
import { CustomerProfileView } from "./customer-profile";
import { DirectoryTable, VisitTable } from "./customer-tables";
import { useCustomerResource } from "./use-customer-resource";

export function CustomersPage() {
  const { customerSearch, setCustomerSearch, readCustomers, connection, dataRevision } = usePortalCounter();
  const today = useToday();
  const [byDate, setByDate] = useState(false);
  const [selectedDay, setDay] = useState("");
  const [profileId, setProfileId] = useState("");
  const [selectedBill, setBill] = useState<{ id: string; order?: Order }>();
  const [adding, setAdding] = useState(false);
  const [pageState, setPage] = useState({ key: "", index: 0 });
  const scroll = useRef(0);
  const date = byDate ? selectedDay || today : undefined;
  const query = customerSearch.trim();
  const pageKey = JSON.stringify([query, date]);
  const page = pageState.key === pageKey ? pageState.index : 0;
  const read = useCallback((signal: AbortSignal) => readCustomers(query, page, date, signal), [readCustomers, query, page, date]);
  const { data, failed, retry } = useCustomerResource(byDate && !date ? null : `${pageKey}:${page}`, read, query ? 170 : 0, dataRevision);
  const hasRows = data && (byDate ? data.orders.length : data.customers.length);

  function open(id: string) {
    scroll.current = window.scrollY;
    setAdding(false);
    setProfileId(id);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  function back() {
    setProfileId("");
    requestAnimationFrame(() => window.scrollTo(0, scroll.current));
  }

  return <div className="daily-register customer-page">
    <div hidden={Boolean(profileId)}>
      <header className="register-header">
        <h1 className="register-title">Customers</h1>
        <button type="button" className="primary-button customer-action" onClick={() => setAdding(true)}><Artwork name="plus" size={18} />Add customer</button>
      </header>
      <div className="customer-view-heading">
        <div className="customer-tabs" role="group" aria-label="Customer views">
          <button type="button" className={byDate ? "outline-button" : "primary-button"} aria-pressed={!byDate} onClick={() => { setByDate(false); setPage({ key: "", index: 0 }); }}>All customers</button>
          <button type="button" className={byDate ? "primary-button" : "outline-button"} aria-pressed={byDate} onClick={() => { setByDate(true); setPage({ key: "", index: 0 }); }}>
            <Artwork name="cal" size={17} />By visit date
          </button>
        </div>
        {data && (data.customers.some(({ hasPhone }) => hasPhone) || data.orders.some(({ hasCustomerPhone }) => hasCustomerPhone)) &&
          <span className="muted register-phone-help">Hover over a name to see the phone number</span>}
      </div>
      {byDate && <div className="customer-day-heading">
        <CustomerDate day={date || ""} today={today} onChange={(day) => { setDay(day); setPage({ key: "", index: 0 }); }} />
        {data && <p className="muted">{data.total} {data.total === 1 ? "visit" : "visits"} · {data.distinctCustomers} {data.distinctCustomers === 1 ? "customer" : "customers"}{data.unlinked > 0 && ` · ${data.unlinked} unlinked`}</p>}
      </div>}
      {!byDate && <h2 className="customer-directory-title">Customer directory</h2>}
      {failed && <div className="error-banner register-inline-alert" role="alert"><span>Couldn’t load customers</span><button type="button" className="text-button" onClick={retry}>Retry</button></div>}
      {connection === "offline" && <p className="muted" role="status">{data ? "Offline · Showing the last loaded customers." : "Offline · Reconnect to load customers."}</p>}
      {!data && !failed && connection !== "offline" && <div className="panel register-empty" role="status">Loading customers…</div>}
      {data && (hasRows ? <>
        {byDate ? <VisitTable orders={data.orders} openProfile={open} openBill={(id) => setBill({ id, order: data.orders.find((order) => order.id === id) })} />
          : <DirectoryTable customers={data.customers} open={open} />}
        <CustomerPagination page={page} total={data.total} noun={byDate ? "visit" : "customer"} onChange={(index) => setPage({ key: pageKey, index })} />
      </> : <div className="panel register-empty">
        <strong>{query ? "No matching customers" : byDate ? "No saved customers visited on this date" : "No customers yet"}</strong>
        {query ? <button className="outline-button customer-action" type="button" onClick={() => { setCustomerSearch(""); setPage({ key: "", index: 0 }); }}>Clear search</button>
          : byDate && date ? <Link className="outline-button customer-action" href={`/daily-register/?date=${date}`}>View Daily register</Link> : null}
      </div>)}
    </div>
    {profileId && <CustomerProfileView key={profileId} id={profileId} back={back} openBill={(id, order) => setBill({ id, order })} />}
    {adding && <AddCustomer close={() => setAdding(false)} open={open} />}
    {selectedBill && <RegisterBill key={selectedBill.id} id={selectedBill.id} initial={selectedBill.order} dayUnavailable={false} onClose={() => setBill(undefined)} />}
  </div>;
}
