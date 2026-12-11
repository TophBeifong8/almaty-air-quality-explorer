/**
 * Station aggregates for a QC scenario and an hour range. One pass, used by the map, the scatter
 * plot and the station panel, so every view shows the same numbers.
 */
import type { HourlyFile, Station } from '../data/types';
import type { HourRange } from './time';
import { median, spearman, type SpearmanResult } from './stats';

/** QC bit flags written by the pipeline (hourly.json "qc_bits"). */
export const QC_BIT = { missing: 1, flat24: 2, flat48: 4, flat72: 8 } as const;

export interface Scenario {
  id: string;
  label: string;
  /** hours with any of these bits are not valid in this scenario */
  maskBits: number;
}

export const SCENARIOS: readonly Scenario[] = [
  { id: 'flat_ge_24h', label: 'Remove flat runs ≥ 24 h (default)', maskBits: QC_BIT.missing | QC_BIT.flat24 },
  { id: 'flat_ge_48h', label: 'Remove flat runs ≥ 48 h', maskBits: QC_BIT.missing | QC_BIT.flat48 },
  { id: 'flat_ge_72h', label: 'Remove flat runs ≥ 72 h', maskBits: QC_BIT.missing | QC_BIT.flat72 },
  { id: 'baseline', label: 'Baseline (no flat-run filter)', maskBits: QC_BIT.missing },
];

export const DEFAULT_SCENARIO = 'flat_ge_24h';

export function scenarioById(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown QC scenario: ${id}`);
  return s;
}

/** Share of expected hours a station needs in the selected period (pipeline rule: 70 %). */
export const COVERAGE_THRESHOLD = 0.7;

/** The threshold as people read it, e.g. "70 %". */
export const COVERAGE_LABEL = `${Math.round(COVERAGE_THRESHOLD * 100)}\u00a0%`;

export function minValidHours(expectedHours: number): number {
  // round first to avoid 0.7 * 2160 = 1511.9999999999998 style float errors
  return Math.ceil(Math.round(COVERAGE_THRESHOLD * expectedHours * 1e6) / 1e6);
}

/** Valid values of one station in [i0, i1) for a scenario. */
export function validValues(hourly: HourlyFile, stationId: string, scenario: Scenario, range: HourRange): number[] {
  const values = hourly.pm25[stationId];
  const qc = hourly.qc[stationId];
  const out: number[] = [];
  for (let i = range.i0; i < range.i1; i++) {
    const v = values[i];
    if (v === null || v === undefined || (qc[i] & scenario.maskBits) !== 0) continue;
    out.push(v);
  }
  return out;
}

export interface StationAggregate {
  stationId: string;
  validHours: number;
  expectedHours: number;
  coverage: number; // 0..1
  /** null when there are no valid hours */
  median: number | null;
  /** passes the coverage rule and has a median: used in the map color and the correlation */
  included: boolean;
}

export interface PeriodResult {
  range: HourRange;
  scenarioId: string;
  minValidHours: number;
  byStation: Map<string, StationAggregate>;
  correlation: SpearmanResult;
  includedIds: string[];
}

export function aggregatePeriod(hourly: HourlyFile, stations: readonly Station[], scenario: Scenario, range: HourRange): PeriodResult {
  const expected = range.i1 - range.i0;
  const need = minValidHours(expected);
  const byStation = new Map<string, StationAggregate>();
  const xs: number[] = [];
  const ys: number[] = [];
  const includedIds: string[] = [];
  for (const st of stations) {
    const vals = validValues(hourly, st.station_id, scenario, range);
    const med = median(vals);
    const included = med !== null && vals.length >= need;
    byStation.set(st.station_id, {
      stationId: st.station_id,
      validHours: vals.length,
      expectedHours: expected,
      coverage: expected > 0 ? vals.length / expected : 0,
      median: med,
      included,
    });
    if (included && med !== null) {
      xs.push(st.elevation_m);
      ys.push(med);
      includedIds.push(st.station_id);
    }
  }
  return { range, scenarioId: scenario.id, minValidHours: need, byStation, correlation: spearman(xs, ys), includedIds };
}

export const MIN_HOURS_PER_DAY = 17;

export interface DailyPoint {
  dayStartIndex: number;
  median: number | null; // null when fewer than 17 valid hours that UTC day
  validHours: number;
}

/** Median per UTC day (needs >= 17 valid hours). t0 of the dataset must be a UTC midnight. */
export function dailyMedians(hourly: HourlyFile, stationId: string, scenario: Scenario, range: HourRange): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let d = range.i0; d < range.i1; d += 24) {
    const vals = validValues(hourly, stationId, scenario, { i0: d, i1: Math.min(d + 24, range.i1) });
    out.push({ dayStartIndex: d, median: vals.length >= MIN_HOURS_PER_DAY ? median(vals) : null, validHours: vals.length });
  }
  return out;
}

/** Hourly values with null for hours that are missing or masked by the scenario. */
export function hourlySeries(hourly: HourlyFile, stationId: string, scenario: Scenario, range: HourRange): (number | null)[] {
  const values = hourly.pm25[stationId];
  const qc = hourly.qc[stationId];
  const out: (number | null)[] = [];
  for (let i = range.i0; i < range.i1; i++) {
    const v = values[i];
    out.push(v === null || (qc[i] & scenario.maskBits) !== 0 ? null : v);
  }
  return out;
}

/**
 * City-wide daily value for the period strip: per UTC day, the median over stations of their
 * daily medians. Days with no station value are null.
 */
export function cityDailyMedians(hourly: HourlyFile, stationIds: readonly string[], scenario: Scenario): (number | null)[] {
  const full = { i0: 0, i1: hourly.n_hours };
  const perStation = stationIds.map((id) => dailyMedians(hourly, id, scenario, full));
  const days = Math.floor(hourly.n_hours / 24);
  const out: (number | null)[] = [];
  for (let d = 0; d < days; d++) {
    const values: number[] = [];
    for (const series of perStation) {
      const v = series[d]?.median;
      if (v !== null && v !== undefined) values.push(v);
    }
    out.push(median(values));
  }
  return out;
}
