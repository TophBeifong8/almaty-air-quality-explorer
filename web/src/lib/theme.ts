/**
 * The accent color lives in index.css (--accent), so the selected station looks the same on the
 * map, in the charts and in the legend.
 */
const FALLBACK_ACCENT = '#1f4e79';

export function accentHex(): string {
  if (typeof document === 'undefined') return FALLBACK_ACCENT;
  const value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : FALLBACK_ACCENT;
}

export function accentRgba(): [number, number, number, number] {
  const hex = accentHex();
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 1];
}
