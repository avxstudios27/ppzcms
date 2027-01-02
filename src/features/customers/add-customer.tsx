import { useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/portal/dialog";
import { usePortalCounter } from "@/components/portal/portal-context";
import { DrawerFooter, DrawerHeader } from "@/features/live-floor/drawer-controls";
import { Field } from "@/features/new-entry/fields";
import { isIdentified, sharedPhoneMessage } from "@/lib/customers";
import { CounterError } from "@/lib/order";
import { normalizePhone } from "@/lib/pricing";
import { CustomerHint, useCustomerSuggestions } from "./customer-fields";

export function AddCustomer({ close, open }: { close: () => void; open: (id: string) => void }) {
  const counter = usePortalCounter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [allowSharedPhone, setAllowSharedPhone] = useState(false);
  const [issue, setIssue] = useState("");
  const [saving, setSaving] = useState(false);
  const attempt = useRef<{ key: string; id: string } | undefined>(undefined);
  const busy = useRef(false);
  const { data, retry } = useCustomerSuggestions("", phone, true, true);
  const matches = data ?? [];
  const writable = counter.connection === "connected" || counter.connection === "polling";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !writable) return;
    const mobile = normalizePhone(phone);
    if (!isIdentified(name, "")) { setIssue("Enter the customer’s name."); return; }
    if (mobile === null) { setIssue("Enter a valid 10-digit Indian mobile number."); return; }
    if (matches.length && !allowSharedPhone) { setIssue(sharedPhoneMessage); return; }
    setIssue("");
    busy.current = true;
    setSaving(true);
    const key = JSON.stringify([name.trim(), mobile, allowSharedPhone]);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    try {
      const id = await counter.createCustomer({ id: attempt.current.id, name: name.trim(), phone: mobile, allowSharedPhone });
      open(id);
    } catch (error) {
      setIssue(error instanceof CounterError ? error.message : "Couldn’t save this customer. Your details are here. Try again.");
      retry();
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function dismiss() { if (!busy.current) close(); }

  return <Dialog title="Add customer" className="counter-drawer" drawer onClose={dismiss}>
    <div className="counter-pane">
      <DrawerHeader title="Add customer" onClose={dismiss} />
      <form className="drawer-content drawer-fields" noValidate onSubmit={(event) => void submit(event)}>
        <Field label="Customer name"><input data-initial-focus className="control" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} disabled={saving} required /></Field>
        <Field label="Phone number" hint="Optional"><input className="control" type="tel" inputMode="tel" maxLength={20} value={phone} placeholder="+91"
          onChange={(event) => { setPhone(event.target.value); setAllowSharedPhone(false); setIssue(""); }} disabled={saving} /></Field>
        {matches.length > 0 && <section className="customer-match-list">
          <h3>Existing customers with this number</h3>
          {matches.map((customer) => <div key={customer.id} className="customer-match">
            <span><CustomerHint customer={customer} /></span>
            <div>
              <button type="button" className="text-button customer-action" onClick={() => open(customer.id)} disabled={saving}>Use this customer</button>
              <button type="button" className="text-button customer-action" onClick={() => open(customer.id)} disabled={saving}>View history</button>
            </div>
          </div>)}
        </section>}
        {(matches.length > 0 || issue === sharedPhoneMessage) && <button type="button" className="outline-button customer-action" aria-pressed={allowSharedPhone}
          onClick={() => { setAllowSharedPhone((value) => !value); setIssue(""); }} disabled={saving}>Different customer</button>}
        {allowSharedPhone && <p className="muted">Save a separate profile using this shared number.</p>}
        {!writable && <p className="muted">Reconnect before saving this customer.</p>}
        {issue && <p className="field-error" role="alert">{issue}</p>}
        <DrawerFooter>
          <button type="submit" className="primary-button" disabled={saving || !writable || (matches.length > 0 && !allowSharedPhone)}>
            {saving ? "Saving…" : "Save customer"}
          </button>
        </DrawerFooter>
      </form>
    </div>
  </Dialog>;
}
