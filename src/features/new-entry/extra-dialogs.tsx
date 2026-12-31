import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "@/components/portal/dialog";
import type { Extras, PaymentMethod, RecordedPayment } from "@/lib/counter-types";
import { amountInput, MAGGI_PAISE, money, parseAmount, tokensPrice, validAmount } from "@/lib/pricing";
import { Field, MoneyInput, WholeInput } from "./fields";

function FormDialog({ title, submitLabel, children, onApply, onClose }: {
  title: string;
  submitLabel: string;
  children: ReactNode;
  onApply: () => string | void | Promise<string | void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitted = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitted.current) return;
    submitted.current = true;
    setBusy(true);
    try {
      setError(await onApply() ?? "");
    } catch {
      setError("The action could not be confirmed. Try again.");
    } finally {
      submitted.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <form className="dialog-body scoped-form" noValidate onSubmit={submit}>
        {children}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="outline-button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ExtrasDialog({ extras, onApply, onClose }: {
  extras: Extras;
  onApply: (extras: Extras) => string | void | Promise<string | void>;
  onClose: () => void;
}) {
  const [maggi, setMaggi] = useState(String(extras.maggi));
  const [quantity, setQuantity] = useState(String(extras.tokens.quantity));
  const [custom, setCustom] = useState(extras.tokens.customPaise !== undefined);
  const [amount, setAmount] = useState(extras.tokens.customPaise === undefined ? "" : amountInput(extras.tokens.customPaise));

  const coinTotal = custom ? parseAmount(amount) : tokensPrice(Number(quantity));
  const preview = Number(maggi) * MAGGI_PAISE + (coinTotal ?? 0);

  return (
    <FormDialog title="Food & coins" submitLabel="Apply to bill" onClose={onClose} onApply={() => {
      const servings = Number(maggi);
      const tokens = Number(quantity);
      if (!Number.isSafeInteger(servings) || servings < 0 || !validAmount(servings * MAGGI_PAISE)) return "Enter a valid whole number of Maggi servings.";
      if (!Number.isSafeInteger(tokens) || tokens < 0) return "Enter a valid whole token quantity.";
      if (tokens > 0 && coinTotal === null) return custom ? "Enter a valid total for the custom tokens." : "Use multiples of 3 or enter a custom token price.";

      return onApply({ maggi: servings, tokens: { quantity: tokens, ...(custom && tokens > 0 && coinTotal !== null ? { customPaise: coinTotal } : {}) } });
    }}>
      <Field label="Maggi servings" hint="₹50 per serving">
        <WholeInput value={maggi} onChange={(event) => setMaggi(event.target.value)} data-initial-focus />
      </Field>
      <Field label="Arcade tokens" hint="₹10 for 3 · ₹20 for 6">
        <WholeInput value={quantity} onChange={(event) => setQuantity(event.target.value)} />
      </Field>
      <label className="flex items-center gap-2"><input type="checkbox" checked={custom} onChange={(event) => setCustom(event.target.checked)} />Custom token price</label>
      {custom && <Field label="Total token price (₹)"><MoneyInput value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>}
      {validAmount(preview) && <p className="bill-row"><strong>Food &amp; coins subtotal</strong><strong>{money(preview)}</strong></p>}
    </FormDialog>
  );
}

export function PaymentDialog({ payment, maximum, onApply, onClose }: {
  payment?: RecordedPayment;
  maximum: number;
  onApply: (payment: RecordedPayment) => string | void | Promise<string | void>;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(payment ? amountInput(payment.paise) : "");
  const [paymentId] = useState(() => payment?.id ?? crypto.randomUUID());
  const [method, setMethod] = useState<PaymentMethod>(payment?.method ?? "Cash");

  return (
    <FormDialog title={payment ? "Edit payment" : "Add payment"} submitLabel="Record payment" onClose={onClose} onApply={() => {
      const paise = parseAmount(amount);
      if (paise === null || paise === 0) return "Enter a payment greater than ₹0.";
      if (paise > maximum) return `Enter a payment of ${money(maximum)} or less.`;
      return onApply({ id: paymentId, method, paise });
    }}>
      <p className="muted">Record money already received. Available balance {money(maximum)}.</p>
      <Field label="Amount received (₹)"><MoneyInput value={amount} onChange={(event) => setAmount(event.target.value)} data-initial-focus /></Field>
      <Field label="Payment method">
        <select className="control" value={method} onChange={(event) => setMethod(event.target.value === "UPI" ? "UPI" : "Cash")}>
          <option>Cash</option><option>UPI</option>
        </select>
      </Field>
    </FormDialog>
  );
}

export function ControllersDialog({ quantity, quote, current, onApply, onClose }: {
  quantity: number;
  quote: number;
  current?: number;
  onApply: (paise: number) => string | void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(current === undefined ? "" : amountInput(current));

  return (
    <FormDialog title="Extra controllers" submitLabel="Apply to bill" onClose={onClose} onApply={() => {
      const paise = parseAmount(amount);
      if (paise === null) return "Enter the total agreed controller charge.";
      return onApply(paise);
    }}>
      <p className="muted">{quantity} selected · Quoted rate {money(quote)}</p>
      <Field label="Total controller charge (₹)">
        <MoneyInput value={amount} onChange={(event) => setAmount(event.target.value)} data-initial-focus />
      </Field>
    </FormDialog>
  );
}
