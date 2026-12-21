/**
 * Sentinel-5P NO₂: satellite/index.json written by pipeline/satellite.py.
 * The file is optional. Without it the app still works and says why the layer is missing.
 */
import { DataError } from './errors';

export interface SatelliteStudyArea {
  pixels_in_area: number;
  valid_pixels: number;
  coverage_fraction: number;
  area_weighted_mean_umol_m2: number;
  obs_count_min: number;
  obs_count_median: number;
  obs_count_max: number;
  negative_pixels: number;
  pixels_below_outlier_threshold: number;
}

export interface SatellitePeriod {
  id: string;
  label: string;
  start_utc: string;
  end_utc_exclusive: string;
  image_count: number;
  day_count: number;
  study_area: SatelliteStudyArea;
}

export interface SatelliteIndex {
  collection: string;
  band: string;
  units: string;
  quantity: string;
  caveats: string[];
  method: Record<string, string | number>;
  grid: {
    pixel_deg: number;
    approx_pixel_m: number;
    bounds_lonlat?: { west: number; south: number; east: number; north: number };
  };
  display: {
    extent: { xmin: number; ymin: number; xmax: number; ymax: number };
    range_umol_m2: [number, number];
    range_rule?: string;
    palette: string[];
    coverage_palette: string[];
    coverage_range: [number, number];
  };
  periods: SatellitePeriod[];
  source: { name: string; links: string[]; attribution: string };
}

export type SatelliteState = { kind: 'ready'; index: SatelliteIndex } | { kind: 'unavailable'; reason: string };

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isColor = (x: unknown) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);

/** Checks the parts of index.json the map and the panel rely on. */
export function parseSatelliteIndex(raw: Record<string, unknown>): SatelliteIndex {
  const fail = (what: string): never => {
    throw new DataError(`satellite/index.json: ${what}.`);
  };
  if (raw.status !== 'ok') fail(`status is "${String(raw.status)}"`);
  if (raw.units !== 'mol/m^2') fail(`unexpected units "${String(raw.units)}"`);

  const d = raw.display as SatelliteIndex['display'] | undefined;
  const e = d?.extent;
  if (!d || !e || ![e.xmin, e.ymin, e.xmax, e.ymax].every(isNum) || e.xmin >= e.xmax || e.ymin >= e.ymax) {
    fail('display extent is missing or invalid');
  }
  const [lo, hi] = d!.range_umol_m2 ?? [];
  if (!isNum(lo) || !isNum(hi) || lo >= hi) fail('color range is missing or invalid');
  if (!Array.isArray(d!.palette) || d!.palette.length < 2 || !d!.palette.every(isColor)) fail('palette is invalid');
  if (!Array.isArray(d!.coverage_palette) || !d!.coverage_palette.every(isColor)) fail('coverage palette is invalid');

  const g = raw.grid as SatelliteIndex['grid'] | undefined;
  if (!g || !isNum(g.pixel_deg) || !isNum(g.approx_pixel_m)) fail('grid description is missing');

  const periods = raw.periods as SatellitePeriod[] | undefined;
  if (!Array.isArray(periods) || periods.length === 0) fail('no periods');
  const ids = new Set<string>();
  for (const p of periods!) {
    if (typeof p.id !== 'string' || !/^[a-z0-9_]+$/.test(p.id) || ids.has(p.id)) fail(`bad period id "${String(p.id)}"`);
    ids.add(p.id);
    const s = p.study_area;
    if (!s || !isNum(s.area_weighted_mean_umol_m2) || !isNum(s.coverage_fraction)) fail(`period ${p.id} has no study-area summary`);
  }
  return {
    ...(raw as unknown as SatelliteIndex),
    caveats: Array.isArray(raw.caveats) ? (raw.caveats as string[]) : [],
  };
}

export function periodById(index: SatelliteIndex, id: string | null): SatellitePeriod | null {
  return index.periods.find((p) => p.id === id) ?? null;
}

/**
 * TROPOMI ground footprint at nadir since August 2019. The L3 grid is much finer than this,
 * so the grid cell size alone overstates how much detail the NO2 layer has.
 */
export const TROPOMI_FOOTPRINT_KM = '3.5 × 5.5 km';

/**
 * Ground size of one L3 grid cell, west-east by south-north, e.g. "0.8 × 1.1 km".
 * A degree of longitude shrinks with the cosine of latitude, so the cell is narrower than it is tall.
 */
export function pixelSizeKm(index: SatelliteIndex): string {
  const { approx_pixel_m: northSouthM, bounds_lonlat: b } = index.grid;
  const northSouth = (northSouthM / 1000).toFixed(1);
  if (!b) return `${northSouth} km`;
  const midLat = ((b.south + b.north) / 2) * (Math.PI / 180);
  const westEast = ((northSouthM * Math.cos(midLat)) / 1000).toFixed(1);
  return `${westEast} × ${northSouth} km`;
}

/** CSS gradient for the legend bar, matching the linear ramp used for the PNGs. */
export function cssGradient(colors: string[]): string {
  return `linear-gradient(to right, ${colors.join(', ')})`;
}
