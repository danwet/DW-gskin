"use client";
export const SPECIALIST_INTERVAL={nieuws:10*60_000,route:5*60_000} as const;
export const SPECIALIST_LOCKED_INTERVAL={nieuws:30*60_000,route:15*60_000} as const;
type Rol=keyof typeof SPECIALIST_INTERVAL;
type Melding={id:string;tekst:string;bron:string;maxLeeftijdMs:number;kaart_id?:string};
type Afhankelijkheden={enabled:()=>boolean;announce:()=>boolean;meld:(melding:Melding)=>void;fetcher?:typeof fetch;now?:()=>number;visible?:()=>boolean};
export function geldigeFileKaartId(v:unknown):v is string{
  return typeof v==="string"&&v.length>0&&v.length<=160&&v.trim()===v&&!/[\p{Cc}<>@]|:\/\//u.test(v);
}
export function geldigeSpecialistMelding(v:unknown,rol:Rol):v is Melding{
  if(!v||typeof v!=="object")return false;
  const x=v as Partial<Melding>;
  return typeof x.id==="string"&&x.id.startsWith(rol+"-")&&x.id.length<=100&&typeof x.tekst==="string"&&x.tekst.trim().length>0&&x.tekst.length<=1200&&x.bron===(rol==="nieuws"?"nieuws-monitor":"verkeer-monitor")&&typeof x.maxLeeftijdMs==="number"&&x.maxLeeftijdMs>0&&x.maxLeeftijdMs<=900_000&&(x.kaart_id===undefined||rol==="route"&&geldigeFileKaartId(x.kaart_id));
}
export function nieuweMonitorKlok(){return {nieuws:0,route:0};}
export function verschuldigd(klok:Record<Rol,number>,tijd:number,toegestaan:boolean,locked=false):Rol[]{
  if(!toegestaan)return [];
  return (Object.keys(SPECIALIST_INTERVAL) as Rol[]).filter(r=>klok[r]===0||tijd-klok[r]>=(locked?SPECIALIST_LOCKED_INTERVAL[r]:SPECIALIST_INTERVAL[r]));
}
/** Native source/cache guards are authoritative; this window only dispatches
 * scheduled requests while visible or locked at a slower local-only cadence. */
export function startSpecialisten(account:string,dep:Afhankelijkheden):()=>void{
  const c=new AbortController(),fetcher=dep.fetcher??fetch,now=dep.now??Date.now;
  const visible=dep.visible??(()=>document.visibilityState==="visible");
  const klok=nieuweMonitorKlok(),bezig=new Set<Rol>();
  let locked=true,lockRevision=0,lockKnown=false,checkingLock=false,lastLockRead=-Infinity;
  let timer:number|undefined;
  const toegestaan=()=>!!account&&!c.signal.aborted&&lockKnown&&(locked||visible())&&dep.enabled();
  const poll=async(rol:Rol)=>{
    if(!toegestaan()||bezig.has(rol))return;bezig.add(rol);klok[rol]=now();
    const epoch=lockRevision;
    try{
      const response=await fetcher("/native/specialisten/poll",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,role:rol,announce:dep.announce()}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(120000)])});
      if(c.signal.aborted||epoch!==lockRevision)return; // late lock response must not overwrite a newer unlock
      if(response.status===403){klok[rol]=now()-(locked?SPECIALIST_LOCKED_INTERVAL[rol]:SPECIALIST_INTERVAL[rol])+30000;return;} // local session proof still starting
      if(response.status===423){lockKnown=false;++lockRevision;return;}
      if(!response.ok||!toegestaan()||epoch!==lockRevision)return;
      const data:unknown=await response.json();
      if(data&&typeof data==="object"&&"status" in data&&data.status==="instructie gewijzigd"){klok[rol]=now()-(locked?SPECIALIST_LOCKED_INTERVAL[rol]:SPECIALIST_INTERVAL[rol])+30_000;return;}
      if(!toegestaan()||!dep.announce()||epoch!==lockRevision||!data||typeof data!=="object"||!("alerts" in data)||!Array.isArray(data.alerts))return;
      for(const melding of data.alerts.slice(0,rol==="route"?12:4))if(geldigeSpecialistMelding(melding,rol)&&toegestaan())dep.meld(melding);
    }catch{/* Bron niet bereikbaar: geen ongevraagde foutmelding. */}finally{bezig.delete(rol);}
  };
  const readLock=()=>{
    if(c.signal.aborted||!account||lockKnown||checkingLock||now()-lastLockRead<60_000)return;
    checkingLock=true;lastLockRead=now();const initial=lockRevision;
    void fetcher("/native/screen-lock",{cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(3000)])}).then(r=>r.ok?r.json():null).then(v=>{
      if(!c.signal.aborted&&lockRevision===initial&&typeof v?.locked==="boolean"){locked=v.locked;lockKnown=true;tick();}
    }).catch(()=>{}).finally(()=>{checkingLock=false;});
  };
  const tick=()=>{clearTimeout(timer);if(c.signal.aborted)return;readLock();for(const role of verschuldigd(klok,now(),toegestaan(),locked))void poll(role);timer=window.setTimeout(tick,15_000);};
  const lock=(e:Event)=>{const v=(e as CustomEvent).detail;if(typeof v?.locked==="boolean"){const was=locked;locked=v.locked;lockKnown=true;++lockRevision;if(was&&!locked){klok.nieuws=0;klok.route=0;}tick();}};
  const change=()=>tick();
  const instruction=(e:Event)=>{const v=(e as CustomEvent).detail;if(v?.account!==account||!(v.role==="route"||v.role==="nieuws"))return;klok[v.role as Rol]=0;tick();};
  window.addEventListener("gskin:agent-instruction",instruction);
  window.addEventListener("gskin:screen-lock",lock);document.addEventListener("visibilitychange",change);
  tick();
  return()=>{c.abort();clearTimeout(timer);window.removeEventListener("gskin:screen-lock",lock);window.removeEventListener("gskin:agent-instruction",instruction);document.removeEventListener("visibilitychange",change);};
}
