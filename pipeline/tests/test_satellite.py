"""Tests for pipeline/satellite.py on tiny artificial rasters. These are not satellite data."""
import json
from pathlib import Path

import numpy as np
import pytest
import rasterio
import yaml
from PIL import Image
from rasterio.transform import from_origin
from shapely.geometry import box, mapping

from pipeline import satellite as sat
from pipeline.ingest import DataError

NODATA = -9999.0
PIXEL = 0.01
GRID = from_origin(76.90, 43.30, PIXEL, PIXEL)  # 4 x 4 pixels, 76.90-76.94 E, 43.26-43.30 N


def composite(mean, count, transform=GRID, crs="EPSG:4326", period="p"):
    return sat.Composite(period, np.asarray(mean, float), np.asarray(count, "int32"), transform, crs)


def write_export(path: Path, mean, count, transform=GRID, nodata=NODATA, bands=2):
    mean = np.where(np.isnan(mean), nodata, mean).astype("float32")
    data = [mean, np.asarray(count, "float32")][:bands]
    with rasterio.open(path, "w", driver="GTiff", width=mean.shape[1], height=mean.shape[0],
                       count=bands, dtype="float32", crs="EPSG:4326", transform=transform,
                       nodata=nodata) as dst:
        for i, band in enumerate(data, start=1):
            dst.write(band, i)


def write_south_up(path: Path, mean, count):
    """Same data stored bottom row first with a positive y pixel size, like the GEE export."""
    south_up = from_origin(76.90, 43.26, PIXEL, -PIXEL)  # origin at the south-west corner
    write_export(path, np.asarray(mean)[::-1], np.asarray(count)[::-1], transform=south_up)


def fields(seed):
    """4 x 4 mean with one empty pixel and one negative pixel, and a matching count."""
    rng = np.random.default_rng(seed)
    mean = rng.uniform(5e-5, 2e-4, (4, 4))
    mean[0, 0] = np.nan
    mean[3, 3] = -2e-5
    count = rng.integers(1, 30, (4, 4))
    count[0, 0] = 0
    return mean, count


# ---- reading ----------------------------------------------------------------------------------

def test_read_turns_nodata_into_nan_and_keeps_negative_values(tmp_path):
    mean, count = fields(1)
    write_export(tmp_path / "a.tif", mean, count)
    c = sat.read_composite(tmp_path / "a.tif", "p", NODATA)
    assert np.isnan(c.mean[0, 0]) and c.count[0, 0] == 0
    assert c.mean[3, 3] == pytest.approx(-2e-5, rel=1e-6)
    sat.check_composite(c, PIXEL, 0.05)


def test_south_up_file_is_turned_north_up(tmp_path):
    mean, count = fields(1)
    write_south_up(tmp_path / "a.tif", mean, count)
    c = sat.read_composite(tmp_path / "a.tif", "p", NODATA)
    assert c.flipped
    assert c.transform.almost_equals(GRID)
    np.testing.assert_array_equal(c.count, count)
    np.testing.assert_allclose(c.mean, mean, rtol=1e-6)  # NaN in the same corner
    # The north-west pixel holds the value that belongs at 76.905 E, 43.295 N.
    with rasterio.open(tmp_path / "a.tif") as src:
        row, col = src.index(76.915, 43.295)
        assert src.read(2)[row, col] == count[0, 1]
    sat.check_composite(c, PIXEL, 0.05)


def test_export_box_must_match_file_edges():
    mean, count = fields(1)
    c = composite(mean, count)
    sat.check_export_box(c, [76.90, 43.26, 76.94, 43.30])
    sat.check_export_box(c, [76.905, 43.265, 76.935, 43.295])  # snapped outwards by < 1 pixel
    with pytest.raises(DataError, match="north edge"):
        sat.check_export_box(c, [76.90, 43.26, 76.94, 43.40])


def test_read_rejects_single_band_and_missing_file(tmp_path):
    mean, count = fields(1)
    write_export(tmp_path / "a.tif", mean, count, bands=1)
    with pytest.raises(DataError, match="2 bands"):
        sat.read_composite(tmp_path / "a.tif", "p", NODATA)
    with pytest.raises(DataError, match="not found"):
        sat.read_composite(tmp_path / "missing.tif", "p", NODATA)


def test_read_rejects_fractional_or_negative_count(tmp_path):
    mean, _ = fields(1)
    write_export(tmp_path / "a.tif", mean, np.full((4, 4), 2.5))
    with pytest.raises(DataError, match="whole numbers"):
        sat.read_composite(tmp_path / "a.tif", "p", NODATA)


# ---- checks -----------------------------------------------------------------------------------

