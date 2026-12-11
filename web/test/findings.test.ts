import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatPercent, multiplierOver, parseFinding } from '../src/data/findings';
import { DataError } from '../src/data/errors';

function term(coef: number) {
  const pct = (c: number) => 100 * (Math.exp(c) - 1);
  return {
    coef_log: coef,
    multiplier: Math.exp(coef),
    percent_change: pct(coef),
    percent_change_ci95: [pct(coef - 0.1), pct(coef + 0.1)],
    p_value: 0.001,
  };
}

const model = (n: number, r2: number) => ({ n, r_squared: r2, elevation_per_100m: term(-0.3), distance_per_km: term(-0.03) });

const sample = {
  model: 'OLS',
  standard_errors: 'HC3',
  qc_scenario: 'flat_ge_24h',
  full: model(10, 0.5),
  without_most_influential: model(9, 0.6),
  most_influential_station: { station_id: '7', name: 'Station 7' },
  residual_morans_i: { I: -0.05, expected_I: -0.11, p_value: 0.4, permutations: 999 },
  interpretation: ['Association, not proof of cause.'],
};

describe('elevation finding file', () => {
  it('keeps the numbers the panel shows', () => {
    const f = parseFinding(sample);
    expect(f.full.n).toBe(10);
    expect(f.full.elevation.multiplier).toBeCloseTo(Math.exp(-0.3), 12);
    expect(f.withoutMostInfluential.rSquared).toBe(0.6);
    expect(f.mostInfluentialName).toBe('Station 7');
    expect(f.moran.pValue).toBe(0.4);
    expect(f.interpretation).toHaveLength(1);
  });

  it('rejects a file with a missing or non-numeric value', () => {
    expect(() => parseFinding({ ...sample, full: { ...sample.full, n: 'ten' } })).toThrow(DataError);
    expect(() => parseFinding({ ...sample, residual_morans_i: undefined })).toThrow(DataError);
    const badCi = { ...sample.full, elevation_per_100m: { ...term(-0.3), percent_change_ci95: [1] } };
    expect(() => parseFinding({ ...sample, full: badCi })).toThrow(DataError);
  });
});

describe('formatting', () => {
  it('uses a real minus sign and rounds to whole percent', () => {
    expect(formatPercent(-26.589)).toBe('−27\u00a0%');
    expect(formatPercent(-3.3236, 1)).toBe('−3.3\u00a0%');
    expect(formatPercent(4.2)).toBe('+4\u00a0%');
    expect(formatPercent(-0.2)).toBe('0\u00a0%');
  });

  it('combines 100 m steps by multiplying', () => {
    expect(multiplierOver(0.734, 2)).toBeCloseTo(0.538756, 6);
    expect(multiplierOver(0.734, 0)).toBe(1);
  });
});

const realFile = fileURLToPath(new URL('../public/data/findings/elevation-regression.json', import.meta.url));

describe.skipIf(!existsSync(realFile))('finding written by the pipeline', () => {
  const raw = existsSync(realFile) ? JSON.parse(readFileSync(realFile, 'utf-8')) : null;

  it('matches archive step 23 on the 29-station set', () => {
    const f = parseFinding(raw);
    expect(f.qcScenario).toBe('flat_ge_24h');
    expect(f.full.n).toBe(29);
    expect(formatPercent(f.full.elevation.percent)).toBe('−27\u00a0%');
    expect(f.full.elevation.percentCi.map((x) => Math.round(x))).toEqual([-35, -17]);
    expect(f.full.rSquared).toBeCloseTo(0.503, 3);
    expect(f.withoutMostInfluential.n).toBe(28);
    expect(formatPercent(f.withoutMostInfluential.elevation.percent)).toBe('−24\u00a0%');
    expect(f.mostInfluentialName).toBe('School 175');
    expect(f.moran.pValue).toBeGreaterThan(0.05);
  });

  it('has a percent change consistent with its multiplier', () => {
    const f = parseFinding(raw);
    for (const m of [f.full, f.withoutMostInfluential]) {
      expect(m.elevation.percent).toBeCloseTo(100 * (m.elevation.multiplier - 1), 10);
    }
  });
});
