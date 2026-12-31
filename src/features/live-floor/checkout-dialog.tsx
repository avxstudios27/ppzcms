import { useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/portal/dialog";
import { Artwork } from "@/components/portal/artwork";
import { Field, MoneyInput } from "@/features/new-entry/fields";
import type { FloorAction, Order, PaymentMethod } from "@/lib/counter-types";
import { money, parseAmount } from "@/lib/pricing";
import { OrderSummary } from "./order-summary";

type Mode = PaymentMethod | "Split";

export function CheckoutDialog({ order, onClose, onApply }: {
  order: Order;
  onClose: () => void;
  onApply: (action: FloorAction) => Promise<string | void>;
}) {
  const [mode, setMode] = useState<Mode>("Cash");
  const [amounts, setAmounts] = useState({ Cash: "", UPI: "" });
  const [ids] = useState(() => ({ Cash: crypto.randomUUID(), UPI: crypto.randomUUID() }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const methods: PaymentMethod[] = mode === "Split" ? ["Cash", "UPI"] : [mode];
  const payments = methods.map((method) => ({ id: ids[method], method, paise: parseAmount(amounts[method]) ?? 0 }));
  const total = payments.reduce((sum, payment) => sum + payment.paise, 0);
  const balance = order.balancePaise - total;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (payments.some(({ paise }) => paise <= 0) || balance < 0) {
      setError(balance < 0 ? "Payment cannot exceed the outstanding balance." : "Enter a positive amount for each selected method.");
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const action: FloorAction = payments.length === 1
        ? { kind: "payment", payment: payments[0] }
        : { kind: "payments", payments };
      setError(await onApply(action) ?? "");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog orderId={order.id} title="Checkout" onClose={busy ? () => {} : onClose} className="floor-workspace-dialog">
      <div className="dialog-body floor-workspace-grid">
        <OrderSummary order={order} />
        <form className="floor-workspace-panel scoped-form" onSubmit={submit} noValidate>
          <h3>Collect payment</h3>
          <div className="checkout-methods" role="group" aria-label="Payment method">
            {(["Cash", "UPI", "Split"] as const).map((item) => (
              <button className={mode === item ? "primary-button" : "outline-button"} type="button" key={item}
                aria-pressed={mode === item} onClick={() => { setMode(item); setError(""); }} disabled={busy}>{item}</button>
            ))}
          </div>
          {methods.map((method) => (
            <Field label={`${method} received (₹)`} key={method}>
              <MoneyInput value={amounts[method]} disabled={busy} onChange={(event) => {
                setAmounts((current) => ({ ...current, [method]: event.target.value }));
                setError("");
              }} />
            </Field>
          ))}
          <dl className="floor-dialog-totals">
            <div className="bill-row"><dt>Payment total</dt><dd>{money(total)}</dd></div>
            <div className="bill-row"><dt>Remaining after payment</dt><dd>{balance < 0 ? "Over balance" : money(balance)}</dd></div>
          </dl>
          {balance === 0 && total > 0 && <p className="checkout-matched"><Artwork name="tick" />Amount matches the balance due.</p>}
          {error && <p role="alert" className="field-error">{error}</p>}
          <button className="primary-button checkout-submit" type="submit" disabled={busy}>
            <Artwork name="tick" />{busy ? "Recording…" : total > 0 ? `Confirm payment · ${money(total)}` : "Confirm payment"}
          </button>
        </form>
      </div>
    </Dialog>
  );
}
