/** Decorative phone-only map. Coordinates stay in foreground memory; the
 * provider receives only the standard visible z12 raster tile addresses. */
export const MOBIELE_KAART_ZOOM=12, MOBIELE_TEGEL=256;
export const MOBIELE_LOCATIE_INTERVAL=12000, MOBIELE_LOCATIE_AFSTAND=300;
const WERELD=2**MOBIELE_KAART_ZOOM, PIXELS=WERELD*MOBIELE_TEGEL;
export type MobieleKaartPunt={lat:number;lon:number};
export type MobieleKaartCentrum=MobieleKaartPunt&{tijd:number;x:number;y:number};
export function groveMobieleLocatie(lat:number,lon:number):MobieleKaartPunt|null{
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85.05112878||Math.abs(lon)>180)return null;
 // ~200m local precision is ample for an unmarked decorative background.
 return {lat:Math.round(lat*500)/500,lon:Math.round(lon*500)/500};
}
const radial=(n:number)=>n*Math.PI/180;
export function mobieleAfstand(a:MobieleKaartPunt,b:MobieleKaartPunt){const d=radial(b.lat-a.lat),l=radial(b.lon-a.lon);const h=Math.sin(d/2)**2+Math.cos(radial(a.lat))*Math.cos(radial(b.lat))*Math.sin(l/2)**2;return 12742000*Math.asin(Math.sqrt(Math.min(1,h)));}
export function volgendeMobieleKaart(oud:MobieleKaartCentrum|null,punt:MobieleKaartPunt,tijd:number):MobieleKaartCentrum|null{
 if(!Number.isFinite(tijd))return oud;
 if(oud&&(tijd-oud.tijd<MOBIELE_LOCATIE_INTERVAL||mobieleAfstand(oud,punt)<MOBIELE_LOCATIE_AFSTAND))return oud;
 const sin=Math.sin(radial(punt.lat));let x=(punt.lon+180)/360*PIXELS;const y=Math.max(0,Math.min(PIXELS-1,(.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*PIXELS));
 // Keep the transform continuous even across the international date line.
 if(oud)x+=Math.round((oud.x-x)/PIXELS)*PIXELS;
 return {...punt,tijd,x,y};
}
export type MobieleTegel={key:string;x:number;y:number;url:string};
export function zichtbareMobieleTegels(centrum:MobieleKaartCentrum,breedte:number,hoogte:number):MobieleTegel[]{
 if(!Number.isFinite(breedte)||!Number.isFinite(hoogte)||breedte<=0||hoogte<=0||breedte>1440||hoogte>1440)return [];
 const l=Math.floor((centrum.x-breedte/2)/MOBIELE_TEGEL),r=Math.ceil((centrum.x+breedte/2)/MOBIELE_TEGEL)-1;
 const t=Math.max(0,Math.floor((centrum.y-hoogte/2)/MOBIELE_TEGEL)),b=Math.min(WERELD-1,Math.ceil((centrum.y+hoogte/2)/MOBIELE_TEGEL)-1);
 const tegels:MobieleTegel[]=[];
 for(let y=t;y<=b;y++)for(let x=l;x<=r;x++){const wx=((x%WERELD)+WERELD)%WERELD;tegels.push({key:`${x}:${y}`,x:x*MOBIELE_TEGEL,y:y*MOBIELE_TEGEL,url:`https://tile.openstreetmap.org/${MOBIELE_KAART_ZOOM}/${wx}/${y}.png`});}
 return tegels;
}
