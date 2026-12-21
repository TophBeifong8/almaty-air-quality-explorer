"""Unit tests on small artificial fixtures. Not research data."""
import json
import math

import numpy as np
import pandas as pd
import pytest
import rasterio
from rasterio.transform import from_origin
from scipy import stats as sps

from pipeline import export_web as ex
from pipeline import ingest, qc, regression, spatial, statistics, terrain
from pipeline.run_pipeline import availability
from pipeline.ingest import DataError, Period

P = Period(pd.Timestamp("2024-12-01T00:00Z"), pd.Timestamp("2024-12-02T00:00Z"))


def stations(ids=("A", "B")):
    return pd.DataFrame({"location_id": list(ids), "name": list(ids), "lat": 43.25, "lon": 76.9,
                         "zone": "Z", "elevation_m": 800.0})


def hourly(rows):
    return pd.DataFrame(rows, columns=["datetime", "location_id", "pm25"]).assign(
        datetime=lambda d: pd.to_datetime(d.datetime, utc=True))


# Time interval -------------------------------------------------------------------------------
def test_interval_half_open():
    ts = pd.Series(pd.to_datetime(["2024-12-01T00:00Z", "2024-12-01T23:00Z", "2024-12-02T00:00Z",
                                   "2024-11-30T23:00Z"], utc=True))
    assert P.contains(ts).tolist() == [True, True, False, False]
    assert P.n_hours == 24 and len(P.hours) == 24 and P.hours[-1].hour == 23


def test_grid_drops_end_hour_and_keeps_gaps_null():
    df = hourly([("2024-12-01T00:00Z", "A", 5.0), ("2024-12-02T00:00Z", "A", 9.0)])
    g = ingest.to_grid(df, ["A"], P)
    assert g.shape == (24, 1) and g["A"].iloc[0] == 5.0
    assert g["A"].iloc[1:].isna().all()          # gaps are NaN, not 0, not interpolated
    assert 9.0 not in g["A"].to_numpy()          # end boundary excluded


# Flat runs ---------------------------------------------------------------------------------
def test_flat_run_bounds_47_vs_48():
    assert not qc.flat_run_mask(np.full(47, 3.0), 48).any()
    assert qc.flat_run_mask(np.full(48, 3.0), 48).all()


def test_flat_run_broken_by_missing_hour():
    v = np.r_[np.full(30, 3.0), np.nan, np.full(30, 3.0)]
    assert not qc.flat_run_mask(v, 48).any()
    m = qc.flat_run_mask(v, 24)
    assert m[:30].all() and not m[30] and m[31:].all()


def test_flat_run_broken_by_value_change_and_no_rounding():
    v = np.r_[np.full(30, 3.0), np.full(30, 3.0000001)]
    assert not qc.flat_run_mask(v, 48).any()


def test_flat_runs_report():
    hours = pd.date_range("2024-12-01", periods=60, freq="1h", tz="UTC")
    v = np.r_[np.arange(10.0), np.full(50, 7.0)]
    runs = qc.flat_runs(v, hours, 48)
    assert runs == [{"start_utc": "2024-12-01T10:00:00Z", "end_utc_exclusive": "2024-12-03T12:00:00Z",
                     "length_hours": 50, "constant_pm25": 7.0}]


def test_qc_bits_and_scenario_masking_keep_source():
    g = pd.DataFrame({"A": np.r_[np.full(30, 2.0), np.arange(18.0)]}, index=pd.date_range("2024-12-01", periods=48, freq="1h", tz="UTC"))
    g.iloc[40, 0] = np.nan
    bits = qc.qc_bits(g, [24, 48])
    assert bits["A"].iloc[0] == qc.QC_FLAT_24 and bits["A"].iloc[40] == qc.QC_MISSING
    m = qc.apply_scenario(g, bits, "flat_ge_24h")
    assert m["A"].iloc[:30].isna().all() and g["A"].iloc[0] == 2.0   # source untouched
    assert qc.apply_scenario(g, bits, "flat_ge_48h")["A"].iloc[0] == 2.0


# Coverage ------------------------------------------------------------------------------------
def test_coverage_threshold_exact():
    assert qc.coverage_threshold(2160, 0.70) == 1512
    assert qc.coverage_threshold(24, 0.70) == 17
    g = pd.DataFrame({"A": [1.0] * 1511 + [np.nan] * 649, "B": [1.0] * 1512 + [np.nan] * 648})
    s = statistics.station_summary(g, 1512)
    assert not s.loc["A", "passes_coverage"] and s.loc["B", "passes_coverage"]


# Median --------------------------------------------------------------------------------------
@pytest.mark.parametrize("vals,expected", [([1, 3, 2], 2.0), ([4, 1, 3, 2], 2.5),
                                           ([1, np.nan, 3], 2.0), ([np.nan, np.nan], None)])
def test_median_ignores_missing(vals, expected):
    assert statistics.median_ignoring_missing(vals) == expected


