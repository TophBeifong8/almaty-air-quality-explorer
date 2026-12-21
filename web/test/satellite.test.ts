import { describe, expect, it } from 'vitest';
import { cssGradient, parseSatelliteIndex, periodById, pixelSizeKm } from '../src/data/satellite';
import { DataError } from '../src/data/errors';

// Structure only; the numbers are made up for the test and are not satellite data.
function index(overrides: Record<string, unknown> = {}) {
  return {
    status: 'ok',
    units: 'mol/m^2',
    band: 'tropospheric_NO2_column_number_density',
    display: {
      extent: { xmin: 0, ymin: 0, xmax: 10, ymax: 10 },
      range_umol_m2: [10, 100],
      palette: ['#000004', '#fcfdbf'],
      coverage_palette: ['#deebf7', '#08519c'],
      coverage_range: [1, 50],
    },
    grid: { pixel_deg: 0.01, approx_pixel_m: 1113.2, bounds_lonlat: { west: 76.68, south: 42.98, east: 77.22, north: 43.46 } },
    periods: [
      { id: 'winter_x', label: 'Winter', study_area: { area_weighted_mean_umol_m2: 50, coverage_fraction: 1 } },
      { id: 'summer_x', label: 'Summer', study_area: { area_weighted_mean_umol_m2: 20, coverage_fraction: 0.9 } },
    ],
    source: { name: 's', links: ['https://example.org'], attribution: 'a' },
    ...overrides,
  };
}

describe('parseSatelliteIndex', () => {
  it('accepts a complete index and finds periods by id', () => {
    const parsed = parseSatelliteIndex(index());
    expect(parsed.caveats).toEqual([]);
    expect(periodById(parsed, 'summer_x')?.label).toBe('Summer');
    expect(periodById(parsed, null)).toBeNull();
    expect(pixelSizeKm(parsed)).toBe('0.8 × 1.1 km');
    expect(pixelSizeKm({ ...parsed, grid: { pixel_deg: 0.01, approx_pixel_m: 1113.2 } })).toBe('1.1 km');
  });

  it('needs the grid description for the pixel size', () => {
    expect(() => parseSatelliteIndex(index({ grid: undefined }))).toThrow(/grid/);
  });

  it('rejects an index that is not ready or in other units', () => {
    expect(() => parseSatelliteIndex(index({ status: 'missing_exports' }))).toThrow(DataError);
    expect(() => parseSatelliteIndex(index({ units: 'umol/m^2' }))).toThrow(/units/);
  });

  it('rejects a broken extent, color range or palette', () => {
    const d = index().display;
    expect(() => parseSatelliteIndex(index({ display: { ...d, extent: { xmin: 5, ymin: 0, xmax: 1, ymax: 10 } } }))).toThrow(/extent/);
    expect(() => parseSatelliteIndex(index({ display: { ...d, range_umol_m2: [100, 10] } }))).toThrow(/range/);
    expect(() => parseSatelliteIndex(index({ display: { ...d, palette: ['red', 'blue'] } }))).toThrow(/palette/);
  });

  it('rejects unsafe or duplicate period ids, since they become file paths', () => {
    const p = index().periods[0];
    expect(() => parseSatelliteIndex(index({ periods: [{ ...p, id: '../x' }] }))).toThrow(/period id/);
    expect(() => parseSatelliteIndex(index({ periods: [p, p] }))).toThrow(/period id/);
    expect(() => parseSatelliteIndex(index({ periods: [] }))).toThrow(/no periods/);
  });

  it('builds the legend gradient from the palette', () => {
    expect(cssGradient(['#000000', '#ffffff'])).toBe('linear-gradient(to right, #000000, #ffffff)');
  });
});
