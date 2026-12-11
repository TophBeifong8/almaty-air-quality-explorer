/**
 * Pure statistics used by the map and the charts. Same rules as the Python pipeline:
 * sample median, average ranks for ties, Spearman = Pearson of ranks.
 */

/** Sample median; even n -> mean of the two central values. Returns null for an empty input. */
export function median(values: readonly number[]): number | null {
  const n = values.length;
  if (n === 0) return null;
  const s = Float64Array.from(values).sort();
  const mid = n >> 1;
  return n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Ranks 1..n; tied values get the average of the ranks they span (like scipy.stats.rankdata). */
export function rankAverage(values: readonly number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2 + 1; // ranks i+1 .. j+1
    for (let k = i; k <= j; k++) ranks[order[k][1]] = avg;
    i = j + 1;
  }
  return ranks;
}

/** Pearson correlation; null when n < 2 or either series is constant. */
export function pearson(x: readonly number[], y: readonly number[]): number | null {
  const n = x.length;
  if (n !== y.length) throw new Error('pearson: arrays differ in length');
  if (n < 2) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
}

export type SpearmanResult =
  | { ok: true; rho: number; n: number }
  | { ok: false; n: number; reason: 'Not enough data' | 'Not enough variation' };

/** Spearman rho with n. n < 3 or a constant series -> not ok (never reported as 0). */
export function spearman(x: readonly number[], y: readonly number[]): SpearmanResult {
  const n = x.length;
  if (n < 3) return { ok: false, n, reason: 'Not enough data' };
  const rho = pearson(rankAverage(x), rankAverage(y));
  if (rho === null) return { ok: false, n, reason: 'Not enough variation' };
  return { ok: true, rho, n };
}

/** Coverage in percent: 100 * valid / expected. */
export function coveragePercent(valid: number, expected: number): number {
  return expected > 0 ? (100 * valid) / expected : 0;
}
