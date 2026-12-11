"""Integration tests on the real research archive. Skipped if the archive is absent,
e.g. in public CI. Outputs go to a temporary folder, not to web/public/data."""
import json
from pathlib import Path

import pytest
import yaml

from pipeline import ingest
from pipeline.run_pipeline import run

REPO = Path(__file__).resolve().parents[2]
CFG = REPO / "pipeline" / "config.yml"
cfg0 = yaml.safe_load(CFG.read_text())
ZIP = REPO / cfg0["archive"]["zip"]

pytestmark = pytest.mark.skipif(not ZIP.exists(), reason="research archive not present")


@pytest.fixture(scope="module")
def result(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("run")
    cfg = dict(cfg0)
    cfg["archive"] = {**cfg0["archive"], "zip": str(ZIP), "extract_dir": str(tmp / "extracted")}
    cfg["output"] = {"web_dir": str(tmp / "web"), "docs_dir": str(tmp / "docs")}
    (tmp / "pipeline").mkdir()
    (tmp / "pipeline" / "config.yml").write_text(yaml.safe_dump(cfg))
    before = ingest.sha256(ZIP)
    res = run(tmp / "pipeline" / "config.yml")
    res["_tmp"] = tmp
    res["_zip_before"] = before
    return res


def test_archive_untouched(result):
    assert ingest.sha256(ZIP) == result["_zip_before"]
    assert result["manifest"]["inputs"]["archive"]["unchanged_after_run"]


def test_default_is_29_station_final_set(result):
    s = result["scenarios"]["flat_ge_24h"]
    assert s["stations"] == 29 and s["flagged_hours"] == 725 and s["retained_valid_hours"] == 61915
    assert result["final_match"]


def test_reference_spearman_reproduced(result):
    sp = result["scenarios"]["flat_ge_24h"]["spearman_elevation_vs_median"]
    assert sp["n"] == 29
    assert sp["rho"] == pytest.approx(-0.6738916256157633, abs=1e-8)
    assert sp["p_value"] == pytest.approx(6.135158527387855e-05, abs=1e-8)


@pytest.mark.parametrize("name,flagged", [("baseline", 0), ("flat_ge_48h", 468), ("flat_ge_72h", 130)])
def test_other_scenarios_regress(result, name, flagged):
    assert result["scenarios"][name]["flagged_hours"] == flagged
    assert all(v["match"] for v in result["comparison"][name].values() if isinstance(v, dict))


def test_elevations_and_zones(result):
    e = result["elevations"]
    assert len(e) == 29 and e["diff_m"].abs().max() == 0
    assert e["elevation_dem_m"].min() == 670 and e["elevation_dem_m"].max() == 1203


def test_web_outputs(result):
    web = result["_tmp"] / "web"
    st = json.loads((web / "stations.geojson").read_text())
    assert len(st["features"]) == 29
    assert len({f["properties"]["zone"] for f in st["features"]}) == 7
    for f in st["features"]:
        lon, lat = f["geometry"]["coordinates"]
        assert 76.6 < lon < 77.3 and 43.0 < lat < 43.5 and isinstance(f["id"], str)
    h = json.loads((web / "pm25" / "hourly.json").read_text())
    assert h["t0"] == "2024-12-01T00:00:00Z" and h["n_hours"] == 2160
    assert all(len(v) == 2160 for v in h["pm25"].values()) and len(h["pm25"]) == 29
    assert sum(1 for q in h["qc"].values() for b in q if b & 2) == 725
    for name in ["boundary.geojson", "manifest.json", "pm25/baseline-summary.json",
                 "pm25/qc-summary.json", "terrain/metadata.json", "terrain/hillshade.png"]:
        assert (web / name).exists(), name
    for p in web.rglob("*.json"):
        t = p.read_text()
        assert "NaN" not in t and "Infinity" not in t, p
    man = json.loads((web / "manifest.json").read_text())
    assert man["status"] == "ok" and all(len(f["sha256"]) == 64 for f in man["files"])


def test_station_regression_matches_archive_step_23(result):
    reg = result["regression"]
    full, without = reg["full"], reg["without_most_influential"]
    e = full["elevation_per_100m"]
    assert full["n"] == 29
    assert e["percent_change"] == pytest.approx(-26.589, abs=1e-3)
    assert e["percent_change_ci95"] == pytest.approx([-35.449, -16.514], abs=1e-3)
    assert full["r_squared"] == pytest.approx(0.50257, abs=1e-5)
    assert reg["most_influential_station"]["name"] == "School 175"
    assert without["n"] == 28
    assert without["elevation_per_100m"]["percent_change"] == pytest.approx(-23.555, abs=1e-3)
    assert without["r_squared"] == pytest.approx(0.69801, abs=1e-5)
    assert reg["residual_morans_i"]["p_value"] == pytest.approx(0.1989, abs=1e-9)
    assert all(c["match"] for c in reg["archive_agreement"]["checks"].values() if isinstance(c, dict))


def test_findings_json_written(result):
    d = json.loads((result["_tmp"] / "web" / "findings" / "elevation-regression.json").read_text())
    assert d["full"]["n"] == 29 and d["qc_scenario"] == "flat_ge_24h"
    assert "not proof of cause" in d["interpretation"][0]
