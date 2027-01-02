"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/portal/dialog";
import { usePortalCounter } from "@/components/portal/portal-context";
import { sharedPhoneMessage } from "@/lib/customers";
import { occupiedMachines } from "@/lib/order";
import { createSelection, getActivity, machines } from "@/lib/catalog";
import type { ActivityId, ActivitySelection, Draft, RecordedPayment, TimeChoice } from "@/lib/counter-types";
import { agreePrice, getBill, money, normalizePhone, validAmount } from "@/lib/pricing";
import { BillPanel } from "./bill-panel";
import { CustomSession } from "./custom-session";
import { EntryForm } from "./entry-form";
import { ControllersDialog, ExtrasDialog, PaymentDialog } from "./extra-dialogs";


type OpenDialog =
  | { kind: "custom" | "extras" }
  | { kind: "controllers"; quantity: number }
  | { kind: "payment"; payment?: RecordedPayment }
  | { kind: "override"; candidate: Draft };

export function NewEntry() {
  const counter = usePortalCounter();
  const confirmation = useRef<HTMLHeadingElement>(null);
  const confirmed = Boolean(counter.confirmation);

  useEffect(() => {
    if (confirmed) confirmation.current?.focus();
  }, [confirmed]);

  return (
    <>
      <div className="page-heading">
        <h1>New entry</h1>
        {counter.draft && <strong>{counter.demo || counter.confirmation ? `Order #${counter.draft.number}` : "New order"}</strong>}
      </div>
      {!counter.demo && counter.connection === "polling" && (
        <p className="error-banner connection-delayed" role="status">Live updates delayed. This counter refreshes every 5 seconds.</p>
      )}
      {!counter.demo && counter.connection !== "connected" && counter.connection !== "polling" && (
        <p className="error-banner" role="status">{counter.connection === "offline" ? "Offline" : "Reconnecting"} · Draft edits stay on this counter.</p>
      )}
      {counter.error && (
        <div className="error-banner" role="alert">
          {counter.error}
          {counter.error === sharedPhoneMessage && counter.draft && <button type="button" className="text-button" onClick={() => {
            if (counter.draft) counter.save({ ...counter.draft, allowSharedPhone: true });
          }}>Different customer</button>}
          {counter.saveState === "error" && <button className="text-button" type="button" onClick={counter.retry}>{counter.draft ? "Retry save" : "Try again"}</button>}
        </div>
      )}
      {counter.confirmation ? (
        <section className="panel confirmation" aria-labelledby="confirmation-title">
          <h2 id="confirmation-title" ref={confirmation} tabIndex={-1}>Order #{counter.confirmation.number} saved</h2>
          <p role="status">
            {counter.confirmation.sessions.length > 0 && `${counter.confirmation.sessions.length} ${counter.confirmation.sessions.length === 1 ? "session" : "sessions"} started. `}
            Balance {money(counter.confirmation.balancePaise)}.
          </p>
          <button className="primary-button" type="button" disabled={counter.busy} onClick={counter.newEntry}>Start another entry</button>
        </section>
      ) : counter.draft ? <NewEntryEditor key={counter.draft.id} counter={counter} draft={counter.draft} /> : (
        <p role="status" className="muted">{counter.saveState === "loading" ? "Opening local counter…" : "The local counter could not be opened."}</p>
      )}
    </>
  );
}

