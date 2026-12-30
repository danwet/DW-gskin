import type {KaartSnapshot} from './focus-layer-data';
import {matchWerkrouteFiles} from './werkroute-files';
import {valideerWerkroute,type WerkrouteLijn} from './werkroute-kaart';
import {geldigeFileKaartId} from '../specialist-monitor';
const num=(v:unknown,min:number,max:number)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max?Math.round(v):null;
const afstand=(line:WerkrouteLijn)=>line.slice(1).reduce((sum,p,i)=>{const a=line[i],r=Math.PI/180;return sum+6371000*r*Math.hypot((p[0]-a[0])*Math.cos((p[1]+a[1])/2*r),p[1]-a[1]);},0);
export type Werkvertraging={minuten:number;extra:number;weg?:string;kaartId?:string};
/** Only a current, directionally confirmed file whose geometry is practically
 * fully on the computed route and has a positive source delay. Never sum
 * overlapping incidents or estimate delay from file length or map color. */
export function werkrouteVertraging(lijn:WerkrouteLijn,minuten:number,snapshot:KaartSnapshot,nu=Date.now()):Werkvertraging|null{
  if(num(minuten,1,360)===null)return null;
  const kandidaten=snapshot.punten.filter(p=>p.fileGemeld&&p.fileRouteLijn&&num(p.fileVertragingSec,60,21600)!==null).slice(0,100);let best:Werkvertraging|null=null;
  for(const p of kandidaten){const raw=p.fileRouteLijn!,file:WerkrouteLijn=[];for(let i=0;i<raw.length;i+=2)file.push([raw[i],raw[i+1]]);const f=valideerWerkroute(file);if(!f)continue;const lengte=afstand(f);if(lengte<90)continue;const m=matchWerkrouteFiles(lijn,{tijd:snapshot.tijd,punten:[p]},nu);const gematcht=m.segmenten.reduce((d,s)=>d+afstand(s.lijn),0);if(m.begrensd||gematcht<lengte*.9)continue;const extra=Math.round(p.fileVertragingSec!/60);if(extra<1||extra>=minuten)continue;if(!best||extra>best.extra)best={minuten,extra,weg:p.fileWeg,...(geldigeFileKaartId(p.id)?{kaartId:p.id}:{})};}
  return best;
}
