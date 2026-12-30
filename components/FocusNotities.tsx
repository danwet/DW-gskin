"use client";

import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {createLibrary,defineComponent,Renderer} from "@openuidev/react-lang";
import {z} from "zod/v4";
import type {FocusActie} from "./GskinFocusdashboard";
import {useGskinDocumentvel} from "./GskinDocumentvel";
import {herstelHerinneringTitels,leesHerinneringStaat,ontvangHerinnering,verwijderHerinnering,hangHerinnering,geldigReceipt,type HerinneringStaat} from "@/lib/focus-notitie-herinneringen";

export type FocusNotitie={id:string;title:string;url:string;reminderLabel?:string};
export type ArchiefNotitie=FocusNotitie&{createdAt:string;modifiedAt:string};
type ArchiefPagina={notes:ArchiefNotitie[];nextPageToken:string|null;pendingReminders?:unknown};
type BlokSoort="title"|"subtitle"|"date"|"heading"|"subheading"|"paragraph"|"divider"|"source";
export type NotitieBlok={kind:BlokSoort;text:string;url?:string};
type Document=FocusNotitie&{body:string;revisionId:string;blocks:NotitieBlok[];designApplied?:unknown};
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
 const note:FocusNotitie={id:d.id,title:d.title,url:d.url,reminderLabel:d.reminderLabel?.trim().slice(0,70)};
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
function herstelTitels(account:string,voorVerzoek:ReadonlyMap<string,string>,bevestigd:readonly FocusNotitie[]){
 const huidig=lees(account),volgend=herstelHerinneringTitels(huidig,voorVerzoek,bevestigd);
 if(volgend!==huidig)bewaar(account,volgend);
}
const herinneringTitels=(account:string)=>new Map(lees(account).map(n=>[n.id,n.title]));
/** Native confirmed reminders only; both shells clear volatile memo cache/drafts on owner change. */
export function useFocusNotitieWachter(account:string|undefined,native:boolean){
 useEffect(()=>{
  if(!account)return;
  const ontvang=(event:Event)=>{if(!ontvangBevestiging(account,(event as CustomEvent).detail))return;
   const cache=archiefCache.get(norm(account));if(cache)cache.tijd=0;
   window.dispatchEvent(new CustomEvent(ARCHIEF_VERANDERD,{detail:norm(account)}));};
  const gekoppeld=()=>archiefCache.delete(norm(account));if(native){window.addEventListener(BEVESTIGD,ontvang);window.addEventListener("gskin:focus-notes-connected",gekoppeld);}return()=>{if(native){window.removeEventListener(BEVESTIGD,ontvang);window.removeEventListener("gskin:focus-notes-connected",gekoppeld);}archiefCache.delete(norm(account));for(const k of concepten.keys())if(k.startsWith(`${norm(account)}:`))concepten.delete(k);};
 },[account,native]);
}
export function useFocusNotities(account:string|undefined){
 const [staat,zet]=useState<{account:string;items:FocusNotitie[]}>({account:"",items:[]});
 useEffect(()=>{if(!account)return;const vernieuw=()=>zet({account,items:lees(account)});vernieuw();
 const veranderd=(e:Event)=>{if((e as CustomEvent).detail===norm(account))vernieuw();};window.addEventListener(WIJZIGING,veranderd);return()=>window.removeEventListener(WIJZIGING,veranderd);},[account]);
 return account&&staat.account===account?staat.items:LEGE_NOTITIES;
}
export function noteActie(note:FocusNotitie):FocusActie{
 return {sleutel:`note:${note.id}`,fase:"week",soort:"Notitie",icoon:"notitie",titel:(note.reminderLabel?.trim()||note.title.trim()).slice(0,70),detail:"Sam",bedrag:"",termijn:"",dringend:false,test:false};
}
class MemoVerzoekFout extends Error{}
async function verzoek<T>(query:string,init?:RequestInit):Promise<T>{
 const r=await fetch(API+query,{...init,cache:"no-store",headers:{"Content-Type":"application/json",...init?.headers}});
 const data=await r.json().catch(()=>null);
 if(!r.ok||!data)throw new MemoVerzoekFout(data?.code==="mac-offline"?"Focus voor Mac moet online, ontgrendeld en aangemeld zijn om je memo’s te openen. Controleer de verbinding en probeer opnieuw.":data?.code==="not-connected"?"Koppel Google Docs in Focus voor Mac om je memo’s te openen.":r.status===409?"Dit document is intussen gewijzigd. Je concept is nog hier; open de nieuwste versie voordat je verdergaat.":"Google Docs is tijdelijk niet beschikbaar. Probeer opnieuw.");return data as T;
}
const geldigeArchiefNotitie=(v:unknown):v is ArchiefNotitie=>geldig(v)&&typeof (v as ArchiefNotitie).createdAt==="string"&&Number.isFinite(Date.parse((v as ArchiefNotitie).createdAt))&&typeof (v as ArchiefNotitie).modifiedAt==="string"&&Number.isFinite(Date.parse((v as ArchiefNotitie).modifiedAt));
const LEGE_ARCHIEF:ArchiefPagina={notes:[],nextPageToken:null};
/** Only the visible authenticated desktop Memo’s tab fetches metadata; no polling or body
 * downloads. One account-local minute of RAM avoids repeated tab-switch IO. */
