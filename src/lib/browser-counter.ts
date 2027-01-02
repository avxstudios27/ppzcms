import { createDraft } from "./catalog.ts";
import { CounterError, createOrder, occupiedMachines } from "./order.ts";
import { demoMenu } from "./food.ts";
import { isIdentified, localDirectory, localHistory, localSuggestions, sharedPhoneMessage, linkCustomerToDraft, type CreateCustomer } from "./customers.ts";
import { normalizePhone } from "./pricing.ts";
import { localRegisterDay } from "./register.ts";
import { applyFloorAction } from "./floor.ts";
import type { CounterRepository, CounterSnapshot, Draft, Order } from "./counter-types.ts";

const databaseName = "powerplay-zone-counter";
const storeName = "counter";
const stateKey = "state";
export const counterUpdates = "powerplay-zone-counter-updates";

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (database) return database;

  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });

  return database;
}

function initialState(): CounterSnapshot {
  return {
    version: 1,
    revision: 0,
    nextNumber: 1002,
    draft: createDraft(1001),
    orders: [],
    menu: demoMenu,
    confirmationId: null,
  };
}

async function transact(key: string, update: (state: CounterSnapshot) => CounterSnapshot): Promise<CounterSnapshot> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const read = store.get(key);
    let written = false;
    let result: CounterSnapshot;
    let failure: unknown;

    read.onsuccess = () => {
      try {
        const stored = read.result as CounterSnapshot | undefined;
        if (stored && stored.version !== 1) {
          throw new CounterError("This counter’s saved data requires a compatible app version.");
        }
        const previous = stored ?? initialState();
        result = update(previous);
        if (!stored || result !== previous) {
          store.put(result, key);
          written = true;
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };

    transaction.onabort = () => reject(failure ?? transaction.error);
    transaction.oncomplete = () => {
      resolve(result);
      if (written && typeof BroadcastChannel === "function") {
        try {
          const channel = new BroadcastChannel(counterUpdates);
          channel.postMessage(key);
          channel.close();
        } catch {
          // Other tabs still recheck the committed state before writing.
        }
      }
    };
  });
}

function assertCurrent(state: CounterSnapshot, draft: Draft, revision: number) {
  if (state.confirmationId || state.draft.id !== draft.id || state.revision !== revision) {
    throw new CounterError("The counter changed in another tab. Reload to review its saved entry.");
  }
}

function createLocalCustomer(state: CounterSnapshot, input: CreateCustomer) {
  const name = input.name.trim();
  const phone = normalizePhone(input.phone);
  if (!name || name.length > 100 || phone === null) throw new CounterError("Enter a customer name and a valid optional Indian mobile number.");
  const customers = state.customers ?? [];
  const prior = customers.find(({ id }) => id === input.id);
  if (prior) {
    if (prior.name === name && prior.phone === phone) return state;
    throw new CounterError("This customer request was already used. Review the saved profile.");
  }
  if (phone && !input.allowSharedPhone && customers.some((customer) => customer.phone === phone)) throw new CounterError(sharedPhoneMessage);
  return { ...state, customers: [...customers, { id: input.id, name, phone }] };
}

function resolveLocalCustomer(state: CounterSnapshot, draft: Draft) {
  const name = draft.customerName.trim() || "Walk-in";
  const phone = normalizePhone(draft.phone);
  if (phone === null) throw new CounterError("Enter a valid 10-digit Indian mobile number.");
  if (draft.customerId) {
    const customer = state.customers?.find(({ id }) => id === draft.customerId);
    if (!customer || customer.name !== name || customer.phone !== phone) throw new CounterError("Customer details changed. Choose the saved customer again.");
    return { state, draft: linkCustomerToDraft(draft, customer) };
  }
  if (!isIdentified(name, phone)) return { state, draft: { ...draft, customerId: null } };
  const customer = { id: crypto.randomUUID(), name, phone };
  return { state: createLocalCustomer(state, { ...customer, allowSharedPhone: draft.allowSharedPhone }), draft: linkCustomerToDraft(draft, customer) };
}

