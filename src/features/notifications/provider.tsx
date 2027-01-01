"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Order } from "@/lib/counter-types";
import { indiaTime, machineName } from "@/lib/floor";
import { floorNow, subscribeFloorClock } from "@/lib/floor-clock";
import { currentAlerts, reconcileAlerts, type FloorAlert } from "./alerts";
import { editAlerts } from "./store";
import { playChime } from "./sound";

interface SoundPreferences { sound: boolean; warning: boolean; volume: number }
export interface SessionRequest {
  orderId: string;
  sessionIds?: string[];
  view: "bill" | "extend";
}
const defaults: SoundPreferences = { sound: false, warning: true, volume: 0.55 };
const settingsKey = "ppz-sound-settings";
const messageName = "ppz-alert-notify";
const readDesktopPermission = () => typeof Notification === "undefined" ? "unsupported" : Notification.permission;

interface NotificationState {
  alerts: FloorAlert[];
  error: string;
  preferences: SoundPreferences;
  soundEnabled: boolean;
  desktop: NotificationPermission | "unsupported";
  orders: Order[];
  updateSound: (settings: Partial<SoundPreferences>) => void;
  enableSound: (test?: boolean) => Promise<void>;
  enableDesktop: () => Promise<void>;
  acknowledge: (id: string, dismiss?: boolean) => void;
  clearHistory: () => void;
  openSession: (request: SessionRequest) => void;
  request: SessionRequest | null;
  closeSession: () => void;
}

const Context = createContext<NotificationState | null>(null);
export function useNotifications() {
  const value = useContext(Context);
  if (!value) throw new Error("Notifications are unavailable.");
  return value;
}

function readPreferences(): SoundPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? "{}");
    return {
      sound: saved.sound === true, warning: saved.warning !== false,
      volume: typeof saved.volume === "number" ? Math.min(1, Math.max(0, saved.volume)) : defaults.volume,
    };
  } catch { return defaults; }
}

