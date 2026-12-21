"""Run the ground PM2.5 pipeline end to end.

    python -m pipeline.run_pipeline --config pipeline/config.yml

Stops with an error if any recomputed reference value disagrees with the research archive.
"""
from __future__ import annotations

import argparse
import datetime as dt
import platform
import subprocess
import sys
import tempfile
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd

from . import export_web as ex
from . import ingest, qc, regression, spatial, statistics, terrain
from .ingest import DataError

SOURCES = [
    {"id": "clarity", "name": "Historical Air Quality Measurements: Almaty, KZ (Kaggle, fichka)",
     "obtained_via": "Kaggle dataset, file air_quality_data.csv (archive data/raw/); hourly PM2.5 from "
                     "Clarity sensors, aggregated from OpenAQ",
     "links": ["https://www.kaggle.com/datasets/fichka/almaty-air-quality-history/data",
               "https://openaq.org"],
     "license": "MIT, as stated on the Kaggle dataset page",
     "license_status": "the raw CSV is not redistributed here; link to Kaggle instead"},
    {"id": "srtm", "name": "NASA SRTM GL1 (1 arc-second, about 30 m) DEM",
     "obtained_via": "OpenTopography, SRTM GL1 GeoTIFF (archive data/geographic/*.tif.zip)",
     "links": ["https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003", "https://doi.org/10.5069/G9445JDF",
               "https://portal.opentopography.org/"],
     "license": "SRTM GL1 is distributed without reuse restrictions by NASA LP DAAC; "
                "acknowledgement and citation are provided.",
     "license_status": "cite NASA SRTM and OpenTopography"},
    {"id": "osm_boundary", "name": "Almaty city boundary, OSM relation 2465058",
     "obtained_via": "archive data/geographic/almaty.geo.json",
     "links": ["https://www.openstreetmap.org/relation/2465058",
               "https://www.openstreetmap.org/copyright"],
     "license": "ODbL 1.0, attribution '© OpenStreetMap contributors'",
     "license_status": "attribution required on the map"},
    {"id": "research", "name": "Almaty PM2.5 analysis by Gaukhar Tashibayeva (Dec 2026 revision)",
     "obtained_via": "almaty_pm25_project_fixed.zip",
     "license": "author's own work",
     "license_status": "author's own work"},
]


def _git_commit(root: Path) -> str | None:
    try:
        return subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True,
                              text=True, check=True).stdout.strip() or None
    except Exception:
        return None


def _compare(name: str, got: float, want: float, tol: float, failures: list) -> dict:
    ok = abs(got - want) <= tol
    if not ok:
        failures.append(f"{name}: got {got!r}, archive {want!r}")
    return {"recomputed": got, "archive": want, "abs_diff": abs(got - want), "match": ok}


