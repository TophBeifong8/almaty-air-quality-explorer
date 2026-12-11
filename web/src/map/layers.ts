/**
 * The operational layers shared by the 2D map and the 3D scene: hillshade, NO₂, city boundary,
 * the dimmed area outside the city, the "no terrain data" strip and the station symbols.
 */
import Graphic from '@arcgis/core/Graphic';
import Extent from '@arcgis/core/geometry/Extent';
import Polygon from '@arcgis/core/geometry/Polygon';
import { differenceExecute } from '@arcgis/core/geometry/operators/differenceOperator';
import { simplifyExecute } from '@arcgis/core/geometry/operators/simplifyOperator';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import MediaLayer from '@arcgis/core/layers/MediaLayer';
import ImageElement from '@arcgis/core/layers/support/ImageElement';
import ExtentAndRotationGeoreference from '@arcgis/core/layers/support/ExtentAndRotationGeoreference';
import type { HillshadeMeta, Station } from '../data/types';
import type { SatelliteIndex } from '../data/satellite';
import type { PeriodResult } from '../lib/aggregate';
import { pmColor, NO_DATA_COLOR } from '../lib/classes';
import { accentRgba } from '../lib/theme';

export const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`;

const WEB_MERCATOR = { wkid: 3857 };

const OUTLINE_COLOR = [38, 50, 72, 1];

type Rings = number[][][];

/** Bounding box of the city rings, in Web Mercator. */
export function ringsExtent(rings: Rings): Extent {
  const xs = rings.flatMap((r) => r.map((p) => p[0]));
  const ys = rings.flatMap((r) => r.map((p) => p[1]));
  return new Extent({
    xmin: Math.min(...xs),
    ymin: Math.min(...ys),
    xmax: Math.max(...xs),
    ymax: Math.max(...ys),
    spatialReference: WEB_MERCATOR,
  });
}

/** The city as one polygon with correct ring order (GeoJSON and ArcGIS wind rings differently). */
function cityPolygon(rings: Rings): Polygon {
  return simplifyExecute(new Polygon({ rings, spatialReference: WEB_MERCATOR })) as Polygon;
}

const extentPolygon = (e: Extent) => Polygon.fromExtent(e);

export function terrainExtent(meta: HillshadeMeta): Extent {
  const e = meta.extent;
  return new Extent({ xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax, spatialReference: WEB_MERCATOR });
}

function imageLayer(title: string, copyright: string, image: HTMLCanvasElement, extent: Extent, opacity = 1) {
  return new MediaLayer({
    title,
    copyright,
    opacity,
    source: [new ImageElement({ image, georeference: new ExtentAndRotationGeoreference({ extent }) })],
  });
}

/**
 * `image` is the plain hillshade (used as the background on its own) or the overlay version,
 * which is white on flat ground, for blending over a basemap. Both arrive already cut to the city.
 */
export function createHillshadeLayer(meta: HillshadeMeta, image: HTMLCanvasElement): MediaLayer {
  return imageLayer('Hillshade (SRTM)', 'NASA SRTM GL1, distributed by OpenTopography', image, terrainExtent(meta));
}

export function satelliteExtent(index: SatelliteIndex): Extent {
  const e = index.display.extent;
  return new Extent({ xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax, spatialReference: WEB_MERCATOR });
}

/** The prepared NO₂ picture (or its observation-count picture) for one period, cut to the city. */
export function createSatelliteLayer(index: SatelliteIndex, coverage: boolean, image: HTMLCanvasElement): MediaLayer {
  const title = coverage ? 'NO₂ observation count' : 'NO₂ tropospheric column';
  return imageLayer(title, index.source.attribution, image, satelliteExtent(index), 0.85);
}

/**
 * City outline: a solid line with a soft halo of the opposite tone, so it reads on light
 * basemaps, on imagery and on top of the dark end of the NO₂ ramp alike.
 */
export function boundaryRenderer(line: number[], halo: number[], is3d: boolean) {
  if (is3d) {
    return {
      type: 'simple' as const,
      symbol: { type: 'simple-fill' as const, color: [0, 0, 0, 0], outline: { color: line, width: 2.2 } },
    };
  }
  const rgba = (c: number[]) => [c[0], c[1], c[2], Math.round((c[3] ?? 1) * 255)];
  return {
    type: 'simple' as const,
    symbol: {
      type: 'cim' as const,
      data: {
        type: 'CIMSymbolReference',
        symbol: {
          type: 'CIMPolygonSymbol',
          symbolLayers: [
            { type: 'CIMSolidStroke', enable: true, width: 1.6, color: rgba(line), capStyle: 'Round', joinStyle: 'Round' },
            { type: 'CIMSolidStroke', enable: true, width: 4.5, color: rgba(halo), capStyle: 'Round', joinStyle: 'Round' },
          ],
        },
      },
    },
  };
}

export function createBoundaryLayer(is3d: boolean): GeoJSONLayer {
  return new GeoJSONLayer({
    title: 'City boundary',
    url: dataUrl('boundary.geojson'),
    copyright: '© OpenStreetMap contributors',
    elevationInfo: is3d ? { mode: 'on-the-ground' } : undefined,
    renderer: boundaryRenderer(OUTLINE_COLOR, [255, 255, 255, 0.7], is3d) as never,
  });
}

/**
 * A veil over everything outside the city, so the study area stands out while the basemap
 * around it still gives context. Its color is set per basemap (see basemaps.ts).
 */
export function createOutsideMask(rings: Rings): GraphicsLayer {
  const far = ringsExtent(rings).expand(12);
  const outside = differenceExecute(extentPolygon(far), cityPolygon(rings));
  const layer = new GraphicsLayer({ title: 'Outside the city', listMode: 'hide' });
  if (outside) layer.add(new Graphic({ geometry: outside }));
  return layer;
}

export function setMaskColor(layer: GraphicsLayer, color: number[]) {
  layer.graphics.forEach((g) => {
    g.symbol = { type: 'simple-fill', color, outline: { width: 0 } } as never;
  });
}

/**
 * Hatched part of the city that the terrain grid does not cover. The SRTM tile stops at
 * 43.05° N, while the southern tip of the city reaches 43.03° N, so the map says so openly.
 */
export function createNoTerrainLayer(terrain: Extent, rings: Rings): GraphicsLayer {
  const layer = new GraphicsLayer({ title: 'Outside terrain data', listMode: 'hide' });
  const missing = differenceExecute(cityPolygon(rings), extentPolygon(terrain));
  if (missing && (missing as Polygon).rings?.length) {
    layer.add(
      new Graphic({
        geometry: missing,
        symbol: {
          type: 'simple-fill',
          style: 'backward-diagonal',
          color: [120, 116, 106, 0.45],
          outline: { width: 0 },
        },
      }),
    );
  }
  return layer;
}

// Over the NO₂ layer stations are plain locations, so two color scales never mix.
const NEUTRAL = { included: true, fill: [255, 255, 255, 0.95] };

function stationColor(st: Station, result: PeriodResult | null, neutral: boolean) {
  if (neutral) return NEUTRAL;
  const agg = result?.byStation.get(st.station_id);
  return agg?.included ? { included: true, fill: pmColor(agg.median) } : { included: false, fill: NO_DATA_COLOR };
}

function marker2d(st: Station, result: PeriodResult | null, selected: boolean, neutral: boolean) {
  const { included, fill } = stationColor(st, result, neutral);
  return {
    type: 'simple-marker' as const,
    style: 'circle' as const,
    size: selected ? 17 : 13,
    color: included ? fill : [255, 255, 255, 0.7],
    outline: selected
      ? { color: accentRgba(), width: 3 }
      : included
        ? { color: [40, 40, 40, 0.9], width: 1 }
        : { color: [110, 110, 110, 1], width: 1.5, style: 'dash' as const },
  };
}

// In 3D the dots float a little above the ground on a thin line, so hills do not hide them.
function marker3d(st: Station, result: PeriodResult | null, selected: boolean, neutral: boolean) {
  const { included, fill } = stationColor(st, result, neutral);
  return {
    type: 'point-3d' as const,
    symbolLayers: [
      {
        type: 'icon' as const,
        size: selected ? 17 : 12,
        resource: { primitive: 'circle' as const },
        material: { color: included ? fill : [255, 255, 255, 0.85] },
        outline: { color: selected ? accentRgba() : [40, 40, 40, 1], size: selected ? 3 : 1 },
      },
    ],
    verticalOffset: { screenLength: 28, maxWorldLength: 900, minWorldLength: 40 },
    callout: { type: 'line' as const, size: 1, color: [40, 40, 40, 0.7] },
  };
}

export function stationGraphics(
  stations: Station[],
  result: PeriodResult | null,
  selectedId: string | null,
  is3d: boolean,
  neutral = false,
): Graphic[] {
  // the selected station goes last so it is drawn on top
  const ordered = [...stations].sort((a, b) => Number(a.station_id === selectedId) - Number(b.station_id === selectedId));
  return ordered.map((st) => {
    const selected = st.station_id === selectedId;
    return new Graphic({
      geometry: { type: 'point', longitude: st.lon, latitude: st.lat },
      attributes: { station_id: st.station_id },
      symbol: is3d ? marker3d(st, result, selected, neutral) : marker2d(st, result, selected, neutral),
    });
  });
}
