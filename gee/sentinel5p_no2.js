// Sentinel-5P tropospheric NO2 over Almaty: seasonal mean and observation count.
//
// Paste into the Earth Engine Code Editor (https://code.earthengine.google.com), press Run,
// then start the three export tasks in the Tasks tab. Step-by-step guide: gee/README.md.
//
// Output, one GeoTIFF per period on the Earth Engine L3 grid (EPSG:4326, 0.01 deg ~ 1113 m;
// grid spacing only, the TROPOMI footprint is about 3.5 x 5.5 km at nadir):
//   band 1  no2_mean   mean tropospheric NO2 column of all images in the period, mol/m^2
//   band 2  obs_count  number of images with a valid retrieval in that pixel
// plus one CSV with the image counts and grid parameters for both periods.
//
// This is a vertical column (molecules in the whole troposphere above a pixel), not a
// concentration at street level.
//
// Pixels are used as delivered: the catalog already removes retrievals with qa_value < 0.75.
// Negative columns are kept (they are normal over clean areas; dropping them biases the mean
// upwards). The catalog suggests treating values below -0.001 mol/m^2 as outliers; we do not
// remove them here, the Python step reports how many composite pixels fall below that value.

var COLLECTION = 'COPERNICUS/S5P/OFFL/L3_NO2';
var BAND = 'tropospheric_NO2_column_number_density';
var DRIVE_FOLDER = 'almaty_s5p_no2';
var NODATA = -9999;

// UTC dates, end date excluded.
var PERIODS = [
  {id: 'winter_2024_25', label: 'Winter 2024/25', start: '2024-12-01', end: '2025-03-01'},
  {id: 'summer_2024', label: 'Summer 2024', start: '2024-06-01', end: '2024-09-01'}
];

// Export region: bounding box of the study boundary (OSM relation 2465058,
// 76.7383-77.1668 E, 43.0328-43.4037 N) plus about 0.05 deg on each side.
// Statistics for the exact boundary are computed later in Python (pipeline/satellite.py).
var exportRegion = ee.Geometry.Rectangle({
  coords: [76.68, 42.98, 77.22, 43.46],
  geodesic: false
});

