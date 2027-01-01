"use client";

import {Fragment,createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {createLibrary,defineComponent,Renderer} from "@openuidev/react-lang";
import {z} from "zod/v4";
import type {FocusActie} from "./GskinFocusdashboard";
import {useGskinDocumentvel} from "./GskinDocumentvel";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import {bevestigdeNotitieMedia,geldigeNotitieMedia,type NotitieMedia} from "@/lib/focus-notitie-media";
import {memoInfographics,infographicSvg} from "@/lib/memo-infographic";
import {memoPapierOpmaak,memoBlokOpmaak,leesRecipeColumns,recipeColumnsOpmaak,type RecipeColumns} from "@/lib/focus-notitie-opmaak";
import {compacteMemoLabel,onderzoekMemoLabel,herstelHerinneringTitels,herstelOnderzoekHerinneringen,leesHerinneringStaat,ontvangHerinnering,verwijderHerinnering,hangHerinnering,geldigReceipt,verwijderBevestigdPrullenbak,type HerinneringStaat} from "@/lib/focus-notitie-herinneringen";

export type FocusNotitie={id:string;title:string;url:string;reminderLabel?:string};
export type ArchiefNotitie=FocusNotitie&{createdAt:string;modifiedAt:string};
type ArchiefPagina={notes:ArchiefNotitie[];nextPageToken:string|null;pendingReminders?:unknown;verifiedResearchReminderIds?:unknown;folderId?:unknown;complete?:unknown;verifiedTrashedIds?:unknown};
type BlokSoort="title"|"subtitle"|"date"|"heading"|"subheading"|"paragraph"|"divider"|"source"|"image";
export type NotitieBlok={kind:BlokSoort;text:string;url?:string;media?:NotitieMedia};
type Document=FocusNotitie&{body:string;revisionId:string;blocks:NotitieBlok[];designApplied?:unknown;designSpecApplied?:unknown;recipeColumns?:RecipeColumns};
const OntwerpSchema=z.enum(["compact","onderzoek","recept","weer"]);
function bevestigdOntwerp(v:unknown){const result=OntwerpSchema.safeParse(v);return result.success?result.data:undefined;}
const LEGE_NOTITIES:FocusNotitie[]=[];
type Status={configured:boolean;connected:boolean;folder?:{id:string;name:string;url:string};error?:string};
const API="/api/focus-notities", WIJZIGING="gskin:focus-notes-changed", BEVESTIGD="gskin:focus-note-saved", ARCHIEF_VERANDERD="gskin:focus-notes-archive-changed";
const norm=(s:string)=>s.trim().toLowerCase();
const sleutel=(account:string)=>`gskin:focus-note-reminders:${norm(account)}`;
const inGeheugen=new Map<string,HerinneringStaat<FocusNotitie>>();
const archiefCache=new Map<string,{pagina:ArchiefPagina;tijd:number}>();
const ARCHIEF_TTL=60_000;
const geopendArchief=new Set<string>();
const achtergrondArchief=new Map<string,AbortController>();

// No document bodies on storage; pending edits stay in this process only.
const concepten=new Map<string,{blocks:NotitieBlok[];revisionId:string}>();
const conceptSleutel=(account:string,id:string)=>`${norm(account)}:${id}`;
function geldig(v:unknown):v is FocusNotitie{
 if(!v||typeof v!=="object")return false;
 const n=v as FocusNotitie;
 return typeof n.id==="string"&&/^[\w-]{8,200}$/.test(n.id)&&typeof n.title==="string"&&!!n.title.trim()&&n.title.length<=1000&&typeof n.url==="string"&&n.url.startsWith(`https://docs.google.com/document/d/${n.id}/`)&&(n.reminderLabel===undefined||typeof n.reminderLabel==="string"&&n.reminderLabel.length<=70);
}
function leesStaat(account:string):HerinneringStaat<FocusNotitie>{
 const k=sleutel(account);if(inGeheugen.has(k))return inGeheugen.get(k)!;
 try{return leesHerinneringStaat(JSON.parse(account?localStorage.getItem(k)||"[]":"[]"),geldig);}catch{return leesHerinneringStaat([],geldig);}
}
const lees=(account:string)=>leesStaat(account).items;
function bewaarStaat(account:string,staat:HerinneringStaat<FocusNotitie>){
 const k=sleutel(account);inGeheugen.set(k,staat);let duurzaam=false;
 // A receipt and its note/dismissal history commit in one owner-local storage
 // item. Never ACK before a successful durable write.
 try{localStorage.setItem(k,JSON.stringify(staat));duurzaam=true;}catch{/* Keep the session state; a later receipt can retry storage. */}
 window.dispatchEvent(new CustomEvent(WIJZIGING,{detail:norm(account)}));
 return duurzaam;
}
// A confirmed Drive trash receipt is never sent back to Drive. The exact
// owner-local tombstone retries storage only; Drive's verified trash listing
// also reconciles surviving old reminders after a restart.
const lokaalPrullenbak=new Map<string,Set<string>>();
const prullenbakSleutel=(account:string)=>`gskin:focus-note-trash-receipts:${norm(account)}`;
function lokalePrullenbakIds(account:string){const eigenaar=norm(account),ids=lokaalPrullenbak.get(eigenaar)??new Set<string>();try{const saved=JSON.parse(localStorage.getItem(prullenbakSleutel(account))||"[]");if(Array.isArray(saved))for(const id of saved.slice(0,512))if(typeof id==="string"&&/^[\w-]{8,200}$/.test(id))ids.add(id);}catch{}if(ids.size)lokaalPrullenbak.set(eigenaar,ids);return ids;}
function herstelLokalePrullenbak(account:string){const ids=lokalePrullenbakIds(account);if(!ids.size)return true;let staat=leesStaat(account);for(const id of ids)staat=verwijderHerinnering(staat,id);const ok=bewaarStaat(account,staat);if(ok){lokaalPrullenbak.delete(norm(account));try{localStorage.removeItem(prullenbakSleutel(account));}catch{}}else{try{localStorage.setItem(prullenbakSleutel(account),JSON.stringify([...ids].slice(0,512)));}catch{}}return ok;}
function bevestigMemoPrullenbak(account:string,id:string){const eigenaar=norm(account),ids=lokalePrullenbakIds(account);ids.add(id);lokaalPrullenbak.set(eigenaar,ids);try{localStorage.setItem(prullenbakSleutel(account),JSON.stringify([...ids].slice(0,512)));}catch{}const ok=herstelLokalePrullenbak(account);achtergrondArchief.get(eigenaar)?.abort();achtergrondArchief.delete(eigenaar);const cache=archiefCache.get(eigenaar);if(cache){cache.pagina={...cache.pagina,notes:cache.pagina.notes.filter(n=>n.id!==id)};cache.tijd=0;}window.dispatchEvent(new CustomEvent(ARCHIEF_VERANDERD,{detail:eigenaar}));return ok;}
function bewaar(account:string,items:FocusNotitie[]){bewaarStaat(account,{...leesStaat(account),items});}
const bevestigingenOnderweg=new Set<string>();
function bevestigReceipt(account:string,receiptId:string){
 const key=norm(account)+":"+receiptId;if(bevestigingenOnderweg.has(key))return;
 bevestigingenOnderweg.add(key);
 void fetch("/native/phonic/notes-receipt-ack",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,id:receiptId}),cache:"no-store",signal:AbortSignal.timeout(3000)}).catch(()=>{}).finally(()=>bevestigingenOnderweg.delete(key));
}
function ontvangBevestiging(account:string,detail:unknown,metadata?:readonly FocusNotitie[]){
 if(!geldig(detail)||typeof (detail as {account?:unknown}).account!=="string"||norm((detail as FocusNotitie&{account:string}).account)!==norm(account))return false;
 const d=detail as FocusNotitie&{receiptId?:unknown};
 if(d.receiptId!==undefined&&(!geldigReceipt(d.receiptId)||d.url!==`https://docs.google.com/document/d/${d.id}/edit`))return false;
 // Recovered packets are accepted only alongside matching fresh, verified Google metadata.
 if(metadata&&(!geldigReceipt(d.receiptId)||!metadata.some(n=>n.id===d.id&&n.title===d.title&&n.url===d.url)))return false;
 const note:FocusNotitie={id:d.id,title:d.title,url:d.url,reminderLabel:compacteMemoLabel(d.reminderLabel,d.title)};
 const huidig=leesStaat(account),volgend=ontvangHerinnering(huidig,note,d.receiptId as string|undefined);
 if(volgend!==huidig||d.receiptId!==undefined){
  if(bewaarStaat(account,volgend)&&geldigReceipt(d.receiptId))bevestigReceipt(account,d.receiptId);
 }
 return volgend!==huidig;
}
function herstelOntbrekendeReceipts(account:string,packets:unknown,metadata:readonly FocusNotitie[]){
 if(Array.isArray(packets)&&packets.length<=32)for(const packet of packets)ontvangBevestiging(account,packet,metadata);
}
// Only caller-validated fresh native responses for this account can reconcile.
function herstelTitels(account:string,voorVerzoek:ReadonlyMap<string,FocusNotitie>,bevestigd:readonly FocusNotitie[],verifiedResearchReminderIds:unknown){
 const huidig=lees(account),onderzoek=herstelOnderzoekHerinneringen(huidig,voorVerzoek,bevestigd,verifiedResearchReminderIds);
 const huidigeMap=new Map(huidig.map(n=>[n.id,n]));
 const titels=new Map([...voorVerzoek].filter(([id,n])=>{const nu=huidigeMap.get(id);return nu?.title===n.title&&nu.url===n.url&&nu.reminderLabel===n.reminderLabel;}).map(([id,n])=>[id,n.title]));
 const volgend=herstelHerinneringTitels(onderzoek,titels,bevestigd);
 if(volgend!==huidig)bewaar(account,volgend);
}
const herinneringSnapshot=(account:string)=>new Map(lees(account).map(n=>[n.id,n]));
function verwerkBevestigdePrullenbak(account:string,pagina:ArchiefPagina){
 const ids=pagina.verifiedTrashedIds;
 if(typeof pagina.folderId!=="string"||!/^[\w-]{8,200}$/.test(pagina.folderId)||typeof pagina.complete!=="boolean"||!Array.isArray(ids)||ids.length>100||!ids.every(id=>typeof id==="string"&&/^[\w-]{8,200}$/.test(id)))return;
 const huidig=leesStaat(account),volgend=verwijderBevestigdPrullenbak(huidig,ids);
 if(volgend!==huidig){for(const id of ids)if(huidig.items.some(n=>n.id===id)){const pending=lokaalPrullenbak.get(norm(account))??new Set<string>();pending.add(id);lokaalPrullenbak.set(norm(account),pending);}herstelLokalePrullenbak(account);}
}

