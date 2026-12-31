type TitelMetadata={id:string;title:string;reminderLabel?:string};
type Herinnering=TitelMetadata;

const ONDERZOEK_PREFIX="Uitgezocht:";
/** Deliberate research-origin labels only; never infer origin from a title. */
export const uitgezochtOnderwerp=(label:string|undefined):string|null=>{
 const clean=label?.trim()??"";if(!clean.startsWith(ONDERZOEK_PREFIX+" "))return null;
 const topic=clean.slice(ONDERZOEK_PREFIX.length).trim();return topic||null;
};

/** Short topic only; prefer the verified stored subject and never invent a different entity. */
export function compacteMemoLabel(label:string|undefined,titel:string):string{
 const compact=(raw:string)=>{
  const clean=raw.trim().replace(/\s+/gu," ").replace(/^[–—:;!?.,\s]+|[;!?.,\s]+$/gu,"");if(!clean||/https?:\/\/|@|[\u0000-\u001f]/u.test(clean))return "";
  const subject=clean.replace(/^(?:(?:beknopt |uitgebreid )?(?:onderzoek|memo|notitie|overzicht|informatie|vergelijking) (?:naar|over|van) |(?:zoek|vertel|schrijf) (?:naar|over) )/iu,"");
  let words=subject.split(/\s+/u);const comparison=words.findIndex(w=>/^(?:versus|vs\.?|vergeleken)$/iu.test(w));if(comparison>0){words=words.slice(0,comparison);while(words.length>1&&/^(?:website(?:s)?|ontwikkeltool|software|platform|applicatie|app|product|dienst|systeem|oplossing|programma|tool|vergelijking)$/iu.test(words.at(-1)!))words.pop();}
  const separator=words.findIndex(w=>/^[–—-]$/u.test(w));if(separator>0)words=words.slice(0,separator);const colon=words.findIndex(w=>w.endsWith(":"));if(colon>=0&&colon<5)words=words.slice(0,colon+1);
  if(words.length>2&&/^(?:de|het|een)$/iu.test(words[0]))words.shift();
  const truncated=words.length>5;const out:string[]=[];for(const raw of words.slice(0,5)){const w=raw.replace(/[.,;:!?]+$/u,"");if(!w)continue;if(Array.from([...out,w].join(" ")).length>50)break;out.push(w);}
  if(truncated){for(let i=out.length-1;i>=3;i--){if(/^(?:met|en|of|zoals|waarbij|voor)$/iu.test(out[i])){out.length=i;break;}}}
  while(out.length>1&&/^(?:de|het|een|van|voor|over|in|op|bij|naar|met|en|of|te)$/iu.test(out.at(-1)!))out.pop();
  return out.join(" ");
 };
 const onderwerp=uitgezochtOnderwerp(label);
 if(onderwerp)return `${ONDERZOEK_PREFIX} ${compact(onderwerp)||compact(titel)||"Memo"}`;
 return (label?compact(label):"")||compact(titel)||"Memo";
}

/** Use this only for an already confirmed research-origin memo. */
export function onderzoekMemoLabel(label:string|undefined,titel:string):string{
 return compacteMemoLabel(ONDERZOEK_PREFIX+" "+(uitgezochtOnderwerp(label)??compacteMemoLabel(label,titel)),titel);
}

/** Fresh owner-verified metadata may repair existing reminder titles, never create
 * reminders. The request-start titles also prevent a late response undoing a
 * more recent confirmed title event. Keep order, URL and all other fields. */
export function herstelHerinneringTitels<T extends Herinnering>(huidig:T[],voorVerzoek:ReadonlyMap<string,string>,bevestigd:readonly TitelMetadata[]):T[]{
 const titels=new Map(bevestigd.map(n=>[n.id,n]));
 let gewijzigd=false;
 const volgend=huidig.map(n=>{
  const meta=titels.get(n.id),titel=meta?.title;
  if(!titel||!titel.trim()||titel.length>1000||titel===n.title||voorVerzoek.get(n.id)!==n.title)return n;
  gewijzigd=true;
  return {...n,title:titel,reminderLabel:uitgezochtOnderwerp(n.reminderLabel)?onderzoekMemoLabel(meta?.reminderLabel,titel):compacteMemoLabel(meta?.reminderLabel,titel)};
 });
 return gewijzigd?volgend:huidig;
}

/** Migrate only a still-hanging reminder linked to a confirmed research memo.
 * The native allowlist must accompany the same owner-verified list/document
 * response, and stale snapshots must not overwrite a newer local receipt. */
