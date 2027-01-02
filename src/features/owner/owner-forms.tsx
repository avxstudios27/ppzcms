import { useState, type FormEvent } from "react";
import { getActivity, type TariffRow } from "@/lib/catalog";
import { parseAmount } from "@/lib/pricing";
import { Expense, expenseCategories, inr, sources, type CloseReview, type OwnerWrite } from "@/lib/owner/report";
import { registerDateLabel } from "@/lib/register-date";
import { MoneyRows, useOwnerCommand } from "./owner-controls";

export interface Product { id: string; name: string; category: string; cost_paise: number; sell_paise: number; enabled: boolean; version: number }
export interface Rate extends TariffRow { version: number }
export interface Menu { rates: Rate[]; products: Product[] }
type EditProps = { write: OwnerWrite; refresh: () => void; close: () => void };

const formValue = (form: FormData, field: string) => String(form.get(field) ?? "").trim();
const rupees = (paise?: number) => paise === undefined ? "" : String(paise / 100);

export function ExpenseForm({ value, today, write, refresh, close }: EditProps & { value?: Expense; today: string }) {
  const command = useOwnerCommand(write, refresh);
  const [voiding, setVoiding] = useState(false);
  const [source, setSource] = useState(value?.source ?? sources[0]);
  const [category, setCategory] = useState(value?.category ?? "Supplies");
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const existing = value ? { id: value.id, version: value.version } : {};
    if (voiding) {
      void command.submit("voidExpense", { ...existing, reason: formValue(form, "reason") }, close);
    } else {
      void command.submit("expense", { ...existing, category, source, paise: parseAmount(formValue(form, "amount")),
        day: formValue(form, "day"), description: formValue(form, "description"), allowDuplicate: form.get("duplicate") === "on" }, close);
    }
  }
  if (value?.voided) return <p className="error-banner">This expense was voided. Its audit history remains available.</p>;
  return <form className="owner-form-fields" onSubmit={save}>
    {voiding ? <><p>Voiding keeps this expense in the activity log and removes its amount from the ledger.</p>
      <label className="field">Reason<input className="control" name="reason" required maxLength={250} /></label></> : <>
      <label className="field">Category<select className="control" name="category" value={category} onChange={(event) => { setCategory(event.target.value); command.setDuplicate(false); }}>
        {expenseCategories.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
      <label className="field">Amount (₹)<input className="control" name="amount" type="number" inputMode="decimal" step=".01" min=".01" max="999999999.99" defaultValue={rupees(value?.paise)} required onChange={() => command.setDuplicate(false)} /></label>
      <label className="field">Date<input className="control" name="day" type="date" max={today} min="1900-01-01" required defaultValue={value?.day ?? today} onChange={() => command.setDuplicate(false)} /></label>
      <label className="field">Paid from<select className="control" name="source" value={source} onChange={(event) => { setSource(event.target.value); command.setDuplicate(false); }}>
        {sources.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
      <label className="field">Description <span className="muted">optional</span><input className="control" name="description" maxLength={250} defaultValue={value?.description ?? ""} /></label>
      <p className="owner-info">{category === "Drawer addition" ? "This movement increases drawer cash." : source === "Cash drawer" ? "This entry reduces expected drawer cash." : "This entry does not affect expected drawer cash."}
        {["Food procurement", "Drawer addition", "Drawer withdrawal"].includes(category) && " This movement is excluded from operating profit."}</p>
      {command.duplicate && <label className="owner-info"><input type="checkbox" name="duplicate" required /> A similar expense exists. Save this as a separate expense.</label>}
    </>}
    {command.error && <p className="field-error" role="alert">{command.error}</p>}
    <div className="owner-form-actions">
      {value && !voiding && <button className="outline-button" type="button" onClick={() => setVoiding(true)}>Void expense</button>}
      <button className="outline-button" type="button" disabled={command.busy} onClick={voiding ? () => setVoiding(false) : close}>Cancel</button>
      <button className="primary-button" type="submit" disabled={command.busy}>{command.busy ? "Saving…" : voiding ? "Confirm void" : "Save expense"}</button>
    </div>
  </form>;
}

export function MenuForm({ product, write, refresh, close }: EditProps & { product?: Product }) {
  const [sell, setSell] = useState(rupees(product?.sell_paise));
  const [cost, setCost] = useState(rupees(product?.cost_paise));
  const [item] = useState(() => product?.id ?? `item-${crypto.randomUUID()}`);
  const [enabled, setEnabled] = useState(product?.enabled ?? true);
  const command = useOwnerCommand(write, refresh);
  const preview = parseAmount(sell) !== null && parseAmount(cost) !== null ? (parseAmount(sell) ?? 0) - (parseAmount(cost) ?? 0) : null;
  return <form className="owner-form-fields" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void command.submit("menu", { item, version: product?.version, category: formValue(form, "category"), name: formValue(form, "name"),
      sell: parseAmount(sell), cost: parseAmount(cost), enabled, confirmLoss: form.get("confirmLoss") === "on" }, close);
  }}>
    <label className="field">Item name<input className="control" name="name" maxLength={100} required defaultValue={product?.name} /></label>
    <label className="field">Category<select className="control" name="category" defaultValue={product?.category ?? "Food"}>{["Food", "Drink", "Snack", "Other"].map((category) => <option key={category}>{category}</option>)}</select></label>
    <label className="field">Cost per serving (₹)<input className="control" type="number" step=".01" min="0" max="99999999.99" required value={cost} onChange={(event) => setCost(event.target.value)} /></label>
    <label className="field">Selling price (₹)<input className="control" type="number" step=".01" min=".01" max="99999999.99" required value={sell} onChange={(event) => setSell(event.target.value)} /></label>
    <p className={preview !== null && preview < 0 ? "owner-warning" : "owner-success"}>Gross profit per serving <strong>{preview === null ? "—" : inr(preview)}</strong></p>
    {preview !== null && preview < 0 && <label className="owner-warning"><input type="checkbox" name="confirmLoss" required /> Confirm selling below cost</label>}
    {product && <label><input type="checkbox" checked={!enabled} onChange={(event) => setEnabled(!event.target.checked)} /> Hide item from future sales</label>}
    <p className="muted">New prices apply to future sales. Saved bills keep their prices and costs.</p>
    {command.error && <p className="field-error" role="alert">{command.error}</p>}
    <div className="owner-form-actions"><button type="button" className="outline-button" onClick={close}>Cancel</button><button className="primary-button" disabled={command.busy}>Save item</button></div>
  </form>;
}

export function RateForm({ rate, write, refresh, close }: EditProps & { rate: Rate }) {
  const [short, setShort] = useState(rupees(rate.short_paise));
  const [long, setLong] = useState(rupees(rate.long_paise));
  const [review, setReview] = useState(false);
  const command = useOwnerCommand(write, refresh);
  return <form className="owner-form-fields" onSubmit={(event) => {
    event.preventDefault();
    if (!review) { setReview(true); return; }
    void command.submit("rate", { item: rate.activity, version: rate.version, short: parseAmount(short), long: parseAmount(long), confirmed: true }, close);
  }}>
    <h3>{getActivity(rate.activity).label}</h3>
    <label className="field">{rate.short_minutes} minute price (₹)<input required className="control" type="number" min=".01" max="999999999.99" step=".01" value={short} readOnly={review} onChange={(event) => setShort(event.target.value)} /></label>
    <label className="field">{rate.long_minutes} minute price (₹)<input required className="control" type="number" min=".01" max="999999999.99" step=".01" value={long} readOnly={review} onChange={(event) => setLong(event.target.value)} /></label>
    {review && <MoneyRows rows={[[`${rate.short_minutes} minute package`, `${inr(rate.short_paise)} → ${inr(parseAmount(short) ?? 0)}`], [`${rate.long_minutes} minute package`, `${inr(rate.long_paise)} → ${inr(parseAmount(long) ?? 0)}`]]} />}
    <p className="muted">Applies to future sessions. Existing sessions keep their agreed rates.</p>
    {command.error && <p className="field-error" role="alert">{command.error}</p>}
    <div className="owner-form-actions"><button type="button" className="outline-button" onClick={review ? () => setReview(false) : close}>{review ? "Back" : "Cancel"}</button><button className="primary-button" disabled={command.busy}>{review ? "Confirm rates" : "Review change"}</button></div>
  </form>;
}

export function CostForm({ line, write, refresh, close }: EditProps & { line: { order_id: string; number: number; name: string; units: number } }) {
  const command = useOwnerCommand(write, refresh);
  const [unit, setUnit] = useState("");
  const amount = parseAmount(unit);
  return <form className="owner-form-fields" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void command.submit("legacyCost", { id: line.order_id, cost: amount, reason: formValue(form, "reason"), confirmed: true }, close);
  }}>
    <p>Bill #{line.number} · {line.name} × {line.units}. This correction applies to the legacy line on this bill.</p>
    <label className="field">Verified cost per unit (₹)<input className="control" type="number" min="0" max="99999999.99" step=".01" required value={unit} onChange={(event) => setUnit(event.target.value)} /></label>
    {amount !== null && <p className="owner-info">Recorded food cost will increase by {inr(amount * line.units)}.</p>}
    <label className="field">Cost source or reason<input className="control" name="reason" required maxLength={250} /></label>
    <label><input type="checkbox" required /> I verified this cost for this bill.</label>
    {command.error && <p className="field-error" role="alert">{command.error}</p>}
    <button className="primary-button" disabled={command.busy}>Save cost correction</button>
  </form>;
}

