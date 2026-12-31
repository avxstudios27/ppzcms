import { useRef, useState } from "react";
import { Dialog } from "@/components/portal/dialog";
import { ExtrasDialog } from "@/features/new-entry/extra-dialogs";
import { getActivity } from "@/lib/catalog";
import type { FloorAction, Order } from "@/lib/counter-types";
import { activeSession, floorStatus, indiaTime, machineName } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { durationLabel, MAGGI_PAISE, money, tokensPrice } from "@/lib/pricing";
import { ExtendDialog } from "./extend-dialog";
import { CheckoutDialog } from "./checkout-dialog";
import { stateLabel } from "./machine-card";

export type OrderView =
  | { kind: "bill"; highlight?: string[] }
  | { kind: "extend" | "end"; ids: string[]; back?: boolean }
  | { kind: "extras" | "payment" };

export function OrderDialog({ order, view, onView, onClose, onApply }: {
  order: Order;
  view: OrderView;
  onView: (view: OrderView) => void;
  onClose: () => void;
  onApply: (action: FloorAction) => Promise<string | void>;
}) {
  const closeView = () => onView({ kind: "bill" });
  const finish = async (action: FloorAction) => {
    const error = await onApply(action);
    if (!error) closeView();
    return error;
  };

  switch (view.kind) {
    case "extend":
      return <ExtendDialog order={order} initial={view.ids} onExtras={() => onView({ kind: "extras" })} onApply={finish} onClose={view.back ? closeView : onClose} />;
    case "end":
      return <EndDialog order={order} ids={view.ids} onApply={finish} onClose={view.back ? closeView : onClose} />;
    case "extras":
      return <ExtrasDialog extras={order.draft.extras} onApply={(extras) => finish({ kind: "extras", extras })} onClose={closeView} />;
    case "payment":
      return <CheckoutDialog order={order} onApply={finish} onClose={closeView} />;
    case "bill":
      return <BillView order={order} highlight={view.highlight} onView={onView} onClose={onClose} />;
  }
}

function BillView({ order, highlight, onView, onClose }: {
  order: Order;
  highlight?: string[];
  onView: (view: OrderView) => void;
  onClose: () => void;
}) {
  const now = useFloorClock();
  const active = order.sessions.filter(activeSession);
  const { extras, override, selections } = order.draft;
  const paid = order.payments.reduce((total, payment) => total + payment.paise, 0);

  return (
    <Dialog orderId={order.id} title={`Bill #${order.number}`} onClose={onClose} className="floor-bill-dialog">
      <div className="dialog-body scoped-form">
        <div className="bill-row"><strong>{order.draft.customerName}</strong>
          <span className={`floor-badge ${order.balancePaise === 0 ? "available" : "ending"}`}>{order.balancePaise === 0 ? "Paid" : paid > 0 ? "Partial" : "Outstanding"}</span>
        </div>
        <ul className="floor-bill-lines">
          {order.sessions.map((session) => (
            <li className={`floor-dialog-line ${highlight?.includes(session.id) ? "highlight" : ""}`} key={session.id}>
              <div className="bill-row"><strong>{machineName(session.machineId)}</strong><strong>{money(session.paise)}</strong></div>
              <div className="bill-row muted"><span>{durationLabel(session.time.minutes)}{session.time.manual && ` · ${session.time.manual.reason}`}</span><span>{activeSession(session) ? stateLabel[floorStatus(session, now)] : "Ended"}</span></div>
              {activeSession(session) && <div className="floor-toast-actions">
                <button className="text-button" type="button" onClick={() => onView({ kind: "extend", ids: [session.id], back: true })}>Extend {machineName(session.machineId)}</button>
                <button className="text-button" type="button" onClick={() => onView({ kind: "end", ids: [session.id], back: true })}>End play</button>
              </div>}
            </li>
          ))}
        </ul>
        {active.length > 1 && <div className="floor-toast-actions">
          <button className="outline-button" type="button" onClick={() => onView({ kind: "extend", ids: active.map(({ id }) => id), back: true })}>Extend sessions</button>
          <button className="outline-button" type="button" onClick={() => onView({ kind: "end", ids: active.map(({ id }) => id), back: true })}>End all play</button>
        </div>}
        <dl className="floor-dialog-totals">
          {selections.filter(({ controllers }) => controllers.quantity > 0).map(({ id, activityId, controllers }) =>
            <div className="bill-row" key={id}><dt>{getActivity(activityId).label} extra controllers × {controllers.quantity}</dt><dd>{money(controllers.paise)}</dd></div>)}
          {extras.maggi > 0 && <div className="bill-row"><dt>Maggi × {extras.maggi}</dt><dd>{money(extras.maggi * MAGGI_PAISE)}</dd></div>}
          {extras.tokens.quantity > 0 && <div className="bill-row"><dt>Arcade coins × {extras.tokens.quantity}</dt><dd>{money(tokensPrice(extras.tokens.quantity, extras.tokens.customPaise) ?? 0)}</dd></div>}
          {override && <>
            <div className="bill-row"><dt>Calculated charge</dt><dd>{money(order.calculatedPaise)}</dd></div>
            <div className="bill-row"><dt>Agreed bill adjustment</dt><dd>{money(override.adjustmentPaise)}</dd></div>
          </>}
          <div className="bill-row"><dt>Total amount</dt><dd>{money(order.finalPaise)}</dd></div>
          {order.payments.map((payment) => <div className="bill-row muted" key={payment.id}><dt>{payment.method} received · {indiaTime.format(payment.receivedAt ?? order.startedAt)}</dt><dd>{money(payment.paise)}</dd></div>)}
          <div className="bill-row balance"><dt>Remaining balance</dt><dd>{money(order.balancePaise)}</dd></div>
        </dl>
        <div className="dialog-actions">
          <button className="outline-button" type="button" onClick={() => onView({ kind: "extras" })}>Food &amp; coins</button>
          <button className="primary-button" type="button" disabled={order.balancePaise <= 0} onClick={() => onView({ kind: "payment" })}>Record payment</button>
        </div>
      </div>
    </Dialog>
  );
}

function EndDialog({ order, ids, onClose, onApply }: {
  order: Order;
  ids: string[];
  onClose: () => void;
  onApply: (action: FloorAction) => Promise<string | void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try { setError(await onApply({ kind: "end", ids }) ?? ""); }
    finally { setBusy(false); submitting.current = false; }
  }

  return (
    <Dialog orderId={order.id} title={ids.length > 1 ? "End all play" : "End play"} onClose={busy ? () => {} : onClose}>
      <div className="dialog-body scoped-form">
        <p>Release {order.sessions.filter(({ id }) => ids.includes(id)).map(({ machineId }) => machineName(machineId)).join(", ")} for {order.draft.customerName} · #{order.number}?</p>
        <p className="muted">Remaining balance {money(order.balancePaise)} stays on this bill.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="outline-button" type="button" disabled={busy} onClick={onClose} data-initial-focus>Cancel</button>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? "Saving…" : "Confirm end play"}</button>
        </div>
      </div>
    </Dialog>
  );
}
