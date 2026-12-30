"use client";
import {useState,useRef,useEffect,type ReactNode} from "react";
import Link from "next/link";
import {UserRound,Link2,Cpu,Sparkles,Users,Brain,Monitor,House,ShieldCheck,Search,ChevronLeft,ChevronRight,Sun,Moon,Mail,CalendarDays,AudioLines,Wallet,Type,Thermometer,Layers3,FileText,Trash2} from "lucide-react";
import {desktopSettingsGroups,desktopSettingsMeta,zoekDesktopInstelling,type DesktopSettingsRoot} from "@/lib/desktop-settings";
import {VerifiedBadge} from "./VerifiedBadge";
const iconen={person:UserRound,link:Link2,cpu:Cpu,spark:Sparkles,users:Users,brain:Brain,display:Monitor,home:House,shield:ShieldCheck,mail:Mail,calendar:CalendarDays,audio:AudioLines,wallet:Wallet,type:Type,weather:Thermometer,layers:Layers3,document:FileText,trash:Trash2};
export function DesktopSettingsIconView({icon, size=17}:{icon:keyof typeof iconen;size?:number}){const Icon=iconen[icon];return <Icon size={size} strokeWidth={1.65} aria-hidden/>;}
export function DesktopSettingsFrame({root,titel,subpagina,naam,initialen,foto,geverifieerd,thema,native,onRoot,onTerug,onKleurmodus,children}:{root:DesktopSettingsRoot;titel:string;subpagina:boolean;naam:string;initialen:string;foto:string|null;geverifieerd:boolean;thema:string;native:boolean;onRoot:(id:DesktopSettingsRoot)=>void;onTerug:()=>void;onKleurmodus:()=>void;children:ReactNode}){
  const [zoek,zetZoek]=useState("");const [fotoFout,zetFotoFout]=useState(false);const inhoud=useRef<HTMLElement|null>(null);
  useEffect(()=>zetFotoFout(false),[foto]);
  useEffect(()=>{inhoud.current?.scrollTo({top:0});},[root,titel]);
  const meta=desktopSettingsMeta(root),groep=desktopSettingsGroups.find(g=>g.items.some(i=>i.id===root));
  const selecteer=(id:DesktopSettingsRoot)=>{zetZoek("");onRoot(id);};
  const zichtbareGroepen=desktopSettingsGroups.map(g=>({...g,items:g.items.filter(i=>(native||(i.id!=="logboek"&&i.id!=="opdrachten"))&&zoekDesktopInstelling(zoek,`${i.label} ${i.zoek}`))})).filter(g=>g.items.length);
  return <div className="focus-settings" data-focus-desktop-settings="" data-settings-root={root}>
    <aside className="focus-settings-sidebar">
      <Link href="/" aria-label="Terug naar Focus Studio" className="focus-settings-brand focus-ring">
        <span className="focus-settings-logomark" aria-hidden><svg width="28" height="28" viewBox="0 0 28 28" fill="none"><path d="M4 13c4-7 6 8 10 1s6-6 10-1M4 17c4-7 6 8 10 1s6-6 10-1M4 9c4-7 6 8 10 1s6-6 10-1" stroke="#fff" strokeWidth="1.3" strokeLinecap="round"/></svg></span>
        <span><strong>Focus<span>.</span></strong><small>Studio</small></span>
      </Link>
      <label className="focus-settings-search"><Search size={16} strokeWidth={1.6} aria-hidden/><input value={zoek} onChange={e=>zetZoek(e.target.value)} placeholder="Zoek instellingen" aria-label="Zoek instellingen" type="search"/></label>
      <nav className="focus-settings-nav" aria-label="Instellingen">
        {zichtbareGroepen.map(g=><div key={g.label} className="focus-settings-navgroup"><div className="focus-settings-sidetitle">{g.label}</div>{g.items.map(i=><button type="button" className={`focus-settings-navbtn${root===i.id?" active":""} focus-ring`} key={i.id} aria-current={root===i.id?"page":undefined} onClick={()=>selecteer(i.id)}><DesktopSettingsIconView icon={i.icon}/><span>{i.label}</span></button>)}</div>)}
        {!zichtbareGroepen.length&&<p className="focus-settings-no-results" role="status">Geen instellingen gevonden.</p>}
      </nav>
      <button type="button" className="focus-settings-profile focus-ring" aria-label="Naar Mijn account" onClick={()=>selecteer("account")}>
        <span className="focus-settings-avatar">{foto&&!fotoFout?<img src={foto} alt="" referrerPolicy="no-referrer" onError={()=>zetFotoFout(true)}/>:initialen||"?"}</span><span className="focus-settings-profile-copy"><strong>{naam||"Account"}{geverifieerd&&<VerifiedBadge size={13}/>}</strong><small>Persoonlijke omgeving</small></span><ChevronRight size={15} strokeWidth={1.6} aria-hidden/>
      </button>
    </aside>
    <main className="focus-settings-workspace" ref={inhoud}>
      <div className="focus-settings-topbar">
        <div className="focus-settings-crumb"><Link href="/" className="focus-settings-back focus-ring" aria-label="Terug naar Focus"><ChevronLeft size={15} aria-hidden/>Focus</Link><span>Instellingen</span><ChevronRight size={13} aria-hidden/>{subpagina?<button type="button" onClick={()=>selecteer(root)} className="focus-settings-crumb-link focus-ring">{meta.label}</button>:<strong aria-current="page">{meta.label}</strong>}{subpagina&&<><ChevronRight size={13} aria-hidden/><strong aria-current="page">{titel}</strong></>}</div>
        <button type="button" className="focus-settings-theme focus-ring" title="Kleurmodus" aria-label="Kleurmodus" onClick={onKleurmodus}>{thema==="dark"?<Sun size={17} strokeWidth={1.6}/>:<Moon size={17} strokeWidth={1.6}/>}</button>
      </div>
      <header className="focus-settings-head">
        <div className="focus-settings-eyebrow">{groep?.label||"Instellingen"}</div>
        {subpagina&&<button type="button" onClick={onTerug} className="focus-settings-subback focus-ring"><ChevronLeft size={14} aria-hidden/>Terug</button>}
        <h1>{subpagina?titel:meta.label}</h1>{!subpagina&&<p>{meta.omschrijving}</p>}
      </header>
      <div className="focus-settings-content">{children}</div>
    </main>
  </div>;
}
