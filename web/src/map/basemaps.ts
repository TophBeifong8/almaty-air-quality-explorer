/**
 * Background options for the map. "Relief only" uses nothing but our own SRTM hillshade and
 * always works. The ArcGIS basemaps need an API key in web/.env (see .env.example); without it
 * they are not offered at all.
 */
export const ARCGIS_API_KEY: string = (import.meta.env.VITE_ARCGIS_API_KEY ?? '').trim();

export interface BasemapOption {
  id: string;
  label: string;
  /** ArcGIS basemap style, or null for the local hillshade only */
  style: string | null;
  /** strength of our shading over this basemap (topographic already has relief, imagery shows it) */
  shading: number;
  /** city outline and its halo, chosen to stay visible on this background */
  boundaryColor: number[];
  boundaryHalo: number[];
  /** veil over the area outside the city */
  outsideMask: number[];
}

const DARK_LINE = [23, 33, 46, 1];
const LIGHT_HALO = [255, 255, 255, 0.75];
const LIGHT_VEIL = [255, 255, 255, 0.55];

export const LOCAL_BASEMAP: BasemapOption = {
  id: 'local',
  label: 'Relief only',
  style: null,
  shading: 0.6,
  boundaryColor: DARK_LINE,
  boundaryHalo: LIGHT_HALO,
  outsideMask: [0, 0, 0, 0],
};

const ARCGIS_BASEMAPS: BasemapOption[] = [
  {
    id: 'light-gray',
    label: 'Light gray',
    style: 'arcgis/light-gray',
    shading: 0.7,
    boundaryColor: DARK_LINE,
    boundaryHalo: LIGHT_HALO,
    outsideMask: LIGHT_VEIL,
  },
  {
    id: 'topographic',
    label: 'Topographic',
    style: 'arcgis/topographic',
    shading: 0.35,
    boundaryColor: DARK_LINE,
    boundaryHalo: LIGHT_HALO,
    outsideMask: LIGHT_VEIL,
  },
  {
    id: 'imagery',
    label: 'Imagery',
    style: 'arcgis/imagery',
    shading: 0.25,
    boundaryColor: [255, 255, 255, 1],
    boundaryHalo: [0, 0, 0, 0.55],
    outsideMask: [12, 18, 26, 0.5],
  },
];

export const BASEMAPS: BasemapOption[] = ARCGIS_API_KEY ? [LOCAL_BASEMAP, ...ARCGIS_BASEMAPS] : [LOCAL_BASEMAP];

export const DEFAULT_BASEMAP_ID = ARCGIS_API_KEY ? 'imagery' : 'local';

export function basemapById(id: string): BasemapOption {
  return BASEMAPS.find((b) => b.id === id) ?? LOCAL_BASEMAP;
}
