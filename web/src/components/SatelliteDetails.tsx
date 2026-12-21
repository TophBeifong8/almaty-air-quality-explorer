import { pixelSizeKm, TROPOMI_FOOTPRINT_KM, type SatelliteIndex, type SatellitePeriod } from '../data/satellite';

const day = (iso: string) => iso.slice(0, 10);
const lastDay = (isoExclusive: string) => new Date(Date.parse(isoExclusive) - 86_400_000).toISOString().slice(0, 10);

/** Numbers behind the NO₂ picture of one period. */
export function SatelliteDetails({ index, period }: { index: SatelliteIndex; period: SatellitePeriod }) {
  const s = period.study_area;
  return (
    <section className="panel-section" aria-labelledby="no2-title">
      <h2 id="no2-title">Satellite NO₂ · {period.label}</h2>
      <p>
        Mean over the city <b className="mono">{s.area_weighted_mean_umol_m2.toFixed(0)} µmol/m²</b>, {day(period.start_utc)} to{' '}
        {lastDay(period.end_utc_exclusive)} UTC.
      </p>
      <p className="muted small">
        Tropospheric NO₂ column density from Sentinel-5P: the total NO₂ above each pixel, not a surface concentration.
      </p>
      <dl className="facts">
        <dt>Valid observations per pixel</dt>
        <dd>
          {s.obs_count_min} to {s.obs_count_max} (median {s.obs_count_median}) on {period.day_count} days
        </dd>
        <dt>City area with data</dt>
        <dd>{(s.coverage_fraction * 100).toFixed(0)} %</dd>
        <dt>Pixel size</dt>
        <dd>
          Earth Engine L3 grid of {index.grid.pixel_deg}°, approximately {pixelSizeKm(index)} at Almaty’s latitude. This
          is the grid spacing, not the true sensor resolution: the TROPOMI footprint is about {TROPOMI_FOOTPRINT_KM} at
          nadir. Reprojected for display using
          nearest-neighbour; no smoothing or interpolation was applied. Clipped to the city boundary.
        </dd>
        <dt>Composite</dt>
        <dd>Mean of all satellite passes; catalog quality filter only; negative values kept</dd>
        <dt>Source</dt>
        <dd>
          <a href={index.source.links[0]} target="_blank" rel="noreferrer">
            Sentinel-5P OFFL L3 NO₂
          </a>
          , {index.units}
        </dd>
      </dl>
    </section>
  );
}
