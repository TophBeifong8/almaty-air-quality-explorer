# Station selection

How the 29 stations used in the app were chosen from the Clarity sensors in the Kaggle file
`air_quality_data.csv`. The selection was made in my research archive (step 04,
`04_build_clarity_clean.py`), before this repository. The table below is taken from that step's
outputs and the raw file; nothing in it was added afterwards.

## Steps

1. Clarity stations with at least one record between 2024-12-01 and 2025-02-28 (UTC): **36**.
2. At least 1,500 valid hours out of 2,160 (about 70 %): **34**. The two that did not pass are
   Almaty Arena (106 valid hours) and Suiynbay-55 (no valid PM2.5 values).
3. Automatic checks on the 34 stations:
   - **dead sensor**: standard deviation below 0.5 µg/m³ over the whole winter;
   - **network ρ < 0.2**: Spearman ρ between the station and the median of all other stations is
     below 0.2, so the series does not follow the city-wide winter pattern;
   - **flat run ≥ 72 h**: the same value for 72 hours or more at 20 µg/m³ or above;
   - **spikes**: P95 / median of at least 4 with a median of at least 15 µg/m³.
4. Stations flagged only for flat runs or spikes were looked at on a time-series plot and kept if
   the signal looked real. Stations failing the dead-sensor or network check were always left out.
5. Result: **29** stations, 5 left out.

## All 34 stations

Values are for winter 2024/25 before the 24-hour flat-run rule of the pipeline, so medians can
differ slightly from the ones shown in the app.

