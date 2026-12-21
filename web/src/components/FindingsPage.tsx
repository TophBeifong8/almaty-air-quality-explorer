import { Link } from 'react-router';
import type { AppData } from '../data/types';
import type { PeriodResult } from '../lib/aggregate';
import { ciText, formatPercent, multiplierOver } from '../data/findings';
import { ScatterChart } from './ScatterChart';
import { Correlation } from './Correlation';
import { PageFooter } from './PageFooter';

interface Props {
  data: AppData;
  result: PeriodResult;
  isFullWinter: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onShowNo2: (periodId: string) => void;
}

const fixed = (x: number, digits: number) => x.toFixed(digits).replace('-', '−');

/** The two results, written like a short paper: the claim, the numbers, the figure, the caveats on the side. */
export function FindingsPage({ data, result, isFullWinter, selectedId, onSelect, onShowNo2 }: Props) {
  const finding = data.finding;
  const sat = data.satellite.kind === 'ready' ? data.satellite.index : null;
  const periods = sat
    ? [...sat.periods].sort((a, b) => b.study_area.area_weighted_mean_umol_m2 - a.study_area.area_weighted_mean_umol_m2)
    : [];
  const [high, low] = periods;
  const ratio = high && low ? high.study_area.area_weighted_mean_umol_m2 / low.study_area.area_weighted_mean_umol_m2 : null;
  const e = finding?.full.elevation;

  return (
    <div className="page">
      <article className="paper">
        <p className="kicker">Ground sensors and terrain</p>
        <div className="paper-main">
          <h1>Higher up the slope, the winter air was cleaner</h1>
          <p className="paper-lede">
            Across {data.stations.length} low-cost sensor stations in Almaty, stations higher on the slope recorded lower PM₂.₅ in winter 2024/25.
            {e && (
              <>
                {' '}
                With distance to the city center held constant, every 100 m of elevation went with a {Math.abs(e.percent).toFixed(1)} %{' '}
                {e.percent < 0 ? 'lower' : 'higher'} station median.
              </>
            )}
          </p>

          {finding && e && (
            <dl className="numbers">
              <div>
                <dt>per 100 m of elevation</dt>
                <dd>{formatPercent(e.percent, 1)}</dd>
              </div>
              <div>
                <dt>95 % confidence interval</dt>
                <dd>{ciText(e.percentCi)}</dd>
              </div>
              <div>
                <dt>stations, Dec–Feb</dt>
                <dd>{finding.full.n}</dd>
              </div>
            </dl>
          )}

          <figure className="paper-figure">
            <ScatterChart stations={data.stations} result={result} selectedId={selectedId} onSelect={onSelect} />
            <figcaption>
              <b>Fig. 2</b> Station median PM₂.₅ (µg/m³) against SRTM elevation (m),{' '}
              {isFullWinter ? 'full winter' : 'period chosen on the map'}. Click a point to select the station.
            </figcaption>
          </figure>
          <Correlation result={result} isFullWinter={isFullWinter} qc={data.qc} />
        </div>

        {finding && e && (
          <aside className="paper-notes">
            <p>
              <b>What this does not show.</b> Why the air is cleaner higher up. Possible factors include winter temperature inversions,
              wind and where emissions come from; this analysis cannot tell them apart. It shows an association, not a cause.
            </p>
            <p>
              <b>The effect compounds.</b> 200 m higher corresponds to about {fixed(multiplierOver(e.multiplier, 2), 2)} times the level (
              {formatPercent((multiplierOver(e.multiplier, 2) - 1) * 100)}).
            </p>
            <p>
              <b>One influential station.</b> Without {finding.mostInfluentialName} the effect is{' '}
              {formatPercent(finding.withoutMostInfluential.elevation.percent, 1)} per 100 m (95 % CI{' '}
              {ciText(finding.withoutMostInfluential.elevation.percentCi)}) and R² changes from {fixed(finding.full.rSquared, 2)} to{' '}
              {fixed(finding.withoutMostInfluential.rSquared, 2)}.
            </p>
            <p>
              <b>Method.</b> OLS on the log of the station median with elevation and distance to the center, HC3 standard errors, full
              winter and default quality control. No statistically significant residual spatial autocorrelation was detected with this test
              (Moran’s I = {fixed(finding.moran.I, 2)}, p = {fixed(finding.moran.pValue, 2)}).
            </p>
          </aside>
        )}
      </article>

      {sat && (
        <article className="paper paper-next">
          <p className="kicker">Satellite NO₂</p>
          <div className="paper-main">
            <h2>
              {ratio !== null
                ? `Winter NO₂ over the city was about ${ratio.toFixed(1)} times the summer level`
                : 'NO₂ over the city by season'}
            </h2>
            <p className="paper-lede">
              Mean tropospheric NO₂ column over the city from Sentinel-5P. It is the total amount of gas above each pixel, not the
              concentration at street level.
            </p>
            <table className="season-table">
              <tbody>
                {sat.periods.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.label}</th>
                    <td className="mono">{p.study_area.area_weighted_mean_umol_m2.toFixed(0)} µmol/m²</td>
                    <td>
                      <button type="button" className="link-btn" onClick={() => onShowNo2(p.id)}>
                        Show on the map
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="page-next">
              <Link to="/data">Data and methods</Link>
            </p>
          </div>
          {sat.caveats.length > 0 && (
            <aside className="paper-notes">
              {sat.caveats.map((c) => (
                <p key={c}>
                  <b>Caveat.</b> {c}
                </p>
              ))}
            </aside>
          )}
        </article>
      )}
      <PageFooter />
    </div>
  );
}