function NewEntryEditor({ counter, draft }: { counter: ReturnType<typeof usePortalCounter>; draft: Draft }) {
  const [dialog, setDialog] = useState<OpenDialog | null>(counter.openFood ? { kind: "extras" } : null);
  const [priceEditing, setPriceEditing] = useState(false);
  const [phoneChecked, setPhoneChecked] = useState(false);
  const [editError, setEditError] = useState("");
  const selection = draft.selections.find(({ id }) => id === draft.activeSelectionId) ?? draft.selections[0];
  const activity = getActivity(selection.activityId);
  const occupied = occupiedMachines(counter.orders);
  const unavailable = new Set([
    ...occupied,
    ...draft.selections.filter(({ id }) => id !== selection.id).flatMap(({ machines }) => machines.map(({ machineId }) => machineId)),
  ]);
  const customMachines = machines.filter(({ activityId, id }) => activityId === selection.activityId && !unavailable.has(id));
  const phoneError = phoneChecked && normalizePhone(draft.phone) === null ? "Enter a valid 10-digit Indian mobile number." : "";
  const bill = getBill(draft);

  function closeDialog() {
    counter.setOpenFood(false);
    setDialog(null);
  }

  function updateContents(candidate: Draft): string | void {
    const nextBill = getBill(candidate);
    if (!validAmount(nextBill.calculated)) return "The revised bill exceeds the supported total. Reduce the quantity or amount.";
    if (draft.override) {
      setDialog({ kind: "override", candidate });
      setEditError("");
      return;
    }
    if (bill.paid > nextBill.calculated || (bill.paid > 0 && !nextBill.complete)) {
      return "Correct the recorded payments before making this change.";
    }
    counter.save(candidate);
    setEditError("");
    closeDialog();
  }

  function report(result: string | void) {
    if (result) setEditError(result);
  }

  function setSelection(next: ActivitySelection) {
    return updateContents({ ...draft, selections: draft.selections.map((item) => item.id === next.id ? next : item) });
  }

  function selectEditor(id: string) {
    if (id !== draft.activeSelectionId) counter.save({ ...draft, activeSelectionId: id });
  }

  function addSelection(activityId: ActivityId = selection.activityId) {
    const empty = draft.selections.find(({ machines }) => machines.length === 0);
    const next = { ...(empty ?? createSelection(activityId)), activityId, presetMinutes: null };
    counter.save({
      ...draft,
      activeSelectionId: next.id,
      selections: empty ? draft.selections.map((item) => item.id === empty.id ? next : item) : [...draft.selections, next],
    });
  }

  function chooseActivity(id: ActivityId) {
    if (id === selection.activityId) return;
    const existing = draft.selections.find(({ activityId, machines }) => activityId === id && machines.length > 0);
    if (existing) selectEditor(existing.id);
    else addSelection(id);
  }

  function removeMachine(groupId: string, machineId: string) {
    const group = draft.selections.find(({ id }) => id === groupId);
    if (!group) return;
    const remaining = group.machines.filter((item) => item.machineId !== machineId);
    const otherGroups = draft.selections.filter(({ id, machines }) => id !== groupId && machines.length > 0);
    if (!remaining.length && otherGroups.length) {
      report(updateContents({
        ...draft,
        activeSelectionId: draft.activeSelectionId === groupId ? otherGroups[0].id : draft.activeSelectionId,
        selections: draft.selections.filter(({ id }) => id !== groupId),
      }));
      return;
    }
    report(setSelection({
      ...group,
      machines: remaining,
      controllers: remaining.length ? group.controllers : { quantity: 0, paise: 0 },
    }));
  }

  function toggleMachine(machineId: string) {
    if (selection.machines.some((item) => item.machineId === machineId)) {
      removeMachine(selection.id, machineId);
      return;
    }
    if (unavailable.has(machineId)) return;
    const time = selection.presetMinutes === null ? null : { minutes: selection.presetMinutes };
    report(setSelection({ ...selection, machines: [...selection.machines, { machineId, time }] }));
  }

  function chooseDuration(minutes: number) {
    if (!selection.machines.length) {
      counter.save({
        ...draft,
        selections: draft.selections.map((item) => item.id === selection.id ? { ...item, presetMinutes: minutes } : item),
      });
      return;
    }

    report(setSelection({
      ...selection,
      presetMinutes: minutes,
      machines: selection.machines.map(({ machineId }) => ({ machineId, time: { minutes } })),
    }));
  }

  function applyCustom(machineId: string, time: TimeChoice) {
    if (unavailable.has(machineId)) return "This machine is unavailable. Choose another machine.";
    const configured = selection.machines.some((item) => item.machineId === machineId);
    const next = { machineId, time };
    return setSelection({
      ...selection,
      machines: configured
        ? selection.machines.map((item) => item.machineId === machineId ? next : item)
        : [...selection.machines, next],
    });
  }

  function applyPayment(payment: RecordedPayment) {
    const existing = draft.payments.some(({ id }) => id === payment.id);
    counter.save({
      ...draft,
      payments: existing ? draft.payments.map((item) => item.id === payment.id ? payment : item) : [...draft.payments, payment],
    });
    closeDialog();
  }

  function applyPrice(paise: number | null) {
    counter.save({ ...draft, override: paise === null ? null : agreePrice(bill.calculated, paise) });
    setPriceEditing(false);
  }

  function start() {
    setEditError("");
    setPhoneChecked(true);
    if (normalizePhone(draft.phone) === null) {
      document.querySelector<HTMLInputElement>('input[type="tel"]')?.focus();
      return;
    }
    void counter.start();
  }

  function renderDialog() {
    switch (dialog?.kind) {
      case "custom":
        return <CustomSession selection={selection} machines={customMachines} onClose={closeDialog} onApply={applyCustom} />;
      case "extras":
        return <ExtrasDialog extras={draft.extras} onClose={closeDialog} onApply={(extras) => updateContents({ ...draft, extras })} />;
      case "controllers":
        return (
          <ControllersDialog
            quantity={dialog.quantity}
            quote={activity.controllerQuote ?? 0}
            current={dialog.quantity === selection.controllers.quantity ? selection.controllers.paise : undefined}
            onClose={closeDialog}
            onApply={(paise) => setSelection({ ...selection, controllers: { quantity: dialog.quantity, paise } })}
          />
        );
      case "payment":
        return (
          <PaymentDialog
            payment={dialog.payment}
            maximum={bill.due + (dialog.payment?.paise ?? 0)}
            onClose={closeDialog}
            onApply={applyPayment}
          />
        );
      case "override": {
        const candidate = dialog.candidate;
        const next = getBill({ ...candidate, override: null });
        const agreed = draft.override?.finalPaise ?? bill.final;
        const canKeep = next.complete && agreed >= bill.paid;
        // With a payment recorded, require a fully priced replacement bill.
        const canRecalculate = bill.paid === 0 || (next.complete && next.calculated >= bill.paid);

        return (
          <Dialog title="Review agreed price" onClose={closeDialog}>
            <div className="dialog-body scoped-form">
              <p>The bill changed. Keep the agreed total or use the updated calculated price.</p>
              {(!canKeep || !canRecalculate) && <p className="muted">An agreed price needs a complete bill. Existing payments must fit within the chosen total.</p>}
              <button
                className="primary-button" type="button" disabled={!canKeep}
                onClick={() => { counter.save({ ...candidate, override: agreePrice(next.calculated, agreed) }); closeDialog(); }}
              >Keep agreed total · {money(agreed)}</button>
              <button
                className="outline-button" type="button" disabled={!canRecalculate}
                onClick={() => { counter.save({ ...candidate, override: null }); closeDialog(); }}
              >Recalculate{next.complete && ` · ${money(next.calculated)}`}</button>
              <button className="text-button self-start" type="button" onClick={closeDialog} data-initial-focus>Cancel change</button>
            </div>
          </Dialog>
        );
      }
      default:
        return null;
    }
  }

  return (
    <>
      {editError && <p className="error-banner" role="alert">{editError}</p>}
      {draft.customerId && <div className="customer-selection">
        <span>Using <strong>{draft.customerName}</strong></span>
        <button type="button" className="text-button" onClick={() => counter.save({ ...draft, customerId: undefined, customerName: "", phone: "", allowSharedPhone: false })}>Change customer</button>
      </div>}
      <div className="entry-grid">
        <EntryForm
          draft={draft}
          selection={selection}
          occupied={occupied}
          unavailable={unavailable}
          phoneError={phoneError}
          locked={priceEditing || counter.busy}
          onCustomer={(field, value) => counter.save({ ...draft, [field]: value, allowSharedPhone: field === "phone" ? false : draft.allowSharedPhone })}
          onPhoneBlur={() => setPhoneChecked(true)}
          onActivity={chooseActivity}
          onMachine={toggleMachine}
          onDuration={chooseDuration}
          onCustom={() => customMachines.length && setDialog({ kind: "custom" })}
          onControllers={(quantity) => quantity > 0
            ? setDialog({ kind: "controllers", quantity })
            : report(setSelection({ ...selection, controllers: { quantity: 0, paise: 0 } }))}
          onAdd={() => addSelection()}
          onExtras={() => setDialog({ kind: "extras" })}
          onEditSelection={selectEditor}
        />
        <BillPanel
          draft={draft}
          busy={counter.busy}
          priceEditing={priceEditing}
          setPriceEditing={setPriceEditing}
          onPrice={applyPrice}
          onPayment={(payment) => setDialog({ kind: "payment", payment })}
          onRemovePayment={(id) => counter.save({ ...draft, payments: draft.payments.filter((payment) => payment.id !== id) })}
          onRemoveMachine={removeMachine}
          onEditSelection={selectEditor}
          onStart={start}
        />
      </div>
      <a className="mobile-bill-link" href="#current-bill">Current bill <strong>{money(bill.due)}</strong></a>
      {renderDialog()}
    </>
  );
}
