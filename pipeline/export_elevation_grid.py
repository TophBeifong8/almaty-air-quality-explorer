"""Display elevation grid for the 3D view.

Warps the original SRTM DEM (EPSG:4326) to the same Web Mercator grid as hillshade.png and
writes it as raw little-endian int16 meters, row 0 = north, NoData = -32768. The browser's
custom BaseElevationLayer samples this grid for each SceneView tile. Display product only:
statistics always use the original DEM.

Run:  python -m pipeline.export_elevation_grid [--archive path/to/almaty_pm25_project_fixed.zip]
"""
from __future__ import annotations

import argparse
import io
import json
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import rasterio
import yaml
from rasterio.warp import Resampling, calculate_default_transform, reproject, transform

from .ingest import read_dem_from_zip, sha256

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "web" / "public" / "data" / "terrain"
NODATA = -32768


def main() -> None:
    cfg = yaml.safe_load((ROOT / "pipeline" / "config.yml").read_text(encoding="utf-8"))
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive", type=Path, default=ROOT / cfg["archive"]["zip"])
    args = ap.parse_args()
    member = f"{cfg['archive']['root']}/{cfg['inputs']['dem_zip']}"

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        with zipfile.ZipFile(args.archive) as z:  # read-only: nothing is written into the archive
            (tmp / "dem.zip").write_bytes(z.read(member))
        dem_path = read_dem_from_zip(tmp / "dem.zip", tmp)
        with rasterio.open(dem_path) as src:
            dem = src.read(1).astype("float32")
            valid = dem != src.nodata
            dem[~valid] = np.nan
            dst_t, w, h = calculate_default_transform(src.crs, "EPSG:3857", src.width, src.height, *src.bounds)
            web = np.full((h, w), np.nan, dtype="float32")
            reproject(dem, web, src_transform=src.transform, src_crs=src.crs, dst_transform=dst_t,
                      dst_crs="EPSG:3857", resampling=Resampling.bilinear, src_nodata=np.nan, dst_nodata=np.nan)
            mask = np.zeros((h, w), dtype="uint8")
            reproject(valid.astype("uint8"), mask, src_transform=src.transform, src_crs=src.crs,
                      dst_transform=dst_t, dst_crs="EPSG:3857", resampling=Resampling.nearest, dst_nodata=0)
            src_crs, src_t, src_dem = src.crs, src.transform, dem

    grid = np.where((mask == 1) & np.isfinite(web), np.round(web), NODATA).astype("<i2")
    out_bin = OUT_DIR / "elevation-3857.i16"
    grid.tofile(out_bin)
    west, north = dst_t * (0, 0)
    east, south = dst_t * (w, h)

    # control points: station elevation (archive, from the original DEM) vs this display grid
    st = json.loads((ROOT / "web" / "public" / "data" / "stations.geojson").read_text(encoding="utf-8"))
    checks = []
    for f in st["features"]:
        lon, lat = f["geometry"]["coordinates"]
        xs, ys = transform("EPSG:4326", "EPSG:3857", [lon], [lat])
        col, row = ~dst_t * (xs[0], ys[0])
        r, c = int(row), int(col)  # nearest-lower cell, as the archive samples the DEM
        checks.append({"station_id": f["properties"]["station_id"], "elevation_m": f["properties"]["elevation_m"],
                       "grid_m": int(grid[r, c]), "diff_m": int(grid[r, c]) - f["properties"]["elevation_m"]})
    max_diff = max(abs(c["diff_m"]) for c in checks)

    meta = {
        "file": out_bin.name, "dtype": "int16", "byte_order": "little-endian", "units": "meters (EGM96, SRTM)",
        "width": w, "height": h, "row_order": "row 0 = north", "nodata": NODATA, "crs": "EPSG:3857",
        "extent": {"xmin": west, "ymin": south, "xmax": east, "ymax": north, "spatialReference": {"wkid": 3857}},
        "cell_size_m": {"x": dst_t.a, "y": -dst_t.e},
        "valid_range_m": [int(grid[grid != NODATA].min()), int(grid[grid != NODATA].max())],
        "resampling": "bilinear (values, rounded to 1 m), nearest (NoData mask)",
        "control_points": {"stations": len(checks), "max_abs_diff_m": max_diff, "rows": checks},
        "sha256": sha256(out_bin), "bytes": out_bin.stat().st_size,
        "note": "Display product for the 3D view only; analysis uses the original DEM.",
    }
    (OUT_DIR / "elevation-3857.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(f"wrote {out_bin.relative_to(ROOT)} {w}x{h}, {meta['bytes']/1e6:.1f} MB, range {meta['valid_range_m']}, "
          f"station control max |diff| {max_diff} m")


if __name__ == "__main__":
    main()
