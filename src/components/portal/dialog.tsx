"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Artwork } from "./artwork";

export function Dialog({ title, children, onClose, className = "", orderId }: { title: string; children: ReactNode; onClose: () => void; className?: string; orderId?: string }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node?.showModal();
    node?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();

    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`portal-dialog ${className}`}
      aria-labelledby={heading}
      data-order-id={orderId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="dialog-header">
        <h2 id={heading}>{title}</h2>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close dialog"><Artwork name="x" size={20} /></button>
      </header>
      {children}
    </dialog>
  );
}
