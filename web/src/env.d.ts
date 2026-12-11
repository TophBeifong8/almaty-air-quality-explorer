/// <reference types="vite/client" />
import type {} from '@arcgis/map-components/types/react';
import type {} from '@esri/calcite-components/types/react';

declare global {
  interface ImportMetaEnv {
    readonly VITE_ARCGIS_API_KEY?: string;
  }
}
