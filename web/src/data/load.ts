/** Loads and validates the pipeline's files from public/data/. */
import type { AppData, HillshadeMeta, HourlyFile, Manifest, QcSummary, Station } from './types';
import { DataError } from './errors';
import { parseFinding, type ElevationFinding } from './findings';
import { parseSatelliteIndex, type SatelliteState } from './satellite';

export { DataError };

const base = `${import.meta.env?.BASE_URL ?? '/'}data/`;

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base + path, { signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new DataError(`Network error while loading ${path}.`);
  }
  if (!res.ok) throw new DataError(`Could not load ${path} (HTTP ${res.status}).`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new DataError(`${path} is not valid JSON.`);
  }
}

interface RawFeature {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Record<string, unknown>;
}

/** stations.geojson -> typed stations. Coordinates are [lon, lat] (EPSG:4326). */
export function parseStations(fc: { features?: RawFeature[] }): Station[] {
  if (!Array.isArray(fc.features)) throw new DataError('stations.geojson has no features.');
  return fc.features.map((f, k) => {
    const p = f.properties ?? {};
    const c = f.geometry?.coordinates;
    const ok =
      f.geometry?.type === 'Point' &&
      Array.isArray(c) &&
      typeof c[0] === 'number' &&
      typeof c[1] === 'number' &&
      c[0] >= -180 && c[0] <= 180 && c[1] >= -90 && c[1] <= 90 &&
      typeof p.station_id === 'string' &&
      typeof p.elevation_m === 'number';
    if (!ok) throw new DataError(`stations.geojson: feature ${k} is invalid.`);
    return {
      station_id: p.station_id as string,
      name: String(p.name ?? p.station_id),
      source: String(p.source ?? ''),
      zone: String(p.zone ?? ''),
      elevation_m: p.elevation_m as number,
      qc_status: String(p.qc_status ?? ''),
      winter_median_pm25: typeof p.winter_median_pm25 === 'number' ? p.winter_median_pm25 : null,
      lon: c[0] as number,
      lat: c[1] as number,
    };
  });
}

function checkHourly(h: HourlyFile, stations: Station[]): void {
  if (h.schema !== 'pm25-hourly/v1') throw new DataError(`Unexpected hourly schema "${h.schema}".`);
  if (h.step_seconds !== 3600) throw new DataError('hourly.json must have a 3600 s step.');
  if (!h.t0.endsWith('T00:00:00Z')) throw new DataError('hourly.json t0 must be a UTC midnight.');
  for (const s of stations) {
    const v = h.pm25[s.station_id];
    const q = h.qc[s.station_id];
    if (!v || !q || v.length !== h.n_hours || q.length !== h.n_hours) {
      throw new DataError(`hourly.json has no complete series for station ${s.station_id}.`);
    }
  }
}

/** Optional: older data folders have no findings file, and the app works without it. */
export async function loadFinding(signal?: AbortSignal): Promise<ElevationFinding | null> {
  try {
    return parseFinding(await fetchJson<Record<string, unknown>>('findings/elevation-regression.json', signal));
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    console.warn((e as Error).message);
    return null;
  }
}

/** Optional as well: the NO₂ layer needs the Earth Engine exports, processed by pipeline/satellite.py. */
export async function loadSatellite(signal?: AbortSignal): Promise<SatelliteState> {
  const notPrepared: SatelliteState = {
    kind: 'unavailable',
    reason: 'Satellite NO₂ is not prepared yet: run python -m pipeline.satellite.',
  };
  try {
    const res = await fetch(`${base}satellite/index.json`, { signal });
    // the dev server answers a missing file with index.html, so check the type as well
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return notPrepared;
    return { kind: 'ready', index: parseSatelliteIndex(await res.json()) };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return { kind: 'unavailable', reason: e instanceof DataError ? e.message : 'satellite/index.json could not be read.' };
  }
}

export async function loadAppData(signal?: AbortSignal): Promise<AppData> {
  const [manifest, stationsRaw, boundary, hourly, qc, hillshade, finding, satellite] = await Promise.all([
    fetchJson<Manifest>('manifest.json', signal),
    fetchJson<{ features?: RawFeature[] }>('stations.geojson', signal),
    fetchJson<AppData['boundary']>('boundary.geojson', signal),
    fetchJson<HourlyFile>('pm25/hourly.json', signal),
    fetchJson<QcSummary>('pm25/qc-summary.json', signal),
    fetchJson<HillshadeMeta>('terrain/metadata.json', signal),
    loadFinding(signal),
    loadSatellite(signal),
  ]);
  const stations = parseStations(stationsRaw);
  checkHourly(hourly, stations);
  if (hourly.dataset_version !== manifest.dataset_version) {
    throw new DataError('hourly.json and manifest.json come from different dataset versions.');
  }
  return { manifest, stations, boundary, hourly, qc, hillshade, finding, satellite };
}
