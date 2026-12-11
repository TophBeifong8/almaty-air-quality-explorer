// Copies the ArcGIS SDK and Calcite assets (workers, fonts, icons, translations) next to the app,
// so the map does not depend on the js.arcgis.com CDN. Runs automatically before `dev` and `build`.
// The app is English only, so translations for other languages are left out. This keeps the
// build under the 20,000-file limit of Cloudflare Pages.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const version = (pkg) => JSON.parse(readFileSync(here(`../node_modules/${pkg}/package.json`), 'utf-8')).version;

const packages = [
  { pkg: '@arcgis/core', from: 'assets', to: 'core' },
  { pkg: '@arcgis/map-components', from: 'dist/cdn/assets', to: 'map-components/assets' },
  { pkg: '@esri/calcite-components', from: 'dist/cdn/assets', to: 'calcite/assets' },
];

const dst = here('../public/arcgis-assets');

// t9n/messages.de.json, t9n/common_de.json ... but keep messages.json and *.en.json
const otherLanguage = /[/\\]t9n[/\\].*[._](?!en\.json$)[a-z]{2}(-[A-Z]{2})?\.json$/;
const keep = (src) => !otherLanguage.test(src);
const stamp = `${dst}/VERSION`;
const wanted = packages.map((p) => `${p.pkg}@${version(p.pkg)}`).join('\n') + '\nlanguages: en\n';

if (existsSync(stamp) && readFileSync(stamp, 'utf-8') === wanted) {
  console.log('ArcGIS assets are up to date in public/arcgis-assets');
} else {
  rmSync(dst, { recursive: true, force: true });
  for (const p of packages) {
    cpSync(here(`../node_modules/${p.pkg}/${p.from}`), `${dst}/${p.to}`, { recursive: true, filter: keep });
  }
  writeFileSync(stamp, wanted);
  console.log('Copied ArcGIS assets to public/arcgis-assets');
}