export function NotificationProvider({ orders, demo, ready, children }: { orders: Order[]; demo: boolean; ready: boolean; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const scope = demo ? "demo" : "staff";
  const channel = useRef<BroadcastChannel | null>(null);
  const context = useRef<AudioContext | null>(null);
  const processing = useRef(Promise.resolve());
  const [preferences, setPreferences] = useState(readPreferences);
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const [desktop, setDesktop] = useState<NotificationState["desktop"]>(readDesktopPermission);
  const [alerts, setAlerts] = useState<FloorAlert[]>([]);
  const [request, setRequest] = useState<SessionRequest | null>(null);
  const [error, setError] = useState("");
  const current = useRef({ ready, orders, preferences, soundUnlocked, desktop });
  const sync = useRef<() => void>(() => {});
  const alive = useRef(false);

  function openSession(item: SessionRequest) {
    setRequest(item);
    if (path !== "/" && path.replace(/\/$/, "") !== "/live-floor") router.push("/live-floor/", { scroll: false });
  }

  useEffect(() => {
    alive.current = true;
    const broadcast = new BroadcastChannel(messageName);
    channel.current = broadcast;
    broadcast.onmessage = (event) => {
      if (event.data !== scope) return;
      editAlerts(scope, (previous) => ({ changed: false, alerts: previous, value: previous }))
        .then((saved) => { if (alive.current) setAlerts(saved); })
        .catch(() => { if (alive.current) setError("Alert history is unavailable."); });
    };

    function syncPreferences(event: StorageEvent) {
      if (event.key === settingsKey) setPreferences(readPreferences());
    }
    function syncPermission() { setDesktop(readDesktopPermission()); }
    window.addEventListener("storage", syncPreferences);
    window.addEventListener("focus", syncPermission);
    document.addEventListener("visibilitychange", syncPermission);

    return () => {
      alive.current = false;
      channel.current = null;
      broadcast.close();
      window.removeEventListener("storage", syncPreferences);
      window.removeEventListener("focus", syncPermission);
      document.removeEventListener("visibilitychange", syncPermission);
      if (context.current) {
        context.current.onstatechange = null;
        void context.current.close().catch(() => {});
        context.current = null;
      }
    };
  }, [scope]);

  useEffect(() => {
    let initialized = false;
    let activeAlerts = false;
    let pending = false;

    function check() {
      const state = current.current;
      if (!alive.current || !state.ready || pending) return;
      const now = floorNow();
      const present = currentAlerts(state.orders, now);
      if (initialized && !activeAlerts && !present.size) return;
      pending = true;
      processing.current = processing.current.then(async () => {
        if (!alive.current) return;
        initialized = true;
        activeAlerts = present.size > 0;

        const result = await editAlerts(scope, (previous) => {
          const result = reconcileAlerts(previous, present, now, {
            audio: state.preferences.sound && state.soundUnlocked && context.current?.state === "running",
            warning: state.preferences.warning,
            desktop: state.desktop === "granted" && document.hidden,
          });
          return { ...result, value: result };
        });
        if (!alive.current) return;
        if (result.changed) channel.current?.postMessage(scope);
        // Store a new reference only when the observable alert state changes.
        setAlerts((previous) => JSON.stringify(previous) === JSON.stringify(result.alerts) ? previous : result.alerts);
        for (const { alert, reminder } of result.audio) {
          const audio = context.current;
          if (audio && current.current.preferences.sound) playChime(audio, reminder ? "reminder" : alert.kind === "five" ? "warning" : "expiry", current.current.preferences.volume);
        }
        for (const alert of result.desktop) {
          const order = state.orders.find(({ id }) => id === alert.orderId);
          try {
            const notice = new Notification("PowerPlay Zone — Time’s up", {
              body: `${order?.draft.customerName || "Walk-in"} · ${alert.machineIds.map(machineName).join(", ")}\nSession completed at ${indiaTime.format(alert.deadline)}`,
              tag: alert.id,
            });
            notice.onclick = () => {
              window.focus();
              setRequest({ orderId: alert.orderId, sessionIds: alert.sessionIds, view: "bill" });
              router.push("/live-floor/");
              notice.close();
            };
          } catch {
            // The in-app alert remains available when desktop notifications are unsupported.
          }
        }
      }).catch(() => {
        initialized = false;
        if (alive.current) setError("Alerts could not be saved. Keep Live floor visible and check browser storage.");
      }).finally(() => { pending = false; });
    }
    sync.current = check;
    const stop = subscribeFloorClock(check);
    return () => {
      sync.current = () => {};
      stop();
    };
  }, [scope, router]);

  useEffect(() => {
    current.current = { ready, orders, preferences, soundUnlocked, desktop };
    sync.current();
  }, [ready, orders, preferences, soundUnlocked, desktop]);

  function updateSound(next: Partial<SoundPreferences>) {
    const updated = { ...preferences, ...next };
    setPreferences(updated);
    try { localStorage.setItem(settingsKey, JSON.stringify(updated)); } catch { /* Current session still uses the chosen settings. */ }
  }

  async function enableSound(test = false) {
    const Audio = typeof AudioContext !== "undefined" ? AudioContext : undefined;
    if (!Audio) { setError("This browser does not support sound alerts."); return; }

    try {
      const audio = context.current ??= new Audio();
      audio.onstatechange = () => setSoundUnlocked(audio.state === "running");
      if (audio.state !== "running") {
        const timeout = new Promise((_, reject) => window.setTimeout(() => reject(new Error("Sound blocked")), 1200));
        await Promise.race([audio.resume(), timeout]);
      }
      if (audio.state !== "running") throw new Error("Sound blocked");
      setSoundUnlocked(true);
      updateSound({ sound: true });
      setError("");
      if (test) playChime(audio, "expiry", preferences.volume);
    } catch {
      setSoundUnlocked(false);
      setError("Sound is blocked by the browser. Interact with the page and try again.");
    }
  }

  async function enableDesktop() {
    try {
      if (typeof Notification === "undefined") return;
      setDesktop(await Notification.requestPermission());
    } catch { setError("Desktop notifications could not be enabled in this browser."); }
  }

  function edit(change: (items: FloorAlert[]) => FloorAlert[]) {
    void editAlerts(scope, (previous) => {
      const next = change(previous);
      return { changed: true, alerts: next, value: next };
    }).then((items) => {
      if (!alive.current) return;
      setAlerts(items);
      channel.current?.postMessage(scope);
    }).catch(() => setError("Alert history could not be updated."));
  }

  return (
    <Context.Provider value={{
      alerts, error, preferences, orders, soundEnabled: preferences.sound && soundUnlocked, desktop, enableSound,
      enableDesktop, updateSound, openSession, request, closeSession: () => setRequest(null),
      acknowledge: (id, dismiss) => edit((items) => items.map((item) => item.id === id ? { ...item, read: true, ...(dismiss ? { dismissed: true } : {}) } : item)),
      clearHistory: () => edit((items) => items.filter((item) => !item.read || !item.resolved)),
    }}>
      {children}
    </Context.Provider>
  );
}