/** Native confirmed reminders only; both shells clear volatile memo cache/drafts on owner change. */
export function useFocusNotitieWachter(account:string|undefined,native:boolean){
 useEffect(()=>{
  if(!account)return;
  const ontvang=(event:Event)=>{if(!ontvangBevestiging(account,(event as CustomEvent).detail))return;
   const cache=archiefCache.get(norm(account));if(cache)cache.tijd=0;
   window.dispatchEvent(new CustomEvent(ARCHIEF_VERANDERD,{detail:norm(account)}));};
  const gekoppeld=()=>archiefCache.delete(norm(account));if(native){window.addEventListener(BEVESTIGD,ontvang);window.addEventListener("gskin:focus-notes-connected",gekoppeld);}return()=>{if(native){window.removeEventListener(BEVESTIGD,ontvang);window.removeEventListener("gskin:focus-notes-connected",gekoppeld);}archiefCache.delete(norm(account));for(const k of concepten.keys())if(k.startsWith(`${norm(account)}:`))concepten.delete(k);};
 },[account,native]);
 // The board has no content polling. Only while a native linked reminder
 // exists, foreground/unlocked, refresh its metadata at most once per minute.
 // An open archive owns the same refresh and suppresses this background path.
 useEffect(()=>{
  if(!account||!native)return;
  const eigenaar=norm(account);let locked=true,gestopt=false,laatst=0;
  const stopVerzoek=()=>{achtergrondArchief.get(eigenaar)?.abort();achtergrondArchief.delete(eigenaar);};
  const tick=()=>{
   if(!gestopt&&!locked)herstelLokalePrullenbak(eigenaar);
   if(gestopt||locked||document.visibilityState!=="visible"||geopendArchief.has(eigenaar)||achtergrondArchief.has(eigenaar)||!lees(eigenaar).length||Date.now()-Math.max(laatst,archiefCache.get(eigenaar)?.tijd??0)<ARCHIEF_TTL)return;
   laatst=Date.now();const c=new AbortController();achtergrondArchief.set(eigenaar,c);
   const voorVerzoek=herinneringSnapshot(eigenaar);
   void verzoek<ArchiefPagina>("?list=1",{signal:c.signal}).then(d=>{
    if(c.signal.aborted||gestopt||locked||!geldigeArchiefPagina(d))return;
    herstelTitels(eigenaar,voorVerzoek,d.notes,d.verifiedResearchReminderIds);herstelOntbrekendeReceipts(eigenaar,d.pendingReminders,d.notes);verwerkBevestigdePrullenbak(eigenaar,d);
    archiefCache.set(eigenaar,{pagina:{notes:d.notes,nextPageToken:d.nextPageToken},tijd:Date.now()});
   }).catch(()=>{}).finally(()=>{if(achtergrondArchief.get(eigenaar)===c)achtergrondArchief.delete(eigenaar);});
  };
  const zicht=()=>{if(document.visibilityState==="visible")tick();else stopVerzoek();};
  const lock=abonneerSchermLock(v=>{locked=v;if(v)stopVerzoek();else tick();});
  const timer=window.setInterval(tick,5000);
  document.addEventListener("visibilitychange",zicht);
  return()=>{gestopt=true;window.clearInterval(timer);lock();stopVerzoek();document.removeEventListener("visibilitychange",zicht);};

 },[account,native]);
}
export function useFocusNotities(account:string|undefined){
 const [staat,zet]=useState<{account:string;items:FocusNotitie[]}>({account:"",items:[]});
 useEffect(()=>{if(!account)return;const vernieuw=()=>zet({account,items:lees(account)});vernieuw();
 const veranderd=(e:Event)=>{if((e as CustomEvent).detail===norm(account))vernieuw();};window.addEventListener(WIJZIGING,veranderd);return()=>window.removeEventListener(WIJZIGING,veranderd);},[account]);
 return account&&staat.account===account?staat.items:LEGE_NOTITIES;
}
export function noteActie(note:FocusNotitie):FocusActie{
 return {sleutel:`note:${note.id}`,fase:"week",soort:"Notitie",icoon:"notitie",titel:compacteMemoLabel(note.reminderLabel,note.title),detail:"Sam",bedrag:"",termijn:"",dringend:false,test:false};
}
class MemoVerzoekFout extends Error{}
async function verzoek<T>(query:string,init?:RequestInit):Promise<T>{
 const r=await fetch(API+query,{...init,cache:"no-store",headers:{"Content-Type":"application/json",...init?.headers}});
 const data=await r.json().catch(()=>null);
 if(!r.ok||!data)throw new MemoVerzoekFout(data?.code==="mac-offline"?"Focus voor Mac moet online, ontgrendeld en aangemeld zijn om je memo’s te openen. Controleer de verbinding en probeer opnieuw.":data?.code==="not-connected"?"Koppel Google Docs in Focus voor Mac om je memo’s te openen.":data?.code==="trash_confirmation_pending"?"Google Drive heeft de prullenbak niet bevestigd. Controleer eerst de memo; de verwijderopdracht is niet herhaald.":data?.code==="memo-not-found"?"Ik kan de memo niet vinden. Probeer opnieuw.":data?.code==="memo-access-denied"?"Deze memo is niet toegankelijk in de gekoppelde Google Drive-map.":r.status===409?"Dit document is intussen gewijzigd. Je concept is nog hier; open de nieuwste versie voordat je verdergaat.":"Google Docs is tijdelijk niet beschikbaar. Probeer opnieuw.");return data as T;
}
const geldigeArchiefNotitie=(v:unknown):v is ArchiefNotitie=>geldig(v)&&typeof (v as ArchiefNotitie).createdAt==="string"&&Number.isFinite(Date.parse((v as ArchiefNotitie).createdAt))&&typeof (v as ArchiefNotitie).modifiedAt==="string"&&Number.isFinite(Date.parse((v as ArchiefNotitie).modifiedAt));
function geldigeArchiefPagina(d:unknown):d is ArchiefPagina{const p=d as ArchiefPagina|undefined;return !!p&&Array.isArray(p.notes)&&p.notes.length<=200&&p.notes.every(geldigeArchiefNotitie)&&(p.nextPageToken===null||typeof p.nextPageToken==="string"&&p.nextPageToken.length<=4096);}
const LEGE_ARCHIEF:ArchiefPagina={notes:[],nextPageToken:null};
/** Visible authenticated desktop tab refreshes metadata at most once per minute.
 * No body downloads. Shared account-local cache avoids repeated tab-switch IO. */
