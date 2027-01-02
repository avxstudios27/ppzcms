import type { ActivityId, ActivitySelection, Draft, Machine } from "./counter-types.ts";

interface Package {
  minutes: number;
  paise: number;
}

export interface TariffRow {
  activity: ActivityId; short_minutes: number; short_paise: number;
  long_minutes: number; long_paise: number; controller_quote_paise: number | null;
}

interface Activity {
  label: string;
  machineLabel: string;
  machineCount: number;
  short: Package;
  long: Package;
  controllerQuote?: number;
}

export const activities = {
  ps5: { label: "PS5", machineLabel: "PS5", machineCount: 3, short: { minutes: 30, paise: 7_000 }, long: { minutes: 60, paise: 12_000 }, controllerQuote: 5_000 },
  ps4: { label: "PS4", machineLabel: "PS4", machineCount: 1, short: { minutes: 30, paise: 6_000 }, long: { minutes: 60, paise: 10_000 }, controllerQuote: 4_000 },
  racing: { label: "Racing", machineLabel: "Racing", machineCount: 1, short: { minutes: 30, paise: 15_000 }, long: { minutes: 60, paise: 22_000 } },
  pool: { label: "Pool", machineLabel: "Pool", machineCount: 1, short: { minutes: 30, paise: 13_000 }, long: { minutes: 60, paise: 20_000 } },
  "air-hockey": { label: "Air hockey", machineLabel: "Air hockey", machineCount: 1, short: { minutes: 15, paise: 5_000 }, long: { minutes: 30, paise: 8_000 } },
} satisfies Record<ActivityId, Activity>;

export const activityIds = Object.keys(activities) as ActivityId[];

let currentTariffs = new Map<ActivityId, Activity>();

export function setCurrentTariffs(rows: TariffRow[]) {
  currentTariffs = new Map(rows.map((row) => [row.activity, {
    ...activities[row.activity], short: { minutes: row.short_minutes, paise: row.short_paise },
    long: { minutes: row.long_minutes, paise: row.long_paise },
    controllerQuote: row.controller_quote_paise ?? undefined,
  }]));
}

export function getActivity(id: ActivityId): Activity {
  return currentTariffs.get(id) ?? activities[id];
}

export const machines: Machine[] = activityIds.flatMap((activityId) => {
  const { machineLabel, machineCount } = getActivity(activityId);

  return Array.from({ length: machineCount }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");

    return { id: `${activityId}-${number}`, activityId, label: `${machineLabel} · ${number}` };
  });
});

export function getMachine(id: string) {
  return machines.find((machine) => machine.id === id);
}

export function createSelection(activityId: ActivityId = "ps5"): ActivitySelection {
  return {
    id: crypto.randomUUID(),
    activityId,
    presetMinutes: null,
    machines: [],
    controllers: { quantity: 0, paise: 0 },
  };
}

export function createDraft(number: number): Draft {
  const selection = createSelection();

  return {
    id: crypto.randomUUID(),
    number,
    customerName: "",
    phone: "",
    activeSelectionId: selection.id,
    selections: [selection],
    extras: { maggi: 0, tokens: { quantity: 0 } },
    payments: [],
    override: null,
  };
}
