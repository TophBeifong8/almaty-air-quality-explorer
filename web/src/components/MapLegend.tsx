import { useState, type ReactNode } from 'react';

/** Legend in the lower right corner of the map; on small screens it folds down to its title. */
export function MapLegend({ children, startOpen }: { children: ReactNode; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <section className={`map-legend${open ? '' : ' folded'}`} aria-label="Legend">
      <button type="button" className="legend-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Legend
      </button>
      {open && children}
    </section>
  );
}
