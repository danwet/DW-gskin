/** Match the existing Cesium camera's local top-down footprint: 60-degree
 * field of view on the longest visible board dimension, 512px vector tiles. */
const OMTREK=2*Math.PI*6378137, FOV_FACTOR=2*Math.tan(Math.PI/6);
const cosLat=(lat:number)=>Math.max(.09,Math.cos(Math.max(-85,Math.min(85,lat))*Math.PI/180));
export const vectorZoomVoorHoogte=(hoogte:number,lat:number,maat:number)=>Math.max(-2,Math.min(18,Math.log2(OMTREK*cosLat(lat)*Math.max(maat,1)/(512*FOV_FACTOR*Math.max(hoogte,1)))));
export const vectorHoogteVoorZoom=(zoom:number,lat:number,maat:number)=>OMTREK*cosLat(lat)*Math.max(maat,1)/(512*FOV_FACTOR*2**zoom);

/** Only an explicitly captured camera carries angle/zoom beyond normal flight. */
export function vectorCameraDoel(d:import('./focus-viewer').KaartDoel,maat:number){const lat=Math.max(-85,Math.min(85,d.lat));return {center:[d.lon,lat] as [number,number],zoom:d.rustCamera?.vectorZoom??vectorZoomVoorHoogte(Math.max(d.webcamCluster||d.rustCamera?1:1500,Math.min(75000000,d.hoogte)),lat,maat),bearing:d.rustCamera?.richting??0,pitch:d.rustCamera?.helling??0};}
