"use client";

import { useEffect, useRef, useState } from "react";
import { browserCounter, counterUpdates } from "@/lib/browser-counter";
import { CounterError } from "@/lib/order";
import type { CounterSnapshot, Draft, Order } from "@/lib/counter-types";

export type SaveState = "loading" | "saving" | "saved" | "error";

function displayError(error: unknown, fallback: string) {
  return error instanceof CounterError ? error.message : fallback;
}

export function useCounter() {
  const [snapshot, setSnapshot] = useState<CounterSnapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const revision = useRef(0);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    browserCounter.load().then((state) => {
      if (!active) return;
      revision.current = state.revision;
      setSnapshot(state);
      setDraft(state.draft);
      setOrders(state.orders);
      setSaveState("saved");
    }).catch((cause: unknown) => {
      if (!active) return;
      setSaveState("error");
      setError(displayError(cause, "Browser storage is unavailable. Allow local storage and try again."));
    });

    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(counterUpdates) : null;
    if (channel) channel.onmessage = () => {
      browserCounter.load().then((state) => {
        if (active) setOrders(state.orders);
      }).catch(() => {
        // The next local write or start attempt reports the storage failure.
      });
    };

    return () => {
      active = false;
      channel?.close();
    };
  }, [loadAttempt]);

  function accept(state: CounterSnapshot) {
    revision.current = state.revision;
    setSnapshot(state);
    setOrders(state.orders);
  }

  function save(next: Draft) {
    setDraft(next);
    setError("");
    setSaveState("saving");
    pending.current += 1;
    queue.current = queue.current.then(async () => {
      try {
        accept(await browserCounter.saveDraft(next, revision.current));
        if (pending.current === 1) {
          setSaveState("saved");
          setError("");
        }
      } catch (cause) {
        setSaveState("error");
        setError(displayError(cause, "The draft could not be saved. Check browser storage and select Retry save."));
      } finally {
        pending.current -= 1;
      }
    });
  }

  async function runCommit(action: () => Promise<CounterSnapshot>, fallback: string) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await queue.current;
      const state = await action();
      accept(state);
      setDraft(state.draft);
      setSaveState("saved");
      setError("");
    } catch (cause) {
      setError(displayError(cause, fallback));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return {
    draft,
    orders,
    save,
    saveState,
    busy,
    error,
    confirmation: orders.find((order) => order.id === snapshot?.confirmationId),
    retry: () => {
      if (draft) {
        save(draft);
      } else {
        setError("");
        setSaveState("loading");
        setLoadAttempt((attempt) => attempt + 1);
      }
    },
    start: () => draft && runCommit(
      () => browserCounter.start(draft, revision.current),
      "The order could not be saved. Check browser storage and retry the order. The draft is still here.",
    ),
    newEntry: () => {
      const confirmationId = snapshot?.confirmationId;
      if (confirmationId) return runCommit(
        () => browserCounter.newEntry(confirmationId),
        "A new entry could not be opened. Check browser storage and try again.",
      );
    },
  };
}
