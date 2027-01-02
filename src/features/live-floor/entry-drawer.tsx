import Link from "next/link";
import { useRef, useState } from "react";
import { usePortalCounter } from "@/components/portal/portal-context";
import { Field, MoneyInput, WholeInput } from "@/features/new-entry/fields";
import { prepareDraftMachine } from "@/features/new-entry/use-counter";
import { getActivity, getMachine } from "@/lib/catalog";
import type { Draft, Order, RecordedPayment } from "@/lib/counter-types";
import { activeSession, machineName } from "@/lib/floor";
import { amountInput, getBill, money, normalizePhone, parseAmount } from "@/lib/pricing";
import { CoinPicker, CustomerFields, DrawerFooter, DrawerHeader, DurationFields, FoodPicker, MachinePicker, PaymentFields, Row } from "./drawer-controls";

export function EntryDrawer({ machineId, existingDraft, onClose, onSaved }: {
  machineId: string;
  existingDraft: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const counter = usePortalCounter();
  const [view, setView] = useState<"draft" | "start" | "food" | "machines" | "payment">(existingDraft ? "draft" : "start");
  const [invalid, setInvalid] = useState("");
  const [resolving, setResolving] = useState(false);
  const draft = counter.draft;
  const back = () => { setInvalid(""); setView("start"); };

  if (!draft) return <><DrawerHeader title="Start session" onClose={onClose} /><p className="drawer-content">Opening the counter…</p></>;

  const bill = getBill(draft);
  const occupied = new Set(counter.orders.flatMap(({ sessions }) => sessions.filter(activeSession).map(({ machineId }) => machineId)));
  const chosen = draft.selections.flatMap(({ machines }) => machines.map(({ machineId }) => machineId));

  function addMachine(id: string) {
    if (counter.draft && !occupied.has(id)) counter.save(prepareDraftMachine(counter.draft, id));
    back();
  }

  async function start() {
    if (!bill.complete) { setInvalid("Review the duration and agreed price for each machine."); return; }
    if (normalizePhone(draft!.phone) === null) { setInvalid("Enter a valid 10-digit Indian mobile number."); return; }
    if (bill.due < 0) { setInvalid("The advance exceeds the bill total. Review the payment."); return; }
    if (chosen.some((id) => occupied.has(id))) { setInvalid("A selected machine is now occupied. Remove it or select another machine."); return; }
    setInvalid("");
    if (await counter.start()) onSaved(chosen.length > 1 ? "Group session started." : `${machineName(chosen[0])} started.`);
  }

  if (view === "draft") return <>
    <DrawerHeader title="Unfinished entry" onClose={onClose} />
    <div className="drawer-content drawer-fields">
      <p>Continue the draft you started or add {machineName(machineId)} to it.</p>
      <button className="primary-button" type="button" onClick={() => addMachine(machineId)}>Add machine to draft</button>
      <button className="outline-button" type="button" onClick={back}>Continue draft</button>
      <Link className="text-button" href="/new-entry/">Open original entry form</Link>
    </div>
  </>;

  if (view === "food") return <>
    <DrawerHeader title="Add food or coins" onBack={back} onClose={onClose} />
    <div className="drawer-content drawer-fields">
      <FoodPicker menu={counter.menu} picks={draft.food ?? []} onChange={(food) => counter.save({ ...draft, food })} />
      <CoinPicker tokens={draft.extras.tokens} onChange={(tokens) => counter.save({ ...draft, extras: { ...draft.extras, tokens } })} />
      <DrawerFooter><Row label="Food and coins">{money(bill.food + bill.maggi + bill.tokens)}</Row><button type="button" className="primary-button" onClick={back}>Done</button></DrawerFooter>
    </div>
  </>;

  if (view === "machines") return <>
    <DrawerHeader title="Add another machine" onBack={back} onClose={onClose} />
    <div className="drawer-content"><MachinePicker occupied={new Set([...occupied, ...chosen])} onChoose={addMachine} /></div>
  </>;

  if (view === "payment") return <>
    <DrawerHeader title="Add advance payment" onBack={back} onClose={onClose} />
    <div className="drawer-content drawer-fields">
      {draft.payments.map((item) => <Row key={item.id} label={item.method}>{money(item.paise)}</Row>)}
      {draft.payments.length > 0 && <button type="button" className="text-button" onClick={() => counter.save({ ...draft, payments: [] })}>Clear advance</button>}
      <Row label="Amount left">{money(bill.due)}</Row>
      {bill.due > 0 && <PaymentFields ceiling={bill.due} label={(paise) => `Add ${money(paise)} advance`} onConfirm={async (items) => {
        counter.save({ ...draft, payments: [...draft.payments, ...items] });
        back();
      }} />}
    </div>
  </>;

  return <>
    <DrawerHeader title="Start session" onClose={onClose} />
    <div className="drawer-content drawer-fields">
      {chosen.length === 1 && <div className="drawer-item drawer-customer">
        <h3>{machineName(chosen[0])}</h3>
        <span className={`floor-badge ${occupied.has(chosen[0]) ? "expired" : "available"}`}>{occupied.has(chosen[0]) ? "Occupied" : "Available"}</span>
      </div>}
      <CustomerFields draft={draft} onChange={counter.save} onResolving={setResolving} />
      {draft.selections.flatMap((selection) => selection.machines.map((choice, index) => {
        const machine = getMachine(choice.machineId)!;
        const controllers = getActivity(machine.activityId).controllerQuote;
        const update = (next: typeof selection) => counter.save({
          ...draft, selections: draft.selections.map((line) => line.id === next.id ? next : line),
        });
        return <section key={machine.id} className="drawer-session">
          {chosen.length > 1 && <div className="drawer-item">
            <div><h3>{machineName(machine.id)}</h3><span className={`floor-badge ${occupied.has(machine.id) ? "expired" : "available"}`}>{occupied.has(machine.id) ? "Occupied" : "Available"}</span></div>
            <button className="text-button" type="button" onClick={() => {
              const remaining = selection.machines.filter(({ machineId }) => machineId !== machine.id);
              update({ ...selection, machines: remaining, controllers: remaining.length ? selection.controllers : { quantity: 0, paise: 0 } });
            }}>Remove</button>
          </div>}
          <DurationFields machine={machine} time={choice.time} onChange={(time) => update({
            ...selection, machines: selection.machines.map((item) => item.machineId === choice.machineId ? { ...item, time } : item),
          })} />
          {controllers && index === 0 && <div className="drawer-columns">
            <Field label="Extra controllers"><WholeInput value={selection.controllers.quantity} onChange={(e) => {
              const quantity = Number(e.target.value);
              if (!Number.isInteger(quantity) || quantity < 0) return;
              update({ ...selection, controllers: { quantity, paise: quantity ? selection.controllers.paise || controllers : 0 } });
            }} /></Field>
            {selection.controllers.quantity > 0 && <Field label="Controller charge (₹)">
              <MoneyInput value={amountInput(selection.controllers.paise)} onChange={(e) => {
                const paise = parseAmount(e.target.value);
                if (paise != null) update({ ...selection, controllers: { ...selection.controllers, paise } });
              }} />
            </Field>}
          </div>}
        </section>;
      }))}
      <div className="drawer-options">
        <button className="outline-button" type="button" onClick={() => setView("machines")}>+ Add another machine</button>
        <button className="outline-button" type="button" onClick={() => setView("food")}>+ Add food or coins</button>
        <button className="outline-button" type="button" onClick={() => setView("payment")}>+ Add payment</button>
      </div>
      <div className="drawer-fields">
        <Row label={chosen.length > 1 ? `Gaming and controllers · ${chosen.length} machines` : "Gaming and controllers"}>{money(bill.calculated - bill.food - bill.maggi - bill.tokens)}</Row>
        {bill.food + bill.maggi + bill.tokens > 0 && <Row label="Food and coins">{money(bill.food + bill.maggi + bill.tokens)}</Row>}
        {draft.override && <Row label="Agreed bill adjustment">{money(bill.final - bill.calculated)}</Row>}
        <Row label="Advance received">{money(bill.paid)}</Row>
      </div>
      {(invalid || counter.error) && <p className="field-error" role="alert">{invalid || counter.error}</p>}
      <DrawerFooter>
        <Row label="Total">{money(bill.final)}</Row>
        <button className="primary-button" type="button" disabled={counter.busy || resolving || !chosen.length} onClick={() => void start()}>{counter.busy ? "Saving…" : "Start session"}</button>
      </DrawerFooter>
    </div>
  </>;
}

export function QuickSaleDrawer({ draft, onChange, coinsFirst, onClose, onSaved, onAttach }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  coinsFirst: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onAttach: (order: Order, draft: Draft) => Promise<string | void>;
}) {
  const counter = usePortalCounter();
  const [view, setView] = useState<"sale" | "payment">("sale");
  const [orderId, setOrderId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);
  const inFlight = useRef(false);
  const bill = getBill(draft);
  const active = counter.orders.filter(({ sessions }) => sessions.some(activeSession));
  const selected = active.find(({ id }) => id === orderId);

  async function submit(order?: Order, payments: RecordedPayment[] = []) {
    if (inFlight.current) return "The sale is being saved.";
    if (!bill.complete) return "Choose food or coins with a valid quantity and price.";
    if (!order && normalizePhone(draft.phone) === null) return "Enter a valid 10-digit Indian mobile number.";
    inFlight.current = true;
    setBusy(true);
    try {
      if (order) {
        const message = await onAttach(order, draft);
        if (message) return message;
        onSaved(`Added to bill #${order.number}.`);
      } else {
        const sale = await counter.startSale({ ...draft, payments });
        onSaved(`Sale #${sale.number} recorded.`);
      }
    } catch (error) {
      return error instanceof Error ? error.message : "Couldn't save the sale. Check your connection and try again.";
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (view === "payment") return <>
    <DrawerHeader title="Collect payment" onBack={() => setView("sale")} onClose={onClose} />
    <div className="drawer-content drawer-fields">
      <Row label="Total">{money(bill.final)}</Row>
      <PaymentFields ceiling={bill.final} label={(paise) => `Record ${money(paise)} & save sale`} onConfirm={(payments) => submit(undefined, payments)} />
    </div>
  </>;

  const food = <FoodPicker menu={counter.menu} picks={draft.food ?? []} onChange={(food) => onChange({ ...draft, food })} />;
  const coins = <CoinPicker tokens={draft.extras.tokens} onChange={(tokens) => onChange({ ...draft, extras: { ...draft.extras, tokens } })} />;
  return <>
    <DrawerHeader title={coinsFirst ? "Sell coins" : "Quick sale"} onClose={onClose} />
    <div className="drawer-content drawer-fields">
      {active.length > 0 && <Field label="Charge to">
        <select className="control" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
          <option value="">New sale</option>
          {active.map((order) => <option key={order.id} value={order.id}>#{order.number} · {order.draft.customerName}</option>)}
        </select>
      </Field>}
      {!selected && <CustomerFields draft={draft} onChange={onChange} onResolving={setResolving} />}
      {coinsFirst ? <>{coins}{food}</> : <>{food}{coins}</>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <DrawerFooter>
        <Row label="Total">{money(bill.final)}</Row>
        <button type="button" className="primary-button" disabled={busy || resolving} onClick={async () => {
          if (!bill.complete) { setError("Choose food or coins with a valid quantity and price."); return; }
          if (orderId && !selected) { setError("That session has ended. Choose another bill or a new sale."); return; }
          if (selected || bill.final === 0) setError(await submit(selected) ?? "");
          else setView("payment");
        }}>{busy ? "Saving…" : selected ? "Add to bill" : bill.final > 0 ? "Collect payment" : "Save sale"}</button>
      </DrawerFooter>
    </div>
  </>;
}