export function draftCounter(key = stateKey): CounterRepository & {
  confirm(draft: Draft, revision: number, order: Order): Promise<CounterSnapshot>;
} {
  return {
  refresh: async () => ({ orders: (await transact(key, (state) => state)).orders, menu: demoMenu }),
  readCustomers: async (query, page, day) => {
    const state = await transact(key, (state) => state);
    return localDirectory(state.customers ?? [], state.orders, query, page, day);
  },
  readCustomerHistory: async (id, page, day) => {
    const state = await transact(key, (state) => state);
    const customer = state.customers?.find((item) => item.id === id);
    if (!customer) throw new CounterError("This customer is unavailable.");
    return localHistory(customer, state.orders, page, day);
  },
  readContact: async (customerId, orderId) => {
    const state = await transact(key, (state) => state);
    const order = orderId ? state.orders.find(({ id }) => id === orderId) : undefined;
    if (order) return { id: order.id, name: order.draft.customerName, phone: order.draft.phone };
    const customer = state.customers?.find(({ id }) => id === customerId);
    if (!customer) throw new CounterError("This customer is unavailable.");
    return customer;
  },
  suggestCustomers: async (query, phone, exactOnly) => {
    const state = await transact(key, (state) => state);
    return localSuggestions(state.customers ?? [], state.orders, query, phone, exactOnly);
  },
  createCustomer: async (input) => {
    await transact(key, (state) => createLocalCustomer(state, input));
    return input.id;
  },
  readRegister: async (day) => localRegisterDay((await transact(key, (state) => state)).orders, day),
  readBill: async (id) => {
    const order = (await transact(key, (state) => state)).orders.find((order) => order.id === id);
    if (!order) throw new CounterError("This bill is unavailable.");
    return order;
  },
  watch(onChange, onConnection) {
    onConnection(true);
    const channel = new BroadcastChannel(counterUpdates);
    channel.onmessage = (event) => { if (event.data === key) onChange(); };
    return () => channel.close();
  },
  confirm: (draft, revision, order) => transact(key, (state) => {
    if (state.confirmationId === order.id) return state;
    assertCurrent(state, draft, revision);
    return { ...state, draft: { ...draft, number: order.number }, confirmationId: order.id, revision: state.revision + 1 };
  }),
  mutate: async (command) => {
    const state = await transact(key, (previous) => {
      const order = previous.orders.find(({ id }) => id === command.orderId);
      if (!order) throw new CounterError("This bill is unavailable.");
      const entry = previous.operations?.[command.id];
      if (entry === JSON.stringify(command)) return previous;
      if (entry) throw new CounterError("This action identifier is already in use.");
      if ((order.version ?? 0) !== command.version) throw new CounterError("The bill changed. Review it before retrying.");
      const updated = applyFloorAction(order, command.action, Date.now(), previous.orders);
      return {
        ...previous,
        orders: previous.orders.map((item) => item.id === order.id ? updated : item),
        operations: { ...previous.operations, [command.id]: JSON.stringify(command) },
      };
    });
    return state.orders.find(({ id }) => id === command.orderId)!;
  },
  load: () => transact(key, (state) => state),
  saveDraft: (draft, revision) => transact(key, (state) => {
    assertCurrent(state, draft, revision);
    return { ...state, draft, revision: state.revision + 1 };
  }),
  start: (draft, revision) => transact(key, (state) => {
    const existing = state.orders.find(({ id }) => id === draft.id);
    if (existing && state.confirmationId === existing.id) return state;
    assertCurrent(state, draft, revision);

    const resolved = resolveLocalCustomer(state, draft);
    const order = createOrder(resolved.draft, state.orders, Date.now());
    return {
      ...resolved.state,
      draft: resolved.draft,
      revision: state.revision + 1,
      confirmationId: order.id,
      orders: [...state.orders, order],
    };
  }),
  startSale: async (draft) => {
    const state = await transact(key, (previous) => {
      if (previous.orders.some(({ id }) => id === draft.id)) return previous;
      const resolved = resolveLocalCustomer(previous, draft);
      const order = createOrder({ ...resolved.draft, number: previous.nextNumber }, previous.orders, Date.now());
      return { ...resolved.state, nextNumber: previous.nextNumber + 1, orders: [...previous.orders, order] };
    });
    return state.orders.find(({ id }) => id === draft.id)!;
  },
  newEntry: (confirmationId) => transact(key, (state) => {
    if (state.confirmationId !== confirmationId) return state;

    return {
      ...state,
      draft: createDraft(state.nextNumber),
      nextNumber: state.nextNumber + 1,
      confirmationId: null,
      revision: state.revision + 1,
    };
  }),
  getOccupiedMachines: occupiedMachines,
  };
}

export const browserCounter = draftCounter();
