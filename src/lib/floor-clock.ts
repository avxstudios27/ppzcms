"use client";

import { useSyncExternalStore } from "react";

let current = 0;
let offset = 0;
let cleanup: (() => void) | undefined;
const listeners = new Set<() => void>();

function tick() {
  current = Date.now() + offset;
  for (const listener of listeners) listener();
}

export function setServerClock(serverNow?: number, sentAt = Date.now()) {
  if (serverNow !== undefined) offset = serverNow - (sentAt + Date.now()) / 2;
  else offset = 0;
  tick();
}

export function subscribeFloorClock(listener: () => void) {
  listeners.add(listener);
  if (!cleanup) {
    current = Date.now() + offset;
    const timer = window.setInterval(tick, 1000);
    window.addEventListener("focus", tick);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", tick);
    cleanup = () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      cleanup?.();
      cleanup = undefined;
    }
  };
}

const read = () => current;
const readServer = () => 0;

export const floorNow = () => Date.now() + offset;
export function useFloorClock() {
  return useSyncExternalStore(subscribeFloorClock, read, readServer);
}
