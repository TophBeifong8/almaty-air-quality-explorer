import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink } from 'react-router';
import type { AppData } from './data/types';
import { DataError, loadAppData } from './data/load';
import { aggregatePeriod, cityDailyMedians, COVERAGE_LABEL, DEFAULT_SCENARIO, scenarioById, SCENARIOS } from './lib/aggregate';
import { dateRangeToHours, DAY_MS, formatUtcDate, type HourRange } from './lib/time';
import { StationMap, type LayerVisibility, type SatelliteView, type ViewMode } from './map/StationMap';
import { LayerControls } from './map/LayerControls';
import { DEFAULT_BASEMAP_ID } from './map/basemaps';
import { Legend } from './components/Legend';
import { MapLegend } from './components/MapLegend';
import { StationDetails } from './components/StationDetails';
import { ScatterChart } from './components/ScatterChart';
import { Correlation } from './components/Correlation';
import { StationTable } from './components/StationTable';
import { SatelliteLegend } from './components/SatelliteLegend';
import { SatelliteDetails } from './components/SatelliteDetails';
import { FindingsPage } from './components/FindingsPage';
import { DataPage } from './components/DataPage';
import { Icon } from './components/Icon';
import { PeriodStrip } from './components/PeriodStrip';
import { AUTHOR, REPO_URL } from './about';
import { ciText, formatPercent } from './data/findings';
import { periodById } from './data/satellite';
import { TAB_PATHS, useTab, useMediaQuery, type Tab } from './lib/ui';

type LoadState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: AppData };

const TABS: { id: Tab; label: string }[] = [
  { id: 'map', label: 'Map' },
  { id: 'findings', label: 'Findings' },
  { id: 'data', label: 'Data & methods' },
];

