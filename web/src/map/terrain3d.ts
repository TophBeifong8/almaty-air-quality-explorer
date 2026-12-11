/**
 * Custom elevation layer for SceneView backed by the pipeline's local SRTM grid
 * (terrain/elevation-3857.i16: int16 meters, Web Mercator, row 0 = north, NoData -32768).
 * Each requested tile is sampled bilinearly from the grid at (size + 1)^2 vertices, so the
 * edges of neighboring tiles share identical values. Outside the DEM: NoData (no invented heights).
 */
import BaseElevationLayer from '@arcgis/core/layers/BaseElevationLayer';
import Extent from '@arcgis/core/geometry/Extent';

export interface ElevationGridMeta {
  file: string;
  width: number;
  height: number;
  nodata: number;
  extent: { xmin: number; ymin: number; xmax: number; ymax: number };
  control_points: { max_abs_diff_m: number };
}

export interface ElevationGrid {
  meta: ElevationGridMeta;
  values: Int16Array;
}

export async function loadElevationGrid(baseUrl: string): Promise<ElevationGrid> {
  const metaRes = await fetch(`${baseUrl}terrain/elevation-3857.json`);
  if (!metaRes.ok) throw new Error(`elevation metadata: HTTP ${metaRes.status}`);
  const meta = (await metaRes.json()) as ElevationGridMeta;
  const binRes = await fetch(`${baseUrl}terrain/${meta.file}`);
  if (!binRes.ok) throw new Error(`elevation grid: HTTP ${binRes.status}`);
  const buf = await binRes.arrayBuffer();
  if (buf.byteLength !== meta.width * meta.height * 2) throw new Error('elevation grid has an unexpected size');
  // int16 little-endian; every browser that runs WebGL here is little-endian, checked anyway
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('big-endian platform not supported');
  return { meta, values: new Int16Array(buf) };
}

/** Bilinear sample at a Web Mercator point; NaN outside the grid or next to NoData. */
export function sampleGrid(grid: ElevationGrid, x: number, y: number): number {
  const { width: w, height: h, extent: e, nodata } = grid.meta;
  // pixel-center coordinates
  const fx = ((x - e.xmin) / (e.xmax - e.xmin)) * w - 0.5;
  const fy = ((e.ymax - y) / (e.ymax - e.ymin)) * h - 0.5;
  if (fx < 0 || fy < 0 || fx > w - 1 || fy > h - 1) return Number.NaN;
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(c0 + 1, w - 1);
  const r1 = Math.min(r0 + 1, h - 1);
  const v = grid.values;
  const a = v[r0 * w + c0];
  const b = v[r0 * w + c1];
  const c = v[r1 * w + c0];
  const d = v[r1 * w + c1];
  if (a === nodata || b === nodata || c === nodata || d === nodata) return Number.NaN;
  const tx = fx - c0;
  const ty = fy - r0;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export const NO_DATA = -32768;

export function createLocalElevationLayer(grid: ElevationGrid): BaseElevationLayer {
  const e = grid.meta.extent;
  const Layer = (BaseElevationLayer as unknown as { createSubclass: (p: object) => new (o: object) => BaseElevationLayer }).createSubclass({
    fetchTile(this: BaseElevationLayer, level: number, row: number, col: number, options?: { signal?: AbortSignal }) {
      if (options?.signal?.aborted) return Promise.reject(new DOMException('Tile request aborted', 'AbortError'));
      const [xmin, ymin, xmax, ymax] = this.getTileBounds(level, row, col);
      const size = this.tileInfo.size[0];
      const n = size + 1;
      const values = new Float32Array(n * n);
      const dx = (xmax - xmin) / size;
      const dy = (ymax - ymin) / size;
      for (let r = 0; r < n; r++) {
        const y = ymax - r * dy; // row 0 = north
        for (let c = 0; c < n; c++) {
          const z = sampleGrid(grid, xmin + c * dx, y);
          values[r * n + c] = Number.isNaN(z) ? NO_DATA : z;
        }
      }
      return Promise.resolve({ values, width: n, height: n, noDataValue: NO_DATA });
    },
  });
  return new Layer({
    title: 'SRTM GL1 (local)',
    fullExtent: new Extent({ ...e, spatialReference: { wkid: 3857 } }),
  });
}