def test_check_rejects_empty_raster():
    with pytest.raises(DataError, match="no valid"):
        sat.check_composite(composite(np.full((4, 4), np.nan), np.zeros((4, 4))), PIXEL, 0.05)


def test_check_rejects_mean_without_observations():
    mean, count = fields(2)
    count[1, 1] = 0
    with pytest.raises(DataError, match="count > 0"):
        sat.check_composite(composite(mean, count), PIXEL, 0.05)


def test_check_rejects_wrong_units_crs_and_pixel_size():
    mean, count = fields(3)
    with pytest.raises(DataError, match="units"):
        sat.check_composite(composite(mean * 1e6, count), PIXEL, 0.05)  # umol/m^2 by mistake
    with pytest.raises(DataError, match="CRS"):
        sat.check_composite(composite(mean, count, crs="EPSG:3857"), PIXEL, 0.05)
    with pytest.raises(DataError, match="pixel size"):
        sat.check_composite(composite(mean, count, transform=from_origin(76.9, 43.3, 0.02, 0.02)),
                            PIXEL, 0.05)


def test_periods_must_share_the_grid():
    mean, count = fields(4)
    a = composite(mean, count, period="winter")
    shifted = composite(mean, count, transform=from_origin(76.905, 43.30, PIXEL, PIXEL), period="summer")
    sat.check_same_grid([a, composite(mean, count, period="summer")])
    with pytest.raises(DataError, match="grid differs"):
        sat.check_same_grid([a, shifted])
    with pytest.raises(DataError, match="shape"):
        sat.check_same_grid([a, composite(mean[:3], count[:3], period="summer")])


def test_metadata_check_detects_resampled_grid():
    mean, count = fields(5)
    meta = {"crs_transform": [PIXEL, 0, -180.0, 0, -PIXEL, 90.0], "image_count": 100}
    sat.check_against_metadata(composite(mean, count), meta)
    south_up_grid = {**meta, "crs_transform": [PIXEL, 0, -180.0, 0, PIXEL, -70.0]}
    sat.check_against_metadata(composite(mean, count), south_up_grid)
    with pytest.raises(DataError, match="shifted"):
        sat.check_against_metadata(composite(mean, count, transform=from_origin(76.903, 43.3, PIXEL, PIXEL)), meta)
    with pytest.raises(DataError, match="more observations"):
        sat.check_against_metadata(composite(mean, count), {**meta, "image_count": 5})


# ---- study-area statistics ---------------------------------------------------------------------

def test_weights_follow_pixel_fraction_inside_polygon():
    # Polygon covers the left half of column 0 and all of column 1, rows 0-1.
    geom = box(76.905, 43.28, 76.92, 43.30)
    w = sat.pixel_weights(geom, GRID, (4, 4))
    lat = np.array([43.295, 43.285])
    assert w[0, 0] == pytest.approx(0.5 * np.cos(np.radians(lat[0])))
    assert w[1, 1] == pytest.approx(np.cos(np.radians(lat[1])))
    assert np.all(w[2:, :] == 0) and np.all(w[:, 2:] == 0)


def test_area_weighted_mean_and_coverage():
    mean = np.full((4, 4), np.nan)
    mean[0, 1], mean[1, 1] = 1e-4, 3e-4
    count = np.where(np.isfinite(mean), 4, 0)
    weights = np.zeros((4, 4))
    weights[0, 1], weights[1, 1], weights[0, 0] = 1.0, 3.0, 4.0  # pixel (0,0) has no data
    s = sat.study_area_summary(composite(mean, count), weights, -0.001)
    assert s["area_weighted_mean_mol_m2"] == pytest.approx((1e-4 * 1 + 3e-4 * 3) / 4)
    assert s["coverage_fraction"] == pytest.approx(4 / 8)
    assert s["valid_pixels"] == 2 and s["pixels_in_area"] == 3
    assert s["obs_count_min"] == 0 and s["obs_count_max"] == 4


def test_negative_values_stay_in_the_mean():
    mean = np.array([[2e-4, -1e-4]])
    s = sat.study_area_summary(composite(mean, [[3, 3]], transform=from_origin(0, 1, 1, 1)),
                               np.ones((1, 2)), -0.00005)
    assert s["area_weighted_mean_mol_m2"] == pytest.approx(0.5e-4)
    assert s["negative_pixels"] == 1 and s["pixels_below_outlier_threshold"] == 1


