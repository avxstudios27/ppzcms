import { useEffect, useRef, useState, type FormEvent } from "react";
import { Artwork } from "@/components/portal/artwork";
import type { Draft, RecordedPayment } from "@/lib/counter-types";
import { amountInput, getBill, money, parseAmount } from "@/lib/pricing";
import { BillLines } from "./bill-lines";
import { Field, MoneyInput } from "./fields";

interface Props {
  draft: Draft;
  busy: boolean;
  priceEditing: boolean;
  setPriceEditing: (editing: boolean) => void;
  onPrice: (paise: number | null) => void;
  onPayment: (payment?: RecordedPayment) => void;
  onRemovePayment: (id: string) => void;
  onRemoveMachine: (selectionId: string, machineId: string) => void;
  onEditSelection: (selectionId: string) => void;
  onStart: () => void;
}

export function BillPanel(props: Props) {
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (wasEditing.current && !props.priceEditing) editButton.current?.focus();
    wasEditing.current = props.priceEditing;
  }, [props.priceEditing]);

  return <BillContent key={props.priceEditing ? "editing" : "view"} {...props} editButton={editButton} />;
}

function BillContent({
  draft, busy, priceEditing, setPriceEditing, onPrice, onPayment, onRemovePayment,
  onRemoveMachine, onEditSelection, onStart, editButton,
}: Props & { editButton: React.Ref<HTMLButtonElement> }) {
  const bill = getBill(draft);
  const [price, setPrice] = useState(() => amountInput(bill.final));
  const [error, setError] = useState("");
  const entered = parseAmount(price);
  const final = priceEditing && entered !== null ? entered : bill.final;
  const adjustment = final - bill.calculated;
  const due = final - bill.paid;
  const status = bill.complete && bill.due === 0 ? "Paid" : bill.paid > 0 ? "Partially paid" : "Unpaid";
  const count = draft.selections.reduce((total, { machines }) => total + machines.length, 0);

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!priceEditing) {
      onStart();
      return;
    }
    if (entered === null || entered < bill.paid) {
      setError(entered === null ? "Enter a valid final price." : "Final price cannot be below recorded payments.");
      return;
    }
    onPrice(entered);
  }

  function reset() {
    if (bill.calculated < bill.paid) {
      setError("Correct the recorded payments before resetting to the calculated price.");
      return;
    }
    onPrice(null);
  }

  return (
    <section id="current-bill" tabIndex={-1} className={`panel bill ${priceEditing ? "price-editing" : ""}`} aria-labelledby="bill-heading">
      <form className="bill-form" onSubmit={apply} onKeyDown={(event) => {
        if (priceEditing && event.key === "Escape") {
          event.preventDefault();
          setPriceEditing(false);
        }
      }}>
        <header className="bill-header bill-row">
          <h2 id="bill-heading">Current bill</h2>
          <span className={`payment-badge ${status === "Paid" ? "paid" : ""}`}>{status}</span>
        </header>

        <BillLines draft={draft} locked={busy || priceEditing} onRemove={onRemoveMachine} onEdit={onEditSelection} />

        <div className="bill-pricing">
          <div className="bill-row calculated"><span>Calculated price</span><strong>{money(bill.calculated)}</strong></div>
          {priceEditing ? (
            <div className="price-editor">
              <Field label="Final price (₹)" error={error}>
                <MoneyInput autoFocus value={price} onChange={(event) => { setPrice(event.target.value); setError(""); }} />
              </Field>
              <Adjustment amount={adjustment} />
              <div className="bill-row price-editor-actions">
                <button className="text-button" type="button" onClick={reset}>Reset to automatic price</button>
                <button className="text-button secondary-text" type="button" onClick={() => setPriceEditing(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <>
              {draft.override && (
                <div className="applied-price">
                  <div className="bill-row"><span>Agreed price</span><strong>{money(bill.final)}</strong></div>
                  <Adjustment amount={adjustment} />
                </div>
              )}
              <button ref={editButton} className="outline-button edit-price" type="button" disabled={!bill.complete || busy} onClick={() => setPriceEditing(true)}>
                <Artwork name="edit" />Edit price
              </button>
              <div className="payments">
                <div className="bill-row">
                  <span>Advance received</span>
                  <div className="flex items-center gap-3">
                    {bill.paid > 0 && <strong>{money(bill.paid)}</strong>}
                    <button type="button" className="text-button" disabled={!bill.complete || bill.due <= 0 || busy} onClick={() => onPayment()}>+ Add payment</button>
                  </div>
                </div>
                {draft.payments.length > 0 && (
                  <ul className="payment-list">
                    {draft.payments.map((payment) => (
                      <li className="bill-row" key={payment.id}>
                        <span>{payment.method} · {money(payment.paise)}</span>
                        <div className="flex gap-3">
                          <button className="text-button" type="button" disabled={busy} onClick={() => onPayment(payment)} aria-label={`Edit ${payment.method} payment of ${money(payment.paise)}`}>Edit</button>
                          <button className="text-button" type="button" disabled={busy} onClick={() => onRemovePayment(payment.id)} aria-label={`Remove ${payment.method} payment of ${money(payment.paise)}`}>Remove</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>

        <div className="bill-footer">
          <div className="bill-row total-due" aria-live="polite">
            <strong>Total due</strong><output>{due >= 0 ? money(due) : "Review price"}</output>
          </div>
          <button className="primary-button bill-submit" type="submit" disabled={busy || (!priceEditing && !bill.complete)}>
            <Artwork name={priceEditing ? "tick" : "play"} />
            {priceEditing ? "Apply new price" : busy ? "Saving…" : !count ? "Save order" : `Start ${count} ${count === 1 ? "session" : "sessions"}`}
          </button>
        </div>
      </form>
    </section>
  );
}

function Adjustment({ amount }: { amount: number }) {
  return (
    <div className={`bill-row adjustment ${amount < 0 ? "discount" : ""}`}>
      <span>{amount < 0 ? "Discount applied" : amount > 0 ? "Surcharge applied" : "No price adjustment"}</span>
      <strong>{amount < 0 ? "− " : amount > 0 ? "+ " : ""}{money(Math.abs(amount))}</strong>
    </div>
  );
}
