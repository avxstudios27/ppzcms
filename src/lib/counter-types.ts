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

export interface PriceOverride {
  originalPaise: number;
  finalPaise: number;
  adjustmentPaise: number;
}

export interface Draft {
  id: string;
  number: number;
  customerName: string;
  phone: string;
  activeSelectionId: string;
  selections: ActivitySelection[];
  extras: Extras;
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
  version?: number;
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
  confirmationId: string | null;
  operations?: Record<string, string>;
}

export interface FloorSnapshot {
  orders: Order[];
  serverNow?: number;
}

export type FloorAction =
  | { kind: "extend"; sessions: { id: string; minutes: number; paise?: number; reason?: string }[]; confirmAdjustment: boolean }
  | { kind: "end"; ids: string[] }
  | { kind: "extras"; extras: Extras }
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
  watch(onChange: () => void, onConnection: (connected: boolean) => void): () => void;
  mutate(command: FloorCommand): Promise<Order>;

  load(): Promise<CounterSnapshot>;
  saveDraft(draft: Draft, revision: number): Promise<CounterSnapshot>;
  start(draft: Draft, revision: number): Promise<CounterSnapshot>;
  newEntry(confirmationId: string): Promise<CounterSnapshot>;
  getOccupiedMachines(orders: Order[], at: number): ReadonlySet<string>;
}
