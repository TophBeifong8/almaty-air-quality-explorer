"""Load: strict JSON / GeoJSON writers for the web app."""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from .ingest import sha256
from .qc import FLAT_BITS, QC_MISSING, iso


def clean_json(obj):
    """Recursively convert numpy types; NaN/inf become null (never a number)."""
    if isinstance(obj, dict):
        return {str(k): clean_json(v) for k, v in obj.items() if not str(k).startswith("_")}
    if isinstance(obj, (list, tuple)):
        return [clean_json(v) for v in obj]
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        f = float(obj)
        return f if math.isfinite(f) else None
    if isinstance(obj, pd.Timestamp):
        return iso(obj)
    return obj


def write_json(path: Path, obj, compact: bool = False) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(clean_json(obj), ensure_ascii=False, allow_nan=False,
                      indent=None if compact else 2, separators=(",", ":") if compact else None)
    path.write_text(text + "\n", encoding="utf-8")
    return path


def stations_geojson(stations: pd.DataFrame, summary: pd.DataFrame, default_scenario: str) -> dict:
    feats = []
    for r in stations.sort_values("location_id").itertuples():
        s = summary.loc[r.location_id]
        feats.append({
            "type": "Feature",
            "id": r.location_id,
            "geometry": {"type": "Point", "coordinates": [float(r.lon), float(r.lat)]},  # [lon, lat]
            "properties": {
                "station_id": r.location_id,
                "name": r.name,
                "source": "Clarity",
                "zone": r.zone,
                "elevation_m": float(r.elevation_m),
                "qc_status": "included" if s["passes_coverage"] else "excluded_low_coverage",
                "qc_scenario": default_scenario,
                "winter_valid_hours": int(s["n_valid_hours"]),
                "winter_coverage": float(s["coverage"]),
                "winter_median_pm25": s["median_pm25"],
            },
        })
    return {"type": "FeatureCollection",
            "crs_note": "EPSG:4326, coordinates [longitude, latitude]",
            "features": feats}


def hourly_payload(grid: pd.DataFrame, bits: pd.DataFrame, dataset_version: str) -> dict:
    return {
        "schema": "pm25-hourly/v1",
        "dataset_version": dataset_version,
        "t0": iso(grid.index[0]),
        "step_seconds": 3600,
        "n_hours": int(len(grid.index)),
        "time_rule": "value i covers [t0 + i*3600 s, t0 + (i+1)*3600 s) UTC",
        "unit": "µg/m³",
        "values": "source PM2.5 after the archive's station selection; flat-run hours are NOT removed, "
                  "use qc bits to mask per scenario; null = no value in source",
        "qc_bits": {str(QC_MISSING): "missing_in_source",
                    **{str(b): f"flat_ge_{n}h" for n, b in FLAT_BITS.items()}},
        "station_ids": list(grid.columns),
        "pm25": {sid: [None if not np.isfinite(v) else float(v) for v in grid[sid].to_numpy()]
                 for sid in grid.columns},
        "qc": {sid: [int(b) for b in bits[sid].to_numpy()] for sid in grid.columns},
    }


def file_record(path: Path, root: Path) -> dict:
    return {"path": path.relative_to(root).as_posix(), "bytes": path.stat().st_size,
            "sha256": sha256(path)}
