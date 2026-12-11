/** UTC date helpers. Every date in the app is a UTC calendar date "YYYY-MM-DD". */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" -> UTC midnight in ms, or null if the string is not a real calendar date. */
export function parseUtcDate(text: string): number | null {
  const m = DATE_RE.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

export function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatUtcHour(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 13).replace('T', ' ')}:00 UTC`;
}

export interface HourRange {
  /** first hour index, inclusive */
  i0: number;
  /** last hour index, exclusive */
  i1: number;
}

export type RangeResult = { ok: true; range: HourRange } | { ok: false; error: string };

/**
 * Converts an inclusive UI date range to hour indices of the dataset.
 * The end date is inclusive in the UI and becomes the exclusive UTC midnight of the next day.
 */
export function dateRangeToHours(
  startDate: string,
  endDateInclusive: string,
  t0Ms: number,
  nHours: number,
): RangeResult {
  const start = parseUtcDate(startDate);
  const end = parseUtcDate(endDateInclusive);
  if (start === null || end === null) return { ok: false, error: 'Enter both dates as YYYY-MM-DD.' };
  if (end < start) return { ok: false, error: 'The end date is before the start date.' };
  const endExclusive = end + DAY_MS;
  const i0 = Math.round((start - t0Ms) / HOUR_MS);
  const i1 = Math.round((endExclusive - t0Ms) / HOUR_MS);
  if (i0 < 0 || i1 > nHours) {
    const first = formatUtcDate(t0Ms);
    const last = formatUtcDate(t0Ms + nHours * HOUR_MS - DAY_MS);
    return { ok: false, error: `Dates must be between ${first} and ${last} (UTC).` };
  }
  return { ok: true, range: { i0, i1 } };
}

export { HOUR_MS, DAY_MS };