export function herstelOnderzoekHerinneringen<T extends Herinnering&{url:string}>(huidig:T[],voorVerzoek:ReadonlyMap<string,T>,bevestigd:readonly (Herinnering&{url:string})[],ids:unknown):T[]{
 if(!Array.isArray(ids)||ids.length>200||!ids.every(geldigId))return huidig;
 const research=new Set(ids),metadata=new Map(bevestigd.map(n=>[n.id,n]));let gewijzigd=false;
 const volgend=huidig.map(n=>{
  const oud=voorVerzoek.get(n.id),meta=metadata.get(n.id);
  if(!research.has(n.id)||!oud||oud.title!==n.title||oud.url!==n.url||oud.reminderLabel!==n.reminderLabel||!meta||meta.url!==n.url||!meta.title.trim()||meta.title.length>1000)return n;
  const label=onderzoekMemoLabel(meta.reminderLabel??(meta.title===n.title?n.reminderLabel:undefined),meta.title);
  if(n.title===meta.title&&n.reminderLabel===label)return n;
  gewijzigd=true;return {...n,title:meta.title,reminderLabel:label};
 });
 return gewijzigd?volgend:huidig;
}

export type HerinneringStaat<T extends Herinnering>={items:T[];receipts:string[];dismissed:string[]};
const MAX_ITEMS=100,MAX_HISTORY=512;
export const geldigReceipt=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/i.test(v);
const geldigId=(v:unknown):v is string=>typeof v==="string"&&/^[\w-]{8,200}$/.test(v);
function geschiedenis(v:unknown,valid:(x:unknown)=>x is string):string[]{return Array.isArray(v)?[...new Set(v.filter(valid))].slice(0,MAX_HISTORY):[]}
/** Old array-only storage migrates on its next local change. */
export function leesHerinneringStaat<T extends Herinnering>(raw:unknown,valid:(x:unknown)=>x is T):HerinneringStaat<T>{
 const v=raw&&typeof raw==="object"&&!Array.isArray(raw)?raw as Partial<HerinneringStaat<T>>:{};
 const items=Array.isArray(raw)?raw:v.items;
 return {items:Array.isArray(items)?items.filter(valid).slice(0,MAX_ITEMS):[],receipts:geschiedenis(v.receipts,geldigReceipt),dismissed:geschiedenis(v.dismissed,geldigId)};
}
/** Receipt replay is idempotent even after dismissal. A fresh replace receipt
 * cannot resurrect a dismissed memo, but is still consumed. */
export function ontvangHerinnering<T extends Herinnering>(staat:HerinneringStaat<T>,note:T,receipt?:string):HerinneringStaat<T>{
 if(receipt&&(!geldigReceipt(receipt)||staat.receipts.includes(receipt)))return staat;
 const receipts=receipt?[receipt,...staat.receipts].slice(0,MAX_HISTORY):staat.receipts;
 if(staat.dismissed.includes(note.id))return receipts===staat.receipts?staat:{...staat,receipts};
 const bestaand=staat.items.findIndex(n=>n.id===note.id);
 const items=bestaand<0?[note,...staat.items].slice(0,MAX_ITEMS):staat.items.map((n,i)=>i===bestaand?note:n);
 return {...staat,items,receipts};
}
export function verwijderHerinnering<T extends Herinnering>(staat:HerinneringStaat<T>,id:string):HerinneringStaat<T>{
 return {...staat,items:staat.items.filter(n=>n.id!==id),dismissed:[id,...staat.dismissed.filter(n=>n!==id)].slice(0,MAX_HISTORY)};
}
/** Explicit user action only; no provider write. */
export function hangHerinnering<T extends Herinnering>(staat:HerinneringStaat<T>,note:T):HerinneringStaat<T>{
 if(staat.items.some(n=>n.id===note.id))return staat;
 return {...staat,items:[note,...staat.items].slice(0,MAX_ITEMS),dismissed:staat.dismissed.filter(id=>id!==note.id)};
}

/** Only IDs explicitly confirmed as trashed by the verified owner/folder
 * response. Missing IDs and failed/partial list membership are never proof. */
export function verwijderBevestigdPrullenbak<T extends Herinnering>(staat:HerinneringStaat<T>,ids:readonly string[]):HerinneringStaat<T>{
 const bevestigd=new Set(ids.filter(geldigId));
 let volgend=staat;
 for(const n of staat.items)if(bevestigd.has(n.id))volgend=verwijderHerinnering(volgend,n.id);
 return volgend;
}
