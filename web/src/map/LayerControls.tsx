import { BASEMAPS } from './basemaps';
import type { LayerVisibility, ViewMode } from './StationMap';
import type { SatelliteState } from '../data/satellite';

interface Props {
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
  basemapId: string;
  onBasemapChange: (id: string) => void;
  layers: LayerVisibility;
  onLayersChange: (layers: LayerVisibility) => void;
  satellite: SatelliteState;
  /** null = NO₂ off */
  no2PeriodId: string | null;
  onNo2PeriodChange: (id: string | null) => void;
  no2Coverage: boolean;
  onNo2CoverageChange: (on: boolean) => void;
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          className={value === o.id ? 'on' : ''}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Layers, basemap and 2D/3D view, as rows of the side column. */
export function LayerControls(props: Props) {
  const { mode, onModeChange, basemapId, onBasemapChange, layers, onLayersChange, satellite, no2PeriodId } = props;
  const periods = satellite.kind === 'ready' ? satellite.index.periods : [];

  return (
    <>
      <fieldset className="row">
        <legend className="row-label">Layers</legend>
        <label className="choice">
          <input type="checkbox" checked={layers.hillshade} onChange={(e) => onLayersChange({ ...layers, hillshade: e.target.checked })} />
          Relief (SRTM 30 m)
        </label>
        <label className="choice">
          <input type="checkbox" checked={layers.boundary} onChange={(e) => onLayersChange({ ...layers, boundary: e.target.checked })} />
          City boundary
        </label>
        <div className="choice-group">
          <span className="choice-title">NO₂ column, Sentinel-5P</span>
          {satellite.kind === 'ready' ? (
            <Segmented
              label="Satellite NO₂"
              value={no2PeriodId ?? 'off'}
              options={[{ id: 'off', label: 'Off' }, ...periods.map((p) => ({ id: p.id, label: p.label }))]}
              onChange={(id) => props.onNo2PeriodChange(id === 'off' ? null : id)}
            />
          ) : (
            <p className="muted small">{satellite.reason}</p>
          )}
          {no2PeriodId && (
            <label className="choice choice-sub">
              <input type="checkbox" checked={props.no2Coverage} onChange={(e) => props.onNo2CoverageChange(e.target.checked)} />
              Show observation count
            </label>
          )}
        </div>
      </fieldset>

      <div className="row">
        <span className="row-label" id="basemap-label">
          Basemap
        </span>
        <Segmented
          label="Basemap"
          value={basemapId}
          options={BASEMAPS.map((b) => ({ id: b.id, label: b.label }))}
          onChange={onBasemapChange}
        />
      </div>

      <div className="row">
        <span className="row-label">View</span>
        <Segmented<ViewMode>
          label="View"
          value={mode}
          options={[
            { id: '2d', label: 'Map' },
            { id: '3d', label: '3D terrain' },
          ]}
          onChange={onModeChange}
        />
      </div>
    </>
  );
}
