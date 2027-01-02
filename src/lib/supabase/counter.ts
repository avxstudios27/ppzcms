import type { SupabaseClient } from "@supabase/supabase-js";
import { draftCounter } from "../browser-counter";
import { getMachine, setCurrentTariffs, type TariffRow } from "../catalog";
import type { ActivitySelection, CounterRepository, Draft, FoodLine, MenuProduct, Order, Refund, Session } from "../counter-types";
import { CounterError, occupiedMachines } from "../order";
import { setServerClock } from "../floor-clock";
import type { CustomerCandidate, CustomerContact, CustomerDirectory, CustomerHistory } from "../customers";
import type { RegisterReceipt } from "../register";
import { normalizePhone, quoteSelection } from "../pricing";

interface SessionRow {
  id: string; machine_id: string; selection_id: string; minutes: number;
  starts_at: string; scheduled_end_at: string; ended_at: string | null;
  created_at: string; updated_at: string;
  original_paise: number; original_minutes: number; original_calculated_paise: number | null; calculated_paise: number | null; price_paise: number; manual_reason: string | null;
  short_minutes: number; short_paise: number; long_minutes: number; long_paise: number;
}

export interface OrderRow {
  customer_id?: string | null; hasCustomerPhone?: boolean;
  id: string; number: number; version: number; calculated_paise: number; final_paise: number;
  balance_paise: number; adjustment_paise: number; has_override: boolean; created_at: string;
  customer: { name: string; phone?: string };
  sessions: SessionRow[];
  food?: FoodLine[];
  refunds?: (Omit<Refund, "receivedAt"> & { receivedAt: string })[];
  items: { kind: "maggi" | "tokens" | "controller"; selection_id: string | null; quantity: number; price_paise: number; custom_price: boolean }[];
  payments: { id: string; method: "Cash" | "UPI"; paise: number; received_at: string }[];
}

export function mapOrder(row: OrderRow): Order {
  const payments = row.payments.map((payment) => ({
    id: payment.id, method: payment.method, paise: payment.paise, receivedAt: Date.parse(payment.received_at),
  }));
  const selections = new Map<string, ActivitySelection>();
  const sessions: Session[] = row.sessions.map((session) => {
    const time = {
      minutes: session.minutes,
      ...(session.manual_reason ? { manual: { paise: session.price_paise, reason: session.manual_reason } } : {}),
    };
    let group = selections.get(session.selection_id);
    if (!group) {
      const controllers = row.items.find(({ selection_id }) => selection_id === session.selection_id);
      group = {
        id: session.selection_id, activityId: getMachine(session.machine_id)!.activityId,
        presetMinutes: null, machines: [],
        controllers: { quantity: controllers?.quantity ?? 0, paise: controllers?.price_paise ?? 0 },
      };
      selections.set(group.id, group);
    }
    group.machines.push({ machineId: session.machine_id, time });
    return {
      id: session.id, selectionId: session.selection_id, orderId: row.id, machineId: session.machine_id,
      startsAt: Date.parse(session.starts_at), endsAt: Date.parse(session.scheduled_end_at),
      endedAt: session.ended_at ? Date.parse(session.ended_at) : null,
      createdAt: Date.parse(session.created_at), updatedAt: Date.parse(session.updated_at),
      originalPaise: session.original_paise, originalMinutes: session.original_minutes,
      originalCalculatedPaise: session.original_calculated_paise, calculatedPaise: session.calculated_paise, paise: session.price_paise, time,
      tariff: {
        short: { minutes: session.short_minutes, paise: session.short_paise },
        long: { minutes: session.long_minutes, paise: session.long_paise },
      },
    };
  });
  const groups = Array.from(selections.values());
  const tokens = row.items.find(({ kind }) => kind === "tokens");
  const maggi = row.items.find(({ kind }) => kind === "maggi");

  return {
    id: row.id, customerId: row.customer_id, hasCustomerPhone: row.hasCustomerPhone, number: row.number, version: row.version, sessions, payments, food: row.food,
    tokenPaise: tokens?.price_paise, legacyMaggiPaise: maggi?.price_paise,
    refunds: row.refunds?.map((refund) => ({ ...refund, receivedAt: Date.parse(refund.receivedAt) })),
    startedAt: Date.parse(row.created_at), calculatedPaise: row.calculated_paise, finalPaise: row.final_paise, balancePaise: row.balance_paise,
    draft: {
      id: row.id, customerId: row.customer_id, number: row.number, customerName: row.customer.name, phone: row.customer.phone ?? "",
      activeSelectionId: groups[0]?.id ?? "", selections: groups, payments,
      extras: { maggi: maggi?.quantity ?? 0, tokens: {
        quantity: tokens?.quantity ?? 0, ...(tokens?.custom_price ? { customPaise: tokens.price_paise } : {}),
      } },
      override: row.has_override ? {
        originalPaise: row.calculated_paise, finalPaise: row.final_paise, adjustmentPaise: row.adjustment_paise,
      } : null,
    },
  };
}

function quoteDraft(draft: Draft) {
  const phone = normalizePhone(draft.phone);
  if (phone === null) throw new CounterError("Enter a valid Indian mobile number.");
  return { ...draft, phone, selections: draft.selections.map(quoteSelection) };
}

