/** Accessible alternative to the map: every station, its median and selection. */
import type { Station } from '../data/types';
import type { PeriodResult } from '../lib/aggregate';
import { pmColor } from '../lib/classes';

interface Props {
  stations: Station[];
  result: PeriodResult;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function StationTable({ stations, result, selectedId, onSelect }: Props) {
  const rows = [...stations].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <details className="panel-section">
      <summary>All stations ({stations.length})</summary>
      <table className="station-table">
        <thead>
          <tr>
            <th scope="col">Station</th>
            <th scope="col">Elev., m</th>
            <th scope="col">Median</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const a = result.byStation.get(s.station_id)!;
            return (
              <tr key={s.station_id} className={s.station_id === selectedId ? 'selected' : undefined}>
                <td>
                  <button type="button" className="row-btn" onClick={() => onSelect(s.station_id)} aria-pressed={s.station_id === selectedId}>
                    <span className="dot" style={{ background: a.included ? pmColor(a.median) : 'transparent' }} aria-hidden="true" />
                    {s.name}
                  </button>
                </td>
                <td className="num">{s.elevation_m.toFixed(0)}</td>
                <td className="num">{a.included && a.median !== null ? a.median.toFixed(1) : 'n/a'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}