def run(config_path: str | Path) -> dict:
    cfg = ingest.load_config(config_path)
    root = Path(cfg["_repo_root"])
    period = ingest.period_from_config(cfg)
    qcfg, ref = cfg["qc"], cfg["reference"]
    web = root / cfg["output"]["web_dir"]
    failures: list[str] = []

    # ---- Extract ------------------------------------------------------------------------
    zip_path = root / cfg["archive"]["zip"]
    if not zip_path.exists():
        raise FileNotFoundError(f"Archive not found: {zip_path} (copy the ZIP there, see README)")
    zip_hash_before = ingest.sha256(zip_path)
    extract_dir = root / cfg["archive"]["extract_dir"]
    members = ingest.extract_archive(zip_path, extract_dir)
    arch = extract_dir / cfg["archive"]["root"]
    inp = {k: arch / v for k, v in cfg["inputs"].items()}

    stations = ingest.read_stations(inp["stations"])
    hourly = ingest.read_hourly(inp["hourly_clean"])
    validation = ingest.validate_hourly(hourly, stations, period)
    if len(stations) != ref["expected_stations"]:
        raise DataError(f"Expected {ref['expected_stations']} stations, found {len(stations)}")
    if period.n_hours != ref["expected_hours"]:
        raise DataError(f"Period has {period.n_hours} hours, expected {ref['expected_hours']}")

    station_ids = sorted(stations["location_id"])
    grid = ingest.to_grid(hourly, station_ids, period)

    # ---- QC -----------------------------------------------------------------------------
    scen_hours = qcfg["flat_run_scenarios"]
    bits = qc.qc_bits(grid, scen_hours)
    min_hours = qc.coverage_threshold(period.n_hours, qcfg["coverage_fraction"])
    default = qcfg["default_scenario"]

    scenarios = {}
    for name in qc.scenario_names(scen_hours):
        masked = qc.apply_scenario(grid, bits, name)
        flagged = int((grid.notna() & masked.isna()).to_numpy().sum())
        scenarios[name] = statistics.scenario_statistics(masked, flagged, stations, min_hours)

    default_masked = qc.apply_scenario(grid, bits, default)
    summary = statistics.station_summary(default_masked, min_hours)

    # Default scenario must reproduce the archive's final valid-only file exactly.
    final = ingest.read_hourly(inp["hourly_final"])
    mine = default_masked.stack().dropna().rename("pm25").reset_index()
    mine.columns = ["datetime", "location_id", "pm25"]
    a = mine.sort_values(["location_id", "datetime"]).reset_index(drop=True)
    b = final[["datetime", "location_id", "pm25"]].sort_values(["location_id", "datetime"]).reset_index(drop=True)
    final_match = len(a) == len(b) and a["location_id"].equals(b["location_id"]) \
        and a["datetime"].equals(b["datetime"]) and np.array_equal(a["pm25"].to_numpy(), b["pm25"].to_numpy())
    if not final_match:
        failures.append(f"{default} valid hours differ from archive final CSV ({len(a)} vs {len(b)} rows)")

    # Station medians and hours vs archive station table
    st_idx = stations.set_index("location_id")
    med_diff = (summary["median_pm25"] - st_idx.loc[summary.index, "median"]).abs().max()
    hrs_equal = (summary["n_valid_hours"] == st_idx.loc[summary.index, "n_valid_hours"]).all()
    if med_diff > ref["stat_tolerance"] or not hrs_equal:
        failures.append(f"station medians/hours differ from archive (max median diff {med_diff})")

    # ---- Spatial ------------------------------------------------------------------------
    with tempfile.TemporaryDirectory() as tmp:
        dem = ingest.read_dem_from_zip(inp["dem_zip"], Path(tmp))
        dem_meta = spatial.dem_info(dem)
        elev = spatial.check_elevations(stations, dem, ref["elevation_tolerance_m"])
        terrain_meta = terrain.build_hillshade(dem, web / "terrain", cfg["terrain"], {
            "dataset": "SRTM GL1 1 arc-second", "file": dem.name, "crs": dem_meta["crs"],
            "resolution_deg": dem_meta["resolution_deg"], "nodata": dem_meta["nodata"],
            "bounds_epsg4326": dem_meta["bounds"], "license_source_id": "srtm"})
    boundary, b_report = spatial.load_boundary(inp["boundary"])
    inside = spatial.stations_inside(b_report["_geom"], stations)
    db = dem_meta["bounds"]
    bb = b_report["bbox"]
    boundary_in_dem = bb[0] >= db["west"] and bb[1] >= db["south"] and bb[2] <= db["east"] and bb[3] <= db["north"]

    # ---- Reference comparison -----------------------------------------------------------
    refdf = pd.read_csv(inp["reference_scenarios"])
    ref_rows = {"baseline": "unmasked_coverage_70pct",
                **{f"flat_ge_{n}h": f"flat_ge_{n}h_coverage_70pct" for n in scen_hours}}
    tol = ref["stat_tolerance"]
    comparison = {}
    for name, row_id in ref_rows.items():
        r = refdf.set_index("scenario").loc[row_id]
        s = scenarios[name]
        c = {
            "archive_row": row_id,
            "stations": {"recomputed": s["stations"], "archive": int(r["stations"]),
                         "match": s["stations"] == int(r["stations"])},
            "flagged_hours": {"recomputed": s["flagged_hours"], "archive": int(r["flagged_hours"]),
                              "match": s["flagged_hours"] == int(r["flagged_hours"])},
            "spearman_rho": _compare(f"{name} rho", s["spearman_elevation_vs_median"]["rho"], float(r["spearman_rho"]), tol, failures),
            "spearman_p": _compare(f"{name} p", s["spearman_elevation_vs_median"]["p_value"], float(r["spearman_p"]), tol, failures),
            "kruskal_H": _compare(f"{name} KW H", s["kruskal_wallis_zone"]["H"], float(r["kw_H"]), tol, failures),
            "kruskal_p": _compare(f"{name} KW p", s["kruskal_wallis_zone"]["p_value"], float(r["kw_p"]), tol, failures),
        }
        for k in ("stations", "flagged_hours"):
            if not c[k]["match"]:
                failures.append(f"{name} {k}: {c[k]}")
        comparison[name] = c

    # ---- Station regression (archive step 23) ---------------------------------------------
    included = summary[summary["passes_coverage"]]["median_pm25"]
    reg_table = regression.model_table(stations, included)
    reg = regression.station_regression(reg_table)
    reg["archive_agreement"] = compare_regression(reg, reg_table, inp["regression_reference"], tol, failures)

    # ---- Data findings (reported, not silently fixed) ------------------------------------
    sd = grid.std()
    upstream = pd.read_csv(inp["upstream_exclusions"], dtype={"location_id": str})
    excluded_upstream = upstream[~upstream["location_id"].isin(station_ids)]
    findings = []
    if not boundary_in_dem:
        findings.append(f"City boundary extends beyond the DEM (boundary bbox {bb}, DEM south edge "
                        f"{db['south']:.4f}); hillshade does not cover the southern tip of the city.")
    if len(inside) != len(stations):
        findings.append(f"{len(stations) - len(inside)} stations lie outside the city boundary.")
    if "relativehumidity" in hourly and hourly["relativehumidity"].isna().all():
        findings.append("The relative humidity column in the downloaded dataset is empty, so no additional "
                        "humidity correction was applied in this project. The source file does not document "
                        "which Clarity calibration product was exported, so absolute concentrations are treated "
                        "as indicative. Station-to-station differences are used as indicative spatial patterns, "
                        "but they may still be affected by humidity and sensor-specific bias.")
    low_sd = sd[sd < qcfg["dead_sensor_sd"]]
    if len(low_sd):
        findings.append(f"Possible dead sensors (SD < {qcfg['dead_sensor_sd']}): {low_sd.index.tolist()}")
    findings.append("Archive script 16 uses a 1500-hour threshold, not 70% (1512). This pipeline uses 1512; "
                    f"lowest station has {int(summary['n_valid_hours'].min())} valid hours, so the set is unchanged.")
    findings.append(f"{len(upstream)} stations met the archive's coverage threshold; the final set has "
                    f"{len(station_ids)}. Excluded by archive step 04: "
                    f"{'; '.join(excluded_upstream['name'])}.")
    if validation["negative_values_quarantined"]:
        findings.append(f"{len(validation['negative_values_quarantined'])} negative PM2.5 values quarantined.")

    # ---- Load (web outputs) --------------------------------------------------------------
    version_ = cfg["dataset_version"]
    period_json = {"start_utc": qc.iso(period.start), "end_utc_exclusive": qc.iso(period.end),
                   "hours": period.n_hours, "interval_rule": "half-open [start, end), UTC"}
    ex.write_json(web / "stations.geojson", ex.stations_geojson(stations, summary, default))
    ex.write_json(web / "boundary.geojson", boundary, compact=True)
    ex.write_json(web / "pm25" / "hourly.json", ex.hourly_payload(grid, bits, version_), compact=True)

    sp = scenarios[default]["spearman_elevation_vs_median"]
    ex.write_json(web / "pm25" / "baseline-summary.json", {
        "dataset_version": version_, "period": period_json, "metric": "median of hourly PM2.5 per station",
        "unit": "µg/m³", "default_scenario": default,
        "coverage_rule": f"station included if valid hours >= ceil({qcfg['coverage_fraction']} x {period.n_hours}) = {min_hours}",
        "reference_statistics": {
            "spearman_elevation_vs_median_pm25": sp,
            "kruskal_wallis_by_zone": scenarios[default]["kruskal_wallis_zone"],
            "archive_agreement": comparison[default],
            "note": "Association, not causation: elevation is probably linked with unmeasured factors "
                    "such as inversions, wind and emission sources.",
        },
        "stations": [{"station_id": sid, **{k: summary.loc[sid, k] for k in summary.columns},
                      "elevation_m": float(st_idx.loc[sid, "elevation_m"]), "zone": st_idx.loc[sid, "zone"]}
                     for sid in summary.sort_values("median_pm25", ascending=False).index],
    })
    ex.write_json(web / "findings" / "elevation-regression.json", {
        "dataset_version": version_, "period": period_json, "qc_scenario": default,
        "response": "station median of hourly PM2.5, winter 2024/25 (µg/m³), log-transformed",
        **reg,
        "interpretation": [
            "Association, not proof of cause: the model adjusts for distance to the city center only.",
            "Possible reasons, not tested here: winter temperature inversions, wind and where "
            "emissions come from.",
            "Relative humidity data were not available in the downloaded dataset, so no additional "
            "humidity correction was applied in this project. The source file does not document which "
            "Clarity calibration product was exported, so absolute concentrations are treated as "
            "indicative. Station-to-station differences are used as indicative spatial patterns, but they "
            "may still be affected by humidity and sensor-specific bias.",
        ],
        "source": "Recomputed by pipeline/regression.py from the pipeline's own station medians and SRTM "
                  "elevations; checked against archive script scripts/23_station_regression.py.",
    })
    runs = {f"flat_ge_{n}h": {sid: qc.flat_runs(grid[sid].to_numpy(), grid.index, n) for sid in station_ids}
            for n in scen_hours}
    ex.write_json(web / "pm25" / "qc-summary.json", {
        "dataset_version": version_, "period": period_json,
        "thresholds": {"season_min_valid_hours": min_hours, "coverage_fraction": qcfg["coverage_fraction"],
                       "daily_min_valid_hours": qc.coverage_threshold(24, qcfg["daily_coverage_fraction"]),
                       "flat_run_hours": scen_hours,
                       "flat_run_rule": "exact equal finite values in consecutive hours; a missing hour or change ends a run; no rounding",
                       "two_criteria_note": "Seasonal inclusion uses the full winter; any sub-period uses its own 70% local coverage."},
        "default_scenario": default,
        "input_validation": validation,
        "upstream_station_exclusions": [
            {"station_id": r.location_id, "name": r.name,
             "reason": "dead sensor (SD ~ 0)" if r.dead_sensor else
                       f"inconsistent with network (Spearman rho vs network median {r.rho_vs_network_median:.3f} < 0.2)"
                       if r.inconsistent_with_network else
                       "frequent implausible spikes (P95/median >= 4), left out by hand in archive step 04"}
            for r in excluded_upstream.itertuples()],
        "scenarios": {k: {kk: vv for kk, vv in v.items()} for k, v in scenarios.items()},
        "archive_comparison": comparison,
        "default_scenario_matches_archive_final_csv": final_match,
        "flat_runs": runs,
        "station_coverage": {sid: {name: int(qc.apply_scenario(grid, bits, name)[sid].notna().sum())
                                   for name in scenarios} for sid in station_ids},
        "findings": findings,
    })

    # Manifest last, so it can hash every output.
    zip_hash_after = ingest.sha256(zip_path)
    if zip_hash_after != zip_hash_before:
        failures.append("Archive ZIP changed during the run")
    outputs = sorted(p for p in web.rglob("*") if p.is_file() and p.name != "manifest.json")
    manifest = {
        "dataset_version": version_,
        "generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": "ok" if not failures else "failed",
        "time": {"zone": "UTC", "format": "ISO 8601", **period_json},
        "crs": {"vector": "EPSG:4326, [longitude, latitude]", "hillshade": cfg["terrain"]["web_crs"],
                "source_dem": dem_meta["crs"]},
        "files": [ex.file_record(p, web) for p in outputs],
        "schemas": {"pm25/hourly.json": "pm25-hourly/v1: t0 + i*3600 s, null = missing, qc bit flags"},
        "inputs": {
            "archive": {"file": zip_path.name, "sha256": zip_hash_before, "bytes": zip_path.stat().st_size,
                        "unchanged_after_run": zip_hash_after == zip_hash_before},
            "files": [{"key": k, "archive_path": v, **{kk: vv for kk, vv in ex.file_record(arch / v, arch).items() if kk != "path"}}
                      for k, v in cfg["inputs"].items()],
            "archive_members_extracted": len(members),
        },
        "sources": SOURCES,
        "pipeline": {"config": Path(cfg["_config_path"]).relative_to(root).as_posix(),
                     "git_commit": _git_commit(root), "python": platform.python_version(),
                     "packages": {p: version(p) for p in ["numpy", "pandas", "scipy", "rasterio", "shapely", "Pillow"]}},
        "availability": availability(web),
    }
    ex.write_json(web / "manifest.json", manifest)
    write_validation_md(root / cfg["output"]["docs_dir"] / "validation.md", manifest, comparison,
                        scenarios, default, elev, b_report, inside, dem_meta, findings, final_match, min_hours, reg)

    if failures:
        raise DataError("Reference checks failed:\n  " + "\n  ".join(failures))
    return {"manifest": manifest, "scenarios": scenarios, "comparison": comparison, "findings": findings,
            "summary": summary, "elevations": elev, "final_match": final_match, "default": default,
            "regression": reg}


