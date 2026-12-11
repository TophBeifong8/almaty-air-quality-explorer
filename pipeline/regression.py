"""Station-level regression of winter PM2.5 on elevation (archive step 23, recomputed).

Model, one row per station (OLS, HC3 standard errors):

    log(median PM2.5) = b0 + b1 * elevation / 100 m + b2 * distance to city center (km)

exp(b1) is the multiplicative change in the median per +100 m of elevation at the same distance
from the center. The same checks as the archive are run: VIF, Moran's I of the residuals with a
seeded permutation test, Cook's distance and a refit without the most influential station.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.stats.outliers_influence import variance_inflation_factor

# Republic Square, as in the archive script
CITY_CENTER_LAT_LON = (43.2385, 76.9455)
MORAN_PERMUTATIONS = 9999
MORAN_SEED = 42


def km_between(lat1, lon1, lat2, lon2):
    """Great-circle distance in km (haversine, R = 6371 km)."""
    r = 6371.0
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dphi, dl = p2 - p1, np.radians(np.asarray(lon2) - np.asarray(lon1))
    a = np.sin(dphi / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * r * np.arcsin(np.sqrt(a))


def morans_i(values, lat, lon, permutations=MORAN_PERMUTATIONS, seed=MORAN_SEED) -> dict:
    """Moran's I with row-standardized inverse-distance weights and a two-sided permutation p."""
    values, lat, lon = (np.asarray(v, dtype=float) for v in (values, lat, lon))
    n = len(values)
    d = km_between(lat[:, None], lon[:, None], lat[None, :], lon[None, :])
    w = np.where(d > 0, 1.0 / np.where(d > 0, d, 1), 0.0)
    w = w / w.sum(axis=1, keepdims=True)
    z = values - values.mean()

    def statistic(zz):
        return (n / w.sum()) * (zz @ w @ zz) / (zz @ zz)

    observed = statistic(z)
    rng = np.random.default_rng(seed)
    perm = np.array([statistic(rng.permutation(z)) for _ in range(permutations)])
    extreme = np.sum(np.abs(perm - perm.mean()) >= abs(observed - perm.mean()))
    return {"I": float(observed), "expected_I": -1 / (n - 1),
            "p_value": float((extreme + 1) / (permutations + 1)),
            "permutations": permutations, "seed": seed,
            "weights": "inverse distance (1/km), row-standardized"}


def model_table(stations: pd.DataFrame, medians: pd.Series) -> pd.DataFrame:
    """One row per station with the model variables.

    Rows are sorted by median, highest first, which is the archive's row order; the seeded
    permutation test then draws the same permutations and gives the same p-value.
    """
    st = stations.set_index("location_id")
    df = pd.DataFrame({
        "station_id": medians.index,
        "name": st.loc[medians.index, "name"].to_numpy(),
        "lat": st.loc[medians.index, "lat"].to_numpy(dtype=float),
        "lon": st.loc[medians.index, "lon"].to_numpy(dtype=float),
        "elevation_m": st.loc[medians.index, "elevation_m"].to_numpy(dtype=float),
        "median_pm25": medians.to_numpy(dtype=float),
    })
    if (df["median_pm25"] <= 0).any():
        raise ValueError("log model needs positive station medians")
    df["dist_center_km"] = km_between(df["lat"], df["lon"], *CITY_CENTER_LAT_LON)
    df["elev_100m"] = df["elevation_m"] / 100
    df["log_median"] = np.log(df["median_pm25"])
    return df.sort_values("median_pm25", ascending=False, kind="mergesort").reset_index(drop=True)


def fit(df: pd.DataFrame, predictors=("elev_100m", "dist_center_km")):
    X = sm.add_constant(df[list(predictors)])
    return sm.OLS(df["log_median"], X).fit(cov_type="HC3")


def as_percent(log_coef: float) -> float:
    return float(100 * (np.exp(log_coef) - 1))


def describe_term(model, name: str) -> dict:
    b = float(model.params[name])
    lo, hi = (float(v) for v in model.conf_int().loc[name])
    return {"coef_log": b, "ci95_log": [lo, hi], "std_err_hc3": float(model.bse[name]),
            "p_value": float(model.pvalues[name]),
            "multiplier": float(np.exp(b)), "multiplier_ci95": [float(np.exp(lo)), float(np.exp(hi))],
            "percent_change": as_percent(b), "percent_change_ci95": [as_percent(lo), as_percent(hi)]}


def describe_model(model, n: int) -> dict:
    return {"n": n, "r_squared": float(model.rsquared), "adj_r_squared": float(model.rsquared_adj),
            "elevation_per_100m": describe_term(model, "elev_100m"),
            "distance_per_km": describe_term(model, "dist_center_km")}


def station_regression(df: pd.DataFrame) -> dict:
    model = fit(df)
    X = sm.add_constant(df[["elev_100m", "dist_center_km"]])
    vif = {c: float(variance_inflation_factor(X.values, i)) for i, c in enumerate(X.columns) if c != "const"}

    elevation_only = fit(df, ("elev_100m",))
    cooks = model.get_influence().cooks_distance[0]
    most = int(np.argmax(cooks))
    without = df.drop(index=df.index[most])
    model_without = fit(without)

    return {
        "model": "OLS: log(station median PM2.5) ~ elevation (per 100 m) + distance to city center (km)",
        "standard_errors": "HC3 (heteroscedasticity-robust); 95% CI from the normal approximation",
        "city_center_lat_lon": list(CITY_CENTER_LAT_LON),
        "full": describe_model(model, len(df)),
        "vif": vif,
        "residual_morans_i": morans_i(model.resid.to_numpy(), df["lat"], df["lon"]),
        "elevation_only": {"n": len(df), "r_squared": float(elevation_only.rsquared),
                           "elevation_per_100m": describe_term(elevation_only, "elev_100m")},
        "most_influential_station": {"station_id": str(df.loc[df.index[most], "station_id"]),
                                     "name": str(df.loc[df.index[most], "name"]),
                                     "median_pm25": float(df.loc[df.index[most], "median_pm25"]),
                                     "cooks_distance": float(cooks[most])},
        "without_most_influential": describe_model(model_without, len(without)),
    }
