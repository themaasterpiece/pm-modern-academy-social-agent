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

/** True when `d` falls inside the posting hours (IST), start:00 to end:00 inclusive. */
export function inPostingHours(d: Date, hours: { start: number; end: number }): boolean {
  const t = toIst(d);
  const mins = t.hour * 60 + t.minute;
  return mins >= hours.start * 60 && mins <= hours.end * 60;
}

/** `d` itself when it is inside the posting hours, otherwise the next opening (start:00 IST, today or tomorrow). */
export function nextPostingTime(d: Date, hours: { start: number; end: number }): Date {
  if (inPostingHours(d, hours)) return d;
  const t = toIst(d);
  const day = t.hour < hours.start ? t : t.plus({ days: 1 });
  return day.set({ hour: hours.start, minute: 0, second: 0, millisecond: 0 }).toUTC().toJSDate();
}

export function postingHoursLabel(hours: { start: number; end: number }): string {
  const f = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? "AM" : "PM"}`;
  return `${f(hours.start)} to ${f(hours.end)}`;
}
