import type {KaartPaletKleuren} from './kaart-palet';
type RGB=readonly [number,number,number];type Soort=keyof KaartPaletKleuren;
// Canonical OSM Carto raster anchors (style/style.mss, water.mss,
// landcover.mss, buildings.mss, road-colors-generated.mss, roads.mss).
// Actual antialiased raster pixels are not vector features; matching colour
// anchors plus local luminance gives a bounded approximation, not semantics.
const ANKERS:Record<Soort,readonly string[]>={
 land:['#f2efe9','#eef0d5','#eee5dc','#f5e9c6','#fff1ba','#f5dcba','#e6dcd1'],
 water:['#aad3df','#8fcadd','#b5dce7','#9ac6d5'],
 park:['#cdebb0','#c8d7ab','#add19e','#c8facc','#c9e1bf','#aedfa3','#aacbaf','#def6c0','#88e0be','#d6d99f'],
 block:['#e0dfdf','#dddddd','#d0d0d0','#d9d0c9','#ebdbe8','#ffd6d1','#f2dad9','#e9e7e2','#dadae0','#dfddce'],
 block2:['#b9b9b9','#c7c7b4','#c5c3c3','#c6b3c3','#c7c9ae','#d1b2b0','#d99c95','#b8b8b8','#cbbfb6','#adadad'],
 minor:['#eeeeee','#f5f5f5','#e7e7e7','#dbdbdb','#c0c0c0'],
 road:['#ffffff','#fdfdfd','#fbfbfb','#f8f8f8'],
 artery:['#e892a2','#f9b29c','#fcd6a4','#f7fabf','#e66e89','#f6967a','#f4c37d','#e7ed9d','#dc2a67','#c84e2f','#a06b00','#707d05','#c24e6b','#d1684a','#c78d2b','#a4b329'],
 place:['#000000','#292929','#333333','#444444','#555555','#666666','#777777','#46673b','#426b7c','#620728','#5f1c0c','#503000','#364000'],
};
const rgb=(hex:string):RGB=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
const lum=(p:RGB)=>.2126*p[0]+.7152*p[1]+.0722*p[2];
const clamp=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
const pack=(p:RGB)=>p[0]|(p[1]<<8)|(p[2]<<16);
const exactKey=(p:RGB)=>(p[0]<<16)|(p[1]<<8)|p[2];
const bin=(r:number,g:number,b:number)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);
type Anchor={r:number;g:number;b:number;y:number;doel:RGB;groep:number};
export type KaartRasterLut={lut:Uint32Array;botsing:Uint8Array;exact:Map<number,number>};
/** Compile a small colour lookup, retaining exact canonical fills even when
 * anti-aliased pixels are approximations. Only conflicting bins need a Map
 * check per pixel, keeping typical processing a cheap packed array lookup. */
function rasterCompiler(kleuren:KaartPaletKleuren,donker:boolean){
 const anchors:Anchor[]=[],exact=new Map<number,number>();
 const bins=new Map<number,number>(),botsing=new Uint8Array(32*32*32),lut=new Uint32Array(32*32*32);
 let groep=0;
 for(const [soort,hexes] of Object.entries(ANKERS) as [Soort,readonly string[]][]){
  for(const hex of hexes){const bron=rgb(hex),target=rgb(kleuren[soort]),y=lum(bron);
   const offset=soort==='artery'&&y<150?-20:0;
   const doel:RGB=[clamp(target[0]+offset),clamp(target[1]+offset),clamp(target[2]+offset)];
   anchors.push({r:bron[0],g:bron[1],b:bron[2],y,doel,groep});const waarde=pack(doel),index=bin(...bron);exact.set(exactKey(bron),waarde);
   const eerder=bins.get(index);if(eerder!==undefined&&eerder!==waarde)botsing[index]=1;else bins.set(index,waarde);
  }
  groep++;
 }
 const compileerR=(r:number)=>{const rr=Math.min(255,r*8+4);
  for(let g=0;g<32;g++){const gg=Math.min(255,g*8+4);
   for(let b=0;b<32;b++){
    const bb=Math.min(255,b*8+4);let first=anchors[0],d1=Infinity,second=anchors[0],d2=Infinity;
    for(const a of anchors){const dr=rr-a.r,dg=gg-a.g,db=bb-a.b,d=.85*dr*dr+1.15*dg*dg+db*db;
     if(d<d1){if(a.groep!==first.groep){second=first;d2=d1;}first=a;d1=d;}
     else if(a.groep!==first.groep&&d<d2){second=a;d2=d;}
    }
    const blend=d1<45?0:Math.min(.48,d1/(d1+d2));const delta=Math.max(-20,Math.min(20,(.2126*rr+.7152*gg+.0722*bb-first.y)*(donker?-.35:.35)));
    const f=first.doel,e=second.doel,wr=1-blend;
    lut[(r<<10)|(g<<5)|b]=clamp(f[0]*wr+e[0]*blend+delta)|(clamp(f[1]*wr+e[1]*blend+delta)<<8)|(clamp(f[2]*wr+e[2]*blend+delta)<<16);
   }
  }
 };
 const finish=()=>{for(const [index,waarde] of bins)if(!botsing[index])lut[index]=waarde;return {lut,botsing,exact};};
 return {compileerR,finish};
}
export function maakPaletRasterLut(kleuren:KaartPaletKleuren,donker:boolean):KaartRasterLut{const c=rasterCompiler(kleuren,donker);for(let r=0;r<32;r++)c.compileerR(r);return c.finish();}
/** Yield in small slices; cancellation drops the incomplete LUT immediately. */
export async function maakPaletRasterLutAsync(kleuren:KaartPaletKleuren,donker:boolean,actueel:()=>boolean):Promise<KaartRasterLut|null>{
 const c=rasterCompiler(kleuren,donker);for(let r=0;r<32;r++){if(!actueel())return null;c.compileerR(r);if(r%2===1&&r!==31)await new Promise<void>(ok=>setTimeout(ok,0));}return actueel()?c.finish():null;
}
/** Transform only base pixels, preserving every pixel's original alpha. */
export function kleurTegel(data:Uint8ClampedArray,transform:KaartRasterLut):void{
 const {lut,botsing,exact}=transform;
 for(let i=0;i<data.length;i+=4){if(data[i+3]===0)continue;const r=data[i],g=data[i+1],b=data[i+2],index=((r>>3)<<10)|((g>>3)<<5)|(b>>3);const out=botsing[index]?(exact.get((r<<16)|(g<<8)|b)??lut[index]):lut[index];data[i]=out&255;data[i+1]=(out>>8)&255;data[i+2]=(out>>16)&255;}
}
