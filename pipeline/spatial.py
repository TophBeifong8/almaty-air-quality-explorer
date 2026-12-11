"""Transform: station elevations from the DEM and study-area boundary checks."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from rasterio.warp import transform
from shapely.geometry import Point, mapping, shape
from shapely.validation import explain_validity

from .ingest import DataError


def sample_elevation(dem_path: Path, lon, lat) -> np.ndarray:
    """Same method as archive script 09: transform EPSG:4326 -> DEM CRS, sample, mask NoData.

    Points outside the raster or on NoData return NaN (no invented heights)."""
    lon = np.asarray(lon, dtype=float)
    lat = np.asarray(lat, dtype=float)
    with rasterio.open(dem_path) as src:
        xs, ys = transform("EPSG:4326", src.crs, lon.tolist(), lat.tolist())
        b = src.bounds
        inside = [(b.left <= x <= b.right and b.bottom <= y <= b.top) for x, y in zip(xs, ys)]
        out = np.full(len(xs), np.nan)
        pts = [(x, y) for (x, y), ok in zip(zip(xs, ys), inside) if ok]
        if pts:
            vals = np.array([_masked_value(v) for v in src.sample(pts, masked=True)], dtype=float)
            if src.nodata is not None:
                vals[np.isclose(vals, src.nodata)] = np.nan
            out[np.flatnonzero(inside)] = vals
    return out


def _masked_value(v) -> float:
    return float("nan") if np.ma.is_masked(v[0]) else float(v[0])


def check_elevations(stations: pd.DataFrame, dem_path: Path, tol_m: float) -> pd.DataFrame:
    """Recompute elevations and stop if any differs from the archive's elevation_m."""
    df = stations[["location_id", "name", "lon", "lat", "elevation_m"]].copy()
    df["elevation_dem_m"] = sample_elevation(dem_path, df["lon"], df["lat"])
    df["diff_m"] = df["elevation_dem_m"] - df["elevation_m"]
    bad = df[df["elevation_dem_m"].isna() | (df["diff_m"].abs() > tol_m)]
    if len(bad):
        raise DataError("Elevation mismatch vs archive:\n" + bad.to_string(index=False))
    return df


def dem_info(dem_path: Path) -> dict:
    with rasterio.open(dem_path) as src:
        a = src.read(1, masked=True)
        return {
            "crs": src.crs.to_string(), "width": src.width, "height": src.height,
            "dtype": src.dtypes[0], "nodata": src.nodata,
            "resolution_deg": list(src.res),
            "bounds": {"west": src.bounds.left, "south": src.bounds.bottom,
                       "east": src.bounds.right, "north": src.bounds.top},
            "elevation_min_m": float(a.min()), "elevation_max_m": float(a.max()),
            "nodata_pixels": int(np.ma.count_masked(a)),
        }


def load_boundary(path: Path) -> tuple[dict, dict]:
    """Validate the study-area boundary. Returns (clean FeatureCollection, report)."""
    with open(path, encoding="utf-8") as f:
        fc = json.load(f)
    if fc.get("type") != "FeatureCollection" or len(fc.get("features", [])) != 1:
        raise DataError("Boundary must be a FeatureCollection with exactly one feature")
    feat = fc["features"][0]
    geom = shape(feat["geometry"])
    if geom.is_empty:
        raise DataError("Boundary geometry is empty")
    if not geom.is_valid:
        raise DataError(f"Boundary geometry invalid: {explain_validity(geom)}")
    minx, miny, maxx, maxy = geom.bounds
    if not (-180 <= minx <= maxx <= 180 and -90 <= miny <= maxy <= 90):
        raise DataError("Boundary coordinates are not lon/lat degrees")
    props = feat.get("properties", {})
    out = {"type": "FeatureCollection", "features": [{
        "type": "Feature", "id": "almaty",
        "properties": {"name": props.get("name"), "name_ru": props.get("nameRu"),
                       "osm_relation_id": props.get("osm-relation-id"),
                       "source": "OpenStreetMap (via archive almaty.geo.json)"},
        "geometry": mapping(geom)}]}
    report = {"geometry_type": geom.geom_type, "valid": True,
              "parts": len(getattr(geom, "geoms", [geom])),
              "bbox": [minx, miny, maxx, maxy], "_geom": geom}
    return out, report


def stations_inside(geom, stations: pd.DataFrame) -> list[str]:
    return [r.location_id for r in stations.itertuples() if geom.covers(Point(r.lon, r.lat))]
