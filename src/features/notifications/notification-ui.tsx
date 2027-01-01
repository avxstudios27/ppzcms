"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import { indiaTime, machineName } from "@/lib/floor";
import { durationLabel } from "@/lib/pricing";
import type { FloorAlert } from "./alerts";
import { useNotifications } from "./provider";

const title = { expired: "Time’s up", five: "Ending soon", one: "1 minute remaining" };

function AlertDetails({ alert }: { alert: FloorAlert }) {
  const { orders } = useNotifications();
  const order = orders.find(({ id }) => id === alert.orderId);
  const session = order?.sessions.find(({ id }) => alert.sessionIds.includes(id));
  return (
    <>
      <strong>{title[alert.kind]}</strong>
      <p>{order?.draft.customerName || "Walk-in"} · #{alert.number}</p>
      <p>{alert.machineIds.map(machineName).join(", ")}</p>
      {alert.kind === "expired" && (
        <small>{alert.sessionIds.length > 1 ? `${alert.sessionIds.length} sessions reached their scheduled end` : session
          ? `${durationLabel(session.time.minutes)} session reached its scheduled end`
          : "Session reached its scheduled end"}</small>
      )}
    </>
  );
}

export function FloorToasts() {
  const { alerts, acknowledge, openSession } = useNotifications();
  const [target, setTarget] = useState<{ dialog: HTMLDialogElement | null; orderId?: string }>({ dialog: null });
  const { dialog, orderId: openOrder } = target;

  useEffect(() => {
    const update = () => {
      const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1) ?? null;
      const orderId = dialog?.dataset.orderId;
      setTarget((previous) => previous.dialog === dialog && previous.orderId === orderId ? previous : { dialog, orderId });
    };
    const observer = new MutationObserver(update);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "data-order-id"] });
    return () => observer.disconnect();
  }, []);

  const visible = alerts.filter(({ read, dismissed, resolved, orderId }) => !read && !dismissed && !resolved && orderId !== openOrder)
    .sort((a, b) => Number(b.kind === "expired") - Number(a.kind === "expired") || b.createdAt - a.createdAt);
  if (!visible.length || dialog?.classList.contains("notification-dialog")) return null;

  const toasts = (
    <aside className="floor-toasts" aria-label="Session alerts">
      {visible.slice(0, 3).map((alert) => (
        <section className={`floor-toast ${alert.kind}`} key={alert.id} aria-label={`${title[alert.kind]} alert`}>
          <div role={alert.kind === "expired" ? "alert" : "status"}><AlertDetails alert={alert} /></div>
          <div className="floor-toast-actions">
            {alert.kind === "expired" && <>
              <button className="text-button" type="button" onClick={() => openSession({ orderId: alert.orderId, sessionIds: alert.sessionIds, view: "extend" })}>
                {alert.sessionIds.length > 1 ? "Extend sessions" : "+ Extend"}
              </button>
            </>}
            <button className="text-button" type="button" onClick={() => openSession({ orderId: alert.orderId, sessionIds: alert.sessionIds, view: "bill" })}>Manage</button>
            <button className="text-button secondary-text" type="button" onClick={() => acknowledge(alert.id, true)}>Dismiss</button>
          </div>
        </section>
      ))}
    </aside>
  );
  return dialog ? createPortal(toasts, dialog) : toasts;
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { alerts, error, acknowledge, openSession, clearHistory } = useNotifications();
  const unread = alerts.filter(({ read, resolved }) => !read && !resolved).length;
  const history = [...alerts].sort((a, b) => Number(Boolean(a.resolved)) - Number(Boolean(b.resolved)) || b.createdAt - a.createdAt);

  return (
    <>
      <button className="notification icon-button" type="button" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Artwork name="bell" size={20} />
        {unread > 0 && <span className="notification-count">{unread}</span>}
      </button>
      {open && (
        <Dialog title="Notifications" onClose={() => setOpen(false)} className="notification-dialog">
          <div className="dialog-body notification-history">
            {error && <p role="alert" className="field-error">{error}</p>}
            {!history.length && <p className="muted">No session notifications yet.</p>}
            {history.map((alert) => (
              <article className={`notification-record ${alert.kind}`} key={alert.id}>
                <AlertDetails alert={alert} />
                <small>{indiaTime.format(alert.createdAt)}{alert.resolved && " · Resolved"}{!alert.resolved && alert.read && " · Acknowledged"}</small>
                <div className="floor-toast-actions">
                  <button className="text-button" type="button" onClick={() => {
                    setOpen(false);
                    openSession({ orderId: alert.orderId, sessionIds: alert.sessionIds, view: "bill" });
                  }}>View session</button>
                  {!alert.read && <button className="text-button secondary-text" type="button" onClick={() => acknowledge(alert.id, true)}>Mark as read</button>}
                </div>
              </article>
            ))}
            {history.some(({ resolved, read }) => resolved && read) &&
              <button className="text-button self-start" type="button" onClick={clearHistory}>Clear acknowledged history</button>}
          </div>
        </Dialog>
      )}
    </>
  );
}

export function SoundControl() {
  const [open, setOpen] = useState(false);
  const { preferences, soundEnabled, desktop, error, updateSound, enableSound, enableDesktop } = useNotifications();

  return (
    <>
      <button type="button" className="outline-button floor-header-button" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Artwork name="bell" />{soundEnabled ? "Sound on" : "Enable sound"}
      </button>
      {open && (
        <Dialog title="Notification sound" onClose={() => setOpen(false)}>
          <div className="dialog-body scoped-form">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={soundEnabled} onChange={(event) => {
                if (event.target.checked) void enableSound();
                else updateSound({ sound: false });
              }} /> Sound on
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={preferences.warning} onChange={(event) => updateSound({ warning: event.target.checked })} /> Five-minute warning sound
            </label>
            <label className="field"><span className="field-label">Volume <output>{Math.round(preferences.volume * 100)}%</output></span>
              <input type="range" min={0} max={1} step={0.01} value={preferences.volume} onChange={(event) => updateSound({ volume: Number(event.target.value) })} />
            </label>
            <button className="outline-button" type="button" onClick={() => void enableSound(true)}>Test sound</button>
            {desktop === "default" && <button className="outline-button" type="button" onClick={() => void enableDesktop()}>Enable desktop notifications</button>}
            {desktop === "granted" && <p className="muted">Desktop notifications are enabled while the portal is running.</p>}
            {desktop === "denied" && <p className="muted">Desktop notifications are blocked. In-app alerts are still available.</p>}
            {desktop === "unsupported" && <p className="muted">Desktop notifications are unavailable in this browser.</p>}
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>
        </Dialog>
      )}
    </>
  );
}
