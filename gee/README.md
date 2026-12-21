# Sentinel-5P NO2 export (Google Earth Engine)

`sentinel5p_no2.js` computes the mean tropospheric NO2 column over Almaty for two seasons,
together with the number of valid observations per pixel, and exports the result to Google Drive.

| Period | Dates (UTC, end excluded) |
|---|---|
| Winter 2024/25 | 2024-12-01 to 2025-03-01, same period as the ground PM2.5 data |
| Summer 2024 | 2024-06-01 to 2024-09-01, for comparison |

Source: `COPERNICUS/S5P/OFFL/L3_NO2`, band `tropospheric_NO2_column_number_density`, mol/m²,
Earth Engine L3 grid 0.01° (approximately 0.8 × 1.1 km at Almaty’s latitude). This is the grid
spacing, not the true sensor resolution: the underlying TROPOMI measurement footprint is
approximately 3.5 × 5.5 km at nadir. The value is the amount of NO2 in the whole tropospheric column above
a pixel, not the concentration at street level, so it is not compared directly with PM2.5.

## Running it

1. Open the [Earth Engine Code Editor](https://code.earthengine.google.com) and pick your Cloud project.
2. Paste the script and press **Run**. The console prints the grid, the number of images and the
   range of valid observations per pixel for each period, and ends with `2 of 2 periods ready`.
3. In the **Tasks** tab, run the three exports: `s5p_no2_winter_2024_25`, `s5p_no2_summer_2024`
   and `s5p_no2_export_metadata`. They take a few minutes.
4. Download the two GeoTIFFs and the CSV from the Drive folder `almaty_s5p_no2` into
   `data/private/satellite/` (git-ignored).
5. From the repository root:

   ```bash
   python -m pipeline.satellite --config pipeline/config.yml
   ```

   This needs `web/public/data/boundary.geojson`, which is already in the repository. The step
   checks the grid, CRS, units and empty pixels, computes the area-weighted city mean and
   coverage, and writes the PNGs and `web/public/data/satellite/index.json` for the web map.
   Then run `python -m pipeline.run_pipeline --config pipeline/config.yml` so that
   `web/public/data/manifest.json` gets the new checksums.

## Method notes

- Each pixel gets the mean of all images in the period and the count of images with data
  (`obs_count`). Images are satellite overpasses, not days.
- Quality filtering is the catalog's own (`qa_value` < 0.75 already removed); nothing else is masked.
- Negative columns are kept: they are normal over clean areas and dropping them would bias the
  mean upwards. Values below −0.001 mol/m², which the catalog suggests treating as outliers,
  are only counted by the Python step.
- Exports use the native grid of the source images, so there is no resampling and both seasons
  line up pixel for pixel.
- The export region is the bounding box of the city boundary plus about 0.05°. The simplified
  outline in the script is only used for drawing and a rough console check.
- Pixels without observations are NoData (−9999) in the mean band and 0 in `obs_count`.
- The L3 grid runs south to north (positive y pixel size). The Python step reads it north-up and
  checks that the file edges match the export rectangle.

## Credit

Contains modified Copernicus Sentinel data (2024–2025), processed with Google Earth Engine.
Catalog page: <https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S5P_OFFL_L3_NO2>
