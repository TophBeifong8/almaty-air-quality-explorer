import type { HourlyFile, Station } from '../data/types';
import { COVERAGE_LABEL, type PeriodResult, type Scenario } from '../lib/aggregate';
import { TimeSeriesChart } from './TimeSeriesChart';

interface Props {
  station: Station | null;
  result: PeriodResult;
  hourly: HourlyFile;
  scenario: Scenario;
  onClear: () => void;
}

export function StationDetails({ station, result, hourly, scenario, onClear }: Props) {
  if (!station) {
    return (
      <section className="panel-section" id="station-details">
        <h2>Station</h2>
        <p className="muted">Click a station on the map, in the scatter plot or in the list.</p>
      </section>
    );
  }
  const a = result.byStation.get(station.station_id)!;
  const status = a.included
    ? 'Included'
    : a.validHours === 0
      ? 'No valid data in selected period'
      : `Excluded: below ${COVERAGE_LABEL} coverage (needs ${result.minValidHours} h)`;
  return (
    <section className="panel-section" id="station-details" aria-live="polite">
      <div className="section-head">
        <h2>{station.name}</h2>
        <button type="button" className="link-btn" onClick={onClear} aria-label="Clear selection">
          Clear
        </button>
      </div>
      <dl className="facts">
        <dt>ID</dt>
        <dd>{station.station_id}</dd>
        <dt>Zone</dt>
        <dd>{station.zone}</dd>
        <dt>Elevation</dt>
        <dd>{station.elevation_m.toFixed(0)} m</dd>
        <dt>Median PM₂.₅</dt>
        <dd>{a.median === null ? '—' : `${a.median.toFixed(1)} µg/m³`}</dd>
        <dt>Coverage</dt>
        <dd>
          {(a.coverage * 100).toFixed(1)} % ({a.validHours} of {a.expectedHours} h)
        </dd>
        <dt>Status</dt>
        <dd>{status}</dd>
      </dl>
      <TimeSeriesChart hourly={hourly} stationId={station.station_id} scenario={scenario} range={result.range} />
    </section>
  );
}
