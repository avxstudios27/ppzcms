import type { Order } from "../../lib/counter-types.ts";
import { activeSession, FIVE_MINUTES, ONE_MINUTE } from "../../lib/floor.ts";

export type AlertKind = "five" | "one" | "expired";

export interface FloorAlert {
  id: string;
  kind: AlertKind;
  orderId: string;
  deadline: number;
  sessionIds: string[];
  eventIds: string[];
  machineIds: string[];
  number: number;
  createdAt: number;
  read?: boolean;
  dismissed?: boolean;
  resolved?: boolean;
  soundCount?: number;
  lastSoundAt?: number;
  desktopSent?: boolean;
}

export function currentAlerts(orders: Order[], now: number) {
  const grouped = new Map<string, FloorAlert>();
  for (const order of orders) {
    for (const session of order.sessions.filter(activeSession)) {
      const left = session.endsAt - now;
      if (left > FIVE_MINUTES) continue;
      const kind = left <= 0 ? "expired" : left <= ONE_MINUTE ? "one" : "five";
      const id = `${order.id}:${session.endsAt}:${kind}`;
      const eventId = `${session.id}:${session.endsAt}:${kind}`;
      const existing = grouped.get(id);
      if (existing) {
        existing.eventIds.push(eventId);
        existing.sessionIds.push(session.id);
        existing.machineIds.push(session.machineId);
      } else {
        grouped.set(id, {
          id, kind, orderId: order.id, deadline: session.endsAt, sessionIds: [session.id], eventIds: [eventId],
          machineIds: [session.machineId], number: order.number, createdAt: now,
        });
      }
    }
  }
  return grouped;
}

export function reconcileAlerts(previous: FloorAlert[], present: Map<string, FloorAlert>, now: number, enabled: {
  audio: boolean; warning: boolean; desktop: boolean;
}) {
  let changed = false;
  const audio: { alert: FloorAlert; reminder: boolean }[] = [];
  const desktop: FloorAlert[] = [];
  const next = previous.map((item) => {
    const current = present.get(item.id);
    if (!current && !item.resolved) {
      changed = true;
      return { ...item, resolved: true, read: true };
    }
    if (current && (item.resolved || current.eventIds.join() !== item.eventIds?.join())) {
      const added = current.eventIds.some((id) => !item.eventIds?.includes(id));
      changed = true;
      return { ...item, sessionIds: current.sessionIds, eventIds: current.eventIds, machineIds: current.machineIds, resolved: false,
        ...(added ? { read: false, dismissed: false } : {}) };
    }
    return item;
  });

  for (const [id, alert] of present) {
    if (!next.some((item) => item.id === id)) {
      next.push(alert);
      changed = true;
    }
  }

  const results = next.map((item) => {
    if (item.resolved || item.dismissed) return item;
    const soundCount = item.soundCount ?? 0;
    const eligible = item.kind === "expired" || (item.kind === "five" && enabled.warning);
    const repeat = item.kind === "expired" && soundCount > 0 && soundCount < 4
      && now - (item.lastSoundAt ?? now) >= 30_000;
    let alert = item;

    if (enabled.audio && eligible && (soundCount === 0 || repeat)) {
      alert = { ...alert, soundCount: soundCount + 1, lastSoundAt: now };
      audio.push({ alert, reminder: repeat });
      changed = true;
    }
    if (enabled.desktop && item.kind === "expired" && !item.desktopSent) {
      alert = { ...alert, desktopSent: true };
      desktop.push(alert);
      changed = true;
    }
    return alert;
  });

  // Keep all unresolved alerts and only the 100 most recent historical entries.
  const history = results.filter((alert) => alert.resolved).sort((a, b) => b.createdAt - a.createdAt);
  if (history.length > 100) changed = true;
  return { changed, audio, desktop, alerts: [...results.filter((alert) => !alert.resolved), ...history.slice(0, 100)] };
}
