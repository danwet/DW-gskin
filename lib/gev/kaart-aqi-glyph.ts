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
/** Separate visually conflicting weather grids, never their actual positions.
 * Start with screen-space overlap components, lay mixed components out along
 * the x axis, then merge any neighbouring component displaced into conflict.
 * A lone layer or a nonconflicting point stays centered. */
export const WEER_ICON_AFSTAND=2*WEER_ICON_OFFSET*WEER_ICON_SIZE/64;
export type WeerProjectie={key:string;laag:WeerIcoonLaag;x:number;y:number};
export function plaatsWeerIconen(punten:WeerProjectie[]):Map<string,number>{
 const offsets=new Map<string,number>();
 if(!punten.some(p=>p.laag==='wind')||!punten.some(p=>p.laag==='luchtkwaliteit'))return offsets;
 const p=punten.filter(q=>Number.isFinite(q.x)&&Number.isFinite(q.y)).sort((a,b)=>a.x-b.x||(a.laag===b.laag?0:a.laag==='wind'?-1:1)||a.y-b.y||a.key.localeCompare(b.key));
 let groups=p.map((_,i)=>({ids:[i],mix:false}));
 const overlap=(a:number,b:number,x:number[])=>Math.abs(p[a].y-p[b].y)<WEER_ICON_AFSTAND&&Math.abs(x[a]-x[b])<WEER_ICON_AFSTAND-.001;
 const layout=()=>{const x=p.map(q=>q.x);for(const g of groups){if(!g.mix)continue;const ids=[...g.ids].sort((a,b)=>a-b),mid=ids.reduce((sum,i)=>sum+p[i].x,0)/ids.length;ids.forEach((i,j)=>{x[i]=mid+(j-(ids.length-1)/2)*WEER_ICON_AFSTAND;});}return x;};
 // A mixed collision initiates each local cluster; subsequent collisions
 // against an adjacent marker merge into that cluster before recomputing.
 for(let pass=0;pass<p.length;pass++){
  const x=layout();let merged=false;
  outer:for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
   const a=groups[i],b=groups[j];if(!a.ids.some(k=>b.ids.some(l=>(a.mix||b.mix||p[k].laag!==p[l].laag)&&overlap(k,l,x))))continue;
   groups[i]={ids:[...a.ids,...b.ids],mix:true};groups.splice(j,1);merged=true;break outer;
  }
  if(!merged)break;
 }
 const x=layout();p.forEach((q,i)=>{const off=x[i]-q.x;if(Math.abs(off)>.001)offsets.set(q.key,off);});return offsets;
}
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
