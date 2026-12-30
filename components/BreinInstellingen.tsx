"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {Brain,ChevronRight,Folder,Mic,MicOff,Plus,Pencil,Trash2,Search,RefreshCw,ShieldCheck} from "lucide-react";
import {useApp} from "./AppProvider";

export type BreinFeit={id:string; categorie:string;subcategorie:string;tekst:string;bron:string;gewijzigd:number;bewijs?:string};
type BreinData={facts:BreinFeit[];pending:number;pending_bezig?:number;pending_wachten?:number;pending_mislukt?:number;melding:string};
type Form={id?:string;categorie:string;subcategorie:string;tekst:string};
const EMPTY:BreinData={facts:[],pending:0,melding:""};
const FORM:Form={categorie:"Familie",subcategorie:"",tekst:""};
const CATEGORIES=["Persoonlijk","Familie","Relaties","Vrienden & netwerk","Werk & loopbaan","Gezondheid & welzijn","Geloof","Interesses & hobby’s","Voorkeuren","Wonen & dagelijks leven","Doelen & plannen","Overig"];
const btn="glass-chip focus-ring rounded-full px-3 py-2 text-[13px] font-medium disabled:opacity-40";
const input="sam-bewerkbaar w-full rounded-xl border border-[var(--line)] bg-transparent p-2.5 text-[14px]";
const card="rounded-2xl border border-[var(--line)] bg-[var(--card)]";
async function request<T>(route:string,body:unknown,signal?:AbortSignal):Promise<T>{
  const r=await fetch("/native/brein/"+route,{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",redirect:"error",body:JSON.stringify(body),signal:signal??AbortSignal.timeout(10000)});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error??"Het Brein is niet bereikbaar.");return d as T;
}
export function BreinInstellingen(){
 const {desktop,account}=useApp();return <BreinPaneel desktop={desktop} owner={account?.email??""}/>;
}
export function BreinPaneel({desktop,owner}:{desktop:boolean;owner:string}){
 const [data,setData]=useState<BreinData>(EMPTY),[form,setForm]=useState<Form|null>(null),[query,setQuery]=useState(""),[err,setErr]=useState(""),[busy,setBusy]=useState(false),[mic,setMic]=useState(false),[loading,setLoading]=useState(true);
 const [open,setOpen]=useState<Set<string>>(new Set()),[remove,setRemove]=useState<string|null>(null);
 const ownerRef=useRef(owner);ownerRef.current=owner;
 const original=useRef("");
 function toggle(k:string){setOpen(old=>{const n=new Set(old);if(n.has(k))n.delete(k);else n.add(k);return n})}
 useEffect(()=>{
  setData(EMPTY);setForm(null);setQuery("");setOpen(new Set());setRemove(null);setErr("");setMic(false);
  if(!desktop||!owner){setLoading(false);return}
  const controller=new AbortController();
  const refresh=async()=>{try{const d=await request<BreinData>("list",{account:owner},controller.signal);if(!controller.signal.aborted){setData(d);setLoading(false);}}
    catch(e){if(!controller.signal.aborted){setErr(e instanceof Error?e.message:"Geheugen niet beschikbaar.");setLoading(false);}}};
  setLoading(true);void refresh();
  window.addEventListener("gskin:brein",refresh);
  const event=(ev:Event)=>{const e=(ev as CustomEvent).detail;if(e?.type!=="dictation")return;
    if(typeof e.active==="boolean")setMic(e.active);
    if(typeof e.text==="string"&&e.text)setForm(f=>f?{...f,tekst:[original.current,e.text].filter(Boolean).join(" ").slice(0,1600)}:f);
    if(e.message)setErr(String(e.message));
  };
  window.addEventListener("gskin:phonic",event);
  return()=>{controller.abort();window.removeEventListener("gskin:brein",refresh);window.removeEventListener("gskin:phonic",event);void request("dictation",{account:owner,start:false}).catch(()=>{});};
 },[desktop,owner]);
 const tree=useMemo(()=>{
   const map=new Map<string,Map<string,BreinFeit[]>>();
   const q=query.trim().toLocaleLowerCase("nl");
   for(const f of data.facts){if(q&&![f.tekst,f.categorie,f.subcategorie].join(" ").toLocaleLowerCase("nl").includes(q))continue;
    if(!map.has(f.categorie))map.set(f.categorie,new Map());const group=map.get(f.categorie)!;if(!group.has(f.subcategorie))group.set(f.subcategorie,[]);group.get(f.subcategorie)!.push(f);}
   return [...map.entries()].sort(([a],[b])=>a.localeCompare(b,"nl")).map(([c,sub])=>[c,[...sub.entries()].sort(([a],[b])=>a.localeCompare(b,"nl"))] as const);
 },[data.facts,query]);
 const categories=[...new Set([...CATEGORIES,...data.facts.map(f=>f.categorie)])];
 const begin=(f?:BreinFeit,c?:string,sub?:string)=>{setRemove(null);setErr("");setForm(f?{id:f.id,categorie:f.categorie,subcategorie:f.subcategorie,tekst:f.tekst}:{...FORM,categorie:c??FORM.categorie,subcategorie:sub??""});};
 async function micAction(){
   if(!form||!owner)return;setErr("");
   try{if(!mic){original.current=form.tekst.trim();setMic(true)}await request("dictation",{account:owner,start:!mic});}
   catch(e){setMic(false);setErr(e instanceof Error?e.message:"Lokale microfoon niet beschikbaar.")}
 }
 async function mutate(actie:"add"|"edit"|"delete",id?:string){
   if(busy||!owner)return;setBusy(true);setErr("");
   try{const d=await request<BreinData>("change",{account:owner,actie,...(actie==="delete"?{id}:form)});
    if(ownerRef.current!==owner)return;setData(d);
    if(form&&actie!=="delete"){setOpen(o=>new Set([...o,form.categorie,form.categorie+"\u0000"+form.subcategorie]));}
    setForm(null);setRemove(null);
   }catch(e){setErr(e instanceof Error?e.message:"Wijziging niet opgeslagen.");}finally{setBusy(false)}
 }
 async function retry(){setErr("");setBusy(true);try{await request("retry",{account:owner});setData(d=>({...d,melding:"Lokale verwerking opnieuw gestart…"}));}catch(e){setErr(e instanceof Error?e.message:"Kon niet opnieuw starten.");}finally{setBusy(false)}}
 const blocked=!desktop||!owner;
 return <section className="space-y-4 text-[var(--ink)]" aria-label="Het Brein">
 <div className={card+" p-5 space-y-3"}>
  <div className="flex items-center gap-3"><div className="grid size-12 place-items-center rounded-2xl border border-[var(--line)] bg-[var(--card)]" style={{color:"var(--atelier-accent,var(--blue))"}}><Brain size={26} strokeWidth={1.5}/></div><div className="flex-1"><p className="text-[11px] uppercase tracking-[.15em] text-[var(--muted)]">Sam · persoonlijk geheugen</p><h3 className="text-[26px] font-semibold tracking-tight">Het Brein</h3></div><div className="text-right"><div className="text-[24px] font-semibold">{data.facts.length}</div><div className="text-[11px] text-[var(--muted)]">herinneringen</div></div></div>
  <p className="text-[13px] leading-relaxed text-[var(--muted)]">Sam onthoudt belangrijke persoonlijke feiten en voorkeuren uit gesprekken, ook als je niet expliciet vraagt ze te onthouden. Hermes en Phonic gebruiken dezelfde lokale kennisbank.</p>
  <p className="flex gap-2 text-[11px] text-[var(--muted)]"><ShieldCheck size={15} className="shrink-0"/>Je bepaalt wat blijft. Geen audio of volledige gesprekstekst opgeslagen in Het Brein; geen Supabase-synchronisatie. Phonic kan zijn eigen gesprekken bewaren.</p>
 </div>
 {blocked?<p className="text-[13px] text-[var(--muted)]">Beschikbaar in de Mac-app met een aangemeld Focus-account.</p>:<>
  {data.pending>0&&<div className={card+" px-4 py-3 flex items-center justify-between gap-3"}><div><p className="text-[14px] font-medium">{(data.pending_mislukt??0)===data.pending?"Gesprekken nog niet verwerkt":"Geheugenverwerking"}</p><p className="text-[12px] text-[var(--muted)]">{data.melding}</p></div>{(data.pending_mislukt===undefined||data.pending_mislukt>0)&&<button className={btn} disabled={busy} onClick={()=>void retry()}><RefreshCw size={14} className="inline mr-1"/> Opnieuw</button>}</div>}
  {data.pending===0&&data.melding&&<p className="text-[12px] text-[var(--muted)]">{data.melding}</p>}
  <div className="flex items-center gap-2"><label className="flex flex-1 items-center gap-2 min-w-0 rounded-xl border border-[var(--line)] bg-[var(--card)] px-3 py-2"><Search size={16} className="shrink-0 text-[var(--muted)]"/><input className="w-full min-w-0 bg-transparent outline-none text-[14px]" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Zoek in Het Brein" aria-label="Zoek in Het Brein"/></label><button className={btn+" shrink-0"} disabled={!!form||busy} onClick={()=>begin()}><Plus size={16} className="inline mr-1"/> Toevoegen</button></div>
  {form&&<div className={card+" p-4 space-y-3"}>
    <h4 className="text-[16px] font-semibold">{form.id?"Herinnering wijzigen":"Herinnering toevoegen"}</h4>
    <div className="grid grid-cols-2 gap-2"><label className="text-[12px] text-[var(--muted)]">Categorie<input list="brein-categorie" className={input+" mt-1 text-[var(--ink)]"} maxLength={80} value={form.categorie} onChange={e=>setForm({...form,categorie:e.target.value})}/><datalist id="brein-categorie">{categories.map(c=><option key={c} value={c}/>)}</datalist></label>
    <label className="text-[12px] text-[var(--muted)]">Subcategorie<input list="brein-subcategorie" className={input+" mt-1 text-[var(--ink)]"} maxLength={100} value={form.subcategorie} placeholder="Bijv. Broer" onChange={e=>setForm({...form,subcategorie:e.target.value})}/><datalist id="brein-subcategorie">{[...new Set(data.facts.filter(f=>f.categorie===form.categorie).map(f=>f.subcategorie))].map(s=><option key={s} value={s}/>)}</datalist></label></div>
    <label className="text-[12px] text-[var(--muted)]">Persoonlijk feit</label><div className="flex items-start gap-2"><textarea className={input+" flex-1 min-w-0 resize-y text-[var(--ink)]"} rows={4} maxLength={1600} value={form.tekst} onChange={e=>setForm({...form,tekst:e.target.value})} placeholder="Wat mag Sam onthouden?"/><button className={btn+" shrink-0 aspect-square !px-2.5"} aria-label={mic?"Stop inspreken":"Herinnering inspreken"} title={mic?"Stop inspreken":"Herinnering inspreken"} aria-pressed={mic} onClick={()=>void micAction()} style={{color:mic?"var(--dot-orange)":"var(--muted)"}}>{mic?<MicOff size={19}/>:<Mic size={19}/>}</button></div>
    {mic&&<p className="text-[12px] text-[var(--muted)]">Sam luistert lokaal. Klik opnieuw als je klaar bent; controleer de tekst vóór je opslaat.</p>}
    <div className="flex gap-2"><button className={btn} disabled={busy||mic||!form.categorie.trim()||!form.subcategorie.trim()||!form.tekst.trim()} onClick={()=>void mutate(form.id?"edit":"add")}>Opslaan</button><button className={btn} disabled={busy} onClick={()=>{if(mic)void request("dictation",{account:owner,start:false}).catch(()=>{});setMic(false);setForm(null);}}>Annuleren</button></div>
  </div>}
  {err&&<p role="alert" className="text-[12px] text-[var(--dot-orange)]">{err}</p>}
  <div className={card+" overflow-hidden divide-y divide-[var(--line)]"}>
   {loading?<p className="p-4 text-[13px] text-[var(--muted)]">Het Brein laden…</p>:tree.length===0?<p className="p-5 text-[13px] text-[var(--muted)]">{query?"Geen passende herinneringen.":"Nog geen herinneringen. Vertel Sam iets persoonlijks tijdens een gesprek, of voeg zelf een herinnering toe."}</p>:tree.map(([category,subs])=>{
    const expanded=open.has(category)||!!query;return <div key={category}><button className="focus-ring w-full px-4 py-3 flex items-center gap-2 text-left" aria-expanded={expanded} onClick={()=>toggle(category)}><ChevronRight size={17} className={expanded?"rotate-90":""}/><Folder size={17} className="text-[var(--muted)]"/><span className="flex-1 text-[15px] font-medium">{category}</span><span className="text-[12px] text-[var(--muted)]">{subs.reduce((sum,[,f])=>sum+f.length,0)}</span></button>
    {expanded&&<div className="ml-5 border-l border-[var(--line)] divide-y divide-[var(--line)]">{subs.map(([sub,facts])=>{const k=category+"\u0000"+sub,expandedSub=open.has(k)||!!query;return <div key={k}><div className="flex items-center gap-1 pr-3"><button className="focus-ring flex flex-1 items-center gap-2 p-3 text-left" aria-expanded={expandedSub} onClick={()=>toggle(k)}><ChevronRight size={15} className={expandedSub?"rotate-90":""}/><span className="flex-1 text-[14px]">{sub}</span><span className="text-[11px] text-[var(--muted)]">{facts.length}</span></button><button className="focus-ring rounded-full p-1.5 text-[var(--muted)] disabled:opacity-40" disabled={!!form} aria-label={"Toevoegen aan "+sub} onClick={()=>begin(undefined,category,sub)}><Plus size={14}/></button></div>
    {expandedSub&&<div className="ml-5 border-l border-[var(--line)]">{facts.map(f=><div key={f.id} className="flex gap-2 items-start px-3 py-3 border-t border-[var(--line)]"><div className="min-w-0 flex-1"><p className="text-[14px] whitespace-pre-wrap break-words">{f.tekst}</p><p className="text-[11px] text-[var(--muted)] mt-1">{f.bron} · {new Date(f.gewijzigd*1000).toLocaleDateString("nl-NL")}</p>{f.bewijs&&<details className="mt-1 text-[11px] text-[var(--muted)]"><summary className="cursor-pointer">Letterlijk gezegd</summary><p className="mt-1 whitespace-pre-wrap">{f.bewijs}</p></details>}{remove===f.id&&<div className="mt-2 flex gap-2 items-center"><span className="text-[12px]">Deze herinnering wissen?</span><button className={btn} disabled={busy} onClick={()=>void mutate("delete",f.id)}>Wissen</button><button className={btn} onClick={()=>setRemove(null)}>Nee</button></div>}</div><button disabled={busy||!!form} className="focus-ring rounded p-1 text-[var(--muted)]" aria-label="Herinnering wijzigen" onClick={()=>begin(f)}><Pencil size={14}/></button><button disabled={busy||!!form} className="focus-ring rounded p-1 text-[var(--muted)]" aria-label="Herinnering wissen" onClick={()=>setRemove(f.id)}><Trash2 size={14}/></button></div>)}</div>}</div>})}</div>}</div>
   })}
  </div>
 </>}</section>
}
