/**
 * Compares the TypeScript statistics with the Python pipeline on the real dataset.
 * Needs the git-ignored data in public/data/ and the fixtures from
 * `python -m pipeline.make_web_fixtures`; skipped when they are missing (as in the Python tests).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { HourlyFile, QcSummary, Station } from '../src/data/types';
import { aggregatePeriod, dailyMedians, scenarioById, SCENARIOS } from '../src/lib/aggregate';
import { dateRangeToHours } from '../src/lib/time';
import { parseStations } from '../src/data/load';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const files = {
  hourly: path('../public/data/pm25/hourly.json'),
  stations: path('../public/data/stations.geojson'),
  qc: path('../public/data/pm25/qc-summary.json'),
  fixtures: path('./fixtures/reference.json'),
};
const haveData = Object.values(files).every(existsSync);
const read = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));

interface FixtureCase {
  scenario: string;
  start: string;
  end_inclusive: string;
  i0: number;
  i1: number;
  min_valid_hours: number;
  n: number;
  rho: number | null;
  stations: Record<string, { valid_hours: number; median: number | null; included: boolean }>;
}

describe.skipIf(!haveData)('reference values from the Python pipeline', () => {
  const hourly = haveData ? (read(files.hourly) as HourlyFile) : (null as never);
  const stations: Station[] = haveData ? parseStations(read(files.stations)) : [];
  const qc = haveData ? (read(files.qc) as QcSummary) : (null as never);
  const fx = haveData ? read(files.fixtures) : (null as never);
  const t0 = haveData ? Date.parse(hourly.t0) : 0;

  it('fixtures belong to the same dataset version', () => {
    expect(fx.dataset_version).toBe(hourly.dataset_version);
    expect(stations).toHaveLength(29);
  });

  it.each(SCENARIOS.map((s) => s.id))('full winter, %s: rho and n equal qc-summary.json (SciPy)', (id) => {
    const ref = qc.scenarios[id].spearman_elevation_vs_median;
    const r = aggregatePeriod(hourly, stations, scenarioById(id), { i0: 0, i1: hourly.n_hours });
    expect(r.correlation.ok).toBe(true);
    if (r.correlation.ok) {
      expect(r.correlation.n).toBe(ref.n);
      expect(Math.abs(r.correlation.rho - ref.rho)).toBeLessThan(1e-10);
    }
    expect([...r.includedIds].sort()).toEqual([...qc.scenarios[id].station_ids].sort());
  });

  it('default scenario full winter: rho = -0.6739, n = 29', () => {
    const r = aggregatePeriod(hourly, stations, scenarioById('flat_ge_24h'), { i0: 0, i1: 2160 });
    expect(r.correlation).toMatchObject({ ok: true, n: 29 });
    if (r.correlation.ok) expect(r.correlation.rho).toBeCloseTo(-0.6738916256, 9);
  });

  it.each((haveData ? fx.cases : []) as FixtureCase[])(
    '$scenario $start..$end_inclusive: medians, valid hours, inclusion, rho',
    (c) => {
      const rr = dateRangeToHours(c.start, c.end_inclusive, t0, hourly.n_hours);
      expect(rr).toEqual({ ok: true, range: { i0: c.i0, i1: c.i1 } });
      if (!rr.ok) return;
      const r = aggregatePeriod(hourly, stations, scenarioById(c.scenario), rr.range);
      expect(r.minValidHours).toBe(c.min_valid_hours);
      for (const [id, ref] of Object.entries(c.stations)) {
        const a = r.byStation.get(id)!;
        expect(a.validHours).toBe(ref.valid_hours);
        expect(a.included).toBe(ref.included);
        if (ref.median === null) expect(a.median).toBeNull();
        else expect(Math.abs(a.median! - ref.median)).toBeLessThan(1e-9);
      }
      if (c.rho === null) expect(r.correlation.ok).toBe(false);
      else {
        expect(r.correlation).toMatchObject({ ok: true, n: c.n });
        if (r.correlation.ok) expect(Math.abs(r.correlation.rho - c.rho)).toBeLessThan(1e-10);
      }
    },
  );

  it('daily medians (>= 17 valid hours per UTC day) match pandas', () => {
    const scen = scenarioById('flat_ge_24h');
    const refs = fx.daily_flat_ge_24h_january as { station_id: string; day_start_index: number; valid_hours: number; median: number | null }[];
    const byStation = Map.groupBy(refs, (r) => r.station_id);
    for (const [id, rows] of byStation) {
      const i0 = rows[0].day_start_index;
      const got = dailyMedians(hourly, id, scen, { i0, i1: i0 + 31 * 24 });
      expect(got).toHaveLength(rows.length);
      rows.forEach((ref, k) => {
        expect(got[k].validHours).toBe(ref.valid_hours);
        if (ref.median === null) expect(got[k].median).toBeNull();
        else expect(Math.abs(got[k].median! - ref.median)).toBeLessThan(1e-9);
      });
    }
  });
});
