"""Transform: seasonal aggregates and the elevation-PM2.5 statistics (SciPy, no early rounding)."""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats


def median_ignoring_missing(values) -> float | None:
    """Median of valid values. Missing values are dropped, never treated as 0. None if no data."""
    v = np.asarray(values, dtype=float)
    v = v[np.isfinite(v)]
    return float(np.median(v)) if v.size else None


def station_summary(masked: pd.DataFrame, min_hours: int) -> pd.DataFrame:
    rows = []
    n_expected = len(masked.index)
    for sid in masked.columns:
        s = masked[sid].dropna()
        rows.append({
            "station_id": sid,
            "n_valid_hours": int(s.size),
            "coverage": s.size / n_expected,
            "passes_coverage": bool(s.size >= min_hours),
            "median_pm25": float(s.median()) if s.size else None,
            "mean_pm25": float(s.mean()) if s.size else None,
            "p95_pm25": float(s.quantile(0.95)) if s.size else None,
            "sd_pm25": float(s.std()) if s.size > 1 else None,
        })
    return pd.DataFrame(rows).set_index("station_id")


def spearman(x, y) -> dict:
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    ok = np.isfinite(x) & np.isfinite(y)
    if ok.sum() < 3:
        return {"rho": None, "p_value": None, "n": int(ok.sum())}
    r = stats.spearmanr(x[ok], y[ok])
    return {"rho": float(r.statistic), "p_value": float(r.pvalue), "n": int(ok.sum())}


def kruskal_by_zone(medians: pd.Series, zones: pd.Series) -> dict:
    groups = [medians[zones == z].dropna().to_numpy() for z in sorted(zones.unique())]
    groups = [g for g in groups if g.size]
    r = stats.kruskal(*groups)
    return {"H": float(r.statistic), "p_value": float(r.pvalue), "zones": len(groups)}


def scenario_statistics(masked: pd.DataFrame, bits_flagged: int, stations: pd.DataFrame,
                        min_hours: int) -> dict:
    """Station medians for stations passing coverage, then Spearman(elevation, median) and KW by zone."""
    summ = station_summary(masked, min_hours)
    keep = summ[summ["passes_coverage"]]
    st = stations.set_index("location_id").loc[keep.index]
    return {
        "stations": int(len(keep)),
        "flagged_hours": int(bits_flagged),
        "retained_valid_hours": int(keep["n_valid_hours"].sum()),
        "spearman_elevation_vs_median": spearman(st["elevation_m"], keep["median_pm25"]),
        "kruskal_wallis_zone": kruskal_by_zone(keep["median_pm25"], st["zone"]),
        "station_ids": keep.index.tolist(),
    }
