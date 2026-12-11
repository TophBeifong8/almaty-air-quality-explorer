import { Chart, CategoryScale, LinearScale, LineController, LineElement, PointElement, ScatterController, Tooltip, Filler } from 'chart.js';

Chart.register(CategoryScale, LinearScale, LineController, LineElement, PointElement, ScatterController, Tooltip, Filler);
Chart.defaults.font.family = '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.color = '#55595e';
Chart.defaults.plugins.tooltip.padding = 8;
Chart.defaults.plugins.tooltip.backgroundColor = '#141618';
Chart.defaults.plugins.tooltip.cornerRadius = 0;
Chart.defaults.animation = false;
// The app is in English, so axis numbers use English separators on every browser.
Chart.defaults.locale = 'en-US';

export const GRID = '#e9e9e6';

/** Axis title style shared by both charts. */
export const AXIS_TITLE = { display: true, color: '#141618', font: { size: 12, weight: 400 } } as const;
export const INK = '#141618';
export { Chart };