| Station | OpenAQ location id | Valid hours | Median, µg/m³ | P95, µg/m³ | P95 / median | ρ with network | Flagged by | In final set | Reason |
|---|---|---|---|---|---|---|---|---|---|
| 169 School | 2812691 | 2160 | 105.9 | 724.5 | 6.84 | 0.45 | spikes | no | Left out: frequent implausible spikes (max 990 µg/m³, 11 % of hours above 500 µg/m³); not kept after visual review |
| Ippodrom | 3124030 | 2160 | 24.1 | 46.1 | 1.92 | 0.07 | network ρ < 0.2, flat run ≥ 72 h | no | Left out: does not follow the rest of the network (ρ = 0.07) |
| Road, Almaty Industrial Zone | 2812831 | 2160 | 13.1 | 13.1 | 1.00 | – | dead sensor | no | Left out: dead sensor, 13.14 µg/m³ in every hour of the winter (SD ≈ 0) |
| School 186 | 3126921 | 2160 | 17.4 | 35.7 | 2.05 | 0.08 | network ρ < 0.2, flat run ≥ 72 h | no | Left out: does not follow the rest of the network (ρ = 0.08) |
| Shkola-Gimnaziya 152 | 2819078 | 2160 | 28.8 | 45.8 | 1.59 | 0.05 | network ρ < 0.2, flat run ≥ 72 h | no | Left out: does not follow the rest of the network (ρ = 0.05) |
| Alatau | 2812620 | 2160 | 20.0 | 76.9 | 3.84 | 0.39 | none | yes | Kept: passed all checks |
| AsiaFood | 2812809 | 2160 | 43.1 | 140.2 | 3.25 | 0.91 | none | yes | Kept: passed all checks |
| Atyrau 54 | 2812635 | 2160 | 61.9 | 163.7 | 2.64 | 0.88 | none | yes | Kept: passed all checks |
| CHP | 2812561 | 2160 | 40.9 | 113.1 | 2.77 | 0.85 | none | yes | Kept: passed all checks |
| DIS-7 | 2812833 | 2160 | 44.0 | 117.8 | 2.68 | 0.88 | none | yes | Kept: passed all checks |
| EkoPost | 2812576 | 2160 | 48.2 | 169.0 | 3.50 | 0.89 | none | yes | Kept: passed all checks |
| Elaman 105 St. | 2812632 | 2160 | 41.7 | 158.4 | 3.80 | 0.70 | none | yes | Kept: passed all checks |
| Gymnasium 39 | 2812718 | 2160 | 25.3 | 67.6 | 2.67 | 0.70 | none | yes | Kept: passed all checks |
| Hospital-7 | 2812726 | 2160 | 56.7 | 169.1 | 2.98 | 0.91 | none | yes | Kept: passed all checks |
| Iliyski trakt | 2812689 | 2160 | 70.5 | 240.6 | 3.41 | 0.75 | none | yes | Kept: passed all checks |
| KBTU | 2812687 | 2160 | 49.2 | 138.3 | 2.81 | 0.82 | none | yes | Kept: passed all checks |
| Kokkainar Micro | 2812651 | 2160 | 63.5 | 212.6 | 3.35 | 0.75 | none | yes | Kept: passed all checks |
| Kokzhiyek-63 | 2812565 | 2160 | 49.3 | 198.7 | 4.03 | 0.71 | spikes | yes | Kept after visual review: flagged for spikes, but values are comparable with other high-pollution stations |
| Kotelnikova St. | 2812792 | 2160 | 64.6 | 243.6 | 3.77 | 0.77 | none | yes | Kept: passed all checks |
| Mamyr-3 | 2812717 | 2160 | 35.6 | 101.4 | 2.85 | 0.68 | none | yes | Kept: passed all checks |
| Nicolas International chain of wineries | 2812769 | 2160 | 27.6 | 93.5 | 3.40 | 0.56 | none | yes | Kept: passed all checks |
| Nurly street | 2819013 | 2160 | 20.9 | 47.7 | 2.29 | 0.42 | none | yes | Kept: passed all checks |
| Respublika 4 | 2812784 | 2160 | 40.7 | 135.1 | 3.32 | 0.75 | none | yes | Kept: passed all checks |
| Ritz Palace | 2812716 | 2160 | 29.5 | 110.5 | 3.75 | 0.61 | none | yes | Kept: passed all checks |
| Ryskulova 81 | 2812749 | 2160 | 63.4 | 224.7 | 3.54 | 0.85 | none | yes | Kept: passed all checks |
| School 137 | 2812563 | 2160 | 59.8 | 236.6 | 3.96 | 0.78 | none | yes | Kept: passed all checks |
| School 160 | 2812821 | 2160 | 57.7 | 254.9 | 4.42 | 0.70 | flat run ≥ 72 h, spikes | yes | Kept after visual review: flagged for a 130-hour flat run (23–28 Feb 2025) and spikes, but median and P95 are in the range of other stations; the flat run is removed by the 24-hour rule |
| School 175 | 2812756 | 2160 | 3.7 | 27.8 | 7.48 | 0.67 | none | yes | Kept: passed all checks |
| School 187 | 2812690 | 2160 | 24.4 | 86.6 | 3.55 | 0.43 | none | yes | Kept: passed all checks |
| School 190 | 2812753 | 2160 | 14.6 | 71.5 | 4.88 | 0.35 | none | yes | Kept: passed all checks |
| School 192 | 2812775 | 2160 | 26.8 | 89.2 | 3.32 | 0.47 | none | yes | Kept: passed all checks |
| School 77 | 2812751 | 2160 | 26.4 | 108.1 | 4.10 | 0.52 | spikes | yes | Kept after visual review: flagged for spikes, but values are moderate (max 235 µg/m³) |
| Shamiyeva St. | 2812649 | 2160 | 55.1 | 182.8 | 3.32 | 0.82 | none | yes | Kept: passed all checks |
| Zhetysu 47 | 2812826 | 2160 | 54.3 | 155.7 | 2.87 | 0.89 | none | yes | Kept: passed all checks |

## Limits

The first preprocessing of the Kaggle file (filtering to Clarity sensors, coverage, the checks
above and the cleaned hourly table) was done outside this repository. The pipeline here starts
from those cleaned tables, so the analysis cannot yet be repeated end to end from the raw file
alone. This table documents the selection so that each decision can be checked against the data.
