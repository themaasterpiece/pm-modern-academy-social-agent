import { DateTime } from "luxon";

export const IST = "Asia/Kolkata";

/** Convert an IST wall-clock date + "HH:mm" into a UTC Date. */
export function istToUtc(dateIso: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const dt = DateTime.fromISO(dateIso, { zone: IST }).set({ hour: h, minute: m, second: 0, millisecond: 0 });
  if (!dt.isValid) throw new Error(`Invalid IST date/time ${dateIso} ${hhmm}`);
  return dt.toUTC().toJSDate();
}

export function toIst(d: Date | string): DateTime {
  return (typeof d === "string" ? DateTime.fromISO(d) : DateTime.fromJSDate(d)).setZone(IST);
}

export function formatIst(d: Date | string | null | undefined, fmt = "dd LLL yyyy, hh:mm a"): string {
  if (!d) return "—";
  return `${toIst(d).toFormat(fmt)} IST`;
}

export function istNow(): DateTime {
  return DateTime.now().setZone(IST);
}

/** "YYYY-MM" for a date in IST. */
export function istMonthKey(d: Date = new Date()): string {
  return toIst(d).toFormat("yyyy-MM");
}

/** ISO weekday 1..7 in IST. */
export function istWeekday(d: Date): number {
  return toIst(d).weekday;
}

export function startOfIstDay(d: Date = new Date()): Date {
  return toIst(d).startOf("day").toUTC().toJSDate();
}
