/** The time zone of the business: the server and every device show and default the same day and hour. */
export const TZ = process.env.NEXT_PUBLIC_APP_TZ || "Africa/Cairo";

const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** dd/mm/yyyy, with hh:mm when asked: neutral, reads the same in Arabic and English. A plain date (yyyy-mm-dd) stays that day. */
export function formatDate(iso: string | null | undefined, withTime = false) {
  if (!iso) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split("-").reverse().join("/");
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = Object.fromEntries(parts.formatToParts(d).map((x) => [x.type, x.value]));
  const date = `${p.day}/${p.month}/${p.year}`;
  return withTime ? `${date} ${p.hour}:${p.minute}` : date;
}

/** Today there, as yyyy-mm-dd (what a date field holds). */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