def availability(web: Path) -> dict:
    """Products made by the separate satellite and elevation-grid steps, as found in the web folder."""
    def status(path: Path, step: str) -> str:
        return "available" if path.is_file() else f"not produced (run {step} first)"
    return {"satellite_no2": status(web / "satellite" / "index.json", "pipeline/satellite.py"),
            "terrain_3d": status(web / "terrain" / "elevation-3857.json", "pipeline/export_elevation_grid.py")}


def compare_regression(reg: dict, table: pd.DataFrame, archive_csv: Path, tol: float, failures: list) -> dict:
    """Refit the model on the archive's own step-23 table and require the same answer."""
    arch = pd.read_csv(archive_csv, dtype={"location_id": str})
    arch_table = regression.model_table(arch[["location_id", "name", "lat", "lon", "elevation_m"]],
                                        arch.set_index("location_id")["median"])
    arch_reg = regression.station_regression(arch_table)
    mine, theirs = reg["full"], arch_reg["full"]
    checks = {
        "n": _compare("regression n", mine["n"], theirs["n"], 0, failures),
        "elevation_coef": _compare("regression elevation coef", mine["elevation_per_100m"]["coef_log"],
                                   theirs["elevation_per_100m"]["coef_log"], tol, failures),
        "distance_coef": _compare("regression distance coef", mine["distance_per_km"]["coef_log"],
                                  theirs["distance_per_km"]["coef_log"], tol, failures),
        "r_squared": _compare("regression R2", mine["r_squared"], theirs["r_squared"], tol, failures),
        "morans_i": _compare("residual Moran's I", reg["residual_morans_i"]["I"],
                             arch_reg["residual_morans_i"]["I"], tol, failures),
        "morans_p": _compare("residual Moran's p", reg["residual_morans_i"]["p_value"],
                             arch_reg["residual_morans_i"]["p_value"], tol, failures),
        "without_most_influential_coef": _compare(
            "regression coef without most influential station",
            reg["without_most_influential"]["elevation_per_100m"]["coef_log"],
            arch_reg["without_most_influential"]["elevation_per_100m"]["coef_log"], tol, failures),
    }
    dist = (table.set_index("station_id")["dist_center_km"]
            - arch.set_index("location_id").loc[table["station_id"], "dist_centre_km"]).abs().max()
    checks["distance_to_center_max_abs_diff_km"] = float(dist)
    if dist > tol:
        failures.append(f"distance to center differs from archive step 23 by {dist} km")
    return {"archive_table": "outputs/23_station_regression_data.csv", "checks": checks}


