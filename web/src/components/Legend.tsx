import { NO_DATA_COLOR, PM_RAMP_MAX, pmGradient } from '../lib/classes';
import { COVERAGE_LABEL } from '../lib/aggregate';

export function Legend({ showNoTerrain }: { showNoTerrain: boolean }) {
  return (
    <div className="legend-body">
      <p className="legend-title">
        <span>
          Median PM₂.₅, <span className="unit">µg/m³</span>
        </span>
      </p>
      <div className="legend-ramp" style={{ background: pmGradient() }} aria-hidden="true" />
      <div className="legend-ramp-labels">
        <span>0</span>
        <span>25</span>
        <span>50</span>
        <span>{PM_RAMP_MAX}+</span>
      </div>
      <ul className="legend-extra">
        <li>
          <span className="swatch swatch-nodata" style={{ borderColor: NO_DATA_COLOR }} aria-hidden="true" />
          Under {COVERAGE_LABEL} valid hours
        </li>
        <li>
          <span className="swatch swatch-selected" aria-hidden="true" />
          Selected station
        </li>
        {showNoTerrain && (
          <li>
            <span className="swatch swatch-hatch" aria-hidden="true" />
            No terrain data
          </li>
        )}
      </ul>
    </div>
  );
}
