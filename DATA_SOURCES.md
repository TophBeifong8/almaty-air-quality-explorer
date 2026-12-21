# Data sources

| Data | Source | Used for |
|---|---|---|
| Hourly PM2.5, Clarity sensors (via OpenAQ) | [Historical Air Quality Measurements: Almaty, KZ](https://www.kaggle.com/datasets/fichka/almaty-air-quality-history/data), Kaggle (fichka), file `air_quality_data.csv`, MIT | `stations.geojson`, `pm25/*` |
| Terrain, SRTM GL1, 30 m | NASA SRTM GL1 v3, [doi:10.5067/MEaSUREs/SRTM/SRTMGL1.003](https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003) (NASA LP DAAC). Downloaded from [OpenTopography](https://portal.opentopography.org/), citation [doi:10.5069/G9445JDF](https://doi.org/10.5069/G9445JDF). Distributed without reuse restrictions; acknowledgement and citation are provided | station elevations, hillshade, 3D ground |
| Tropospheric NO2, Sentinel-5P TROPOMI OFFL L3 | [Google Earth Engine catalog](https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S5P_OFFL_L3_NO2), exported with `gee/sentinel5p_no2.js`. Contains modified Copernicus Sentinel data (2024–2025) | `satellite/*` |
| Almaty city boundary | [OpenStreetMap, relation 2465058](https://www.openstreetmap.org/relation/2465058), © OpenStreetMap contributors, ODbL 1.0 | `boundary.geojson`, study area |
| Basemaps (optional, need an API key) | Esri ArcGIS Basemap Styles, credited on the map | background map |

The raw sensor CSV (about 53 MB) is not in this repository; download it from Kaggle. How the
final 29 stations were chosen from it is shown in [docs/station-selection.md](docs/station-selection.md). The files in
`web/public/data/` are derived from the sources above. The input checksums of each pipeline run
are listed in `web/public/data/manifest.json`.
