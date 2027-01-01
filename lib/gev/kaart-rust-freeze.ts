import type {KaartCameraStand} from './kaart-viewer-contract';
import type {KaartDoel,KaartPunt} from './focus-viewer';
import {geldigPunt} from './kaart-doelen';
export type RustCamera={lat:number;lon:number;hoogte:number;richting:number;helling:number;vectorZoom?:number;gpsAnker?:KaartPunt};
const key=(account:string)=>'focus:kaart-rust-freeze:v1:'+account.trim().toLowerCase();
const getal=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export function leesRustCamera(v:unknown):RustCamera|null{if(!v||typeof v!=='object')return null;const p=v as Partial<RustCamera>;if(!getal(p.lat,-90,90)||!getal(p.lon,-180,180)||!getal(p.hoogte,0.01,1e9)||!getal(p.richting,-360,360)||!getal(p.helling,0,60)||p.vectorZoom!==undefined&&!getal(p.vectorZoom,-2,18))return null;return {lat:p.lat,lon:p.lon,hoogte:p.hoogte,richting:p.richting,helling:p.helling,...(p.vectorZoom!==undefined?{vectorZoom:p.vectorZoom}:{}),...(geldigPunt(p.gpsAnker)?{gpsAnker:{lat:p.gpsAnker.lat,lon:p.gpsAnker.lon}}:{})};}
export function opgeslagenRustCamera(account:string):RustCamera|null{if(!account.trim())return null;try{return leesRustCamera(JSON.parse(localStorage.getItem(key(account))??'null'));}catch{return null;}}
export function bewaarRustCamera(account:string,stand:KaartCameraStand,gpsAnker?:KaartPunt|null):RustCamera|null{if(!account.trim())return null;const camera=leesRustCamera({...stand,gpsAnker});if(!camera)return null;try{localStorage.setItem(key(account),JSON.stringify(camera));return camera;}catch{return null;}}
const RAD=Math.PI/180;
const MERCATOR_LAT=85.05112878;
const mercatorY=(lat:number)=>Math.asinh(Math.tan(Math.max(-MERCATOR_LAT,Math.min(MERCATOR_LAT,lat))*RAD));
const wikkelLengte=(lon:number)=>((lon+180)%360+360)%360-180;

export function rustCameraDoel(camera:RustCamera,gps?:KaartPunt|null):KaartDoel{
 const anker=camera.gpsAnker;
 let {lat,lon}=camera;
 if(anker&&geldigPunt(gps)&&(Math.abs(gps.lat-anker.lat)>=.001||Math.abs(wikkelLengte(gps.lon-anker.lon))>=.001)){
  // Translate the captured composition in map coordinates, keeping zoom
  // and orientation independent of the screen dimensions and GPS.
  const y=mercatorY(gps.lat)+(mercatorY(camera.lat)-mercatorY(anker.lat));
  lat=Math.max(-MERCATOR_LAT,Math.min(MERCATOR_LAT,Math.atan(Math.sinh(y))/RAD));
  lon=wikkelLengte(gps.lon+wikkelLengte(camera.lon-anker.lon));
 }
 return {lat,lon,hoogte:camera.hoogte,label:'Kaart',rustCamera:{richting:camera.richting,helling:camera.helling,vectorZoom:camera.vectorZoom}};
}
