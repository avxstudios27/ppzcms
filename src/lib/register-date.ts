const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", calendar: "gregory", numberingSystem: "latn",
  year: "numeric", month: "2-digit", day: "2-digit",
});

const labelFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric",
});

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true,
});

export const DAY_MS = 86_400_000;

export function registerDay(timestamp: number) {
  return dayFormat.format(timestamp);
}

export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "1900-01-01") return false;
  const timestamp = Date.parse(day);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === day;
}

export function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function dayRange(day: string) {
  const start = Date.parse(`${day}T00:00:00+05:30`);
  return { start, end: start + DAY_MS };
}

export const registerDateLabel = (day: string) => labelFormat.format(dayRange(day).start);
export const registerTime = (timestamp: number) => timeFormat.format(timestamp).toUpperCase();
