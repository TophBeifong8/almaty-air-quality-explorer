"""Reference values for the web app's Vitest suite.

Reads the files the pipeline wrote to web/public/data/ and recomputes station medians, coverage
and Spearman rho with pandas/SciPy for several real sub-periods and QC scenarios. The TypeScript
code must reproduce them. Output is git-ignored (derived from licensed data):
    web/test/fixtures/reference.json

Run:  python -m pipeline.make_web_fixtures
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "web" / "public" / "data"
OUT = ROOT / "web" / "test" / "fixtures" / "reference.json"

MASK = {"baseline": 1, "flat_ge_24h": 1 | 2, "flat_ge_48h": 1 | 4, "flat_ge_72h": 1 | 8}
COVERAGE = 0.7
MIN_DAY_HOURS = 17

# (scenario, first UTC date, last UTC date inclusive)
CASES = [
    ("flat_ge_24h", "2024-12-01", "2025-02-28"),
    ("baseline", "2024-12-01", "2025-02-28"),
    ("flat_ge_48h", "2024-12-01", "2025-02-28"),
    ("flat_ge_72h", "2024-12-01", "2025-02-28"),
    ("flat_ge_24h", "2025-01-01", "2025-01-31"),
    ("baseline", "2024-12-15", "2024-12-21"),
    ("flat_ge_48h", "2025-02-10", "2025-02-10"),
    ("flat_ge_24h", "2024-12-20", "2025-01-10"),
]


def main() -> None:
    hourly = json.loads((DATA / "pm25" / "hourly.json").read_text(encoding="utf-8"))
    stations = json.loads((DATA / "stations.geojson").read_text(encoding="utf-8"))["features"]
    elev = {f["properties"]["station_id"]: f["properties"]["elevation_m"] for f in stations}
    t0 = pd.Timestamp(hourly["t0"])
    ids = hourly["station_ids"]
    values = {s: np.array([np.nan if v is None else v for v in hourly["pm25"][s]], float) for s in ids}
    qc = {s: np.array(hourly["qc"][s], int) for s in ids}

    cases = []
    for scen, first, last in CASES:
        i0 = int((pd.Timestamp(first, tz="UTC") - t0) / pd.Timedelta(hours=1))
        i1 = int((pd.Timestamp(last, tz="UTC") + pd.Timedelta(days=1) - t0) / pd.Timedelta(hours=1))
        expected = i1 - i0
        need = math.ceil(round(COVERAGE * expected, 6))
        rows, xs, ys = {}, [], []
        for s in ids:
            v, q = values[s][i0:i1], qc[s][i0:i1]
            ok = np.isfinite(v) & ((q & MASK[scen]) == 0)
            vv = v[ok]
            med = float(np.median(vv)) if vv.size else None
            inc = med is not None and vv.size >= need
            rows[s] = {"valid_hours": int(vv.size), "median": med, "included": bool(inc)}
            if inc:
                xs.append(elev[s]); ys.append(med)
        rho = spearmanr(xs, ys) if len(xs) >= 3 else None
        cases.append({"scenario": scen, "start": first, "end_inclusive": last, "i0": i0, "i1": i1,
                      "min_valid_hours": need, "stations": rows, "n": len(xs),
                      "rho": None if rho is None else float(rho.statistic)})

    # daily medians for two stations over January, default scenario
    daily = []
    i0 = int((pd.Timestamp("2025-01-01", tz="UTC") - t0) / pd.Timedelta(hours=1))
    for s in ids[:2]:
        for d in range(31):
            a, b = i0 + 24 * d, i0 + 24 * (d + 1)
            v, q = values[s][a:b], qc[s][a:b]
            vv = v[np.isfinite(v) & ((q & MASK["flat_ge_24h"]) == 0)]
            daily.append({"station_id": s, "day_start_index": a, "valid_hours": int(vv.size),
                          "median": float(np.median(vv)) if vv.size >= MIN_DAY_HOURS else None})

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"dataset_version": hourly["dataset_version"], "cases": cases,
                               "daily_flat_ge_24h_january": daily}, indent=1), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(cases)} cases")
    for c in cases:
        print(f"  {c['scenario']:12s} {c['start']}..{c['end_inclusive']}  n={c['n']:2d} rho={c['rho']}")


if __name__ == "__main__":
    main()
