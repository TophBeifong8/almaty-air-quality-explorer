"""Transform: QC flags. Source values are never changed; masks are separate boolean arrays."""
from __future__ import annotations

import math
from fractions import Fraction

import numpy as np
import pandas as pd

# Bit flags stored per station-hour in hourly.json
QC_MISSING = 1        # no value in source
QC_FLAT_24 = 2        # part of an exact-constant run >= 24 h
QC_FLAT_48 = 4        # ... >= 48 h
QC_FLAT_72 = 8        # ... >= 72 h
FLAT_BITS = {24: QC_FLAT_24, 48: QC_FLAT_48, 72: QC_FLAT_72}


def coverage_threshold(n_expected: int, fraction: float) -> int:
    """Minimum valid hours: ceil(fraction * n_expected), computed exactly (0.7*2160 -> 1512, 0.7*24 -> 17)."""
    return math.ceil(Fraction(str(fraction)) * n_expected)


def flat_run_mask(values: np.ndarray, min_run: int) -> np.ndarray:
    """Mark exact-constant runs of >= min_run consecutive hourly values.

    `values` is one station's series on a complete hourly grid, NaN where missing.
    A missing hour or any change in value ends a run. Values are compared exactly (no rounding).
    """
    if min_run < 2:
        raise ValueError("min_run must be >= 2")
    v = np.asarray(values, dtype=float)
    mask = np.zeros(v.shape, dtype=bool)
    if v.size == 0:
        return mask
    finite = np.isfinite(v)
    same_as_prev = np.zeros(v.shape, dtype=bool)
    same_as_prev[1:] = finite[1:] & finite[:-1] & (v[1:] == v[:-1])
    starts = np.flatnonzero(~same_as_prev)
    ends = np.r_[starts[1:], v.size]
    for s, e in zip(starts, ends):
        if finite[s] and e - s >= min_run:
            mask[s:e] = True
    return mask


def flat_runs(values: np.ndarray, hours: pd.DatetimeIndex, min_run: int) -> list[dict]:
    m = flat_run_mask(values, min_run)
    out = []
    i = 0
    while i < len(m):
        if m[i]:
            j = i
            while j + 1 < len(m) and m[j + 1] and values[j + 1] == values[i]:
                j += 1
            out.append({"start_utc": iso(hours[i]), "end_utc_exclusive": iso(hours[j] + pd.Timedelta(hours=1)),
                        "length_hours": j - i + 1, "constant_pm25": float(values[i])})
            i = j + 1
        else:
            i += 1
    return out


def qc_bits(grid: pd.DataFrame, scenarios: list[int]) -> pd.DataFrame:
    bits = pd.DataFrame(0, index=grid.index, columns=grid.columns, dtype=np.uint8)
    bits = bits.where(grid.notna(), QC_MISSING)
    for n in scenarios:
        if n not in FLAT_BITS:
            raise ValueError(f"No QC bit defined for {n} h scenario")
        for sid in grid.columns:
            m = flat_run_mask(grid[sid].to_numpy(), n)
            bits.loc[m, sid] = bits.loc[m, sid] | FLAT_BITS[n]
    return bits


def apply_scenario(grid: pd.DataFrame, bits: pd.DataFrame, scenario: str) -> pd.DataFrame:
    """Return masked copy for a scenario: 'baseline' or 'flat_ge_<N>h'."""
    if scenario == "baseline":
        return grid.copy()
    n = int(scenario.removeprefix("flat_ge_").removesuffix("h"))
    return grid.where((bits & FLAT_BITS[n]) == 0)


def scenario_names(scenarios: list[int]) -> list[str]:
    return ["baseline"] + [f"flat_ge_{n}h" for n in scenarios]


def iso(ts: pd.Timestamp) -> str:
    return ts.tz_convert("UTC").strftime("%Y-%m-%dT%H:%M:%SZ")
