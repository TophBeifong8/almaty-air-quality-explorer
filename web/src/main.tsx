import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import esriConfig from '@arcgis/core/config';
import { setLocale } from '@arcgis/core/intl';
import { setAssetPath as setMapComponentsAssetPath } from '@arcgis/map-components';
import { setAssetPath as setCalciteAssetPath } from '@esri/calcite-components';
import { BrowserRouter } from 'react-router';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@arcgis/map-components/main.css';
import './index.css';
import { ARCGIS_API_KEY } from './map/basemaps';
import App from './App';

// The SDK files are served from our own site (see scripts/copy-arcgis-assets.mjs), not from the CDN.
const assets = `${import.meta.env.BASE_URL}arcgis-assets`;
esriConfig.assetsPath = `${assets}/core`;
setMapComponentsAssetPath(`${assets}/map-components/`);
setCalciteAssetPath(`${assets}/calcite/`);

// Only English translations are copied (see the script above).
setLocale('en');

if (ARCGIS_API_KEY) esriConfig.apiKey = ARCGIS_API_KEY;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
