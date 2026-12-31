import type {KaartCameraStand} from './kaart-viewer-contract';
import type {KaartDoel} from './focus-viewer';
export type RustCamera={lat:number;lon:number;hoogte:number;richting:number;helling:number;vectorZoom?:number};
const key=(account:string)=>'focus:kaart-rust-freeze:v1:'+account.trim().toLowerCase();
const getal=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export function leesRustCamera(v:unknown):RustCamera|null{if(!v||typeof v!=='object')return null;const p=v as Partial<RustCamera>;if(!getal(p.lat,-90,90)||!getal(p.lon,-180,180)||!getal(p.hoogte,0.01,1e9)||!getal(p.richting,-360,360)||!getal(p.helling,0,60)||p.vectorZoom!==undefined&&!getal(p.vectorZoom,-2,18))return null;return {lat:p.lat,lon:p.lon,hoogte:p.hoogte,richting:p.richting,helling:p.helling,...(p.vectorZoom!==undefined?{vectorZoom:p.vectorZoom}:{})};}
export function opgeslagenRustCamera(account:string):RustCamera|null{if(!account.trim())return null;try{return leesRustCamera(JSON.parse(localStorage.getItem(key(account))??'null'));}catch{return null;}}
export function bewaarRustCamera(account:string,stand:KaartCameraStand):RustCamera|null{if(!account.trim())return null;const camera=leesRustCamera(stand);if(!camera)return null;try{localStorage.setItem(key(account),JSON.stringify(camera));return camera;}catch{return null;}}
export function rustCameraDoel(camera:RustCamera,gps?:{lat:number;lon:number}|null):KaartDoel{const centrum=gps&&getal(gps.lat,-90,90)&&getal(gps.lon,-180,180)?gps:camera;return {lat:centrum.lat,lon:centrum.lon,hoogte:camera.hoogte,label:'Kaart',rustCamera:{richting:camera.richting,helling:camera.helling,vectorZoom:camera.vectorZoom}};}