/** Short names of the QC scenarios for the buttons; the full labels stay in aggregate.ts. */
const QC_SHORT: Record<string, string> = {
  flat_ge_24h: '≥ 24 h',
  flat_ge_48h: '≥ 48 h',
  flat_ge_72h: '≥ 72 h',
  baseline: 'Off',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024-12-01" as "1 Dec 2024". */
function readableDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export default function App() {
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useTab();

  useEffect(() => {
    const ac = new AbortController();
    loadAppData(ac.signal)
      .then((data) => setLoad({ kind: 'ready', data }))
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        setLoad({ kind: 'error', message: e instanceof DataError ? e.message : `Unexpected error: ${e.message}` });
      });
    return () => ac.abort();
  }, [attempt]);

  return (
    <div className="app">
      <header className="appbar">
        <Link className="brand" to="/">
          Almaty Air Quality Explorer
        </Link>
        <span className="byline">{AUTHOR}</span>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <NavLink key={t.id} to={TAB_PATHS[t.id]} end className="tab">
              {t.label}
            </NavLink>
          ))}
          <a className="repo-link" href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
              <path
                fill="currentColor"
                d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
              />
            </svg>
          </a>
        </nav>
      </header>
      {load.kind === 'loading' && (
        <div className="status" role="status">
          Loading station data…
        </div>
      )}
      {load.kind === 'error' && (
        <div className="status status-error" role="alert">
          <p>{load.message}</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setLoad({ kind: 'loading' });
              setAttempt((a) => a + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {load.kind === 'ready' && <Explorer data={load.data} tab={tab} onTabChange={setTab} />}
    </div>
  );
}

function Explorer({ data, tab, onTabChange }: { data: AppData; tab: Tab; onTabChange: (tab: Tab) => void }) {
  const t0 = Date.parse(data.hourly.t0);
  const nHours = data.hourly.n_hours;
  const firstDate = formatUtcDate(t0);
  const lastDate = formatUtcDate(t0 + nHours * 3_600_000 - DAY_MS);
  const narrow = useMediaQuery('(max-width: 900px)');

  const [start, setStart] = useState(firstDate);
  const [end, setEnd] = useState(lastDate);
  const [scenarioId, setScenarioId] = useState(DEFAULT_SCENARIO);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [layers, setLayers] = useState<LayerVisibility>({ hillshade: true, boundary: true });
  const [viewMode, setViewMode] = useState<ViewMode>('2d');
  const [basemapId, setBasemapId] = useState(DEFAULT_BASEMAP_ID);
  const [mapError, setMapError] = useState<string | null>(null);
  const [range, setRange] = useState<HourRange>({ i0: 0, i1: nHours });
  const [no2PeriodId, setNo2PeriodId] = useState<string | null>(null);
  const [no2Coverage, setNo2Coverage] = useState(false);

  const satIndex = data.satellite.kind === 'ready' ? data.satellite.index : null;
  const no2Period = satIndex ? periodById(satIndex, no2PeriodId) : null;
  const satelliteView = useMemo<SatelliteView | null>(
    () => (satIndex && no2Period ? { index: satIndex, periodId: no2Period.id, coverage: no2Coverage } : null),
    [satIndex, no2Period, no2Coverage],
  );

  const parsed = dateRangeToHours(start, end, t0, nHours);
  const dateError = parsed.ok ? null : parsed.error;
  // the map and charts keep the last valid period while the inputs are invalid
  const setDates = (s: string, e: string) => {
    setStart(s);
    setEnd(e);
    const r = dateRangeToHours(s, e, t0, nHours);
    if (r.ok) setRange(r.range);
  };

  const scenario = scenarioById(scenarioId);
  const result = useMemo(() => aggregatePeriod(data.hourly, data.stations, scenario, range), [data, scenario, range]);
  const cityDays = useMemo(
    () =>
      cityDailyMedians(
        data.hourly,
        data.stations.map((s) => s.station_id),
        scenario,
      ),
    [data, scenario],
  );
  const isFullWinter = range.i0 === 0 && range.i1 === nHours;
  const selected = data.stations.find((s) => s.station_id === selectedId) ?? null;
  const shownDays = (range.i1 - range.i0) / 24;
  const periodText = `${readableDate(formatUtcDate(t0 + range.i0 * 3_600_000))} – ${readableDate(formatUtcDate(t0 + range.i1 * 3_600_000 - DAY_MS))}`;

  const reset = () => {
    setDates(firstDate, lastDate);
    setScenarioId(DEFAULT_SCENARIO);
  };

  const showNo2OnMap = (periodId: string) => {
    setNo2PeriodId(periodId);
    setNo2Coverage(false);
    onTabChange('map');
  };

  // on a wide screen, bring the station card into view in the side column when a station is picked
  useEffect(() => {
    if (selectedId && !narrow) document.getElementById('station-details')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedId, narrow]);

  return (
    <main className="stage" data-tab={tab}>
      <div className="explorer" aria-hidden={tab !== 'map'}>
        <aside className="side" aria-label="Map settings and station data">
          <div className="side-intro">
            <h1>Winter PM₂.₅ at {data.stations.length} low-cost sensor stations</h1>
            <p className="lede">
              Median of hourly readings for the chosen period. The highest values sit in the low north of the city, the lowest on the slopes
              toward the mountains.
            </p>
          </div>

          <form className="filters" onSubmit={(e) => e.preventDefault()} aria-label="Period and quality control">
            <fieldset className="row">
              <legend className="row-label row-label-split">
                <span>Period, UTC</span>
                <span className="mono">{periodText}</span>
              </legend>
              <PeriodStrip
                values={cityDays}
                range={range}
                onPick={(a, b) => setDates(formatUtcDate(t0 + a * DAY_MS), formatUtcDate(t0 + b * DAY_MS))}
              />
              <div className="strip-ticks mono" aria-hidden="true">
                <span>Dec</span>
                <span>Jan</span>
                <span>Feb</span>
              </div>
              <div className="date-row">
                <label>
                  <span className="sr-only">From</span>
                  <input
                    type="date"
                    value={start}
                    min={firstDate}
                    max={lastDate}
                    onChange={(e) => setDates(e.target.value, end)}
                    aria-invalid={!!dateError}
                  />
                </label>
                <span aria-hidden="true">–</span>
                <label>
                  <span className="sr-only">To, inclusive</span>
                  <input
                    type="date"
                    value={end}
                    min={firstDate}
                    max={lastDate}
                    onChange={(e) => setDates(start, e.target.value)}
                    aria-invalid={!!dateError}
                  />
                </label>
              </div>
            </fieldset>

            <div className="row">
              <span className="row-label">Remove flat sensor runs</span>
              <div className="segmented" role="radiogroup" aria-label="Quality control">
                {SCENARIOS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={scenarioId === s.id}
                    className={scenarioId === s.id ? 'on' : ''}
                    title={s.label}
                    onClick={() => setScenarioId(s.id)}
                  >
                    {QC_SHORT[s.id] ?? s.label}
                  </button>
                ))}
              </div>
              <div className="filter-foot">
                <p className="live" role="status" aria-live="polite">
                  {dateError ? (
                    <span className="error">{dateError} Showing the last valid period.</span>
                  ) : (
                    <>
                      {shownDays} day{shownDays === 1 ? '' : 's'}, {result.includedIds.length} of {data.stations.length} stations with at
                      least {COVERAGE_LABEL} valid hours
                    </>
                  )}
                </p>
                <button
                  type="button"
                  className="link-btn"
                  onClick={reset}
                  disabled={isFullWinter && scenarioId === DEFAULT_SCENARIO && !dateError}
                >
                  Reset
                </button>
              </div>
            </div>
          </form>

          <LayerControls
            mode={viewMode}
            onModeChange={(m) => {
              setMapError(null);
              setViewMode(m);
            }}
            basemapId={basemapId}
            onBasemapChange={setBasemapId}
            layers={layers}
            onLayersChange={setLayers}
            satellite={data.satellite}
            no2PeriodId={no2Period?.id ?? null}
            onNo2PeriodChange={setNo2PeriodId}
            no2Coverage={no2Coverage}
            onNo2CoverageChange={setNo2Coverage}
          />

          {satIndex && no2Period && <SatelliteDetails index={satIndex} period={no2Period} />}
          <StationDetails station={selected} result={result} hourly={data.hourly} scenario={scenario} onClear={() => setSelectedId(null)} />
          <section className="row">
            <h2>Elevation and PM₂.₅</h2>
            <ScatterChart stations={data.stations} result={result} selectedId={selectedId} onSelect={setSelectedId} />
            <Correlation result={result} isFullWinter={isFullWinter} qc={data.qc} />
          </section>
          {data.finding && (
            <p className="row teaser">
              With distance to the center held constant, winter PM₂.₅ was {formatPercent(data.finding.full.elevation.percent, 1)} per 100 m
              of elevation (95 % CI {ciText(data.finding.full.elevation.percentCi)}). <Link to={TAB_PATHS.findings}>Read the findings</Link>
            </p>
          )}
          <StationTable stations={data.stations} result={result} selectedId={selectedId} onSelect={setSelectedId} />
        </aside>

        <div className="map-area">
          <StationMap
            mode={viewMode}
            basemapId={basemapId}
            stations={data.stations}
            boundary={data.boundary}
            hillshade={data.hillshade}
            result={result}
            selectedId={selectedId}
            onSelect={setSelectedId}
            layers={layers}
            satellite={satelliteView}
            rightInset={0}
            onError={setMapError}
            onBasemapFailed={() => setBasemapId('local')}
          />
          <p className="map-caption">
            <b>Fig. 1</b>{' '}
            {satelliteView && no2Period
              ? `Tropospheric NO₂ column, Sentinel-5P, ${no2Period.label.toLowerCase()}, µmol/m². PM₂.₅ stations shown as locations.`
              : `Median PM₂.₅ by station, ${periodText}, µg/m³. Sensors: Clarity network (Kaggle). Relief: NASA SRTM GL1 via OpenTopography.`}
          </p>
          <MapLegend startOpen={!narrow}>
            {satelliteView ? (
              <SatelliteLegend index={satelliteView.index} coverage={satelliteView.coverage} />
            ) : (
              <Legend showNoTerrain={viewMode === '2d' && layers.hillshade} />
            )}
          </MapLegend>
          {mapError && (
            <div className="map-alert" role="alert">
              <span>{mapError}</span>
              <button type="button" className="icon-button" onClick={() => setMapError(null)} title="Dismiss">
                <Icon name="x" />
                <span className="sr-only">Dismiss</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {tab === 'findings' && (
        <FindingsPage
          data={data}
          result={result}
          isFullWinter={isFullWinter}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onShowNo2={showNo2OnMap}
        />
      )}
      {tab === 'data' && <DataPage data={data} />}
    </main>
  );
}
