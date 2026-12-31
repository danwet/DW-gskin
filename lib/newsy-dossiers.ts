import {bridgeExact} from './work-web-bridge-contract';
import {NEWSY_BRONNEN,type NewsyBron} from './newsy-archive';

// Closed owner-scoped editorial read contract. The browser never synthesizes
// a dossier from RSS excerpts, similarity guesses or a source's raw article.
export type DossierSoort='bericht'|'analyse'|'opinie';
export type DossierStatus='actueel'|'controle_open';
export type DossierMedia={kind:'photo';url:string;sourceUrl:string;creator:string;license:string;licenseUrl:string;caption:string;sourceId:string;sourceRevision:string};
export type DossierKop={id:string;title:string;updatedAt:number;revision:number;sourceCount:number;status:DossierStatus;kind:DossierSoort;lead:string;media:DossierMedia|null};
export type DossierBron={id:string;publisher:NewsyBron;title:string;url:string;publishedAt:number;readAt:number;author:string;license:string;licenseUrl:string;revision?:string};
export type DossierAlinea={text:string;sourceIds:string[];kind:'feit'|'bronclaim'|'analyse'|'opinie'|'onzeker'};
export type DossierDetail=DossierKop&{paragraphs:DossierAlinea[];sources:DossierBron[];change:string;firstPublishedAt:number};
export type DossierPagina={items:DossierKop[];nextCursor:string|null};
export const geldigDossierId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
export const geldigeDossierRevisie=(r:unknown):r is number=>typeof r==='number'&&Number.isSafeInteger(r)&&r>0;
const tekst=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&Array.from(v).length<=max&&(empty||!!v.trim())&&!/[\p{Cc}<>]/u.test(v);
const tijd=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=Date.now()/1000+120;
const headKeys=['id','title','updatedAt','revision','sourceCount','status','kind','lead','media'];
const licenties={CBS:['CC BY 4.0','https://creativecommons.org/licenses/by/4.0/'],'Global Voices':['CC BY 3.0','https://creativecommons.org/licenses/by/3.0/'],'Europese Commissie':['CC BY 4.0','https://creativecommons.org/licenses/by/4.0/']} as const;
const mediaLicenties:Record<string,string>={'CC0 1.0':'https://creativecommons.org/publicdomain/zero/1.0/','Public domain':'https://creativecommons.org/publicdomain/mark/1.0/'};
for(const v of ['2.0','3.0','4.0']){mediaLicenties['CC BY '+v]='https://creativecommons.org/licenses/by/'+v+'/';mediaLicenties['CC BY-SA '+v]='https://creativecommons.org/licenses/by-sa/'+v+'/';}
function mediaBewijs(v:unknown):DossierMedia|null{
 if(!bridgeExact(v,['kind','url','sourceUrl','creator','license','licenseUrl','caption','sourceId','sourceRevision'])||v.kind!=='photo'||!tekst(v.url,700)||!tekst(v.sourceUrl,700)||!tekst(v.creator,160)||/@|https?:|www\./i.test(v.creator)||!tekst(v.caption,220)||typeof v.license!=='string'||!Object.hasOwn(mediaLicenties,v.license)||v.licenseUrl!==mediaLicenties[v.license]||!geldigDossierId(v.sourceId)||!geldigDossierId(v.sourceRevision))return null;
 try{const u=new URL(v.url),p=new URL(v.sourceUrl);const filename=decodeURIComponent(u.pathname.split('/').pop()!);if(u.protocol!=='https:'||u.host!=='upload.wikimedia.org'||u.username||u.password||u.search||u.hash||!/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpg|jpeg|png)$/i.test(u.pathname)||p.protocol!=='https:'||p.host!=='commons.wikimedia.org'||p.username||p.password||p.search||p.hash||decodeURIComponent(p.pathname)!=='/wiki/File:'+filename||/[\/\\?#]/.test(filename))return null;}catch{return null;}
 return {kind:'photo',url:v.url,sourceUrl:v.sourceUrl,creator:v.creator,license:v.license,licenseUrl:v.licenseUrl as string,caption:v.caption,sourceId:v.sourceId,sourceRevision:v.sourceRevision};
}
function kop(v:Record<string,unknown>):DossierKop|null{
 if(!geldigDossierId(v.id)||!tekst(v.title,120)||!tijd(v.updatedAt)||!geldigeDossierRevisie(v.revision)||typeof v.sourceCount!=='number'||!Number.isInteger(v.sourceCount)||v.sourceCount<1||v.sourceCount>8||!(v.status==='actueel'||v.status==='controle_open')||!(v.kind==='bericht'||v.kind==='analyse'||v.kind==='opinie')||!tekst(v.lead,500))return null;const media=v.media===null?null:mediaBewijs(v.media);if(v.media!==null&&(!media||v.status!=='actueel'))return null;
 return {id:v.id,title:v.title,updatedAt:v.updatedAt,revision:v.revision,sourceCount:v.sourceCount,status:v.status,kind:v.kind,lead:v.lead,media};
}
function bron(v:unknown):DossierBron|null{
 const keys=['id','publisher','title','url','publishedAt','readAt','author','license','licenseUrl'];
 if(!(bridgeExact(v,keys)||bridgeExact(v,[...keys,'revision']))||'revision' in v&&!geldigDossierId(v.revision)||!geldigDossierId(v.id)||typeof v.publisher!=='string'||!Object.hasOwn(licenties,v.publisher)||!tekst(v.title,180)||!tekst(v.url,500)||!tijd(v.publishedAt)||!tijd(v.readAt)||!tekst(v.author,160))return null;
 const publisher=v.publisher as keyof typeof licenties,[license,licenseUrl]=licenties[publisher];if(v.license!==license||v.licenseUrl!==licenseUrl)return null;
 try{const u=new URL(v.url);if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname.length<2||!(NEWSY_BRONNEN[publisher].links as readonly string[]).includes(u.hostname)||publisher==='Europese Commissie'&&u.hostname!=='commission.europa.eu')return null;}catch{return null;}
 return {id:v.id,publisher,title:v.title,url:v.url,publishedAt:v.publishedAt,readAt:v.readAt,author:v.author,license,licenseUrl,...(geldigDossierId(v.revision)?{revision:v.revision}:{})};
}
export function leesNewsyDossierPagina(raw:unknown):DossierPagina|null{
 if(!bridgeExact(raw,['items','nextCursor'])||!Array.isArray(raw.items)||raw.items.length>40)return null;const items:DossierKop[]=[],ids=new Set<string>();
 for(const row of raw.items){if(!bridgeExact(row,headKeys))return null;const item=kop(row);if(!item||ids.has(item.id))return null;ids.add(item.id);items.push(item);}
 const next=raw.nextCursor;if(next!==null&&(typeof next!=='string'||!items.length||next!==`${items.at(-1)!.updatedAt}:${items.at(-1)!.id}`))return null;
 return {items,nextCursor:next};
}
export function leesNewsyDossierDetail(raw:unknown,id:string):DossierDetail|null{
 if(!bridgeExact(raw,[...headKeys,'paragraphs','sources','change','firstPublishedAt']))return null;const head=kop(raw);if(!head||head.id!==id||!tijd(raw.firstPublishedAt)||raw.firstPublishedAt>head.updatedAt||!tekst(raw.change,300,true)||!Array.isArray(raw.sources)||raw.sources.length!==head.sourceCount||!Array.isArray(raw.paragraphs)||raw.paragraphs.length<1||raw.paragraphs.length>5)return null;
 const sources:DossierBron[]=[],sourceIds=new Set<string>();for(const source of raw.sources){const b=bron(source);if(!b||sourceIds.has(b.id))return null;sourceIds.add(b.id);sources.push(b);}
 if(head.media&&!sources.some(s=>s.id===head.media!.sourceId&&s.revision===head.media!.sourceRevision))return null;
 const paragraphs:DossierAlinea[]=[];for(const p of raw.paragraphs){if(!bridgeExact(p,['text','sourceIds','kind'])||!tekst(p.text,500)||!Array.isArray(p.sourceIds)||p.sourceIds.length<1||p.sourceIds.length>8||!p.sourceIds.every(x=>geldigDossierId(x)&&sourceIds.has(x))||new Set(p.sourceIds).size!==p.sourceIds.length||!(p.kind==='feit'||p.kind==='bronclaim'||p.kind==='analyse'||p.kind==='opinie'||p.kind==='onzeker'))return null;paragraphs.push({text:p.text,sourceIds:p.sourceIds,kind:p.kind});}
 if(paragraphs[0].text!==head.lead||head.media&&!paragraphs.some(p=>p.sourceIds.includes(head.media!.sourceId)))return null;
 return {...head,firstPublishedAt:raw.firstPublishedAt,change:raw.change,paragraphs,sources};
}
