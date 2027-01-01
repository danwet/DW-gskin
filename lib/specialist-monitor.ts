"use client";
export const SPECIALIST_INTERVAL={nieuws:10*60_000,route:5*60_000} as const;
export const SPECIALIST_LOCKED_INTERVAL={nieuws:30*60_000,route:15*60_000} as const;
type Rol=keyof typeof SPECIALIST_INTERVAL;
type Melding={id:string;tekst:string;bron:string;maxLeeftijdMs:number;kaart_id?:string;kaart_plaatsen?:string[];kaart_nieuws_kop?:string};
type Afhankelijkheden={nativeNews?:boolean;enabled:()=>boolean;announce:()=>boolean;meld:(melding:Melding)=>void;fetcher?:typeof fetch;now?:()=>number;visible?:()=>boolean};
export function geldigeFileKaartId(v:unknown):v is string{
  return typeof v==="string"&&v.length>0&&v.length<=160&&v.trim()===v&&!/[\p{Cc}<>@]|:\/\//u.test(v);
}
const plaatsNorm=(s:string)=>s.normalize('NFKC').toLocaleLowerCase('nl-NL').replace(/\s+/g,' ').trim();
/** Only verbatim VILD public place names, not addresses or approximate guesses. */
export function fileBronPlaatsen(v:unknown,tekst:string):string[]{
 if(!Array.isArray(v)||v.length>3)return [];
 const antwoord=plaatsNorm(tekst);const out:string[]=[];
 for(const plaats of v){if(typeof plaats!=='string'||plaats.length<2||plaats.length>80||plaats.trim()!==plaats||!/^\p{L}[\p{L}\p{M} '\u2019.\-]*$/u.test(plaats)&&!/^['\u2019]s[- ]\p{L}[\p{L}\p{M} '\u2019.\-]*$/u.test(plaats))continue;
  const n=plaatsNorm(plaats),escaped=n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`,'u').test(antwoord)&&!out.some(v=>plaatsNorm(v)===n))out.push(plaats);
 }
 return out;
}
export function geldigeNieuwsKaartKop(kop:unknown,tekst:string):kop is string{
 return typeof kop==='string'&&kop.length>0&&kop.length<=180&&kop.trim()===kop&&!/[\p{Cc}<>@]|:\/\//u.test(kop)&&plaatsNorm(tekst).includes(plaatsNorm(kop));
}
export function geldigeSpecialistMelding(v:unknown,rol:Rol):v is Melding{
  if(!v||typeof v!=="object")return false;
  const x=v as Partial<Melding>;
  return typeof x.id==="string"&&x.id.startsWith(rol+"-")&&x.id.length<=100&&typeof x.tekst==="string"&&x.tekst.trim().length>0&&x.tekst.length<=1200&&x.bron===(rol==="nieuws"?"nieuws-monitor":"verkeer-monitor")&&typeof x.maxLeeftijdMs==="number"&&x.maxLeeftijdMs>0&&x.maxLeeftijdMs<=900_000&&(x.kaart_id===undefined||rol==="route"&&geldigeFileKaartId(x.kaart_id))&&(x.kaart_plaatsen===undefined||rol==="route"&&geldigeFileKaartId(x.kaart_id)&&Array.isArray(x.kaart_plaatsen)&&x.kaart_plaatsen.length<=3)&&(x.kaart_nieuws_kop===undefined||rol==="nieuws"&&geldigeNieuwsKaartKop(x.kaart_nieuws_kop,x.tekst));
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
  let configured:boolean|undefined,configuring=false,lastConfigRead=-Infinity;
  const syncNativeNews=()=>{
    if(!dep.nativeNews||!account||c.signal.aborted||configuring)return;
    const enabled=dep.enabled();
    if(configured===enabled||now()-lastConfigRead<15_000)return;
    configuring=true;lastConfigRead=now();
    void fetcher("/native/specialisten/config",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,enabled}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(3000)])}).then(r=>{if(r.ok&&!c.signal.aborted)configured=enabled;}).catch(()=>{}).finally(()=>{configuring=false;});
  };

  const toegestaan=()=>!!account&&!c.signal.aborted&&lockKnown&&(locked||visible())&&dep.enabled();
  const poll=async(rol:Rol)=>{
    if(!toegestaan()||bezig.has(rol))return;bezig.add(rol);klok[rol]=now();
    const epoch=lockRevision;
    try{
      const response=await fetcher("/native/specialisten/poll",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,role:rol,announce:rol==="nieuws"&&dep.announce()}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(120000)])});
      if(c.signal.aborted||epoch!==lockRevision)return; // late lock response must not overwrite a newer unlock
      if(response.status===403){klok[rol]=now()-(locked?SPECIALIST_LOCKED_INTERVAL[rol]:SPECIALIST_INTERVAL[rol])+30000;return;} // local session proof still starting
      if(response.status===423){lockKnown=false;++lockRevision;return;}
      if(!response.ok||!toegestaan()||epoch!==lockRevision)return;
      const data:unknown=await response.json();
      if(data&&typeof data==="object"&&"status" in data&&data.status==="instructie gewijzigd"){klok[rol]=now()-(locked?SPECIALIST_LOCKED_INTERVAL[rol]:SPECIALIST_INTERVAL[rol])+30_000;return;}
      if(rol==="nieuws"&&!locked&&visible()&&data&&typeof data==="object"&&"status" in data&&data.status==="actueel")window.dispatchEvent(new CustomEvent("gskin:newsy-archive-updated",{detail:{account}}));
      if(rol==="route"||!toegestaan()||!dep.announce()||epoch!==lockRevision||!data||typeof data!=="object"||!("alerts" in data)||!Array.isArray(data.alerts))return;
      for(const melding of data.alerts.slice(0,4))if(geldigeSpecialistMelding(melding,rol)&&toegestaan())dep.meld(melding);
    }catch{/* Bron niet bereikbaar: geen ongevraagde foutmelding. */}finally{bezig.delete(rol);}
  };
  const readLock=()=>{
    if(c.signal.aborted||!account||lockKnown||checkingLock||now()-lastLockRead<60_000)return;
    checkingLock=true;lastLockRead=now();const initial=lockRevision;
    void fetcher("/native/screen-lock",{cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(3000)])}).then(r=>r.ok?r.json():null).then(v=>{
      if(!c.signal.aborted&&lockRevision===initial&&typeof v?.locked==="boolean"){locked=v.locked;lockKnown=true;tick();}
    }).catch(()=>{}).finally(()=>{checkingLock=false;});
  };
  const tick=()=>{clearTimeout(timer);if(c.signal.aborted)return;syncNativeNews();readLock();for(const role of verschuldigd(klok,now(),toegestaan(),locked))if(role!=="nieuws"||!dep.nativeNews||locked)void poll(role);timer=window.setTimeout(tick,15_000);};
  const lock=(e:Event)=>{const v=(e as CustomEvent).detail;if(typeof v?.locked==="boolean"){const was=locked;locked=v.locked;lockKnown=true;++lockRevision;if(was&&!locked){klok.nieuws=0;klok.route=0;}tick();}};
  const change=()=>tick();
  const instruction=(e:Event)=>{const v=(e as CustomEvent).detail;if(v?.account!==account||!(v.role==="route"||v.role==="nieuws"))return;klok[v.role as Rol]=0;tick();};
  window.addEventListener("gskin:agent-instruction",instruction);
  window.addEventListener("gskin:screen-lock",lock);document.addEventListener("visibilitychange",change);
  tick();
  return()=>{c.abort();clearTimeout(timer);window.removeEventListener("gskin:screen-lock",lock);window.removeEventListener("gskin:agent-instruction",instruction);document.removeEventListener("visibilitychange",change);};
}
