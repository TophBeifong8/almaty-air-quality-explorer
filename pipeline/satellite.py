"""Check the Sentinel-5P NO2 exports from Earth Engine and prepare them for the web map.

    python -m pipeline.satellite --config pipeline/config.yml

Input: the files that gee/sentinel5p_no2.js exports to Google Drive, copied into
`satellite.input_dir` (one two-band GeoTIFF per period and one metadata CSV).

The numbers describe the tropospheric NO2 *column* (mol/m^2, the amount of NO2 in the air
above a pixel), averaged over all satellite images of the period. They are not ground-level
concentrations and must not be compared with PM2.5 station values as if they were.

Pixels are kept exactly as exported: negative columns stay in the mean, nothing is
interpolated, and pixels without observations stay empty. Display PNGs use one fixed color
range for both periods so the two seasons can be compared by eye.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
import shapely
from affine import Affine
from PIL import Image
from rasterio.warp import Resampling, reproject, transform_bounds

from . import export_web as ex
from . import ingest, spatial
from .ingest import DataError

UMOL_PER_MOL = 1e6
WEB_CRS = "EPSG:3857"


@dataclass
class Composite:
    period: str
    mean: np.ndarray    # mol/m^2, NaN where there is no valid observation
    count: np.ndarray   # number of images with a valid retrieval, int
    transform: Affine
    crs: str
    flipped: bool = False  # the file was stored south-up and has been turned north-up


# ---- Reading and checks ---------------------------------------------------------------------

def read_composite(path: Path, period: str, nodata: float) -> Composite:
    if not path.exists():
        raise DataError(f"{period}: export not found: {path}")
    with rasterio.open(path) as src:
        if src.count != 2:
            raise DataError(f"{period}: expected 2 bands (no2_mean, obs_count), found {src.count}")
        if src.crs is None:
            raise DataError(f"{period}: GeoTIFF has no CRS")
        mean = src.read(1).astype("float64")
        count = src.read(2).astype("float64")
        file_nodata = src.nodata
        transform, crs = src.transform, src.crs.to_string()

    if file_nodata is not None and file_nodata != nodata:
        raise DataError(f"{period}: NoData is {file_nodata}, expected {nodata}")
    flipped = transform.e > 0
    if flipped:
        # Earth Engine keeps the source grid's orientation; the S5P L3 grid runs south to north.
        # Turn it north-up so that row 0 is the northern edge, as every other layer here.
        mean, count = mean[::-1].copy(), count[::-1].copy()
        transform = transform @ Affine.translation(0, mean.shape[0]) @ Affine.scale(1, -1)
    mean[mean == nodata] = np.nan
    if np.any(count == nodata):
        raise DataError(f"{period}: obs_count contains NoData; pixels without data must be 0")
    if np.any(~np.isfinite(count)) or np.any(count < 0) or np.any(count != np.round(count)):
        raise DataError(f"{period}: obs_count must hold whole numbers >= 0")
    return Composite(period, mean, count.astype("int32"), transform, crs, flipped)


def check_composite(c: Composite, expected_pixel_deg: float, max_abs_column: float) -> None:
    """Stop on anything that suggests a wrong export: grid, units, empty data, mismatched mask."""
    if c.crs != "EPSG:4326":
        raise DataError(f"{c.period}: CRS is {c.crs}, expected EPSG:4326 (native L3 grid)")
    t = c.transform
    if t.b != 0 or t.d != 0:
        raise DataError(f"{c.period}: grid is rotated")
    if t.e >= 0:
        raise DataError(f"{c.period}: rows must run north to south after reading")
    if not (np.isclose(t.a, expected_pixel_deg, rtol=1e-6) and np.isclose(-t.e, expected_pixel_deg, rtol=1e-6)):
        raise DataError(f"{c.period}: pixel size {t.a} x {-t.e} deg, expected {expected_pixel_deg}")

    valid = np.isfinite(c.mean)
    if not valid.any():
        raise DataError(f"{c.period}: no valid NO2 pixels")
    if np.any(valid != (c.count > 0)):
        raise DataError(f"{c.period}: pixels with a mean must be exactly the pixels with count > 0")
    if np.nanmax(np.abs(c.mean)) > max_abs_column:
        raise DataError(f"{c.period}: |NO2| above {max_abs_column} mol/m^2; check that the units are mol/m^2")


def check_same_grid(composites: list[Composite]) -> None:
    first = composites[0]
    for c in composites[1:]:
        if c.mean.shape != first.mean.shape:
            raise DataError(f"{c.period} shape {c.mean.shape} differs from {first.period} {first.mean.shape}")
        if not c.transform.almost_equals(first.transform, precision=1e-9) or c.crs != first.crs:
            raise DataError(f"{c.period} grid differs from {first.period}; re-run the exports with the same grid")


def read_export_metadata(path: Path) -> dict[str, dict]:
    if not path.exists():
        raise DataError(f"Export metadata not found: {path}")
    with open(path, newline="", encoding="utf-8") as f:
        rows = {row["period"]: row for row in csv.DictReader(f)}
    for period, row in rows.items():
        for key in ("image_count", "day_count", "obs_count_max"):
            row[key] = int(float(row[key]))
        row["crs_transform"] = [float(v) for v in row["crs_transform"].split()]
    return rows


def check_export_box(c: Composite, box: list[float]) -> None:
    """The file must cover the export rectangle, overshooting it by less than one pixel per side."""
    h, w = c.mean.shape
    west, north = c.transform @ (0, 0)
    east, south = c.transform @ (w, h)
    px = c.transform.a
    for name, got, want in (("west", west, box[0]), ("south", south, box[1]),
                            ("east", east, box[2]), ("north", north, box[3])):
        if abs(got - want) >= px + 1e-9:
            raise DataError(f"{c.period}: {name} edge {got:.4f} is not within one pixel of the "
                            f"export box ({want}); wrong region or shifted grid")


def check_against_metadata(c: Composite, meta: dict) -> None:
    gee = Affine(*meta["crs_transform"])
    if not (np.isclose(c.transform.a, abs(gee.a)) and np.isclose(abs(c.transform.e), abs(gee.e))):
        raise DataError(f"{c.period}: pixel size differs from the grid printed by Earth Engine")
    # The file covers only the export box, so its origin is a whole number of pixels from GEE's origin.
    for offset, step in ((c.transform.c - gee.c, gee.a), (c.transform.f - gee.f, gee.e)):
        if not np.isclose(offset / step, round(offset / step), atol=1e-6):
            raise DataError(f"{c.period}: grid is shifted against the source grid (resampled export?)")
    if c.count.max() > meta["image_count"]:
        raise DataError(f"{c.period}: a pixel has more observations than images in the period")


# ---- Study-area statistics ------------------------------------------------------------------

def pixel_weights(geom, transform: Affine, shape: tuple[int, int]) -> np.ndarray:
    """Relative area of each pixel that lies inside `geom` (lon/lat).

    Weight = (fraction of the pixel inside the polygon) x cos(latitude of the pixel center).
    On a 0.01-degree grid the cosine factor gives true relative areas to well under 0.1%.
    """
    rows, cols = np.indices(shape)
    x0, y0 = transform @ (cols, rows)
    x1, y1 = transform @ (cols + 1, rows + 1)
    boxes = shapely.box(np.minimum(x0, x1), np.minimum(y0, y1), np.maximum(x0, x1), np.maximum(y0, y1))
    shapely.prepare(geom)
    inside = shapely.area(shapely.intersection(boxes, geom)) / shapely.area(boxes)
    lat = (y0 + y1) / 2
    return inside * np.cos(np.radians(lat))


def study_area_summary(c: Composite, weights: np.ndarray, outlier_below: float) -> dict:
    in_area = weights > 0
    valid = in_area & np.isfinite(c.mean)
    total = weights[in_area].sum()
    if not valid.any():
        return {"pixels_in_area": int(in_area.sum()), "valid_pixels": 0, "coverage_fraction": 0.0,
                "area_weighted_mean_mol_m2": None}
    w, v = weights[valid], c.mean[valid]
    mean = float(np.sum(w * v) / np.sum(w))
    counts = c.count[in_area]
    return {
        "pixels_in_area": int(in_area.sum()),
        "valid_pixels": int(valid.sum()),
        "coverage_fraction": float(w.sum() / total),
        "area_weighted_mean_mol_m2": mean,
        "area_weighted_mean_umol_m2": mean * UMOL_PER_MOL,
        "pixel_min_mol_m2": float(v.min()),
        "pixel_max_mol_m2": float(v.max()),
        "negative_pixels": int((v < 0).sum()),
        "pixels_below_outlier_threshold": int((v < outlier_below).sum()),
        "obs_count_min": int(counts.min()),
        "obs_count_median": float(np.median(counts)),
        "obs_count_max": int(counts.max()),
    }


def shared_range(composites: list[Composite], weights: np.ndarray, percentiles: tuple[float, float],
                 step_umol: float) -> tuple[float, float]:
    """One color range for every period, from the pooled study-area pixels, in mol/m^2.

    Percentiles keep a few extreme pixels from washing out the map; the ends are rounded
    outwards to `step_umol` so the legend shows round numbers.
    """
    pooled = np.concatenate([c.mean[(weights > 0) & np.isfinite(c.mean)] for c in composites])
    lo, hi = np.percentile(pooled * UMOL_PER_MOL, percentiles)
    lo, hi = np.floor(lo / step_umol) * step_umol, np.ceil(hi / step_umol) * step_umol
    if hi <= lo:
        hi = lo + step_umol
    return lo / UMOL_PER_MOL, hi / UMOL_PER_MOL


# ---- Display images -------------------------------------------------------------------------

def colorize(values: np.ndarray, vmin: float, vmax: float, stops: list[str]) -> np.ndarray:
    """RGBA image: values clipped to [vmin, vmax] and mapped linearly onto the color stops.
    NaN becomes fully transparent."""
    rgb_stops = np.array([[int(s[i:i + 2], 16) for i in (1, 3, 5)] for s in stops], dtype=float)
    pos = np.linspace(0, 1, len(stops))
    t = np.clip((np.nan_to_num(values, nan=vmin) - vmin) / (vmax - vmin), 0, 1)
    rgb = np.stack([np.interp(t, pos, rgb_stops[:, k]) for k in range(3)], axis=-1)
    alpha = np.where(np.isfinite(values), 255, 0)
    return np.dstack([rgb.round(), alpha]).astype("uint8")


def to_web_mercator(data: np.ndarray, transform: Affine, upscale: int) -> tuple[np.ndarray, Affine]:
    """Warp to EPSG:3857 with nearest neighbor, `upscale` output pixels per source pixel.

    Nearest keeps every source pixel as a visible block: the display must not look sharper
    than the 1113 m grid really is.
    """
    h, w = data.shape
    west, north = transform @ (0, 0)
    east, south = transform @ (w, h)
    xmin, ymin, xmax, ymax = transform_bounds("EPSG:4326", WEB_CRS, west, south, east, north)
    # Keep the exact outer edges of the source grid. Output rows are evenly spaced in meters;
    # reproject places each one at its true latitude.
    dw, dh = w * upscale, h * upscale
    dst_transform = Affine((xmax - xmin) / dw, 0, xmin, 0, -(ymax - ymin) / dh, ymax)
    out = np.full((dh, dw), np.nan, dtype="float32")
    reproject(data.astype("float32"), out, src_transform=transform, src_crs="EPSG:4326",
              dst_transform=dst_transform, dst_crs=WEB_CRS, resampling=Resampling.nearest,
              src_nodata=np.nan, dst_nodata=np.nan)
    return out, dst_transform


def write_png(rgba: np.ndarray, transform: Affine, png: Path) -> dict:
    png.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba).save(png, optimize=True)
    h, w = rgba.shape[:2]
    west, north = transform @ (0, 0)
    east, south = transform @ (w, h)
    # World file so QGIS can place the PNG (layer CRS EPSG:3857).
    png.with_suffix(".pgw").write_text("\n".join(str(v) for v in [
        transform.a, transform.d, transform.b, transform.e,
        west + transform.a / 2, north + transform.e / 2]) + "\n")
    return {"xmin": west, "ymin": south, "xmax": east, "ymax": north, "spatialReference": {"wkid": 3857}}


def write_geotiff(path: Path, data: np.ndarray, transform: Affine, dtype: str, nodata) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="COG", width=data.shape[1], height=data.shape[0], count=1,
                       dtype=dtype, crs="EPSG:4326", transform=transform, nodata=nodata) as dst:
        dst.write(data.astype(dtype), 1)


# ---- Run ------------------------------------------------------------------------------------

def run(config_path: str | Path) -> dict:
    cfg = ingest.load_config(config_path)
    root = Path(cfg["_repo_root"])
    scfg = cfg["satellite"]
    input_dir = root / scfg["input_dir"]
    out_dir = root / cfg["output"]["web_dir"] / "satellite"
    nodata = scfg["nodata"]

    _, boundary = spatial.load_boundary(root / scfg["boundary"])
    geom = boundary["_geom"]
    meta = read_export_metadata(input_dir / scfg["metadata_csv"])

    composites = []
    for p in scfg["periods"]:
        c = read_composite(input_dir / p["file"], p["id"], nodata)
        check_composite(c, scfg["expected_pixel_deg"], scfg["max_abs_column_mol_m2"])
        if p["id"] not in meta:
            raise DataError(f"{p['id']}: missing from {scfg['metadata_csv']}")
        check_export_box(c, scfg["export_box"])
        check_against_metadata(c, meta[p["id"]])
        composites.append(c)
    check_same_grid(composites)

    first = composites[0]
    weights = pixel_weights(geom, first.transform, first.mean.shape)
    if not (weights > 0).any():
        raise DataError("The study boundary does not overlap the exported grid")

    disp = scfg["display"]
    vmin, vmax = shared_range(composites, weights, tuple(disp["percentiles"]), disp["round_to_umol_m2"])
    max_count = max(int(c.count.max()) for c in composites)

    periods = []
    for p, c in zip(scfg["periods"], composites):
        folder = out_dir / p["id"]
        write_geotiff(folder / "no2.tif", np.nan_to_num(c.mean, nan=nodata), c.transform, "float32", nodata)
        write_geotiff(folder / "count.tif", c.count, c.transform, "uint16", None)

        mean_web, web_transform = to_web_mercator(c.mean, c.transform, disp["upscale"])
        extent = write_png(colorize(mean_web, vmin, vmax, disp["palette"]), web_transform,
                           folder / "display.png")
        # Coverage: 0 observations is shown (gray), only pixels outside the export are transparent.
        count_web, _ = to_web_mercator(c.count.astype(float), c.transform, disp["upscale"])
        coverage = colorize(np.where(count_web == 0, np.nan, count_web), 1, max_count,
                             disp["coverage_palette"])
        coverage[count_web == 0] = [160, 160, 160, 160]
        write_png(coverage, web_transform, folder / "coverage.png")

        m = meta[p["id"]]
        stats = study_area_summary(c, weights, scfg["outlier_below_mol_m2"])
        periods.append({
            "id": p["id"], "label": p["label"],
            "start_utc": p["start"], "end_utc_exclusive": p["end"],
            "image_count": m["image_count"], "day_count": m["day_count"],
            "source_rows_south_up": c.flipped,
            "processor_versions": m.get("processor_versions", "").split(";"),
            "earth_engine_run_utc": m.get("run_utc"),
            "study_area": stats,
            "display_values_outside_range": {
                "below": int(np.sum(c.mean[weights > 0] < vmin)),
                "above": int(np.sum(c.mean[weights > 0] > vmax))},
            "files": [ex.file_record(folder / name, out_dir)
                      for name in ("display.png", "display.pgw", "coverage.png", "coverage.pgw",
                                   "no2.tif", "count.tif")],
        })

    h, w = first.mean.shape
    west, north = first.transform @ (0, 0)
    east, south = first.transform @ (w, h)
    caveats = []
    if len({tuple(p["processor_versions"]) for p in periods}) > 1:
        used = "; ".join(f"{p['label']} {', '.join(p['processor_versions'])}" for p in periods)
        caveats.append(f"TROPOMI processor versions differ between seasons ({used}); "
                       "part of the seasonal difference may come from the retrieval algorithm.")
    index = {
        "status": "ok",
        "caveats": caveats,
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "collection": scfg["collection"],
        "band": scfg["band"],
        "units": "mol/m^2",
        "display_units": "umol/m^2 (1 mol/m^2 = 1e6 umol/m^2)",
        "quantity": "Tropospheric vertical column of NO2: total amount in the air above a pixel, "
                    "not the concentration at ground level.",
        "method": {
            "composite": "Per-pixel mean of all OFFL L3 orbit images in the period. The observation "
                         "count is the number of orbits with a valid retrieval in the pixel, so two "
                         "orbits on one day count twice.",
            "image_count_note": "image_count counts every orbit image whose footprint touches the export "
                                "box; L3 orbit images cover a whole hemisphere, so most of them have no "
                                "valid pixel over Almaty. Use obs_count for data availability.",
            "quality_filter": "Catalog pre-filter only (qa_value >= 0.75). No extra masking.",
            "negative_values": "Kept. Pixels below the catalog outlier hint are counted, not removed.",
            "outlier_hint_mol_m2": scfg["outlier_below_mol_m2"],
            "study_area_mean": "Area-weighted: pixel fraction inside the boundary x cos(latitude).",
            "coverage_fraction": "Share of the study area (by area) with at least one observation.",
        },
        "grid": {"crs": first.crs, "pixel_deg": scfg["expected_pixel_deg"],
                 "approx_pixel_m": 1113.2, "width": w, "height": h,
                 "transform": list(first.transform)[:6],
                 "bounds_lonlat": {"west": west, "south": south, "east": east, "north": north},
                 "nodata": nodata},
        "display": {
            "crs": WEB_CRS, "extent": extent,
            "extent_lonlat": dict(zip(("west", "south", "east", "north"),
                                      transform_bounds(WEB_CRS, "EPSG:4326", extent["xmin"], extent["ymin"],
                                                       extent["xmax"], extent["ymax"]))),
            "resampling": "nearest, %d display pixels per source pixel" % disp["upscale"],
            "range_mol_m2": [vmin, vmax],
            "range_umol_m2": [vmin * UMOL_PER_MOL, vmax * UMOL_PER_MOL],
            "range_rule": "percentiles %s of pooled study-area pixels of all periods, rounded outwards to %s umol/m^2"
                          % (disp["percentiles"], disp["round_to_umol_m2"]),
            "palette": disp["palette"],
            "coverage_palette": disp["coverage_palette"],
            "coverage_range": [1, max_count],
            "coverage_zero_color": "rgba(160,160,160,0.63)",
            "note": "PNG colors are for display only; read numbers from no2.tif.",
        },
        "periods": periods,
        "source": {
            "name": "Copernicus Sentinel-5P TROPOMI, OFFL L3 NO2 (Google Earth Engine)",
            "links": ["https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S5P_OFFL_L3_NO2",
                      "https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice"],
            "attribution": "Contains modified Copernicus Sentinel data (2024-2025), processed with Google Earth Engine",
            "script": "gee/sentinel5p_no2.js",
        },
    }
    ex.write_json(out_dir / "index.json", index)
    return index


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default="pipeline/config.yml")
    args = parser.parse_args(argv)
    try:
        index = run(args.config)
    except DataError as err:
        print(f"Satellite step stopped: {err}", file=sys.stderr)
        return 1
    for p in index["periods"]:
        s = p["study_area"]
        print(f"{p['label']}: {p['image_count']} images on {p['day_count']} days, "
              f"study-area mean {s['area_weighted_mean_umol_m2']:.1f} umol/m^2, "
              f"coverage {s['coverage_fraction']:.1%}, obs per pixel {s['obs_count_min']}-{s['obs_count_max']}")
    lo, hi = index["display"]["range_umol_m2"]
    print(f"Shared color range: {lo:g} to {hi:g} umol/m^2")
    return 0


if __name__ == "__main__":
    sys.exit(main())
