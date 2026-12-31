import {bridgeExact,geldigNewsyCursor} from "./work-web-bridge-contract";
export const NEWSY_BRONNEN={
 NOS:{links:["nos.nl","www.nos.nl"],foto:["images.cdn.nos.nl"]},"NU.nl":{links:["nu.nl","www.nu.nl"],foto:["images.nu.nl"]},"De Telegraaf":{links:["telegraaf.nl","www.telegraaf.nl"],foto:["prod-img.telegraaf.nl"]},"The Guardian":{links:["theguardian.com","www.theguardian.com"],foto:["i.guim.co.uk"]},"Al Jazeera":{links:["aljazeera.com","www.aljazeera.com"],foto:[]},"Follow the Money":{links:["ftm.nl","www.ftm.nl"],foto:["www.ftm.nl"]},Bellingcat:{links:["bellingcat.com","www.bellingcat.com"],foto:[]},TPO:{links:["tpo.nl","www.tpo.nl"],foto:[]},"Wynia’s Week":{links:["wyniasweek.nl","www.wyniasweek.nl"],foto:["www.wyniasweek.nl"]},"De Andere Krant":{links:["deanderekrant.nl","www.deanderekrant.nl"],foto:[]},"Global Voices":{links:["globalvoices.org"],foto:[]},"Europese Commissie":{links:["commission.europa.eu","ec.europa.eu"],foto:[]},CBS:{links:["www.cbs.nl"],foto:[]},
} satisfies Record<string,{links:string[];foto:string[]}>;
export type NewsyBron=keyof typeof NEWSY_BRONNEN;
function bron(v:unknown):v is NewsyBron{return typeof v==="string"&&Object.hasOwn(NEWSY_BRONNEN,v)}
const OPEN_LICENTIES={"Global Voices":{"license":"CC BY 3.0","license_url":"https://creativecommons.org/licenses/by/3.0/","policy_url":"https://globalvoices.org/about/global-voices-attribution-policy/"},"Europese Commissie":{"license":"CC BY 4.0","license_url":"https://creativecommons.org/licenses/by/4.0/","policy_url":"https://commission.europa.eu/legal-notice_en"},CBS:{"license":"CC BY 4.0","license_url":"https://creativecommons.org/licenses/by/4.0/","policy_url":"https://www.cbs.nl/nl-nl/over-ons/website/copyright"}} as const;
export type NewsyLeesStatus="alleen_bronbericht"|"wacht_op_lezen"|"wacht_op_analyse"|"gedeeltelijk"|"niet_toegestaan"|"niet_beschikbaar";
export type NewsyRelatie={id:string;bron:NewsyBron;titel:string;url:string;relation:"zelfde_onderwerp"|"aanvulling"|"afwijkende_bevinding";note:string};
export type NewsyLezing={status:NewsyLeesStatus}|{status:"volledig";summary:string;author:string;license:string;license_url:string;policy_url:string;read_at:number;word_count:number;media_omitted:boolean;related:NewsyRelatie[]};
export type NewsyArtikel={id:string;titel:string;bron:NewsyBron;url:string;samenvatting:string;stamp:number;foto:string|null;soort?:"bericht"|"opinie"|"analyse";lezing?:NewsyLezing};
export type NewsyBronronde={bron:NewsyBron;status:"opgehaald"|"ongewijzigd"|"gedeeltelijk"|"fout";aantal:number;tijd:number};
export type NewsyPagina={items:NewsyArtikel[];nextCursor:string|null;bronrondes?:NewsyBronronde[]};
const tekst=(v:unknown,max:number):v is string=>typeof v==="string"&&Array.from(v).length<=max&&!/[\p{Cc}<>]/u.test(v);
function publisherUrl(raw:unknown,source:NewsyBron,foto=false):raw is string{
 if(typeof raw!=="string"||raw.length>600)return false;
 try{const u=new URL(raw),hosts=foto?NEWSY_BRONNEN[source].foto:NEWSY_BRONNEN[source].links;return u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&(hosts as readonly string[]).includes(u.hostname)&&u.pathname.length>1&&(foto&&source==="NOS"?/\.(webp|jpe?g|png)$/i.test(u.pathname):true);}catch{return false;}
}
function leesLezing(v:unknown,source:NewsyBron,sourceUrl:string,currentId:string):NewsyLezing|null{
 if(bridgeExact(v,["status"])&&(v.status==="alleen_bronbericht"||v.status==="wacht_op_lezen"||v.status==="wacht_op_analyse"||v.status==="gedeeltelijk"||v.status==="niet_toegestaan"||v.status==="niet_beschikbaar"))return {status:v.status};
 if(!Object.hasOwn(OPEN_LICENTIES,source)||!bridgeExact(v,["status","summary","author","license","license_url","policy_url","read_at","word_count","media_omitted","related"])||v.status!=="volledig")return null;
 const policy=OPEN_LICENTIES[source as keyof typeof OPEN_LICENTIES];if(source==="Europese Commissie"&&new URL(sourceUrl).hostname!=="commission.europa.eu")return null;
 if(v.license!==policy.license||v.license_url!==policy.license_url||v.policy_url!==policy.policy_url||!tekst(v.summary,500)||!v.summary.trim()||!tekst(v.author,160)||!v.author.trim()||typeof v.read_at!=="number"||!Number.isSafeInteger(v.read_at)||v.read_at<=0||v.read_at>Date.now()/1000+120||typeof v.word_count!=="number"||!Number.isSafeInteger(v.word_count)||v.word_count<18||v.word_count>24000||typeof v.media_omitted!=="boolean"||!Array.isArray(v.related)||v.related.length>2)return null;
 const ids=new Set<string>();const related:NewsyRelatie[]=[];for(const r of v.related){if(!bridgeExact(r,["id","bron","titel","url","relation","note"])||typeof r.id!=="string"||! /^[a-f0-9]{64}$/.test(r.id)||r.id===currentId||ids.has(r.id)||!bron(r.bron)||r.bron===source||!Object.hasOwn(OPEN_LICENTIES,r.bron)||!publisherUrl(r.url,r.bron)||!tekst(r.titel,180)||!tekst(r.note,160)||!r.note.trim()||!(r.relation==="zelfde_onderwerp"||r.relation==="aanvulling"||r.relation==="afwijkende_bevinding"))return null;if(r.bron==="Europese Commissie"&&new URL(r.url).hostname!=="commission.europa.eu")return null;ids.add(r.id);related.push({id:r.id,bron:r.bron,titel:r.titel,url:r.url,relation:r.relation,note:r.note});}
 return {status:"volledig",summary:v.summary,author:v.author,license:policy.license,license_url:policy.license_url,policy_url:policy.policy_url,read_at:v.read_at,word_count:v.word_count,media_omitted:v.media_omitted,related};
}
export function leesNewsyPagina(v:unknown):NewsyPagina|null{
 if(!(bridgeExact(v,["items","nextCursor","bronrondes"])||bridgeExact(v,["items","nextCursor"]))||!geldigNewsyCursor(v.nextCursor)||!Array.isArray(v.items)||v.items.length>80)return null;
 const ids=new Set<string>();const items:NewsyArtikel[]=[];
 for(const a of v.items){
  if(!(bridgeExact(a,["id","titel","bron","url","samenvatting","stamp","foto","soort","lezing"])||bridgeExact(a,["id","titel","bron","url","samenvatting","stamp","foto","soort"])||bridgeExact(a,["id","titel","bron","url","samenvatting","stamp","foto"]))||typeof a.id!=="string"||! /^[a-f0-9]{64}$/.test(a.id)||ids.has(a.id)||!tekst(a.titel,180)||!a.titel.trim()||!bron(a.bron)||!publisherUrl(a.url,a.bron)||!tekst(a.samenvatting,500)||typeof a.stamp!=="number"||!Number.isSafeInteger(a.stamp)||a.stamp<=0||a.stamp>Date.now()/1000+120||Date.now()/1000-a.stamp>30*86400+60||!(a.foto===null||publisherUrl(a.foto,a.bron,true))||!(a.soort===undefined||a.soort==="bericht"||a.soort==="opinie"||a.soort==="analyse"))return null;
  const lezing="lezing" in a?leesLezing(a.lezing,a.bron,a.url,a.id):null;if("lezing" in a&&!lezing)return null;ids.add(a.id);items.push({id:a.id,titel:a.titel,bron:a.bron,url:a.url,samenvatting:a.samenvatting,stamp:a.stamp,foto:a.foto,...(a.soort?{soort:a.soort}:{}),...(lezing?{lezing}:{})});
 }
 if(v.nextCursor!==null&&(!items.length||v.nextCursor!==items.at(-1)!.stamp+":"+items.at(-1)!.id))return null;
 const bronrondes:NewsyBronronde[]=[];
 if("bronrondes" in v){if(!Array.isArray(v.bronrondes)||v.bronrondes.length>14)return null;for(const r of v.bronrondes){if(!bridgeExact(r,["bron","status","aantal","tijd"])||!bron(r.bron)||!(r.status==="opgehaald"||r.status==="ongewijzigd"||r.status==="gedeeltelijk"||r.status==="fout")||typeof r.aantal!=="number"||!Number.isSafeInteger(r.aantal)||r.aantal<0||r.aantal>7||typeof r.tijd!=="number"||!Number.isSafeInteger(r.tijd)||r.tijd<=0||r.tijd>Date.now()/1000+120)return null;bronrondes.push({bron:r.bron,status:r.status,aantal:r.aantal,tijd:r.tijd});}}
 return {items,nextCursor:v.nextCursor,...("bronrondes" in v?{bronrondes}:{})};
}
