import type { PeriodResult } from '../lib/aggregate';
import type { QcSummary } from '../data/types';

interface Props {
  result: PeriodResult;
  isFullWinter: boolean;
  qc: QcSummary;
}

function formatP(p: number): string {
  const [m, e] = p.toExponential(1).split('e');
  return `${m}×10${e.replace('-', '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])}`;
}

export function Correlation({ result, isFullWinter, qc }: Props) {
  const c = result.correlation;
  const ref = isFullWinter ? qc.scenarios[result.scenarioId]?.spearman_elevation_vs_median : undefined;
  return (
    <div className="corr" aria-live="polite">
      {c.ok ? (
        <p>
          Spearman <b>ρ = {c.rho.toFixed(3).replace('-', '−')}</b>, n = {c.n} stations
        </p>
      ) : (
        <p>
          {c.reason} for a correlation (n = {c.n})
        </p>
      )}
      {ref ? (
        <p className="muted small">
          Full winter: p = {formatP(ref.p_value)} (SciPy), not adjusted for spatial autocorrelation.
        </p>
      ) : (
        <p className="muted small">The p-value is given for the full winter only.</p>
      )}
    </div>
  );
}
