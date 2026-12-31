"use client";
import {useEffect,useRef,useState,lazy,Suspense} from "react";
import {createPortal} from "react-dom";
import {Users} from "lucide-react";
import {useApp} from "./AppProvider";
import {usePhonicState} from "@/lib/phonic-live";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
import {useOfficeTeamStatus} from "./OfficeTeamStatus";
import type {OfficePerson} from "./HermesOffice";
import {officeAgentStatus,officeBron,officeOpdracht,officeReview,officeTijd} from "@/lib/office-presentatie";
const Scene=lazy(()=>import("./HermesOfficeScene"));
const rollen:Record<OfficePerson["role"],string>={sam:"Teamleider",mail:"Mail",betalingen:"Betalingen",route:"Verkeer",nieuws:"Nieuws",onderzoek:"Onderzoek",ontwerp:"Ontwerp",schrijven:"Schrijver",kwaliteit:"Kwaliteitscontrole"};
export function AgentTeamPopup(){
 const {desktop,account}=useApp();const owner=account?.email;const phonic=usePhonicState();
 const [open,setOpen]=useState(false),[plaats,setPlaats]=useState<{top:number;right:number;width:number;pijl:number;maxHeight:number}|null>(null);
 const knop=useRef<HTMLButtonElement>(null),paneel=useRef<HTMLDivElement>(null);
 const {data,error}=useOfficeTeamStatus(owner,!!desktop&&open);
 useEffect(()=>{setOpen(false);setPlaats(null);},[owner,desktop]);
 useEffect(()=>{
  if(!open)return;
  const bereken=()=>{const el=knop.current;if(!el)return;const k=el.getBoundingClientRect(),hero=el.closest(".atelier-hero"),row=el.closest("[data-topbar-rij]");const viewport=document.documentElement.clientWidth;
   const kant=hero?hero.getBoundingClientRect().right-(parseFloat(getComputedStyle(hero).paddingRight)||0):row?.getBoundingClientRect().right??k.right;
   const right=Math.max(12,Math.round(viewport-kant)),width=Math.min(Math.round(viewport*.5),viewport-right-20),top=Math.round(k.bottom+15);
   setPlaats({top,right,width,pijl:Math.max(20,Math.min(width-20,Math.round(k.left+k.width/2-(viewport-right-width)))),maxHeight:Math.max(100,window.innerHeight-top-24)});};
  bereken();window.addEventListener("resize",bereken);window.addEventListener("scroll",bereken,{passive:true});
  const sluit=()=>setOpen(false),key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();sluit();knop.current?.focus();}},zicht=()=>{if(document.visibilityState!=="visible")sluit();};
  const lock=abonneerSchermLock(v=>{if(v)sluit();});
  document.addEventListener("keydown",key);document.addEventListener("visibilitychange",zicht);
  return()=>{lock();window.removeEventListener("resize",bereken);window.removeEventListener("scroll",bereken);document.removeEventListener("keydown",key);document.removeEventListener("visibilitychange",zicht);};
 },[open]);
 if(!desktop||!owner)return null;
 const people:OfficePerson[]=[{role:"sam",name:"Sam",working:!!data?.sam||phonic.state==="thinking"||phonic.state==="speaking",pending:data?.sam_pending,last_assignment:data?.sam_last_assignment,registered_assignment:data?.sam_registered_assignment},...(data?.profiles??[])];
 const laatste=data?.profiles.reduce((n,p)=>Math.max(n,p.review?.tijd??0),0);
 return <><button type="button" data-agent-center-knop ref={knop} className="focus-ring relative grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--ink)] hover:bg-black/[0.06]" title="Agents" aria-label="Agents" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><Users size={18} strokeWidth={1.7} aria-hidden="true"/></button>
 {open&&plaats&&createPortal(<><button type="button" aria-label="Agents sluiten" className="fixed inset-0 z-40 !cursor-default" onClick={()=>{setOpen(false);knop.current?.focus();}}/><div ref={paneel} role="dialog" aria-label="Agents" className="glas-paneel atelier-notificaties fixed z-50 rounded-3xl p-2" style={{top:plaats.top,right:plaats.right,width:plaats.width,maxHeight:plaats.maxHeight}}><span className="glas-paneel-pijl" style={{left:plaats.pijl}} aria-hidden="true"/><div className="overflow-y-auto overscroll-contain px-3 py-3" style={{maxHeight:Math.max(80,plaats.maxHeight-16)}}>
 <header className="mb-3 flex items-center justify-between gap-3"><h2 className="text-[19px] font-semibold">Agents</h2><span className="text-[12px] text-[var(--muted)]">{data?people.filter(p=>p.working).length+" actief · lokaal verbonden":error||"Kantoorstatus ophalen…"}</span></header>
 {data?<Suspense fallback={<p className="py-5 text-sm">Kantoor laden…</p>}><Scene people={people} compact/></Suspense>:<p className="py-5 text-sm text-[var(--muted)]">{error||"Lokaal team laden…"}</p>}
 {data&&<div className="mt-4"><div className="grid grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 pb-2 text-[10px] uppercase tracking-[.08em] text-[var(--muted)]"><span>Agent</span><span>Status &amp; bron</span><span>Laatste opdracht</span><span>Laatste controle</span></div>{people.map(p=>{
 const opdracht=officeOpdracht(p,data.pending_available,data.register_available),controle=p.role==="sam"?{label:"Teamcontrole",detail:officeTijd(laatste)||"Nog geen controle"}:officeReview(p);
 return <div key={p.role} className="grid grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-2 border-t border-[var(--line)] py-2.5 text-[13px]"><div className="min-w-0"><strong className="block truncate">{p.name}</strong><small className="block text-[var(--muted)]">{rollen[p.role]}</small></div><div className="min-w-0"><span className="flex items-center gap-1.5"><i className={p.working?"h-2 w-2 shrink-0 rounded-full bg-emerald-500":"h-2 w-2 shrink-0 rounded-full bg-[var(--muted)]"}/>{officeAgentStatus(p,"Actief")}</span><small className="block text-[var(--muted)]">{p.role==="sam"?"Lokaal verbonden":"Ingericht"}</small>{officeBron(p,true).map(line=><small key={line} className="block text-[var(--muted)]">{line}</small>)}</div><div className="min-w-0"><strong className="font-medium">{opdracht.label}</strong>{opdracht.detail&&<small className="block text-[var(--muted)]">{opdracht.detail}</small>}</div><div className="min-w-0 text-[var(--muted)]"><span>{controle.label}</span>{controle.detail&&<small className="block">{controle.detail}</small>}</div></div>;
 })}</div>}
 </div></div></>,document.body)}</>;
}
