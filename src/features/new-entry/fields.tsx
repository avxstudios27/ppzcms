import type { ComponentProps, ReactNode } from "react";

export function Field({ label, hint, error, children }: { label: ReactNode; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}{hint && <small className="field-hint">{hint}</small>}</span>
      {children}
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
}

export function MoneyInput(props: ComponentProps<"input">) {
  return <input className="control numeric" type="text" inputMode="decimal" maxLength={15} {...props} />;
}

export function WholeInput(props: ComponentProps<"input">) {
  return <input className="control numeric" type="number" inputMode="numeric" min={0} step={1} {...props} />;
}
