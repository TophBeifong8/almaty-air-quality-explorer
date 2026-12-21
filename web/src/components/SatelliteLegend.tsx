import { cssGradient, pixelSizeKm, TROPOMI_FOOTPRINT_KM, type SatelliteIndex } from '../data/satellite';

const fmt = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 0 });

/** Legend for the NO₂ picture or its observation count; replaces the PM₂.₅ legend while NO₂ is on. */
export function SatelliteLegend({ index, coverage }: { index: SatelliteIndex; coverage: boolean }) {
  const d = index.display;
  const [lo, hi] = coverage ? d.coverage_range : d.range_umol_m2;
  return (
    <div className="legend-body">
      <h3>
        {coverage ? (
          'Valid observations per pixel'
        ) : (
          <>
            NO₂ tropospheric column <span className="unit">µmol/m²</span>
          </>
        )}
      </h3>
      <div className="legend-ramp" style={{ background: cssGradient(coverage ? d.coverage_palette : d.palette) }} aria-hidden="true" />
      <div className="legend-ramp-labels">
        <span>{coverage ? fmt(lo) : `≤ ${fmt(lo)}`}</span>
        <span>{coverage ? fmt(hi) : `≥ ${fmt(hi)}`}</span>
      </div>
      <ul className="legend-extra">
        {coverage && (
          <li>
            <span className="swatch" style={{ background: 'rgba(160,160,160,0.63)' }} aria-hidden="true" />
            No observation
          </li>
        )}
        <li>
          <span className="swatch swatch-station" aria-hidden="true" />
          PM₂.₅ station (location only)
        </li>
      </ul>
      <p className="legend-note">
        Same scale for both seasons. Clipped to the city boundary. Grid cells approximately {pixelSizeKm(index)}; the
        satellite footprint is coarser, about {TROPOMI_FOOTPRINT_KM}.
      </p>
    </div>
  );
}
