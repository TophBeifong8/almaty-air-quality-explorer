/**
 * PM2.5 time series of the selected station. Up to 7 days: hourly values. Longer: median per UTC
 * day (needs >= 17 valid hours, otherwise a gap). Masked / missing hours are gaps, never zeros.
 */
import { useEffect, useRef } from 'react';
import { Chart, AXIS_TITLE, GRID, INK } from '../lib/chartSetup';
import type { HourlyFile } from '../data/types';
import { dailyMedians, hourlySeries, type Scenario } from '../lib/aggregate';
import type { HourRange } from '../lib/time';
import { formatUtcDate, formatUtcHour, HOUR_MS } from '../lib/time';

interface Props {
  hourly: HourlyFile;
  stationId: string;
  scenario: Scenario;
  range: HourRange;
}

export const HOURLY_MAX_HOURS = 7 * 24;

export function TimeSeriesChart({ hourly, stationId, scenario, range }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart<'line', (number | null)[], string> | null>(null);
  const t0 = Date.parse(hourly.t0);
  const isHourly = range.i1 - range.i0 <= HOURLY_MAX_HOURS;

  useEffect(() => {
    if (!canvas.current) return;
    chart.current = new Chart(canvas.current, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{ data: [], borderColor: INK, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, spanGaps: false }],
      },
      options: {
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } },
          y: { title: { ...AXIS_TITLE, text: 'PM₂.₅ (µg/m³)' }, grid: { color: GRID }, beginAtZero: true },
        },
        plugins: {
          tooltip: {
            callbacks: {
              label: (c) => (c.parsed.y === null ? 'no valid data' : `${c.parsed.y.toFixed(1)} µg/m³`),
            },
          },
        },
      },
    });
    return () => chart.current?.destroy();
  }, []);

  useEffect(() => {
    const ch = chart.current;
    if (!ch) return;
    let labels: string[];
    let values: (number | null)[];
    if (isHourly) {
      values = hourlySeries(hourly, stationId, scenario, range);
      labels = values.map((_, k) => formatUtcHour(t0 + (range.i0 + k) * HOUR_MS));
    } else {
      const days = dailyMedians(hourly, stationId, scenario, range);
      values = days.map((d) => d.median);
      labels = days.map((d) => formatUtcDate(t0 + d.dayStartIndex * HOUR_MS));
    }
    ch.data.labels = labels;
    ch.data.datasets[0].data = values;
    ch.data.datasets[0].pointRadius = isHourly ? 0 : 2;
    ch.update();
  }, [hourly, stationId, scenario, range, isHourly, t0]);

  return (
    <figure className="chart-figure">
      <figcaption>{isHourly ? 'Hourly PM₂.₅, UTC' : 'Daily median PM₂.₅ (UTC days, ≥ 17 valid h)'}</figcaption>
      <div className="chart chart-ts">
        <canvas ref={canvas} role="img" aria-label="Time series of PM2.5 for the selected station" />
      </div>
    </figure>
  );
}
