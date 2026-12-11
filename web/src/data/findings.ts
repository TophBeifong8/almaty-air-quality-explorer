/**
 * The elevation finding written by the pipeline (findings/elevation-regression.json).
 * Only the fields the app shows are kept; the file itself has the full model output.
 */
import { DataError } from './errors';

export interface Effect {
  percent: number;
  percentCi: [number, number];
  multiplier: number;
  pValue: number;
}

export interface ModelSummary {
  n: number;
  rSquared: number;
  elevation: Effect;
  distance: Effect;
}

export interface ElevationFinding {
  model: string;
  standardErrors: string;
  qcScenario: string;
  full: ModelSummary;
  withoutMostInfluential: ModelSummary;
  mostInfluentialName: string;
  moran: { I: number; expected: number; pValue: number; permutations: number };
  interpretation: string[];
}

type Raw = Record<string, unknown>;

function num(o: Raw, key: string, where: string): number {
  const v = o?.[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new DataError(`elevation-regression.json: ${where}.${key} is not a number.`);
  return v;
}

function obj(o: Raw, key: string, where: string): Raw {
  const v = o?.[key];
  if (typeof v !== 'object' || v === null) throw new DataError(`elevation-regression.json: ${where}.${key} is missing.`);
  return v as Raw;
}

function effect(term: Raw, where: string): Effect {
  const ci = term.percent_change_ci95;
  if (!Array.isArray(ci) || ci.length !== 2 || !ci.every((x) => typeof x === 'number')) {
    throw new DataError(`elevation-regression.json: ${where}.percent_change_ci95 must be two numbers.`);
  }
  return {
    percent: num(term, 'percent_change', where),
    percentCi: [ci[0], ci[1]],
    multiplier: num(term, 'multiplier', where),
    pValue: num(term, 'p_value', where),
  };
}

function modelSummary(m: Raw, where: string): ModelSummary {
  return {
    n: num(m, 'n', where),
    rSquared: num(m, 'r_squared', where),
    elevation: effect(obj(m, 'elevation_per_100m', where), `${where}.elevation_per_100m`),
    distance: effect(obj(m, 'distance_per_km', where), `${where}.distance_per_km`),
  };
}

export function parseFinding(raw: Raw): ElevationFinding {
  const moran = obj(raw, 'residual_morans_i', '');
  const most = obj(raw, 'most_influential_station', '');
  return {
    model: String(raw.model ?? ''),
    standardErrors: String(raw.standard_errors ?? ''),
    qcScenario: String(raw.qc_scenario ?? ''),
    full: modelSummary(obj(raw, 'full', ''), 'full'),
    withoutMostInfluential: modelSummary(obj(raw, 'without_most_influential', ''), 'without_most_influential'),
    mostInfluentialName: String(most.name ?? most.station_id ?? ''),
    moran: {
      I: num(moran, 'I', 'residual_morans_i'),
      expected: num(moran, 'expected_I', 'residual_morans_i'),
      pValue: num(moran, 'p_value', 'residual_morans_i'),
      permutations: num(moran, 'permutations', 'residual_morans_i'),
    },
    interpretation: Array.isArray(raw.interpretation) ? raw.interpretation.map(String) : [],
  };
}

/** "−27 %" with a real minus sign and a non-breaking space; whole percent unless more digits are asked for. */
export function formatPercent(value: number, digits = 0): string {
  const s = Math.abs(value).toFixed(digits);
  const sign = value < 0 && Number(s) !== 0 ? '−' : value > 0 && Number(s) !== 0 ? '+' : '';
  return `${sign}${s}\u00a0%`;
}

/** Combined multiplier over several 100 m steps: the effect multiplies, it does not add. */
export function multiplierOver(multiplierPerStep: number, steps: number): number {
  return multiplierPerStep ** steps;
}

/** A confidence interval as "−35 % to −17 %". */
export function ciText([lo, hi]: [number, number], digits = 0): string {
  return `${formatPercent(lo, digits)} to ${formatPercent(hi, digits)}`;
}
