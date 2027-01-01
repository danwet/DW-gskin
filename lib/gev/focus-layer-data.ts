import {kaartLaagBeschikbaar,type KaartPlatform} from './kaart-platform';
import {decodeerBrugKaartlaag,type KaartBrugLees,type KaartBrugBron} from './kaart-web-bridge';
import {decodeVehiclePositions} from './gtfsRealtime.js';
import {ovPubliekeTekst,type OvPopupBron} from './kaart-ov-popup';
import {normalizeEarthquakeSnapshot} from './quake-records.js';
import {parseNatuurEvents} from './natuur-events';

import {parseScheepvaart} from './scheepvaart';
import {publiekeVliegtuigRegistratie} from './kaart-object-media';

export const LAGEN=[
 {id:'dag_nacht',label:'Dag- en nachtgrens',groep:'Aarde',bron:'Lokale zonberekening',url:'',interval:60,kleur:'#e4c78c',scope:'Wereld · actuele zonstand'},
 {id:'satellieten',label:'Actieve satellieten',groep:'Ruimte',bron:'CelesTrak · SGP4-baanmodel',url:'https://celestrak.org/NORAD/elements/',interval:8100,kleur:'#bfd6ff',scope:'Wereld · publieke actieve catalogus'},
 {id:'iss',label:'Internationaal ruimtestation (ISS)',groep:'Ruimte',bron:'CelesTrak · SGP4-baanmodel',url:'https://celestrak.org/NORAD/elements/',interval:8100,kleur:'#b8e4ff',scope:'Wereld · geschatte baanpositie'},
 {id:'vliegtuigen',label:'Vliegtuigen',groep:'Onderweg',bron:'adsb.lol · ODbL 1.0',url:'https://www.adsb.lol/docs/open-data/api',interval:175, kleur:'#7dc4f3',scope:'Nederland en omgeving'},
 {id:'ov',label:'Bussen & lokaal OV',groep:'Onderweg',bron:'OVapi / Stichting OpenGeo',url:'https://gtfs.ovapi.nl/README',interval:10,kleur:'#66dac1',scope:'Nederland'},
 {id:'scheepvaart',label:'Scheepvaart',groep:'Onderweg',bron:'Kystverket · NLOD 1.0',url:'https://www.kystverket.no/en/sea-transport-and-ports/ais/access-to-ais-data/',interval:180,kleur:'#70bec5',scope:'Noorse wateren · grote civiele schepen · indicatief'},
 {id:'verkeer',label:'Files & verkeersmeldingen',groep:'Onderweg',bron:'NDW open data',url:'https://opendata.ndw.nu/',interval:120,kleur:'#f4a451',scope:'Nederland'},
 {id:'radar',label:'Regenradar',groep:'Weer',bron:'RainViewer',url:'https://www.rainviewer.com/',interval:600,kleur:'#71aeea',scope:'Wereldwijde radardekking'},
 {id:'wind',label:'Wind',groep:'Weer',bron:'Open-Meteo · weermodel',url:'https://open-meteo.com/',interval:900,kleur:'#90cbd9',scope:'Nederland · model'},
 {id:'webcams',label:'Webcams',groep:'Weer',bron:'Windy Webcams',url:'https://www.windy.com/webcams',interval:0,kleur:'#b49cd9',scope:'Zichtbare kaart · Windy-sleutel vereist'},
 {id:'onweer',label:'Onweersverwachting',groep:'Weer',bron:'Open-Meteo · weermodel',url:'https://open-meteo.com/',interval:900,kleur:'#d5b5f6',scope:'Nederland · geen bliksemdetectie'},
 {id:'luchtkwaliteit',label:'Luchtkwaliteit',groep:'Weer',bron:'Open-Meteo / CAMS',url:'https://open-meteo.com/',interval:1800,kleur:'#8cba8a',scope:'Nederland · model'},
 {id:'aardbevingen',label:'Aardbevingen',groep:'Gebeurtenissen',bron:'USGS',url:'https://earthquake.usgs.gov/',interval:300,kleur:'#f6c477',scope:'Wereld · M2,5+ laatste 24 uur'},
 {id:'natuurbranden',label:'Natuurbranden',groep:'Gebeurtenissen',bron:'NASA EONET',url:'https://eonet.gsfc.nasa.gov/',interval:1800,kleur:'#f38c54',scope:'Wereld · open bronmeldingen, laatste 30 dagen'},
 {id:'vulkanen',label:'Vulkanen',groep:'Gebeurtenissen',bron:'NASA EONET',url:'https://eonet.gsfc.nasa.gov/',interval:1800,kleur:'#e56b6f',scope:'Wereld · open bronmeldingen, laatste 30 dagen'},
 {id:'zware_stormen',label:'Zware & tropische stormen',groep:'Gebeurtenissen',bron:'NASA EONET',url:'https://eonet.gsfc.nasa.gov/',interval:1800,kleur:'#78addd',scope:'Wereld · open bronmeldingen, laatste 7 dagen'},
] as const;
export type LaagId=typeof LAGEN[number]['id'];
// These are not pretend layers: they describe the outstanding source work.
export const MEER_LAGEN=[
 ['Treinen','NS / NDOV · gratis sleutel of realtime aansluiting'],
 ['Wereldwijde scheepvaart','Wereldbron zonder account of kosten nog niet bevestigd'],
 ['Onweerscellen & bliksem','KNMI CellWarn sleutel; echte bliksemdetectie gesloten'],
 ['Ruimtemissies & lanceringen','Launch Library 2 · koppeling nodig'],
 ['Brandperimeters','NASA FIRMS sleutel / NIFC · dekking controleren'],
 ['Wolken & stormvoorspellingen','NOAA / NHC · regionale dekking'],
 ['Nieuws op de kaart','GDELT / nieuwsagent · geografie afzonderlijk verifiëren'],
 ['Fietsdelen & publieke mobiliteit','GBFS · regionale feeds'],
 ['Publieke wegcamera’s & straatbeelden','Open lokale camera- en fotobronnen · dekking/licentie'],
 ['Kaartplaatsen & infrastructuur','OpenStreetMap · bron en toegestane gegevens'],
 ['Radio & natuurwaarnemingen','Radio Browser / iNaturalist · koppeling nodig'],
] as const;
export type KaartPuntData={id:string;lat:number;lon:number;label:string;clusterSize?:number;detail?:string;lijn?:number[];fileGemeld?:boolean;fileErnst?:"oranje"|"rood";fileRouteLijn?:number[];fileKaartLijn?:number[];fileVertragingSec?:number;fileWeg?:string;kleur?:string;richting?:number;snelheidKmh?:number;gemetenOp?:number;registratie?:string;militair?:boolean;ov?:OvPopupBron};
export type KaartSnapshot={punten:KaartPuntData[];tijd:number;radar?:{pad:string;host:string};status?:string;catalogus?:import("./satellieten").SatellietCatalogus;satellietPosities?:import("./satellieten").SatellietPositie[]};
const text=(v:unknown,n=100)=>typeof v==='string'?v.trim().slice(0,n):'';
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
const coords=(lat:number|null,lon:number|null):lat is number=>lat!==null&&lon!==null&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
const epoch=(n:number)=>n>1e12?n:n*1000;
const age=(ms:number,now:number,max:number)=>Number.isFinite(ms)&&ms<=now+120_000&&now-ms<=max;
export function parseFlights(d:any,now=Date.now()):KaartSnapshot{
 const t=num(d?.now);if(t===null||!age(epoch(t),now,360_000)||!Array.isArray(d?.ac))throw Error('Geen actuele luchtvaartbron');
 const punten:KaartPuntData[]=[];
 for(const a of d.ac.slice(0,2000)){
  const lat=num(a?.lat),lon=num(a?.lon),seen=num(a?.seen_pos)??num(a?.seen);
  if(!coords(lat,lon)||lon===null||seen===null||seen>120||seen<0||a.alt_baro==='ground')continue;
  const id=text(a.hex,24);if(!id)continue;
  // Public general ADS-B feed only: neutral military marker, no additional identifier, speed, route or photo enrichment.
  const militair=((num(a.dbFlags)??0)&1)!==0;if(militair){punten.push({id,lat,lon,label:'Militair vliegtuig',militair:true,gemetenOp:epoch(t)-seen*1000});continue;}
  const name=text(a.flight,20)||'Vliegtuig';
  const hoogte=num(a.alt_baro),gs=num(a.gs);punten.push({id,lat,lon,label:name,detail:hoogte!==null?Math.round(hoogte*.3048)+' m hoogte':undefined,richting:num(a.track)??undefined,snelheidKmh:gs!==null&&gs>=0&&gs<=800?gs*1.852:undefined,gemetenOp:epoch(t)-seen*1000,registratie:publiekeVliegtuigRegistratie(a.hex,a.r,a.dbFlags)});
 }
 return {punten,tijd:epoch(t)};
}
export function parseOV(bytes:Uint8Array,now=Date.now()):KaartSnapshot{
 const d=decodeVehiclePositions(bytes);
 if(d.truncated||d.incrementality!==0||!d.timestamp||!age(epoch(d.timestamp),now,600_000))throw Error('Geen actuele OV-stand');
 return {tijd:epoch(d.timestamp),punten:d.vehicles.filter(a=>a.timestamp&&age(epoch(a.timestamp),now,300_000)).slice(0,3500).map(a=>({id:a.id,lat:a.lat,lon:a.lon,label:'Lijn onbekend',ov:{routeId:a.routeId,tripId:a.tripId,realtimeTripId:a.realtimeTripId,destination:ovPubliekeTekst(a.vehicleHeadsign)},richting:a.bearing??undefined}))};
}
export function parseQuakes(d:any,now=Date.now()):KaartSnapshot{
 const rows=normalizeEarthquakeSnapshot(d);const t=num(d?.metadata?.generated);
 if(!rows||t===null||!age(epoch(t),now,1800_000))throw Error('Geen actuele USGS-stand');
 return {tijd:epoch(t),punten:rows.filter(a=>a.time!==null&&age(a.time,now,86_400_000)).map(a=>({id:a.stableId,lat:a.lat,lon:a.lon,label:'M '+a.mag.toFixed(1),detail:a.place||undefined}))};
}
const elems=(el:Document|Element,name:string)=>Array.from(el.getElementsByTagNameNS('*',name));
const val=(el:Document|Element,name:string)=>elems(el,name)[0]?.textContent?.trim()||'';
export function parseTraffic(xml:string,now=Date.now()):KaartSnapshot{
 const doc=new DOMParser().parseFromString(xml,'application/xml');
 if(doc.querySelector('parsererror')||!elems(doc,'situationRecord').length)throw Error('Geen NDW-stand');
 const time=Date.parse(val(doc,'publicationTime'));
 if(!age(time,now,600_000))throw Error('Verouderde NDW-stand');
 const punten:KaartPuntData[]=[];
 for(const [i,r] of elems(doc,'situationRecord').entries()){
  const begin=Date.parse(val(r,'overallStartTime')),eind=Date.parse(val(r,'overallEndTime'));
  if(Number.isFinite(begin)&&begin>now||Number.isFinite(eind)&&eind<now||val(r,'validityStatus')==='suspended')continue;
  const typ=r.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance','type')||'';
  const cause=val(r,'causeType'),congestion=val(r,'trafficTrendType')||val(r,'abnormalTrafficType');
  const laneType=val(r,'roadOrCarriagewayOrLaneManagementType'),speedType=val(r,'speedManagementType'),rerouting=val(r,'reroutingManagementType');
  const obstruction=val(r,'vehicleObstructionType')||val(r,'obstructionType'),network=val(r,'generalNetworkManagementType');
  // Routine lane controls have their own distinct DATEX II operator-action
  // class. Do not blanket-hide the class: carriagewayClosures is a full
  // rijbaan closure, unlike laneClosures (one or more individual rijstroken).
  if(typ.endsWith('RoadOrCarriagewayOrLaneManagement')){
   const routine=['laneClosures','lanesDeviated','narrowLanes','hardShoulderRunningInOperation','hardShoulderRunningNotInOperation','useOfSpecifiedLanesOrCarriagewaysAllowed','carPoolLaneInOperation','newRoadworksLayout','roadCleared','other',''].includes(laneType);
   const incident=['accident','obstruction','vehicleObstruction','fire','flooding','emergencyServices','naturalDisaster'].includes(cause);
   const omleiding=!!rerouting||network==='followDiversionSigns'||laneType==='followDiversionSigns'||elems(r,'reroutingItineraryDescription').length>0;
   const veiligheidsmelding=val(r,'safetyRelatedMessage')==='true';
   if(routine&&!incident&&!omleiding&&!veiligheidsmelding)continue;
  }
  const car=val(r,'carriageway');
  const names:Record<string,string>={laneClosures:'Rijstrook afgesloten',roadClosed:'Weg afgesloten',roadClosure:'Weg afgesloten',carriagewayClosures:'Rijbaan afgesloten',roadCleared:'Weg vrijgegeven',narrowLanes:'Versmalde rijstroken',singleAlternateLineTraffic:'Verkeer om en om',contraflow:'Tijdelijke tegengestelde rijrichting',speedRestrictionInOperation:'Tijdelijke snelheidslimiet',followDiversionSigns:'Omleiding',bridgeSwingInOperation:'Brug geopend',brokenDownVehicle:'Pechvoertuig',abandonedVehicle:'Achtergelaten voertuig',vehicleOnFire:'Voertuigbrand',objectOnTheRoad:'Voorwerp op de weg',stationaryTraffic:'Stilstaand verkeer',queuingTraffic:'File',slowTraffic:'Langzaam verkeer'};
  let label=names[laneType]||names[speedType]||names[rerouting]||names[network]||names[obstruction]||names[congestion];
  if(!label)label=typ.includes('AbnormalTraffic')?'File / langzaam verkeer':typ.includes('Accident')?'Ongeval':typ.includes('Roadworks')?'Wegwerkzaamheden':typ.includes('SpeedManagement')?'Verkeerssnelheidsmaatregel':typ.includes('ReroutingManagement')?'Omleiding':typ.includes('VehicleObstruction')?'Voertuig op de weg':typ.includes('GeneralObstruction')?'Obstakel op de weg':typ.includes('RoadOrCarriagewayOrLaneManagement')?cause==='roadMaintenance'?'Wegwerkzaamheden':'Rijstrook- of wegmaatregel':'Verkeersmelding';
  const queue=Number(val(r,'queueLength')),delay=Number(val(r,'delayTimeValue'));
  const actualFile=typ.includes('AbnormalTraffic')&&val(r,'probabilityOfOccurrence')==='certain'&&(queue>0||delay>0);
  if(typ.includes('AbnormalTraffic')&&!actualFile)label='Risico op file';
  // Strict route overlay metadata: the ordinary public layer can still show
  // nearby risk/point alerts, but only current, explicit congestion may color
  // a private route. NDW guidance closes stale situation records after 30 min.
  const fileGemeld=actualFile&&['stationaryTraffic','queuingTraffic','slowTraffic'].includes(val(r,'abnormalTrafficType'))&&age(Date.parse(val(r,'situationRecordVersionTime')),now,30*60_000);
  // A severe category is never inferred from geometry or queue length.
  // Stopped traffic, explicit high severity or >=10 minutes source delay
  // is severe; other confirmed queues are orange, including unknown severity.
  const fileErnst:"oranje"|"rood"|undefined=fileGemeld?
   (val(r,'abnormalTrafficType')==='stationaryTraffic'||['high','highest'].includes(val(r,'severity'))||Number.isFinite(delay)&&delay>=600&&delay<=21600?'rood':'oranje'):undefined;
  let fileRouteLijn:number[]|undefined,fileKaartLijn:number[]|undefined;
  if(fileGemeld){
   const geometrie=elems(r,'gmlLineString'),richtingen=elems(r,'alertCAffectedDirection').map(v=>v.textContent?.trim()),codes=elems(r,'alertCDirectionCoded').map(v=>v.textContent?.trim());
   // GML's ordered vertices define the geographic feature direction (DATEX II
   // v3 GML); require the corroborating NDW Alert-C direction to be aligned.
   // Do not infer a direction from a point or an unordered VILD reference.
   const rijbanen=elems(r,'carriageway').filter(e=>!elems(e,'carriageway').length).map(e=>e.textContent?.trim());
   if(geometrie.length===1){
    const g=geometrie[0],srs=(g.getAttribute('srsName')??'EPSG:4326').toUpperCase().replace(/\s+/g,'');
    const dimensie=g.getAttribute('srsDimension')||'2',pos=elems(g,'posList');
    if(['WGS84','EPSG:4326','URN:OGC:DEF:CRS:EPSG::4326'].includes(srs)&&dimensie==='2'&&pos.length===1){
     const n=(pos[0].textContent??'').trim().split(/\s+/).map(Number);
     if(n.length>=4&&n.length%2===0&&n.length<10000&&n.every(Number.isFinite)){
      const p:number[]=[];let geldig=true;
      for(let j=0;j<n.length;j+=2){
       // Netherlands and its near-border road network; reject an incompatible
       // coordinate order/CRS instead of silently joining invalid vertices.
       if(!coords(n[j],n[j+1])||n[j]<49||n[j]>55||n[j+1]<2||n[j+1]>9){geldig=false;break;}
       p.push(n[j+1],n[j]);
      }
      if(geldig&&p.length>=4&&p.some((v,i)=>i>=2&&v!==p[i%2])){
       // Public overview can display a verified geographic trajectory even if
       // its direction is unknown. Private route matching still requires the
       // original strict directional/main-carriageway evidence.
       fileKaartLijn=p;
       if(richtingen.length&&richtingen.every(v=>v==='aligned')&&codes.length===richtingen.length&&codes.every(v=>v==='positive'||v==='negative')&&rijbanen.length&&rijbanen.every(v=>v==='mainCarriageway'))fileRouteLijn=p;
      }
     }
    }
   }
  }
  const description=(name:string)=>elems(r,name).flatMap(e=>elems(e,'value').map(v=>text(v.textContent,240))).filter(Boolean);
  const comment=description('generalPublicComment'),omleiding=description('reroutingItineraryDescription'),oorzaak=description('causeDescription');
  const max=Number(val(r,'temporarySpeedLimit')), restricted=Number(val(r,'numberOfLanesRestricted'));
  // NDW describes arrow boards as VehicleObstruction/other with the
  // public comment "Pijlwagen". Routine generic vehicle points use the
  // same class/other; the safety-related flag is common to both and does
  // not, by itself, establish a blocked road. Retain concrete incidents.
  const pijlwagen=comment.some(v=>/\bpijl[\s-]*wagen\b/i.test(v));
  if(typ.endsWith('VehicleObstruction')&&(pijlwagen||label==='Voertuig op de weg')){
   const beperking=val(r,'trafficConstrictionType'),ernst=val(r,'severity');
   const afsluiting=['roadClosed','roadClosure','carriagewayClosures','laneClosures','roadBlocked','carriagewayBlocked','lanesBlocked','trafficBlocked','noPassage','trafficHeld'].some(v=>v===beperking||v===laneType);
   const ernstig=['high','highest','serious','severe'].includes(ernst)||['accident','fire','flooding','naturalDisaster'].includes(cause);
   const tekstBelemmering=[...comment,...oorzaak].some(v=>/\b(?:rijbaan|rijstrook|weg|verkeer)\s+(?:is\s+)?(?:geblokkeerd|afgesloten)|\bgeen doorgang\b|\bvoertuigbrand\b/i.test(v));
   if(!(afsluiting||ernstig||restricted>0||tekstBelemmering||rerouting==='followDiversionSigns'||network==='followDiversionSigns'))continue;
   if(label==='Voertuig op de weg')label=ernstig?'Ernstige voertuigbelemmering':'Voertuig belemmert verkeer';
  }
  const details=[...comment,...omleiding,...oorzaak];
  if(cause==='roadMaintenance'&&!details.some(v=>/werkzaamheden/i.test(v)))details.push('In verband met wegwerkzaamheden');
  if(Number.isFinite(max)&&max>0)details.push(`Maximaal ${Math.round(max)} km/u`);
  if(actualFile&&queue>0)details.push(`${Math.round(queue/100)/10} km file`);
  if(actualFile&&delay>0)details.push(`${Math.round(delay/60)} minuten vertraging`);
  if(Number.isFinite(restricted)&&restricted>0)details.push(`${restricted} ${restricted===1?'rijstrook':'rijstroken'} beperkt`);
  if(car==='entrySlipRoad')details.push('Toerit');else if(car==='exitSlipRoad')details.push('Afrit');
  const weg=val(r,'roadNumber')||val(r,'roadName');if(weg)details.push(weg);
  if(Number.isFinite(eind)&&eind>now)details.push('Gepland tot '+new Date(eind).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Amsterdam'}));
  const detail=[...new Set(details)].join(' · ')||'NDW meldt dit op deze locatie; verdere details niet beschikbaar.';
  const list=val(r,'posList').split(/\s+/).filter(Boolean).map(Number);
  const lijn:number[]=[];
  if(list.length>=4&&list.length%2===0&&list.length<10000&&list.every(Number.isFinite)){
   for(let j=0;j<list.length;j+=2)if(coords(list[j],list[j+1]))lijn.push(list[j+1],list[j]);
  }
  let lat=lijn[1],lon=lijn[0];
  if(!coords(num(lat),num(lon))){const a=val(r,'latitude'),b=val(r,'longitude');if(!a||!b)continue;lat=Number(a);lon=Number(b);}
  if(!coords(num(lat),num(lon)))continue;
  const id=r.getAttribute('id')||String(i);punten.push({id,lat,lon,label,detail,lijn:lijn.length>=4?lijn:undefined,fileGemeld:fileGemeld||undefined,fileErnst,fileRouteLijn,fileKaartLijn,fileVertragingSec:fileGemeld&&Number.isFinite(delay)&&delay>=60&&delay<=21600?delay:undefined,fileWeg:/^[AN]\s?\d{1,3}$/i.test(weg)?weg.toUpperCase().replace(/\s/g,""):undefined,kleur:actualFile?'#ed4e4e':undefined});
 }
 return {punten:punten.slice(0,2500),tijd:time};
}
export function parseWeather(d:any,id:'wind'|'onweer'|'luchtkwaliteit',now=Date.now()):KaartSnapshot{
 if(!Array.isArray(d)||!d.length)throw Error('Geen modelgegevens');
 const punten:KaartPuntData[]=[];let tijd=0;
 for(const r of d.slice(0,100)){
  const c=r?.current,lat=num(r?.latitude),lon=num(r?.longitude);
  if(!coords(lat,lon)||lon===null||!c)continue;
  const t=Date.parse(text(c.time)+'Z');if(!age(t,now,3600_000))continue;
  tijd=Math.max(tijd,t);
  const idp=lat+':'+lon;
  if(id==='wind'){const w=num(c.wind_speed_10m),dir=num(c.wind_direction_10m);if(w!==null&&dir!==null)punten.push({id:idp,lat,lon,label:Math.round(w)+' km/u',detail:'Wind · weermodel',richting:(dir+180)%360});}
  else if(id==='onweer'){const code=num(c.weather_code);if(code===95||code===96||code===99)punten.push({id:idp,lat,lon,label:'Onweer mogelijk',detail:'Weermodel, geen gemeten bliksem'});}
  else {const aqi=num(c.european_aqi);if(aqi!==null){const klasse=aqi<=40?'groen (≤ 40)':aqi<=60?'geel (40–60)':aqi<=80?'oranje (60–80)':'rood (> 80)';punten.push({id:idp,lat,lon,label:'AQI '+Math.round(aqi),detail:'Europees model · CAMS · kleurklasse '+klasse,kleur:aqi<=40?'#82bb89':aqi<=60?'#e4cb74':aqi<=80?'#e1a45c':'#d87667'});}}
 }
 if(!tijd)throw Error('Verouderde modelgegevens');return {punten,tijd};
}
export function parseRadar(d:any,now=Date.now()):KaartSnapshot{
 const host=d?.host,frame=d?.radar?.past?.at(-1),t=num(frame?.time),path=text(frame?.path,128);
 if(host!=='https://tilecache.rainviewer.com'||t===null||!age(epoch(t),now,2400_000)||!/^\/v2\/radar\/[a-zA-Z0-9_-]+$/.test(path))throw Error('Geen actuele radarstand');
 return {punten:[],tijd:epoch(t),radar:{host,pad:path}};
}
async function begrensdKlaar(b:Uint8Array):Promise<Uint8Array>{
 if(b[0]!==31||b[1]!==139)return b;
 const stream=new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
 const reader=stream.getReader();const parts:Uint8Array[]=[];let lengte=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;lengte+=value.byteLength;if(lengte>12_000_000)throw Error('Bronbestand te groot');parts.push(value)}}finally{await reader.cancel().catch(()=>{});}
 const out=new Uint8Array(lengte);let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length}return out;
}
export async function haalKaartlaag(id:LaagId,signal:AbortSignal,platform:KaartPlatform='native',brug?:KaartBrugLees):Promise<KaartSnapshot>{
 signal.throwIfAborted();
 if(id==='webcams')throw Error('Webcams gebruiken uitsluitend de zichtbare viewport');
 if(!kaartLaagBeschikbaar(platform,id,Boolean(brug)))throw Error('Laag alleen op Focus voor Mac of via een online werkbrug beschikbaar');
 // A pure local astronomical snapshot. No API and no location is needed.
 if(id==='dag_nacht')return {punten:[],tijd:Date.now(),status:'Actuele zonstand'};
 const natuur=id==='natuurbranden'||id==='vulkanen'||id==='zware_stormen';
 const native=natuur?'natuurgebeurtenissen':id==='wind'||id==='onweer'?'weer':id;
 let raw:Uint8Array;
 if(platform==='web'){
  // Browser transport is exactly one bounded, authenticated read through the
  // Mac bridge, never a native URL, direct provider call or fallback request.
  if(!brug)throw Error('Werkbrug niet beschikbaar');
  const bron=native as KaartBrugBron;
  raw=decodeerBrugKaartlaag(await brug(bron,signal),bron,signal);
 }else{
  const res=await fetch('/native/kaart-laag?laag='+native,{cache:'no-store',signal});if(!res.ok)throw Error(res.status===429?'Bronlimiet bereikt':res.status===503&&(id==='iss'||id==='satellieten')?'CelesTrak gepauzeerd · bron niet beschikbaar':'Bron niet beschikbaar');
  raw=new Uint8Array(await res.arrayBuffer());
 }
 const bytes=await begrensdKlaar(raw);signal.throwIfAborted();
 if(id==='iss'||id==='satellieten'){
  const {parseSatellietCatalogus,satellietPosities}=await import('./satellieten');
  const catalogus=parseSatellietCatalogus(new TextDecoder().decode(bytes),Date.now(),id==='iss');
  signal.throwIfAborted();const pos=satellietPosities(catalogus);
  if(!pos.length)throw Error('Geen actuele baanpositie');
  const baanDatum=new Date(catalogus.nieuwsteEpoch).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const status=(id==='iss'?'ISS':`${pos.length.toLocaleString('nl-NL')} / ${catalogus.aantalBron.toLocaleString('nl-NL')}`)+` · SGP4-schatting · baan t/m ${baanDatum}`;
  return {punten:[],tijd:Date.now(),status,catalogus,satellietPosities:pos};
 }
 if(id==='ov')return parseOV(bytes);
 const body=new TextDecoder().decode(bytes);if(id==='verkeer')return parseTraffic(body);
 const d=JSON.parse(body);
 if(id==='scheepvaart')return parseScheepvaart(d);
 if(natuur)return parseNatuurEvents(d,id);
 if(id==='vliegtuigen')return parseFlights(d);if(id==='aardbevingen')return parseQuakes(d);if(id==='radar')return parseRadar(d);
 return parseWeather(d,id);
}
