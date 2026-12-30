"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {useApp} from "./AppProvider";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";
type Status={configured:boolean;status:"ready"|"missing"|"locked";usage:number|null;limit:900;windowDays:31};
function geldig(v:unknown):v is Status{
 if(!v||typeof v!=="object")return false;const s=v as Status;
 return typeof s.configured==="boolean"&&(s.status==="ready"||s.status==="missing"||s.status==="locked")&&s.configured===(s.status==="ready")&&s.limit===900&&s.windowDays===31&&(s.usage===null||Number.isInteger(s.usage)&&s.usage>=0&&s.usage<=s.limit);
}
const geldigeSleutel=(key:string)=>/^tvly-[A-Za-z0-9_-]{7,251}$/.test(key);
/** Native owner-only. Never fetch the provider directly or retrieve/store a
 * submitted API key in persistent frontend state. */
export function TavilyInstellingen(){
 const {account,desktop}=useApp();const eigenaar=desktop?account?.email:undefined;
 const [status,zetStatus]=useState<Status|null>(null),[sleutel,zetSleutel]=useState(""),[bezig,zetBezig]=useState(false),[melding,zetMelding]=useState("");
 const verzoek=useRef<AbortController|null>(null),locked=useRef(true);
 const vernieuw=useCallback(()=>{
  if(!eigenaar||locked.current)return;verzoek.current?.abort();const c=new AbortController();verzoek.current=c;zetBezig(true);zetMelding("");
  void fetch("/native/tavily/status",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:eigenaar}),cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(8000)])}).then(async r=>{const d=r.ok?await r.json():null;if(c.signal.aborted)return;if(!geldig(d))throw Error("Status niet bevestigd");zetStatus(d);}).catch(()=>{if(!c.signal.aborted){zetStatus(null);zetMelding("De Tavily-status kon niet worden gecontroleerd.");}}).finally(()=>{if(!c.signal.aborted)zetBezig(false);});
 },[eigenaar]);
 useEffect(()=>{
  zetSleutel("");zetStatus(null);zetMelding("");locked.current=true;
  if(!eigenaar)return;
  const sluit=()=>{verzoek.current?.abort();zetBezig(false);zetSleutel("");zetStatus(null);};
  const koppeling=abonneerSchermLock(v=>{locked.current=v;if(v)sluit();else vernieuw();});
  const zicht=()=>{if(document.visibilityState!=="visible")sluit();else vernieuw();};
  document.addEventListener("visibilitychange",zicht);
  return()=>{koppeling();verzoek.current?.abort();document.removeEventListener("visibilitychange",zicht);};
 },[eigenaar,vernieuw]);
 const bewaar=async(key:string|null)=>{
  if(!eigenaar||bezig||locked.current)return;if(key!==null&&!geldigeSleutel(key.trim())){zetMelding("Voer een geldige Tavily API-sleutel in.");return;}
  verzoek.current?.abort();const c=new AbortController();verzoek.current=c;zetBezig(true);zetMelding("");zetSleutel("");
  try{
   const r=await fetch("/native/tavily/key",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:eigenaar,key:key===null?null:key.trim()}),cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])});
   const d=r.ok?await r.json():null;if(c.signal.aborted)return;if(!geldig(d)||d.status!==(key===null?"missing":"ready"))throw Error("Opslag niet bevestigd");
   zetStatus(d);zetMelding(key===null?"Tavily-sleutel verwijderd.":"Tavily-sleutel veilig opgeslagen op deze Mac. De providerverbinding wordt pas bij een werkelijke zoekopdracht gebruikt.");
  }catch{if(!c.signal.aborted){zetStatus(null);zetMelding("De wijziging kon niet worden bevestigd. Vernieuw de status en probeer opnieuw.");}}finally{if(!c.signal.aborted)zetBezig(false);}
 };
 if(!desktop||!eigenaar)return null;
 return <div className="focus-settings-stack"><div className="focus-settings-cardpad space-y-4">
  <p className="text-[13px] text-[var(--muted)]">Scout kan Tavily gebruiken om openbare bronnen te zoeken. Gebruik je eigen gratis Tavily API-sleutel; Focus start geen betaald abonnement of automatische upgrade.</p>
  <div className="flex items-center justify-between gap-3"><span>Status</span><span className="text-[var(--muted)]">{bezig?"Bezig…":status?.status==="ready"?"Sleutel opgeslagen":status?.status==="missing"?"Nog niet gekoppeld":status?.status==="locked"?"Sleutelhanger of Mac vergrendeld":"Niet bevestigd"}</span></div>
  <div className="flex items-center justify-between gap-3"><span>Lokale zoekrondes</span><span className="text-[var(--muted)]">{status?.usage!=null?`${status.usage} / ${status.limit}`:"Verbruik niet bevestigd"}</span></div>
  <p className="text-[12px] text-[var(--muted)]">Focus begrenst Tavily tot maximaal 900 basiszoekopdrachten per voortschrijdende 31 dagen, met marge onder het gratis providertegoed. Verbruik buiten Focus wordt hier niet gemeten.</p>
  <form onSubmit={e=>{e.preventDefault();void bewaar(sleutel);}} className="space-y-3"><label className="block text-[13px]" htmlFor="tavily-api-sleutel">{status?.configured?"Nieuwe API-sleutel":"Tavily API-sleutel"}</label><input id="tavily-api-sleutel" type="password" autoComplete="new-password" spellCheck={false} value={sleutel} maxLength={256} onChange={e=>zetSleutel(e.target.value)} className="veld-underline w-full"/><div className="flex flex-wrap gap-2"><button type="submit" disabled={bezig||!geldigeSleutel(sleutel.trim())} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Opslaan</button>{status?.configured&&<button type="button" disabled={bezig} onClick={()=>void bewaar(null)} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Ontkoppelen</button>}<button type="button" disabled={bezig} onClick={vernieuw} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Vernieuwen</button></div></form>
  {melding&&<p role="status" className="text-[13px] text-[var(--muted)]">{melding}</p>}
  <p className="text-[12px] text-[var(--muted)]">De sleutel blijft in de lokale Mac-sleutelhanger en kan hier niet opnieuw worden uitgelezen. Een opgeslagen sleutel is geen bevestiging van een geslaagde Tavily-zoekopdracht.</p>
 </div></div>;
}
