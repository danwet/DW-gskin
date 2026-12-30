import 'maplibre-gl/dist/maplibre-gl.css';
let engine:Promise<typeof import('maplibre-gl')>|undefined;
/** Load only when the selected renderer needs it. Staged local worker is
 * identical to the pinned npm package, works with Next and Tauri CSP. */
export function laadVectorEngine(workerCount=2):Promise<typeof import('maplibre-gl')>{
 if(!engine){engine=import('maplibre-gl').then(mod=>{mod.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');mod.setWorkerCount(Math.max(1,Math.min(2,workerCount)));return mod;}).catch(err=>{engine=undefined;throw err;});}
 return engine;
}
