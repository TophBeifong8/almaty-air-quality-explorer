"""Extract: config loading, safe archive extraction, hashing and validated reads."""
from __future__ import annotations

import hashlib
import shutil
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

import numpy as np
import pandas as pd
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent


class DataError(ValueError):
    """Input data breaks a data rule. The pipeline stops instead of guessing."""


@dataclass(frozen=True)
class Period:
    start: pd.Timestamp  # inclusive, UTC
    end: pd.Timestamp    # exclusive, UTC

    @property
    def hours(self) -> pd.DatetimeIndex:
        return pd.date_range(self.start, self.end, freq="1h", inclusive="left")

    @property
    def n_hours(self) -> int:
        return int((self.end - self.start) / pd.Timedelta(hours=1))

    def contains(self, ts: pd.Series) -> pd.Series:
        return (ts >= self.start) & (ts < self.end)


def load_config(path: str | Path) -> dict:
    path = Path(path).resolve()
    with open(path, encoding="utf-8") as f:
        cfg = yaml.safe_load(f)
    cfg["_config_path"] = str(path)
    cfg["_repo_root"] = str(path.parent.parent)
    return cfg


def repo_path(cfg: dict, rel: str) -> Path:
    return Path(cfg["_repo_root"]) / rel


def period_from_config(cfg: dict) -> Period:
    p = Period(pd.Timestamp(cfg["period"]["start"]).tz_convert("UTC"),
               pd.Timestamp(cfg["period"]["end"]).tz_convert("UTC"))
    if p.end <= p.start:
        raise DataError("period.end must be after period.start")
    return p


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _skip_member(name: str) -> bool:
    parts = PurePosixPath(name).parts
    return (not parts or parts[0] == "__MACOSX" or parts[-1] == ".DS_Store"
            or parts[-1].startswith("._"))


def extract_archive(zip_path: Path, dest: Path) -> list[str]:
    """Extract a fresh copy of the archive, skipping macOS metadata and unsafe paths."""
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    extracted = []
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            if info.is_dir() or _skip_member(info.filename):
                continue
            target = (dest / info.filename).resolve()
            if dest.resolve() not in target.parents:
                raise DataError(f"Unsafe path in archive: {info.filename}")
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info) as src, open(target, "wb") as out:
                shutil.copyfileobj(src, out)
            extracted.append(info.filename)
    return sorted(extracted)


def read_dem_from_zip(zip_path: Path, dest_dir: Path) -> Path:
    """Unpack the single GeoTIFF from the DEM ZIP (ignoring __MACOSX)."""
    with zipfile.ZipFile(zip_path) as z:
        tifs = [n for n in z.namelist()
                if n.lower().endswith((".tif", ".tiff")) and not _skip_member(n)]
        if len(tifs) != 1:
            raise DataError(f"Expected exactly one GeoTIFF in {zip_path.name}, found {tifs}")
        out = dest_dir / PurePosixPath(tifs[0]).name
        out.write_bytes(z.read(tifs[0]))
    return out


STATION_COLUMNS = {"location_id", "name", "lat", "lon", "zone", "elevation_m"}
HOURLY_COLUMNS = {"datetime", "location_id", "pm25"}


def read_stations(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = STATION_COLUMNS - set(df.columns)
    if missing:
        raise DataError(f"Station table missing columns: {sorted(missing)}")
    df["location_id"] = df["location_id"].astype(str)
    validate_stations(df)
    return df


def validate_stations(df: pd.DataFrame) -> None:
    dup = df["location_id"][df["location_id"].duplicated()]
    if len(dup):
        raise DataError(f"Duplicate station IDs: {sorted(dup)}")
    for col in ("lat", "lon", "elevation_m"):
        bad = ~np.isfinite(pd.to_numeric(df[col], errors="coerce"))
        if bad.any():
            raise DataError(f"Non-numeric {col} for stations {df.loc[bad, 'location_id'].tolist()}")
    bad = ~df["lat"].between(-90, 90) | ~df["lon"].between(-180, 180)
    if bad.any():
        raise DataError(f"Invalid lon/lat for stations {df.loc[bad, 'location_id'].tolist()}")


def read_hourly(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, dtype={"location_id": str})
    missing = HOURLY_COLUMNS - set(df.columns)
    if missing:
        raise DataError(f"Hourly file missing columns: {sorted(missing)}")
    df["datetime"] = pd.to_datetime(df["datetime"], utc=True, errors="raise")
    # Non-numeric text is an error, not a silent NaN.
    num = pd.to_numeric(df["pm25"], errors="coerce")
    bad_text = num.isna() & df["pm25"].notna()
    if bad_text.any():
        raise DataError(f"{int(bad_text.sum())} non-numeric pm25 values")
    df["pm25"] = num.astype(float)
    if np.isinf(df["pm25"]).any():
        raise DataError("Infinite pm25 values")
    return df


def validate_hourly(df: pd.DataFrame, stations: pd.DataFrame, period: Period) -> dict:
    """Checks the hourly table. Raises on hard errors, returns a report of soft findings."""
    dups = df.duplicated(["location_id", "datetime"])
    if dups.any():
        raise DataError(f"{int(dups.sum())} duplicate station-hour rows")
    unknown = sorted(set(df["location_id"]) - set(stations["location_id"]))
    if unknown:
        raise DataError(f"Unknown station IDs in hourly data: {unknown}")
    if (df["datetime"].dt.minute.ne(0) | df["datetime"].dt.second.ne(0)).any():
        raise DataError("Timestamps not on the hour")
    outside = ~period.contains(df["datetime"])
    negative = df.loc[df["pm25"] < 0, ["location_id", "datetime", "pm25"]]
    return {
        "rows": int(len(df)),
        "rows_outside_period_dropped": int(outside.sum()),
        "negative_values_quarantined": [
            {"station_id": r.location_id, "datetime_utc": r.datetime.isoformat(), "pm25": r.pm25}
            for r in negative.itertuples()],
        "stations_without_observations": sorted(set(stations["location_id"]) - set(df["location_id"])),
    }


def to_grid(df: pd.DataFrame, station_ids: list[str], period: Period) -> pd.DataFrame:
    """Station x hour matrix of PM2.5 over the full period; missing hours are NaN (never 0).

    Negative values are set to NaN here (quarantined and listed by validate_hourly)."""
    d = df.loc[period.contains(df["datetime"])]
    wide = d.pivot(index="datetime", columns="location_id", values="pm25")
    wide = wide.reindex(index=period.hours, columns=station_ids)
    wide.index.name = "datetime"
    return wide.where(~(wide < 0))
