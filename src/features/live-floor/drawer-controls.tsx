import { useEffect, useRef, useState, type ReactNode } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Field, MoneyInput, WholeInput } from "@/features/new-entry/fields";
import { getActivity, machines } from "@/lib/catalog";
import type { Draft, Extras, FoodPick, Machine, MenuProduct, PaymentDraft, RecordedPayment, TimeChoice } from "@/lib/counter-types";
import { machineName } from "@/lib/floor";
import { amountInput, durationLabel, money, packagePrice, parseAmount, tokensPrice, validMinutes } from "@/lib/pricing";

export function DrawerHeader({ title, onBack, onClose }: { title: string; onBack?: () => void; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const node = heading.current;
      if (!node || node.closest("[hidden]")) return;
      const pane = node.closest(".counter-pane");
      const active = document.activeElement;
      if (active?.matches("input, select, textarea") && pane?.contains(active) && !active.closest("[hidden]")) return;
      node.focus({ preventScroll: true });
      const panels = pane?.querySelectorAll(".drawer-content");
      Array.from(panels ?? []).find((panel) => !panel.closest("[hidden]"))?.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [title]);
  return <header className="counter-drawer-heading">
    <div>{onBack && <button className="text-button drawer-back" type="button" onClick={onBack}>‹ Back</button>}<h2 ref={heading} tabIndex={-1}>{title}</h2></div>
    <button className="icon-button" type="button" aria-label="Close drawer" onClick={onClose}><Artwork name="x" size={20} /></button>
  </header>;
}

export function DrawerFooter({ children }: { children: ReactNode }) {
  return <footer className="counter-drawer-footer">{children}</footer>;
}

export function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="bill-row drawer-row"><span>{label}</span><strong>{children}</strong></div>;
}