def regression_lines(reg: dict) -> list[str]:
    def effect(m):
        e = m["elevation_per_100m"]
        lo, hi = e["percent_change_ci95"]
        return f"{e['percent_change']:+.1f}% per +100 m (95% CI {lo:+.1f}% to {hi:+.1f}%), R² = {m['r_squared']:.3f}, n = {m['n']}"
    mi, most = reg["residual_morans_i"], reg["most_influential_station"]
    checks = reg["archive_agreement"]["checks"].values()
    return [f"{reg['model']}; {reg['standard_errors']}.", "",
            f"- All stations: {effect(reg['full'])}",
            f"- Without {most['name']} (largest Cook's distance, {most['cooks_distance']:.3f}): "
            f"{effect(reg['without_most_influential'])}",
            f"- Residual Moran's I = {mi['I']:.3f} (expected {mi['expected_I']:.3f}), permutation p = {mi['p_value']:.3f}",
            "- Same coefficients, R² and Moran's I when refitted on the archive's own step-23 table: "
            + ("yes" if all(c["match"] for c in checks if isinstance(c, dict)) else "NO")]


def write_validation_md(path, manifest, comparison, scenarios, default, elev, b_report, inside, dem_meta,
                        findings, final_match, min_hours, reg):
    lines = ["# Validation: ground PM2.5 (generated by the pipeline)", "",
             f"Dataset `{manifest['dataset_version']}`, generated {manifest['generated_utc']}. "
             f"Archive SHA-256 `{manifest['inputs']['archive']['sha256']}` (unchanged after run: "
             f"{manifest['inputs']['archive']['unchanged_after_run']}).", "",
             "## Reference statistics (recomputed vs archive `scenario_statistics.csv`, coverage 70% = "
             f"{min_hours} h)", "",
             "| Scenario | Stations | Flagged hours | Spearman ρ | p | KW H | KW p | Match |",
             "|---|---:|---:|---:|---:|---:|---:|---|"]
    for name, c in comparison.items():
        s = scenarios[name]
        ok = all(v["match"] for v in c.values() if isinstance(v, dict))
        lines.append(f"| {name}{' (default)' if name == default else ''} | {s['stations']} | {s['flagged_hours']} | "
                     f"{c['spearman_rho']['recomputed']:.10f} | {c['spearman_p']['recomputed']:.6e} | "
                     f"{c['kruskal_H']['recomputed']:.6f} | {c['kruskal_p']['recomputed']:.6f} | {'yes' if ok else 'NO'} |")
    lines += ["", f"Default scenario valid hours identical to archive `clarity_winter2024_25_final.csv`: **{final_match}** "
              f"({scenarios[default]['retained_valid_hours']} station-hours).", "",
              "## Elevations", "",
              f"Recomputed from the DEM for all {len(elev)} stations; max |difference| vs archive = "
              f"{elev['diff_m'].abs().max():.1f} m. Range {elev['elevation_dem_m'].min():.0f}–{elev['elevation_dem_m'].max():.0f} m.", "",
              f"DEM: {dem_meta['crs']}, {dem_meta['width']}×{dem_meta['height']}, {dem_meta['dtype']}, NoData {dem_meta['nodata']}, "
              f"bounds {dem_meta['bounds']}.", "",
              "## Boundary", "",
              f"{b_report['geometry_type']} with {b_report['parts']} parts, valid; bbox {b_report['bbox']}. "
              f"Stations inside: {len(inside)} of {len(elev)}.", "",
              "## Station regression (archive step 23)", ""] + regression_lines(reg) + [
              "", "## Findings", ""] + [f"- {f}" for f in findings] + [
              "", "## Manual checks in QGIS", "",
              "1. Open `stations.geojson`, `boundary.geojson` and the original DEM; confirm 5 stations sit on the right streets.",
              "2. Add `terrain/hillshade.png` (CRS EPSG:3857, world file alongside) and check it lines up with the DEM.", ""]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines), encoding="utf-8")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=str(Path(__file__).with_name("config.yml")))
    args = ap.parse_args(argv)
    try:
        res = run(args.config)
    except DataError as e:
        print(f"PIPELINE FAILED: {e}", file=sys.stderr)
        return 1
    d = res["default"]
    sp = res["scenarios"][d]["spearman_elevation_vs_median"]
    print(f"OK  scenario={d}  stations={res['scenarios'][d]['stations']}  rho={sp['rho']:.10f}  "
          f"p={sp['p_value']:.6e}  n={sp['n']}  final_csv_match={res['final_match']}")
    for f in res["findings"]:
        print("  finding:", f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