// Simplified copy of the city boundary (tolerance 0.002 deg, about 1% area difference),
// used only to draw the outline and for a rough console check.
var cityOutline = ee.Geometry.MultiPolygon(
  [[[[76.7827,43.3199],[76.7603,43.314],[76.7536,43.318],[76.7383,43.3145],[76.7482,43.3031],[76.7546,43.3043],[76.7521,43.3032],[76.7541,43.2969],[76.7811,43.2892],[76.7853,43.2816],[76.791,43.284],[76.7918,43.2886],[76.7981,43.2825],[76.7996,43.2744],[76.7864,43.2662],[76.792,43.2609],[76.7884,43.2559],[76.7934,43.2504],[76.7888,43.2533],[76.7758,43.2495],[76.7859,43.2322],[76.7696,43.2304],[76.7726,43.2215],[76.7788,43.2225],[76.7806,43.2182],[76.7719,43.218],[76.7786,43.1997],[76.78,43.1979],[76.7822,43.2016],[76.7848,43.1961],[76.7891,43.1973],[76.7913,43.19],[76.7926,43.1753],[76.7898,43.175],[76.7932,43.1674],[76.7857,43.1653],[76.7882,43.1625],[76.7765,43.1593],[76.7981,43.1546],[76.7996,43.1464],[76.8084,43.1466],[76.8081,43.1357],[76.8357,43.1339],[76.833,43.1301],[76.8342,43.1232],[76.8427,43.1253],[76.8433,43.1215],[76.8503,43.1225],[76.8529,43.1348],[76.8628,43.1305],[76.8655,43.1326],[76.8705,43.1267],[76.8952,43.1261],[76.8944,43.1215],[76.8989,43.1136],[76.9007,43.0839],[76.9054,43.0801],[76.937,43.085],[76.9566,43.0821],[76.9624,43.0778],[76.9676,43.0693],[76.9637,43.0592],[76.9572,43.053],[76.9368,43.0443],[76.9435,43.0338],[76.9665,43.0496],[76.9855,43.0434],[76.9938,43.0473],[77.0299,43.0431],[77.0324,43.0382],[77.0569,43.0328],[77.0772,43.0341],[77.0896,43.0709],[77.08,43.1011],[77.0801,43.1154],[77.0873,43.1165],[77.0918,43.1121],[77.0982,43.1152],[77.1137,43.1099],[77.1136,43.113],[77.1212,43.1174],[77.1132,43.1139],[77.0923,43.128],[77.0791,43.1322],[77.0759,43.1379],[77.0629,43.1449],[77.0668,43.1514],[77.0602,43.1601],[77.0701,43.1651],[77.0828,43.1589],[77.0901,43.1608],[77.1009,43.1581],[77.1094,43.151],[77.1171,43.1516],[77.1222,43.1668],[77.1283,43.169],[77.1349,43.1665],[77.147,43.1782],[77.146,43.1896],[77.1382,43.1981],[77.1197,43.2041],[77.1134,43.1993],[77.114,43.1816],[77.1045,43.1753],[77.0986,43.1761],[77.0969,43.184],[77.0688,43.1969],[77.0523,43.2265],[77.0421,43.2356],[77.0394,43.2341],[77.0321,43.2486],[77.0256,43.2497],[77.0168,43.2596],[77.0046,43.2627],[77.0064,43.2666],[77.0149,43.2664],[77.0121,43.2805],[77.0146,43.282],[77.0115,43.283],[77.0102,43.2905],[77.0196,43.293],[77.0184,43.2973],[77.0407,43.3102],[77.0258,43.3196],[77.0412,43.3377],[77.0319,43.3468],[77.0474,43.3487],[77.0447,43.3531],[77.0649,43.362],[77.0748,43.3694],[77.1027,43.3829],[77.1024,43.3841],[77.0776,43.3713],[77.0679,43.3744],[77.0448,43.3629],[77.0115,43.3598],[77.0133,43.375],[77.0112,43.3804],[77.0161,43.3861],[77.0052,43.3887],[77.0074,43.3921],[77.0011,43.3951],[77.0027,43.3991],[76.9923,43.3992],[76.9861,43.4036],[76.981,43.3983],[76.9791,43.3889],[76.9675,43.3841],[76.9655,43.3798],[76.9413,43.3813],[76.9343,43.3767],[76.9292,43.3798],[76.9271,43.3747],[76.9299,43.3737],[76.9168,43.3577],[76.8926,43.3435],[76.8904,43.3362],[76.8803,43.3278],[76.8762,43.3301],[76.8807,43.3347],[76.8783,43.3357],[76.8806,43.3363],[76.8781,43.3399],[76.88,43.3424],[76.8752,43.3465],[76.8658,43.3469],[76.8626,43.3364],[76.8571,43.3332],[76.851,43.3365],[76.8559,43.3428],[76.8476,43.3515],[76.8505,43.3541],[76.8134,43.3547],[76.8065,43.3457],[76.801,43.3294],[76.7908,43.3294],[76.7844,43.3252],[76.7827,43.3199]]],[[[77.1428,43.3622],[77.1273,43.3645],[77.1316,43.3631],[77.1307,43.359],[77.1333,43.3594],[77.1429,43.3433],[77.1395,43.3441],[77.1392,43.34],[77.1367,43.34],[77.1462,43.3331],[77.1668,43.3448],[77.1606,43.3589],[77.1533,43.3578],[77.1422,43.3663],[77.1428,43.3622]]]],
  null, false);

var collection = ee.ImageCollection(COLLECTION)
  .filterBounds(exportRegion)
  .select(BAND);

// Use the grid of the source images for every export, so nothing is resampled and both
// seasons line up pixel for pixel.
var studyYear = collection.filterDate('2024-06-01', '2025-03-01');
if (studyYear.size().getInfo() === 0) {
  throw new Error('No Sentinel-5P images found for 2024-06-01..2025-03-01. Check the collection ID.');
}
var grid = studyYear.first().projection().getInfo();
if (!grid.transform) {
  throw new Error('Could not read the source grid: ' + JSON.stringify(grid));
}
print('Grid used for all exports', grid.crs, grid.transform);

