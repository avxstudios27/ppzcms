import { Artwork } from "@/components/portal/artwork";
import { getActivity, getMachine } from "@/lib/catalog";
import type { Order } from "@/lib/counter-types";
import { activeSession, machineName } from "@/lib/floor";
import { durationLabel, MAGGI_PAISE, money, tokensPrice } from "@/lib/pricing";

export function OrderSummary({ order, highlighted, onSelect, onExtras }: {
  order: Order;
  highlighted?: string[];
  onSelect?: (id: string) => void;
  onExtras?: () => void;
}) {
  const { extras, override, selections } = order.draft;
  const paid = order.payments.reduce((total, payment) => total + payment.paise, 0);
  const count = order.sessions.length;
  return (
    <section className="floor-workspace-panel floor-order-summary" aria-label={`Order #${order.number}`}>
      <div className="bill-row"><h3>{order.draft.customerName}</h3><strong className="muted">#{order.number}</strong></div>
      <p className="muted">{count > 1 ? `Group session / ${count} machines` : count === 1 ? "Single session" : "Food & coins"}</p>
      {count > 0 && <ul>
        {order.sessions.map((session) => (
          <li className={`floor-summary-machine ${highlighted?.includes(session.id) ? "highlight" : ""}`} key={session.id}>
            <Artwork name={getMachine(session.machineId)!.activityId} size={62} />
            <div><strong>{machineName(session.machineId)}</strong><small>{durationLabel(session.time.minutes)} · {money(session.paise)}{!activeSession(session) && " · Ended"}</small></div>
            {onSelect && activeSession(session)
              ? <button className="outline-button" type="button" aria-pressed={Boolean(highlighted?.includes(session.id))} onClick={() => onSelect(session.id)}>Extend</button>
              : <strong className="numeric">{money(session.paise)}</strong>}
          </li>
        ))}
      </ul>}
      <dl className="floor-dialog-totals">
        {selections.filter(({ controllers }) => controllers.quantity > 0).map(({ id, activityId, controllers }) =>
          <div className="bill-row" key={id}><dt>{getActivity(activityId).label} controllers × {controllers.quantity}</dt><dd>{money(controllers.paise)}</dd></div>)}
        {extras.maggi > 0 && <div className="bill-row"><dt>Maggi × {extras.maggi}</dt><dd>{money(extras.maggi * MAGGI_PAISE)}</dd></div>}
        {extras.tokens.quantity > 0 && <div className="bill-row"><dt>Arcade coins × {extras.tokens.quantity}</dt><dd>{money(tokensPrice(extras.tokens.quantity, extras.tokens.customPaise) ?? 0)}</dd></div>}
        {override && <div className="bill-row"><dt>Agreed adjustment</dt><dd>{money(override.adjustmentPaise)}</dd></div>}
        <div className="bill-row"><dt>Bill amount</dt><dd>{money(order.finalPaise)}</dd></div>
        {paid > 0 && <div className="bill-row"><dt>Payments received</dt><dd>− {money(paid)}</dd></div>}
        <div className="bill-row balance"><dt>Balance due</dt><dd>{money(order.balancePaise)}</dd></div>
      </dl>
      {onExtras && <button className="outline-button" type="button" onClick={onExtras}><Artwork name="cup" />Food &amp; coins</button>}
    </section>
  );
}
