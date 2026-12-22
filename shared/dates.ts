export function deviceDate(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function zoneParts(ms: number, tz: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

export function dateInZone(d: Date, tz: string): string {
  const p = zoneParts(d.getTime(), tz);
  return `${p.year}-${p.month}-${p.day}`;
}

function offsetMs(ms: number, tz: string): number {
  const p = zoneParts(ms, tz);
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

// The second offset lookup corrects times next to a daylight-saving change.
export function zonedTimeToMs(date: string, time: string, tz: string): number {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const first = wall - offsetMs(wall, tz);
  return wall - offsetMs(first, tz);
}

// A dose already past when its medicine was added was never expected. The extra
// minute covers a dose set to the current time.
export function wasExpected(dueMs: number, createdAt: Date): boolean {
  return dueMs + 60000 >= createdAt.getTime();
}

// Doses from just before midnight stay visible and recordable for this long.
export const CARRY_OVER_MINUTES = 180;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
