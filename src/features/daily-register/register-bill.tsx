import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/portal/dialog";
import { usePortalCounter } from "@/components/portal/portal-context";
import { DrawerFooter, DrawerHeader, PaymentFields, Row } from "@/features/live-floor/drawer-controls";
import { Charges } from "@/features/live-floor/manage-drawer";
import { useNotifications } from "@/features/notifications/provider";
import type { FloorCommand, Order, RecordedPayment } from "@/lib/counter-types";
import { activeSession } from "@/lib/floor";
import { CounterError } from "@/lib/order";
import { money } from "@/lib/pricing";
import { billAmounts, orderReceipts, type CollectionAttempt } from "@/lib/register";
import { registerDateLabel, registerDay, registerTime } from "@/lib/register-date";

function hasPayment(bill: Order, attempt: CollectionAttempt) {
  return attempt.payments.every(({ id }) => bill.payments.some((payment) => payment.id === id));
}

function receivedMessage(payments: RecordedPayment[]) {
  return `${money(payments.reduce((sum, payment) => sum + payment.paise, 0))} received.`;
}

function newer(base: Order | undefined, update: Order | undefined) {
  if (!base || (update && (update.version ?? 0) >= (base.version ?? 0))) return update;
  return base;
}

export function RegisterBill({ id, initial, dayUnavailable, onClose }: {
  id: string;
  initial?: Order;
  dayUnavailable: boolean;
  onClose: () => void;
}) {
  const { readBill, dataRevision, connection, mutate, registerAttempts: attempts, registerPaymentDrafts, saveRegisterPaymentDraft } = usePortalCounter();
  const { openSession } = useNotifications();
  const [fresh, setFresh] = useState<Order>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [collecting, setCollecting] = useState(Boolean(registerPaymentDrafts[id]));
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const order = newer(initial, fresh);
  const writable = !dayUnavailable && !failed && (connection === "connected" || connection === "polling");

  useEffect(() => {
    const controller = new AbortController();
    readBill(id, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])).then((bill) => {
      if (controller.signal.aborted) return;
      setFresh((current) => newer(current, bill));
      setFailed(false);
      const attempt = attempts.current.get(id);
      if (attempt && hasPayment(bill, attempt)) {
        attempts.current.delete(id);
        saveRegisterPaymentDraft(id);
        setUncertain(false);
        setNotice(receivedMessage(attempt.payments));
        setCollecting(false);
      } else if (attempt) {
        setUncertain(true);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, readBill, retry, dataRevision, attempts, saveRegisterPaymentDraft]);

  function close() {
    if (inFlight.current) return;
    onClose();
  }

  async function collect(payments: RecordedPayment[]) {
    if (!order || !writable || inFlight.current) return "Reconnect before collecting payment.";
    inFlight.current = true;
    setNotice("");
    const key = JSON.stringify(payments.map(({ method, paise }) => [method, paise]));
    let attempt = attempts.current.get(id);
    let current = order;

    function confirmed(bill: Order, received: RecordedPayment[]) {
      attempts.current.delete(id);
      saveRegisterPaymentDraft(id);
      setFresh((current) => newer(current, bill));
      setUncertain(false);
      setNotice(receivedMessage(received));
      setCollecting(false);
    }

    try {
      if (attempt) {
        try { current = await readBill(id, AbortSignal.timeout(10_000)); }
        catch { return "Couldn’t verify the previous payment. Check the connection and retry this payment."; }
        setFresh((latest) => newer(latest, current));
        if (hasPayment(current, attempt)) {
          confirmed(current, attempt.payments);
          return;
        }
        if ((current.version ?? 0) !== attempt.command.version) {
          attempts.current.delete(id);
          setUncertain(false);
          return current.balancePaise === 0
            ? "This bill was already settled at another counter."
            : "This bill changed at another counter. Review the new amount left and confirm again.";
        }
        if (key !== attempt.key) return "Retry with the original amounts to verify the earlier payment first.";
      } else {
        const action: FloorCommand["action"] = payments.length === 1
          ? { kind: "payment", payment: payments[0] } : { kind: "payments", payments };
        attempt = { key, payments, command: { id: crypto.randomUUID(), orderId: id, version: order.version ?? 0, action } };
        attempts.current.set(id, attempt);
      }
      const saved = await mutate(attempt.command);
      confirmed(saved, attempt.payments);
    } catch (error) {
      const message = error instanceof CounterError ? error.message : "";
      if (message.toLowerCase().includes("bill changed")) {
        attempts.current.delete(id);
        setUncertain(false);
        setRetry((value) => value + 1);
        setNotice("This bill changed at another counter. Review the updated balance before confirming again.");
        return "This bill changed at another counter. Review the updated balance before confirming again.";
      }
      setUncertain(true);
      return "Couldn’t confirm payment. Your amounts are here. Retry to check whether payment was recorded.";
    } finally {
      inFlight.current = false;
    }
  }

  const amounts = order && billAmounts(order);
  const canManage = order?.sessions.some(activeSession);
  const showPayment = collecting && amounts && amounts.due > 0;
  return <Dialog drawer title={order ? `Bill #${order.number}` : "Bill details"} orderId={id} className="counter-drawer" onClose={close}>
    <div className="counter-pane">
      <DrawerHeader title={showPayment ? "Add payment" : order ? `Bill #${order.number}` : "Bill details"} onClose={close}
        onBack={showPayment ? () => { if (!inFlight.current) setCollecting(false); } : undefined} />
      <div className="drawer-content drawer-fields register-bill">
        {failed && <div role="alert" className="error-banner register-inline-alert">Couldn’t refresh the bill. <button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>}
        {!order && !failed && <p role="status" className="muted">Loading bill…</p>}
        {order && amounts && <>
          <div className="drawer-customer">
            <h3>{order.draft.customerName.trim() || "Walk-in"}</h3>
            <p className="muted">#{order.number} · {registerDateLabel(registerDay(order.startedAt))} · {registerTime(order.startedAt)}</p>
          </div>
          {!showPayment && <section className="drawer-fields drawer-bill" aria-label="Items"><h3>Items</h3><Charges order={order} includeSessions /></section>}
          <section className="drawer-fields drawer-bill" aria-label="Payment history">
            <h3>Payment history</h3>
            {order.payments.length === 0 && <p className="muted">No payments received.</p>}
            {orderReceipts(order).map((receipt) => <Row key={receipt.id} label={<>
              {receipt.refund ? `Refund · ${receipt.method}` : receipt.method}
              <small>{registerDateLabel(registerDay(receipt.receivedAt))} · {registerTime(receipt.receivedAt)}</small>
              {receipt.reason && <small>{receipt.reason}</small>}
            </>}>{money(receipt.paise)}</Row>)}
            <Row label="Bill total">{money(order.finalPaise)}</Row>
            <Row label="Total received">{money(amounts.received)}</Row>
          </section>
          <div className="drawer-collect"><span>{amounts.credit ? "Credit on bill" : "Amount left"}</span><strong>{money(amounts.credit || amounts.due)}</strong></div>
          {(notice || (collecting && amounts.due === 0)) && <p className="register-bill-notice" role="status">{notice || "This bill is already settled. Review its payment history."}</p>}
          {uncertain && <div className="error-banner register-inline-alert" role="status">
            <span>A payment response is pending.</span><button className="text-button" type="button" onClick={() => setRetry((value) => value + 1)}>Verify payment</button>
          </div>}
          {!writable && amounts.due > 0 && <p className="field-error" role="status">Refresh the connection before collecting payment.</p>}
          {showPayment ? <PaymentFields ceiling={amounts.due} label={(paise) => `Confirm ${money(paise)} received`} onConfirm={collect} disabled={!writable} initialDraft={registerPaymentDrafts[id]} onDraftChange={(draft) => saveRegisterPaymentDraft(id, draft)} /> : (amounts.due > 0 || canManage) && <DrawerFooter>
            {amounts.due > 0 && <button type="button" className="primary-button" disabled={!writable} onClick={() => setCollecting(true)}>Add payment</button>}
            {canManage && <button type="button" className="outline-button" onClick={() => {
              onClose();
              openSession({ orderId: order.id, view: "bill" });
            }}>Manage session</button>}
          </DrawerFooter>}
        </>}
      </div>
    </div>
  </Dialog>;
}
