import { usePortalCounter } from "@/components/portal/portal-context";
import { getActivity, getMachine } from "@/lib/catalog";
import type { ActivitySelection, Draft } from "@/lib/counter-types";
import { durationLabel, getBill, money, selectionPrice, sessionPrice } from "@/lib/pricing";

function sessionSummary(selection: ActivitySelection) {
  const first = selection.machines[0]?.time;
  const count = selection.machines.length;
  if (!first || !selection.machines.every(({ time }) => time?.minutes === first.minutes && !time.manual)) {
    return `${count} ${count === 1 ? "machine" : "machines"} · Individual durations and prices`;
  }

  const activity = getActivity(selection.activityId);
  const unit = sessionPrice(selection.activityId, first);
  const hourly = first.minutes % 60 === 0 && activity.long.minutes === 60;
  const machines = `${count} ${count === 1 ? "machine" : "machines"}`;

  return hourly
    ? `${machines} × ${durationLabel(first.minutes)} × ${money(activity.long.paise)}/hr`
    : `${machines} × ${money(unit ?? 0)} each · ${durationLabel(first.minutes)} per machine`;
}

export function BillLines({ draft, locked, onRemove, onEdit }: {
  draft: Draft;
  locked: boolean;
  onRemove: (selectionId: string, machineId: string) => void;
  onEdit: (selectionId: string) => void;
}) {
  const { menu } = usePortalCounter();
  const groups = draft.selections.filter(({ machines }) => machines.length);
  const bill = getBill(draft);

  return (
    <div className="bill-lines">
      {!bill.hasItems && <p className="muted">Select machines or add food and coins to begin.</p>}
      {groups.map((group) => (
        <section className="billed-group" key={group.id} aria-label={`${getActivity(group.activityId).label} on bill`}>
          <div className="bill-row group-heading">
            <h3>{getActivity(group.activityId).label} × {group.machines.length}</h3>
            <strong>{money(selectionPrice(group))}</strong>
          </div>
          <p className="group-summary">{sessionSummary(group)}</p>
          <ul className="machine-lines">
            {group.machines.map(({ machineId, time }) => {
              const price = sessionPrice(group.activityId, time);
              const label = getMachine(machineId)?.label ?? machineId;
              return (
                <li key={machineId}>
                  <div className="bill-row">
                    <span>{label} / {time ? durationLabel(time.minutes) : "Choose duration"}</span>
                    <span>{price === null ? "Pending" : money(price)}</span>
                  </div>
                  {time?.manual && <p className="manual-note">Agreed per machine · {time.manual.reason}</p>}
                  {groups.length > 1 && (
                    <div className="line-actions">
                      <button disabled={locked} type="button" className="text-button" onClick={() => onEdit(group.id)} aria-label={`Edit ${label} selection`}>Edit</button>
                      <button disabled={locked} type="button" className="text-button" onClick={() => onRemove(group.id, machineId)} aria-label={`Remove ${label}`}>Remove</button>
                    </div>
                  )}
                </li>
              );
            })}
            {group.controllers.quantity > 0 && (
              <li className="bill-row"><span>Extra controllers × {group.controllers.quantity}</span><span>{money(group.controllers.paise)}</span></li>
            )}
          </ul>
        </section>
      ))}
      {(draft.extras.maggi > 0 || draft.extras.tokens.quantity > 0 || Boolean(draft.food?.length)) && (
        <ul className="extras-lines">
          {draft.food?.map((line) => <li key={line.productId} className="bill-row"><span>{menu.find(({ id }) => id === line.productId)?.name ?? line.productId} × {line.quantity}</span><span>{money(line.unitPaise * line.quantity)}</span></li>)}
          {draft.extras.maggi > 0 && <li className="bill-row"><span>Maggi × {draft.extras.maggi}</span><span>{money(bill.maggi)}</span></li>}
          {draft.extras.tokens.quantity > 0 && <li className="bill-row"><span>Arcade tokens × {draft.extras.tokens.quantity}</span><span>{money(bill.tokens)}</span></li>}
        </ul>
      )}
    </div>
  );
}
