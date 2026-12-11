import { describe, expect, it } from 'vitest';
import { coveragePercent, median, pearson, rankAverage, spearman } from '../src/lib/stats';
import { NO_DATA_COLOR, PM_STOPS, pmColor } from '../src/lib/classes';
import { dateRangeToHours, parseUtcDate } from '../src/lib/time';
import { minValidHours } from '../src/lib/aggregate';

describe('median', () => {
  it('odd and even n, unsorted input', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([5])).toBe(5);
  });
  it('empty input is null, not 0', () => expect(median([])).toBeNull());
  it('does not mutate the input', () => {
    const a = [3, 1, 2];
    median(a);
    expect(a).toEqual([3, 1, 2]);
  });
});

describe('rankAverage (ties get average ranks, like scipy rankdata)', () => {
  it('no ties', () => expect(rankAverage([10, 30, 20])).toEqual([1, 3, 2]));
  it('ties', () => expect(rankAverage([1, 2, 2, 3])).toEqual([1, 2.5, 2.5, 4]));
  it('all tied', () => expect(rankAverage([7, 7, 7])).toEqual([2, 2, 2]));
});

describe('spearman', () => {
  it('perfect monotonic relationships', () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 400])).toEqual({ ok: true, rho: 1, n: 4 });
    const r = spearman([1, 2, 3, 4], [4, 3, 2, 1]);
    expect(r.ok && r.rho).toBeCloseTo(-1, 12);
  });
  it('matches scipy.stats.spearmanr with ties', () => {
    // scipy.stats.spearmanr([1,2,2,3,4],[2,1,4,4,5]).statistic = 0.7631578947368421
    const r = spearman([1, 2, 2, 3, 4], [2, 1, 4, 4, 5]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rho).toBeCloseTo(0.7631578947368421, 12);
  });
  it('n < 3 or constant series -> not ok, never 0', () => {
    expect(spearman([1, 2], [3, 4])).toEqual({ ok: false, n: 2, reason: 'Not enough data' });
    expect(spearman([1, 2, 3], [5, 5, 5])).toEqual({ ok: false, n: 3, reason: 'Not enough variation' });
  });
  it('pearson rejects different lengths', () => expect(() => pearson([1], [1, 2])).toThrow());
});

describe('coverage', () => {
  it('percent', () => expect(coveragePercent(1512, 2160)).toBeCloseTo(70, 12));
  it('70 % rule has no float error at 2160 h', () => expect(minValidHours(2160)).toBe(1512));
  it('rounds up', () => expect(minValidHours(24)).toBe(17));
});

describe('station color ramp', () => {
  it('hits every stop exactly and stays on the last color above the ramp', () => {
    for (const stop of PM_STOPS) expect(pmColor(stop.value)).toBe(stop.color);
    expect(pmColor(5000)).toBe(PM_STOPS[PM_STOPS.length - 1].color);
  });
  it('blends between two stops', () => {
    expect(pmColor(7.5)).toBe('#f5dcc7');
  });
  it('null, NaN and negative values are no data, distinct from a real 0', () => {
    expect(pmColor(null)).toBe(NO_DATA_COLOR);
    expect(pmColor(Number.NaN)).toBe(NO_DATA_COLOR);
    expect(pmColor(-1)).toBe(NO_DATA_COLOR);
    expect(pmColor(0)).toBe(PM_STOPS[0].color);
  });
});

describe('UTC dates', () => {
  const t0 = Date.UTC(2024, 11, 1);
  it('parses real dates only', () => {
    expect(parseUtcDate('2025-02-28')).toBe(Date.UTC(2025, 1, 28));
    expect(parseUtcDate('2025-02-30')).toBeNull();
    expect(parseUtcDate('28.02.2025')).toBeNull();
  });
  it('inclusive end date becomes exclusive midnight of the next day', () => {
    expect(dateRangeToHours('2024-12-01', '2025-02-28', t0, 2160)).toEqual({ ok: true, range: { i0: 0, i1: 2160 } });
    expect(dateRangeToHours('2024-12-02', '2024-12-02', t0, 2160)).toEqual({ ok: true, range: { i0: 24, i1: 48 } });
  });
  it('rejects reversed or out-of-season ranges', () => {
    expect(dateRangeToHours('2025-01-02', '2025-01-01', t0, 2160).ok).toBe(false);
    expect(dateRangeToHours('2024-11-30', '2025-01-01', t0, 2160).ok).toBe(false);
    expect(dateRangeToHours('2025-01-01', '2025-03-01', t0, 2160).ok).toBe(false);
  });
});