# Spearman ------------------------------------------------------------------------------------
def test_spearman_ties_match_scipy():
    x = [1, 2, 2, 3, 4, 4, 4, 5]
    y = [10, 9, 9, 7, 7, 7, 2, 1]
    r = statistics.spearman(x, y)
    ref = sps.spearmanr(x, y)
    assert r["rho"] == pytest.approx(ref.statistic, abs=1e-12)
    assert r["p_value"] == pytest.approx(ref.pvalue, abs=1e-12) and r["n"] == 8
    # average ranks: Pearson on rankdata reproduces it
    assert r["rho"] == pytest.approx(np.corrcoef(sps.rankdata(x), sps.rankdata(y))[0, 1], abs=1e-12)


# Input validation ----------------------------------------------------------------------------
def test_duplicate_station_hour_fails():
    df = hourly([("2024-12-01T00:00Z", "A", 1.0), ("2024-12-01T00:00Z", "A", 2.0)])
    with pytest.raises(DataError, match="duplicate"):
        ingest.validate_hourly(df, stations(), P)


def test_unknown_station_fails():
    df = hourly([("2024-12-01T00:00Z", "Z9", 1.0)])
    with pytest.raises(DataError, match="Unknown station"):
        ingest.validate_hourly(df, stations(), P)


def test_bad_coordinates_fail():
    st = stations()
    st.loc[0, "lat"] = 143.0
    with pytest.raises(DataError, match="lon/lat"):
        ingest.validate_stations(st)


def test_negative_values_are_reported_and_masked():
    df = hourly([("2024-12-01T00:00Z", "A", -4.0), ("2024-12-01T01:00Z", "A", 4.0)])
    rep = ingest.validate_hourly(df, stations(), P)
    assert rep["negative_values_quarantined"][0]["pm25"] == -4.0
    assert np.isnan(ingest.to_grid(df, ["A"], P)["A"].iloc[0])


def test_non_numeric_pm25_fails(tmp_path):
    p = tmp_path / "h.csv"
    p.write_text("datetime,location_id,pm25\n2024-12-01T00:00Z,A,abc\n")
    with pytest.raises(DataError, match="non-numeric"):
        ingest.read_hourly(p)


# Elevation sampling --------------------------------------------------------------------------
@pytest.fixture
def tiny_dem(tmp_path):
    path = tmp_path / "dem.tif"
    data = np.array([[100, 200], [-32768, 400]], dtype="int16")
    with rasterio.open(path, "w", driver="GTiff", width=2, height=2, count=1, dtype="int16",
                       crs="EPSG:4326", transform=from_origin(76.0, 44.0, 0.5, 0.5), nodata=-32768) as d:
        d.write(data, 1)
    return path


def test_dem_sampling_nodata_and_outside(tiny_dem):
    # pixel centers: (76.25, 43.75)=100, (76.75, 43.75)=200, (76.25, 43.25)=NoData, outside
    v = spatial.sample_elevation(tiny_dem, [76.25, 76.75, 76.25, 80.0], [43.75, 43.75, 43.25, 43.0])
    assert v[0] == 100 and v[1] == 200 and np.isnan(v[2]) and np.isnan(v[3])


def test_elevation_mismatch_stops(tiny_dem):
    st = pd.DataFrame({"location_id": ["A"], "name": ["A"], "lon": [76.25], "lat": [43.75], "elevation_m": [101.0]})
    with pytest.raises(DataError, match="Elevation mismatch"):
        spatial.check_elevations(st, tiny_dem, 0.0)


def test_hillshade_flat_and_nodata():
    flat = np.full((5, 5), 500.0)
    hs = terrain.hillshade(flat, 30, 30, 315, 45)
    assert np.allclose(hs, math.cos(math.radians(45)))
    # 45-degree slopes, sun from azimuth 315 / altitude 45 (interior pixels; edges are padded)
    faces_west = np.tile(np.arange(5.0) * 30, (5, 1))          # rises to the east
    faces_east = faces_west[:, ::-1]
    lit = 0.5 + 0.5 * math.cos(math.radians(45))               # 0.854
    shaded = 0.5 - 0.5 * math.cos(math.radians(45))            # 0.146
    assert np.allclose(terrain.hillshade(faces_west, 30, 30)[1:-1, 1:-1], lit)
    assert np.allclose(terrain.hillshade(faces_east, 30, 30)[1:-1, 1:-1], shaded)
    faces_north = np.tile((np.arange(5.0) * 30)[:, None], (1, 5))  # rises to the south (row grows southwards)
    assert np.allclose(terrain.hillshade(faces_north, 30, 30)[1:-1, 1:-1], lit)


# JSON export ---------------------------------------------------------------------------------
def test_json_export_null_and_no_nan(tmp_path):
    out = ex.write_json(tmp_path / "x.json", {"a": float("nan"), "b": [np.float64(1.5), np.inf], "c": np.int64(3)})
    txt = out.read_text()
    assert "NaN" not in txt and "Infinity" not in txt
    assert json.loads(txt) == {"a": None, "b": [1.5, None], "c": 3}


