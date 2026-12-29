// Pacific-time helpers (the swim area's own clock).
export const TZ = "America/Los_Angeles";

function tzOffsetMin(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const g = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const asUTC = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return (asUTC - ms) / 60000; // e.g. -480 in winter
}

export function pacificDateParts(ms: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const g = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  return { y: g("year"), m: g("month"), d: g("day") };
}

// Epoch ms for a Pacific wall-clock time.
export function pacificToMs(y: number, m: number, d: number, hh: number, mm: number): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffsetMin(guess);
  const ms = guess - off * 60000;
  const off2 = tzOffsetMin(ms);
  return off2 === off ? ms : guess - off2 * 60000;
}

// Accepts "HH:MM" (today, Pacific), "now", or an ISO date-time. Returns epoch ms or null.
export function parseWhen(input: unknown, now = Date.now()): number | null {
  if (input == null || input === "" || input === "now") return now;
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (m) {
    let hh = Number(m[1]);
    const mm = Number(m[2] ?? 0);
    if (m[3] === "pm" && hh < 12) hh += 12;
    if (m[3] === "am" && hh === 12) hh = 0;
    if (hh > 23 || mm > 59) return null;
    const { y, m: mo, d } = pacificDateParts(now);
    return pacificToMs(y, mo, d, hh, mm);
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[t ](\d{2}):(\d{2})$/);
  if (iso) return pacificToMs(+iso[1], +iso[2], +iso[3], +iso[4], +iso[5]);
  const t = Date.parse(input);
  return Number.isFinite(t) ? t : null;
}
