/**
 * Sending window for marketing in the player's local time. Mexico has four time zones and the
 * northern border follows US daylight saving, so everything is computed with IANA zones.
 * Default (market guidance for REPEP/PROFECO): Monday to Saturday, 08:00 to 21:00.
 */
export interface SendWindow {
  startHour: number; // inclusive, 0-23
  endHour: number; // exclusive, 1-24
  /** ISO weekdays: 1 = Monday ... 7 = Sunday */
  days: number[];
}

export const DEFAULT_WINDOW: SendWindow = { startHour: 8, endHour: 21, days: [1, 2, 3, 4, 5, 6] };

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    weekday: WEEKDAYS[get("weekday")]!,
  };
}

export function isWithinWindow(at: Date, timeZone: string, window: SendWindow = DEFAULT_WINDOW): boolean {
  const p = localParts(at, timeZone);
  return window.days.includes(p.weekday) && p.hour >= window.startHour && p.hour < window.endHour;
}

/** Converts a local wall-clock time in a zone to a UTC instant (two passes handle DST shifts). */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, timeZone: string): Date {
  const target = Date.UTC(year, month - 1, day, hour);
  let guess = target;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - asUtc;
  }
  return new Date(guess);
}

/** The instant itself when inside the window, otherwise the start of the next allowed window. */
export function nextAllowedTime(at: Date, timeZone: string, window: SendWindow = DEFAULT_WINDOW): Date {
  if (isWithinWindow(at, timeZone, window)) return at;
  const today = localParts(at, timeZone);
  for (let offset = 0; offset <= 7; offset++) {
    // Walk calendar days in local time; Date.UTC normalizes month overflow.
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const candidate = zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), window.startHour, timeZone);
    if (candidate > at && isWithinWindow(candidate, timeZone, window)) return candidate;
  }
  throw new Error(`Send window has no allowed time: ${JSON.stringify(window)}`);
}
