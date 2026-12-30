"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {ChevronDown,ChevronRight,ClipboardList,RefreshCw,ShieldCheck} from "lucide-react";
import {useApp} from "./AppProvider";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import {groepeerOpdrachten,leesOpdrachtenWeergave,leesRegisterProbleem,opdrachtRegisterProbleem,type OpdrachtRegisterProbleem,opdrachtBewijs,opdrachtRol,opdrachtSoort,opdrachtStatus,opdrachtControleMomenten,opdrachtGateBewijs,onderzoekFase,geldigeOpdrachtReferentie,opdrachtKanAfsluiten,opdrachtAfsluitenBevestigd,type Opdracht} from "@/lib/opdrachten-register";
const datum=(n:number)=>new Date(n*1000).toLocaleString("nl-NL",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"});
export function HermesAssignments({reference}:{reference?:string}){
 const {desktop,account}=useApp();const owner=account?.email;
 const [state,setState]=useState<{owner:string;rows:Opdracht[];status:"loading"|"ready"|"unavailable"|"invalid";invalidCount?:number;reason?:OpdrachtRegisterProbleem|null}>({owner:"",rows:[],status:"loading"});
 const [selected,setSelected]=useState<string|null>(geldigeOpdrachtReferentie(reference)?reference:null),[refresh,setRefresh]=useState(0);
 const [afsluitMelding,zetAfsluitMelding]=useState<{reference:string;ok:boolean;text:string}|null>(null),[afsluitBezig,zetAfsluitBezig]=useState<string|null>(null);
 const [afsluitVraag,zetAfsluitVraag]=useState<{id:string;reference:string}|null>(null);
 const afsluitVerzoek=useRef<AbortController|null>(null);
 const [ontgrendelen,zetOntgrendelen]=useState(false);const ontgrendelVerzoek=useRef<AbortController|null>(null);
 useEffect(()=>{zetOntgrendelen(false);return()=>{ontgrendelVerzoek.current?.abort();ontgrendelVerzoek.current=null;};},[owner]);

 useEffect(()=>{zetAfsluitMelding(null);zetAfsluitBezig(null);zetAfsluitVraag(null);return()=>{afsluitVerzoek.current?.abort();afsluitVerzoek.current=null;};},[owner]);

 useEffect(()=>{setSelected(geldigeOpdrachtReferentie(reference)?reference:null);zetAfsluitVraag(null);},[owner,reference]);
 useEffect(()=>{
  if(!owner||!desktop)return;
  let alive=true,locked=true,c:AbortController|null=null;
  const clear=()=>{c?.abort();c=null;};
  const load=()=>{if(!alive||locked||document.visibilityState!=="visible"||c||ontgrendelVerzoek.current)return;const controller=new AbortController();c=controller;setState(s=>s.owner===owner&&s.status==="ready"?s:{owner,rows:[],status:"loading"});
   void fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"assignments",role:"",name:"",instruction:"",...(geldigeOpdrachtReferentie(reference)?{reference}:{})}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])}).then(async r=>{const data=r.ok?await r.json():null;const parsed=r.ok?leesOpdrachtenWeergave(data):null;if(alive&&!controller.signal.aborted&&!locked)setState({owner,rows:parsed?.rows??[],invalidCount:parsed?.invalidCount??0,reason:leesRegisterProbleem(data),status:parsed?"ready":r.ok&&data?.available!==false?"invalid":"unavailable"});}).catch(()=>{if(alive&&!controller.signal.aborted&&!locked)setState({owner,rows:[],status:"unavailable"});}).finally(()=>{if(c===controller)c=null;});
  };
  const lock=abonneerSchermLock(v=>{locked=v;if(v){clear();setState({owner,rows:[],status:"loading"});}else load();});
  const visibility=()=>{if(document.visibilityState==="visible")load();else{clear();setState({owner,rows:[],status:"loading"});}};
  document.addEventListener("visibilitychange",visibility);const timer=window.setInterval(load,20_000);
  return()=>{alive=false;clear();lock();window.clearInterval(timer);document.removeEventListener("visibilitychange",visibility);};
 },[owner,desktop,refresh,reference]);
 const current=state.owner===owner?state:{owner:"",rows:[],status:"loading" as const,invalidCount:0,reason:null};
 const groups=useMemo(()=>groepeerOpdrachten(current.rows),[current.rows]);const match=!!selected&&current.rows.some(r=>r.reference===selected);
 const selectedRef=useRef<HTMLDivElement>(null);useEffect(()=>{if(match&&reference)selectedRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[match,reference]);
 const afsluiten=async(r:Opdracht)=>{
  if(afsluitVraag?.id!==r.id||afsluitVraag.reference!==r.reference)return;
  zetAfsluitVraag(null);
  if(!owner||!desktop||afsluitVerzoek.current||!opdrachtKanAfsluiten(r)||state.owner!==owner||state.status!=="ready"||!state.rows.some(x=>x.id===r.id&&x.reference===r.reference&&opdrachtKanAfsluiten(x))){zetAfsluitMelding({reference:r.reference,ok:false,text:"De opdracht is intussen gewijzigd. De actuele status wordt opgehaald."});setRefresh(n=>n+1);return;}
  const c=new AbortController();afsluitVerzoek.current=c;zetAfsluitBezig(r.reference);zetAfsluitMelding(null);
  try{
   const response=await fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"cancel_assignment",status:"confirmed",reference:r.reference}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])});
   const data=await response.json().catch(()=>null);if(c.signal.aborted)return;
   if(!response.ok||!opdrachtAfsluitenBevestigd(data,r.reference)){zetAfsluitMelding({reference:r.reference,ok:false,text:response.status===409?"De opdracht kan niet veilig worden afgesloten of is intussen gewijzigd. De actuele status wordt opgehaald.":"Afsluiten niet bevestigd. Controleer de actuele status."});}
   else zetAfsluitMelding({reference:r.reference,ok:true,text:`Opdracht ${r.reference} is afgesloten.`});
  }catch{if(!c.signal.aborted)zetAfsluitMelding({reference:r.reference,ok:false,text:"Afsluiten niet bevestigd. Controleer de actuele status."});}
  finally{if(afsluitVerzoek.current===c){afsluitVerzoek.current=null;zetAfsluitBezig(null);setRefresh(n=>n+1);}}
 };
 const herstelToegang=async()=>{
  if(!owner||!desktop||state.owner!==owner||state.reason!=="key_locked_or_denied"||ontgrendelVerzoek.current)return;
  const c=new AbortController();ontgrendelVerzoek.current=c;zetOntgrendelen(true);
  try{
   const response=await fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"unlock_assignments",status:"confirmed"}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(60000)])});
   const data=response.ok?await response.json():null;if(c.signal.aborted)return;
   if(response.ok&&data?.available===true)setRefresh(n=>n+1);
   else setState({owner,rows:[],status:"unavailable",reason:leesRegisterProbleem(data)??"key_locked_or_denied"});
  }catch{if(!c.signal.aborted)setState({owner,rows:[],status:"unavailable",reason:"key_locked_or_denied"});}
  finally{if(ontgrendelVerzoek.current===c){ontgrendelVerzoek.current=null;zetOntgrendelen(false);}}
 };
 const row=(r:Opdracht)=>{
  const open=selected===r.reference;
  return <div key={r.id} ref={open?selectedRef:undefined} className={r.parent?"focus-opdracht-child":""}>
   <button type="button" className="focus-opdracht-row focus-ring" aria-expanded={open} onClick={()=>{zetAfsluitVraag(null);setSelected(open?null:r.reference);}}>
    <span className="focus-opdracht-ref">{open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}<strong>{r.reference}</strong></span>
    <span className="min-w-0"><strong className="block truncate">{r.instruction}</strong><small className="block text-[var(--muted)]">{opdrachtRol[r.role]} · {opdrachtSoort[r.kind]}</small></span>
    <span data-opdracht-status={r.status} className="focus-opdracht-status">{opdrachtStatus[r.status]}</span><time className="text-[var(--muted)]" dateTime={new Date(r.updated*1000).toISOString()}>{datum(r.updated)}</time>
   </button>
   {open&&<div className="focus-opdracht-detail"><p>{r.instruction}</p><dl><div><dt>Referentie</dt><dd>{r.reference}</dd></div><div><dt>Rol</dt><dd>{opdrachtRol[r.role]}</dd></div><div><dt>Herkomst</dt><dd>{r.origin==="native"?"Focus voor Mac":"Op afstand"}</dd></div><div><dt>Opdrachtsoort</dt><dd>{opdrachtSoort[r.kind]}</dd></div><div><dt>Status</dt><dd>{opdrachtStatus[r.status]}</dd></div><div><dt>Bevestiging</dt><dd>{opdrachtBewijs[r.evidence]}</dd></div><div><dt>Aangemaakt</dt><dd>{datum(r.created)}</dd></div><div><dt>Bijgewerkt</dt><dd>{datum(r.updated)}</dd></div></dl>{r.research_status&&<div className="mt-4 border-t border-[var(--line)] pt-3"><h3 className="mb-1 font-semibold">Onderzoeksvoortgang</h3>{r.research_status.progress&&<p className="!mb-1 text-[var(--muted)]">{onderzoekFase[r.research_status.progress.phase]} · {r.research_status.progress.batches} zoekrondes · {r.research_status.progress.inspected} van {r.research_status.progress.candidates} kandidaten bekeken · {datum(r.research_status.progress.updated)}</p>}{r.research_status.result_available&&<p className="!mb-1 text-[var(--muted)]">{r.research_status.result_partial?"Gedeeltelijk resultaat beschikbaar":"Onderzoeksresultaat beschikbaar"}{r.research_status.result_updated?" · "+datum(r.research_status.result_updated):""}</p>}</div>}{(opdrachtKanAfsluiten(r)||afsluitMelding?.reference===r.reference||afsluitVraag?.id===r.id)&&<div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">{opdrachtKanAfsluiten(r)&&afsluitVraag?.id!==r.id&&<button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!afsluitBezig||afsluitMelding?.reference===r.reference&&afsluitMelding.ok} onClick={()=>zetAfsluitVraag({id:r.id,reference:r.reference})}>{afsluitBezig===r.reference?"Afsluiten…":"Opdracht afsluiten"}</button>}{afsluitVraag?.id===r.id&&afsluitVraag.reference===r.reference&&<div role="group" aria-labelledby={`afsluit-vraag-${r.id}`} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();zetAfsluitVraag(null);}}} className="w-full rounded-xl border border-[var(--line)] p-3"><p id={`afsluit-vraag-${r.id}`} role="alert" className="mb-3 text-[13px]">Opdracht {r.reference} afsluiten? Er worden geen documenten verwijderd.</p><div className="flex flex-wrap gap-2"><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" onClick={()=>zetAfsluitVraag(null)} autoFocus>Annuleren</button><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!afsluitBezig||!opdrachtKanAfsluiten(r)} onClick={()=>void afsluiten(r)}>Afsluiten</button></div></div>}{afsluitMelding?.reference===r.reference&&<span role="status" className="text-[13px] text-[var(--muted)]">{afsluitMelding.text}</span>}</div>}{opdrachtControleMomenten(r).length>0&&<div className="mt-4 border-t border-[var(--line)] pt-3"><h3 className="mb-2 font-semibold">Controlemomenten</h3>{opdrachtControleMomenten(r).map(g=><div key={g.stage} className="mb-2"><strong className="font-medium">{g.label}</strong><div className="text-[var(--muted)]">{g.bevestigd?`${opdrachtGateBewijs[g.bevestigd.evidence]} · ${datum(g.bevestigd.tijd)}`:"Nog niet bevestigd"}</div>{g.bevestigd&&<div className="text-[12px] text-[var(--muted)]">{g.bevestigd.members.length>0&&<span>Rollen: {g.bevestigd.members.map(m=>opdrachtRol[m]).join(", ")}. </span>}{g.bevestigd.packages.length>0&&<span>Werkpakketten: {g.bevestigd.packages.join(", ")}</span>}</div>}</div>)}</div>}</div>}
  </div>;
 };
 return <section className="focus-settings-stack"><div className="focus-settings-card focus-settings-cardpad"><header className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><ClipboardList size={25} strokeWidth={1.6}/><div><h2 className="text-[19px] font-semibold">Opdrachtenregister</h2><p className="text-[12px] text-[var(--muted)]">Hoofdopdrachten en werkpakketten van Sam en haar team.</p></div></div><span className="flex items-center gap-2 text-[12px] text-[var(--muted)]"><ShieldCheck size={15}/> Lokaal bewaard <button type="button" title="Vernieuwen" aria-label="Opdrachten vernieuwen" className="focus-ring rounded-full p-2" onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={15}/></button></span></header>
 {current.status==="loading"?<p role="status" className="py-5 text-[var(--muted)]">Opdrachten laden…</p>:current.status==="unavailable"?<div className="py-5 text-[var(--muted)]"><p role="status">{current.reason?opdrachtRegisterProbleem[current.reason]:"Het lokale opdrachtenregister is niet beschikbaar. Ontgrendel Focus en probeer opnieuw."}</p>{current.reason==="key_locked_or_denied"&&<><p className="mt-2 text-[12px]">Sta zo nodig zelf de bestaande registersleutel toe in de macOS-sleutelhanger. Er wordt geen sleutel vervangen of uitgelezen naar Focus.</p><button type="button" className="glass-chip focus-ring mt-3 rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={ontgrendelen} onClick={()=>void herstelToegang()}>{ontgrendelen?"Wachten op toestemming…":"Toegang herstellen"}</button></>}</div>:current.status==="invalid"?<p role="status" className="py-5 text-[var(--muted)]">Het opdrachtenregister antwoordde, maar de gegevens konden niet veilig worden weergegeven. Vernieuw de lijst.</p>:<>{typeof current.invalidCount==="number"&&current.invalidCount>0&&<p role="status" className="mb-3 text-[var(--muted)]">{current.invalidCount} registratieregels konden niet veilig worden weergegeven; alleen bevestigde regels staan hieronder.</p>}{selected&&!match&&<p role="status" className="mb-3 text-[var(--muted)]">{current.invalidCount? `Referentie ${selected} kon niet worden bevestigd in deze weergave.`:`Referentie ${selected} is niet gevonden in het bewaarde opdrachtenregister.`}</p>}{current.rows.length===0?<p className="py-5 text-[var(--muted)]">{current.invalidCount?"Geen veilig leesbare opdrachten in deze selectie.":"Nog geen geregistreerde opdrachten."}</p>:<><div className="focus-opdracht-head"><span>Referentie</span><span>Opdracht / werkpakket</span><span>Status</span><span>Bijgewerkt</span></div>{groups.groepen.map(g=><div key={g.root.id} className="focus-opdracht-groep">{row(g.root)}{g.children.map(row)}</div>)}{groups.los.length>0&&<div className="mt-4"><p className="text-[12px] text-[var(--muted)]">Werkpakketten waarvan de hoofdopdracht buiten deze selectie valt</p>{groups.los.map(row)}</div>}</>}</>}
 </div></section>;
}
