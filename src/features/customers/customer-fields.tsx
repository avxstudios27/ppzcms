import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { usePortalCounter } from "@/components/portal/portal-context";
import { Field } from "@/features/new-entry/fields";
import type { Draft } from "@/lib/counter-types";
import { linkCustomerToDraft, type CustomerCandidate } from "@/lib/customers";
import { normalizePhone } from "@/lib/pricing";
import { registerDateLabel, registerDay } from "@/lib/register-date";
import { useCustomerResource } from "./use-customer-resource";

export function CustomerHint({ customer }: { customer: CustomerCandidate }) {
  return <><strong>{customer.name}</strong><small>
    {customer.maskedPhone && `${customer.maskedPhone} · `}
    {customer.lastVisit !== null ? `Last visit ${registerDateLabel(registerDay(customer.lastVisit))}` : "No visits yet"}
  </small></>;
}

export function useCustomerSuggestions(name: string, phone: string, enabled: boolean, exactOnly = false) {
  const { suggestCustomers } = usePortalCounter();
  const digits = phone.replace(/[^0-9]/g, "");
  const query = exactOnly || digits.length >= 4 ? phone.trim() : name.trim();
  const exact = normalizePhone(phone) || "";
  const read = useCallback((signal: AbortSignal) => suggestCustomers(query, exact, exactOnly, signal), [suggestCustomers, query, exact, exactOnly]);
  return useCustomerResource(enabled && (exactOnly ? Boolean(exact) : query.length >= 2) ? `${query}:${exact}` : null, read, 150);
}

export function CustomerFields({ draft, onChange, onResolving }: {
  draft: Draft; onChange: (draft: Draft) => void; onResolving?: (loading: boolean) => void;
}) {
  const { readContact } = usePortalCounter();
  const suggestionsId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const [dismissed, setDismissed] = useState(false);
  const [source, setSource] = useState<"name" | "phone">("name");
  const [highlighted, setHighlighted] = useState<{ key: string; index: number }>();
  const [issue, setIssue] = useState("");
  const { data } = useCustomerSuggestions(draft.customerName, draft.phone, !draft.customerId && !dismissed);
  const candidates = data ?? [];
  const key = JSON.stringify([draft.customerName, draft.phone]);
  const index = highlighted?.key === key ? highlighted.index : -1;
  const expanded = !draft.customerId && !dismissed && candidates.length > 0;
  const active = index >= 0 ? candidates[index] : undefined;
  useEffect(() => () => { revision.current++; onResolving?.(false); }, [onResolving]);

  async function choose(id: string) {
    const request = ++revision.current;
    onResolving?.(true);
    setIssue("");
    try {
      const contact = await readContact(id, undefined, AbortSignal.timeout(10_000));
      if (revision.current === request) {
        onChange(linkCustomerToDraft(draft, contact));
        setDismissed(true);
      }
    } catch {
      if (revision.current === request) setIssue("Couldn’t open this customer. Try again.");
    } finally {
      if (revision.current === request) onResolving?.(false);
    }
  }

  function edit(field: "customerName" | "phone", value: string) {
    revision.current++;
    onResolving?.(false);
    setIssue("");
    setDismissed(false);
    onChange({ ...draft, [field]: value, customerId: undefined, allowSharedPhone: field === "phone" ? false : draft.allowSharedPhone });
  }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (!expanded) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted({ key, index: event.key === "ArrowDown" ? (index + 1) % candidates.length
        : (index <= 0 ? candidates.length - 1 : index - 1) });
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      void choose(active.id);
    }
  }

  const combobox = (field: "name" | "phone") => !draft.customerId ? {
    role: "combobox", "aria-expanded": expanded && source === field, "aria-autocomplete": "list" as const,
    "aria-controls": expanded ? suggestionsId : undefined,
    "aria-activedescendant": expanded && source === field && active ? `${suggestionsId}-${active.id}` : undefined,
  } : {};

  return <>
    <Field label="Customer name" hint="Optional"><input {...combobox("name")} ref={nameInput} onFocus={() => { setSource("name"); if (!draft.allowSharedPhone) setDismissed(false); }} onKeyDown={keyboard} className="control" autoComplete="off" maxLength={100}
      placeholder="Walk-in" readOnly={Boolean(draft.customerId)} value={draft.customerName} onChange={(event) => edit("customerName", event.target.value)} /></Field>
    <Field label="Phone number" hint="Optional"><input {...combobox("phone")} onFocus={() => { setSource("phone"); if (!draft.allowSharedPhone) setDismissed(false); }} onKeyDown={keyboard} className="control" type="tel" inputMode="tel" maxLength={20}
      placeholder="+91" readOnly={Boolean(draft.customerId)} value={draft.phone} onChange={(event) => edit("phone", event.target.value)} /></Field>
    {draft.customerId && <div className="customer-selection">
      <span>Using <strong>{draft.customerName}</strong></span>
      <button type="button" className="text-button" onClick={() => {
        setDismissed(false);
        onChange({ ...draft, customerId: undefined, customerName: "", phone: "", allowSharedPhone: false });
        nameInput.current?.focus();
      }}>Change</button>
      <button type="button" className="text-button" onClick={() => {
        setDismissed(true);
        onChange({ ...draft, customerId: undefined, allowSharedPhone: true });
      }}>Different customer</button>
    </div>}
    {expanded && <div className="customer-suggestions">
      <div className="field-label">Returning customers</div>
      <div role="listbox" aria-label="Returning customers" id={suggestionsId}>
        {candidates.map((candidate, position) => <button key={candidate.id} type="button" role="option"
          aria-selected={position === index} id={`${suggestionsId}-${candidate.id}`} onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDismissed(true); }
          }} onClick={() => void choose(candidate.id)}>
          <span><CustomerHint customer={candidate} /></span><span className="text-button">Use this customer</span>
        </button>)}
      </div>
      {candidates.some(({ exactPhone }) => exactPhone) && <button className="text-button" type="button" onClick={() => {
        onChange({ ...draft, allowSharedPhone: true }); setDismissed(true);
      }}>Different customer</button>}
    </div>}
    {issue && <p className="field-error" role="alert">{issue}</p>}
  </>;
}
