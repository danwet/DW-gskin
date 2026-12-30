import type { CalendarEvent } from "./types";
export const MINUUT = 60_000;
export const MAX_VOORAF = 6 * 60 * MINUUT;
export const AANKOMST_BUFFER = 10 * MINUUT;
export type ReisLocatie = { lat:number; lon:number; nauwkeurigheid:number };
export type ReisAfspraak = { sleutel:string; start:number; adres:string; naam:string; virtueel?:boolean };
export type ReisMeting = { seconden:number; meters:number };
export type ReisFile={extra:number;weg?:string;kaartId?:string};
export type ReisStand = { oorsprong:ReisLocatie; basis:number; minuten:number; laatst:number; meters:number; file?:ReisFile; gemeldVertrek?:number; gemeldMinuten?:number; vertrekGemeld?:boolean;fileOnderbrokenVertrek?:number;vertrekOnderbroken?:boolean };

/** Actual locations only; online/hybrid notes and ambiguous place names aren't addresses. */
export function fysiekAdres(location?:string):string | null {
  const adres=location?.trim() ?? "";
  if(adres.length<7 || adres.length>180 || /https?:|www\.|@|zoom|online|teams|meet\.google|webex|telefonisch|videobellen|video call/i.test(adres) || /[\r\n\t]/.test(adres))return null;
  // Appointment dialog emits street + house number, then postcode/locality/country.
  const [straat,...rest]=adres.split(",").map(x=>x.trim());
  if(!/\p{L}/u.test(straat)||!/\s\d+[\p{L}\d/-]*$/u.test(straat)||!rest.some(s=>/\p{L}{2,}/u.test(s)))return null;
  return adres;
}
export function relevanteReizen(events:CalendarEvent[],nu:number):ReisAfspraak[] {
  const uit:ReisAfspraak[]=[];
  const gezien=new Set<string>();
  for(const a of events){
    const start=typeof a.start==="string"&&/T\d{2}:\d{2}/.test(a.start)?Date.parse(a.start):NaN;
    if(a.allDay||a.localHold||!Number.isFinite(start)||start<=nu||start>nu+MAX_VOORAF)continue;
    const adres=fysiekAdres(a.location);if(!adres)continue;
    const sleutel=JSON.stringify([a.id,a.calendarId??"",start,adres]);if(gezien.has(sleutel))continue;
    gezien.add(sleutel);
    const naam=a.title.replace(/https?:\/\/\S+|\S+@\S+|<[^>]*>/g,"").trim().slice(0,100)||"je afspraak";
    uit.push({sleutel,start,adres,naam});
  }
  return uit.sort((a,b)=>a.start-b.start);
}
export function bruikbareLocatie(c:ReisLocatie):boolean {
  return Number.isFinite(c.lat)&&Number.isFinite(c.lon)&&Math.abs(c.lat)<=90&&Math.abs(c.lon)<=180&&Number.isFinite(c.nauwkeurigheid)&&c.nauwkeurigheid>=0&&c.nauwkeurigheid<=1800;
}
function afstand(a:ReisLocatie,b:ReisLocatie):number {
  const rad=Math.PI/180;
  const dLat=(a.lat-b.lat)*rad,dLon=(a.lon-b.lon)*rad;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
  return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
export function oorsprongVeranderd(a:ReisLocatie,b:ReisLocatie):boolean {
  return afstand(a,b)>Math.max(500,a.nauwkeurigheid+b.nauwkeurigheid);
}
export function vertrekTijd(a:ReisAfspraak,minuten:number):number {
  return a.start-AANKOMST_BUFFER-minuten*MINUUT;
}
/** Get one advance forecast, then poll for only the relevant route near departure. */
export function routeControleNodig(a:ReisAfspraak,stand:ReisStand|undefined,oorsprong:ReisLocatie,nu:number):boolean {
  if(!bruikbareLocatie(oorsprong)||a.start<=nu)return false;
  if(!stand||oorsprongVeranderd(stand.oorsprong,oorsprong))return true;
  const vooraankondiging=Math.max(45,2*Math.max(stand.basis,stand.minuten))*MINUUT+AANKOMST_BUFFER;
  const tijdOver=a.start-nu;
  if(tijdOver>vooraankondiging)return nu-stand.laatst>=60*MINUUT;
  const snel=vertrekTijd(a,stand.minuten)-nu<=25*MINUUT;
  return nu-stand.laatst>=(snel?3:10)*MINUUT;
}
export function verwerkRouteMeting(vorige:ReisStand|undefined,oorsprong:ReisLocatie,meting:ReisMeting,nu:number,file?:ReisFile|null):ReisStand|null {
  if(!bruikbareLocatie(oorsprong)||!Number.isFinite(meting.seconden)||meting.seconden<=0||meting.seconden>6*3600||!Number.isFinite(meting.meters)||meting.meters<0)return null;
  const minuten=Math.ceil(meting.seconden/60);
  const zelfde=vorige&&!oorsprongVeranderd(vorige.oorsprong,oorsprong);
  // Not historical "normally": a measured earlier estimate for this very route and arrival.
  const basis=zelfde ? Math.min(vorige.basis,minuten) : minuten;
  const bevestigd=file&&Number.isInteger(file.extra)&&file.extra>0&&file.extra<minuten?{extra:file.extra,...(typeof file.weg==="string"&&/^[AN][0-9]{1,3}$/.test(file.weg)?{weg:file.weg}:{}),...(typeof file.kaartId==='string'&&file.kaartId.length<=160?{kaartId:file.kaartId}:{})}:undefined;
  return { ...(zelfde?vorige:{}),oorsprong:zelfde?vorige.oorsprong:oorsprong,basis,minuten,laatst:nu,meters:meting.meters,file:bevestigd };
}
export type ReisAdvies = { vertrek:number; minuten:number; extra:number; fase:"vertraging"|"vertrek"; tekst:string; kaartId?:string };
function klok(ms:number):string {return new Intl.DateTimeFormat("nl-NL",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam",hourCycle:"h23"}).format(ms);}
export function reisAdvies(a:ReisAfspraak,s:ReisStand,nu:number):ReisAdvies|null {
  if(a.start<=nu||s.meters<1500||s.minuten<4||nu-s.laatst>12*MINUUT)return null;
  const vertrek=vertrekTijd(a,s.minuten),extra=s.file?.extra??0,delta=vertrek-nu;
  // Filemon only speaks a confirmed directional NDW delay; ordinary ETA
  // changes alone cannot be attributed to traffic. The current Apple ETA
  // already includes its own traffic estimate, so never add NDW time again.
  const eerder=[s.gemeldVertrek,s.fileOnderbrokenVertrek].some(v=>v!==undefined&&v-vertrek<10*MINUUT);
  const file=extra>=1&&delta<=45*MINUUT&&!eerder;
  const vertrekNu=delta<=10*MINUUT&&!s.vertrekGemeld&&!s.vertrekOnderbroken;
  const fase=vertrekNu?"vertrek":file?"vertraging":null;if(!fase)return null;
  // Warn only as actually actionable, with source and exact measured ETA.
  const verschil=file?"NDW meldt op de berekende route"+(s.file?.weg?" over de "+s.file.weg:"")+" ongeveer "+extra+" minuten vertraging. Voor dezelfde aankomsttijd vraagt dit eerder vertrek. ":"";
  const actie=delta<=0?"Vertrek zo spoedig mogelijk als je op tijd wilt zijn.":"Vertrek uiterlijk om "+klok(vertrek)+" als je tien minuten speling wilt houden.";
  return {vertrek,minuten:s.minuten,extra:file?extra:0,fase,...(file&&s.file?.kaartId?{kaartId:s.file.kaartId}:{}),tekst:"Voor "+a.naam+" om "+klok(a.start)+" schat Apple Maps de autorit nu op "+s.minuten+" minuten. "+verschil+actie};
}
export function markeerReisAdvies(stand:ReisStand,advies:ReisAdvies):ReisStand {
  return {...stand,gemeldVertrek:advies.vertrek,gemeldMinuten:advies.minuten,vertrekGemeld:stand.vertrekGemeld||advies.fase==="vertrek"};
}

// An explicit stop suppresses the same Filemon advice without falsely
// marking any notification as delivered or a normal departure as heard.
export function onderbreekReisAdvies(stand:ReisStand,advies:ReisAdvies):ReisStand{return {...stand,fileOnderbrokenVertrek:advies.vertrek,vertrekOnderbroken:stand.vertrekOnderbroken||advies.fase==="vertrek"};}