export function CloseForm({ day, value, write, refresh, close, reviewDue, pending }: EditProps & {
  day: string; value: CloseReview; reviewDue: () => void; pending: boolean;
}) {
  const command = useOwnerCommand(write, refresh);
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [upi, setUpi] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const { current, saved } = value;
  const snapshot = saved?.snapshot ?? current;
  const openingAmount = saved?.opening ?? parseAmount(opening);
  const expected = openingAmount === null ? null : openingAmount + snapshot.cash - snapshot.drawer_expenses + snapshot.drawer_additions - snapshot.drawer_withdrawals;
  const cashCount = saved?.counted ?? parseAmount(counted);
  const upiCount = saved?.upi_confirmed ?? parseAmount(upi);
  const cashDiff = expected === null || cashCount === null ? null : cashCount - expected;
  const upiDiff = upiCount === null ? null : upiCount - snapshot.upi;
  const difference = Boolean(cashDiff || upiDiff);
  return <form onSubmit={(event) => {
    event.preventDefault();
    if (saved || pending || value.unresolved || !reviewed) return;
    if (!confirming) { setConfirming(true); return; }
    void command.submit("close", { day, opening: openingAmount, counted: cashCount, upi: upiCount, reason, confirmed: true, revision: value.revision }, refresh);
  }} className="owner-form-fields">
    <p className="muted">{registerDateLabel(day)} · {snapshot.bills} bills · {value.unresolved ? `${value.unresolved} active sessions` : "All sessions ended"}</p>
    {saved && <p className="owner-success">Closing report saved · {new Date(saved.saved_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>}
    <div className="owner-close-columns">
      <section className="panel owner-block"><h3>Cash drawer</h3>
        {saved ? <MoneyRows rows={[["Opening cash", inr(saved.opening)]]} /> : <label className="field">Opening cash (₹)<input className="control" type="number" step=".01" min="0" required readOnly={confirming} value={opening} onChange={(event) => setOpening(event.target.value)} /></label>}
        <MoneyRows rows={[["Cash received", inr(snapshot.cash_gross)], ["Cash refunds", inr(-snapshot.cash_refunded)], ["Cash expenses", inr(-snapshot.drawer_expenses)], ["Drawer additions", inr(snapshot.drawer_additions)], ["Other withdrawals", inr(-snapshot.drawer_withdrawals)], ["Expected cash", expected === null ? "—" : inr(expected)]]} />
        {saved ? <MoneyRows rows={[["Cash counted", inr(saved.counted)]]} /> : <label className="field">Cash counted (₹)<input className="control" type="number" step=".01" min="0" required readOnly={confirming} value={counted} onChange={(event) => setCounted(event.target.value)} /></label>}
        {cashDiff !== null && <p className={cashDiff ? "owner-warning" : "owner-success"}>{cashDiff ? `${inr(Math.abs(cashDiff))} ${cashDiff < 0 ? "short" : "over"}` : "Cash matches"}</p>}
      </section>
      <section className="panel owner-block"><h3>UPI & balances</h3>
        <MoneyRows rows={[["Net UPI in portal", inr(snapshot.upi)]]} />
        {saved ? <MoneyRows rows={[["UPI confirmed", inr(saved.upi_confirmed)]]} /> : <label className="field">UPI confirmed in payment app (₹)<input className="control" type="number" step=".01" min="0" required readOnly={confirming} value={upi} onChange={(event) => setUpi(event.target.value)} /></label>}
        {upiDiff !== null && <p className={upiDiff ? "owner-warning" : "owner-success"}>{upiDiff ? `UPI difference ${inr(upiDiff)}` : "UPI matches"}</p>}
        <MoneyRows rows={saved ? [["Outstanding at close", inr(snapshot.due)], ["Current outstanding", inr(current.due)]]
          : [[`${snapshot.due_count} bills still due`, inr(snapshot.due)]]} />
        {saved && saved.snapshot.outstanding.length > 0 && <MoneyRows rows={saved.snapshot.outstanding.map((bill) => [`#${bill.number} at close`, inr(bill.due)])} />}
        {current.due_count > 0 && <button type="button" className="owner-link" onClick={reviewDue}>Review outstanding bills ›</button>}
      </section>
    </div>
    {saved ? saved.reason && <p className="owner-info">{saved.reason}</p> : <>
      {pending && <p role="status" className="owner-warning">A counter change is still being confirmed.</p>}
      {value.unresolved > 0 && <p role="alert" className="error-banner">End the remaining sessions before closing this day.</p>}
      <label className="field">{difference ? "Reason for difference" : "Closing note (optional)"}<textarea className="control" required={difference} readOnly={confirming} maxLength={250} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} required /> I reviewed the active sessions and outstanding bills.</label>
      {confirming && <p className="owner-warning">Save this closing report and lock changes to the day’s sales and expenses?</p>}
      {command.error && <div className="error-banner" role="alert">{command.error} <button type="button" className="owner-link" onClick={() => { refresh(); setConfirming(false); }}>Reload review</button></div>}
      <div className="owner-form-actions"><button type="button" className="outline-button" onClick={confirming ? () => setConfirming(false) : close}>{confirming ? "Back" : "Cancel"}</button>
        <button className="primary-button" disabled={command.busy || pending || value.unresolved > 0}>{confirming ? "Save closing report" : "Review & confirm"}</button></div>
    </>}
  </form>;
}
