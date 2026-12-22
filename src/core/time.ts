const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimezone(tz: string | undefined, fallback = 'UTC'): string {
  if (!tz || !tz.trim()) return fallback;
  const trimmed = tz.trim();
  if (isValidTimezone(trimmed)) return trimmed;
  // Support fixed offset format like "+07:00" or "UTC+7" if encountered
  return fallback;
}

export function isValidDateString(dateStr: string): boolean {
  const match = DATE_RE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function toUtcIso(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid timestamp: "${String(input)}"`);
  }
  return d.toISOString();
}

export function nowUtcIso(): string {
  return new Date().toISOString();
}

function getDatePartsInTz(date: Date, tz: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const safeTz = isValidTimezone(tz) ? tz : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value;
    return val ? Number.parseInt(val, 10) : 0;
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toLocalDate(isoOrDate: string | Date, tz = 'UTC'): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid timestamp: "${String(isoOrDate)}"`);
  }
  const { year, month, day } = getDatePartsInTz(d, tz);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getLocalHour(isoOrDate: string | Date, tz = 'UTC'): number {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return 0;
  return getDatePartsInTz(d, tz).hour;
}

/**
 * Converts a local wall-clock date ("YYYY-MM-DD") and time ("HH:mm" or "HH:mm:ss")
 * in the given IANA timezone (e.g. "Asia/Krasnoyarsk") into a UTC ISO 8601 string.
 */
export function localDateTimeToUtcIso(dateStr: string, timeStr: string, tz = 'UTC'): string {
  const dm = DATE_RE.exec(dateStr.trim());
  const tm = TIME_RE.exec(timeStr.trim());
  if (!dm || !tm) {
    throw new Error(`Invalid local date/time: "${dateStr} ${timeStr}"`);
  }
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  const second = Number(tm[3] ?? '0');

  const safeTz = isValidTimezone(tz) ? tz : 'UTC';
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);

  // Iterative refinement handles DST transitions cleanly (2 passes is exact for all IANA zones)
  let guessMs = targetAsUtcMs;
  for (let i = 0; i < 2; i++) {
    const p = getDatePartsInTz(new Date(guessMs), safeTz);
    const localAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diffMs = targetAsUtcMs - localAsUtcMs;
    guessMs += diffMs;
  }

  return new Date(guessMs).toISOString();
}

export function addDays(dateStr: string, delta: number): string {
  const match = DATE_RE.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date string: "${dateStr}"`);
  }
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function diffDays(fromDate: string, toDate: string): number {
  const fm = DATE_RE.exec(fromDate);
  const tm = DATE_RE.exec(toDate);
  if (!fm || !tm) {
    throw new Error(`Invalid date range: "${fromDate}" .. "${toDate}"`);
  }
  const fromMs = Date.UTC(Number(fm[1]), Number(fm[2]) - 1, Number(fm[3]));
  const toMs = Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function enumerateDates(from: string, to: string): string[] {
  const days = diffDays(from, to);
  if (days < 0) return [];
  const result: string[] = [];
  for (let i = 0; i <= days; i++) {
    result.push(addDays(from, i));
  }
  return result;
}

export function getDateRangeFromDays(
  days: number,
  tz = 'UTC',
  endDate?: string,
): { from: string; to: string } {
  const clamped = Math.max(1, Math.floor(days));
  const to = endDate && isValidDateString(endDate) ? endDate : toLocalDate(new Date(), tz);
  const from = addDays(to, -(clamped - 1));
  return { from, to };
}

export function resolveDateRange(
  params: { from?: string; to?: string; days?: number },
  tz = 'UTC',
  defaultDays = 14,
): { from: string; to: string } {
  if (params.from && params.to) {
    return { from: params.from, to: params.to };
  }
  if (params.from && !params.to) {
    const to = toLocalDate(new Date(), tz);
    return { from: params.from, to: params.from > to ? params.from : to };
  }
  if (!params.from && params.to) {
    return getDateRangeFromDays(params.days ?? defaultDays, tz, params.to);
  }
  return getDateRangeFromDays(params.days ?? defaultDays, tz);
}

export function getPreviousPeriod(from: string, to: string): { from: string; to: string } {
  const span = Math.max(1, diffDays(from, to) + 1);
  return {
    from: addDays(from, -span),
    to: addDays(from, -1),
  };
}

export function detectIsNap(startedAtIso: string, durationMin: number, tz = 'UTC'): boolean {
  if (durationMin >= 180) return false;
  const localHour = getLocalHour(startedAtIso, tz);
  return localHour >= 6 && localHour <= 20;
}

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
