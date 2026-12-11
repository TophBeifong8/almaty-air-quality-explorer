/**
 * The whole winter as one bar per day (city median of daily station medians). The selected
 * period is highlighted; dragging across the bars picks a new period. The date fields below it
 * stay the exact, keyboard-friendly way to set the same period.
 */
import { useRef, useState } from 'react';
import { pmColor } from '../lib/classes';
import type { HourRange } from '../lib/time';

interface Props {
  values: (number | null)[];
  range: HourRange;
  onPick: (firstDay: number, lastDay: number) => void;
}

const H = 56;

export function PeriodStrip({ values, range, onPick }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const n = values.length;
  const top = Math.max(1, ...values.map((v) => v ?? 0)) * 1.05;
  const y = (v: number) => H - (v / top) * H;

  const dayAt = (clientX: number) => {
    const box = svg.current!.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.floor(((clientX - box.left) / box.width) * n)));
  };

  const shown = drag
    ? { from: Math.min(drag.from, drag.to), to: Math.max(drag.from, drag.to) }
    : { from: Math.floor(range.i0 / 24), to: Math.ceil(range.i1 / 24) - 1 };
  const isAll = shown.from === 0 && shown.to === n - 1;

  return (
    <svg
      ref={svg}
      className="period-strip"
      viewBox={`0 0 ${n} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="Daily city median PM2.5 through the winter; drag to choose a period"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const d = dayAt(e.clientX);
        setDrag({ from: d, to: d });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, to: dayAt(e.clientX) })}
      onPointerUp={() => {
        if (!drag) return;
        onPick(Math.min(drag.from, drag.to), Math.max(drag.from, drag.to));
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {!isAll && <rect x={shown.from} y={0} width={shown.to - shown.from + 1} height={H} className="period-pick" />}
      {values.map((v, d) =>
        v === null ? null : (
          <rect
            key={d}
            x={d + 0.12}
            y={y(v)}
            width={0.76}
            height={H - y(v)}
            fill={pmColor(v)}
            opacity={isAll || (d >= shown.from && d <= shown.to) ? 1 : 0.3}
          />
        ),
      )}
    </svg>
  );
}
