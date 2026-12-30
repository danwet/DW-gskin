"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {useApp} from "./AppProvider";

/** Native-only settings. The saved API token is never read back into UI and
 * no browser route, log, persistent frontend state or provider call holds it. */
export function WindyWebcamsInstellingen(){
 const {account,desktop}=useApp();const eigenaar=desktop?account?.email:undefined;
 const [status,zetStatus]=useState<boolean|null>(null),[sleutel,zetSleutel]=useState(""),[bezig,zetBezig]=useState(false),[melding,zetMelding]=useState("");const verzoek=useRef<AbortController|null>(null);
 const vernieuw=useCallback(()=>{if(!eigenaar)return;verzoek.current?.abort();const c=new AbortController();verzoek.current=c;zetBezig(true);zetMelding("");void fetch('/native/windy/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account:eigenaar}),cache:'no-store',signal:c.signal}).then(r=>r.ok?r.json():null).then(d=>{if(c.signal.aborted)return;zetStatus(typeof d?.configured==='boolean'?d.configured:null);if(typeof d?.configured!=='boolean')zetMelding('Windy-koppeling kan niet worden gecontroleerd.');}).catch(()=>{if(!c.signal.aborted)zetMelding('Windy-koppeling kan niet worden gecontroleerd.');}).finally(()=>{if(!c.signal.aborted)zetBezig(false);});},[eigenaar]);
 useEffect(()=>{vernieuw();return()=>{verzoek.current?.abort();};},[vernieuw]);
 const bewaar=async(key:string|null)=>{if(!eigenaar||bezig||key!==null&&!key.trim())return;verzoek.current?.abort();const c=new AbortController();verzoek.current=c;zetBezig(true);zetMelding("");zetSleutel("");
  try{const r=await fetch('/native/windy/key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account:eigenaar,key:key===null?null:key.trim()}),cache:'no-store',signal:c.signal});if(!r.ok)throw Error('Opslag mislukt');if(c.signal.aborted)return;zetStatus(key!==null);zetMelding(key===null?'Windy-koppeling verwijderd.':'Windy-sleutel veilig opgeslagen op deze Mac.');}
  catch{if(!c.signal.aborted)zetMelding('Windy-koppeling kon niet worden aangepast. Probeer opnieuw.');}finally{if(!c.signal.aborted)zetBezig(false);}
 };
 if(!desktop||!eigenaar)return null;
 return <div className="focus-settings-stack"><div className="focus-settings-cardpad space-y-4">
  <p className="text-[13px] text-[var(--muted)]">Gebruik je eigen Windy Webcams API-sleutel om publieke webcams op de kaart te zien. Alleen wanneer je de laag inschakelt en inzoomt worden gegevens voor het zichtbare kaartgebied opgehaald. Focus start geen betaald abonnement.</p>
  <div className="flex items-center justify-between gap-3"><span>Status</span><span className="text-[var(--muted)]">{bezig?'Bezig…':status===true?'Sleutel opgeslagen':status===false?'Nog niet gekoppeld':'Niet bevestigd'}</span></div>
  <form onSubmit={e=>{e.preventDefault();void bewaar(sleutel);}} className="space-y-3"><label className="block text-[13px]" htmlFor="windy-api-sleutel">{status?'Nieuwe API-sleutel':'Windy API-sleutel'}</label><input id="windy-api-sleutel" type="password" autoComplete="new-password" spellCheck={false} value={sleutel} maxLength={512} onChange={e=>zetSleutel(e.target.value)} className="veld-underline w-full"/><div className="flex flex-wrap gap-2"><button type="submit" disabled={bezig||!sleutel.trim()} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Opslaan</button>{status===true&&<button type="button" disabled={bezig} onClick={()=>void bewaar(null)} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Ontkoppelen</button>}<button type="button" disabled={bezig} onClick={vernieuw} className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium">Vernieuwen</button></div></form>
  {melding&&<p role="status" className="text-[13px] text-[var(--muted)]">{melding}</p>}
  <p className="text-[12px] text-[var(--muted)]">De sleutel wordt alleen lokaal op je Mac beheerd en kan hier niet opnieuw worden uitgelezen. Voor webcams op web is de beveiligde Focus Mac-verbinding nodig.</p>
 </div></div>;
}
