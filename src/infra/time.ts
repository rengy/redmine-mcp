const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  formatterCache.set(timeZone, created);
  return created;
}

function offsetFor(timeZone: string, date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date);
  const name = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-]\d{2}:\d{2})/.exec(name);
  return match?.[1] ?? '+00:00';
}

/** True when the string is a valid IANA time zone understood by the runtime. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** Formats epoch millis as ISO-8601 in the given zone, e.g. 2026-12-10T00:16:06+08:00. */
export function toIso(ms: number | null | undefined, timeZone: string): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const datePart = formatter(timeZone).format(date).replace(' ', 'T');
  return `${datePart}${offsetFor(timeZone, date)}`;
}

/**
 * Redmine returns UTC timestamps such as 2026-12-09T13:54:13Z.
 * Keep the raw value and add a local-time companion for humans.
 */
export function localize(raw: string | null | undefined, timeZone: string): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return toIso(ms, timeZone);
}

/** YYYY-MM-DD in the given zone; used by report windows and date filters. */
export function toDateString(ms: number, timeZone: string): string {
  return formatter(timeZone).format(new Date(ms)).slice(0, 10);
}

/** Today (or the given instant) as YYYY-MM-DD in the configured zone. */
export function todayInZone(timeZone: string, now = Date.now()): string {
  return toDateString(now, timeZone);
}

/**
 * Adds days to a YYYY-MM-DD string without time-zone drift.
 * Returns the same format; invalid input returns the original string.
 */
export function addDays(date: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const [, y, m, d] = match as unknown as [string, string, string, string];
  const base = Date.UTC(Number(y), Number(m) - 1, Number(d));
  const shifted = new Date(base + days * 86_400_000);
  const yyyy = shifted.getUTCFullYear();
  const mm = `${shifted.getUTCMonth() + 1}`.padStart(2, '0');
  const dd = `${shifted.getUTCDate()}`.padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Epoch ms for a YYYY-MM-DD string interpreted as 00:00 in the given zone. */
export function startOfDayMs(date: string, timeZone: string): number {
  const probe = `${date}T00:00:00`;
  const utcGuess = Date.parse(`${probe}Z`);
  if (!Number.isFinite(utcGuess)) return Number.NaN;
  const offset = offsetFor(timeZone, new Date(utcGuess));
  const sign = offset.startsWith('-') ? -1 : 1;
  const [hh, mm] = offset.slice(1).split(':');
  const delta = sign * (Number(hh) * 60 + Number(mm)) * 60_000;
  return utcGuess - delta;
}