function describePeriod(period) {
  var images = collection.filterDate(period.start, period.end);
  var imageCount = images.size().getInfo();
  print(period.label + ': ' + period.start + ' to ' + period.end + ' (end excluded)');

  if (imageCount === 0) {
    print('  No images in this period. Nothing will be exported for it.');
    return null;
  }

  var days = images.aggregate_array('system:time_start')
    .map(function (t) { return ee.Date(t).format('YYYY-MM-dd'); })
    .distinct();
  var dayCount = days.size().getInfo();
  var processorVersions = images.aggregate_array('PROCESSOR_VERSION').distinct().getInfo();

  var mean = images.mean().rename('no2_mean').toFloat();
  // Pixels never observed get 0 here, not NoData: "no data" is itself the answer.
  var count = images.count().unmask(0).rename('obs_count').toFloat();
  var composite = mean.unmask(NODATA).addBands(count);

  var countRange = count.reduceRegion({
    reducer: ee.Reducer.minMax(),
    geometry: exportRegion,
    crs: grid.crs,
    crsTransform: grid.transform,
    maxPixels: 1e8
  }).getInfo();
  var roughMean = mean.reduceRegion({
    reducer: ee.Reducer.mean(),
    geometry: cityOutline,
    crs: grid.crs,
    crsTransform: grid.transform,
    maxPixels: 1e8
  }).getInfo().no2_mean;

  print('  Images: ' + imageCount + ' on ' + dayCount + ' days');
  print('  Valid observations per pixel in the export area: ' +
        countRange.obs_count_min + ' to ' + countRange.obs_count_max);
  print('  Rough city mean (not area-weighted): ' +
        (roughMean === null ? 'no valid pixels' : (roughMean * 1e6).toFixed(1) + ' umol/m^2'));
  print('  Processor versions: ' + processorVersions.join(', '));

  if (countRange.obs_count_max === 0) {
    print('  Every pixel is empty. Nothing will be exported for this period.');
    return null;
  }

  Map.addLayer(mean.clip(exportRegion),
               {min: 0, max: 0.0002, palette: ['#2c105c', '#711f81', '#b63679', '#ee605e', '#fdae78', '#fcfdbf']},
               period.label + ' NO2 mean', period.id === 'winter_2024_25');

  Export.image.toDrive({
    image: composite,
    description: 's5p_no2_' + period.id,
    folder: DRIVE_FOLDER,
    fileNamePrefix: 's5p_no2_' + period.id,
    region: exportRegion,
    crs: grid.crs,
    crsTransform: grid.transform,
    maxPixels: 1e8,
    fileFormat: 'GeoTIFF',
    formatOptions: {cloudOptimized: true, noData: NODATA}
  });

  return ee.Feature(null, {
    period: period.id,
    label: period.label,
    start_utc: period.start + 'T00:00:00Z',
    end_utc_exclusive: period.end + 'T00:00:00Z',
    collection: COLLECTION,
    band: BAND,
    units: 'mol/m^2',
    image_count: imageCount,
    day_count: dayCount,
    obs_count_min: countRange.obs_count_min,
    obs_count_max: countRange.obs_count_max,
    crs: grid.crs,
    crs_transform: grid.transform.join(' '),
    nodata: NODATA,
    processor_versions: processorVersions.join(';'),
    script: 'gee/sentinel5p_no2.js',
    run_utc: new Date().toISOString()
  });
}

var rows = PERIODS.map(describePeriod).filter(function (row) { return row !== null; });

if (rows.length > 0) {
  Export.table.toDrive({
    collection: ee.FeatureCollection(rows),
    description: 's5p_no2_export_metadata',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 's5p_no2_export_metadata',
    fileFormat: 'CSV'
  });
}
print(rows.length + ' of ' + PERIODS.length + ' periods ready. Open the Tasks tab to run the exports.');

Map.centerObject(cityOutline, 10);
Map.addLayer(ee.Image().paint(ee.FeatureCollection([ee.Feature(cityOutline)]), 0, 2), {palette: ['#00ffff']}, 'City boundary (simplified)');
