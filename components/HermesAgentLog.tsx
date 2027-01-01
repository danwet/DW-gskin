"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {KeyboardEvent} from 'react';
import {Activity,AlertCircle,BookOpen,CalendarDays,Check,ChevronDown,ChevronRight,Clock,History,Inbox,Layers,RefreshCw,ShieldCheck,Users,WifiOff} from 'lucide-react';
import type {OfficePerson} from './HermesOffice';
import {geldigeOpdrachtReferentie} from "@/lib/opdrachten-register";
import './HermesAgentLog.css';

type AgentRole = OfficePerson['role'];
type Filter = AgentRole|'alle'|'aandacht';
type LogEntry = {id:string;role:AgentRole;kind:string;label:string;detail:string;attention:boolean;tijd:number;assignment_ref?:string|null};
type LogPage = {entries:LogEntry[];has_more:boolean;available?:boolean;error?:string};
type LogTab = {id:Filter;title:string;name?:string};
const roleNames:Record<AgentRole,string>={sam:'Sam',mail:'Mail',betalingen:'Betalingen',route:'Verkeer',nieuws:'Nieuws',onderzoek:'Onderzoek',ontwerp:'Ontwerp',schrijven:'Schrijver',kwaliteit:'Kwaliteitscontrole'};
const roleIds=Object.keys(roleNames);
const zone='Europe/Amsterdam';
const dayFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:zone,weekday:'long',day:'numeric',month:'long',year:'numeric'});
const timeFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false});
const isoFormat=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
const localDay=(date:Date)=>{const parts=Object.fromEntries(isoFormat.formatToParts(date).map(p=>[p.type,p.value]));return `${parts.year}-${parts.month}-${parts.day}`;};
const cap=(str:string)=>str.charAt(0).toUpperCase()+str.slice(1);
const initials=(name:string)=>name.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]||'').join('').toUpperCase()||'A';

function isEntry(value:unknown):value is LogEntry{
 if(!value||typeof value!=='object')return false;
 const e=value as Record<string,unknown>;
 return typeof e.id==='string'&&typeof e.role==='string'&&roleIds.includes(e.role)&&typeof e.kind==='string'&&typeof e.label==='string'&&typeof e.detail==='string'&&typeof e.attention==='boolean'&&typeof e.tijd==='number'&&Number.isFinite(e.tijd)&&e.tijd>0&&e.tijd<1e11&&(e.assignment_ref==null||geldigeOpdrachtReferentie(e.assignment_ref));
}
function eventPresentation(e:LogEntry){
 const k=e.kind.toLowerCase();
 if(k==="quality_rejected")return {icon:ShieldCheck,tone:'attention',status:'Afgekeurd'} as const;
 if(e.attention)return {icon:AlertCircle, tone:'attention',status:'Vraagt aandacht'} as const;
 if(/bron_niet|source_failed|bron_fout|failed|error|mislukt/.test(k))return {icon:WifiOff,tone:'attention',status:'Niet gelukt'} as const;
 if(/gecorrigeerd|correct(ed|ie)|hercontrole/.test(k))return {icon:ShieldCheck,tone:'success',status:'Gecorrigeerd'} as const;
 if(/design_applied/.test(k))return {icon:Check,tone:'success',status:'Ontwerp toegepast'} as const;
 if(/design_prepared/.test(k))return {icon:Layers,tone:'calm',status:'Ontwerp gereed'} as const;
 if(/source_ok|bron_ok/.test(k))return {icon:Check,tone:'success',status:'Bron opgehaald'} as const;
 if(/speech_delivered/.test(k))return {icon:Check,tone:'success',status:'Uitgesproken'} as const;
 if(/alert_prepared/.test(k))return {icon:Layers,tone:'calm',status:'Klaargelegd'} as const;
 if(/goedgekeurd|success|geslaagd/.test(k))return {icon:Check,tone:'success',status:'Gecontroleerd'} as const;
 if(/te_herzien|review|controle/.test(k))return {icon:ShieldCheck,tone:'calm',status:'Controle'} as const;
 if(/start|begonnen/.test(k))return {icon:Activity,tone:'calm',status:'Gestart'} as const;
 if(/finish|eind|beëindigd|afgerond/.test(k))return {icon:Clock,tone:'neutral',status:'Werkfase beëindigd'} as const;
 return {icon:Layers,tone:'neutral',status:'Activiteit'} as const;
}

