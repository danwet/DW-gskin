import {bridgeExact} from './work-web-bridge-contract';
import {NEWSY_BRONNEN,type NewsyBron} from './newsy-archive';

// Closed owner-scoped editorial read contract. The browser never synthesizes
// a dossier from RSS excerpts, similarity guesses or a source's raw article.
export type DossierSoort='bericht'|'analyse'|'opinie';
export type DossierStatus='actueel'|'controle_open';
export type DossierMedia={kind:'photo';url:string;sourceUrl:string;creator:string;license:string;licenseUrl:string;caption:string;sourceId:string;sourceRevision:string};
export type DossierKop={id:string;title:string;updatedAt:number;revision:number;sourceCount:number;canDismiss?:boolean;status:DossierStatus;kind:DossierSoort;lead:string;media:DossierMedia|null};
export type DossierBron={id:string;publisher:NewsyBron;title:string;url:string;publishedAt:number;readAt:number;author:string;license:string;licenseUrl:string;revision?:string};
export type DossierAlinea={text:string;sourceIds:string[];kind:'feit'|'bronclaim'|'analyse'|'opinie'|'onzeker'};
export type DossierDetail=DossierKop&{paragraphs:DossierAlinea[];sources:DossierBron[];change:string;firstPublishedAt:number};
export type PendingReading='alleen_bronbericht'|'wacht_op_lezen'|'wacht_op_analyse'|'wacht_op_kwaliteit'|'volledig'|'gedeeltelijk'|'niet_toegestaan'|'niet_beschikbaar';
export type PendingTopicStatus='bronoverzicht'|'wacht_op_lezen'|'wacht_op_analyse'|'wacht_op_dossier';
export type PendingTopicSource={id:string;publisher:NewsyBron;title:string;url:string;publishedAt:number;kind:DossierSoort;reading:PendingReading};
export type PendingTopic={id:string;title:string;subject?:string;canDismiss?:boolean;representativePublisher:NewsyBron;updatedAt:number;status:PendingTopicStatus;sources:PendingTopicSource[];publisherCount:number;eligibleCount:number;acceptedCount:number};
export type DossierPagina={items:DossierKop[];nextCursor:string|null;pendingTopics?:PendingTopic[]};
export const geldigDossierId=(id:unknown):id is string=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
export const geldigeDossierRevisie=(r:unknown):r is number=>typeof r==='number'&&Number.isSafeInteger(r)&&r>0;
const tekst=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&Array.from(v).length<=max&&(empty||!!v.trim())&&!/[\p{Cc}<>]/u.test(v);
const tijd=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=Date.now()/1000+120;
const headKeys=['id','title','updatedAt','revision','sourceCount','status','kind','lead','media'];
const optionalDismiss=(v:unknown,keys:string[]):v is Record<string,unknown>=>bridgeExact(v,keys)||bridgeExact(v,[...keys,'canDismiss'])&&typeof v.canDismiss==='boolean';
const licenties={'Wynia’s Week':['Eigen samenvatting (max. 150 woorden)','https://www.wyniasweek.nl/wat-is-wynias-week/'],CBS:['CC BY 4.0','https://creativecommons.org/licenses/by/4.0/'],'Global Voices':['CC BY 3.0','https://creativecommons.org/licenses/by/3.0/'],'Europese Commissie':['CC BY 4.0','https://creativecommons.org/licenses/by/4.0/'],Rijksoverheid:['CC0 1.0','https://creativecommons.org/publicdomain/zero/1.0/'],KNMI:['CC0 1.0','https://creativecommons.org/publicdomain/zero/1.0/'],'GOV.UK':['OGL v3.0','https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/']} as const;
const mediaLicenties:Record<string,string>={'CC0 1.0':'https://creativecommons.org/publicdomain/zero/1.0/','Public domain':'https://creativecommons.org/publicdomain/mark/1.0/'};
for(const v of ['2.0','3.0','4.0']){mediaLicenties['CC BY '+v]='https://creativecommons.org/licenses/by/'+v+'/';mediaLicenties['CC BY-SA '+v]='https://creativecommons.org/licenses/by-sa/'+v+'/';}
function mediaBewijs(v:unknown):DossierMedia|null{
 if(!bridgeExact(v,['kind','url','sourceUrl','creator','license','licenseUrl','caption','sourceId','sourceRevision'])||v.kind!=='photo'||!tekst(v.url,700)||!tekst(v.sourceUrl,700)||!tekst(v.creator,160)||/@|https?:|www\./i.test(v.creator)||!tekst(v.caption,220)||typeof v.license!=='string'||!Object.hasOwn(mediaLicenties,v.license)||v.licenseUrl!==mediaLicenties[v.license]||!geldigDossierId(v.sourceId)||!geldigDossierId(v.sourceRevision))return null;
 try{const u=new URL(v.url),p=new URL(v.sourceUrl);const filename=decodeURIComponent(u.pathname.split('/').pop()!);if(u.protocol!=='https:'||u.host!=='upload.wikimedia.org'||u.username||u.password||u.search||u.hash||!/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.(jpg|jpeg|png)$/i.test(u.pathname)||p.protocol!=='https:'||p.host!=='commons.wikimedia.org'||p.username||p.password||p.search||p.hash||decodeURIComponent(p.pathname)!=='/wiki/File:'+filename||/[\/\\?#]/.test(filename))return null;}catch{return null;}
 return {kind:'photo',url:v.url,sourceUrl:v.sourceUrl,creator:v.creator,license:v.license,licenseUrl:v.licenseUrl as string,caption:v.caption,sourceId:v.sourceId,sourceRevision:v.sourceRevision};
}
function kop(v:Record<string,unknown>):DossierKop|null{
 if(!geldigDossierId(v.id)||!tekst(v.title,120)||!tijd(v.updatedAt)||!geldigeDossierRevisie(v.revision)||typeof v.sourceCount!=='number'||!Number.isInteger(v.sourceCount)||v.sourceCount<1||v.sourceCount>8||!(v.status==='actueel'||v.status==='controle_open')||!(v.kind==='bericht'||v.kind==='analyse'||v.kind==='opinie')||!tekst(v.lead,500))return null;const media=v.media===null?null:mediaBewijs(v.media);if(v.media!==null&&(!media||v.status!=='actueel'))return null;
 return {id:v.id,title:v.title,updatedAt:v.updatedAt,revision:v.revision,sourceCount:v.sourceCount,...(typeof v.canDismiss==='boolean'?{canDismiss:v.canDismiss}:{}),status:v.status,kind:v.kind,lead:v.lead,media};
}
function bron(v:unknown):DossierBron|null{
 const keys=['id','publisher','title','url','publishedAt','readAt','author','license','licenseUrl'];
 if(!(bridgeExact(v,keys)||bridgeExact(v,[...keys,'revision']))||'revision' in v&&!geldigDossierId(v.revision)||!geldigDossierId(v.id)||typeof v.publisher!=='string'||!Object.hasOwn(licenties,v.publisher)||!tekst(v.title,180)||!tekst(v.url,500)||!tijd(v.publishedAt)||!tijd(v.readAt)||!tekst(v.author,160))return null;
 const publisher=v.publisher as keyof typeof licenties,[license,licenseUrl]=licenties[publisher];if(v.license!==license||v.licenseUrl!==licenseUrl)return null;
 try{const u=new URL(v.url);if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname.length<2||!(NEWSY_BRONNEN[publisher].links as readonly string[]).includes(u.hostname)||publisher==='Europese Commissie'&&u.hostname!=='commission.europa.eu')return null;}catch{return null;}
 return {id:v.id,publisher,title:v.title,url:v.url,publishedAt:v.publishedAt,readAt:v.readAt,author:v.author,license,licenseUrl,...(geldigDossierId(v.revision)?{revision:v.revision}:{})};
}
const bekendeBron=(v:unknown):v is NewsyBron=>typeof v==='string'&&Object.hasOwn(NEWSY_BRONNEN,v);
const readingStatus=(v:unknown):v is PendingReading=>typeof v==='string'&&['alleen_bronbericht','wacht_op_lezen','wacht_op_analyse','wacht_op_kwaliteit','volledig','gedeeltelijk','niet_toegestaan','niet_beschikbaar'].includes(v);
function pendingBron(v:unknown):PendingTopicSource|null{
 if(!bridgeExact(v,['id','publisher','title','url','publishedAt','kind','reading'])||!geldigDossierId(v.id)||!bekendeBron(v.publisher)||!tekst(v.title,180)||!tekst(v.url,600)||!tijd(v.publishedAt)||!(v.kind==='bericht'||v.kind==='analyse'||v.kind==='opinie')||!readingStatus(v.reading))return null;
 try{const u=new URL(v.url);if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||u.pathname.length<2||!(NEWSY_BRONNEN[v.publisher].links as readonly string[]).includes(u.hostname))return null;if(v.reading==='volledig'&&(!Object.hasOwn(licenties,v.publisher)||v.publisher==='Europese Commissie'&&u.hostname!=='commission.europa.eu'))return null;}catch{return null;}
 return {id:v.id,publisher:v.publisher,title:v.title,url:v.url,publishedAt:v.publishedAt,kind:v.kind,reading:v.reading};
}
function pendingTopic(v:unknown):PendingTopic|null{
 const keys=['id','title','representativePublisher','updatedAt','status','sources','publisherCount','eligibleCount','acceptedCount'];
 if(!(optionalDismiss(v,keys)||optionalDismiss(v,[...keys,'subject']))||'subject' in v&&!tekst(v.subject,60)||!geldigDossierId(v.id)||!tekst(v.title,180)||!bekendeBron(v.representativePublisher)||!tijd(v.updatedAt)||!(v.status==='bronoverzicht'||v.status==='wacht_op_lezen'||v.status==='wacht_op_analyse'||v.status==='wacht_op_dossier')||!Array.isArray(v.sources)||v.sources.length<1||v.sources.length>5||!Number.isSafeInteger(v.publisherCount)||!Number.isSafeInteger(v.eligibleCount)||!Number.isSafeInteger(v.acceptedCount))return null;
 const sources:PendingTopicSource[]=[],ids=new Set<string>();for(const raw of v.sources){const b=pendingBron(raw);if(!b||ids.has(b.id)||b.publishedAt>v.updatedAt)return null;ids.add(b.id);sources.push(b);}
 const eligible=v.eligibleCount as number,accepted=v.acceptedCount as number,counts=new Set(sources.map(b=>b.publisher)).size;const allowed=sources.filter(b=>Object.hasOwn(licenties,b.publisher)&&new URL(b.url).hostname===({'Wynia’s Week':'www.wyniasweek.nl',CBS:'www.cbs.nl','Global Voices':'globalvoices.org','Europese Commissie':'commission.europa.eu',Rijksoverheid:'www.rijksoverheid.nl',KNMI:'www.knmi.nl','GOV.UK':'www.gov.uk'} as const)[b.publisher as keyof typeof licenties]).length;
 if(counts!==v.publisherCount||eligible!==allowed||sources.length===1&&eligible===0||v.updatedAt!==Math.max(...sources.map(s=>s.publishedAt))||accepted<0||accepted>eligible||accepted!==sources.filter(s=>s.reading==='volledig').length||!sources.some(s=>s.publisher===v.representativePublisher&&s.title===v.title))return null;
 if((v.status==='bronoverzicht')!==(eligible===0)||v.status==='wacht_op_dossier'&&accepted===0)return null;
 return {id:v.id,title:v.title,...(typeof v.subject==='string'?{subject:v.subject}:{}),...(typeof v.canDismiss==='boolean'?{canDismiss:v.canDismiss}:{}),representativePublisher:v.representativePublisher,updatedAt:v.updatedAt,status:v.status,sources,publisherCount:counts,eligibleCount:eligible,acceptedCount:accepted};
}
export function leesNewsyDossierPagina(raw:unknown):DossierPagina|null{
 if(!(bridgeExact(raw,['items','nextCursor'])||bridgeExact(raw,['items','nextCursor','pendingTopics']))||!Array.isArray(raw.items)||raw.items.length>40)return null;const items:DossierKop[]=[],ids=new Set<string>();
 for(const row of raw.items){if(!optionalDismiss(row,headKeys))return null;const item=kop(row);if(!item||ids.has(item.id))return null;ids.add(item.id);items.push(item);}
 const next=raw.nextCursor;if(next!==null){if(typeof next!=='string')return null;const m=/^(\d{1,12}):([a-f0-9]{64})$/.exec(next);if(!m||!tijd(Number(m[1]))||String(Number(m[1]))!==m[1])return null;const last=items.at(-1);if(last&&(Number(m[1])>last.updatedAt||Number(m[1])===last.updatedAt&&m[2]<last.id))return null;}

 const pendingTopics:PendingTopic[]=[];if('pendingTopics' in raw){if(!Array.isArray(raw.pendingTopics)||raw.pendingTopics.length>8)return null;for(const row of raw.pendingTopics){const p=pendingTopic(row);if(!p||ids.has(p.id))return null;ids.add(p.id);pendingTopics.push(p);}}
 return {items:items.filter(i=>i.sourceCount>=2),nextCursor:next,...('pendingTopics' in raw?{pendingTopics}:{})};
}
export function leesNewsyDossierDetail(raw:unknown,id:string):DossierDetail|null{
 if(!optionalDismiss(raw,[...headKeys,'paragraphs','sources','change','firstPublishedAt']))return null;const head=kop(raw);if(!head||head.sourceCount<2||head.id!==id||!tijd(raw.firstPublishedAt)||raw.firstPublishedAt>head.updatedAt||!tekst(raw.change,300,true)||!Array.isArray(raw.sources)||raw.sources.length!==head.sourceCount||!Array.isArray(raw.paragraphs)||raw.paragraphs.length<1||raw.paragraphs.length>5)return null;
 const sources:DossierBron[]=[],sourceIds=new Set<string>();for(const source of raw.sources){const b=bron(source);if(!b||sourceIds.has(b.id))return null;sourceIds.add(b.id);sources.push(b);}
 if(head.media&&!sources.some(s=>s.id===head.media!.sourceId&&s.revision===head.media!.sourceRevision))return null;
 const paragraphs:DossierAlinea[]=[];for(const p of raw.paragraphs){if(!bridgeExact(p,['text','sourceIds','kind'])||!tekst(p.text,500)||!Array.isArray(p.sourceIds)||p.sourceIds.length<1||p.sourceIds.length>8||!p.sourceIds.every(x=>geldigDossierId(x)&&sourceIds.has(x))||new Set(p.sourceIds).size!==p.sourceIds.length||!(p.kind==='feit'||p.kind==='bronclaim'||p.kind==='analyse'||p.kind==='opinie'||p.kind==='onzeker'))return null;paragraphs.push({text:p.text,sourceIds:p.sourceIds,kind:p.kind});}
 const cited=new Set(paragraphs.flatMap(p=>p.sourceIds));if(new Set(sources.filter(s=>cited.has(s.id)).map(s=>s.publisher)).size<2||paragraphs[0].text!==head.lead||head.media&&!paragraphs.some(p=>p.sourceIds.includes(head.media!.sourceId)))return null;
 return {...head,firstPublishedAt:raw.firstPublishedAt,change:raw.change,paragraphs,sources};
}