def test_shared_range_uses_both_periods_and_round_numbers():
    winter = composite(np.full((1, 4), 1.5e-4), np.ones((1, 4)))
    summer = composite(np.full((1, 4), 0.4e-4), np.ones((1, 4)))
    lo, hi = sat.shared_range([winter, summer], np.ones((1, 4)), (0, 100), 5)
    assert lo == pytest.approx(40e-6) and hi == pytest.approx(150e-6)
    lo, hi = sat.shared_range([summer], np.ones((1, 4)), (0, 100), 5)
    assert hi > lo


# ---- display ------------------------------------------------------------------------------------

def test_colorize_is_transparent_for_nan_and_clips_to_range():
    rgba = sat.colorize(np.array([[np.nan, -1.0, 0.0, 1.0, 5.0]]), 0.0, 1.0, ["#000000", "#ffffff"])
    assert rgba[0, 0, 3] == 0
    assert rgba[0, 1].tolist() == [0, 0, 0, 255] == rgba[0, 2].tolist()
    assert rgba[0, 3].tolist() == [255, 255, 255, 255] == rgba[0, 4].tolist()


def test_web_mercator_warp_keeps_blocks_and_extent():
    data = np.arange(16, dtype=float).reshape(4, 4)
    data[0, 0] = np.nan
    out, t = sat.to_web_mercator(data, GRID, 4)
    finite = out[np.isfinite(out)]
    assert set(np.unique(finite)) <= set(range(1, 16))  # nearest: no new values
    assert np.isnan(out[0, 0])
    west, north = t @ (0, 0)
    assert west == pytest.approx(8560468.84, abs=1)  # 76.90 E in EPSG:3857 meters
    assert out.shape == (16, 16)


# ---- end to end -----------------------------------------------------------------------------------

def make_repo(tmp_path: Path) -> Path:
    repo_cfg = Path(__file__).resolve().parents[1] / "config.yml"
    (tmp_path / "pipeline").mkdir()
    cfg = yaml.safe_load(repo_cfg.read_text())
    cfg["satellite"]["display"]["upscale"] = 2
    cfg["satellite"]["export_box"] = [76.90, 43.26, 76.94, 43.30]
    (tmp_path / "pipeline" / "config.yml").write_text(yaml.safe_dump(cfg))

    boundary = tmp_path / cfg["satellite"]["boundary"]
    boundary.parent.mkdir(parents=True)
    boundary.write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {}, "geometry": mapping(box(76.905, 43.265, 76.935, 43.295))}]}))

    inputs = tmp_path / cfg["satellite"]["input_dir"]
    inputs.mkdir(parents=True)
    rows = ["period,image_count,day_count,obs_count_max,crs_transform,processor_versions,run_utc"]
    for seed, p in enumerate(cfg["satellite"]["periods"]):
        mean, count = fields(seed + 10)
        write_south_up(inputs / p["file"], mean, count)  # as Earth Engine writes the S5P grid
        version = "2.8.0" if seed == 0 else "2.6.0"
        rows.append(f"{p['id']},40,30,{count.max()},0.01 0 -180 0 0.01 -70,{version},2026-12-06T10:00:00Z")
    (inputs / cfg["satellite"]["metadata_csv"]).write_text("\n".join(rows) + "\n")
    return tmp_path


def test_run_writes_index_and_images(tmp_path):
    repo = make_repo(tmp_path)
    index = sat.run(repo / "pipeline" / "config.yml")
    out = repo / "web" / "public" / "data" / "satellite"
    saved = json.loads((out / "index.json").read_text())
    assert saved["status"] == "ok" and saved["units"] == "mol/m^2"
    assert "not the concentration at ground level" in saved["quantity"]
    assert "processor versions" in saved["caveats"][0]
    assert [p["id"] for p in saved["periods"]] == ["winter_2024_25", "summer_2024"]
    lo, hi = saved["display"]["range_mol_m2"]
    assert lo < hi
    for p in index["periods"]:
        assert 0 < p["study_area"]["coverage_fraction"] <= 1
        png = Image.open(out / p["id"] / "display.png")
        assert png.mode == "RGBA"
        assert np.asarray(png)[..., 3].min() == 0  # empty pixel is transparent
        assert p["source_rows_south_up"] is True
        with rasterio.open(out / p["id"] / "no2.tif") as src:
            assert src.crs.to_string() == "EPSG:4326" and src.nodata == NODATA
            assert src.transform.almost_equals(GRID)


def test_run_stops_when_an_export_is_missing(tmp_path):
    repo = make_repo(tmp_path)
    (repo / "data" / "private" / "satellite" / "s5p_no2_summer_2024.tif").unlink()
    with pytest.raises(DataError, match="summer_2024: export not found"):
        sat.run(repo / "pipeline" / "config.yml")
    assert sat.main(["--config", str(repo / "pipeline" / "config.yml")]) == 1
