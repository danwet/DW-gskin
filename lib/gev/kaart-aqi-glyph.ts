// Local air-quality marker, using only the source's existing AQI colour bands.
import {transportKleuren} from './kaart-transport-icons';
export const WEER_ICON_SIZE=18*1.15;
// Offset is in 64px texture units, before icon-size scaling. At 20.7px
// per marker this leaves a ~13px gap (even default 2px padding per side).
export const WEER_ICON_OFFSET=52;
export const AQI_KLEUREN=['#82bb89','#e4cb74','#e1a45c','#d87667'] as const;
export type WeerIcoonLaag='wind'|'luchtkwaliteit';
export function weerIcoonLaag(id:string):id is WeerIcoonLaag{return id==='wind'||id==='luchtkwaliteit';}
export function aqiKleur(kleur?:string){return AQI_KLEUREN.find(k=>k===kleur)??AQI_KLEUREN[0];}
export function weerLocatie(p:{lon:number;lat:number}):string{return p.lon+':'+p.lat;}
export function weerOffset(laag:WeerIcoonLaag,naast:boolean):number{return naast?(laag==='wind'?-1:1)*WEER_ICON_OFFSET*WEER_ICON_SIZE/64:0;}
export function maakAqiGlyph(_kleur:string):HTMLCanvasElement{
 const c=document.createElement('canvas');c.width=c.height=64;
 const ctx=c.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 // The warm sun is the layer's pictogram, never a weather prediction.
 // Model AQI and its category remain visible in the selected object's details.
 const warm='#f7c75d',outline='#493929';
 ctx.lineCap='round';ctx.lineJoin='round';
 const rays=new Path2D('M32 5 V11 M51 13 L47 17 M59 32 H53 M51 51 L47 47 M32 59 V53 M13 51 L17 47 M5 32 H11 M13 13 L17 17');
 ctx.strokeStyle=outline;ctx.lineWidth=7;ctx.stroke(rays);
 ctx.strokeStyle=warm;ctx.lineWidth=4;ctx.stroke(rays);
 ctx.beginPath();ctx.arc(32,32,17,0,Math.PI*2);ctx.fillStyle=warm;ctx.fill();ctx.strokeStyle=outline;ctx.lineWidth=3.5;ctx.stroke();
 return c;
}

export function maakWindGlyph(donker:boolean):HTMLCanvasElement{
 const c=document.createElement('canvas');c.width=c.height=64;
 const ctx=c.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 // Broad, filled gusts with the same contrasting outline as the OV glyph.
 const gusts=new Path2D('M8 16 H36 C46 16 46 7 39 7 M7 30 H47 C58 30 58 19 51 19 M11 44 H37 C48 44 48 56 40 56');
 const k=transportKleuren(donker);ctx.lineCap='round';ctx.lineJoin='round';
 ctx.lineWidth=12;ctx.strokeStyle=k.contour;ctx.stroke(gusts);
 ctx.lineWidth=8;ctx.strokeStyle=k.vulling;ctx.stroke(gusts);
 return c;
}
