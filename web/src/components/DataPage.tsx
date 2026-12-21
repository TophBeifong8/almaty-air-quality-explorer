import type { ReactNode } from 'react';
import type { AppData } from '../data/types';
import { COVERAGE_LABEL } from '../lib/aggregate';
import { ciText, formatPercent } from '../data/findings';
import { pixelSizeKm, TROPOMI_FOOTPRINT_KM } from '../data/satellite';
import { webMercatorToLat } from '../map/geo';
import { AUTHOR } from '../about';
import { PageFooter } from './PageFooter';

const day = (iso: string) => iso.slice(0, 10);
const lastDay = (isoExclusive: string) => new Date(Date.parse(isoExclusive) - 86_400_000).toISOString().slice(0, 10);

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/** Sources, method and limitations. */
export function DataPage({ data }: { data: AppData }) {
  const sat = data.satellite.kind === 'ready' ? data.satellite.index : null;
  const finding = data.finding;
  const hs = data.hillshade;
  const terrainSouth = webMercatorToLat(hs.extent.ymin).toFixed(2);
  const time = data.manifest.time;
  const firstDay = day(time.start_utc);
  const endDay = lastDay(time.end_utc_exclusive);

  return (
    <div className="page">
      <article className="paper">
        <p className="kicker">Data and methods</p>
        <div className="paper-main">
          <header>
            <h1>Sources, method and limitations</h1>
            <p className="paper-lede">
              Study period {firstDay} to {endDay} (UTC), {data.stations.length} sensor stations. All figures in the app are computed from
              the outputs of the Python pipeline in this repository.
            </p>
          </header>

          <section className="doc-section">
            <h2>Sources</h2>
            <ul className="source-list">
              <li>
                <span className="source-kind">PM₂.₅ (Clarity sensors, via OpenAQ)</span>
                <Ext href="https://www.kaggle.com/datasets/fichka/almaty-air-quality-history/data">
                  Historical Air Quality Measurements: Almaty, KZ
                </Ext>
                , Kaggle (fichka), MIT license.
              </li>
              <li>
                <span className="source-kind">Terrain</span>
                <Ext href="https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003">NASA SRTM GL1 v3, 30 m</Ext> (NASA LP DAAC), downloaded
                from <Ext href="https://doi.org/10.5069/G9445JDF">OpenTopography</Ext>. Distributed without reuse restrictions.
              </li>
              {sat && (
                <li>
                  <span className="source-kind">Satellite NO₂</span>
                  <Ext href="https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S5P_OFFL_L3_NO2">
                    Sentinel-5P TROPOMI OFFL L3 NO₂
                  </Ext>
                  , Google Earth Engine. Contains modified Copernicus Sentinel data (2024–2025).
                </li>
              )}
              <li>
                <span className="source-kind">City boundary</span>
                <Ext href="https://www.openstreetmap.org/relation/2465058">OpenStreetMap, relation 2465058</Ext>. ©{' '}
                <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</Ext>.
              </li>
              <li>
                <span className="source-kind">Basemaps</span>
                Esri ArcGIS Basemap Styles, credited on the map.
              </li>
              <li>
                <span className="source-kind">Analysis</span>
                Station selection, quality control and statistics: {AUTHOR}, 2026.
              </li>
            </ul>
          </section>

          <section className="doc-section">
            <h2>Method</h2>
            <dl className="method-list">
              <dt>Station selection</dt>
              <dd>
                36 Clarity stations reported data in winter 2024/25 and 34 had at least 1,500 valid hours. Five of them were left out: three
                did not follow the rest of the network (Spearman ρ with the network median below 0.2), one repeated the same value all
                winter, and one (169 School) had frequent implausible spikes. The remaining 29 stations are used everywhere in this app.
              </dd>
              <dt>Ground PM₂.₅</dt>
              <dd>
                Hourly values, {time.hours.toLocaleString('en')} hours. Each station is summarized by the median of its valid hours, and
                counts only with at least {COVERAGE_LABEL} valid hours in the chosen period.
              </dd>
              <dt>Quality control</dt>
              <dd>
                Missing hours and flat runs (the same value repeated for 24 hours or more) are removed. Other rules can be chosen on the map
                under "Remove flat sensor runs".
              </dd>
              <dt>Terrain</dt>
              <dd>
                SRTM GL1 (about 30 m) gives the elevation of each station and the hillshade. The 3D view uses the same grid with no vertical
                exaggeration. The grid ends at {terrainSouth}° N; the southern tip of the city is hatched on the 2D map.
              </dd>
              {finding && (
                <>
                  <dt>Regression</dt>
                  <dd>
                    OLS, one row per station: log(median PM₂.₅) ~ elevation (per 100 m) + distance to the city center (km), with HC3 robust
                    standard errors and 95 % confidence intervals. Distance: {formatPercent(finding.full.distance.percent, 1)} per km (
                    {ciText(finding.full.distance.percentCi, 1)}). The station with the largest Cook’s distance,{' '}
                    {finding.mostInfluentialName}, was left out as a check. Moran’s I of the residuals uses inverse-distance weights and{' '}
                    {finding.moran.permutations.toLocaleString('en')} permutations. Spearman’s ρ on the map is computed in the browser for
                    the chosen period.
                  </dd>
                </>
              )}
              {sat && (
                <>
                  <dt>Satellite NO₂</dt>
                  <dd>
                    {String(sat.method.composite)} The Earth Engine L3 product is gridded at {sat.grid.pixel_deg}° (approximately{' '}
                    {pixelSizeKm(sat)} at Almaty’s latitude). This is the grid spacing, not the true sensor resolution; the
                    underlying TROPOMI measurement footprint is approximately {TROPOMI_FOOTPRINT_KM} at nadir. Reprojected for display using nearest-neighbour, with no smoothing or interpolation. One
                    color scale for every season ({sat.display.range_umol_m2[0]}–{sat.display.range_umol_m2[1]} µmol/m²). Valid observations
                    per pixel:{' '}
                    {sat.periods
                      .map((p) => `${p.label.toLowerCase()} ${p.study_area.obs_count_min}–${p.study_area.obs_count_max}`)
                      .join(', ')}
                    . {sat.caveats.join(' ')}
                  </dd>
                </>
              )}
              <dt>Study area</dt>
              <dd>City boundary from OpenStreetMap. Hillshade and NO₂ rasters are clipped to it; the area outside is dimmed.</dd>
            </dl>
          </section>

          <section className="doc-section">
            <h2>Limitations</h2>
            <ul className="limits">
              <li>
                <b>Confounding.</b> The model controls for distance to the city center only. Elevation is probably linked with factors that
                were not measured here, such as the depth of winter temperature inversions, wind and the location of emission sources. The
                coefficient describes an association and is not a causal estimate.
              </li>
              <li>
                <b>Sensors.</b> Clarity low-cost optical sensors. Relative humidity data were not available in the downloaded dataset, so
                no additional humidity correction was applied in this project. The source file does not document which Clarity
                calibration product was exported, so absolute concentrations are treated as indicative and are not compared with
                air quality standards. Station-to-station differences are used as indicative spatial patterns, but they
                may still be affected by humidity and sensor-specific bias.
              </li>
              {sat && (
                <li>
                  <b>Satellite NO₂.</b> Sentinel-5P measures the tropospheric column density, not the surface concentration, so it is not
                  directly comparable with ground PM₂.₅. Grid cells are approximately {pixelSizeKm(sat)}, but each satellite measurement covers
                  about {TROPOMI_FOOTPRINT_KM}, so the map shows less detail than the grid suggests. Cells on the city boundary include
                  areas outside it.
                </li>
              )}
            </ul>
          </section>

          <section className="doc-section">
            <h2>Software</h2>
            <p>
              ArcGIS Maps SDK for JavaScript (2D map and 3D scene), Calcite icons, React and TypeScript, Chart.js. Python pipeline for
              cleaning, statistics and raster processing; Google Earth Engine for the Sentinel-5P export.
            </p>
          </section>
        </div>
      </article>
      <PageFooter />
    </div>
  );
}