export function supabaseCounter(client: SupabaseClient, staffId: string): CounterRepository {
  const storage = draftCounter(`staff:${staffId}`);
  let orders: Order[] = [];
  let sequence = 0;
  let menu: MenuProduct[] = [];

  async function rpc<T>(name: string, args?: Record<string, unknown>, signal?: AbortSignal) {
    const request = client.rpc(name, args);
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error || data == null) {
      const message = error?.code && ["P0001", "40001", "23505", "42501"].includes(error.code)
        ? error.message
        : "The counter request could not be confirmed. Check the connection and retry.";
      throw new CounterError(message);
    }
    return data as T;
  }

  async function refresh() {
    const request = ++sequence;
    const sentAt = Date.now();
    const snapshot = await rpc<{ serverNow: string; orders: OrderRow[]; menu?: MenuProduct[]; tariffs?: TariffRow[] }>("ppz_snapshot", undefined, AbortSignal.timeout(10_000));
    if (request === sequence) {
      orders = snapshot.orders.map(mapOrder);
      menu = snapshot.menu ?? [];
      if (snapshot.tariffs) setCurrentTariffs(snapshot.tariffs);
      setServerClock(Date.parse(snapshot.serverNow), sentAt);
    }
    return { orders, menu, serverNow: Date.parse(snapshot.serverNow) };
  }

  function merge(order: Order) {
    sequence++;
    orders = [...orders.filter(({ id }) => id !== order.id), order].sort((a, b) => a.number - b.number);
    return order;
  }

  return {
    refresh,
    async readCustomers(query, page, day, signal) {
      const result = await rpc<Omit<CustomerDirectory, "orders"> & { orders: OrderRow[] }>("ppz_customer_directory",
        { p_query: query, p_page: page, p_day: day ?? null }, signal);
      return { ...result, orders: result.orders.map(mapOrder) };
    },
    async readCustomerHistory(id, page, day, signal) {
      const result = await rpc<Omit<CustomerHistory, "orders"> & { orders: OrderRow[] }>("ppz_customer_history",
        { p_customer: id, p_page: page, p_day: day ?? null }, signal);
      return { ...result, orders: result.orders.map(mapOrder) };
    },
    readContact: (id, orderId, signal) => rpc<CustomerContact>("ppz_customer_contact", { p_customer: id || null, p_order: orderId ?? null }, signal),
    suggestCustomers: (query, phone, exactOnly, signal) => rpc<CustomerCandidate[]>("ppz_customer_suggestions",
      { p_query: query, p_phone: phone, p_exact_only: exactOnly }, signal),
    createCustomer: ({ id, name, phone, allowSharedPhone }) => rpc<string>("ppz_create_customer",
      { p_id: id, p_name: name, p_phone: phone, p_allow_shared: allowSharedPhone ?? false }),
    async readRegister(day, signal, forExport = false) {
      const data = await rpc<{
        orders: OrderRow[];
        earlierReceipts: (Omit<RegisterReceipt, "receivedAt"> & { receivedAt: string })[];
        canExport: boolean;
      }>("ppz_register_day", { p_day: day, p_export: forExport }, signal);
      return { ...data, orders: data.orders.map(mapOrder),
        earlierReceipts: data.earlierReceipts.map((item) => ({ ...item, receivedAt: Date.parse(item.receivedAt) })),
      };
    },
    readBill: async (id, signal) => mapOrder(await rpc<OrderRow>("ppz_register_bill", { p_order: id }, signal)),
    async load() {
      const [state, floor] = await Promise.all([storage.load(), refresh().catch(() => null)]);
      return { ...state, orders: floor?.orders ?? orders, menu, reachable: floor !== null };
    },
    async saveDraft(draft, revision) {
      return { ...await storage.saveDraft(draft, revision), orders };
    },
    async start(draft, revision) {
      const order = merge(mapOrder(await rpc<OrderRow>("ppz_start", { p_draft: quoteDraft(draft) })));
      const confirmation = await storage.confirm({ ...draft, customerId: order.customerId }, revision, order);
      return { ...confirmation, orders };
    },
    async startSale(draft) {
      return merge(mapOrder(await rpc<OrderRow>("ppz_start", { p_draft: quoteDraft(draft) })));
    },
    async newEntry(confirmationId) {
      const state = await storage.newEntry(confirmationId);
      return { ...state, orders };
    },
    mutate: async (command) => merge(mapOrder(await rpc<OrderRow>("ppz_apply", { p_command: command }))),
    watch(onChange, onConnection) {
      const channel = client.channel(`ppz-counter-${crypto.randomUUID()}`, {
        config: { postgres_changes_options: { wait: true } },
      })
        .on("postgres_changes", { event: "*", schema: "public", table: "ppz_orders" }, onChange)
        .on("system", {}, ({ extension, status }) => {
          if (extension === "postgres_changes" && status === "error") onConnection(false);
        })
        .subscribe((state) => {
          onConnection(state === "SUBSCRIBED");
        });
      return () => { void client.removeChannel(channel); };
    },
    getOccupiedMachines: occupiedMachines,
  };
}
