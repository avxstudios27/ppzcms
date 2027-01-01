import { Artwork } from "@/components/portal/artwork";
import { getActivity } from "@/lib/catalog";
import type { Machine, Order, Session } from "@/lib/counter-types";
import { machineName, floorStatus, sessionProgress, timeLeft } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { durationLabel, money } from "@/lib/pricing";

export const stateLabel = { available: "Available", playing: "Playing", ending: "Ending soon", expired: "Time up" };

export interface Occupant {
  session: Session;
  order: Order;
}

export function MachineCard({ machine, occupant, onStart, onExtend, onBill, onEnd }: {
  machine: Machine;
  occupant?: Occupant;
  onStart: () => void;
  onExtend: () => void;
  onBill: () => void;
  onEnd: () => void;
}) {
  const now = useFloorClock();
  const status = floorStatus(occupant?.session, now);
  const name = machineName(machine.id);
  const { short, long } = getActivity(machine.activityId);

  return (
    <article className={`panel floor-card ${status}`} id={`machine-${machine.id}`} aria-label={name}>
      <button className="floor-card-target" type="button" aria-label={`${occupant ? "Manage" : "Start"} ${name}`} onClick={occupant ? onBill : onStart} />
      <header className="floor-card-header">
        <div><h2>{name}</h2><span className={`floor-badge ${status}`}>{stateLabel[status]}</span></div>
        <Artwork name={machine.activityId} size={85} />
      </header>
      {occupant ? (
        <>
          <div className="floor-customer bill-row"><button type="button" onClick={onBill} aria-label={`Manage bill #${occupant.order.number}`} title={occupant.order.draft.customerName}>{occupant.order.draft.customerName} · #{occupant.order.number}</button><strong>{money(occupant.session.paise)}</strong></div>
          <div className="floor-timer">
            <span>{timeLeft(occupant.session.endsAt, now)}</span>
            {status === "expired"
              ? <small>{Math.floor((now - occupant.session.endsAt) / 60_000) || "<1"} min overdue</small>
              : <small>left</small>}
          </div>
          <div className="floor-progress" role="progressbar" aria-label="Elapsed session time" aria-valuenow={Math.round(sessionProgress(occupant.session, now) * 100)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${sessionProgress(occupant.session, now) * 100}%` }} />
          </div>
          <div className="floor-card-actions">
            <button className="outline-button" type="button" onClick={onExtend}><Artwork name="plus" size={16} />Extend</button>
            <button className={`outline-button ${status === "expired" ? "" : "view-machine-bill"}`} type="button" onClick={status === "expired" ? onEnd : onBill}>{status === "expired" ? "Checkout" : "Manage"}</button>
          </div>
        </>
      ) : (
        <>
          <dl className="floor-rates">
            {[short, long].map(({ minutes, paise }) => <div className="bill-row" key={minutes}><dt>{durationLabel(minutes)}</dt><dd>{money(paise)}</dd></div>)}
          </dl>
          <div className="floor-card-actions"><button className="outline-button start-machine" type="button" onClick={onStart}><Artwork name="plus" size={16} />Start session</button></div>
        </>
      )}
    </article>
  );
}

export function ArcadeCard({ onSell }: { onSell: () => void }) {
  return (
    <article className="panel floor-card arcade-card" aria-label="Arcade">
      <button className="floor-card-target" type="button" aria-label="Sell arcade coins" onClick={onSell} />
      <header className="floor-card-header">
        <div><h2>Arcade</h2><span className="floor-badge playing">5 machines</span></div>
        <Artwork name="coins" size={60} />
      </header>
      <dl className="floor-rates">
        <div className="bill-row"><dt>3 coins</dt><dd>₹10</dd></div>
        <div className="bill-row"><dt>6 coins</dt><dd>₹20</dd></div>
      </dl>
      <div className="floor-card-actions"><button className="primary-button" type="button" onClick={onSell}><Artwork name="coins" size={16} />Sell coins</button></div>
    </article>
  );
}
