const IST = "Asia/Kolkata";

export function fmtIst(d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", { timeZone: IST, ...opts }).format(new Date(d));
}
export const fmtTime = (d: string | Date | null | undefined) => fmtIst(d, { hour: "numeric", minute: "2-digit" });
export const fmtDate = (d: string | Date | null | undefined) => fmtIst(d, { day: "2-digit", month: "short", year: "numeric" });
export const fmtNum = (n: number | null | undefined) => (n == null ? "—" : new Intl.NumberFormat("en-IN").format(n));
export const fmtPct = (n: number | null | undefined, digits = 1) => (n == null ? "—" : `${(n * 100).toFixed(digits)}%`);
export const fmtUsd = (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(n < 1 ? 3 : 2)}`);

/** Parts of a date in IST: { y, m (1-12), d, weekday (1=Mon), hh, mm }. */
export function istParts(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { y: +p.year, m: +p.month, d: +p.day, weekday: wd, hh: +p.hour % 24, mm: +p.minute };
}
/** UTC Date for an IST wall-clock time. */
export function istDate(y: number, m: number, d: number, hh = 0, mm = 0) {
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - 330 * 60_000);
}
export const istKey = (d: Date) => { const p = istParts(d); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };

/** A <input type="datetime-local"> value in IST, and back. */
export function toIstInput(d: string | Date | null | undefined) {
  if (!d) return "";
  const p = istParts(new Date(d));
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}T${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
}
export function fromIstInput(v: string): string {
  const [date, time] = v.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time ?? "00:00").split(":").map(Number);
  return istDate(y, m, d, hh, mm).toISOString();
}
