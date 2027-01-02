import type { CustomerCandidate, CustomerContact, CustomerDirectory, CustomerHistory, CreateCustomer } from "./customers.ts";
import type { RegisterDay } from "./register.ts";

export type ActivityId = "ps5" | "ps4" | "racing" | "pool" | "air-hockey";
export type PaymentMethod = "Cash" | "UPI";

export interface Machine {
  id: string;
  activityId: ActivityId;
  label: string;
}

export interface TimeChoice {
  minutes: number;
  manual?: { paise: number; reason: string };
}

export interface MachineChoice {
  machineId: string;
  time: TimeChoice | null;
}

export interface ActivitySelection {
  id: string;
  activityId: ActivityId;
  presetMinutes: number | null;
  machines: MachineChoice[];
  controllers: { quantity: number; paise: number };
}

export interface Extras {
  maggi: number;
  tokens: { quantity: number; customPaise?: number };
}

export interface RecordedPayment {
  id: string;
  method: PaymentMethod;
  receivedAt?: number;
  paise: number;
}

export interface PaymentDraft {
  method: PaymentMethod | "Split";
  amount: string | null;
  cash: string;
  upi: string;
}

export interface PriceOverride {
  originalPaise: number;
  finalPaise: number;
  adjustmentPaise: number;
}

export interface MenuProduct {
  id: string;
  name: string;
  unitPaise: number;
}

export interface FoodPick {
  productId: string;
  quantity: number;
  unitPaise: number;
}

export interface FoodLine extends FoodPick {
  id: string;
  name: string;
}

export interface Refund {
  id: string;
  paymentId: string;
  paise: number;
  reason: string;
  receivedAt: number;
}

export interface Draft {
  customerId?: string | null;
  allowSharedPhone?: boolean;
  id: string;
  number: number;
  customerName: string;
  phone: string;
  activeSelectionId: string;
  selections: ActivitySelection[];
  extras: Extras;
  food?: FoodPick[];
  payments: RecordedPayment[];
  override: PriceOverride | null;
}

export interface Tariff {
  short: { minutes: number; paise: number };
  long: { minutes: number; paise: number };
}

export interface Session {
  id: string;
  orderId: string;
  machineId: string;
  selectionId?: string;
  startsAt: number;
  endedAt?: number | null;
  createdAt?: number;
  updatedAt?: number;
  tariff?: Tariff;
  originalPaise?: number;
  originalMinutes?: number;
  originalCalculatedPaise?: number | null;
  calculatedPaise?: number | null;
  endsAt: number;
  time: TimeChoice;
  paise: number;
}

export interface Order {
  customerId?: string | null;
  hasCustomerPhone?: boolean;
  version?: number;
  food?: FoodLine[];
  refunds?: Refund[];
  tokenPaise?: number;
  legacyMaggiPaise?: number;
  id: string;
  number: number;
  draft: Draft;
  calculatedPaise: number;
  finalPaise: number;
  balancePaise: number;
  startedAt: number;
  sessions: Session[];
  payments: RecordedPayment[];
}

export interface CounterSnapshot {
  version: 1;
  revision: number;
  nextNumber: number;
  draft: Draft;
  orders: Order[];
  customers?: CustomerContact[];
  confirmationId: string | null;
  operations?: Record<string, string>;
  menu?: MenuProduct[];
  reachable?: boolean;
}

export interface FloorSnapshot {
  orders: Order[];
  serverNow?: number;
  menu?: MenuProduct[];
}

export type FloorAction =
  | { kind: "extend"; sessions: { id: string; minutes: number; paise?: number; reason?: string }[]; confirmAdjustment: boolean }
  | { kind: "end"; ids: string[] }
  | { kind: "extras"; extras: Extras }
  | { kind: "food"; picks: FoodPick[]; tokens?: Extras["tokens"] }
  | { kind: "foodQuantity"; lineId: string; quantity: number; reason: string }
  | { kind: "game"; selection: ActivitySelection; replaceId?: string }
  | { kind: "finish"; ids: string[]; payments: RecordedPayment[]; collectLater: boolean }
  | { kind: "price"; finalPaise: number; reason: string }
  | { kind: "refund"; paymentId: string; paise: number; reason: string }
  | { kind: "payment"; payment: RecordedPayment }
  | { kind: "payments"; payments: RecordedPayment[] };

export interface FloorCommand {
  id: string;
  orderId: string;
  version: number;
  action: FloorAction;
}

export interface CounterRepository {
  refresh(): Promise<FloorSnapshot>;
  readCustomers(query: string, page: number, day?: string, signal?: AbortSignal): Promise<CustomerDirectory>;
  readCustomerHistory(id: string, page: number, day?: string, signal?: AbortSignal): Promise<CustomerHistory>;
  readContact(customerId: string, orderId?: string, signal?: AbortSignal): Promise<CustomerContact>;
  suggestCustomers(query: string, phone: string, exactOnly: boolean, signal?: AbortSignal): Promise<CustomerCandidate[]>;
  createCustomer(input: CreateCustomer): Promise<string>;
  readRegister(day: string, signal?: AbortSignal, forExport?: boolean): Promise<RegisterDay>;
  readBill(id: string, signal?: AbortSignal): Promise<Order>;
  watch(onChange: () => void, onConnection: (connected: boolean) => void): () => void;
  mutate(command: FloorCommand): Promise<Order>;

  load(): Promise<CounterSnapshot>;
  saveDraft(draft: Draft, revision: number): Promise<CounterSnapshot>;
  start(draft: Draft, revision: number): Promise<CounterSnapshot>;
  startSale(draft: Draft): Promise<Order>;
  newEntry(confirmationId: string): Promise<CounterSnapshot>;
  getOccupiedMachines(orders: Order[], at: number): ReadonlySet<string>;
}
