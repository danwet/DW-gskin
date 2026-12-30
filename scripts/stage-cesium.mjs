import {cpSync,mkdirSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
// Vercel/Next ships just the installed Cesium runtime. Keep generated static
// assets out of git; browser loads what the desktop map needs, never Supabase.
const root=fileURLToPath(new URL('../',import.meta.url));
const src=resolve(root,'node_modules/cesium/Build/Cesium'),dest=resolve(root,'public/cesium');
mkdirSync(dest,{recursive:true});
for(const dir of ['Assets','ThirdParty','Widgets','Workers']){
 const from=resolve(src,dir);if(!existsSync(from))throw Error('Cesium runtime ontbreekt: '+dir);
 cpSync(from,resolve(dest,dir),{recursive:true});
}
console.log('Cesium browserruntime lokaal voorbereid.');

// Pinned MapLibre runtime worker must be same-origin under the app CSP.
const vectorSrc=resolve(root,'node_modules/maplibre-gl/dist'),vectorDest=resolve(root,'public/maplibre');
mkdirSync(vectorDest,{recursive:true});
for(const naam of ['maplibre-gl-worker.mjs','maplibre-gl-shared.mjs'])cpSync(resolve(vectorSrc,naam),resolve(vectorDest,naam));
cpSync(resolve(root,'node_modules/maplibre-gl/LICENSE.txt'),resolve(vectorDest,'LICENSE.txt'));
