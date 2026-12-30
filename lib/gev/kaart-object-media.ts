// Media is an optional presentation of the selected public object. No image
// is inferred from a callsign, aircraft type, anonymous AIS id or coordinates.
import type {KaartSelectie} from './focus-viewer';
export type KaartObjectMedia={foto:string;bron:string;maker:string;licentie:string;licentieUrl:string;label:string};
const REG=/^[A-Z0-9][A-Z0-9-]{2,11}$/;
export function publiekeVliegtuigRegistratie(hex:unknown,reg:unknown,flags:unknown):string|undefined{
 if(typeof hex!=='string'||!/^([a-f0-9]{6})$/i.test(hex)||typeof reg!=='string'||!REG.test(reg.trim().toUpperCase()))return;
 // ADS-B DB flags military=1, PIA=4, LADD=8. Never enrich these registrations.
 if(flags!==undefined&&flags!==null&&(typeof flags!=='number'||!Number.isInteger(flags)||flags<0||(flags&13)!==0))return;
 return reg.trim().toUpperCase();
}
export function kaartMediaSleutel(p:KaartSelectie|null|undefined):string|null{
 if(p?.laag==='iss'&&p.sleutel==='25544')return 'iss:25544';
 if(p?.laag==='vliegtuigen'&&typeof p.registratie==='string'&&REG.test(p.registratie)&&/^[a-f0-9]{6}$/i.test(p.sleutel))return 'vliegtuig:'+p.registratie;
 return null;
}
const ISS_ARCHIEF:KaartObjectMedia={foto:'https://images-assets.nasa.gov/image/s135e011857/s135e011857~thumb.jpg',bron:'https://www.nasa.gov/image-article/international-space-station-7/',maker:'NASA · STS-135',licentie:'NASA-archiefbeeld',licentieUrl:'https://www.nasa.gov/nasa-brand-center/images-and-media/',label:'ISS · opname 19 juli 2011'};
type Obj=Record<string,unknown>;
const obj=(x:unknown):Obj=>x&&typeof x==='object'&&!Array.isArray(x)?x as Obj:{};
const string=(x:unknown)=>typeof x==='string'?x:'';
const meta=(d:Obj,k:string)=>string(obj(d[k]).value);
// Metadata is provider-supplied HTML on Commons; never insert it into DOM.
// Only a short plain-text credit line is accepted.
function credit(s:string):string{
 return s.replace(/<[^>]*>/g,' ').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g,v=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'",'&nbsp;':' '}[v]??' ')).replace(/\s+/g,' ').trim().slice(0,200);
}
function veiligUrl(raw:string,host:string[],prefix:string):URL|null{
 try{const u=new URL(raw);return u.protocol==='https:'&&host.includes(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname.startsWith(prefix)?u:null;}catch{return null;}
}
function licentieUrl(raw:string,naam:string):string|null{
 const u=veiligUrl(raw,['creativecommons.org'],'/');
 if(!u||u.search||u.hash)return null;
 if(/^CC BY(?:-SA)? [1-4]\.0$/i.test(naam)&&/^\/licenses\/by(?:-sa)?\/[1-4]\.0\/$/.test(u.pathname))return u.href;
 if(/^(?:CC0|CC0 1\.0|Public domain)$/i.test(naam)&&/^\/publicdomain\/(?:zero|mark)\/1\.0\/$/.test(u.pathname))return u.href;
 return null;
}
const exactReg=(title:string,reg:string)=>title.toUpperCase().split(/[^A-Z0-9-]+/).includes(reg);
/** Only a direct file in the exact registration category, with a matching
 * registration in its title and explicit reusable license and attribution. */
export function parseerVliegtuigMedia(raw:unknown,reg:string):KaartObjectMedia|null{
 if(!REG.test(reg))return null;
 const pages=obj(obj(raw).query).pages;if(!Array.isArray(pages))return null;
 for(const row of pages.slice(0,5)){
  const p=obj(row),title=string(p.title);
  if(p.ns!==6||!title.startsWith('File:')||!exactReg(title,reg))continue;
  const rows=p.imageinfo;if(!Array.isArray(rows)||!rows.length)continue;
  const i=obj(rows[0]),m=obj(i.extmetadata);
  if(i.mime!=='image/jpeg'&&i.mime!=='image/png')continue;
  const image=veiligUrl(string(i.thumburl),['thumb.wikimedia.org','upload.wikimedia.org'],'/wikipedia/commons/thumb/');
  const source=veiligUrl(string(i.descriptionurl),['commons.wikimedia.org'],'/wiki/File:');
  if(!image||!source)continue;
  try{if(!exactReg(decodeURIComponent(source.pathname),reg))continue;}catch{continue;}
  const name=credit(meta(m,'LicenseShortName')),license=licentieUrl(meta(m,'LicenseUrl'),name);
  const maker=credit(meta(m,'Attribution'))||credit(meta(m,'Artist'));
  if(!name||!license||!maker)continue;
  // Strip nonessential thumbnail campaign parameters; exact CDN path only.
  return {foto:image.origin+image.pathname,bron:source.origin+source.pathname,maker,licentie:name,licentieUrl:license,label:'Archieffoto · registratie '+reg};
 }
 return null;
}
let commonsWachtTot=0;
export async function haalKaartObjectMedia(sleutel:string,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<KaartObjectMedia|null>{
 if(signal.aborted)return null;if(sleutel==='iss:25544')return ISS_ARCHIEF;
 if(Date.now()<commonsWachtTot)return null;
 const reg=sleutel.startsWith('vliegtuig:')?sleutel.slice(10):'';if(!REG.test(reg))return null;
 const params=new URLSearchParams({action:'query',format:'json',formatversion:'2',generator:'categorymembers',gcmtitle:'Category:'+reg+' (aircraft)',gcmtype:'file',gcmlimit:'5',prop:'imageinfo',iiprop:'url|mime|extmetadata',iiurlwidth:'320',iiextmetadatafilter:'Artist|Attribution|LicenseShortName|LicenseUrl|Credit|AttributionRequired',origin:'*'});
 // Wikimedia's public, keyless Action API; use the browser's real UA plus
 // its recommended app header, no cookies, no visitor data or coords.
 const r=await fetcher('https://commons.wikimedia.org/w/api.php?'+params,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',headers:{'Api-User-Agent':'FocusStudio/1.0 (https://dw-gskin.vercel.app/)'}});
 if(r.status===429){const retry=r.headers.get('retry-after'),seconds=retry?Number(retry):NaN;const ms=Number.isFinite(seconds)?seconds*1000:retry?Date.parse(retry)-Date.now():NaN;commonsWachtTot=Date.now()+Math.max(60_000,Math.min(3_600_000,Number.isFinite(ms)?ms:120_000));return null;}
 if(!r.ok||signal.aborted)return null;
 const length=Number(r.headers.get('content-length'));if(Number.isFinite(length)&&length>131072)return null;
 const body=await r.text();if(body.length>131072||signal.aborted)return null;
 return parseerVliegtuigMedia(JSON.parse(body),reg);
}
