"use client";

import { useEffect, useRef, useState } from "react";
import type { CreateCustomer } from "@/lib/customers";
import { createSelection, getActivity, getMachine } from "@/lib/catalog";
import { CounterError } from "@/lib/order";
import { agreePrice, getBill } from "@/lib/pricing";
import { setServerClock } from "@/lib/floor-clock";
import type { CounterRepository, CounterSnapshot, Draft, FloorCommand, MenuProduct, Order } from "@/lib/counter-types";

export type SaveState = "loading" | "saving" | "saved" | "error";
export type Connection = "connected" | "polling" | "reconnecting" | "offline";

const BACKUP_REFRESH_MS = 5_000;
const REALTIME_RECONCILE_MS = 60_000;

function displayError(error: unknown, fallback: string) {
  return error instanceof CounterError ? error.message : fallback;
}

export function prepareDraftMachine(draft: Draft, machineId: string): Draft {
  const machine = getMachine(machineId);
  if (!machine) throw new CounterError("This machine is unavailable.");
  const selected = draft.selections.find(({ machines }) => machines.some((choice) => choice.machineId === machineId));
  if (selected) return { ...draft, activeSelectionId: selected.id };

  const empty = draft.selections.find(({ machines }) => machines.length === 0);
  const group = empty ? { ...empty, activityId: machine.activityId } : createSelection(machine.activityId);
  const minutes = getActivity(machine.activityId).short.minutes;
  group.presetMinutes = minutes;
  group.machines = [{ machineId, time: { minutes } }];
  const next = {
    ...draft,
    activeSelectionId: group.id,
    selections: empty ? draft.selections.map((item) => item.id === group.id ? group : item) : [...draft.selections, group],
  };
  if (draft.override) next.override = agreePrice(getBill(next).calculated, draft.override.finalPaise);
  return next;
}

