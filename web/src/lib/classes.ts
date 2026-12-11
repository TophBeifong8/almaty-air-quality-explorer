/**
 * Station color: a continuous ramp over the median PM2.5, light at clean stations and dark red
 * at the most polluted ones. Values above the last stop take its color. It is a display scale,
 * not an AQI category.
 */
export const PM_STOPS: readonly { value: number; color: string }[] = [
  { value: 0, color: '#f3eee6' },
  { value: 15, color: '#f6c9a8' },
  { value: 35, color: '#e8826a' },
  { value: 55, color: '#b8353f' },
  { value: 75, color: '#5e0d24' },
];

export const PM_RAMP_MAX = PM_STOPS[PM_STOPS.length - 1].value;

export const NO_DATA_COLOR = '#c8c8c8';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

export function pmColor(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return NO_DATA_COLOR;
  if (value >= PM_RAMP_MAX) return PM_STOPS[PM_STOPS.length - 1].color;
  let i = 0;
  while (value > PM_STOPS[i + 1].value) i++;
  const a = PM_STOPS[i];
  const b = PM_STOPS[i + 1];
  const t = (value - a.value) / (b.value - a.value);
  const ca = rgb(a.color);
  const cb = rgb(b.color);
  return hex(ca.map((v, k) => v + (cb[k] - v) * t));
}

/** CSS gradient of the ramp, for legends. */
export function pmGradient(): string {
  return `linear-gradient(90deg, ${PM_STOPS.map((s) => `${s.color} ${(s.value / PM_RAMP_MAX) * 100}%`).join(', ')})`;
}
