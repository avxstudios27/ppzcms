"use client";

import Link from "next/link";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import { usePortalCounter } from "@/components/portal/portal-context";
import { activeSession, floorStatus, indiaTime } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { createDraft, getActivity, machines } from "@/lib/catalog";
import type { Draft, FloorAction, FloorCommand, Order } from "@/lib/counter-types";
import { CounterError } from "@/lib/order";
import { paymentStatus } from "@/lib/food";
import { getBill, money } from "@/lib/pricing";
import { SoundControl } from "@/features/notifications/notification-ui";
import { useNotifications } from "@/features/notifications/provider";
import { ArcadeCard, MachineCard, type Occupant } from "./machine-card";
import { DrawerHeader } from "./drawer-controls";
import { EntryDrawer, QuickSaleDrawer } from "./entry-drawer";
import { ManageDrawer, type ManageMode } from "./manage-drawer";

const legend = [
  { id: "playing", label: "playing" },
  { id: "ending", label: "ending soon" },
  { id: "available", label: "available" },
  { id: "expired", label: "time up" },
] as const;

type Workspace =
  | { kind: "start"; machineId: string; existingDraft: boolean }
  | { kind: "order"; orderId: string; mode: ManageMode; ids: string[] }
  | { kind: "coins" };

export function LiveFloor() {
  const counter = usePortalCounter();
  const latestCounter = useRef(counter);
  useLayoutEffect(() => { latestCounter.current = counter; }, [counter]);
  const { request, closeSession } = useNotifications();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [sale, setSale] = useState<Draft>(() => ({ ...createDraft(0), selections: [] }));
  const [message, setMessage] = useState("");
  const [drawerMessage, setDrawerMessage] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const mainPane = useRef<HTMLDivElement>(null);
  const alertPane = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!drawerMessage) return;
    const timer = window.setTimeout(() => setDrawerMessage(""), 4_000);
    return () => clearTimeout(timer);
  }, [drawerMessage]);
  const prepareInFlight = useRef(false);
  const operation = useRef(new Map<string, { key: string; command: FloorCommand }>());
  const occupied = useMemo(() => {
    const entries = new Map<string, Occupant>();
    for (const order of counter.orders) {
      for (const session of order.sessions.filter(activeSession)) entries.set(session.machineId, { session, order });
    }
    return entries;
  }, [counter.orders]);

  const unpaidEnded = counter.orders.filter((item) => item.balancePaise > 0 && !item.sessions.some(activeSession));
  const connection = counter.connection;
  const workingOrder = workspace?.kind === "order" ? counter.orders.find(({ id }) => id === workspace.orderId) : undefined;
  const alertOrder = request ? counter.orders.find(({ id }) => id === request.orderId) : undefined;
  const drawerOpen = Boolean(workspace || counter.quickSale || request);
  const openBill = useCallback((id: string, mode: ManageMode = "manage", ids: string[] = []) => {
    setWorkspace({ kind: "order", orderId: id, mode, ids });
  }, []);
  const openArcade = useCallback(() => setWorkspace({ kind: "coins" }), []);

  function closeDrawer() {
    setDrawerMessage("");
    setConfirmClose(false);
    if (request) {
      closeSession();
      requestAnimationFrame(() => {
        if (lastFocus.current?.isConnected) lastFocus.current.focus();
      });
    } else {
      setWorkspace(null);
      counter.setQuickSale(false);
    }
  }

  function requestClose() {
    const active = request ? alertPane.current : mainPane.current;
    if (active?.querySelector('[data-drawer-dirty="true"]')) setConfirmClose(true);
    else closeDrawer();
  }

  function finish(text: string) {
    setMessage(text);
    closeDrawer();
  }

  async function apply(order: Order, action: FloorAction) {
    const key = JSON.stringify([order.id, action]);
    const previous = operation.current.get(order.id);
    const command = previous?.key === key ? previous.command : {
      id: crypto.randomUUID(), orderId: order.id, version: order.version ?? 0, action,
    };
    operation.current.set(order.id, { key, command });
    try {
      await counter.mutate(command);
      operation.current.delete(order.id);
    } catch (error) {
      const message = error instanceof CounterError ? error.message : "Couldn't save. Check your connection and try again.";
      if (message.includes("bill changed")) operation.current.delete(order.id);
      return message;
    }
  }

  const startMachine = useCallback(async (id: string) => {
    const counter = latestCounter.current;
    if (!counter.draft || prepareInFlight.current || counter.busy) return;
    const draft = counter.draft;
    const unfinished = Boolean(!counter.confirmation && (draft.customerName.trim() || draft.phone.trim() || getBill(draft).hasItems || draft.payments.length));
    if (unfinished) {
      setWorkspace({ kind: "start", machineId: id, existingDraft: !draft.selections.some(({ machines }) => machines.some(({ machineId }) => machineId === id)) });
      return;
    }
    prepareInFlight.current = true;
    try {
      if (await counter.prepareMachine(id)) setWorkspace({ kind: "start", machineId: id, existingDraft: false });
    } finally {
      prepareInFlight.current = false;
    }
  }, []);

  function renderSale(coinsFirst: boolean) {
    return <QuickSaleDrawer draft={sale} onChange={setSale} coinsFirst={coinsFirst} onClose={closeDrawer} onSaved={(text) => {
      setSale({ ...createDraft(0), selections: [] });
      finish(text);
    }} onAttach={(order, draft) => apply(order, {
      kind: "food", picks: draft.food ?? [],
      ...(draft.extras.tokens.quantity ? { tokens: draft.extras.tokens } : {}),
    })} />;
  }

  const title = request || workspace?.kind === "order" ? "Manage session" : workspace?.kind === "start" ? "Start session" : workspace?.kind === "coins" ? "Sell coins" : "Quick sale";
  return <>
    <div className="floor-heading">
      <div>
        <h1>Live floor</h1>
        {counter.draft && <div className="floor-header-status">
          <FloorLegend occupied={occupied} />
          <div className="floor-connection" role="status">
            <span className={`connection-dot ${connection}`} />
            {counter.demo ? "Local demo" : connection === "connected" ? "Connected" : connection === "polling" ? "Reconnecting · Refreshing every 5s" : connection === "offline" ? "Offline" : "Reconnecting"}
          </div>
        </div>}
      </div>
      <div className="floor-header-actions">
        <SoundControl />
        <button className="outline-button floor-header-button" type="button" disabled={!counter.draft} onClick={() => counter.setQuickSale(true)}><Artwork name="flash" />Quick sale</button>
      </div>
    </div>
    {message && <div className="floor-success" role="status">{message}<button type="button" className="icon-button" aria-label="Dismiss message" onClick={() => setMessage("")}><Artwork name="x" size={16} /></button></div>}
    {counter.error && !drawerOpen && <div className="error-banner" role="alert">{counter.error}
      {!counter.draft && <button className="text-button" type="button" onClick={counter.retry}>Try again</button>}
    </div>}
    {!counter.draft ? <p className="muted" role="status">Opening floor…</p> : <>
      <MachineGrid occupied={occupied} onStart={startMachine} onBill={openBill} onArcade={openArcade} />
      <RecentPayments orders={counter.orders} onBill={openBill} />
      {unpaidEnded.length > 0 && <section className="panel floor-payments" aria-labelledby="unpaid-bills">
        <h2 id="unpaid-bills">Outstanding bills</h2>
        <ul>{unpaidEnded.map((item) => <li className="bill-row floor-outstanding" key={item.id}>
          <button className="text-button" type="button" onClick={() => openBill(item.id)}>#{item.number} · {item.draft.customerName}</button>
          <strong>{money(item.balancePaise)}</strong>
        </li>)}</ul>
      </section>}
    </>}
    {drawerOpen && <Dialog drawer className="counter-drawer" title={title} orderId={alertOrder?.id ?? workingOrder?.id} onClose={confirmClose ? () => setConfirmClose(false) : requestClose}>
      <div className="counter-pane" hidden={Boolean(request) || confirmClose} ref={mainPane} onFocusCapture={(event) => {
        lastFocus.current = event.target;
      }}>
        {workspace?.kind === "start" && <EntryDrawer machineId={workspace.machineId} existingDraft={workspace.existingDraft} onClose={closeDrawer} onSaved={finish} />}
        {workspace?.kind === "order" && workingOrder && <ManageDrawer key={workingOrder.id} order={workingOrder} mode={workspace.mode} initialIds={workspace.ids}
          onClose={requestClose} onNotice={setDrawerMessage} onFinished={finish} onApply={(action) => apply(workingOrder, action)} />}
        {workspace?.kind === "coins" && renderSale(true)}
        {!workspace && counter.quickSale && renderSale(false)}
      </div>
      {drawerMessage && <div className="counter-drawer-feedback" role="status">{drawerMessage}<button className="icon-button" type="button" aria-label="Dismiss update" onClick={() => setDrawerMessage("")}><Artwork name="x" size={16} /></button></div>}
      {request && <div className="counter-pane" hidden={confirmClose} ref={alertPane} key={`${request.orderId}-${request.view}`}>
        {alertOrder ? <ManageDrawer order={alertOrder} mode={request.view === "extend" ? "extend" : "manage"} initialIds={request.sessionIds ?? []}
          onClose={requestClose} onNotice={setDrawerMessage} onFinished={finish} onApply={(action) => apply(alertOrder, action)} />
          : <><DrawerHeader title="Bill unavailable" onClose={closeDrawer} /><p className="drawer-content">The bill is no longer in the current view.</p></>}
      </div>}
      {confirmClose && <div className="counter-pane">
        <DrawerHeader title="Discard unsaved edits?" onClose={() => setConfirmClose(false)} />
        <div className="drawer-content drawer-fields">
          <p>Your saved bill and sessions stay as they are.</p>
          <button className="primary-button" type="button" onClick={() => setConfirmClose(false)}>Keep editing</button>
          <button className="outline-button" type="button" onClick={closeDrawer}>Discard edits</button>
        </div>
      </div>}
    </Dialog>}
  </>;
}

