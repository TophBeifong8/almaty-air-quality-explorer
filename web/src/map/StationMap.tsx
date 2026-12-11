/**
 * The map panel. In 2D it is an <arcgis-map>, in 3D an <arcgis-scene> with our own SRTM ground.
 * Both get the same layers and the same station symbols; switching only swaps the view, so the
 * dates, QC scenario and selected station stay as they are (that state lives in App).
 */
import { useEffect, useRef, useState } from 'react';
import '@arcgis/map-components/components/arcgis-map';
import '@arcgis/map-components/components/arcgis-zoom';
import '@arcgis/map-components/components/arcgis-scale-bar';
import EsriMap from '@arcgis/core/Map';
import Basemap from '@arcgis/core/Basemap';
import Ground from '@arcgis/core/Ground';
import Multipoint from '@arcgis/core/geometry/Multipoint';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import type GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import type MediaLayer from '@arcgis/core/layers/MediaLayer';
import type MapView from '@arcgis/core/views/MapView';
import type SceneView from '@arcgis/core/views/SceneView';
import type { HillshadeMeta, Station } from '../data/types';
import type { SatelliteIndex } from '../data/satellite';
import { COVERAGE_LABEL, type PeriodResult } from '../lib/aggregate';
import { basemapById } from './basemaps';
import {
  boundaryRenderer,
  createBoundaryLayer,
  createHillshadeLayer,
  createNoTerrainLayer,
  createOutsideMask,
  createSatelliteLayer,
  dataUrl,
  ringsExtent,
  satelliteExtent,
  setMaskColor,
  stationGraphics,
  terrainExtent,
} from './layers';
import { clippedImage } from './clipToCity';
import { boundaryRings, webMercatorToLat } from './geo';
import { createLocalElevationLayer, loadElevationGrid, type ElevationGrid } from './terrain3d';

export type ViewMode = '2d' | '3d';

export interface LayerVisibility {
  hillshade: boolean;
  boundary: boolean;
}

/** Which NO₂ picture to show; null keeps the map on ground PM₂.₅. */
export interface SatelliteView {
  index: SatelliteIndex;
  periodId: string;
  coverage: boolean;
}

interface Props {
  mode: ViewMode;
  basemapId: string;
  stations: Station[];
  boundary: { features: unknown[] };
  hillshade: HillshadeMeta;
  result: PeriodResult | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  layers: LayerVisibility;
  satellite: SatelliteView | null;
  /** room taken by the side panel floating over the right edge of the map, px */
  rightInset: number;
  onError: (message: string) => void;
  /** called when an ArcGIS basemap cannot load (no network, wrong or expired key) */
  onBasemapFailed: () => void;
}

interface Tip {
  x: number;
  y: number;
  /** pin the tip to the left of the pointer near the right edge of the map */
  flip: boolean;
  name: string;
  lines: string[];
}

interface MapLayers {
  hillshade: MediaLayer;
  /** faded, flat-is-white version for blending over an ArcGIS basemap; 2D only */
  shading: MediaLayer | null;
  boundary: GeoJSONLayer;
  outside: GraphicsLayer;
  noTerrain: GraphicsLayer | null;
  stations: GraphicsLayer;
  satellite: MediaLayer | null;
}

// The 3D code and the 5 MB elevation grid are loaded once, the first time someone opens 3D,
// so the 2D map starts faster.
let elevationGrid: Promise<ElevationGrid> | null = null;
const load3dOnce = () =>
  (elevationGrid ??= Promise.all([
    import('@arcgis/map-components/components/arcgis-scene'),
    import('@arcgis/map-components/components/arcgis-compass'),
    import('@arcgis/map-components/components/arcgis-navigation-toggle'),
  ]).then(() => loadElevationGrid(`${import.meta.env.BASE_URL}data/`)));

const WHITE_BACKGROUND = [244, 242, 237, 1];

