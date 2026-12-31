import { useState, type FormEvent } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import type { ActivitySelection, Machine, TimeChoice } from "@/lib/counter-types";
import { amountInput, money, packagePrice, parseAmount, validMinutes } from "@/lib/pricing";
import { Field, MoneyInput, WholeInput } from "./fields";

export function CustomSession({ selection, machines, onClose, onApply }: {
  selection: ActivitySelection;
  machines: Machine[];
  onClose: () => void;
  onApply: (machineId: string, time: TimeChoice) => string | void;
}) {
  const firstMachine = machines.find(({ id }) => selection.machines.some(({ machineId }) => machineId === id)) ?? machines[0];
  const [machineId, setMachineId] = useState(firstMachine?.id ?? "");
  const currentTime = (id: string) => selection.machines.find(({ machineId }) => machineId === id)?.time;
  const [minutes, setMinutes] = useState(() => String(currentTime(machineId)?.minutes ?? ""));
  const [amount, setAmount] = useState(() => {
    const manual = currentTime(machineId)?.manual;
    return manual ? amountInput(manual.paise) : "";
  });
  const [reason, setReason] = useState(() => currentTime(machineId)?.manual?.reason ?? "");
  const [error, setError] = useState("");
  const duration = Number(minutes);
  const automatic = packagePrice(selection.activityId, duration);

  function changeMachine(id: string) {
    const time = currentTime(id);
    setMachineId(id);
    setMinutes(String(time?.minutes ?? ""));
    setAmount(time?.manual ? amountInput(time.manual.paise) : "");
    setReason(time?.manual?.reason ?? "");
    setError("");
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!validMinutes(duration)) {
      setError("Enter a positive duration in whole minutes.");
      return;
    }
    const price = parseAmount(amount);
    const needsManual = automatic === null || amount.trim() !== "";
    if (needsManual && (price === null || !reason.trim())) {
      setError("Enter the agreed price per machine and a reason for the manual price.");
      return;
    }
    const time: TimeChoice = { minutes: duration };
    if (needsManual && price !== null) time.manual = { paise: price, reason: reason.trim() };
    setError(onApply(machineId, time) ?? "");
  }

  return (
    <Dialog title="Custom session" onClose={onClose}>
      <form className="dialog-body custom-form" onSubmit={apply} noValidate>
        <div className="custom-fields">
          <Field label="Machine">
            <span className="select-wrap">
              <select className="control" value={machineId} onChange={(event) => changeMachine(event.target.value)}>
                {machines.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
              <Artwork name="down" size={16} />
            </span>
          </Field>
          <Field label="Duration in minutes">
            <WholeInput min={1} value={minutes} onChange={(event) => { setMinutes(event.target.value); setError(""); }} data-initial-focus />
          </Field>
          <Field label="Agreed price (₹)" hint="Per machine">
            <MoneyInput value={amount} onChange={(event) => { setAmount(event.target.value); setError(""); }} />
          </Field>
          <Field label="Reason for manual price">
            <input className="control" maxLength={160} value={reason} onChange={(event) => { setReason(event.target.value); setError(""); }} />
          </Field>
        </div>
        <p className={`custom-notice ${validMinutes(duration) && automatic === null ? "warning" : ""}`} aria-live="polite">
          {validMinutes(duration)
            ? automatic === null
              ? `No package for ${duration} minutes. Confirm the agreed price.`
              : `Package price ${money(automatic)}. Leave the agreed price blank to use it.`
            : "Enter a duration to check the package price."}
        </p>
        {error && <p role="alert" className="field-error">{error}</p>}
        <div className="dialog-actions">
          <button className="outline-button" type="button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit">Apply to bill</button>
        </div>
      </form>
    </Dialog>
  );
}
