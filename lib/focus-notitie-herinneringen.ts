type TitelMetadata={id:string;title:string};
type Herinnering=TitelMetadata&{reminderLabel?:string};

/** Fresh owner-verified metadata may repair existing reminder titles, never create
 * reminders. The request-start titles also prevent a late response undoing a
 * more recent confirmed title event. Keep order, URL and all other fields. */
export function herstelHerinneringTitels<T extends Herinnering>(huidig:T[],voorVerzoek:ReadonlyMap<string,string>,bevestigd:readonly TitelMetadata[]):T[]{
 const titels=new Map(bevestigd.map(n=>[n.id,n.title]));
 let gewijzigd=false;
 const volgend=huidig.map(n=>{
  const titel=titels.get(n.id);
  if(!titel||!titel.trim()||titel.length>1000||titel===n.title||voorVerzoek.get(n.id)!==n.title)return n;
  gewijzigd=true;
  return {...n,title:titel,reminderLabel:titel.trim().slice(0,70)};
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
