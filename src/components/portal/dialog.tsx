"use client";

import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { Artwork } from "./artwork";

export function Dialog({ title, children, onClose, className = "", orderId, drawer = false, dismissOutside = false, style }: { title: string; children: ReactNode; onClose: () => void; className?: string; orderId?: string; drawer?: boolean; dismissOutside?: boolean; style?: CSSProperties }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    const fallback = trigger?.closest("article")?.querySelector<HTMLButtonElement>(".floor-card-target");
    node?.showModal();
    node?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();

    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      else if (fallback?.isConnected) fallback.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      style={style}
      className={`portal-dialog ${className}`}
      aria-labelledby={drawer ? undefined : heading}
      aria-label={drawer ? title : undefined}
      data-order-id={orderId}
      onClick={dismissOutside ? (event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      } : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {!drawer && <header className="dialog-header">
        <h2 id={heading}>{title}</h2>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close dialog"><Artwork name="x" size={20} /></button>
      </header>}
      {children}
    </dialog>
  );
}
