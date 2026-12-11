"""Transform/Load: hillshade display image from the SRTM DEM.

The analytical DEM is not changed. Hillshade is computed on the native EPSG:4326 grid using
true metric pixel spacing (degrees differ in meters along x and y), then the shaded image is
warped to Web Mercator for display. Continuous shading uses bilinear resampling; the NoData
mask uses nearest so no new data appears at the edges.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import Resampling, calculate_default_transform, reproject, transform_bounds
from scipy.ndimage import distance_transform_edt

# WGS84 ellipsoid meters per degree at a given latitude
def meters_per_degree(lat_deg: float) -> tuple[float, float]:
    phi = np.radians(lat_deg)
    m_lat = 111132.92 - 559.82 * np.cos(2 * phi) + 1.175 * np.cos(4 * phi)
    m_lon = 111412.84 * np.cos(phi) - 93.5 * np.cos(3 * phi)
    return float(m_lon), float(m_lat)


def hillshade(dem: np.ndarray, dx: float, dy: float, azimuth: float = 315, altitude: float = 45,
              z_factor: float = 1.0) -> np.ndarray:
    """Horn (1981) hillshade, 0..1. `dem` is a float array with NaN for NoData; dx, dy in meters."""
    z = np.pad(dem * z_factor, 1, mode="edge")
    # neighborhood a b c / d e f / g h i
    a, b, c = z[:-2, :-2], z[:-2, 1:-1], z[:-2, 2:]
    d, f = z[1:-1, :-2], z[1:-1, 2:]
    g, h, i = z[2:, :-2], z[2:, 1:-1], z[2:, 2:]
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * dx)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8 * dy)  # row index grows southwards
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    zen = np.radians(90 - altitude)
    az = np.radians(360 - azimuth + 90)
    shade = np.cos(zen) * np.cos(slope) + np.sin(zen) * np.sin(slope) * np.cos(az - aspect)
    return np.clip(shade, 0, 1)


def basemap_overlay(shade: np.ndarray, valid: np.ndarray, altitude_deg: float, fade_px: float) -> np.ndarray:
    """Shading for multiply-blending over a basemap: gray + alpha, uint8, shape (h, w, 2).

    Flat ground gets the value cos(zenith), not 1, so a plain hillshade tints the whole
    rectangle gray. Dividing by that value turns flat ground white, which multiply leaves
    unchanged; only slopes facing away from the light darken the basemap. Alpha fades to 0
    over `fade_px` pixels towards the edge of the data, so no hard border is visible.
    """
    flat = np.cos(np.radians(90 - altitude_deg))
    gray = np.clip(np.nan_to_num(shade, nan=flat) / flat, 0, 1)
    # pad with a ring of invalid pixels so the image border counts as an edge too
    dist = distance_transform_edt(np.pad(valid, 1, constant_values=False))[1:-1, 1:-1]
    t = np.clip(dist / fade_px, 0, 1)
    alpha = t * t * (3 - 2 * t)  # smoothstep
    return np.dstack([(gray * 255).round(), (alpha * 255).round()]).astype("uint8")


def build_hillshade(dem_path: Path, out_dir: Path, cfg_terrain: dict, source_meta: dict) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    web_crs = cfg_terrain.get("web_crs", "EPSG:3857")
    with rasterio.open(dem_path) as src:
        dem = src.read(1).astype(float)
        nodata_mask = dem == src.nodata if src.nodata is not None else np.zeros(dem.shape, bool)
        dem[nodata_mask] = np.nan
        if not src.crs.is_geographic:
            raise ValueError("Expected geographic DEM (EPSG:4326)")
        mid_lat = (src.bounds.top + src.bounds.bottom) / 2
        m_lon, m_lat = meters_per_degree(mid_lat)
        dx, dy = src.res[0] * m_lon, src.res[1] * m_lat
        shade = hillshade(dem, dx, dy, cfg_terrain["azimuth_deg"], cfg_terrain["altitude_deg"],
                          cfg_terrain["z_factor"])
        shade[nodata_mask] = np.nan

        dst_transform, w, h = calculate_default_transform(src.crs, web_crs, src.width, src.height,
                                                          *src.bounds)
        shade_web = np.full((h, w), np.nan, dtype="float32")
        reproject(shade.astype("float32"), shade_web, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=dst_transform, dst_crs=web_crs, resampling=Resampling.bilinear,
                  src_nodata=np.nan, dst_nodata=np.nan)
        valid_src = (~nodata_mask).astype("uint8")
        valid_web = np.zeros((h, w), dtype="uint8")
        reproject(valid_src, valid_web, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=dst_transform, dst_crs=web_crs, resampling=Resampling.nearest,
                  src_nodata=None, dst_nodata=0)
        bounds_4326 = src.bounds

    alpha = np.where((valid_web == 1) & np.isfinite(shade_web), 255, 0).astype("uint8")
    gray = np.where(alpha > 0, np.nan_to_num(shade_web) * 255, 0).round().astype("uint8")
    png = out_dir / "hillshade.png"
    Image.fromarray(np.dstack([gray, alpha]), mode="LA").save(png, optimize=True)

    lat_rad = np.radians((bounds_4326.top + bounds_4326.bottom) / 2)
    ground_m_per_px = dst_transform.a * np.cos(lat_rad)
    fade_m = cfg_terrain.get("overlay_fade_m", 4000)
    overlay = basemap_overlay(shade_web, alpha > 0, cfg_terrain["altitude_deg"], fade_m / ground_m_per_px)
    Image.fromarray(overlay, mode="LA").save(out_dir / "hillshade-overlay.png", optimize=True)

    west, north = dst_transform @ (0, 0)
    east, south = dst_transform @ (w, h)
    # World file so QGIS can place the PNG (set layer CRS to EPSG:3857).
    (out_dir / "hillshade.pgw").write_text("\n".join(str(v) for v in [
        dst_transform.a, dst_transform.d, dst_transform.b, dst_transform.e,
        west + dst_transform.a / 2, north + dst_transform.e / 2]) + "\n")
    lonlat = transform_bounds(web_crs, "EPSG:4326", west, south, east, north)
    meta = {
        "image": "hillshade.png",
        "world_file": "hillshade.pgw",
        "crs": web_crs,
        "width": w, "height": h,
        "extent": {"xmin": west, "ymin": south, "xmax": east, "ymax": north,
                   "spatialReference": {"wkid": 3857}},
        "extent_lonlat": {"west": lonlat[0], "south": lonlat[1], "east": lonlat[2], "north": lonlat[3]},
        "source_dem_bounds_epsg4326": {"west": bounds_4326.left, "south": bounds_4326.bottom,
                                       "east": bounds_4326.right, "north": bounds_4326.top},
        "nodata": "transparent (alpha = 0); source DEM NoData = -32768 is kept in the analytical raster",
        "encoding": "8-bit grayscale + alpha; 0 = full shadow, 255 = full light",
        "overlay_image": "hillshade-overlay.png",
        "overlay_encoding": f"for multiply blending over a basemap: gray = shade / shade of flat ground "
                            f"(flat = white, no change), alpha fades to 0 over {fade_m} m at the data edge",
        "method": {"algorithm": "Horn 1981", "azimuth_deg": cfg_terrain["azimuth_deg"],
                   "altitude_deg": cfg_terrain["altitude_deg"], "z_factor": cfg_terrain["z_factor"],
                   "pixel_spacing_m": {"x": dx, "y": dy, "at_latitude": mid_lat},
                   "computed_on": "native EPSG:4326 grid",
                   "display_resampling": "bilinear (shade), nearest (NoData mask)"},
        "source": source_meta,
        "note": "Display product only. Use the original DEM for any elevation analysis.",
    }
    (out_dir / "metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta
