"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import { usePortalCounter } from "@/components/portal/portal-context";
import { activeSession, floorStatus, indiaTime, machineName } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { getActivity, machines } from "@/lib/catalog";
import type { FloorAction, FloorCommand, Order } from "@/lib/counter-types";
import { CounterError } from "@/lib/order";
import { getBill, money } from "@/lib/pricing";
import { SoundControl } from "@/features/notifications/notification-ui";
import { useNotifications } from "@/features/notifications/provider";
import { ArcadeCard, MachineCard, type Occupant } from "./machine-card";
import { OrderDialog, type OrderView } from "./order-dialog";

const legend = [
  { id: "playing", label: "playing" },
  { id: "ending", label: "ending soon" },
  { id: "available", label: "available" },
  { id: "expired", label: "time up" },
] as const;

export function LiveFloor() {
  const router = useRouter();
  const now = useFloorClock();
  const counter = usePortalCounter();
  const { request, closeSession } = useNotifications();
  const [selection, setSelection] = useState<{ orderId: string; view: OrderView } | null>(null);
  const [draftMachine, setDraftMachine] = useState<string | null>(null);
  const operation = useRef<{ key: string; command: FloorCommand } | null>(null);
  const orderId = selection?.orderId ?? request?.orderId;
  const view: OrderView = selection?.view ?? (request?.view === "extend"
    ? { kind: "extend", ids: request.sessionIds ?? [] }
    : { kind: "bill", highlight: request?.sessionIds });

  const order = counter.orders.find(({ id }) => id === orderId);
  const occupied = new Map<string, Occupant>();
  for (const item of counter.orders) {
    for (const session of item.sessions.filter(activeSession)) occupied.set(session.machineId, { session, order: item });
  }
  const counts = { playing: 0, ending: 0, available: 0, expired: 0 };
  for (const machine of machines) counts[floorStatus(occupied.get(machine.id)?.session, now)]++;
  const unpaidEnded = counter.orders.filter((item) => item.balancePaise > 0 && !item.sessions.some(activeSession));
  const connection = counter.connection;

  function openBill(id: string, mode: OrderView = { kind: "bill" }) {
    operation.current = null;
    closeSession();
    setSelection({ orderId: id, view: mode });
  }

  function closeBill() {
    operation.current = null;
    setSelection(null);
    closeSession();
  }

  async function saveAction(action: FloorAction) {
    if (!order) return "The selected bill is unavailable.";
    const key = JSON.stringify([order.id, action]);
    const previous = operation.current;
    const command = previous?.key === key ? previous.command : {
      id: crypto.randomUUID(), orderId: order.id, version: order.version ?? 0, action,
    };
    operation.current = { key, command };
    try {
      await counter.mutate(command);
      operation.current = null;
    } catch (error) {
      const message = error instanceof CounterError ? error.message : "The action could not be confirmed. Retry when connected.";
      if (message.includes("bill changed")) operation.current = null;
      return message;
    }
  }

  async function prepare(id: string) {
    if (await counter.prepareMachine(id)) {
      setDraftMachine(null);
      router.push("/new-entry/");
    }
  }

  function startMachine(id: string) {
    const draft = counter.draft;
    const hasDraft = draft && (draft.customerName.trim() || draft.phone.trim() || getBill(draft).hasItems || draft.payments.length);
    if (hasDraft && !counter.confirmation) setDraftMachine(id);
    else void prepare(id);
  }

  return (
    <>
      <div className="floor-heading">
        <div>
          <h1>Live floor</h1>
          {counter.draft && <div className="floor-header-status">
            <ul className="floor-legend" aria-label="Timed machine counts">
              {legend.map(({ id, label }) => <li className={id} key={id}><i aria-hidden="true" />{counts[id]} {label}</li>)}
            </ul>
            <div className="floor-connection" role="status">
              <span className={`connection-dot ${connection === "connected" || connection === "polling" ? connection : ""}`} />
              {counter.demo ? "Local demo" : connection === "connected" ? "Connected" : connection === "polling" ? "Live updates delayed" : connection === "offline" ? "Offline" : connection === "save failed" ? "Save failed" : "Reconnecting"}
            </div>
          </div>}
        </div>
        <div className="floor-header-actions">
          <SoundControl />
          <button className="outline-button floor-header-button" type="button" disabled title="Add food or coins to an open bill"><Artwork name="flash" />Quick sale</button>
          <Link className="primary-button floor-header-button" href="/new-entry/"><Artwork name="plus" />New entry</Link>
        </div>
      </div>

      {counter.error && <div className="error-banner" role="alert">{counter.error}
        {!counter.draft && <button className="text-button" type="button" onClick={counter.retry}>Try again</button>}
      </div>}
      {!counter.draft ? <p className="muted" role="status">Opening floor…</p> : (
        <>
          <section className="floor-grid" aria-label="Machines">
            {machines.map((machine) => {
              const guest = occupied.get(machine.id);
              return (
                <MachineCard key={machine.id} machine={machine} occupant={guest} now={now}
                  onStart={() => startMachine(machine.id)}
                  onExtend={() => guest && openBill(guest.order.id, { kind: "extend", ids: [guest.session.id] })}
                  onBill={() => guest && openBill(guest.order.id, { kind: "bill", highlight: [guest.session.id] })}
                  onEnd={() => guest && openBill(guest.order.id, { kind: "end", ids: [guest.session.id] })}
                />
              );
            })}
            <ArcadeCard onSell={async () => {
              if (!counter.confirmation || await counter.newEntry()) {
                counter.setOpenFood(true);
                router.push("/new-entry/");
              }
            }} />
          </section>
          <RecentPayments orders={counter.orders} onBill={openBill} />
          {unpaidEnded.length > 0 && (
            <section className="panel floor-payments" aria-labelledby="unpaid-bills">
              <h2 id="unpaid-bills">Outstanding bills</h2>
              <ul>{unpaidEnded.map((item) =>
                <li className="bill-row floor-outstanding" key={item.id}>
                  <button className="text-button" type="button" onClick={() => openBill(item.id)}>#{item.number} · {item.draft.customerName}</button>
                  <strong>{money(item.balancePaise)}</strong>
                </li>)}</ul>
            </section>
          )}
        </>
      )}

      {draftMachine && (
        <Dialog title="New entry draft" onClose={() => setDraftMachine(null)}>
          <div className="dialog-body scoped-form">
            <p>There’s an unfinished entry. Add {machineName(draftMachine)} to that draft or open it as it is.</p>
            {counter.draft?.override && <p className="muted">Adding this machine keeps the existing agreed bill total. Review it in New entry before starting.</p>}
            {counter.error && <p className="field-error" role="alert">{counter.error}</p>}
            <div className="dialog-actions">
              <Link className="outline-button" href="/new-entry/">Open current draft</Link>
              <button className="primary-button" type="button" disabled={counter.busy} onClick={() => void prepare(draftMachine)}>Add to current draft</button>
            </div>
          </div>
        </Dialog>
      )}

      {order && orderId ? <OrderDialog key={`${orderId}-${view.kind}`} order={order} view={view}
        onView={(next) => { closeSession(); setSelection({ orderId, view: next }); }}
        onClose={closeBill} onApply={saveAction}
      /> : orderId && (
        <Dialog title="Bill unavailable" onClose={closeBill}>
          <div className="dialog-body"><p>This bill is not in the current counter snapshot.</p></div>
        </Dialog>
      )}
    </>
  );
}

