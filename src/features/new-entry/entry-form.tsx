import { Artwork } from "@/components/portal/artwork";
import { activityIds, getActivity, machines } from "@/lib/catalog";
import type { ActivityId, ActivitySelection, Draft } from "@/lib/counter-types";
import { durationLabel, money } from "@/lib/pricing";
import { Field } from "./fields";

interface Props {
  draft: Draft;
  selection: ActivitySelection;
  unavailable: ReadonlySet<string>;
  occupied: ReadonlySet<string>;
  phoneError: string;
  locked: boolean;
  onCustomer: (field: "customerName" | "phone", value: string) => void;
  onPhoneBlur: () => void;
  onActivity: (id: ActivityId) => void;
  onMachine: (id: string) => void;
  onDuration: (minutes: number) => void;
  onCustom: () => void;
  onControllers: (quantity: number) => void;
  onAdd: () => void;
  onExtras: () => void;
  onEditSelection: (id: string) => void;
}

export function EntryForm({
  draft, selection, unavailable, occupied, phoneError, locked, onCustomer, onPhoneBlur,
  onActivity, onMachine, onDuration, onCustom, onControllers, onAdd, onExtras, onEditSelection,
}: Props) {
  const activity = getActivity(selection.activityId);
  const choices = machines.filter((machine) => machine.activityId === selection.activityId);
  const presets = [activity.short.minutes, activity.long.minutes, activity.short.minutes + activity.long.minutes, activity.long.minutes * 2];
  const custom = selection.machines.some(({ time }) => time && (time.manual || time.minutes !== selection.presetMinutes));

  return (
    <section className="panel details" aria-label="Session details">
      <fieldset disabled={locked} className="entry-fieldset">
        <div className="customer-fields">
          <Field label="Customer name">
            <input className="control" autoComplete="off" maxLength={100} readOnly={Boolean(draft.customerId)} value={draft.customerName} onChange={(event) => onCustomer("customerName", event.target.value)} />
          </Field>
          <Field label="Phone · optional" error={phoneError}>
            <input
              className="control"
              type="tel"
              autoComplete="off"
              maxLength={32}
              placeholder="+91 Enter mobile number"
              value={draft.phone}
              readOnly={Boolean(draft.customerId)}
              aria-invalid={Boolean(phoneError)}
              onChange={(event) => onCustomer("phone", event.target.value)}
              onBlur={onPhoneBlur}
            />
          </Field>
        </div>

        <div className="activity-area" role="group" aria-labelledby="activity-label">
          <h2 id="activity-label">Choose activity</h2>
          <div className="activity-tiles">
            {activityIds.map((id) => (
              <button key={id} type="button" className="activity-tile" aria-pressed={id === selection.activityId} onClick={() => onActivity(id)}>
                <Artwork name={id} size={65} />
                {getActivity(id).label}
              </button>
            ))}
          </div>
          {draft.selections.length > 1 && (
            <div className="selection-links" aria-label="Selections in this order">
              {draft.selections.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  className="outline-button"
                  aria-pressed={item.id === selection.id}
                  onClick={() => onEditSelection(item.id)}
                >{index + 1}. {getActivity(item.activityId).label} ({item.machines.length})</button>
              ))}
            </div>
          )}
        </div>

        <div className="machine-area" role="group" aria-labelledby="machine-label">
          <div className="flex items-center justify-between gap-2">
            <h3 id="machine-label">Select machines</h3>
            <strong className="selection-count">{selection.machines.length} of {choices.length} selected</strong>
          </div>
          <div className="machine-buttons">
            {choices.map((machine) => {
              const selected = selection.machines.some(({ machineId }) => machineId === machine.id);
              const status = occupied.has(machine.id) ? "Occupied" : unavailable.has(machine.id) ? "In this order" : "";

              return (
                <button
                  key={machine.id}
                  type="button"
                  className="outline-button machine-button"
                  aria-pressed={selected}
                  disabled={!selected && Boolean(status)}
                  onClick={() => onMachine(machine.id)}
                >
                  {selected && <Artwork name="tick" />}
                  <span>{machine.label}{status && <small>{status}{selected && " · remove"}</small>}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="duration-area" role="group" aria-labelledby="duration-label">
          <h3 id="duration-label">Duration per machine</h3>
          <div className="duration-buttons">
            {presets.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="outline-button duration-button"
                aria-pressed={!custom && selection.presetMinutes === minutes}
                onClick={() => onDuration(minutes)}
              >{durationLabel(minutes)}</button>
            ))}
            <button
              type="button"
              className="outline-button duration-button"
              aria-pressed={custom}
              disabled={choices.every(({ id }) => unavailable.has(id))}
              onClick={onCustom}
            >Custom</button>
          </div>
        </div>

        {activity.controllerQuote !== undefined && (
          <div className="controller-area">
            <div>
              <h3>Extra controllers</h3>
              <p>{selection.controllers.quantity ? `${money(selection.controllers.paise)} total · ${money(activity.controllerQuote)} quoted rate` : "Add only if requested"}</p>
              {selection.controllers.quantity > 0 && (
                <button className="text-button" type="button" onClick={() => onControllers(selection.controllers.quantity)}>Edit controller charge</button>
              )}
            </div>
            <div className="stepper" role="group" aria-label="Extra controllers">
              <button type="button" className="outline-button" aria-label="Remove extra controller" disabled={!selection.controllers.quantity} onClick={() => onControllers(selection.controllers.quantity - 1)}>−</button>
              <output aria-label="Extra controller quantity">{selection.controllers.quantity}</output>
              <button type="button" className="outline-button" aria-label="Add extra controller" disabled={!selection.machines.length} onClick={() => onControllers(selection.controllers.quantity + 1)}>+</button>
            </div>
          </div>
        )}

        <div className="entry-actions">
          <button type="button" className="outline-button" onClick={onAdd}><Artwork name="plus" />Add activity</button>
          <button type="button" className="outline-button" onClick={onExtras}><Artwork name="cup" />Food &amp; coins</button>
        </div>
      </fieldset>
    </section>
  );
}