export function useCounter(repository: CounterRepository, demo: boolean) {
  const [snapshot, setSnapshot] = useState<CounterSnapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menu, setMenu] = useState<MenuProduct[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [connection, setConnection] = useState<Connection>(demo ? "connected" : "reconnecting");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dataRevision, setDataRevision] = useState(0);
  const revision = useRef(0);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const submitting = useRef(false);
  const refresh = useRef<() => void>(() => {});
  const realtimeReady = useRef(demo);
  const serverReady = useRef(demo);

  useEffect(() => {
    let active = true;
    let loaded = false;
    let requested = false;
    let controller: number | undefined;
    let syncing = false;
    let checks: number | undefined;
    let refreshedAt = 0;
    realtimeReady.current = demo;
    serverReady.current = demo;

    function publishConnection() {
      if (demo) setConnection("connected");
      else if (!navigator.onLine) setConnection("offline");
      else if (!serverReady.current) setConnection("reconnecting");
      else setConnection(realtimeReady.current ? "connected" : "polling");
    }

    function schedule() {
      if (!loaded) {
        requested = true;
        return;
      }
      if (controller !== undefined) return;
      controller = window.setTimeout(() => {
        controller = undefined;
        void update();
      }, demo ? 0 : 80);
    }

    async function update() {
      if (!active || (!demo && !navigator.onLine)) return;
      if (syncing) {
        requested = true;
        return;
      }
      syncing = true;
      try {
        const floor = await repository.refresh();
        if (!active) return;
        if (demo) setServerClock();
        refreshedAt = Date.now();
        serverReady.current = true;
        setOrders(floor.orders);
        setDataRevision((revision) => revision + 1);
        setMenu(floor.menu ?? []);
        publishConnection();
      } catch {
        if (active) {
          serverReady.current = false;
          publishConnection();
        }
      } finally {
        syncing = false;
        if (requested && active) {
          requested = false;
          schedule();
        }
      }
    }

    refresh.current = schedule;
    function wake() {
      if (!document.hidden) schedule();
    }
    function disconnect() {
      serverReady.current = false;
      publishConnection();
    }

    let stop: (() => void) | undefined;
    try {
      stop = repository.watch(schedule, (available) => {
        if (!active) return;
        realtimeReady.current = available;
        if (!available) publishConnection();
        schedule();
      });
    } catch {
      // The authenticated snapshot can still keep the counter operational.
    }

    repository.load().then((state) => {
      if (!active) return;
      revision.current = state.revision;
      loaded = true;
      refreshedAt = Date.now();
      serverReady.current = state.reachable !== false;
      setSnapshot(state);
      setDraft(state.draft);
      setOrders(state.orders);
      setDataRevision((revision) => revision + 1);
      setMenu(state.menu ?? []);
      setSaveState("saved");
      publishConnection();
      if (requested) {
        requested = false;
        schedule();
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      setSaveState("error");
      setError(displayError(cause, "The counter could not open. Check the connection and try again."));
      if (!demo) publishConnection();
    });

    if (!demo) {
      window.addEventListener("online", schedule);
      window.addEventListener("offline", disconnect);
      checks = window.setInterval(() => {
        if (!document.hidden && loaded && (!realtimeReady.current || !serverReady.current
          || Date.now() - refreshedAt >= REALTIME_RECONCILE_MS)) schedule();
      }, BACKUP_REFRESH_MS);
    }
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      active = false;
      stop?.();
      window.clearTimeout(controller);
      window.clearInterval(checks);
      window.removeEventListener("online", schedule);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [repository, demo, loadAttempt]);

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
        accept(await repository.saveDraft(next, revision.current));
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
    if (submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await queue.current;
      const state = await action();
      accept(state);
      setDataRevision((revision) => revision + 1);
      setDraft(state.draft);
      setSaveState("saved");
      return true;
    } catch (cause) {
      setError(displayError(cause, fallback));
      refresh.current();
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function assertWritable() {
    if (!demo && (!navigator.onLine || !serverReady.current)) {
      throw new CounterError("Supabase is unavailable. Your draft is still on this counter. Retry once connected.");
    }
  }

  async function mutate(command: FloorCommand) {
    assertWritable();
    try {
      const order = await repository.mutate(command);
      setOrders((current) => [...current.filter(({ id }) => id !== order.id), order].sort((a, b) => a.number - b.number));
      setDataRevision((revision) => revision + 1);
      if (!demo) setConnection(realtimeReady.current ? "connected" : "polling");
      return order;
    } catch (cause) {
      refresh.current();
      throw cause;
    }
  }

  async function startSale(sale: Draft) {
    assertWritable();
    try {
      const order = await repository.startSale(sale);
      setOrders((current) => [...current.filter(({ id }) => id !== order.id), order].sort((a, b) => a.number - b.number));
      setDataRevision((revision) => revision + 1);
      if (!demo) setConnection(realtimeReady.current ? "connected" : "polling");
      return order;
    } catch (cause) {
      refresh.current();
      throw cause;
    }
  }

  async function createCustomer(input: CreateCustomer) {
    assertWritable();
    const id = await repository.createCustomer(input);
    setDataRevision((revision) => revision + 1);
    return id;
  }

  return {
    readCustomers: repository.readCustomers, readCustomerHistory: repository.readCustomerHistory,
    readContact: repository.readContact, suggestCustomers: repository.suggestCustomers, createCustomer,
    readRegister: repository.readRegister, readBill: repository.readBill, dataRevision,
    draft, orders, menu, startSale, save, saveState, busy, error, demo, connection, mutate,
    confirmation: orders.find((order) => order.id === snapshot?.confirmationId),
    retry: () => {
      if (draft) save(draft);
      else {
        setError("");
        setSaveState("loading");
        setLoadAttempt((attempt) => attempt + 1);
      }
    },
    start: () => draft && runCommit(() => {
      assertWritable();
      return repository.start(draft, revision.current);
    }, "The order could not be saved. Check the connection and retry the order. The draft is still here."),
    newEntry: () => {
      const confirmationId = snapshot?.confirmationId;
      if (confirmationId) return runCommit(() => repository.newEntry(confirmationId), "A new entry could not be opened. Try again.");
    },
    prepareMachine: (machineId: string) => draft && runCommit(async () => {
      if (repository.getOccupiedMachines(orders, Date.now()).has(machineId)) throw new CounterError("This machine is already occupied.");
      const initial = snapshot?.confirmationId ? await repository.newEntry(snapshot.confirmationId) : null;
      if (initial) accept(initial);
      return repository.saveDraft(prepareDraftMachine(initial?.draft ?? draft, machineId), revision.current);
    }, "The machine could not be added to the entry. Try again."),
  };
}
