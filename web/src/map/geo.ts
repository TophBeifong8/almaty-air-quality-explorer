/** Small coordinate helpers that do not need the ArcGIS SDK (and so run in the unit tests). */

const EARTH_RADIUS = 6378137;

export function lonLatToWebMercator(lon: number, lat: number): [number, number] {
  const x = (lon * Math.PI * EARTH_RADIUS) / 180;
  const y = EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [x, y];
}

export function webMercatorToLat(y: number): number {
  return ((2 * Math.atan(Math.exp(y / EARTH_RADIUS)) - Math.PI / 2) * 180) / Math.PI;
}

interface PolygonFeature {
  geometry?: { type?: string; coordinates?: unknown };
}

/** All rings of the (Multi)Polygon features of a GeoJSON collection, in Web Mercator. */
export function boundaryRings(fc: { features: unknown[] }): number[][][] {
  const rings: number[][][] = [];
  for (const f of fc.features as PolygonFeature[]) {
    const g = f.geometry;
    const polygons = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? (g.coordinates as unknown[]) : [];
    for (const polygon of polygons as number[][][][]) {
      for (const ring of polygon) rings.push(ring.map(([lon, lat]) => lonLatToWebMercator(lon, lat)));
    }
  }
  return rings;
}
