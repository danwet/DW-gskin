import type { ArcGisMapServerImageryProvider, OpenStreetMapImageryProvider } from '@cesium/engine';
export function createEsriImagery():Promise<ArcGisMapServerImageryProvider>;
export function createOsmImagery():OpenStreetMapImageryProvider;
