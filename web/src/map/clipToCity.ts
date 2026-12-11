/**
 * Cuts a georeferenced picture (hillshade, NO₂) to the city boundary, so the map shows data only
 * for the study area and the edge of the picture is the city outline, not a rectangle.
 * Inside the city every pixel stays as delivered: no smoothing, no resampling.
 */

export interface ImageExtent {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

/** Web Mercator rings -> pixel coordinates of a width x height picture covering `extent`. */
export function ringsToPixels(rings: number[][][], extent: ImageExtent, width: number, height: number): number[][][] {
  const sx = width / (extent.xmax - extent.xmin);
  const sy = height / (extent.ymax - extent.ymin);
  return rings.map((ring) => ring.map(([x, y]) => [(x - extent.xmin) * sx, (extent.ymax - y) * sy]));
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

const cache = new Map<string, Promise<HTMLCanvasElement>>();

/**
 * `scale` enlarges the picture first, without smoothing, so a coarse grid keeps its square cells
 * while the cut along the boundary is still smooth.
 */
export function clippedImage(url: string, extent: ImageExtent, rings: number[][][], scale = 1): Promise<HTMLCanvasElement> {
  const key = `${url}|${scale}`;
  let result = cache.get(key);
  if (!result) {
    result = loadImage(url).then((img) => clip(img, extent, rings, scale));
    result.catch(() => cache.delete(key));
    cache.set(key, result);
  }
  return result;
}

function clip(img: HTMLImageElement, extent: ImageExtent, rings: number[][][], scale: number): HTMLCanvasElement {
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, width, height);

  // keep only what lies under the city polygon
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  for (const ring of ringsToPixels(rings, extent, width, height)) {
    ring.forEach(([x, y], k) => (k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
  }
  ctx.fill('evenodd');
  return canvas;
}