const MachineGrid = memo(function MachineGrid({ occupied, onStart, onBill, onArcade }: {
  occupied: ReadonlyMap<string, Occupant>;
  onStart: (machineId: string) => Promise<void>;
  onBill: (orderId: string, mode: ManageMode, ids: string[]) => void;
  onArcade: () => void;
}) {
  return (
      <section className="floor-grid" aria-label="Machines">
        {machines.map((machine) => {
          const guest = occupied.get(machine.id);
          return <MachineCard key={machine.id} machine={machine} occupant={guest}
            onStart={() => void onStart(machine.id)}
            onExtend={() => guest && onBill(guest.order.id, "extend", [guest.session.id])}
            onBill={() => guest && onBill(guest.order.id, "manage", [guest.session.id])}
            onEnd={() => guest && onBill(guest.order.id, "checkout", [guest.session.id])}
          />;
        })}
        <ArcadeCard onSell={onArcade} />
      </section>
  );
});

function FloorLegend({ occupied }: { occupied: ReadonlyMap<string, Occupant> }) {
  const now = useFloorClock();
  const counts = { playing: 0, ending: 0, available: 0, expired: 0 };
  for (const machine of machines) counts[floorStatus(occupied.get(machine.id)?.session, now)]++;
  return <ul className="floor-legend" aria-label="Timed machine counts">
    {legend.map(({ id, label }) => <li className={id} key={id}><i aria-hidden="true" />{counts[id]} {label}</li>)}
  </ul>;
}

