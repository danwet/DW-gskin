// Local air-quality marker, using only the source's existing AQI colour bands.
import {transportKleuren} from './kaart-transport-icons';
export const WEER_ICON_SIZE=18*1.15;
export const WEER_ICON_OFFSET=36;
export const AQI_KLEUREN=['#82bb89','#e4cb74','#e1a45c','#d87667'] as const;
export type WeerIcoonLaag='wind'|'luchtkwaliteit';
export function weerIcoonLaag(id:string):id is WeerIcoonLaag{return id==='wind'||id==='luchtkwaliteit';}
export function aqiKleur(kleur?:string){return AQI_KLEUREN.find(k=>k===kleur)??AQI_KLEUREN[0];}
export function weerLocatie(p:{lon:number;lat:number}):string{return p.lon+':'+p.lat;}
export function weerOffset(laag:WeerIcoonLaag,naast:boolean):number{return naast?(laag==='wind'?-1:1)*WEER_ICON_OFFSET*WEER_ICON_SIZE/64:0;}
export function maakAqiGlyph(kleur:string):HTMLCanvasElement{
 const c=document.createElement('canvas');c.width=c.height=64;
 const ctx=c.getContext('2d');if(!ctx)throw Error('Kaarticoon niet beschikbaar');
 // A cloud with three particulate marks below: reads as air quality, not wind.
 const wolk=new Path2D('M14 37 C7 37 4 32 4 26 C4 19 10 14 17 15 C19 9 25 6 32 6 C42 6 47 12 49 19 C56 18 60 23 60 29 Q60 37 51 37 Z');
 ctx.lineJoin='round';ctx.lineWidth=4;ctx.strokeStyle='#25333c';ctx.fillStyle=aqiKleur(kleur);ctx.fill(wolk);ctx.stroke(wolk);
 // Solid particles with a dark outline remain distinguishable on light maps.
 for(const [x,y] of [[15,48],[32,55],[49,48]]){ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.stroke();}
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
