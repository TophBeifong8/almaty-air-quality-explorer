/** Elevation vs station median PM2.5. Same stations and medians as the map. Click a dot to select. */
import { useEffect, useRef } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { accentHex } from '../lib/theme';
import { Chart, AXIS_TITLE, GRID, INK } from '../lib/chartSetup';
import type { Station } from '../data/types';
import type { PeriodResult } from '../lib/aggregate';
import { pmColor } from '../lib/classes';

interface Pt {
  x: number;
  y: number;
  id: string;
  name: string;
}

interface Props {
  stations: Station[];
  result: PeriodResult;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export function ScatterChart({ stations, result, selectedId, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart<'scatter', Pt[]> | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  });

  const points: Pt[] = stations
    .filter((s) => result.byStation.get(s.station_id)?.included)
    .map((s) => ({ x: s.elevation_m, y: result.byStation.get(s.station_id)!.median!, id: s.station_id, name: s.name }));

  useEffect(() => {
    if (!canvas.current) return;
    const cfg: ChartConfiguration<'scatter', Pt[]> = {
      type: 'scatter',
      data: { datasets: [{ data: [], pointRadius: 5, pointHoverRadius: 7, pointHitRadius: 8 }] },
      options: {
        maintainAspectRatio: false,
        scales: {
          x: { title: { ...AXIS_TITLE, text: 'Elevation (m, SRTM)' }, grid: { color: GRID } },
          y: { title: { ...AXIS_TITLE, text: 'Median PM₂.₅ (µg/m³)' }, grid: { color: GRID }, beginAtZero: true },
        },
        plugins: {
          tooltip: {
            callbacks: {
              label: (c) => {
                const p = c.raw as Pt;
                return `${p.name}: ${p.y.toFixed(1)} µg/m³ at ${p.x.toFixed(0)} m`;
              },
            },
          },
        },
        onClick: (_e, els, ch) => {
          const el = els[0];
          if (!el) return;
          const p = ch.data.datasets[0].data[el.index] as Pt;
          onSelectRef.current(p.id);
        },
        onHover: (e, els) => {
          const t = e.native?.target as HTMLElement | undefined;
          if (t) t.style.cursor = els.length ? 'pointer' : 'default';
        },
      },
    };
    chart.current = new Chart(canvas.current, cfg);
    return () => chart.current?.destroy();
  }, []);

  useEffect(() => {
    const ch = chart.current;
    if (!ch) return;
    // selected point drawn last (on top)
    const data = [...points].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId));
    const ds = ch.data.datasets[0];
    ds.data = data;
    ds.backgroundColor = data.map((p) => pmColor(p.y));
    ds.borderColor = data.map((p) => (p.id === selectedId ? accentHex() : INK));
    ds.borderWidth = data.map((p) => (p.id === selectedId ? 3 : 1));
    ds.pointRadius = data.map((p) => (p.id === selectedId ? 8 : 5));
    ch.update();
  });

  return (
    <div className="chart chart-scatter">
      <canvas ref={canvas} role="img" aria-label={`Scatter plot of elevation against median PM2.5 for ${points.length} stations`} />
    </div>
  );
}
