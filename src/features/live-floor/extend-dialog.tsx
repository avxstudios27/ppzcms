import { useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/portal/dialog";
import type { FloorAction, Order } from "@/lib/counter-types";
import { getActivity, getMachine } from "@/lib/catalog";
import { activeSession, applyFloorAction, indiaTime, machineName, timeLeft } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { amountInput, durationLabel, money, parseAmount, tariffPrice, validMinutes } from "@/lib/pricing";
import { OrderSummary } from "./order-summary";
import { Field, MoneyInput, WholeInput } from "@/features/new-entry/fields";

type PriceInput = { amount: string; reason: string };
type Extend = Extract<FloorAction, { kind: "extend" }>;

export function ExtendDialog({ order, initial, onClose, onApply, onExtras }: {
  order: Order;
  initial: string[];
  onClose: () => void;
  onExtras: () => void;
  onApply: (action: FloorAction) => Promise<string | void>;
}) {
  const now = useFloorClock();
  const active = order.sessions.filter(activeSession);
  const [ids, setIds] = useState(initial.length ? initial : active.slice(0, 1).map(({ id }) => id));
  const [minutes, setMinutes] = useState("30");
  const [custom, setCustom] = useState(false);
  const [inputs, setInputs] = useState<Record<string, PriceInput>>(() => Object.fromEntries(
    order.sessions.filter(({ time }) => time.manual).map(({ id, time }) => [id, { amount: "", reason: time.manual?.reason ?? "" }]),
  ));
  const [adjustment, setAdjustment] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitted = useRef(false);
  const chosen = active.filter(({ id }) => ids.includes(id));
  const added = Number(minutes);
  const fifteen = chosen.length > 0 && chosen.every((session) => getMachine(session.machineId)?.activityId === "air-hockey");

  const lines = chosen.map((session) => {
    const tariff = session.tariff ?? getActivity(getMachine(session.machineId)!.activityId);
    const computed = tariffPrice(tariff, session.time.minutes + added);
    const price = inputs[session.id];
    const requiresManual = computed === null || Boolean(session.time.manual);
    const isManual = Boolean(price) || requiresManual;
    const paise = isManual ? parseAmount(price?.amount ?? "") : undefined;
    return { session, computed, requiresManual, isManual, price, paise };
  });

  const action: Extend = {
    kind: "extend", confirmAdjustment: adjustment,
    sessions: lines.map(({ session, paise, price }) => ({ id: session.id, minutes: added,
      ...(paise != null ? { paise, reason: price?.reason ?? "" } : {}),
    })),
  };
  let preview: Order | null = null;
  let invalid = "";
  if (!validMinutes(added)) invalid = "Enter a positive extension in whole minutes.";
  else if (!chosen.length) invalid = "Select at least one active machine.";
  else if (lines.some(({ isManual, paise, price }) => isManual && (paise == null || !price?.reason.trim()))) {
    invalid = "Confirm every edited machine price and enter a reason.";
  } else {
    try { preview = applyFloorAction(order, { ...action, confirmAdjustment: true }, now); }
    catch (cause) { invalid = cause instanceof Error ? cause.message : "Review the revised bill."; }
  }

  function changePrice(id: string, field: keyof PriceInput, value: string) {
    setInputs((current) => ({ ...current, [id]: { ...(current[id] ?? { amount: "", reason: "" }), [field]: value } }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitted.current) return;
    if (invalid || (order.draft.override && !adjustment)) {
      setError(invalid || "Confirm the existing bill adjustment.");
      return;
    }
    submitted.current = true;
    setBusy(true);
    try { setError(await onApply(action) ?? ""); }
    finally { setBusy(false); submitted.current = false; }
  }

  return (
    <Dialog orderId={order.id} title="Manage session" onClose={busy ? () => {} : onClose} className="floor-workspace-dialog">
      <div className="dialog-body floor-workspace-grid">
      <OrderSummary order={order} highlighted={ids} onSelect={busy ? undefined : (id) => setIds([id])} onExtras={busy ? undefined : onExtras} />
      <form className="floor-workspace-panel scoped-form" onSubmit={submit} noValidate>
        <h3>{chosen.length === 1 ? `Extend ${machineName(chosen[0].machineId)}` : "Extend sessions"}</h3>
        <p className="muted">{chosen.length === 1 ? "Only this machine will change." : "Review the updated time and charge for each machine."}</p>
        <fieldset disabled={busy} className="scoped-form">
          <legend className="field-label">Machines to extend</legend>
          <div className="flex flex-wrap gap-3">
            {active.map((session) => <label className="flex items-center gap-2" key={session.id}>
              <input type="checkbox" checked={ids.includes(session.id)} onChange={(event) =>
                setIds((items) => event.target.checked ? [...items, session.id] : items.filter((id) => id !== session.id))} />{machineName(session.machineId)}
            </label>)}
          </div>

          <div className="flex flex-wrap gap-2" aria-label="Extend by">
            {(fifteen ? [15, 30, 60] : [30, 60]).map((option) => (
              <button key={option} className="outline-button" type="button" aria-pressed={!custom && Number(minutes) === option} onClick={() => { setCustom(false); setMinutes(String(option)); }}>+{durationLabel(option)}</button>
            ))}
            <button className="outline-button" type="button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom duration</button>
          </div>
          {custom && <Field label="Extension minutes"><WholeInput min={1} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></Field>}

          {lines.map(({ session, computed, requiresManual, isManual, price }) => {
            const newEnd = Math.max(now, session.endsAt) + added * 60_000;
            return (
              <section className="floor-dialog-line" key={session.id}>
                <div className="bill-row">
                  <strong>{machineName(session.machineId)}</strong><strong>{money(session.paise)}</strong>
                </div>
                <p className="muted">{timeLeft(session.endsAt, now)} left · Ends {indiaTime.format(session.endsAt)}</p>
                <dl className="floor-extension-values">
                  <div className="bill-row"><dt>Original duration</dt><dd>{durationLabel(session.originalMinutes ?? session.time.minutes)}</dd></div>
                  <div className="bill-row"><dt>Current duration</dt><dd>{durationLabel(session.time.minutes)}</dd></div>
                  {validMinutes(added) && <>
                    <div className="bill-row"><dt>Revised duration</dt><dd>{durationLabel(session.time.minutes + added)}</dd></div>
                    <div className="bill-row"><dt>Revised end time</dt><dd>{indiaTime.format(newEnd)}{session.endsAt <= now && " from confirmation"}</dd></div>
                  </>}
                </dl>
                <div className="floor-price-fields">
                  <Field label="Updated machine price (₹)" hint={requiresManual ? "Agreed price required" : undefined}>
                    <MoneyInput value={isManual ? price?.amount ?? "" : amountInput(computed ?? 0)} onChange={(event) => changePrice(session.id, "amount", event.target.value)} />
                  </Field>
                  {isManual && <Field label="Reason for agreed price">
                    <input className="control" maxLength={160} value={price?.reason ?? ""} onChange={(event) => changePrice(session.id, "reason", event.target.value)} />
                  </Field>}
                  {isManual && !requiresManual && <button className="text-button self-start" type="button" onClick={() => setInputs((current) => {
                    const next = { ...current };
                    delete next[session.id];
                    return next;
                  })}>Use package price</button>}
                </div>
              </section>
            );
          })}
          {order.draft.override && <label className="flex items-center gap-2">
            <input type="checkbox" checked={adjustment} onChange={(event) => setAdjustment(event.target.checked)} />
            Keep the existing bill adjustment ({money(order.draft.override.adjustmentPaise)})
          </label>}
        </fieldset>
        {preview && <dl className="floor-dialog-totals">
          <div className="bill-row"><dt>Additional charge</dt><dd>{money(preview.finalPaise - order.finalPaise)}</dd></div>
          <div className="bill-row"><dt>Updated bill total</dt><dd>{money(preview.finalPaise)}</dd></div>
          <div className="bill-row"><dt>Outstanding balance</dt><dd>{money(preview.balancePaise)}</dd></div>
        </dl>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="outline-button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "Saving…" : chosen.length > 1 ? "Extend sessions" : "Extend session"}</button>
        </div>
      </form>
      </div>
    </Dialog>
  );
}