function RecentPayments({ orders, onBill }: { orders: Order[]; onBill: (id: string) => void }) {
  const recent = orders.flatMap((order) => order.payments.map((payment) => ({
    order, payment, received: payment.receivedAt ?? order.startedAt,
  }))).sort((left, right) => right.received - left.received || right.payment.id.localeCompare(left.payment.id)).slice(0, 5);

  return (
    <section className="panel floor-payments" aria-labelledby="recent-payments">
      <div className="floor-section-heading">
        <h2 id="recent-payments">Recent payments</h2>
        <Link className="text-button" href="/daily-register/">Open daily register</Link>
      </div>
      {recent.length === 0 ? <p className="muted floor-empty">No payments have been recorded yet.</p> : (
        <div className="payment-table-scroll" tabIndex={0} role="region" aria-label="Recent payment records">
          <table>
            <thead><tr>{["Bill", "Customer", "Activity", "Time", "Method", "Payment received", "Bill status"].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
            <tbody>{recent.map(({ order, payment, received }) => (
              <tr key={payment.id}>
                <td><button className="text-button" type="button" onClick={() => onBill(order.id)}>#{order.number}</button></td>
                <td>{order.draft.customerName}</td>
                <td>{[...new Set(order.draft.selections.filter(({ machines }) => machines.length).map(({ activityId }) => getActivity(activityId).label))].join(", ") || "Food & coins"}</td>
                <td>{indiaTime.format(received)}</td>
                <td>{payment.method}</td>
                <td>{money(payment.paise)}</td>
                <td><span className={`floor-badge ${order.balancePaise > 0 ? "ending" : "available"}`}>{paymentStatus(order)}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
