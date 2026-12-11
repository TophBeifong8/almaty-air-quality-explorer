/** Types of the files written by the Python pipeline into public/data/. */
import type { ElevationFinding } from './findings';
import type { SatelliteState } from './satellite';

export interface StationProps {
  station_id: string;
  name: string;
  source: string;
  zone: string;
  elevation_m: number;
  qc_status: string;
  winter_median_pm25: number | null;
}

export interface Station extends StationProps {
  lon: number;
  lat: number;
}

export interface HourlyFile {
  schema: string;
  dataset_version: string;
  t0: string;
  step_seconds: number;
  n_hours: number;
  unit: string;
  qc_bits: Record<string, string>;
  station_ids: string[];
  pm25: Record<string, (number | null)[]>;
  qc: Record<string, number[]>;
}

export interface ScenarioReference {
  stations: number;
  flagged_hours: number;
  retained_valid_hours: number;
  spearman_elevation_vs_median: { rho: number; p_value: number; n: number };
  station_ids: string[];
}

export interface QcSummary {
  dataset_version: string;
  default_scenario: string;
  scenarios: Record<string, ScenarioReference>;
}

export interface HillshadeMeta {
  image: string;
  /** shading prepared for multiply-blending over a basemap, faded at the edges */
  overlay_image?: string;
  width: number;
  height: number;
  extent: { xmin: number; ymin: number; xmax: number; ymax: number; spatialReference: { wkid: number } };
  method?: { algorithm?: string; azimuth_deg?: number; altitude_deg?: number };
  source?: { dataset?: string };
}

export interface ManifestSource {
  id: string;
  name: string;
  obtained_via?: string;
  links?: string[];
  license?: string;
  license_status?: string;
}

export interface Manifest {
  dataset_version: string;
  generated_utc: string;
  time: { start_utc: string; end_utc_exclusive: string; hours: number };
  sources?: ManifestSource[];
}

export interface AppData {
  manifest: Manifest;
  stations: Station[];
  boundary: { type: string; features: unknown[] };
  hourly: HourlyFile;
  qc: QcSummary;
  hillshade: HillshadeMeta;
  finding: ElevationFinding | null;
  satellite: SatelliteState;
}