function RecentPayments({ orders, onBill }: { orders: Order[]; onBill: (id: string) => void }) {
  const recent = orders.flatMap((order) => order.payments.map((payment) => ({
    order, payment, received: payment.receivedAt ?? order.startedAt,
  }))).sort((left, right) => right.received - left.received || right.payment.id.localeCompare(left.payment.id)).slice(0, 5);

  return (
    <section className="panel floor-payments" aria-labelledby="recent-payments">
      <div className="floor-section-heading">
        <h2 id="recent-payments">Recent payments</h2>
        <button className="text-button" type="button" disabled>Open daily register</button>
      </div>
      {recent.length === 0 ? <p className="muted floor-empty">No payments have been recorded yet.</p> : (
        <div className="payment-table-scroll" tabIndex={0} role="region" aria-label="Recent payment records">
          <table>
            <thead><tr>{["Bill", "Customer", "Activity", "Time", "Method", "Total", "Status"].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
            <tbody>{recent.map(({ order, payment, received }) => (
              <tr key={payment.id}>
                <td><button className="text-button" type="button" onClick={() => onBill(order.id)}>#{order.number}</button></td>
                <td>{order.draft.customerName}</td>
                <td>{[...new Set(order.draft.selections.filter(({ machines }) => machines.length).map(({ activityId }) => getActivity(activityId).label))].join(", ") || "Food & coins"}</td>
                <td>{indiaTime.format(received)}</td>
                <td>{payment.method}</td>
                <td>{money(payment.paise)}</td>
                <td><span className={`floor-badge ${order.balancePaise > 0 ? "ending" : "available"}`}>{order.balancePaise > 0 ? "Partial" : "Paid"}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