export function useFocusNotitieArchief(account:string|undefined,zichtbaar:boolean,native:boolean){
 const eigenaar=account?norm(account):"",[staat,zetStaat]=useState<{eigenaar:string;pagina:ArchiefPagina;bezig:boolean;fout:string}>({eigenaar:"",pagina:LEGE_ARCHIEF,bezig:false,fout:""});
 const verzoekRef=useRef<AbortController|null>(null);const slot=useRef(native),laatstePoging=useRef(0);
 const laad=useCallback((meer=false,opnieuw=false)=>{
  if(!eigenaar||!zichtbaar||slot.current||document.visibilityState!=="visible")return;
  const cache=archiefCache.get(eigenaar);if(!meer&&!opnieuw&&cache&&Date.now()-cache.tijd<ARCHIEF_TTL){zetStaat({eigenaar,pagina:cache.pagina,bezig:false,fout:""});return;}
  const vorige=cache?.pagina??LEGE_ARCHIEF;const token=meer?vorige.nextPageToken:null;if(meer&&!token)return;
  achtergrondArchief.get(eigenaar)?.abort();achtergrondArchief.delete(eigenaar);
  verzoekRef.current?.abort();const controller=new AbortController();verzoekRef.current=controller;
  laatstePoging.current=Date.now();
  const voorVerzoek=native?herinneringSnapshot(eigenaar):null;
  zetStaat({eigenaar,pagina:vorige,bezig:true,fout:""});
  void verzoek<ArchiefPagina>(`?list=1${token?`&pageToken=${encodeURIComponent(token)}`:""}`,{signal:controller.signal}).then(d=>{
   if(controller.signal.aborted)return;if(!geldigeArchiefPagina(d))throw Error("Ongeldige lijst");
   if(voorVerzoek){herstelTitels(eigenaar,voorVerzoek,d.notes,d.verifiedResearchReminderIds);herstelOntbrekendeReceipts(eigenaar,d.pendingReminders,d.notes);verwerkBevestigdePrullenbak(eigenaar,d);}
   const gewist=new Set(Array.isArray(d.verifiedTrashedIds)?d.verifiedTrashedIds:[]);const notes=[...new Map([...(meer?vorige.notes:[]),...d.notes].map(n=>[n.id,n])).values()].filter(n=>!gewist.has(n.id));const pagina={notes,nextPageToken:d.nextPageToken};archiefCache.set(eigenaar,{pagina,tijd:Date.now()});zetStaat({eigenaar,pagina,bezig:false,fout:""});
  }).catch(e=>{if(!controller.signal.aborted)zetStaat({eigenaar,pagina:vorige,bezig:false,fout:e instanceof MemoVerzoekFout?e.message:"Memo’s konden niet worden opgehaald. Controleer de Google Docs-koppeling of probeer opnieuw."});});
 },[eigenaar,zichtbaar,native]);
 useEffect(()=>{
  if(!eigenaar||!zichtbaar)return;
  geopendArchief.add(eigenaar);achtergrondArchief.get(eigenaar)?.abort();achtergrondArchief.delete(eigenaar);
  slot.current=native;
  const lock=native?abonneerSchermLock(v=>{slot.current=v;if(v)verzoekRef.current?.abort();else laad();}):()=>{};
  if(!native&&document.visibilityState==="visible")laad();
  const nieuw=(e:Event)=>{const a=(e as CustomEvent).detail;if(typeof a==="string"&&norm(a)===eigenaar)laad(false,true);};
  const koppeling=()=>laad(false,true);const voorgrond=()=>{if(document.visibilityState==="visible")laad();else verzoekRef.current?.abort();};
  const timer=window.setInterval(()=>{if(!slot.current&&document.visibilityState==="visible"&&Date.now()-Math.max(laatstePoging.current,archiefCache.get(eigenaar)?.tijd??0)>=ARCHIEF_TTL)laad();},5000);
  document.addEventListener("visibilitychange",voorgrond);window.addEventListener(ARCHIEF_VERANDERD,nieuw);if(native){window.addEventListener("gskin:focus-notes-connected",koppeling);}
  return()=>{geopendArchief.delete(eigenaar);window.clearInterval(timer);lock();verzoekRef.current?.abort();document.removeEventListener("visibilitychange",voorgrond);window.removeEventListener(ARCHIEF_VERANDERD,nieuw);if(native){window.removeEventListener("gskin:focus-notes-connected",koppeling);}};
 },[eigenaar,zichtbaar,laad,native]);
 const huidig=staat.eigenaar===eigenaar?staat:{eigenaar,pagina:LEGE_ARCHIEF,bezig:!!eigenaar&&zichtbaar,fout:""};
 return {...huidig,vernieuw:()=>laad(false,true),meer:()=>laad(true)};
}
const mediaSchema=z.object({fileUrl:z.string(),sourcePage:z.string(),creator:z.string(),license:z.string(),licenseUrl:z.string(),width:z.number(),height:z.number(),alt:z.string()});
const blokSchema=z.object({kind:z.enum(["title","subtitle","date","heading","subheading","paragraph","divider","source","image"]),text:z.string(),url:z.string().optional(),media:mediaSchema.optional()});
function geldigDocument(d:unknown):d is Document{return geldig(d)&&typeof (d as Document).body==="string"&&typeof (d as Document).revisionId==="string"&&!!(d as Document).revisionId&&Array.isArray((d as Document).blocks)&&(d as Document).blocks.length<=1000&&(d as Document).blocks.every(b=>blokSchema.safeParse(b).success)&&bevestigdeNotitieMedia((d as Document).blocks)&&(!Object.hasOwn(d as object,"recipeColumns")||!!leesRecipeColumns((d as Document).recipeColumns,(d as Document).blocks));}
const zelfdeBlokken=(a:NotitieBlok[],b:NotitieBlok[])=>JSON.stringify(a)===JSON.stringify(b);
const PDF_MAX=10*1024*1024;
function veiligePdfNaam(title:string){
 const naam=title.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g," ").replace(/\s+/g," ").trim().replace(/^[.]+|[.]+$/g,"").slice(0,120).trim();
 return (naam||"Memo")+".pdf";
}
async function downloadMemoPdf(account:string,note:FocusNotitie,native:boolean,signal:AbortSignal){
 if(native){
  const r=await fetch("/native/phonic/notes-export",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,id:note.id}),cache:"no-store",signal});
  const result=await r.json().catch(()=>null);
  if(!r.ok||result?.ok!==true||typeof result.filename!=="string"||!result.filename.toLowerCase().endsWith(".pdf")||/[\x00-\x1f\x7f/\\]/.test(result.filename))throw Error(typeof result?.error==="string"&&result.error.length<300?result.error:"De PDF kon niet in Downloads worden opgeslagen. Probeer opnieuw.");
  return result.filename;
 }
 const r=await fetch(`${API}?id=${encodeURIComponent(note.id)}&pdf=1`,{cache:"no-store",signal});
 if(!r.ok){const d=await r.json().catch(()=>null);throw Error(d?.code==="mac-offline"?"Focus voor Mac moet online, ontgrendeld en aangemeld zijn om de PDF te downloaden.":d?.code==="not-connected"?"Koppel Google Docs in Focus voor Mac om de PDF te downloaden.":"Google Docs kon deze PDF niet exporteren. Probeer opnieuw.");}
 const lengte=Number(r.headers.get("content-length"));
 if(r.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/pdf"||lengte>PDF_MAX)throw Error("Google gaf geen geldige PDF terug.");
 const blob=await r.blob();
 if(blob.size<5||blob.size>PDF_MAX||await blob.slice(0,5).text()!=="%PDF-")throw Error("Google gaf geen geldige PDF terug.");
 if(signal.aborted)throw Error("Download geannuleerd.");
 const naam=veiligePdfNaam(note.title),url=URL.createObjectURL(blob);
 const a=window.document.createElement("a");a.href=url;a.download=naam;a.style.display="none";window.document.body.append(a);
 try{a.click();}finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30_000);}
 return naam;
}

