import type {KaartSnapshot} from './focus-layer-data';
/** Provider v3 bounds: zoom 4 accepts 22.5°×45°; each higher zoom halves
 * allowed spans. Queries use only coarse viewport bounds, never a GPS pin. */
export type WebcamViewport={northLat:number;eastLon:number;southLat:number;westLon:number;zoom:number};
export const WINDY_ZOOM_MELDING='Zoom verder in om webcams te tonen.';
export const WINDY_DEBOUNCE_MS=650,WINDY_MIN_INTERVAL_MS=5000;
export function begrensWebcamViewport(p:WebcamViewport|null|undefined):WebcamViewport|null{
 if(!p||Object.values(p).some(v=>typeof v!=='number'||!Number.isFinite(v))||p.northLat<=p.southLat||p.eastLon<=p.westLon||p.northLat>90||p.southLat< -90||p.eastLon>180||p.westLon< -180||p.zoom<4)return null;
 // Coarse at country scale, precise enough at street scale for distinct
 // provider clusters. Four decimals matches the native cache key.
 const scale=p.zoom>=14?10000:p.zoom>=10?1000:100;
 const northLat=Math.min(90,Math.ceil(p.northLat*scale)/scale),southLat=Math.max(-90,Math.floor(p.southLat*scale)/scale),eastLon=Math.min(180,Math.ceil(p.eastLon*scale)/scale),westLon=Math.max(-180,Math.floor(p.westLon*scale)/scale);
 const lat=northLat-southLat,lon=eastLon-westLon;if(lat>22.5||lon>45||lat<=0||lon<=0)return null;
 let zoom=Math.max(4,Math.min(18,Math.floor(p.zoom)));while(zoom>4&&(lat>22.5/2**(zoom-4)||lon>45/2**(zoom-4)))zoom--;
 return {northLat,eastLon,southLat,westLon,zoom};
}
export function parseWebcamClusters(raw:unknown):KaartSnapshot{
 if(!raw||typeof raw!=='object')throw Error('Webcams niet beschikbaar');const d=raw as Record<string,unknown>;
 if(!Array.isArray(d.punten)||d.punten.length>1000||typeof d.tijd!=='number'||!Number.isFinite(d.tijd))throw Error('Webcams niet beschikbaar');
 const punten=d.punten.flatMap((v:unknown)=>{if(!v||typeof v!=='object')return [];const p=v as Record<string,unknown>;if(typeof p.id!=='string'||p.id.length<1||p.id.length>120||typeof p.lat!=='number'||!Number.isFinite(p.lat)||Math.abs(p.lat)>90||typeof p.lon!=='number'||!Number.isFinite(p.lon)||Math.abs(p.lon)>180||typeof p.clusterSize!=='number'||!Number.isInteger(p.clusterSize)||p.clusterSize<1||p.clusterSize>1000000||typeof p.label!=='string')return [];
  return [{id:p.id,lat:p.lat,lon:p.lon,label:p.label.trim().slice(0,120),clusterSize:p.clusterSize,detail:p.clusterSize>1?`${p.clusterSize} webcams · zoom in`:'Webcam · Windy',kleur:'#b49cd9'}];});
 return {punten,tijd:d.tijd,status:typeof d.status==='string'&&d.status===WINDY_ZOOM_MELDING?WINDY_ZOOM_MELDING:punten.length?`${punten.length} locaties · Windy`:'Geen webcams in dit gebied'};
}
