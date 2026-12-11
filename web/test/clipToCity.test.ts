import { describe, expect, it } from 'vitest';
import { ringsToPixels } from '../src/map/clipToCity';
import { boundaryRings } from '../src/map/geo';

describe('ringsToPixels', () => {
  const extent = { xmin: 1000, ymin: 2000, xmax: 1400, ymax: 2200 };

  it('puts the north-west corner at 0,0 and the south-east corner at width,height', () => {
    const [ring] = ringsToPixels([[[1000, 2200], [1400, 2000], [1200, 2100]]], extent, 800, 100);
    expect(ring).toEqual([[0, 0], [800, 100], [400, 50]]);
  });
});

describe('boundaryRings', () => {
  it('reads polygons and multipolygons and projects them to Web Mercator', () => {
    const square = [[[0, 0], [1, 0], [1, 1], [0, 0]]];
    const fc = {
      features: [
        { geometry: { type: 'Polygon', coordinates: square } },
        { geometry: { type: 'MultiPolygon', coordinates: [square, square] } },
      ],
    };
    const rings = boundaryRings(fc);
    expect(rings).toHaveLength(3);
    expect(rings[0][1][0]).toBeCloseTo(111319.49, 1); // 1° of longitude at the equator
    expect(rings[0][0][0]).toBe(0);
    expect(rings[0][0][1]).toBeCloseTo(0, 6);
  });
});