// Existing OpenUI paper frame, not a bespoke modal. The document source is
// structured data; text enters the rendering system as decoded strings only.
const EditorContext=createContext<{blokken:NotitieBlok[];editing:boolean;disabled:boolean;wijzig:(index:number,text:string)=>void;status:ReactNode;ontwerp:ReturnType<typeof memoPapierOpmaak>;kolommen:RecipeColumns|null}|null>(null);
const NotitiePapier=defineComponent({name:"NotitiePapier",description:"Op een bestaand wit Focus-documentvel afgedrukte Google-notitie",props:z.object({titel:z.string(),blokken:z.array(blokSchema),ontwerp:z.enum(["none","compact","onderzoek","recept","weer"])}),component:({props})=>{
 const editor=useContext(EditorContext);
 const blokken=editor?.blokken??props.blokken;
 const teken=(b:NotitieBlok,index:number,tableFontPt?:number)=>{
  const blokOpmaak=memoBlokOpmaak(editor?.ontwerp?.spec,props.blokken,index);
  const attr=blokOpmaak?{"data-memo-blokrol":blokOpmaak.role,style:tableFontPt&&b.kind==="paragraph"?{...blokOpmaak.stijl,fontSize:`${Math.round(tableFontPt*4/3*100)/100}px`}:blokOpmaak.stijl}:tableFontPt&&b.kind==="paragraph"?{style:{fontSize:`${Math.round(tableFontPt*4/3*100)/100}px`}}:{};
  if(b.kind==="divider")return <hr key={index} {...attr} className="w-full border-0 border-t border-[var(--line)]"/>;
  if(b.kind==="image"){
   if(!geldigeNotitieMedia(b.media))return null;
   const media=b.media;
   // This is a closed provider-verified design choice, not arbitrary CSS or
   // a guess from the image URL. A legacy/natural image retains its own size.
   const spec=editor?.ontwerp?.spec,full=spec?.version===2&&spec.imageWidth==="full";
   return <figure key={index} {...attr} data-memo-image-width={full?"full":undefined} className="m-0 flex justify-center"><img src={media.fileUrl} alt={media.alt} width={Math.round(media.width*4/3)} height={Math.round(media.height*4/3)} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-auto max-w-full object-contain rounded-md" style={full?{width:"100%",height:"auto"}:undefined}/></figure>;
  }

  const bronUrl=b.kind==="source"&&typeof b.url==="string"&&/^https?:\/\//i.test(b.url)?b.url:null;
  const inhoud=editor?.editing&&b.kind!=="date"&&b.kind!=="title"&&blokken[index-1]?.kind!=="image"?<textarea aria-label={`Bewerk ${b.kind==="heading"?"tussenkop":b.kind==="subtitle"?"subtitel":b.kind==="subheading"?"subkop":b.kind==="source"?"bronverwijzing":"alinea"}`} value={b.text} onChange={e=>editor.wijzig(index,e.target.value.replace(/\r?\n/g," "))} readOnly={editor.disabled} rows={Math.max(1,Math.ceil(b.text.length/78))} spellCheck className="block w-full resize-y rounded border border-[var(--line)] bg-white px-2 py-1 text-[inherit] leading-[inherit] font-[inherit] text-[var(--ink)] focus-ring" style={{fieldSizing:"content"} as React.CSSProperties}/>:bronUrl?<a href={bronUrl} target="_blank" rel="noopener noreferrer">{b.text}</a>:b.text;
  return b.kind==="title"?<h3 key={index} {...attr}>{inhoud}</h3>:b.kind==="heading"?<h4 key={index} {...attr}>{inhoud}</h4>:b.kind==="subheading"?<h5 key={index} {...attr} className="font-semibold text-[16px]">{inhoud}</h5>:b.kind==="subtitle"?<p key={index} {...attr} className="text-[17px] font-medium text-[var(--muted)]">{inhoud}</p>:b.kind==="date"?<p key={index} {...attr} className="gskin2-mail-meta !ml-0 text-[var(--muted)]">{inhoud}</p>:<p key={index} {...attr}>{inhoud}</p>;
 };
 const eerste=blokken.findIndex(b=>b.kind!=="title"&&b.kind!=="subtitle"&&b.kind!=="date");
 const grens=eerste<0?blokken.length:eerste;const kop=blokken.slice(0,grens);
 // The provider's actual date is retained in the original block for saving;
 // only its display prefix and duplicate header divider are removed here.
 const datum=kop.find(b=>b.kind==="date")?.text.replace(/^(?:Onderzocht|Opgesteld) op\s+/i,"").trim();
 let begin=grens;while(blokken[begin]?.kind==="divider")begin++;
 const flexibel=editor?.ontwerp??null;const ontwerp=flexibel?undefined:bevestigdOntwerp(props.ontwerp);
 const kolommen=editor?.kolommen??null;
 // The SVG is a local supplemental visual, never a provider receipt. The
 // original exact metric paragraphs and links remain visible and editable.
 const infographics=!editor?.editing&&!kolommen&&flexibel?memoInfographics(blokken):[];
 const gewoneBlokken=(start:number,einde:number,fontPt?:number)=>blokken.slice(start,einde).map((b,i)=>{const index=i+start,graphic=infographics.find(g=>g.headingIndex===index);return graphic?<Fragment key={index}>{teken(b,index,fontPt)}<figure data-memo-infographic="local-preview" className="m-0" style={{marginBlock:"8px"}}><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(infographicSvg(graphic.metrics,flexibel!.spec.accent))}`} alt={graphic.metrics.map(m=>`${m.label}: ${m.value}`).join("; ")} width={560} height={graphic.metrics.length*102+16} style={{width:"100%",height:"auto",display:"block"}}/><figcaption style={{fontSize:"11px",color:"#596372",textAlign:"right"}}>Focus-infographic · broncijfers hieronder; niet in Google Docs</figcaption></figure></Fragment>:teken(b,index,fontPt);});
 const recept=kolommen?<><>{gewoneBlokken(begin,kolommen.ingredientsStart)}</><div className="focus-memo-recept-scroll" style={{width:"100%",overflowX:"auto"}}><div className="focus-memo-recept-kolommen" data-recipe-columns="verified" style={recipeColumnsOpmaak(kolommen)}><section aria-label="Ingrediënten" style={{minWidth:0,paddingInlineEnd:"12px"}}>{gewoneBlokken(kolommen.ingredientsStart,kolommen.preparationStart,kolommen.leftFontPt)}</section><section aria-label="Bereiding" style={{minWidth:0,paddingInlineStart:"12px"}}>{gewoneBlokken(kolommen.preparationStart,kolommen.endExclusive,kolommen.rightFontPt)}</section></div></div>{gewoneBlokken(kolommen.endExclusive,blokken.length)}</>:gewoneBlokken(begin,blokken.length);
 const koptekst=<>{kop.some(b=>b.kind==="title")?null:<h3>{props.titel}</h3>}{kop.map((b,i)=>b.kind==="date"?null:teken(b,i))}</>;
 return <article className="atelier-mail gskin2-mailpapier focus-notitie-papier" data-memo-ontwerp={ontwerp} data-memo-ontwerp-spec={flexibel?"true":undefined} data-memo-design-version={flexibel?.spec.version} data-memo-title-treatment={flexibel?.spec.titleTreatment} data-memo-section-treatment={flexibel?.spec.sectionTreatment} data-memo-image-alignment={flexibel?.spec.imageAlignment} style={flexibel?.stijl as React.CSSProperties|undefined}><header>{datum&&<small>{datum}</small>}{ontwerp||flexibel?<div className="focus-memo-ontwerp-kop">{koptekst}</div>:koptekst}</header><div className="atelier-content focus-notitie-body">{editor?.status}{recept}</div></article>;
}});
const NotitieLibrary=createLibrary({root:"NotitiePapier",components:[NotitiePapier]});
export function FocusNotitieDocument({account,note,native=true}:{account:string;note:FocusNotitie;native?:boolean}){
 const herinneringen=useFocusNotities(native?account:undefined);const heeftPostit=herinneringen.some(n=>n.id===note.id);
 const vel=useGskinDocumentvel(),[document,zetDocument]=useState<Document|null>(null),[blokken,zetBlokken]=useState<NotitieBlok[]>([]),[fout,zetFout]=useState(""),[bezig,zetBezig]=useState(false),[poging,zetPoging]=useState(0),[conflict,zetConflict]=useState(false),[melding,zetMelding]=useState(""),[editing,zetEditing]=useState(false);
 const k=conceptSleutel(account,note.id),alive=useRef(true);
 const [pdfBezig,zetPdfBezig]=useState(false),[pdfMelding,zetPdfMelding]=useState("");
 const pdfVerzoek=useRef<AbortController|null>(null);
 useEffect(()=>()=>{pdfVerzoek.current?.abort();pdfVerzoek.current=null;},[k]);

 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{const c=new AbortController();zetFout("");zetDocument(null);zetConflict(false);
 const voorVerzoek=native?herinneringSnapshot(account):null;
 void verzoek<{document:Document;pendingReminders?:unknown;verifiedResearchReminderIds?:unknown}>(`?id=${encodeURIComponent(note.id)}`,{signal:c.signal}).then(d=>{
  if(c.signal.aborted)return;if(!geldigDocument(d.document)||d.document.id!==note.id)throw Error("Ongeldig document");
  if(voorVerzoek){herstelTitels(account,voorVerzoek,[d.document],d.verifiedResearchReminderIds);herstelOntbrekendeReceipts(account,d.pendingReminders,[d.document]);}
  const concept=concepten.get(k);const table=!!d.document.recipeColumns;zetDocument(d.document);zetBlokken(table?d.document.blocks:concept?.blocks??d.document.blocks);zetEditing(!table&&!!concept);zetConflict(!table&&!!concept&&concept.revisionId!==d.document.revisionId);
 }).catch(e=>{if(!c.signal.aborted)zetFout(e instanceof MemoVerzoekFout?e.message:"De memo kon niet worden geopend. Probeer opnieuw of controleer de Google Docs-koppeling.");});return()=>c.abort();},[k,note.id,poging,account,native]);
 const dirty=!!document&&!zelfdeBlokken(blokken,document.blocks);
 const wijzig=(index:number,text:string)=>{if(document?.recipeColumns)return;zetMelding("");const volgend=blokken.map((b,i)=>i===index?{...b,text}:b);zetBlokken(volgend);if(document){if(zelfdeBlokken(volgend,document.blocks))concepten.delete(k);else concepten.set(k,{blocks:volgend,revisionId:concepten.get(k)?.revisionId??document.revisionId});}};
 const slaOp=async()=>{if(!document||document.recipeColumns||!dirty||conflict||bezig)return;zetBezig(true);zetFout("");zetMelding("");
  try{const d=await verzoek<{document:Document}>("",{method:"PATCH",body:JSON.stringify({id:document.id,revisionId:document.revisionId,blocks:blokken})});if(!geldigDocument(d.document)||d.document.id!==note.id)throw Error("Opslaan niet bevestigd");concepten.delete(k);if(alive.current){zetDocument(d.document);zetBlokken(d.document.blocks);zetEditing(false);zetMelding("Opgeslagen in Google Docs.");}}
  catch(e){if(alive.current){zetFout(e instanceof Error?e.message:"Opslaan niet bevestigd.");if(e instanceof Error&&e.message.startsWith("Dit document is intussen"))zetConflict(true);}}
  finally{if(alive.current)zetBezig(false);}
 };
 const downloadPdf=async()=>{
  if(!document||document.id!==note.id||editing||dirty||conflict||bezig||pdfVerzoek.current)return;
  const controller=new AbortController();pdfVerzoek.current=controller;zetPdfBezig(true);zetPdfMelding("");zetFout("");
  const timeout=window.setTimeout(()=>controller.abort(),60_000);
  try{const naam=await downloadMemoPdf(account,document,native,controller.signal);if(alive.current&&pdfVerzoek.current===controller)zetPdfMelding(native?`${naam} staat in Downloads.`:`Download gestart: ${naam}`);}
  catch(e){if(alive.current&&pdfVerzoek.current===controller)zetFout(controller.signal.aborted?"De PDF-download duurde te lang. Probeer opnieuw.":e instanceof Error?e.message:"De PDF kon niet worden gedownload.");}
  finally{window.clearTimeout(timeout);if(pdfVerzoek.current===controller){pdfVerzoek.current=null;if(alive.current)zetPdfBezig(false);}}
 };
 const [trashConfirm,zetTrashConfirm]=useState<string|null>(null),[trashBezig,zetTrashBezig]=useState(false),[trashAangetoond,zetTrashAangetoond]=useState(false),[trashOnzeker,zetTrashOnzeker]=useState(false);
 const trashVerzoek=useRef<AbortController|null>(null);
 useEffect(()=>{zetTrashConfirm(null);zetTrashAangetoond(false);zetTrashOnzeker(false);return()=>{trashVerzoek.current?.abort();trashVerzoek.current=null;};},[k]);
 useEffect(()=>native?abonneerSchermLock(v=>{if(v){zetTrashConfirm(null);trashVerzoek.current?.abort();}}):undefined,[native,k]);
 const trashMemo=async()=>{
  if(!document||document.id!==note.id||trashConfirm!==document.revisionId||trashVerzoek.current||trashAangetoond||trashOnzeker||editing||dirty||conflict||bezig||pdfBezig)return;
  const controller=new AbortController();trashVerzoek.current=controller;zetTrashBezig(true);zetTrashConfirm(null);zetFout("");
  const timeout=window.setTimeout(()=>controller.abort(),55_000);
  try{const d=await verzoek<{ok:boolean;id:string;trashed:boolean}>("",{method:"DELETE",body:JSON.stringify({id:document.id,revisionId:document.revisionId,title:document.title,confirmed:true}),signal:controller.signal});if(d.ok!==true||d.trashed!==true||d.id!==document.id)throw Error("Niet bevestigd");if(controller.signal.aborted)return;concepten.delete(k);const lokaal=bevestigMemoPrullenbak(account,document.id);if(alive.current&&trashVerzoek.current===controller){zetTrashAangetoond(true);if(lokaal)vel?.sluit();else zetFout("De memo staat in de prullenbak. Het briefje kon lokaal nog niet duurzaam worden verwijderd; alleen die lokale stap wordt opnieuw geprobeerd.");}}
  catch(e){if(alive.current&&trashVerzoek.current===controller){zetTrashOnzeker(true);zetFout(e instanceof MemoVerzoekFout?e.message:"Verwijderen is niet bevestigd. Controleer eerst de memo in Google Drive; de opdracht is niet herhaald.");}}
  finally{window.clearTimeout(timeout);if(trashVerzoek.current===controller){trashVerzoek.current=null;if(alive.current)zetTrashBezig(false);}}
 };
 const acties=<footer className="gskin2-document-acties focus-notitie-acties"><fieldset className="atelier-actions" disabled={bezig||pdfBezig||trashBezig}>
   {!editing&&<button type="button" className="primary focus-ring" disabled={!document||!!document.recipeColumns||trashAangetoond||trashOnzeker} title={document?.recipeColumns?"Bewerk deze tabel rechtstreeks in Google Docs.":undefined} onClick={()=>{if(!document?.recipeColumns)zetEditing(true)}}>Bewerken</button>}
   {!editing&&<button type="button" className="focus-ring" disabled={!document||dirty||conflict||pdfBezig||trashAangetoond||trashOnzeker} onClick={()=>void downloadPdf()}>{pdfBezig?"PDF downloaden…":"Download als PDF"}</button>}
   {editing&&<button type="button" className="primary focus-ring" disabled={!dirty||bezig||conflict} onClick={()=>void slaOp()}>{bezig?"Opslaan…":"Opslaan"}</button>}
   {editing&&<button type="button" className="focus-ring" disabled={bezig} onClick={()=>{concepten.delete(k);zetPoging(p=>p+1);}}>{conflict?"Nieuwste versie":"Wijzigingen terugzetten"}</button>}
   {!editing&&<button type="button" className="focus-ring" disabled={!document||dirty||conflict||trashAangetoond||trashOnzeker||!!trashConfirm} onClick={()=>document&&zetTrashConfirm(document.revisionId)}>Memo verwijderen</button>}
   {trashConfirm&&document&&<div role="group" aria-label="Memo verwijderen bevestigen"><p>‘{document.title}’ naar de Google Drive-prullenbak verplaatsen? Het gekoppelde post-itje wordt ook verwijderd. De memo kan dertig dagen vanuit Drive worden hersteld.</p><button type="button" className="focus-ring" onClick={()=>zetTrashConfirm(null)}>Annuleren</button><button type="button" className="focus-ring" onClick={()=>void trashMemo()}>Naar prullenbak</button></div>}
   {trashAangetoond&&<button type="button" className="focus-ring" onClick={()=>{if(herstelLokalePrullenbak(account))vel?.sluit();else zetFout("De memo staat in de prullenbak; het lokale briefje kon nog niet duurzaam worden verwijderd.");}}>Lokale verwijdering afronden</button>}
   {native&&<span className="atelier-acties-rechts"><button type="button" className="focus-ring" disabled={!document||dirty||conflict||bezig||trashAangetoond||trashOnzeker||!!trashConfirm} onClick={()=>{if(!document||document.id!==note.id)return;
    const staat=leesStaat(account);
    if(staat.items.some(n=>n.id===note.id)){bewaarStaat(account,verwijderHerinnering(staat,note.id));vel?.sluit();}
    else {const label=document.reminderLabel??(note.title===document.title?note.reminderLabel:undefined);const onderzoek=document.blocks.some(b=>b.kind==="date"&&/^Onderzocht op .+$/u.test(b.text));const metadata:FocusNotitie={id:document.id,title:document.title,url:document.url,reminderLabel:onderzoek?onderzoekMemoLabel(label,document.title):compacteMemoLabel(label,document.title)};bewaarStaat(account,hangHerinnering(staat,metadata));vel?.sluit();}
   }}>{heeftPostit?"Post-it verwijderen":"Briefje ophangen"}</button></span>}
  </fieldset></footer>;
 const status=<>{document?.recipeColumns&&concepten.has(k)&&<p role="status" className="text-[13px]">Een eerder lokaal concept is bewaard maar niet toegepast op deze tabelindeling.</p>}{conflict&&<p role="alert" className="text-[13px]">Google Docs bevat een nieuwere versie. Je lokale concept staat nog in de velden. Kopieer het desgewenst eerst; kies daarna ‘Nieuwste versie’.</p>}{fout&&<p role="alert" className="text-[13px]">{fout}</p>}{melding&&<span className="sr-only" role="status">{melding}</span>}{pdfMelding&&<p role="status" className="text-[13px]">{pdfMelding}</p>}</>;
 const voet=vel?.actiesDoel?createPortal(acties,vel.actiesDoel):null;
 if(!document)return <><article className="atelier-mail gskin2-mailpapier focus-notitie-papier"><header><h3>{note.title}</h3></header><div className="atelier-content focus-notitie-body">{fout?<><p role="alert">{fout}</p><button type="button" className="btn-secondary rounded-full px-3 py-2" onClick={()=>zetPoging(p=>p+1)}>Opnieuw proberen</button></>:<p role="status">Memo openen…</p>}</div></article>{voet}</>;
 const programma=`root = NotitiePapier(${JSON.stringify(document.title)}, ${JSON.stringify(document.blocks)}, ${JSON.stringify(bevestigdOntwerp(document.designApplied)??"none")})`;
 return <><EditorContext.Provider value={{blokken,editing,disabled:bezig,wijzig,status,ontwerp:memoPapierOpmaak(document.designSpecApplied),kolommen:leesRecipeColumns(document.recipeColumns,document.blocks)}}><Renderer library={NotitieLibrary} response={programma} isStreaming={false}><Renderer.Content className="gskin2-document-opmaak focus-notitie-opmaak"/></Renderer></EditorContext.Provider>{voet}</>;

}
export function FocusNotitiesKoppeling(){
 const [status,zetStatus]=useState<Status|null>(null),[fout,zetFout]=useState(""),[bezig,zetBezig]=useState(false);const controller=useRef<AbortController|null>(null);
 const vernieuw=useCallback(()=>{controller.current?.abort();const c=new AbortController();controller.current=c;zetBezig(true);zetFout("");
 void verzoek<Status>("?status=1",{signal:c.signal}).then(data=>{if(!c.signal.aborted){zetStatus(data);zetFout(data.error??"");}}).catch(()=>{if(!c.signal.aborted)zetFout("De koppeling kon niet worden gecontroleerd.");}).finally(()=>{if(!c.signal.aborted)zetBezig(false);});},[]);
 useEffect(()=>{vernieuw();window.addEventListener("gskin:focus-notes-connected",vernieuw);return()=>{controller.current?.abort();window.removeEventListener("gskin:focus-notes-connected",vernieuw);};},[vernieuw]);
 return <div className="focus-settings-stack"><div className="focus-settings-cardpad space-y-3">
 <p className="text-[13px] text-[var(--muted)]">Kies je eigen Google Drive-map waarin Sam op jouw verzoek memo’s mag bewaren. Alleen expliciet klaargezette memo’s krijgen een lavendelkleurig post-itje op het dashboard.</p>
 <div className="flex items-center justify-between gap-3"><span>Status</span><span className="text-[var(--muted)]">{bezig?"Controleren…":status?.connected?"Gekoppeld":status?.configured===false?"Nog niet beschikbaar":"Niet gekoppeld"}</span></div>
 <div className="flex items-center justify-between gap-3"><span>Opslagmap</span><span className="text-[var(--muted)]">{status?.folder?.name??"Nog niet gekozen"}</span></div>
 {fout&&<p role="alert" className="text-[13px] text-[var(--danger)]">{fout}</p>}
 <div className="flex flex-wrap gap-2"><a aria-disabled={!status?.configured||bezig} onClick={e=>{if(!status?.configured||bezig)e.preventDefault();}} href={`${API}?connect=1`} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium text-[var(--ink)]">{status?.connected?"Andere map kiezen":"Google Docs koppelen"}</a><button type="button" disabled={bezig} onClick={vernieuw} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium text-[var(--ink)]">Vernieuwen</button></div>
 <p className="text-[12px] text-[var(--muted)]">Maak zo nodig eerst zelf de gewenste map in Google Drive. Je kiest deze bij Google; Focus vraagt geen toegang tot je volledige Drive.</p>
 </div></div>;
}
