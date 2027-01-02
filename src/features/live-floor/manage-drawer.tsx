import { useRef, useState } from "react";
import { usePortalCounter } from "@/components/portal/portal-context";
import { Field, MoneyInput, WholeInput } from "@/features/new-entry/fields";
import { createSelection, getActivity, getMachine } from "@/lib/catalog";
import type { ActivitySelection, FloorAction, FoodLine, FoodPick, Order, Session, TimeChoice } from "@/lib/counter-types";
import { activeSession, floorStatus, indiaTime, machineName, timeLeft } from "@/lib/floor";
import { useFloorClock } from "@/lib/floor-clock";
import { foodLines, paymentStatus, validFoodQuantity } from "@/lib/food";
import { quoteSelection, amountInput, durationLabel, money, parseAmount, sessionPrice, tokensPrice } from "@/lib/pricing";
import { DrawerFooter, DrawerHeader, DurationFields, FoodPicker, MachinePicker, PaymentFields, Row } from "./drawer-controls";
import { ExtendForm } from "./extend-dialog";
import { stateLabel } from "./machine-card";

export type ManageMode = "manage" | "extend" | "checkout";
type View = ManageMode | "food" | "edit food" | "game" | "payment" | "price" | "refund";

export function ManageDrawer({ order, mode, initialIds, onClose, onApply, onNotice, onFinished }: {
  order: Order;
  mode: ManageMode;
  initialIds: string[];
  onClose: () => void;
  onApply: (action: FloorAction) => Promise<string | void>;
  onNotice: (message: string) => void;
  onFinished: (message: string) => void;
}) {
  const counter = usePortalCounter();
  const [view, setView] = useState<View>(mode);
  const [visited, setVisited] = useState<View[]>([mode]);
  const [dirty, setDirty] = useState<View[]>([]);
  const [selected, setSelected] = useState(initialIds);
  const [food, setFood] = useState<FoodPick[]>([]);
  const [correction, setCorrection] = useState<{ id: string; value: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const active = order.sessions.filter(activeSession);
  const highlighted = selected.find((id) => active.some((session) => session.id === id));
  const focusId = highlighted ?? active[0]?.id;
  const lines = foodLines(order);
  function go(next: View) {
    setError("");
    setVisited((views) => views.includes(next) ? views : [...views, next]);
    setView(next);
  }

  const back = () => go("manage");

  function markEdited() {
    if (view !== "manage") setDirty((views) => views.includes(view) ? views : [...views, view]);
  }

  async function save(action: FloorAction, success: string, next = true) {
    if (inFlight.current) return "Saving the previous change.";
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const message = await onApply(action);
      if (message) { setError(message); return message; }
      onNotice(success);
      if (next) {
        setDirty((views) => views.filter((item) => item !== view));
        setVisited((views) => views.filter((item) => item !== view));
        back();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const titles: Record<View, string> = {
    manage: "Manage session", food: "Add food", "edit food": "Edit food quantity", game: "Add game",
    extend: "Extend time", payment: "Add payment", checkout: "Checkout", price: "Adjust bill total", refund: "Record refund",
  };
  const corrected = lines.find(({ id }) => id === correction?.id);

  return <div className="drawer-step-panel" data-drawer-dirty={dirty.length > 0}
    onChangeCapture={markEdited}
    onClickCapture={(event) => {
      if (event.target instanceof Element && event.target.closest(".drawer-options button, .drawer-stepper button")) markEdited();
    }}>
    <DrawerHeader title={titles[view]} onBack={view === "manage" ? undefined : back} onClose={onClose} />
    {visited.includes("extend") && <div className="drawer-step-panel" hidden={view !== "extend"}><ExtendForm order={order} initial={selected.length ? selected : focusId ? [focusId] : []} onClose={back} onApply={(action) => save(action, "Session time extended.")} /></div>}
    {visited.includes("game") && <div className="drawer-step-panel" hidden={view !== "game"}><GameForm highlighted={focusId} order={order} onSave={(action) => save(action, action.replaceId ? "Machine switched." : "Game added to the bill.")} /></div>}
    {visited.includes("food") && <div className="drawer-content drawer-fields" hidden={view !== "food"}>
      <FoodPicker menu={counter.menu} picks={food} onChange={setFood} />
      {error && <p className="field-error" role="alert">{error}</p>}
      <DrawerFooter>
        <Row label="Food subtotal">{money(food.reduce((sum, line) => sum + line.quantity * line.unitPaise, 0))}</Row>
        <button className="primary-button" type="button" disabled={!food.length || busy} onClick={async () => {
          if (!await save({ kind: "food", picks: food }, "Food added to the bill.")) setFood([]);
        }}>{busy ? "Saving…" : "Add to bill"}</button>
      </DrawerFooter>
    </div>}
    {visited.includes("edit food") && corrected && <div className="drawer-step-panel" hidden={view !== "edit food"}><FoodCorrection key={corrected.id} line={corrected} initial={correction!.value} busy={busy} error={error} onSave={(quantity, reason) => save({ kind: "foodQuantity", lineId: corrected.id, quantity, reason }, "Food quantity updated.")} /></div>}
    {view === "edit food" && !corrected && <p className="drawer-content" role="alert">This food item is no longer on the bill.</p>}
    {visited.includes("payment") && <div className="drawer-content drawer-fields" hidden={view !== "payment"}>
      <CustomerHeading order={order} />
      <PaymentHistory order={order} />
      <Row label="Amount left">{money(order.balancePaise)}</Row>
      {order.balancePaise > 0 && <PaymentFields ceiling={order.balancePaise} label={(paise) => `Confirm ${money(paise)} received`} onConfirm={(payments) => save(
        payments.length === 1 ? { kind: "payment", payment: payments[0] } : { kind: "payments", payments },
        `${money(payments.reduce((sum, payment) => sum + payment.paise, 0))} received.`,
      )} />}
    </div>}
    {visited.includes("checkout") && <div className="drawer-step-panel" hidden={view !== "checkout"}><Checkout order={order} initial={focusId} busy={busy} error={error} onSave={async (action) => {
      const amount = action.payments.reduce((sum, payment) => sum + payment.paise, 0);
      const release = action.ids.length > 1 ? "Selected machines are available." : `${machineName(order.sessions.find(({ id }) => id === action.ids[0])!.machineId)} is available.`;
      const message = amount ? `${money(amount)} received. ${release}` : release;
      const issue = await save(action, message, false);
      if (!issue) onFinished(message);
      return issue;
    }} /></div>}
    {visited.includes("price") && <div className="drawer-step-panel" hidden={view !== "price"}><PriceForm order={order} busy={busy} error={error} onSave={(finalPaise, reason) => save({ kind: "price", finalPaise, reason }, "Bill total adjusted.")} /></div>}
    {visited.includes("refund") && <div className="drawer-step-panel" hidden={view !== "refund"}><RefundForm order={order} busy={busy} error={error} onSave={(paymentId, paise, reason) => save({ kind: "refund", paymentId, paise, reason }, `${money(paise)} refund recorded.`)} /></div>}
    <div className="drawer-content drawer-fields" hidden={view !== "manage"}>
      <CustomerHeading order={order} />
      <section className="drawer-fields">
        {order.sessions.length > 1 && <p className="muted">{active.length} active {active.length === 1 ? "machine" : "machines"}</p>}
        {order.sessions.map((session) => <SessionLine key={session.id} session={session} selected={session.id === focusId} onSelect={() => setSelected([session.id])} />)}
      </section>
      <div className="drawer-options">
        <button className="outline-button" type="button" onClick={() => go("game")}>+ Add game</button>
        {active.length > 0 && <button className="outline-button" type="button" onClick={() => go("extend")}>Extend time</button>}
        <button className="outline-button" type="button" onClick={() => go("food")}>+ Add food</button>
      </div>
      <section className="drawer-fields drawer-bill">
        <h3>Current bill</h3>
        <Charges order={order} includeSessions={false} />
        {lines.map((line) => <div className="drawer-item" key={line.id}>
          <div><button className="text-button" type="button" onClick={() => { setCorrection((current) => current?.id === line.id ? current : { id: line.id, value: line.quantity }); go("edit food"); }}>{line.name} × {line.quantity}</button><small>{money(line.quantity * line.unitPaise)}</small></div>
          <div className="drawer-stepper">
            <button type="button" className="outline-button" disabled={busy} aria-label={`Remove one ${line.name}`} onClick={() => {
              setCorrection({ id: line.id, value: line.quantity - 1 });
              go("edit food");
            }}>−</button>
            <button type="button" className="outline-button" disabled={busy || line.quantity >= 9999} aria-label={`Add one ${line.name}`} onClick={() => void save({ kind: "foodQuantity", lineId: line.id, quantity: line.quantity + 1, reason: "" }, "Food quantity updated.", false)}>+</button>
          </div>
        </div>)}
        <Row label="Total bill">{money(order.finalPaise)}</Row>
        <PaymentHistory order={order} />
        <div className="drawer-options">
          <button className="text-button" type="button" onClick={() => go("price")}>Adjust bill total</button>
          {order.payments.some((payment) => refundable(order, payment.id) > 0) && <button className="text-button" type="button" onClick={() => go("refund")}>Record refund</button>}
        </div>
      </section>
      {error && <p className="field-error" role="alert">{error}</p>}
      <DrawerFooter>
        <Row label="Amount left">{money(order.balancePaise)}</Row>
        {order.balancePaise > 0 && <button className={active.length ? "outline-button" : "primary-button"} type="button" onClick={() => go("payment")}>Add payment</button>}
        {active.length > 0 && <button type="button" className="primary-button" onClick={() => go("checkout")}>End play & checkout</button>}
      </DrawerFooter>
    </div>
  </div>;
}

function CustomerHeading({ order }: { order: Order }) {
  const status = paymentStatus(order);
  return <div className="drawer-item drawer-customer">
    <div><h3>{order.draft.customerName}</h3><small>Bill #{order.number}{order.draft.phone && ` · +91 ${order.draft.phone}`}</small></div>
    <span className={`floor-badge ${status === "Paid" ? "available" : "ending"}`}>{status}</span>
  </div>;
}

function SessionLine({ session, selected, onSelect }: { session: Session; selected: boolean; onSelect: () => void }) {
  const now = useFloorClock();
  const active = activeSession(session);
  const status = floorStatus(session, now);
  return <div className={`drawer-session-line ${selected ? "selected" : ""}`}>
    <div className="drawer-item">
      <div>
        {active ? <button className="text-button" type="button" aria-pressed={selected} onClick={onSelect}>{machineName(session.machineId)}</button> : <strong>{machineName(session.machineId)}</strong>}
        <small>{durationLabel(session.time.minutes)} · Started {indiaTime.format(session.startsAt)} · {active ? "Ends" : "Ended"} {indiaTime.format(active ? session.endsAt : session.endedAt!)}</small>
      </div>
      <strong>{money(session.paise)}</strong>
    </div>
    <div className="drawer-item">
      <span className={`floor-badge ${active ? status : "available"}`}>{active ? stateLabel[status] : "Ended"}</span>
      {active && <span className="drawer-timer">{timeLeft(session.endsAt, now)} left</span>}
    </div>
  </div>;
}

export function Charges({ order, includeSessions }: { order: Order; includeSessions: boolean }) {
  const tokens = order.draft.extras.tokens;
  return <>
    {includeSessions && order.sessions.map((session) => <Row key={session.id} label={`${machineName(session.machineId)} · ${durationLabel(session.time.minutes)}`}>{money(session.paise)}</Row>)}
    {order.draft.selections.filter(({ controllers }) => controllers.quantity > 0).map((selection) =>
      <Row key={selection.id} label={`Extra controllers × ${selection.controllers.quantity}`}>{money(selection.controllers.paise)}</Row>)}
    {includeSessions && foodLines(order).map((line) => <Row key={line.id} label={`${line.name} × ${line.quantity}`}>{money(line.unitPaise * line.quantity)}</Row>)}
    {tokens.quantity > 0 && <Row label={`Arcade coins × ${tokens.quantity}`}>{money(order.tokenPaise ?? tokensPrice(tokens.quantity, tokens.customPaise) ?? 0)}</Row>}
    {order.draft.override && <Row label="Agreed adjustment">{money(order.draft.override.adjustmentPaise)}</Row>}
  </>;
}

function PaymentHistory({ order }: { order: Order }) {
  return <div className="drawer-fields">
    {order.payments.length > 0 && <h3>Payment history</h3>}
    {order.payments.map((payment) => <Row key={payment.id} label={`${indiaTime.format(payment.receivedAt ?? order.startedAt)} · ${payment.method}`}>{money(payment.paise)}</Row>)}
    {order.refunds?.map((refund) => <Row key={refund.id} label={`Refund · ${refund.reason}`}>−{money(refund.paise)}</Row>)}
    <Row label="Already paid">{money(order.finalPaise - order.balancePaise)}</Row>
  </div>;
}

function FoodCorrection({ line, initial, onSave, busy, error }: {
  line: FoodLine;
  initial: number;
  onSave: (quantity: number, reason: string) => Promise<string | void>;
  busy: boolean;
  error: string;
}) {
  const [quantity, setQuantity] = useState(String(initial));
  const [reason, setReason] = useState("");
  const next = Number(quantity);
  const valid = quantity !== "" && validFoodQuantity(next) && next !== line.quantity && (next >= line.quantity || reason.trim());
  return <div className="drawer-content drawer-fields">
    <Row label={`${line.name} × ${line.quantity}`}>{money(line.unitPaise * line.quantity)}</Row>
    <Field label="New quantity"><WholeInput max={9999} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
    {next < line.quantity && <>
      <Field label="Reason for removal"><input className="control" maxLength={160} placeholder="Choose or enter a reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="drawer-options">
        {["Added by mistake", "Customer cancelled", "Item unavailable"].map((option) =>
          <button key={option} className="outline-button" type="button" aria-pressed={reason === option} onClick={() => setReason(option)}>{option}</button>)}
      </div>
    </>}
    {error && <p className="field-error" role="alert">{error.includes("cover") && next < line.quantity ? "Record a refund for the excess received before reducing this item." : error}</p>}
    <DrawerFooter>
      <Row label="Revised item total">{money((Number.isFinite(next) ? next : 0) * line.unitPaise)}</Row>
      <button type="button" className="primary-button" disabled={!valid || busy} onClick={() => void onSave(next, reason)}>{busy ? "Saving…" : "Save quantity"}</button>
    </DrawerFooter>
  </div>;
}

function GameForm({ order, highlighted, onSave }: {
  order: Order;
  highlighted?: string;
  onSave: (action: Extract<FloorAction, { kind: "game" }>) => Promise<string | void>;
}) {
  const counter = usePortalCounter();
  const [machineId, setMachine] = useState("");
  const [time, setTime] = useState<TimeChoice | null>(null);
  const [replace, setReplace] = useState("");
  const [groupId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const machine = getMachine(machineId);
  const price = machine ? sessionPrice(machine.activityId, time) : null;
  const occupied = new Set(counter.orders.flatMap(({ sessions }) => sessions.filter(activeSession).map(({ machineId }) => machineId)));
  const active = order.sessions.filter(activeSession);

  async function save() {
    if (!machine || price === null || inFlight.current || occupied.has(machineId)) return;
    const selection: ActivitySelection = { ...createSelection(machine.activityId), id: groupId, machines: [{ machineId, time }] };
    inFlight.current = true;
    setBusy(true);
    try { setError(await onSave({ kind: "game", selection: quoteSelection(selection), ...(replace ? { replaceId: replace } : {}) }) ?? ""); }
    finally { setBusy(false); inFlight.current = false; }
  }

  return <div className="drawer-content drawer-fields">
    <MachinePicker occupied={occupied} onChoose={(id) => {
      setMachine(id);
      setTime({ minutes: getActivity(getMachine(id)!.activityId).short.minutes });
    }} />
    {machine && <>
      <h3>{machineName(machineId)}</h3>
      <DurationFields key={machineId} machine={machine} time={time} onChange={setTime} />
      {active.length > 0 && <Field label="What should happen to the current game?">
        <select className="control" value={replace} onChange={(e) => setReplace(e.target.value)}>
          <option value="">Keep playing on the current machines</option>
          {[...active].sort((a, b) => Number(b.id === highlighted) - Number(a.id === highlighted)).map((session) =>
            <option key={session.id} value={session.id}>Switch from {machineName(session.machineId)}</option>)}
        </select>
      </Field>}
      {replace && <p className="muted">The previous machine will be released. Its charge stays on this bill.</p>}
    </>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <DrawerFooter>
      <Row label="Additional charge">{price === null ? "—" : money(price)}</Row>
      <button type="button" className="primary-button" disabled={!machine || price === null || busy || occupied.has(machineId)} onClick={() => void save()}>{busy ? "Saving…" : replace ? "Switch machine" : "Add game"}</button>
    </DrawerFooter>
  </div>;
}

type Finish = Extract<FloorAction, { kind: "finish" }>;

function Checkout({ order, initial, busy, error, onSave }: {
  order: Order;
  initial?: string;
  busy: boolean;
  error: string;
  onSave: (action: Finish) => Promise<string | void>;
}) {
  const active = order.sessions.filter(activeSession);
  const [ids, setIds] = useState(initial ? [initial] : active.map(({ id }) => id));
  const [later, setLater] = useState(false);
  const chosen = active.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
  const disabled = busy || !chosen.length;
  return <div className="drawer-content drawer-fields">
    <CustomerHeading order={order} />
    {active.length > 1 && <fieldset className="drawer-fields">
      <legend className="field-label">Machines to finish</legend>
      <button className="text-button" type="button" onClick={() => setIds(active.map(({ id }) => id))}>Select all</button>
      {active.map((session) => <label key={session.id} className="drawer-check"><input type="checkbox" checked={ids.includes(session.id)} onChange={(e) => setIds(e.target.checked ? [...ids, session.id] : ids.filter((id) => id !== session.id))} />{machineName(session.machineId)}</label>)}
    </fieldset>}
    <Charges order={order} includeSessions />
    <Row label="Total bill">{money(order.finalPaise)}</Row>
    <Row label="Already paid">{money(order.finalPaise - order.balancePaise)}</Row>
    <div className="drawer-collect"><span>Amount to collect</span><strong>{money(order.balancePaise)}</strong></div>
    {error && <p className="field-error" role="alert">{error}</p>}
    {!order.balancePaise ? <>
      <p className="muted">Payment already received</p>
      <DrawerFooter><button className="primary-button" type="button" disabled={disabled} onClick={() => void onSave({ kind: "finish", ids: chosen, payments: [], collectLater: false })}>{busy ? "Saving…" : "Finish session"}</button></DrawerFooter>
    </> : later ? <>
      <p>The selected machines will be released. {money(order.balancePaise)} will stay on the outstanding bill.</p>
      <DrawerFooter>
        <button className="outline-button" type="button" disabled={busy} onClick={() => setLater(false)}>Back to payment</button>
        <button className="primary-button" type="button" disabled={disabled} onClick={() => void onSave({ kind: "finish", ids: chosen, payments: [], collectLater: true })}>{busy ? "Saving…" : "Confirm end play"}</button>
      </DrawerFooter>
    </> : <>
      <button className="text-button" type="button" disabled={disabled} onClick={() => setLater(true)}>End play, collect later</button>
      <PaymentFields ceiling={order.balancePaise} label={() => `Confirm ${money(order.balancePaise)} & finish`} presets={false} disabled={disabled} onConfirm={(payments) => {
        if (payments.reduce((sum, payment) => sum + payment.paise, 0) !== order.balancePaise) return Promise.resolve("Collect the full balance or choose to collect later.");
        return onSave({ kind: "finish", ids: chosen, payments, collectLater: false });
      }} />
    </>}
  </div>;
}

function PriceForm({ order, busy, error, onSave }: {
  order: Order; busy: boolean; error: string; onSave: (paise: number, reason: string) => Promise<string | void>;
}) {
  const [amount, setAmount] = useState(amountInput(order.finalPaise));
  const [reason, setReason] = useState("");
  const paise = parseAmount(amount);
  return <div className="drawer-content drawer-fields">
    <Row label="Calculated price">{money(order.calculatedPaise)}</Row>
    <Field label="Agreed total (₹)"><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    <Field label="Reason"><input className="control" maxLength={160} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    {error && <p className="field-error" role="alert">{error}</p>}
    <DrawerFooter><button className="primary-button" type="button" disabled={busy || paise == null || !reason.trim()} onClick={() => void onSave(paise!, reason)}>{busy ? "Saving…" : "Save agreed total"}</button></DrawerFooter>
  </div>;
}

function refundable(order: Order, paymentId: string) {
  return (order.payments.find(({ id }) => id === paymentId)?.paise ?? 0)
    - (order.refunds ?? []).filter((item) => item.paymentId === paymentId).reduce((sum, item) => sum + item.paise, 0);
}

function RefundForm({ order, busy, error, onSave }: {
  order: Order; busy: boolean; error: string; onSave: (id: string, paise: number, reason: string) => Promise<string | void>;
}) {
  const available = order.payments.filter(({ id }) => refundable(order, id) > 0);
  const [payment, setPayment] = useState(available[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const paise = parseAmount(amount) ?? 0;
  return <div className="drawer-content drawer-fields">
    <Field label="Original payment"><select className="control" value={payment} onChange={(e) => setPayment(e.target.value)}>
      {available.map((item) => <option key={item.id} value={item.id}>{indiaTime.format(item.receivedAt ?? order.startedAt)} · {item.method} · {money(refundable(order, item.id))} refundable</option>)}
    </select></Field>
    <Field label="Amount returned (₹)"><MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    <Field label="Reason for refund"><input className="control" maxLength={160} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <p className="muted">Record this only after returning the money. You can then correct the bill items.</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <DrawerFooter><button className="primary-button" type="button" disabled={busy || paise <= 0 || paise > refundable(order, payment) || !reason.trim()} onClick={() => void onSave(payment, paise, reason)}>{busy ? "Saving…" : "Confirm refund"}</button></DrawerFooter>
  </div>;
}
