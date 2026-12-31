"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {ChevronDown,ChevronRight,RefreshCw,ShieldCheck,Search,Check,X,Clock,Minus} from "lucide-react";
import {useApp} from "./AppProvider";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import {groepeerOpdrachten,leesOpdrachtenWeergave,leesRegisterProbleem,opdrachtRegisterProbleem,type OpdrachtRegisterProbleem,opdrachtBewijs,opdrachtRol,opdrachtSoort,opdrachtStatus,opdrachtControleMomenten,opdrachtGateBewijs,onderzoekFase,geldigeOpdrachtReferentie,opdrachtKanAfsluiten,opdrachtAfsluitenBevestigd,opdrachtKanMemoMaken,opdrachtMemoVoorbereid,opdrachtKanOpnieuwAanbieden,opdrachtOpnieuwBevestigd,opdrachtAgentNaam,opdrachtAfgerond,korteOpdrachtReferentie,opdrachtZoekMatch,opdrachtStatusLabel,geldigeTeamVoortzetting,type Opdracht} from "@/lib/opdrachten-register";
import {phonicPost} from "@/lib/phonic-live";
import {speelSamOnderzoeksresultaat} from "@/lib/sam-melding";
const datum=(n:number)=>new Date(n*1000).toLocaleString("nl-NL",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"});
const korteDatum=(n:number)=>new Date(n*1000).toLocaleDateString("nl-NL",{day:"numeric",month:"short",timeZone:"Europe/Amsterdam"});
export function HermesAssignments({reference}:{reference?:string}){
 const {desktop,account}=useApp();const owner=account?.email;
 const [state,setState]=useState<{owner:string;rows:Opdracht[];status:"loading"|"ready"|"unavailable"|"invalid";invalidCount?:number;reason?:OpdrachtRegisterProbleem|null}>({owner:"",rows:[],status:"loading"});
 const [selected,setSelected]=useState<string|null>(geldigeOpdrachtReferentie(reference)?reference:null),[refresh,setRefresh]=useState(0);
 const [openRoots,setOpenRoots]=useState<Set<string>>(()=>new Set(geldigeOpdrachtReferentie(reference)?[reference.split(".")[0]]:[]));
 const [zoek,zetZoek]=useState(""),[filter,zetFilter]=useState<"all"|"open"|"done">("all");
 const [afsluitMelding,zetAfsluitMelding]=useState<{reference:string;ok:boolean;text:string}|null>(null),[afsluitBezig,zetAfsluitBezig]=useState<string|null>(null);
 const [afsluitVraag,zetAfsluitVraag]=useState<{id:string;reference:string}|null>(null);
 const afsluitVerzoek=useRef<AbortController|null>(null);
 const [memoVraag,zetMemoVraag]=useState<{id:string;reference:string}|null>(null);
 const [memoBezig,zetMemoBezig]=useState<string|null>(null),[memoMelding,zetMemoMelding]=useState<{reference:string;text:string}|null>(null);
 const memoVerzoek=useRef<AbortController|null>(null);
 const [retryBezig,zetRetryBezig]=useState<string|null>(null),[retryMelding,zetRetryMelding]=useState<{reference:string;text:string}|null>(null);
 const retryVerzoek=useRef<AbortController|null>(null);
 useEffect(()=>{zetRetryBezig(null);zetRetryMelding(null);return()=>{retryVerzoek.current?.abort();retryVerzoek.current=null;};},[owner]);
 useEffect(()=>{zetMemoVraag(null);zetMemoBezig(null);zetMemoMelding(null);return()=>{memoVerzoek.current?.abort();memoVerzoek.current=null;};},[owner]);
 const [ontgrendelen,zetOntgrendelen]=useState(false);const ontgrendelVerzoek=useRef<AbortController|null>(null);
 useEffect(()=>{zetOntgrendelen(false);return()=>{ontgrendelVerzoek.current?.abort();ontgrendelVerzoek.current=null;};},[owner]);

 useEffect(()=>{zetAfsluitMelding(null);zetAfsluitBezig(null);zetAfsluitVraag(null);return()=>{afsluitVerzoek.current?.abort();afsluitVerzoek.current=null;};},[owner]);

 useEffect(()=>{setSelected(geldigeOpdrachtReferentie(reference)?reference:null);setOpenRoots(new Set(geldigeOpdrachtReferentie(reference)?[reference.split(".")[0]]:[]));zetZoek("");zetFilter("all");zetAfsluitVraag(null);zetMemoVraag(null);},[owner,reference]);
 useEffect(()=>{
  if(!owner||!desktop)return;
  let alive=true,locked=true,c:AbortController|null=null;
  const clear=()=>{c?.abort();c=null;};
  const load=()=>{if(!alive||locked||document.visibilityState!=="visible"||c||ontgrendelVerzoek.current)return;const controller=new AbortController();c=controller;setState(s=>s.owner===owner&&s.status==="ready"?s:{owner,rows:[],status:"loading"});
   void fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"assignments",role:"",name:"",instruction:"",...(geldigeOpdrachtReferentie(reference)?{reference}:{})}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])}).then(async r=>{const data=r.ok?await r.json():null;const parsed=r.ok?leesOpdrachtenWeergave(data):null;if(alive&&!controller.signal.aborted&&!locked)setState({owner,rows:parsed?.rows??[],invalidCount:parsed?.invalidCount??0,reason:leesRegisterProbleem(data),status:parsed?"ready":r.ok&&data?.available!==false?"invalid":"unavailable"});}).catch(()=>{if(alive&&!controller.signal.aborted&&!locked)setState({owner,rows:[],status:"unavailable"});}).finally(()=>{if(c===controller)c=null;});
  };
  const lock=abonneerSchermLock(v=>{locked=v;if(v){clear();memoVerzoek.current?.abort();retryVerzoek.current?.abort();zetRetryMelding(null);zetMemoVraag(null);setState({owner,rows:[],status:"loading"});}else load();});
  const visibility=()=>{if(document.visibilityState==="visible")load();else{clear();memoVerzoek.current?.abort();retryVerzoek.current?.abort();zetRetryMelding(null);zetMemoVraag(null);setState({owner,rows:[],status:"loading"});}};
  document.addEventListener("visibilitychange",visibility);const timer=window.setInterval(load,20_000);
  return()=>{alive=false;clear();lock();window.clearInterval(timer);document.removeEventListener("visibilitychange",visibility);};
 },[owner,desktop,refresh,reference]);
 const current=state.owner===owner?state:{owner:"",rows:[],status:"loading" as const,invalidCount:0,reason:null};
 const groups=useMemo(()=>groepeerOpdrachten(current.rows),[current.rows]);const match=!!selected&&current.rows.some(r=>r.reference===selected);
 const zichtbaar=(r:Opdracht)=>filter==="all"||(filter==="done"?opdrachtAfgerond(r):!opdrachtAfgerond(r));
 const zichtbareGroepen=groups.groepen.filter(g=>zichtbaar(g.root)&&(!zoek.trim()||[g.root,...g.children].some(r=>opdrachtZoekMatch(r,zoek))));
 const losse=groups.los.filter(r=>zichtbaar(r)&&opdrachtZoekMatch(r,zoek));
 const wijzigZoek=(v:string)=>{zetZoek(v);if(v.trim())setOpenRoots(old=>new Set([...old,...groups.groepen.filter(g=>g.children.some(c=>opdrachtZoekMatch(c,v))).map(g=>g.root.reference)]));};
 const selectedRef=useRef<HTMLDivElement>(null);useEffect(()=>{if(match&&reference)selectedRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[match,reference]);
 const afsluiten=async(r:Opdracht)=>{
  if(afsluitVraag?.id!==r.id||afsluitVraag.reference!==r.reference)return;
  zetAfsluitVraag(null);
  if(!owner||!desktop||afsluitVerzoek.current||memoVerzoek.current||retryVerzoek.current||!opdrachtKanAfsluiten(r)||state.owner!==owner||state.status!=="ready"||!state.rows.some(x=>x.id===r.id&&x.reference===r.reference&&opdrachtKanAfsluiten(x))){zetAfsluitMelding({reference:r.reference,ok:false,text:"De opdracht is intussen gewijzigd. De actuele status wordt opgehaald."});setRefresh(n=>n+1);return;}
  const c=new AbortController();afsluitVerzoek.current=c;zetAfsluitBezig(r.reference);zetAfsluitMelding(null);
  try{
   const response=await fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"cancel_assignment",status:"confirmed",reference:r.reference}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])});
   const data=await response.json().catch(()=>null);if(c.signal.aborted)return;
   if(!response.ok||!opdrachtAfsluitenBevestigd(data,r.reference)){zetAfsluitMelding({reference:r.reference,ok:false,text:response.status===409?"De opdracht kan niet veilig worden afgesloten of is intussen gewijzigd. De actuele status wordt opgehaald.":"Afsluiten niet bevestigd. Controleer de actuele status."});}
   else zetAfsluitMelding({reference:r.reference,ok:true,text:`Opdracht ${r.reference} is afgesloten.`});
  }catch{if(!c.signal.aborted)zetAfsluitMelding({reference:r.reference,ok:false,text:"Afsluiten niet bevestigd. Controleer de actuele status."});}
  finally{if(afsluitVerzoek.current===c){afsluitVerzoek.current=null;zetAfsluitBezig(null);setRefresh(n=>n+1);}}
 };
 const maakMemo=async(r:Opdracht)=>{
  if(memoVraag?.id!==r.id||memoVraag.reference!==r.reference)return;
  zetMemoVraag(null);
  if(!owner||!desktop||memoVerzoek.current||afsluitVerzoek.current||retryVerzoek.current||state.owner!==owner||state.status!=="ready"||!state.rows.some(x=>x.id===r.id&&x.reference===r.reference&&opdrachtKanMemoMaken(x))){zetMemoMelding({reference:r.reference,text:"De voorbereide memo is niet meer bevestigd. Vernieuw de status."});setRefresh(n=>n+1);return;}
  const c=new AbortController();memoVerzoek.current=c;zetMemoBezig(r.reference);zetMemoMelding(null);
  let voorbereid=false;
  try{
   const response=await fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"prepare_product",status:"confirmed",reference:r.reference}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])});
   const data=await response.json().catch(()=>null);if(c.signal.aborted)return;
   const product=response.ok?opdrachtMemoVoorbereid(data,r.id):null;
   if(!product){zetMemoMelding({reference:r.reference,text:"Geen actuele voorbereide memo bevestigd. Vernieuw de opdrachtstatus."});return;}
   voorbereid=true;
   const out=await phonicPost("notes",{account:owner,id:product.noteToken},AbortSignal.any([c.signal,AbortSignal.timeout(95000)]));
   if(c.signal.aborted)return;
   if(out?.status==="opgeslagen"){
    if(out.reminder?.account===owner&&typeof out.reminder.receiptId==="string")window.dispatchEvent(new CustomEvent("gskin:focus-note-saved",{detail:out.reminder}));
    const volledig=out.reminderDispatched===true&&out.qualityPending!==true;
    const tekst=out.qualityPending===true?"De memo is opgeslagen, maar de eindcontrole is nog niet rond.":volledig?(product.partial?"De bevestigde deelbevindingen zijn als voorlopige memo opgeslagen en het briefje is klaargezet.":"De memo is opgeslagen en het briefje is klaargezet."):out.reminderPending===true?"De memo is opgeslagen. Het briefje staat klaar zodra Focus het kan tonen.":"De memo is opgeslagen, maar het briefje kon niet worden bevestigd.";
    zetMemoMelding({reference:r.reference,text:tekst});
    if(volledig)speelSamOnderzoeksresultaat(owner,{id:`memo-register:${r.id}`,bron:"onderzoek",tekst,assignmentId:product.assignmentId});
   }else zetMemoMelding({reference:r.reference,text:out?.status==="niet_opgeslagen"&&typeof out.reden==="string"&&out.reden.length<=200?out.reden:"Opslaan niet bevestigd. Controleer het bestaande document en de actuele opdrachtstatus voordat je opnieuw opslaat."});
  }catch{if(!c.signal.aborted)zetMemoMelding({reference:r.reference,text:voorbereid?"Opslaan niet bevestigd. Controleer het bestaande document voordat je opnieuw opslaat.":"Voorbereiding niet bevestigd. Vernieuw de status."});}
  finally{if(memoVerzoek.current===c){memoVerzoek.current=null;zetMemoBezig(null);setRefresh(n=>n+1);}}
 };
 const opnieuwAanbieden=async(r:Opdracht)=>{
  if(!owner||!desktop||retryVerzoek.current||memoVerzoek.current||afsluitVerzoek.current||state.owner!==owner||state.status!=="ready"||!state.rows.some(x=>x.id===r.id&&x.reference===r.reference&&opdrachtKanOpnieuwAanbieden(x)))return;
  zetMemoVraag(null);zetAfsluitVraag(null);
  const c=new AbortController();retryVerzoek.current=c;zetRetryBezig(r.reference);zetRetryMelding(null);
  try{
   const response=await fetch("/native/office",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,action:"retry_assignment",status:"confirmed",reference:r.reference}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])});
   const data=await response.json().catch(()=>null);if(c.signal.aborted)return;
   const bevestigd=response.ok&&opdrachtOpnieuwBevestigd(data,r.reference);
   zetRetryMelding({reference:r.reference,text:bevestigd?`Opdracht ${r.reference} is opnieuw gestart.`:response.status===409?"De opdracht kan nu niet veilig opnieuw worden aangeboden of is intussen gewijzigd.":"Opnieuw aanbieden niet bevestigd. Controleer de actuele status."});
  }catch{if(!c.signal.aborted)zetRetryMelding({reference:r.reference,text:"Opnieuw aanbieden niet bevestigd. Controleer de actuele status."});}
  finally{if(retryVerzoek.current===c){retryVerzoek.current=null;zetRetryBezig(null);if(!c.signal.aborted){setState({owner,rows:[],status:"loading"});setRefresh(n=>n+1);}}}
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
 const row=(r:Opdracht,children?:Opdracht[])=>{
  const root=r.parent===null,open=root?openRoots.has(r.reference):selected===r.reference;
  const gepland=geldigeTeamVoortzetting(r);
  const StatusIcon=r.status==="confirmed"?Check:r.status==="failed"?X:r.status==="cancelled"?Minus:Clock;
  const toggle=()=>{zetAfsluitVraag(null);zetMemoVraag(null);if(root){setOpenRoots(old=>{const next=new Set(old);if(open)next.delete(r.reference);else next.add(r.reference);return next;});setSelected(open?null:r.reference);}else setSelected(open?null:r.reference);};
  return <div key={r.id} ref={selected===r.reference?selectedRef:undefined} className={root?"focus-opdracht-groep":"focus-opdracht-child"}>
   <button type="button" className="focus-opdracht-row focus-ring" aria-expanded={open} aria-label={`${r.reference} ${opdrachtAgentNaam(r)} ${r.instruction} ${opdrachtStatusLabel(r)}`} onClick={toggle}>
    <span className="focus-opdracht-ref">{open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}<strong title={r.reference}>{root?"#":""}{korteOpdrachtReferentie(r)}</strong></span>
    <span className="focus-opdracht-titel">{!root&&<><span className="focus-opdracht-agent-avatar" aria-hidden>{opdrachtAgentNaam(r).slice(0,1)}</span><strong>{opdrachtAgentNaam(r)}</strong></>}<span className="focus-opdracht-instructie">{r.instruction}</span></span>
    <span data-opdracht-status={gepland?"planned":r.status} className="focus-opdracht-status"><StatusIcon size={13} aria-hidden/>{opdrachtStatusLabel(r)}</span>{gepland&&r.continuationDue&&<small className="focus-opdracht-vervolg" title={datum(r.continuationDue)}>Vervolg {datum(r.continuationDue)}</small>}<time title={datum(r.updated)} dateTime={new Date(r.updated*1000).toISOString()}>{korteDatum(r.updated)}</time>
   </button>
   {open&&root&&<div className="focus-opdracht-werkpakketten"><div className="focus-opdracht-meta"><span>{r.reference} · Werkpakketten</span><span>{children?.length? `${children.filter(c=>c.status==="confirmed"&&c.historical_attempt!==true).length} van ${children.filter(c=>c.historical_attempt!==true).length} geslaagd`:"Geen werkpakketten geregistreerd"}</span></div>{!!children?.length&&<div className="focus-opdracht-werk">{children.map(c=>row(c))}</div>}</div>}
   {open&&<div className="focus-opdracht-detail"><details className="focus-opdracht-extra"><summary>Opdrachtdetails</summary><p>{r.instruction}</p><dl><div><dt>Referentie</dt><dd>{r.reference}</dd></div><div><dt>Rol</dt><dd>{opdrachtRol[r.role]}</dd></div><div><dt>Herkomst</dt><dd>{r.origin==="native"?"Focus voor Mac":"Op afstand"}</dd></div><div><dt>Opdrachtsoort</dt><dd>{opdrachtSoort[r.kind]}</dd></div><div><dt>Status</dt><dd>{opdrachtStatusLabel(r)}{gepland&&r.continuationDue&&<span> · Vervolg {datum(r.continuationDue)}</span>}</dd></div><div><dt>Bevestiging</dt><dd>{opdrachtBewijs[r.evidence]}</dd></div><div><dt>Aangemaakt</dt><dd>{datum(r.created)}</dd></div><div><dt>Bijgewerkt</dt><dd>{datum(r.updated)}</dd></div></dl></details>{r.research_status&&<div className="mt-4 border-t border-[var(--line)] pt-3"><h3 className="mb-1 font-semibold">Onderzoeksvoortgang</h3>{r.research_status.progress&&<p className="!mb-1 text-[var(--muted)]">{onderzoekFase[r.research_status.progress.phase]} · {r.research_status.progress.batches} zoekrondes · {r.research_status.progress.inspected} van {r.research_status.progress.candidates} kandidaten bekeken · {datum(r.research_status.progress.updated)}</p>}{r.research_status.result_available&&<p className="!mb-1 text-[var(--muted)]">{r.research_status.result_partial?"Gedeeltelijk resultaat beschikbaar":"Onderzoeksresultaat beschikbaar"}{r.research_status.result_updated?" · "+datum(r.research_status.result_updated):""}</p>}</div>}{(opdrachtKanAfsluiten(r)||afsluitMelding?.reference===r.reference||afsluitVraag?.id===r.id)&&<div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">{opdrachtKanAfsluiten(r)&&afsluitVraag?.id!==r.id&&<button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!retryBezig||!!memoBezig||!!afsluitBezig||afsluitMelding?.reference===r.reference&&afsluitMelding.ok} onClick={()=>{zetMemoVraag(null);zetAfsluitVraag({id:r.id,reference:r.reference});}}>{afsluitBezig===r.reference?"Afsluiten…":"Opdracht afsluiten"}</button>}{afsluitVraag?.id===r.id&&afsluitVraag.reference===r.reference&&<div role="group" aria-labelledby={`afsluit-vraag-${r.id}`} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();zetAfsluitVraag(null);}}} className="w-full rounded-xl border border-[var(--line)] p-3"><p id={`afsluit-vraag-${r.id}`} role="alert" className="mb-3 text-[13px]">Opdracht {r.reference} afsluiten? Er worden geen documenten verwijderd.</p><div className="flex flex-wrap gap-2"><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" onClick={()=>zetAfsluitVraag(null)} autoFocus>Annuleren</button><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!retryBezig||!!memoBezig||!!afsluitBezig||!opdrachtKanAfsluiten(r)} onClick={()=>void afsluiten(r)}>Afsluiten</button></div></div>}{afsluitMelding?.reference===r.reference&&<span role="status" className="text-[13px] text-[var(--muted)]">{afsluitMelding.text}</span>}</div> }{(opdrachtKanMemoMaken(r)||memoMelding?.reference===r.reference||memoBezig===r.reference||memoVraag?.id===r.id)&&<div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">{opdrachtKanMemoMaken(r)&&memoVraag?.id!==r.id&&<button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!retryBezig||!!memoBezig||!!afsluitBezig} onClick={()=>{zetAfsluitVraag(null);zetMemoVraag({id:r.id,reference:r.reference});}}>{memoBezig===r.reference?"Memo maken…":"Opdracht voltooien"}</button>}{memoVraag?.id===r.id&&memoVraag.reference===r.reference&&<div role="group" aria-labelledby={`memo-vraag-${r.id}`} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();zetMemoVraag(null);}}} className="w-full rounded-xl border border-[var(--line)] p-3"><p id={`memo-vraag-${r.id}`} role="alert" className="mb-3 text-[13px]">Maak voor opdracht {r.reference} een memo met briefje van de bevestigde bevindingen? Een eventueel onvolledig resultaat wordt duidelijk vermeld.</p><div className="flex flex-wrap gap-2"><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" onClick={()=>zetMemoVraag(null)} autoFocus>Annuleren</button><button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!retryBezig||!!memoBezig||!!afsluitBezig||!opdrachtKanMemoMaken(r)} onClick={()=>void maakMemo(r)}>Memo maken</button></div></div>}{memoMelding?.reference===r.reference&&<span role="status" className="text-[13px] text-[var(--muted)]">{memoMelding.text}</span>}</div>}{(opdrachtKanOpnieuwAanbieden(r)||retryMelding?.reference===r.reference||retryBezig===r.reference)&&<div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">{opdrachtKanOpnieuwAanbieden(r)&&<button type="button" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={!!retryBezig||!!memoBezig||!!afsluitBezig} onClick={()=>void opnieuwAanbieden(r)}>{retryBezig===r.reference?"Opnieuw aanbieden…":"Opdracht opnieuw aanbieden"}</button>}{retryMelding?.reference===r.reference&&<span role="status" className="text-[13px] text-[var(--muted)]">{retryMelding.text}</span>}</div>}{opdrachtControleMomenten(r).length>0&&<div className="mt-4 border-t border-[var(--line)] pt-3"><h3 className="mb-2 font-semibold">Controlemomenten</h3>{opdrachtControleMomenten(r).map(g=><div key={g.stage} className="mb-2"><strong className="font-medium">{g.label}</strong><div className="text-[var(--muted)]">{g.bevestigd?`${opdrachtGateBewijs[g.bevestigd.evidence]} · ${datum(g.bevestigd.tijd)}`:"Nog niet bevestigd"}</div>{g.bevestigd&&<div className="text-[12px] text-[var(--muted)]">{g.bevestigd.members.length>0&&<span>Rollen: {g.bevestigd.members.map(m=>opdrachtRol[m]).join(", ")}. </span>}{g.bevestigd.packages.length>0&&<span>Werkpakketten: {g.bevestigd.packages.join(", ")}</span>}</div>}</div>)}</div>}</div>}
  </div>;
 };
 return <section className="focus-settings-stack focus-opdracht-register"><header className="focus-opdracht-toolbar"><p>Bekijk de uitkomst per hoofdopdracht. Klap open voor de werkpakketten van je team.</p><span><ShieldCheck size={15}/> Lokaal bewaard <button type="button" title="Vernieuwen" aria-label="Opdrachten vernieuwen" className="focus-ring" onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={15}/></button></span></header>
 <div className="focus-opdracht-zoekbalk"><label className="focus-opdracht-zoek"><Search size={16} aria-hidden/><input type="search" aria-label="Zoek opdrachten" placeholder="Zoek op opdracht, nummer, agent…" value={zoek} onChange={e=>wijzigZoek(e.target.value)}/></label><div className="focus-opdracht-filters" role="group" aria-label="Filter opdrachten">{(["all","open","done"] as const).map(f=><button key={f} type="button" aria-pressed={filter===f} onClick={()=>zetFilter(f)}>{f==="all"?"Alles":f==="open"?"Open":"Afgerond"}</button>)}</div></div>
 {current.status==="loading"?<p role="status" className="py-5 text-[var(--muted)]">Opdrachten laden…</p>:current.status==="unavailable"?<div className="py-5 text-[var(--muted)]"><p role="status">{current.reason?opdrachtRegisterProbleem[current.reason]:"Het lokale opdrachtenregister is niet beschikbaar. Ontgrendel Focus en probeer opnieuw."}</p>{current.reason==="key_locked_or_denied"&&<><p className="mt-2 text-[12px]">Sta zo nodig zelf de bestaande registersleutel toe in de macOS-sleutelhanger. Er wordt geen sleutel vervangen of uitgelezen naar Focus.</p><button type="button" className="glass-chip focus-ring mt-3 rounded-full px-3.5 py-2 text-[13px] font-medium" disabled={ontgrendelen} onClick={()=>void herstelToegang()}>{ontgrendelen?"Wachten op toestemming…":"Toegang herstellen"}</button></>}</div>:current.status==="invalid"?<p role="status" className="py-5 text-[var(--muted)]">Het opdrachtenregister antwoordde, maar de gegevens konden niet veilig worden weergegeven. Vernieuw de lijst.</p>:<>{typeof current.invalidCount==="number"&&current.invalidCount>0&&<p role="status" className="mb-3 text-[var(--muted)]">{current.invalidCount} registratieregels konden niet veilig worden weergegeven; alleen bevestigde regels staan hieronder.</p>}{selected&&!match&&<p role="status" className="mb-3 text-[var(--muted)]">{current.invalidCount? `Referentie ${selected} kon niet worden bevestigd in deze weergave.`:`Referentie ${selected} is niet gevonden in het bewaarde opdrachtenregister.`}</p>}{current.rows.length===0?<p className="py-5 text-[var(--muted)]">{current.invalidCount?"Geen veilig leesbare opdrachten in deze selectie.":"Nog geen geregistreerde opdrachten."}</p>:<><div className="focus-opdracht-lijstkop"><span>Hoofdopdrachten</span><span>{zichtbareGroepen.length} {zichtbareGroepen.length===1?"opdracht":"opdrachten"}</span></div>{zichtbareGroepen.length>0&&<div className="focus-opdracht-lijst">{zichtbareGroepen.map(g=>row(g.root,g.children))}</div>}{losse.length>0&&<div><p className="text-[12px] text-[var(--muted)]">Werkpakketten waarvan de hoofdopdracht buiten deze selectie valt</p><div className="focus-opdracht-lijst">{losse.map(r=>row(r))}</div></div>}{zichtbareGroepen.length===0&&losse.length===0&&<p role="status" className="focus-opdracht-leeg">Geen opdrachten gevonden.</p>}</>}</>}
 </section>;
}