export function useFocusNotitieArchief(account:string|undefined,zichtbaar:boolean,native:boolean){
 const eigenaar=account?norm(account):"",[staat,zetStaat]=useState<{eigenaar:string;pagina:ArchiefPagina;bezig:boolean;fout:string}>({eigenaar:"",pagina:LEGE_ARCHIEF,bezig:false,fout:""});
 const verzoekRef=useRef<AbortController|null>(null);
 const laad=useCallback((meer=false,opnieuw=false)=>{
  if(!eigenaar||!zichtbaar)return;
  const cache=archiefCache.get(eigenaar);if(!meer&&!opnieuw&&cache&&Date.now()-cache.tijd<ARCHIEF_TTL){zetStaat({eigenaar,pagina:cache.pagina,bezig:false,fout:""});return;}
  const vorige=cache?.pagina??LEGE_ARCHIEF;const token=meer?vorige.nextPageToken:null;if(meer&&!token)return;
  verzoekRef.current?.abort();const controller=new AbortController();verzoekRef.current=controller;
  const voorVerzoek=native?herinneringTitels(eigenaar):null;
  zetStaat({eigenaar,pagina:vorige,bezig:true,fout:""});
  void verzoek<ArchiefPagina>(`?list=1${token?`&pageToken=${encodeURIComponent(token)}`:""}`,{signal:controller.signal}).then(d=>{
   if(controller.signal.aborted)return;if(!Array.isArray(d?.notes)||d.notes.length>200||!d.notes.every(geldigeArchiefNotitie)||!(d.nextPageToken===null||typeof d.nextPageToken==="string"&&d.nextPageToken.length<=4096))throw Error("Ongeldige lijst");
   if(voorVerzoek){herstelTitels(eigenaar,voorVerzoek,d.notes);herstelOntbrekendeReceipts(eigenaar,d.pendingReminders,d.notes);}
   const notes=[...new Map([...(meer?vorige.notes:[]),...d.notes].map(n=>[n.id,n])).values()];const pagina={notes,nextPageToken:d.nextPageToken};archiefCache.set(eigenaar,{pagina,tijd:Date.now()});zetStaat({eigenaar,pagina,bezig:false,fout:""});
  }).catch(e=>{if(!controller.signal.aborted)zetStaat({eigenaar,pagina:vorige,bezig:false,fout:e instanceof MemoVerzoekFout?e.message:"Memo’s konden niet worden opgehaald. Controleer de Google Docs-koppeling of probeer opnieuw."});});
 },[eigenaar,zichtbaar,native]);
 useEffect(()=>{if(!eigenaar||!zichtbaar)return;if(document.visibilityState==="visible")laad();const nieuw=(e:Event)=>{const a=(e as CustomEvent).detail;if(typeof a==="string"&&norm(a)===eigenaar)laad(false,true);};const koppeling=()=>laad(false,true);const voorgrond=()=>{if(document.visibilityState==="visible")laad();else verzoekRef.current?.abort();};document.addEventListener("visibilitychange",voorgrond);if(native){window.addEventListener(ARCHIEF_VERANDERD,nieuw);window.addEventListener("gskin:focus-notes-connected",koppeling);}return()=>{verzoekRef.current?.abort();document.removeEventListener("visibilitychange",voorgrond);if(native){window.removeEventListener(ARCHIEF_VERANDERD,nieuw);window.removeEventListener("gskin:focus-notes-connected",koppeling);}};},[eigenaar,zichtbaar,laad,native]);
 const huidig=staat.eigenaar===eigenaar?staat:{eigenaar,pagina:LEGE_ARCHIEF,bezig:!!eigenaar&&zichtbaar,fout:""};
 return {...huidig,vernieuw:()=>laad(false,true),meer:()=>laad(true)};
}
const blokSchema=z.object({kind:z.enum(["title","subtitle","date","heading","subheading","paragraph","divider","source"]),text:z.string(),url:z.string().optional()});
function geldigDocument(d:unknown):d is Document{return geldig(d)&&typeof (d as Document).body==="string"&&typeof (d as Document).revisionId==="string"&&!!(d as Document).revisionId&&Array.isArray((d as Document).blocks)&&(d as Document).blocks.length<=1000&&(d as Document).blocks.every(b=>blokSchema.safeParse(b).success);}
const zelfdeBlokken=(a:NotitieBlok[],b:NotitieBlok[])=>JSON.stringify(a)===JSON.stringify(b);
// Existing OpenUI paper frame, not a bespoke modal. The document source is
// structured data; text enters the rendering system as decoded strings only.
const EditorContext=createContext<{blokken:NotitieBlok[];editing:boolean;disabled:boolean;wijzig:(index:number,text:string)=>void;status:ReactNode}|null>(null);
const NotitiePapier=defineComponent({name:"NotitiePapier",description:"Op een bestaand wit Focus-documentvel afgedrukte Google-notitie",props:z.object({titel:z.string(),blokken:z.array(blokSchema),ontwerp:z.enum(["none","compact","onderzoek","recept","weer"])}),component:({props})=>{
 const editor=useContext(EditorContext);
 const blokken=editor?.blokken??props.blokken;
 const teken=(b:NotitieBlok,index:number)=>{
  if(b.kind==="divider")return <hr key={index} className="w-full border-0 border-t border-[var(--line)]"/>;
  const bronUrl=b.kind==="source"&&typeof b.url==="string"&&/^https?:\/\//i.test(b.url)?b.url:null;
  const inhoud=editor?.editing&&b.kind!=="date"&&b.kind!=="title"?<textarea aria-label={`Bewerk ${b.kind==="heading"?"tussenkop":b.kind==="subtitle"?"subtitel":b.kind==="subheading"?"subkop":b.kind==="source"?"bronverwijzing":"alinea"}`} value={b.text} onChange={e=>editor.wijzig(index,e.target.value.replace(/\r?\n/g," "))} readOnly={editor.disabled} rows={Math.max(1,Math.ceil(b.text.length/78))} spellCheck className="block w-full resize-y rounded border border-[var(--line)] bg-white px-2 py-1 text-[inherit] leading-[inherit] font-[inherit] text-[var(--ink)] focus-ring" style={{fieldSizing:"content"} as React.CSSProperties}/>:bronUrl?<a href={bronUrl} target="_blank" rel="noopener noreferrer">{b.text}</a>:b.text;
  return b.kind==="title"?<h3 key={index}>{inhoud}</h3>:b.kind==="heading"?<h4 key={index}>{inhoud}</h4>:b.kind==="subheading"?<h5 key={index} className="font-semibold text-[16px]">{inhoud}</h5>:b.kind==="subtitle"?<p key={index} className="text-[17px] font-medium text-[var(--muted)]">{inhoud}</p>:b.kind==="date"?<p key={index} className="gskin2-mail-meta !ml-0 text-[var(--muted)]">{inhoud}</p>:<p key={index}>{inhoud}</p>;
 };
 const eerste=blokken.findIndex(b=>b.kind!=="title"&&b.kind!=="subtitle"&&b.kind!=="date");
 const grens=eerste<0?blokken.length:eerste;const kop=blokken.slice(0,grens);
 // The provider's actual date is retained in the original block for saving;
 // only its display prefix and duplicate header divider are removed here.
 const datum=kop.find(b=>b.kind==="date")?.text.replace(/^(?:Onderzocht|Opgesteld) op\s+/i,"").trim();
 let begin=grens;while(blokken[begin]?.kind==="divider")begin++;
 const ontwerp=bevestigdOntwerp(props.ontwerp);
 const koptekst=<>{kop.some(b=>b.kind==="title")?null:<h3>{props.titel}</h3>}{kop.map((b,i)=>b.kind==="date"?null:teken(b,i))}</>;
 return <article className="atelier-mail gskin2-mailpapier focus-notitie-papier" data-memo-ontwerp={ontwerp}><header>{datum&&<small>{datum}</small>}{ontwerp?<div className="focus-memo-ontwerp-kop">{koptekst}</div>:koptekst}</header><div className="atelier-content focus-notitie-body">{editor?.status}{blokken.slice(begin).map((b,i)=>teken(b,i+begin))}</div></article>;
}});
const NotitieLibrary=createLibrary({root:"NotitiePapier",components:[NotitiePapier]});
export function FocusNotitieDocument({account,note,native=true}:{account:string;note:FocusNotitie;native?:boolean}){
 const herinneringen=useFocusNotities(native?account:undefined);const heeftPostit=herinneringen.some(n=>n.id===note.id);
 const vel=useGskinDocumentvel(),[document,zetDocument]=useState<Document|null>(null),[blokken,zetBlokken]=useState<NotitieBlok[]>([]),[fout,zetFout]=useState(""),[bezig,zetBezig]=useState(false),[poging,zetPoging]=useState(0),[conflict,zetConflict]=useState(false),[melding,zetMelding]=useState(""),[editing,zetEditing]=useState(false);
 const k=conceptSleutel(account,note.id),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{const c=new AbortController();zetFout("");zetDocument(null);zetConflict(false);
 const voorVerzoek=native?herinneringTitels(account):null;
 void verzoek<{document:Document;pendingReminders?:unknown}>(`?id=${encodeURIComponent(note.id)}`,{signal:c.signal}).then(d=>{
  if(c.signal.aborted)return;if(!geldigDocument(d.document)||d.document.id!==note.id)throw Error("Ongeldig document");
  if(voorVerzoek){herstelTitels(account,voorVerzoek,[d.document]);herstelOntbrekendeReceipts(account,d.pendingReminders,[d.document]);}
  const concept=concepten.get(k);zetDocument(d.document);zetBlokken(concept?.blocks??d.document.blocks);zetEditing(!!concept);zetConflict(!!concept&&concept.revisionId!==d.document.revisionId);
 }).catch(e=>{if(!c.signal.aborted)zetFout(e instanceof MemoVerzoekFout?e.message:"De memo kon niet worden geopend. Probeer opnieuw of controleer de Google Docs-koppeling.");});return()=>c.abort();},[k,note.id,poging,account,native]);
 const dirty=!!document&&!zelfdeBlokken(blokken,document.blocks);
 const wijzig=(index:number,text:string)=>{zetMelding("");const volgend=blokken.map((b,i)=>i===index?{...b,text}:b);zetBlokken(volgend);if(document){if(zelfdeBlokken(volgend,document.blocks))concepten.delete(k);else concepten.set(k,{blocks:volgend,revisionId:concepten.get(k)?.revisionId??document.revisionId});}};
 const slaOp=async()=>{if(!document||!dirty||conflict||bezig)return;zetBezig(true);zetFout("");zetMelding("");
  try{const d=await verzoek<{document:Document}>("",{method:"PATCH",body:JSON.stringify({id:document.id,revisionId:document.revisionId,blocks:blokken})});if(!geldigDocument(d.document)||d.document.id!==note.id)throw Error("Opslaan niet bevestigd");concepten.delete(k);if(alive.current){zetDocument(d.document);zetBlokken(d.document.blocks);zetEditing(false);zetMelding("Opgeslagen in Google Docs.");}}
  catch(e){if(alive.current){zetFout(e instanceof Error?e.message:"Opslaan niet bevestigd.");if(e instanceof Error&&e.message.startsWith("Dit document is intussen"))zetConflict(true);}}
  finally{if(alive.current)zetBezig(false);}
 };
 const acties=<footer className="gskin2-document-acties focus-notitie-acties"><fieldset className="atelier-actions" disabled={bezig}>
   {!editing&&<button type="button" className="primary focus-ring" disabled={!document} onClick={()=>zetEditing(true)}>Bewerken</button>}
   {editing&&<button type="button" className="primary focus-ring" disabled={!dirty||bezig||conflict} onClick={()=>void slaOp()}>{bezig?"Opslaan…":"Opslaan"}</button>}
   {editing&&<button type="button" className="focus-ring" disabled={bezig} onClick={()=>{concepten.delete(k);zetPoging(p=>p+1);}}>{conflict?"Nieuwste versie":"Wijzigingen terugzetten"}</button>}
   {native&&<span className="atelier-acties-rechts"><button type="button" className="focus-ring" disabled={!document||dirty||conflict||bezig} onClick={()=>{if(!document||document.id!==note.id)return;
    const staat=leesStaat(account);
    if(staat.items.some(n=>n.id===note.id)){bewaarStaat(account,verwijderHerinnering(staat,note.id));vel?.sluit();}
    else {const metadata:FocusNotitie={id:document.id,title:document.title,url:document.url,reminderLabel:document.title.trim().slice(0,70)};bewaarStaat(account,hangHerinnering(staat,metadata));vel?.sluit();}
   }}>{heeftPostit?"Post-it verwijderen":"Briefje ophangen"}</button></span>}
  </fieldset></footer>;
 const status=<>{conflict&&<p role="alert" className="text-[13px]">Google Docs bevat een nieuwere versie. Je lokale concept staat nog in de velden. Kopieer het desgewenst eerst; kies daarna ‘Nieuwste versie’.</p>}{fout&&<p role="alert" className="text-[13px]">{fout}</p>}{melding&&<span className="sr-only" role="status">{melding}</span>}</>;
 const voet=vel?.actiesDoel?createPortal(acties,vel.actiesDoel):null;
 if(!document)return <><article className="atelier-mail gskin2-mailpapier focus-notitie-papier"><header><h3>{note.title}</h3></header><div className="atelier-content focus-notitie-body">{fout?<><p role="alert">{fout}</p><button type="button" className="btn-secondary rounded-full px-3 py-2" onClick={()=>zetPoging(p=>p+1)}>Opnieuw proberen</button></>:<p role="status">Memo openen…</p>}</div></article>{voet}</>;
 const programma=`root = NotitiePapier(${JSON.stringify(document.title)}, ${JSON.stringify(document.blocks)}, ${JSON.stringify(bevestigdOntwerp(document.designApplied)??"none")})`;
 return <><EditorContext.Provider value={{blokken,editing,disabled:bezig,wijzig,status}}><Renderer library={NotitieLibrary} response={programma} isStreaming={false}><Renderer.Content className="gskin2-document-opmaak focus-notitie-opmaak"/></Renderer></EditorContext.Provider>{voet}</>;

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