export function CustomerFields({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  return <>
    <Field label="Customer name" hint="Optional"><input className="control" autoComplete="off" maxLength={100} placeholder="Walk-in" value={draft.customerName} onChange={(e) => onChange({ ...draft, customerName: e.target.value })} /></Field>
    <Field label="Phone number" hint="Optional"><input className="control" type="tel" inputMode="tel" maxLength={20} placeholder="+91" value={draft.phone} onChange={(e) => onChange({ ...draft, phone: e.target.value })} /></Field>
  </>;
}

export function DurationFields({ machine, time, onChange }: { machine: Machine; time: TimeChoice | null; onChange: (time: TimeChoice) => void }) {
  const options = machine.activityId === "air-hockey" ? [15, 30, 60, 90, 120] : [30, 60, 90, 120];
  const [custom, setCustom] = useState(Boolean(time && !options.includes(time.minutes)));
  const [manualAmount, setManualAmount] = useState(time?.manual && time.manual.paise >= 0 ? amountInput(time.manual.paise) : "");
  const minutes = time?.minutes ?? getActivity(machine.activityId).short.minutes;
  const price = packagePrice(machine.activityId, minutes);

  function changeMinutes(value: number) {
    const quoted = packagePrice(machine.activityId, value);
    setManualAmount("");
    onChange({ minutes: value, ...(validMinutes(value) && quoted === null ? { manual: { paise: -1, reason: "" } } : {}) });
  }

  return <div className="drawer-fields">
    <span className="field-label">Choose time</span>
    <div className="drawer-options" aria-label="Choose time">
      {options.map((option) => <button key={option} type="button" className="outline-button" aria-pressed={!custom && minutes === option} onClick={() => { setCustom(false); changeMinutes(option); }}>{durationLabel(option)}</button>)}
      <button type="button" className="outline-button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
    </div>
    {custom && <Field label="Whole minutes"><WholeInput min={1} max={999999} value={minutes || ""} onChange={(e) => changeMinutes(Number(e.target.value))} /></Field>}
    {validMinutes(minutes) && (price === null || time?.manual) && <>
      <Field label="Agreed price (₹)"><MoneyInput value={manualAmount} onChange={(e) => {
        setManualAmount(e.target.value);
        onChange({ minutes, manual: { paise: parseAmount(e.target.value) ?? -1, reason: time?.manual?.reason ?? "" } });
      }} /></Field>
      <Field label="Reason for agreed price"><input className="control" maxLength={160} value={time?.manual?.reason ?? ""} onChange={(e) => onChange({ minutes, manual: { paise: parseAmount(manualAmount) ?? -1, reason: e.target.value } })} /></Field>
    </>}
  </div>;
}

export function MachinePicker({ occupied, onChoose }: { occupied: ReadonlySet<string>; onChoose: (id: string) => void }) {
  return <div className="drawer-options drawer-machine-options">
    {machines.map((machine) => <button key={machine.id} className="outline-button" type="button" disabled={occupied.has(machine.id)} onClick={() => onChoose(machine.id)}>{machineName(machine.id)}</button>)}
  </div>;
}

export function FoodPicker({ menu, picks, onChange }: { menu: MenuProduct[]; picks: FoodPick[]; onChange: (picks: FoodPick[]) => void }) {
  const [search, setSearch] = useState("");
  const visible = menu.filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="drawer-fields">
    <Field label="Find food"><input className="control" type="search" placeholder="Search menu" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
    {visible.map((item) => {
      const quantity = picks.find(({ productId }) => productId === item.id)?.quantity ?? 0;
      const setQuantity = (next: number) => onChange([...picks.filter(({ productId }) => productId !== item.id), ...(next > 0 ? [{ productId: item.id, unitPaise: item.unitPaise, quantity: next }] : [])]);
      return <div className="drawer-item" key={item.id}>
        <div><strong>{item.name}</strong><small>{money(item.unitPaise)} each{quantity > 0 && ` · ${money(quantity * item.unitPaise)}`}</small></div>
        <div className="drawer-stepper">
          <button type="button" className="outline-button" aria-label={`Remove one ${item.name}`} disabled={quantity <= 0} onClick={() => setQuantity(quantity - 1)}>−</button>
          <output aria-label={`${item.name} quantity`}>{quantity}</output>
          <button type="button" className="outline-button" aria-label={`Add one ${item.name}`} disabled={quantity >= 9999} onClick={() => setQuantity(quantity + 1)}>+</button>
        </div>
      </div>;
    })}
    {!visible.length && <p className="muted">{menu.length ? "No matching food." : "No menu items available."}</p>}
  </div>;
}

export function CoinPicker({ tokens, onChange }: { tokens: Extras["tokens"]; onChange: (tokens: Extras["tokens"]) => void }) {
  const [custom, setCustom] = useState(tokens.quantity > 0 && (![3, 6, 12, 24].includes(tokens.quantity) || tokens.customPaise !== undefined));
  const [price, setPrice] = useState(tokens.customPaise == null || tokens.customPaise < 0 ? "" : amountInput(tokens.customPaise));
  return <div className="drawer-fields">
    <h3>Arcade coins</h3>
    <div className="drawer-options">
      {[3, 6, 12, 24].map((quantity) => <button key={quantity} type="button" className="outline-button" aria-pressed={!custom && tokens.quantity === quantity} onClick={() => { setCustom(false); setPrice(""); onChange({ quantity: tokens.quantity === quantity ? 0 : quantity }); }}>{quantity} · {money(tokensPrice(quantity)!)}</button>)}
      <button type="button" className="outline-button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
    </div>
    {custom && <>
      <Field label="Number of coins"><WholeInput value={tokens.quantity || ""} onChange={(e) => onChange({ ...tokens, quantity: Number(e.target.value) })} /></Field>
      <Field label="Custom price (₹)" hint="Optional for packs of 3"><MoneyInput value={price} onChange={(e) => {
        setPrice(e.target.value);
        onChange({ quantity: tokens.quantity, ...(e.target.value.trim() ? { customPaise: parseAmount(e.target.value) ?? -1 } : {}) });
      }} /></Field>
    </>}
  </div>;
}

export function PaymentFields({ ceiling, label, onConfirm, disabled = false, presets = true, initialDraft, onDraftChange }: {
  ceiling: number;
  label: (paise: number) => string;
  onConfirm: (payments: RecordedPayment[]) => Promise<string | void>;
  disabled?: boolean;
  presets?: boolean;
  initialDraft?: PaymentDraft;
  onDraftChange?: (draft: PaymentDraft) => void;
}) {
  const [fields, setFields] = useState<PaymentDraft>(initialDraft ?? { method: "Cash", amount: null, cash: "", upi: "" });
  const { method, amount, cash, upi } = fields;
  function edit(changes: Partial<PaymentDraft>) {
    const next = { ...fields, ...changes };
    setFields(next);
    onDraftChange?.(next);
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; payments: RecordedPayment[] } | null>(null);
  const inFlight = useRef(false);
  const single = parseAmount(amount ?? amountInput(ceiling));
  const first = parseAmount(cash);
  const second = parseAmount(upi);
  const total = method === "Split" ? (first ?? 0) + (second ?? 0) : single ?? 0;
  const valid = total > 0 && total <= ceiling && (method !== "Split" || Boolean(first && second));

  async function confirm() {
    if (inFlight.current) return;
    if (!valid) { setError("Enter a received amount within the balance due."); return; }
    const key = JSON.stringify([method, single, first, second]);
    const payments = attempt.current?.key === key ? attempt.current.payments : method === "Split"
      ? [{ id: crypto.randomUUID(), method: "Cash" as const, paise: first! }, { id: crypto.randomUUID(), method: "UPI" as const, paise: second! }]
      : [{ id: crypto.randomUUID(), method, paise: single! }];
    attempt.current = { key, payments };
    inFlight.current = true;
    setBusy(true);
    try {
      const message = await onConfirm(payments);
      setError(message ?? "");
      if (!message) attempt.current = null;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className="drawer-fields">
    <span className="field-label">Payment method</span>
    <div className="drawer-options">
      {(["Cash", "UPI", "Split"] as const).map((option) => <button type="button" className="outline-button" key={option} aria-pressed={method === option} disabled={busy || disabled} onClick={() => edit({ method: option })}>{option}</button>)}
    </div>
    {method === "Split" ? <div className="drawer-columns">
      <Field label="Cash received (₹)"><MoneyInput value={cash} disabled={busy || disabled} onChange={(e) => edit({ cash: e.target.value })} /></Field>
      <Field label="UPI received (₹)"><MoneyInput value={upi} disabled={busy || disabled} onChange={(e) => edit({ upi: e.target.value })} /></Field>
    </div> : <>
      <Field label="Amount received (₹)"><MoneyInput value={amount ?? amountInput(ceiling)} disabled={busy || disabled} onChange={(e) => edit({ amount: e.target.value })} /></Field>
      {presets && <div className="drawer-options">
        {[5000, 10000, 20000].map((value) => <button type="button" key={value} disabled={value > ceiling || busy || disabled} className="outline-button" onClick={() => edit({ amount: amountInput(value) })}>{money(value)}</button>)}
        <button type="button" className="outline-button" disabled={busy || disabled} onClick={() => edit({ amount: null })}>Full</button>
      </div>}
    </>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <DrawerFooter><button type="button" className="primary-button" disabled={busy || disabled} onClick={() => void confirm()}>{busy ? "Saving…" : label(total)}</button></DrawerFooter>
  </div>;
}