def test_hourly_payload_layout():
    g = pd.DataFrame({"A": [1.0, np.nan, 2.5]}, index=pd.date_range("2024-12-01", periods=3, freq="1h", tz="UTC"))
    bits = qc.qc_bits(g, [24])
    p = ex.hourly_payload(g, bits, "v")
    assert p["t0"] == "2024-12-01T00:00:00Z" and p["step_seconds"] == 3600 and p["n_hours"] == 3
    assert p["pm25"]["A"] == [1.0, None, 2.5] and p["qc"]["A"] == [0, 1, 0]


def test_station_geojson_lon_lat_order():
    st = stations(["A"])
    st.loc[0, ["lat", "lon"]] = [43.3, 76.9]
    summ = statistics.station_summary(pd.DataFrame({"A": [1.0, 2.0]}), 1)
    fc = ex.stations_geojson(st, summ, "flat_ge_24h")
    f = fc["features"][0]
    assert f["geometry"]["coordinates"] == [76.9, 43.3] and f["id"] == "A"
    assert isinstance(f["properties"]["elevation_m"], float)


def test_archive_extraction_skips_macos_and_blocks_traversal(tmp_path):
    import zipfile
    z = tmp_path / "a.zip"
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("proj/data.csv", "x")
        zf.writestr("__MACOSX/proj/._data.csv", "junk")
        zf.writestr("proj/.DS_Store", "junk")
    assert ingest.extract_archive(z, tmp_path / "out") == ["proj/data.csv"]
    with zipfile.ZipFile(z, "a") as zf:
        zf.writestr("../evil.txt", "x")
    with pytest.raises(DataError, match="Unsafe"):
        ingest.extract_archive(z, tmp_path / "out2")


# Station regression ---------------------------------------------------------------------------
def regression_stations(n=12, seed=1):
    rng = np.random.default_rng(seed)
    st = pd.DataFrame({"location_id": [f"S{i}" for i in range(n)], "name": [f"S{i}" for i in range(n)],
                       "lat": 43.2 + rng.uniform(0, 0.15, n), "lon": 76.85 + rng.uniform(0, 0.2, n),
                       "elevation_m": rng.uniform(650, 1200, n)})
    return st, rng


def test_regression_recovers_known_elevation_effect():
    st, rng = regression_stations()
    dist = regression.km_between(st["lat"], st["lon"], *regression.CITY_CENTER_LAT_LON)
    log_median = 6.0 - 0.3 * st["elevation_m"] / 100 - 0.02 * dist + rng.normal(0, 1e-6, len(st))
    medians = pd.Series(np.exp(log_median.to_numpy()), index=st["location_id"])
    res = regression.station_regression(regression.model_table(st, medians))
    e = res["full"]["elevation_per_100m"]
    assert e["coef_log"] == pytest.approx(-0.3, abs=1e-4)
    assert e["multiplier"] == pytest.approx(math.exp(-0.3), abs=1e-4)
    assert e["percent_change"] == pytest.approx(100 * (math.exp(-0.3) - 1), abs=1e-2)
    lo, hi = e["percent_change_ci95"]
    assert lo <= e["percent_change"] <= hi
    assert res["full"]["n"] == 12 and res["without_most_influential"]["n"] == 11


def test_regression_rejects_non_positive_median():
    st, _ = regression_stations(4)
    with pytest.raises(ValueError):
        regression.model_table(st, pd.Series([10.0, 5.0, 0.0, 8.0], index=st["location_id"]))


def test_distance_to_center_is_zero_at_center_and_about_11_km_per_tenth_degree_lat():
    lat, lon = regression.CITY_CENTER_LAT_LON
    assert regression.km_between(lat, lon, lat, lon) == 0
    assert regression.km_between(lat, lon, lat + 0.1, lon) == pytest.approx(11.12, abs=0.01)


def test_morans_i_detects_clustered_values_and_is_reproducible():
    lat = np.repeat([43.20, 43.30], 6) + np.tile(np.linspace(0, 0.01, 6), 2)
    lon = np.full(12, 76.9) + np.tile(np.linspace(0, 0.01, 6), 2)
    clustered = np.repeat([1.0, -1.0], 6)
    first = regression.morans_i(clustered, lat, lon, permutations=999)
    assert first["I"] > 0.5 and first["p_value"] < 0.01
    assert regression.morans_i(clustered, lat, lon, permutations=999) == first


def test_availability_follows_the_files_in_the_web_folder(tmp_path):
    assert availability(tmp_path) == {
        "satellite_no2": "not produced (run pipeline/satellite.py first)",
        "terrain_3d": "not produced (run pipeline/export_elevation_grid.py first)",
    }
    (tmp_path / "satellite").mkdir()
    (tmp_path / "satellite" / "index.json").write_text("{}")
    (tmp_path / "terrain").mkdir()
    (tmp_path / "terrain" / "elevation-3857.json").write_text("{}")
    assert availability(tmp_path) == {"satellite_no2": "available", "terrain_3d": "available"}