function webgl2Available(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

/**
 * Without a basemap the plain hillshade is the background. Over an ArcGIS basemap the overlay
 * version is multiplied in instead: it leaves flat ground untouched. Both are cut to the city.
 * In 3D the ground itself shows the relief.
 */
function showHillshade(l: MapLayers, basemapId: string, mode: ViewMode, wanted: boolean) {
  const option = basemapById(basemapId);
  const overBasemap = option.style !== null;
  const shading = l.shading;
  if (mode === '3d') {
    l.hillshade.visible = wanted && !overBasemap;
    l.hillshade.opacity = 0.7;
  } else if (overBasemap && shading) {
    l.hillshade.visible = false;
    shading.visible = wanted;
    shading.blendMode = 'multiply';
    shading.opacity = option.shading;
  } else {
    l.hillshade.visible = wanted;
    l.hillshade.blendMode = overBasemap ? 'multiply' : 'normal';
    l.hillshade.opacity = overBasemap ? 0.45 : option.shading;
    if (shading) shading.visible = false;
  }
  if (l.noTerrain) l.noTerrain.visible = wanted && !overBasemap;
}

export function StationMap(props: Props) {
  const { mode, basemapId, stations, boundary, hillshade, result, selectedId, layers, satellite, rightInset, onError } = props;
  const mapEl = useRef<HTMLArcgisMapElement>(null);
  const sceneEl = useRef<HTMLArcgisSceneElement>(null);
  const mapLayers = useRef<MapLayers | null>(null);
  const [ready, setReady] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [terrainNote, setTerrainNote] = useState<string | null>(null);

  // values the view event handlers need, without recreating the view on every change
  const latest = useRef({ stations, result, onSelect: props.onSelect });
  useEffect(() => {
    latest.current = { stations, result, onSelect: props.onSelect };
  });

  // build the map for the current mode
  useEffect(() => {
    const el: HTMLArcgisMapElement | HTMLArcgisSceneElement | null = mode === '3d' ? sceneEl.current : mapEl.current;
    if (!el) return;
    let canceled = false;
    const handles: { remove: () => void }[] = [];
    setReady(false);
    setTip(null);
    setTerrainNote(null);
    const fail = (message: string) => () => {
      if (!canceled) onError(message);
    };

    const is3d = mode === '3d';
    const terrain = terrainExtent(hillshade);
    const rings = boundaryRings(boundary);
    const city = ringsExtent(rings);
    const clipped = (image: string) => clippedImage(dataUrl(`terrain/${image}`), hillshade.extent, rings);
    const overlayImage = !is3d && hillshade.overlay_image ? hillshade.overlay_image : null;

    // the pictures are cut to the city before any layer is made, so no rectangle flashes up first
    async function buildLayers(): Promise<MapLayers> {
      const [plain, overlay] = await Promise.all([clipped(hillshade.image), overlayImage ? clipped(overlayImage) : null]);
      const built: MapLayers = {
        hillshade: createHillshadeLayer(hillshade, plain),
        shading: overlay ? createHillshadeLayer(hillshade, overlay) : null,
        outside: createOutsideMask(rings),
        boundary: createBoundaryLayer(is3d),
        // in 3D the scene is clipped to the terrain grid, so the strip is only needed in 2D
        noTerrain: is3d ? null : createNoTerrainLayer(terrain, rings),
        stations: new GraphicsLayer({ title: 'Stations', elevationInfo: is3d ? { mode: 'relative-to-ground' } : undefined }),
        satellite: null,
      };
      built.boundary.load().catch(fail('The city boundary could not be loaded.'));
      mapLayers.current = built;
      return built;
    }
    const operational = (l: MapLayers) =>
      [l.outside, l.hillshade, l.shading, l.noTerrain, l.boundary, l.stations].filter((x) => x !== null);

    async function start2d(view: HTMLArcgisMapElement) {
      const built = await buildLayers();
      if (canceled) return;
      view.map = new EsriMap({ layers: operational(built) });
      view.spatialReference = { wkid: 3857 } as never;
      view.background = { color: WHITE_BACKGROUND } as never;
      view.extent = city.clone().expand(1.08);
      view.popupDisabled = true;
      await view.viewOnReady();
      if (canceled) return;
      // keep people near Almaty: no zooming out into empty space, no panning away
      view.constraints = {
        geometry: city.clone().expand(1.6),
        minScale: view.scale * 2,
        maxScale: 4000,
        rotationEnabled: false,
        snapToZoom: false,
      } as never;
      wireEvents(view.view, built);
    }

    async function start3d(scene: HTMLArcgisSceneElement) {
      const [grid, built] = await Promise.all([load3dOnce(), buildLayers()]);
      await customElements.whenDefined('arcgis-scene');
      if (canceled) return;
      const ground = new Ground({ layers: [createLocalElevationLayer(grid)], surfaceColor: [236, 232, 224] });
      scene.viewingMode = 'local';
      scene.spatialReference = { wkid: 3857 } as never;
      scene.clippingArea = terrain;
      scene.environment = {
        atmosphereEnabled: false,
        starsEnabled: false,
        background: { type: 'color', color: WHITE_BACKGROUND },
      } as never;
      scene.popupDisabled = true;
      scene.map = new EsriMap({ ground, layers: operational(built) });
      await scene.viewOnReady();
      if (canceled) return;
      // looking south over the city towards the mountains; set once the view is ready,
      // otherwise the scene frames the whole elevation layer instead
      await scene.view.goTo({ target: city, heading: 180, tilt: 50 }, { animate: false });
      wireEvents(scene.view, built);

      // control check: the 3D ground under each station vs the station elevation from the original DEM
      const points = new Multipoint({ points: stations.map((s) => [s.lon, s.lat]), spatialReference: { wkid: 4326 } });
      const q = await ground.queryElevation(points);
      if (canceled) return;
      const z = (q.geometry as Multipoint).points.map((p) => p[2]);
      const maxDiff = Math.max(...z.map((v, i) => Math.abs(v - stations[i].elevation_m)));
      setTerrainNote(
        `Local SRTM ground, no vertical exaggeration. Ground vs DEM at ${stations.length} stations: max ${maxDiff.toFixed(1)} m. ` +
          `Terrain data ends at ${webMercatorToLat(terrain.ymin).toFixed(2)}° N, so the southern tip of the city is cut off.`,
      );
    }

    function wireEvents(view: MapView | SceneView, built: MapLayers) {
      const hitStation = async (ev: { x: number; y: number }) => {
        const hit = await view.hitTest(ev, { include: [built.stations] });
        const g = hit.results.find((r) => r.type === 'graphic');
        return g && g.type === 'graphic' ? String(g.graphic.attributes.station_id) : null;
      };
      handles.push(
        view.on('click', async (ev) => latest.current.onSelect(await hitStation(ev))),
        view.on('pointer-leave', () => setTip(null)),
      );
      let busy = false;
      handles.push(
        view.on('pointer-move', (ev) => {
          if (busy) return;
          busy = true;
          hitStation(ev)
            .then((id) => {
              if (!id) return setTip(null);
              const st = latest.current.stations.find((s) => s.station_id === id);
              const agg = latest.current.result?.byStation.get(id);
              const lines: string[] = [];
              if (agg?.median != null) lines.push(`Median ${agg.median.toFixed(1)} µg/m³`);
              if (agg) {
                const pct = Math.round(agg.coverage * 100);
                lines.push(`${pct} % valid hours${agg.included ? '' : ` (below ${COVERAGE_LABEL}, not used)`}`);
              }
              if (!lines.length) lines.push('No valid data in this period');
              const flip = ev.x > view.width - 230;
              setTip({ x: ev.x, y: ev.y, flip, name: st?.name ?? id, lines });
            })
            .catch(() => setTip(null))
            .finally(() => (busy = false));
        }),
      );
      setReady(true);
    }

    if (is3d && !webgl2Available()) {
      onError('3D needs WebGL2, which this browser does not offer. The 2D map still works.');
      return;
    }
    const start = is3d ? start3d(el as HTMLArcgisSceneElement) : start2d(el as HTMLArcgisMapElement);
    start.catch(fail(is3d ? 'The 3D view could not start.' : 'The map could not start (WebGL may be unavailable).'));

    return () => {
      canceled = true;
      handles.forEach((h) => h.remove());
    };
    // the view is rebuilt only when the mode changes; data props are fixed for the app's lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // basemap: our hillshade alone, or an ArcGIS basemap with the hillshade blended on top
  useEffect(() => {
    if (!ready) return;
    const el = mode === '3d' ? sceneEl.current : mapEl.current;
    const l = mapLayers.current;
    if (!el?.map || !l) return;
    const style = basemapById(basemapId).style;
    const basemap = style ? new Basemap({ style: { id: style } }) : null;
    el.map.basemap = basemap;
    let stale = false;
    basemap?.load().catch(() => {
      if (stale) return;
      onError('The ArcGIS basemap could not load (check the API key in web/.env). Showing the hillshade only.');
      props.onBasemapFailed();
    });
    showHillshade(l, basemapId, mode, layers.hillshade);
    const option = basemapById(basemapId);
    setMaskColor(l.outside, option.outsideMask);
    l.boundary.renderer = boundaryRenderer(option.boundaryColor, option.boundaryHalo, mode === '3d') as never;
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, basemapId, mode, layers.hillshade]);

  // restyle stations when the period, QC or selection changes
  useEffect(() => {
    const l = mapLayers.current;
    if (!l) return;
    l.stations.removeAll();
    l.stations.addMany(stationGraphics(stations, result, selectedId, mode === '3d', satellite !== null));
  }, [stations, result, selectedId, mode, ready, satellite]);

  // NO₂ picture: drawn above the hillshade and below the boundary and the stations
  const satIndex = satellite?.index;
  const satPeriod = satellite?.periodId;
  const satCoverage = satellite?.coverage;
  useEffect(() => {
    const el = mode === '3d' ? sceneEl.current : mapEl.current;
    const l = mapLayers.current;
    if (!ready || !el?.map || !l) return;
    const map = el.map;
    const drop = () => {
      if (!l.satellite) return;
      map.remove(l.satellite);
      l.satellite.destroy();
      l.satellite = null;
    };
    drop();
    if (!satIndex || !satPeriod) return;
    let stale = false;
    const file = satCoverage ? 'coverage' : 'display';
    // drawn 4x larger without smoothing: the satellite cells stay square, the cut along the boundary stays smooth
    clippedImage(dataUrl(`satellite/${satPeriod}/${file}.png`), satelliteExtent(satIndex), boundaryRings(boundary), 4)
      .then((image) => {
        if (stale) return;
        drop();
        const layer = createSatelliteLayer(satIndex, !!satCoverage, image);
        map.add(layer, map.layers.indexOf(l.noTerrain ?? l.boundary));
        l.satellite = layer;
      })
      .catch(() => onError('The NO₂ image could not be loaded.'));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mode, satIndex, satPeriod, satCoverage]);

  // keep the city centered in the part of the map that the side panel does not cover
  useEffect(() => {
    const el = mode === '3d' ? sceneEl.current : mapEl.current;
    if (!ready || !el?.view) return;
    el.view.padding = { top: 0, left: 0, bottom: 0, right: rightInset };
  }, [ready, mode, rightInset]);

  useEffect(() => {
    const l = mapLayers.current;
    if (!l) return;
    l.boundary.visible = layers.boundary;
  }, [layers, ready]);

  const tipEl = tip && (
    <div className="map-tip" style={tip.flip ? { right: `calc(100% - ${tip.x - 14}px)`, top: tip.y + 14 } : { left: tip.x + 14, top: tip.y + 14 }}>
      <strong>{tip.name}</strong>
      {tip.lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );

  return (
    <div className="map-wrap">
      {mode === '2d' ? (
        <arcgis-map ref={mapEl} className="map" aria-label="Map of PM2.5 stations in Almaty">
          <arcgis-zoom slot="top-left" />
          <arcgis-scale-bar slot="top-right" unit="metric" />
        </arcgis-map>
      ) : (
        <arcgis-scene ref={sceneEl} className="map" aria-label="3D view of Almaty terrain with PM2.5 stations">
          <arcgis-zoom slot="top-left" />
          <arcgis-navigation-toggle slot="top-left" />
          <arcgis-compass slot="top-left" />
        </arcgis-scene>
      )}
      {!ready && (
        <div className="map-loading" role="status">
          {mode === '3d' ? 'Loading 3D terrain…' : 'Loading map…'}
        </div>
      )}
      {terrainNote && <p className="map-note">{terrainNote}</p>}
      {tipEl}
    </div>
  );
}