export default function HermesAgentLog({owner,people,ready,onOpenAssignment}:{owner?:string;people:OfficePerson[];ready:boolean;onOpenAssignment?:(reference:string)=>void}){
 const [filter,setFilter]=useState<Filter>('alle');
 const [day,setDay]=useState('');
 const [rows,setRows]=useState<LogEntry[]>([]);
 const [hasMore,setHasMore]=useState(false);
 const [loading,setLoading]=useState(false);
 const [loadedKey,setLoadedKey]=useState('');
 const [error,setError]=useState('');
 const [lastRefresh,setLastRefresh]=useState<number>();
 const sequence=useRef(0),aborts=useRef<AbortController|null>(null),offset=useRef(0),busy=useRef(false);
 const tabs:LogTab[]=[{id:'alle',title:'Alles'},{id:'aandacht',title:'Vraagt aandacht'},...people.map(p=>({id:p.role,title:p.name,name:p.name}))];
 const names=Object.fromEntries(people.map(p=>[p.role,p.name])) as Partial<Record<AgentRole,string>>;
 const selectedTab=tabs.find(t=>t.id===filter)||tabs[0];
 const activeFilter=selectedTab.id;
 const key=`${owner||''}|${activeFilter}|${day}`;
 const loaded=loadedKey===key;
 const now=new Date(),earliest=localDay(new Date(now.getTime()-60*86_400_000)),latest=localDay(now);
 const group=useMemo(()=>{
  const days:{key:string;label:string;entries:LogEntry[]}[]=[];
  for(const entry of rows){const date=new Date(entry.tijd*1000),d=localDay(date);let g=days[days.length-1];if(!g||g.key!==d){g={key:d,label:cap(dayFormat.format(date)),entries:[]};days.push(g);}g.entries.push(entry);}
  return days;
 },[rows]);

 const load=useCallback(async(append=false,quiet=false)=>{
  if(!owner||!ready||busy.current&&quiet)return;
  const revision=++sequence.current;
  aborts.current?.abort();
  const controller=new AbortController();aborts.current=controller;busy.current=true;
  const start=append?offset.current:0;
  if(!quiet)setLoading(true);
  try{
   const response=await fetch('/native/office',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({account:owner,action:'log',role:activeFilter,...(day?{day}:{}),offset:start}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
   const data=await response.json() as Partial<LogPage>;
   if(!response.ok||data.available===false||!Array.isArray(data.entries)||typeof data.has_more!=='boolean'||!data.entries.every(isEntry))throw Error(data.error||'Het logboek kon niet worden geladen.');
   if(sequence.current!==revision||controller.signal.aborted)return;
   const newRows=data.entries;
   setRows(old=>{if(!append)return newRows;const ids=new Set(old.map(e=>e.id));return [...old,...newRows.filter(e=>!ids.has(e.id))];});
   offset.current=start+newRows.length;
   setHasMore(data.has_more);setError('');setLastRefresh(Date.now());setLoadedKey(key);
  }catch(e){if(sequence.current===revision&&!controller.signal.aborted){setLoadedKey(key);setError(e instanceof Error?e.message:'Het lokale logboek is niet beschikbaar.');}}
  finally{if(sequence.current===revision){busy.current=false;setLoading(false);}}
 },[owner,ready,activeFilter,day,key]);

 useEffect(()=>{
  sequence.current++;aborts.current?.abort();busy.current=false;offset.current=0;
  setRows([]);setError('');setHasMore(false);setLastRefresh(undefined);setLoadedKey('');setLoading(false);
  if(owner&&ready)void load();
  return()=>{sequence.current++;aborts.current?.abort();busy.current=false;};
 },[load,owner,ready]);
 // The default recent view follows the actual team activity without hammering
 // disk. While paging back or viewing a selected day, keep the page stable.
 useEffect(()=>{
  if(!owner||!ready||day)return;
  const tick=()=>{if(document.visibilityState==='visible'&&offset.current<=100&&!busy.current)void load(false,true);};
  const timer=window.setInterval(tick,20_000);
  document.addEventListener('visibilitychange',tick);
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
 },[load,owner,ready,day]);

 const tabKeys=(e:KeyboardEvent<HTMLButtonElement>,i:number)=>{
  let next:number;if(e.key==='ArrowRight')next=(i+1)%tabs.length;else if(e.key==='ArrowLeft')next=(i+tabs.length-1)%tabs.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=tabs.length-1;else return;
  e.preventDefault();setFilter(tabs[next].id);document.getElementById(`focus-log-tab-${tabs[next].id}`)?.focus();
 };
 return <section className="focus-log" aria-labelledby="focus-log-title">
  <div className="focus-log-heading"><h2 id="focus-log-title" className="focus-settings-section-title">Logboek</h2><span><History size={12}/> 60 dagen terug</span></div>
  <div className="focus-settings-card focus-log-card">
   <div className="focus-log-intro">
    <div className="focus-log-intro-icon" aria-hidden="true"><BookOpen size={23} strokeWidth={1.6}/></div>
    <div className="focus-log-intro-copy"><div className="focus-log-eyebrow">HERMES VIRTUAL OFFICE</div><h3>Activiteit &amp; toezicht</h3><p>Volg de werkzaamheden, controles en eventuele knelpunten van je team.</p></div>
    <div className="focus-log-local" title="De loggegevens worden alleen op deze Mac bewaard."><ShieldCheck size={16}/><span><strong>Lokaal bewaard</strong><small>60 dagen geschiedenis</small></span></div>
   </div>
   <div className="focus-log-tabs" role="tablist" aria-label="Logboek per agent">
    {tabs.map((tab,i)=><button type="button" className={`focus-log-tab${tab.id===activeFilter?' is-active':''}${tab.id==='aandacht'?' is-attention':''}`} id={`focus-log-tab-${tab.id}`} role="tab" aria-selected={tab.id===activeFilter} aria-controls="focus-log-panel" tabIndex={tab.id===activeFilter?0:-1} key={tab.id} onClick={()=>setFilter(tab.id)} onKeyDown={e=>tabKeys(e,i)}>
      {tab.id==='alle'?<Users size={15}/>:tab.id==='aandacht'?<AlertCircle size={15}/>:<span className={`focus-log-tab-avatar role-${tab.id}`}>{initials(tab.name||tab.title)}</span>}<span>{tab.title}</span>
    </button>)}
   </div>
   <div id="focus-log-panel" role="tabpanel" aria-labelledby={`focus-log-tab-${activeFilter}`}>
    <div className="focus-log-toolbar"><div className="focus-log-view"><strong>{selectedTab.title}</strong><span>{activeFilter==='aandacht'?'Vastlopers en meldingen die nadere aandacht vragen':'Laatste gebeurtenissen eerst'}</span></div>
     <div className="focus-log-tools"><label className="focus-log-date"><CalendarDays size={15}/><span className="sr-only">Spring naar datum</span><input type="date" aria-label="Filter op datum in Nederlandse tijd" value={day} min={earliest} max={latest} onChange={e=>setDay(e.target.value)}/></label>{day&&<button type="button" className="focus-log-reset" onClick={()=>setDay('')}>Alle dagen</button>}<button type="button" className="focus-log-refresh" aria-label="Logboek vernieuwen" title="Logboek vernieuwen" disabled={!ready||loading} onClick={()=>void load()}><RefreshCw size={15} className={loading?'focus-log-spin':''}/></button></div>
    </div>
    <div className="focus-log-body" aria-busy={loading}>
     {!ready||!loaded?<div className="focus-log-empty" role="status"><div className="focus-log-empty-icon"><History size={25}/></div><strong>Logboek laden</strong><p>De lokale activiteit wordt opgehaald.</p></div>:error?<div className="focus-log-empty focus-log-error" role="status"><div className="focus-log-empty-icon"><AlertCircle size={25}/></div><strong>Logboek niet beschikbaar</strong><p>{error}</p><button className="glass-chip px-3 py-1" type="button" onClick={()=>void load()}>Opnieuw proberen</button></div>:!rows.length?<div className="focus-log-empty"><div className="focus-log-empty-icon">{activeFilter==='aandacht'?<Inbox size={25}/>:<BookOpen size={25}/>}</div><strong>{activeFilter==='aandacht'?'Geen aandachtspunten gevonden':'Nog geen activiteit'}</strong><p>{day?'Voor deze datum staan geen bijbehorende gebeurtenissen in het logboek.':activeFilter==='aandacht'?'Onopgeloste problemen en afwijkingen verschijnen hier zodra ze zijn vastgelegd.':'Zodra agents werk uitvoeren of Sam controles vastlegt, verschijnen ze hier.'}</p>{day&&<button className="glass-chip px-3 py-1" type="button" onClick={()=>setDay('')}>Bekijk alle dagen</button>}</div>:group.map(g=><div className="focus-log-daygroup" key={g.key}>
      <div className="focus-log-day"><span>{g.label}</span><div aria-hidden="true"/></div>
      <ol className="focus-log-timeline">{g.entries.map(e=>{const p=eventPresentation(e),Icon=p.icon,agent=names[e.role]||roleNames[e.role];return <li className="focus-log-event" data-tone={p.tone} key={e.id}>
       <span className="focus-log-event-icon"><Icon size={16} strokeWidth={1.9}/></span>
       <div className="focus-log-event-copy"><div className="focus-log-event-top"><span className={`focus-log-event-agent role-${e.role}`}><span aria-hidden="true"/>{agent}</span><span className="focus-log-event-state">{p.status}</span></div><strong>{e.label}</strong>{e.detail&&<p>{e.detail}</p>}{geldigeOpdrachtReferentie(e.assignment_ref)&&onOpenAssignment&&<button type="button" className="focus-ring focus-log-opdracht" onClick={()=>onOpenAssignment(e.assignment_ref!)}>Opdracht {e.assignment_ref} <ChevronRight size={13} aria-hidden="true"/></button>}</div>
       <time dateTime={new Date(e.tijd*1000).toISOString()}>{timeFormat.format(new Date(e.tijd*1000))}</time>
      </li>;})}</ol>
     </div>)}
    </div>
    <div className="focus-log-footer"><span><Clock size={12}/>{lastRefresh&&loaded?`Vernieuwd om ${timeFormat.format(new Date(lastRefresh))}`:'Lokale geschiedenis'}</span>{loaded&&hasMore&&!error?<button type="button" className="focus-log-more" disabled={loading} onClick={()=>void load(true)}>{loading?'Bezig met laden…':'Oudere activiteit'}<ChevronDown size={14}/></button>:loaded&&rows.length>0?<span>{rows.length} {rows.length===1?'gebeurtenis':'gebeurtenissen'}</span>:<span>Geen broninhoud opgeslagen</span>}</div>
   </div>
  </div>
 </section>;
}
