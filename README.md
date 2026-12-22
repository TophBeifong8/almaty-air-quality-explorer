# Almaty Air Quality Explorer

An interactive map of winter air pollution in Almaty, Kazakhstan. It looks at how fine particulate
matter (PM2.5) from 29 low-cost sensor stations changes with terrain, and adds Sentinel-5P satellite
NO2 for a city-wide seasonal view.

**Live demo:** https://almaty-air-quality-explorer.gaukhartashibayeva.workers.dev

**Main result:** winter 2024/25 median PM2.5 is **26.6 % lower per 100 m of elevation**
(95 % CI −35 % to −17 %, n = 29, adjusted for distance to the city center). Spearman's
ρ between station elevation and median PM2.5 is −0.67 (p = 6×10⁻⁵).

![Map view](docs/screenshots/map.png)

| Findings | Satellite NO2, winter 2024/25 |
|---|---|
| ![Findings page](docs/screenshots/findings.png) | ![NO2 layer](docs/screenshots/no2.png) |

## What is in the app

- 2D map and 3D scene (ArcGIS Maps SDK for JavaScript) with the stations colored by median PM2.5
  for any date range in the winter, over an SRTM hillshade or an ArcGIS basemap
- Daily city median for the whole winter; drag across it to pick a period
- Station details: hourly or daily time series, share of valid hours
- Elevation vs PM2.5 scatter plot and Spearman's ρ, recomputed in the browser for the chosen period
  and quality-control rule
- Findings page with the station-level regression and its diagnostics
- Sentinel-5P tropospheric NO2 for winter 2024/25 and summer 2024, clipped to the city boundary

## Repository layout

| Folder | Contents |
|---|---|
| `web/` | The web app: React, TypeScript, Vite, ArcGIS Maps SDK, Chart.js |
| `web/public/data/` | Processed data the app reads (station medians and hourly series, hillshade, elevation grid, NO2 rasters) |
| `pipeline/` | Python pipeline that builds `web/public/data/` and checks the PM2.5 results against the original analysis |
| `gee/` | Google Earth Engine script for the Sentinel-5P NO2 export |
| `docs/` | Station selection table, validation report written by the pipeline, screenshots |

## Running the web app

You need [Node.js](https://nodejs.org/) 20.19 or newer.

```bash
cd web
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173/). The processed data is already in
`web/public/data/`, so nothing else is required.

ArcGIS basemaps are optional. Without a key the map uses the project's own hillshade. To turn
them on, copy `web/.env.example` to `web/.env` and set `VITE_ARCGIS_API_KEY` to an
[ArcGIS Location Platform](https://location.arcgis.com/) API key with the Basemap styles privilege.
`.env` is git-ignored.

Other commands in `web/`: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`
(static site in `web/dist/`).

The app has three pages: `/` (map), `/findings` and `/data`. A static host has to answer unknown
paths with `index.html`; for Cloudflare this is set in `web/wrangler.jsonc`, and `npx wrangler deploy`
after the build publishes the site.

## Data

The raw hourly sensor data is not stored here. It comes from the Kaggle dataset
[Historical Air Quality Measurements: Almaty, KZ](https://www.kaggle.com/datasets/fichka/almaty-air-quality-history/data)
(file `air_quality_data.csv`, Clarity sensors via OpenAQ). Download it from Kaggle if you want the
original records.

The pipeline starts from my earlier analysis of that file (station selection, cleaned hourly
tables, the SRTM tile and the city boundary), kept as a private research archive. That first
preprocessing of the Kaggle CSV was done outside this repository, so the analysis cannot yet be
repeated end to end from the raw file alone. [docs/station-selection.md](docs/station-selection.md)
lists all 34 stations that passed the coverage check and why each one was kept or left out.

With the archive in `data/private/research_archive/`, the processed data can be rebuilt with:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r pipeline/requirements.txt
python -m pipeline.satellite --config pipeline/config.yml   # needs the Earth Engine exports, see gee/README.md
python -m pipeline.export_elevation_grid                     # elevation grid for the 3D view
python -m pipeline.run_pipeline --config pipeline/config.yml
python -m pytest pipeline/tests
```

The satellite and elevation-grid steps go first because the main step writes checksums of every output file to
`web/public/data/manifest.json`. The run stops if any recomputed value differs from the archive. Results of the last run are in
[docs/validation.md](docs/validation.md). Without the archive, the unit tests still run and the
integration tests are skipped.

## Method in short

- Period: 2024-12-01 to 2025-02-28, hourly, UTC.
- Quality control: missing hours stay missing; runs of the same value for 24 hours or more are
  removed. A station counts in a period only with at least 70 % valid hours.
- Each station is summarized by its median. Elevation is sampled from SRTM GL1 (30 m).
- Regression: OLS on 29 stations, log(median PM2.5) ~ elevation + distance to the center, HC3
  standard errors. Leaving out the most influential station gives −23.6 % per 100 m. No
  statistically significant residual spatial autocorrelation was detected with this test
  (Moran's I = −0.07, p = 0.20).
- This is an association, not a causal estimate. Elevation is probably linked with factors the
  project does not measure, such as inversion depth, wind and where emissions come from. The
  sensors are low-cost optical sensors. Relative humidity data were not available in the downloaded
  dataset, so no additional humidity correction was applied in this project, and the source file
  does not document which Clarity calibration product was exported. Absolute concentrations are
  therefore treated as indicative. Station-to-station differences are used as indicative spatial
  patterns, but they may still be affected by humidity and sensor-specific bias.

## Data sources

- PM2.5: [Kaggle, Historical Air Quality Measurements: Almaty, KZ](https://www.kaggle.com/datasets/fichka/almaty-air-quality-history/data) (fichka), Clarity sensors via [OpenAQ](https://openaq.org)
- Terrain: NASA SRTM GL1 v3 ([doi:10.5067/MEaSUREs/SRTM/SRTMGL1.003](https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003)), downloaded from [OpenTopography](https://portal.opentopography.org/) ([doi:10.5069/G9445JDF](https://doi.org/10.5069/G9445JDF))
- NO2: [Sentinel-5P OFFL L3 NO2](https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S5P_OFFL_L3_NO2) in Google Earth Engine. Contains modified Copernicus Sentinel data (2024–2025)
- City boundary: [OpenStreetMap](https://www.openstreetmap.org/relation/2465058), © OpenStreetMap contributors
- Basemaps: Esri ArcGIS Basemap Styles

More detail in [DATA_SOURCES.md](DATA_SOURCES.md).

## Author

Gaukhar Tashibayeva, 2026. Code under the [MIT license](LICENSE); the data keep the terms of
their sources.
