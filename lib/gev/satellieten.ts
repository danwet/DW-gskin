/** Public orbital model only. No observer location and no external calls.
 * CelesTrak GP/OMM CSV + MIT satellite.js SGP4/SDP4.
 */
import {json2satrec,propagate,gstime,eciToEcf,eciToGeodetic,type OMMJsonObject,type SatRec} from 'satellite.js';
const MAX_CATALOG=30_000;
const MAX_EPOCH_AGE=7*24*60*60*1000;
const required=['OBJECT_NAME','OBJECT_ID','EPOCH','MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE','ARG_OF_PERICENTER','MEAN_ANOMALY','NORAD_CAT_ID','ELEMENT_SET_NO','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT'] as const;
const numeric=required.filter(x=>!['OBJECT_NAME','OBJECT_ID','EPOCH','NORAD_CAT_ID'].includes(x));
const boundedText=(v:string,n:number)=>v.trim().replace(/[\x00-\x1f\x7f<>]/g,'').slice(0,n);
function csvLine(line:string):string[]{
  const fields:string[]=[];let cur='',quoted=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){cur+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){fields.push(cur);cur='';}else cur+=c;
  }
  if(quoted)return [];
  fields.push(cur);return fields;
}
export type SatellietBaan={id:string;naam:string;epoch:number;record:SatRec};
export type SatellietCatalogus={banen:SatellietBaan[];aantalBron:number;nieuwsteEpoch:number;oudsteEpoch:number};
export function parseSatellietCatalogus(csv:string,now=Date.now(),alleenIss=false):SatellietCatalogus{
  if(csv.length>12_000_000)throw Error('Satellietcatalogus te groot');
  const lines=csv.replace(/^\uFEFF/,'').split(/\r?\n/);const headers=csvLine(lines[0]??'');
  if(!required.every(k=>headers.includes(k)))throw Error('Ongeldige CelesTrak-catalogus');
  const idx=Object.fromEntries(headers.map((h,i)=>[h,i]));const banen:SatellietBaan[]=[];let aantalBron=0,nieuwsteEpoch=0,oudsteEpoch=Number.POSITIVE_INFINITY;const seen=new Set<string>();
  for(let i=1;i<lines.length;i++){
    const line=lines[i];if(!line.trim()||line.length>1024)continue;if(!alleenIss)aantalBron++;if(banen.length>=MAX_CATALOG)continue;
    const cols=csvLine(line);if(cols.length!==headers.length)continue;
    const val=(k:string)=>cols[idx[k]]??'';
    const id=val('NORAD_CAT_ID'),naam=boundedText(val('OBJECT_NAME'),80);if(alleenIss){if(id!=='25544')continue;aantalBron++;}
    if(!/^\d{1,9}$/.test(id)||seen.has(id)||!naam)continue;
    if(numeric.some(k=>!val(k).trim()||!Number.isFinite(Number(val(k)))))continue;
    const epochString=val('EPOCH');if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/.test(epochString))continue;
    const epoch=Date.parse(epochString.endsWith('Z')?epochString:epochString+'Z');
    if(!Number.isFinite(epoch)||epoch>now+5*60_000||now-epoch>MAX_EPOCH_AGE)continue;
    const mm=Number(val('MEAN_MOTION')),e=Number(val('ECCENTRICITY')),inc=Number(val('INCLINATION'));
    if(mm<=0||mm>20||e<0||e>=1||inc<0||inc>180||val('EPHEMERIS_TYPE')&&val('EPHEMERIS_TYPE')!=='0')continue;
    const row=Object.fromEntries(headers.map((h,j)=>[h,cols[j]])) as unknown as OMMJsonObject;
    try{const record=json2satrec(row);if(record.error)continue;seen.add(id);banen.push({id,naam,epoch,record});nieuwsteEpoch=Math.max(nieuwsteEpoch,epoch);oudsteEpoch=Math.min(oudsteEpoch,epoch);}catch{/* Skip invalid orbital elements, never invent a position. */}
  }
  if(!banen.length)throw Error('Geen actuele baanelementen');
  return {banen,aantalBron,nieuwsteEpoch,oudsteEpoch};
}
export type SatellietPositie={id:string;naam:string;x:number;y:number;z:number;hoogteKm:number;snelheidKmh:number;epoch:number};
export function satellietPosities(catalogus:SatellietCatalogus,now=Date.now()):SatellietPositie[]{
  const date=new Date(now),gmst=gstime(date),result:SatellietPositie[]=[];
  for(const baan of catalogus.banen){
    if(now-baan.epoch>MAX_EPOCH_AGE)continue;
    try{
      const state=propagate(baan.record,date);if(!state||baan.record.error)continue;
      const xyz=eciToEcf(state.position,gmst),geo=eciToGeodetic(state.position,gmst);
      const snelheidKmh=Math.hypot(state.velocity.x,state.velocity.y,state.velocity.z)*3600;
      if(![xyz.x,xyz.y,xyz.z,geo.height,snelheidKmh].every(Number.isFinite)||geo.height<100||geo.height>200_000)continue;
      result.push({id:baan.id,naam:baan.naam,x:xyz.x*1000,y:xyz.y*1000,z:xyz.z*1000,hoogteKm:geo.height,snelheidKmh,epoch:baan.epoch});
    }catch{/* No invalid point rendered. */}
  }
  return result;
}
