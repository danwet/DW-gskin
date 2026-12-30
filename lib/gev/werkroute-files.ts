// Match a private work route against public, directional NDW file geometry.
// All arithmetic and coordinates stay in the local view. This is deliberately
// conservative: a nearby point, crossing, parallel road or opposite-direction
// carriageway cannot by itself turn any part of the route red/orange.
import type {WerkrouteLijn} from './werkroute-kaart';
import type {KaartSnapshot} from './focus-layer-data';
type P=[number,number];
type S={a:P;b:P;len:number;ux:number;uy:number};
type I={begin:number;eind:number};
type Ernst='oranje'|'rood';
type FileS=S&{ernst:Ernst};
export type FileRouteDeel={lijn:WerkrouteLijn;ernst:Ernst};
const DEG=Math.PI/180,R=6371000,CEL=200;
const MAX_OFFSET=3.0,MIN_OVERLAP=90,MIN_DIRECTION_DOT=Math.cos(8*DEG);
const MAX_SEGMENT=1500,MAX_SEGMENTEN=18000,MAX_CANDIDATEN=300000;
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const valid=(p:unknown):p is P=>Array.isArray(p)&&p.length===2&&finite(p[0])&&finite(p[1])&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
function segment(a:P,b:P):S|null{
 const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);return len>.05?{a,b,len,ux:dx/len,uy:dy/len}:null;
}
function clip(i:I,origin:number,slope:number,low:number,high:number):I|null{
 if(Math.abs(slope)<1e-10)return origin>=low&&origin<=high?i:null;
 const a=(low-origin)/slope,b=(high-origin)/slope,begin=Math.max(i.begin,Math.min(a,b)),eind=Math.min(i.eind,Math.max(a,b));
 return eind>begin?{begin,eind}:null;
}
function overlap(route:S,file:S):I|null{
 const dot=route.ux*file.ux+route.uy*file.uy;if(dot<MIN_DIRECTION_DOT)return null;
 const x=route.a[0]-file.a[0],y=route.a[1]-file.a[1];
 // A shallow-angle crossing can remain very close for dozens of metres.
 // Reject a segment clearly traversing opposite sides of the other line,
 // even when a short interior part meets the directional corridor.
 const fa=route.ux*(file.a[1]-route.a[1])-route.uy*(file.a[0]-route.a[0]);
 const fb=route.ux*(file.b[1]-route.a[1])-route.uy*(file.b[0]-route.a[0]);
 const ra=file.ux*y-file.uy*x,rb=file.ux*(route.b[1]-file.a[1])-file.uy*(route.b[0]-file.a[0]);
 const straddles=(a:number,b:number)=>a>MAX_OFFSET&&b< -MAX_OFFSET||a< -MAX_OFFSET&&b>MAX_OFFSET;
 if(straddles(fa,fb)||straddles(ra,rb))return null;
 // Project onto the finite file segment and perpendicular corridor, never
 // extend a colored strip beyond the actually described endpoints.
 const i=clip({begin:0,eind:route.len},x*file.ux+y*file.uy,dot,0,file.len);
 if(!i)return null;
 return clip(i,file.ux*y-file.uy*x,file.ux*route.uy-file.uy*route.ux,-MAX_OFFSET,MAX_OFFSET);
}
const key=(x:number,y:number)=>x+':'+y;
function cells(s:S,padding=MAX_OFFSET):[number,number,number,number]{
 return [Math.floor((Math.min(s.a[0],s.b[0])-padding)/CEL),Math.floor((Math.max(s.a[0],s.b[0])+padding)/CEL),
  Math.floor((Math.min(s.a[1],s.b[1])-padding)/CEL),Math.floor((Math.max(s.a[1],s.b[1])+padding)/CEL)];
}
const leeg=(begrensd=false)=>({segmenten:[] as FileRouteDeel[],begrensd});
function betrouwbareBlokken(intervallen:I[]):I[]{
 intervallen.sort((a,b)=>a.begin-b.begin||a.eind-b.eind);
 const blokken:I[]=[];
 for(const m of intervallen){const prev=blokken.at(-1);if(prev&&m.begin<=prev.eind+.02)prev.eind=Math.max(prev.eind,m.eind);else blokken.push({...m});}
 return blokken.filter(m=>m.eind-m.begin>=MIN_OVERLAP);
}
export function matchWerkrouteFiles(lijn:WerkrouteLijn,snapshot:KaartSnapshot,now=Date.now()):{segmenten:FileRouteDeel[];begrensd:boolean}{
 if(!finite(snapshot.tijd)||snapshot.tijd>now+120_000||now-snapshot.tijd>600_000)return leeg(true);
 if(!Array.isArray(lijn)||lijn.length<2||lijn.length>16384||!lijn.every(valid))return leeg();
 // The source is specific to the Netherlands. This local metre projection is
 // suitable for short Dutch road segments, not global/dateline routes.
 if(lijn.some(([lon,lat])=>lon<2||lon>9||lat<49||lat>55))return leeg(true);
 const [refLon,refLat]=lijn[Math.floor(lijn.length/2)],mx=R*DEG*Math.cos(refLat*DEG),my=R*DEG;
 const project=([lon,lat]:P):P=>[(lon-refLon)*mx,(lat-refLat)*my];
 const punten=lijn.map(project),cum=[0];let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(let i=0;i<punten.length;i++){const p=punten[i];minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);if(i)cum.push(cum[i-1]+Math.hypot(p[0]-punten[i-1][0],p[1]-punten[i-1][1]));}
 const files:FileS[]=[],grid=new Map<string,number[]>();let begrensd=false;
 outer:for(const p of snapshot.punten){
  const g=p.fileRouteLijn,ernst=p.fileErnst;
  if(!p.fileGemeld||!(ernst==='oranje'||ernst==='rood')||!g||g.length<4||g.length%2!==0||g.length>=10000||!g.every(finite))continue;
  // Skip one malformed directional polyline in its entirety, not just vertices.
  if(g.some((n,i)=>i%2?n<49||n>55:n<2||n>9))continue;
  for(let i=0;i+3<g.length;i+=2){
   const a=project([g[i],g[i+1]]),b=project([g[i+2],g[i+3]]);
   if(Math.max(a[0],b[0])+MAX_OFFSET<minX||Math.min(a[0],b[0])-MAX_OFFSET>maxX||Math.max(a[1],b[1])+MAX_OFFSET<minY||Math.min(a[1],b[1])-MAX_OFFSET>maxY)continue;
   const s=segment(a,b);if(!s)continue;
   if(s.len>MAX_SEGMENT){begrensd=true;continue;}
   if(files.length>=MAX_SEGMENTEN){begrensd=true;break outer;}
   const id=files.push({...s,ernst})-1,[x0,x1,y0,y1]=cells(s);
   for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const k=key(x,y),v=grid.get(k);if(v)v.push(id);else grid.set(k,[id]);}
  }
 }
 if(!files.length)return {segmenten:[],begrensd};
 const intervallen:Record<Ernst,I[]>={oranje:[],rood:[]};let kandidaten=0;
 outer:for(let i=0;i+1<punten.length;i++){
  const r=segment(punten[i],punten[i+1]);if(!r)continue;
  // Splitting an unreasonably sparse route chord would invent road shape,
  // so leave it blue rather than make a guess.
  if(r.len>MAX_SEGMENT){begrensd=true;continue;}
  const [x0,x1,y0,y1]=cells(r,0),ids=new Set<number>();
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(const id of grid.get(key(x,y))??[])ids.add(id);
  for(const id of ids){
   if(++kandidaten>MAX_CANDIDATEN){begrensd=true;break outer;}
   const f=files[id],m=overlap(r,f);if(m)intervallen[f.ernst].push({begin:cum[i]+m.begin,eind:cum[i]+m.eind});
  }
 }
 // Keep only contiguous evidence over a meaningful distance. In particular,
 // the short intersection of two crossing roads never colors a route stretch.
 const rood=betrouwbareBlokken(intervallen.rood),oranje=betrouwbareBlokken(intervallen.oranje);
 // Red takes priority only where both independently confirmed colors overlap.
 const blokken:Array<I&{ernst:Ernst}>=rood.map(m=>({...m,ernst:'rood'}));
 let j=0;
 for(const o of oranje){
  let begin=o.begin;while(j<rood.length&&rood[j].eind<=begin)j++;
  for(let k=j;k<rood.length&&rood[k].begin<o.eind;k++){
   const r=rood[k];if(r.begin>begin)blokken.push({begin,eind:Math.min(r.begin,o.eind),ernst:'oranje'});
   begin=Math.max(begin,r.eind);if(begin>=o.eind)break;
  }
  if(begin<o.eind)blokken.push({begin,eind:o.eind,ernst:'oranje'});
 }
 blokken.sort((a,b)=>a.begin-b.begin);
 const segmenten:FileRouteDeel[]=[];let ri=0;
 const point=(afstand:number,i:number):P=>{const s=cum[i+1]-cum[i],t=s>0?Math.max(0,Math.min(1,(afstand-cum[i])/s)):0;return [lijn[i][0]+(lijn[i+1][0]-lijn[i][0])*t,lijn[i][1]+(lijn[i+1][1]-lijn[i][1])*t];};
 for(const m of blokken){
  if(m.eind-m.begin<=.05)continue;
  while(ri+1<cum.length-1&&cum[ri+1]<m.begin)ri++;
  const deel:WerkrouteLijn=[point(m.begin,ri)];
  while(ri+1<cum.length-1&&cum[ri+1]<m.eind){ri++;deel.push([...lijn[ri]]);}
  deel.push(point(m.eind,ri));if(deel.length>=2)segmenten.push({lijn:deel,ernst:m.ernst});
 }
 return {segmenten,begrensd};
}
