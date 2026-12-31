"use client";
import {useEffect,useRef,useState} from "react";
import {AudioLines, ExternalLink, Mic, MicOff, ShieldCheck, Wallet, Radio} from "lucide-react";
import {useApp} from "./AppProvider";
import {openAudioContext} from "@/lib/geluid";
import {leesSamKarakter} from "@/lib/sam-karakter";
import {leesPhonicBilling,phonicBillingDisplay,PHONIC_BILLING_EVENT} from "@/lib/phonic-billing";
import {leesPhonicConfig,bewaarPhonicConfig,PHONIC_CONFIG_EVENT,PHONIC_DEFAULT,phonicPost,phonicRemotePost,phonicStatus,budgetPhonic,phonicResetDatum,startPhonic,stopPhonic,usePhonicState,isPhonicActief,type PhonicConfig} from "@/lib/phonic-live";

const card="rounded-2xl border border-[var(--line)] bg-[var(--card)]";
const label="text-[11px] font-medium uppercase tracking-[.15em] text-[var(--muted)]";
const button="glass-chip focus-ring rounded-full px-4 py-2 text-[13px] font-medium text-[var(--ink)] disabled:opacity-40";
const input="sam-bewerkbaar w-full rounded-xl border border-[var(--line)] bg-transparent p-2.5 text-[14px]";
const accent="var(--atelier-accent,var(--blue))";
const formatDollar=(v:number)=>new Intl.NumberFormat("nl-NL",{style:"currency",currency:"USD"}).format(v);
function Toggle({title,sub,on,disabled,onChange}:{title:string;sub:string;on:boolean;disabled?:boolean;onChange:()=>void}) {
  return <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-3">
    <div><div className="text-[14px] font-medium">{title}</div><div className="text-[12px] leading-snug text-[var(--muted)]">{sub}</div></div>
    <button type="button" aria-label={title} aria-checked={on} role="switch" disabled={disabled} onClick={onChange} className="focus-ring relative h-7 w-12 shrink-0 rounded-full border border-[var(--line)] disabled:opacity-40" style={{background:on?accent:"var(--line)"}}><span aria-hidden className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow-sm transition-[left]" style={{left:on?24:3}}/></button>
  </div>;
}
// This grant is separate from the selected local Phonic configuration and
// the older Tailscale pairing. Native Keychain is the only persistence.
function PhonicLiveGrant({owner,configured,phonicAan,actief}:{owner:string;configured:boolean;phonicAan:boolean;actief:boolean}){
  const [enabled,setEnabled]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[melding,setMelding]=useState("");
  const request=useRef<AbortController|null>(null),alive=useRef(true);
  async function vraag(next?:boolean){
    if(request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setMelding("");
    try{
      const r=await fetch(next===undefined?"/native/phonic-remote/live-grant-status":"/native/phonic-remote/live-grant",{
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",
        body:JSON.stringify({account:owner,...(next===undefined?{}:{enabled:next})}),
        signal:AbortSignal.any([c.signal,AbortSignal.timeout(15000)])
      });
      const data=await r.json().catch(()=>null);
      if(!r.ok||typeof data?.enabled!=="boolean")throw Error(typeof data?.error==="string"?data.error:"Web- en mobiele toegang is niet beschikbaar.");
      if(next!==undefined&&data.enabled!==next)throw Error("De wijziging is niet bevestigd. Controleer de toegang opnieuw.");
      if(c.signal.aborted||!alive.current)return;
      setEnabled(data.enabled);
      if(next!==undefined)setMelding(next?"Toegang toegestaan. Alleen een bewuste belactie start een gesprek.":"Toegang ingetrokken.");
    }catch(e){if(!c.signal.aborted&&alive.current)setMelding((next===false?"Intrekken niet bevestigd. ":"")+(e instanceof Error?e.message:"Controleer de lokale verbinding en Sleutelhanger."));}
    finally{if(request.current===c){request.current=null;if(alive.current)setBusy(false);}}
  }
  useEffect(()=>{
    alive.current=true;setEnabled(null);void vraag();
    return()=>{alive.current=false;request.current?.abort();request.current=null;};
  },[owner,configured]);
  return <div className="space-y-2">
    <Toggle title="Phonic via web en mobiel" sub="Uitsluitend je eigen aangemelde Focus-account, realtime via deze Mac en met hetzelfde Phonic-budget. Uit schakelt deze toegang onmiddellijk uit." on={enabled===true}
      disabled={busy||enabled===null||(!enabled&&(!phonicAan||!configured||actief))} onChange={()=>void vraag(!enabled)}/>
    {enabled===true&&!phonicAan&&<p className="px-1 text-[12px] text-[var(--muted)]">Toegang toegestaan; Phonic staat momenteel uit.</p>}
    {melding&&<p role="status" className="px-1 text-[12px] text-[var(--muted)]">{melding}</p>}
    {enabled===null&&!busy&&<button type="button" className={button} onClick={()=>void vraag()}>Toegang opnieuw controleren</button>}
  </div>;
}
function useConfig(account:string) {
  const [config,setConfig]=useState<PhonicConfig>(()=>account?leesPhonicConfig(account):PHONIC_DEFAULT);
  useEffect(()=>{
    const update=()=>setConfig(account?leesPhonicConfig(account):PHONIC_DEFAULT);
    update();window.addEventListener(PHONIC_CONFIG_EVENT,update);
    return()=>window.removeEventListener(PHONIC_CONFIG_EVENT,update);
  },[account]);
  return [config,(patch:Partial<PhonicConfig>)=>{if(account)setConfig(bewaarPhonicConfig(account,patch));}] as const;
}
import {phonicDagBudget} from "@/lib/phonic-budget";
const stateText={idle:"In rust",armed:"Wacht lokaal op ‘Hey Sam’",wake:"Hey Sam herkend",connecting:"Verbinding maken",listening:"Sam luistert",thinking:"Sam denkt",speaking:"Sam spreekt",error:"Niet beschikbaar"} as const;
type PhonicInstellingenView="dashboard"|"settings"|"account"|"conversation";
export function PhonicInstellingen({view}:{view:PhonicInstellingenView}){
  const {desktop,account}=useApp();
  return <PhonicInstellingenPaneel desktop={desktop} owner={account?.email??""} view={view}/>;
}
export function PhonicInstellingenPaneel({desktop,owner,view}:{desktop:boolean;owner:string;view:PhonicInstellingenView}){
  // Legacy dashboard/settings retain every original control; the desktop
  // navigation offers separate account+budget and conversation+audio views.
  const accountView=view==="settings"||view==="account",gesprekView=view==="settings"||view==="conversation",budgetView=view==="dashboard"||view==="account",audioView=view==="dashboard"||view==="conversation";
  const [cfg,save]=useConfig(owner);
  const state=usePhonicState();
  const [credential,setCredential]=useState("");
  const [status,setStatus]=useState<Awaited<ReturnType<typeof phonicStatus>>|null>(null);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [calibrating,setCalibrating]=useState(false);const [calibrationMessage,setCalibrationMessage]=useState("");
  async function calibrateEcho(){
    if(calibrating||state.active)return;
    setCalibrating(true);setCalibrationMessage("Blijf even stil. Focus kalibreert de echo.");
    try{await phonicPost("calibrate",{});for(let i=0;i<48;i++){await new Promise(r=>setTimeout(r,350));const d=await readCalibration();if(d?.calibration_state==="ready"||d?.calibration_state==="failed"){setCalibrationMessage(d.calibration_state==="ready"?"Kalibratie klaar.":"Kalibratie niet gelukt. Probeer het later opnieuw.");return;}}setCalibrationMessage("Kalibratie niet bevestigd. Probeer het later opnieuw.");}catch{setCalibrationMessage("Kalibratie niet gelukt.");}finally{setCalibrating(false);}
  }
  async function readCalibration():Promise<{calibration_state?:string}|null>{try{const r=await fetch("/native/phonic/audio-diagnostics",{cache:"no-store",signal:AbortSignal.timeout(6000)});if(!r.ok)return null;return await r.json();}catch{return null;}}

  const [voices,setVoices]=useState<{id:string;name:string}[]>([]);
  const [previewBusy,setPreviewBusy]=useState(false);
  const preview=useRef<{generation:number;timer:ReturnType<typeof setTimeout>|null;controller:AbortController|null;source:AudioBufferSourceNode|null;cache:Map<string,AudioBuffer>}>({generation:0,timer:null,controller:null,source:null,cache:new Map()});
  function stopPreview(){const q=preview.current;q.generation++;if(q.timer)clearTimeout(q.timer);q.timer=null;q.controller?.abort();q.controller=null;if(q.source){try{q.source.stop();q.source.disconnect();}catch{}q.source=null;}}
  useEffect(()=>()=>{stopPreview();preview.current.cache.clear();},[owner,view]);
  useEffect(()=>{if(state.active){stopPreview();setPreviewBusy(false);}},[state.active]);
  function chooseVoice(voice:string){
    if(!owner||voice===cfg.voice)return;save({voice});setError("");
    if(!desktop||!status?.configured)return;
    stopPreview();const q=preview.current,generation=q.generation;setPreviewBusy(true);
    // Unlock the pre-existing app audio path in the selection gesture, not a native input/output engine.
    const context=openAudioContext();if(!context){setPreviewBusy(false);setError("De audio-uitvoer is niet beschikbaar.");return;}
    void context.resume().catch(()=>{});
    q.timer=setTimeout(async()=>{
      q.timer=null;const controller=new AbortController();q.controller=controller;
      try{
        let buffer=q.cache.get(voice);if(!buffer){
          const response=await fetch("/native/phonic/voice-preview",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,voice,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay}),cache:"no-store",signal:controller.signal});
          if(!response.ok)throw Error((await response.json().catch(()=>null))?.error??"Stemvoorbeeld niet beschikbaar.");
          buffer=await context.decodeAudioData(await response.arrayBuffer());q.cache.set(voice,buffer);if(q.cache.size>8)q.cache.delete(q.cache.keys().next().value!);
        }
        if(controller.signal.aborted||q.generation!==generation||isPhonicActief())return;
        await context.resume();if(controller.signal.aborted||q.generation!==generation)return;
        const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);q.source=source;
        source.onended=()=>{source.disconnect();if(q.generation===generation){q.source=null;setPreviewBusy(false);}};source.start();
        void refresh().catch(()=>{});
      }catch(e){if(!controller.signal.aborted&&q.generation===generation){setError(e instanceof Error?e.message:"Stemvoorbeeld niet beschikbaar.");setPreviewBusy(false);}}
      finally{if(q.controller===controller)q.controller=null;}
    },400);
  }
  const [pairCode,setPairCode]=useState("");const [pairMessage,setPairMessage]=useState("");
  const [privateDashboardEnabled,setPrivateDashboardEnabled]=useState(false);
  async function dashboardPermission(enabled?:boolean){try{const r=await fetch("/native/phonic-remote/dashboard",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,...(enabled===undefined?{}:{enabled})}),cache:"no-store"});const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||"Privé dashboardtoegang niet beschikbaar.");setPrivateDashboardEnabled(data.enabled===true);if(enabled!==undefined)setPairMessage(enabled?"Privé Focus-dashboard toegestaan voor de huidige koppeling.":"Privé dashboardtoegang ingetrokken.");}catch(e){if(enabled!==undefined)setPairMessage(e instanceof Error?e.message:"Privé dashboardtoegang niet beschikbaar.");}}
  useEffect(()=>{if(view!=="account"&&desktop&&cfg.enabled&&cfg.mobile&&owner)void dashboardPermission();else setPrivateDashboardEnabled(false);},[desktop,cfg.enabled,cfg.mobile,owner,view]);
  async function pairMobile(revoke=false){
    setError("");setPending(true);setPairMessage("");
    try{await phonicRemotePost("config",{account:owner,enabled:cfg.enabled&&cfg.mobile,live_enabled:cfg.enabled,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});const r=await phonicRemotePost<{token?:string;paired:boolean}>("pair",{account:owner,revoke});setPairCode(r.token??"");setPrivateDashboardEnabled(false);setPairMessage(revoke?"Koppelcode ingetrokken.":"Kopieer deze code naar je iPhone. Deel hem niet met anderen.");}
    catch(e){setError(e instanceof Error?e.message:"Koppeling mislukt.");}finally{setPending(false)}
  }
  const [mailNotices,setMailNotices]=useState(()=>owner?leesPhonicBilling(owner):[]);
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{
    const update=()=>{setMailNotices(owner?leesPhonicBilling(owner):[]);setNow(new Date());};
    update();window.addEventListener(PHONIC_BILLING_EVENT,update);
    // Local clock only, no request. A passed reset updates on the open page.
    const t=window.setInterval(()=>setNow(new Date()),60000);
    return()=>{clearInterval(t);window.removeEventListener(PHONIC_BILLING_EVENT,update);};
  },[owner]);
  const mailBudget=phonicBillingDisplay(mailNotices,now);
  // A dated provider notice starts a new *display* period once it takes
  // effect. The native session cap still uses the user's explicit reset day.
  const displayResetDay=mailBudget.passed&&mailBudget.reset?Number(mailBudget.reset.slice(8,10)):cfg.resetDay;
  useEffect(()=>{
    if(!desktop||!owner){setStatus(null);return;}
    setStatus(null);const c=new AbortController();let timer:number|undefined;
    const load=()=>{if(c.signal.aborted||document.visibilityState!=="visible")return;void phonicStatus(owner,displayResetDay,c.signal).then(s=>{if(c.signal.aborted)return;setStatus(s);const daily=phonicDagBudget(s);window.clearTimeout(timer);const next=daily?Math.max(1000,daily.reset-Date.now()+250):60_000;timer=window.setTimeout(load,state.active?Math.min(next,15000):next);}).catch(()=>{});};
    const zicht=()=>{window.clearTimeout(timer);if(document.visibilityState==="visible")load();};
    document.addEventListener("visibilitychange",zicht);load();
    return()=>{c.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",zicht);};
  },[desktop,owner,displayResetDay,state.active]);
  useEffect(()=>{setCredential("");setVoices([]);setError("");},[owner]);
  const refresh=async()=>{if(owner)setStatus(await phonicStatus(owner,displayResetDay));};
  async function keyAction(remove=false){
    if(!owner||pending)return;setPending(true);setError("");
    try{
      await phonicPost("credentials",{account:owner,...(remove?{remove:true}:{key:credential.trim()})},AbortSignal.timeout(120000));
      setCredential("");if(remove){save({enabled:false,wake:false,delen:false,mobile:false});setVoices([]);setPairCode("");}
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Opslaan mislukt.");}finally{setPending(false);}
  }
  async function unlockKeychain(){
    if(!owner||pending)return;setPending(true);setError("");
    try{const r=await phonicPost<{configured:boolean;pairing_access:string}>("unlock",{account:owner},AbortSignal.timeout(120000));await refresh();
      if(cfg.enabled){await phonicPost("wake",{account:owner,enabled:cfg.wake,memory:cfg.memory});await phonicRemotePost("config",{account:owner,enabled:cfg.mobile,live_enabled:true,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});}
      setError(r.pairing_access==="locked"?"Phonic-sleutel toegankelijk. De iPhone-koppeling wacht nog op Sleutelhanger-toestemming.":"Sleutelhanger toegankelijk. Je bestaande gegevens zijn behouden.");
    }catch(e){setError(e instanceof Error?e.message:"Sleutelhanger niet beschikbaar.");}finally{setPending(false);}
  }
  async function loadVoices(){
    setPending(true);setError("");
    try{const r=await phonicPost<{voices:{id:string;name:string}[]}>("voices",{account:owner});setVoices(r.voices);await refresh();}
    catch(e){setError(e instanceof Error?e.message:"Stemmen niet beschikbaar.");}finally{setPending(false);}
  }
  const b=status&&typeof status.estimated_seconds==="number"&&Number.isFinite(status.estimated_seconds)&&status.estimated_seconds>=0?budgetPhonic(status.estimated_seconds,cfg.limitMinutes):null;
  const dag=phonicDagBudget(status,now.getTime());
  const reset=phonicResetDatum(cfg.resetDay,now);
  const resetLabel=reset.toLocaleString("nl-NL",{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"});
  const blocked=!desktop||!owner;
  return <section className="space-y-3" aria-label="Phonic-1.1">
    <p className={label+" px-1"}>Live spraak · Focus 3.0</p>
    <div className={card+" p-4 space-y-3"}>
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--line)]" style={{color:accent}}><AudioLines size={22}/></div>
        <div className="min-w-0 flex-1"><h3 className="text-[20px] font-semibold tracking-tight">Phonic-1.1</h3><div className="mt-1 text-[12px] text-[var(--muted)]">Realtime gesprek · gedeeld geheugen met Hermes</div></div>
        <span className="rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] text-[var(--muted)]">{cfg.enabled?stateText[state.state]:"Uit"}</span>
      </div>
      {blocked?<p className="text-[13px] text-[var(--muted)]">Phonic is beschikbaar in de Mac-app met een aangemeld Focus-account.</p>:(accountView||gesprekView)?<>
        {accountView&&<div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2"><p className="text-[14px] font-medium">Phonic-account</p><span className="text-[11px] text-[var(--muted)]">{status?.configured?"Sleutel opgeslagen":status?.credential_state==="locked"?"Sleutelhanger vergrendeld":status?"Niet gekoppeld":"Controleren…"}</span></div>
          {status?.credential_state==="locked"&&<p className="text-[12px] text-[var(--muted)]">De bestaande sleutel is niet gewist. macOS vraagt na een gewijzigde app-handtekening opnieuw om toestemming.</p>}
          {status&&<button type="button" className={button} disabled={pending||state.active} onClick={()=>void unlockKeychain()}>Sleutelhanger ontgrendelen</button>}
          <label className="block text-[12px] text-[var(--muted)]" htmlFor="phonic-key">API-sleutel</label>
          <input id="phonic-key" className={input} type="password" autoComplete="new-password" spellCheck={false} value={credential} onChange={e=>setCredential(e.target.value)} placeholder={status?.configured?"••••••••••••••••":"ph_…"} disabled={state.active||pending}/>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!credential.trim()||pending||state.active} onClick={()=>void keyAction()}>Sleutel opslaan</button>
            {status?.configured&&<button type="button" className={button} disabled={pending||state.active} onClick={()=>void keyAction(true)}>Verwijderen</button>}
            <a href="https://phonic.ai" target="_blank" rel="noreferrer" className={button+" inline-flex items-center gap-1.5"}>Phonic-account <ExternalLink size={12}/></a>
          </div>
          <p className="text-[11px] text-[var(--muted)]">De sleutel wordt uitsluitend in je macOS-sleutelhanger opgeslagen; nooit in Supabase of de browseropslag.</p>
        </div>}
        {gesprekView&&<>
        <Toggle title="Phonic gebruiken" sub="De enige stem voor gesprekken, briefings en meldingen." on={cfg.enabled} disabled={!status?.configured||pending} onChange={()=>save({enabled:!cfg.enabled,wake:cfg.enabled?false:cfg.wake})}/>
        <Toggle title="‘Hey Sam’ herkennen" sub="Met expliciete macOS-toestemming; uitsluitend een lokaal model voor het wake-woord." on={cfg.wake&&cfg.enabled} disabled={!cfg.enabled||state.active} onChange={()=>save({wake:!cfg.wake})}/>
        <Toggle title="Het Brein gebruiken tijdens gesprekken" sub="Belangrijke feiten na afloop lokaal verwerken; alleen passende herinneringen op een concrete vraag teruggeven aan Phonic." on={cfg.memory} disabled={!cfg.enabled||state.active} onChange={()=>save({memory:!cfg.memory})}/>
        <PhonicLiveGrant key={owner} owner={owner} configured={status?.configured===true} phonicAan={cfg.enabled} actief={state.active}/>
        <Toggle title="Mobiel bellen via Tailscale" sub="Privétoegang voor je eigen iPhone. De Phonic-sleutel, het budget en Het Brein blijven op deze Mac." on={cfg.mobile} disabled={!cfg.enabled||!status?.configured||state.active} onChange={()=>{save({mobile:!cfg.mobile});setPairCode("");setPairMessage("");}}/>
        {cfg.enabled&&cfg.mobile&&<div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
          <p className="text-[14px] font-medium">Koppel je iPhone</p>
          <p className="text-[12px] text-[var(--muted)]">Installeer Tailscale op Mac en iPhone, meld beide aan op hetzelfde privé-netwerk. Deel uitsluitend de lokale poort 47191 met Tailscale Serve (niet Funnel).</p>
          <code className="text-[11px] break-all text-[var(--muted)]">tailscale serve --bg http://127.0.0.1:47191</code>
          <p className="text-[12px] text-[var(--muted)]">Voer het HTTPS-adres dat Tailscale toont en onderstaande koppelcode één keer in bij de Sam-knop op je iPhone.</p>
          <div className="flex flex-wrap gap-2"><button className={button} disabled={pending||state.active} onClick={()=>void pairMobile()}>Nieuwe koppelcode</button><button className={button} disabled={pending||state.active} onClick={()=>void pairMobile(true)}>Intrekken</button></div>
          {pairCode&&<div className="flex items-center gap-2"><input className={input+" min-w-0 flex-1"} type="password" readOnly value={pairCode} aria-label="Koppelcode voor iPhone"/><button className={button} onClick={()=>void navigator.clipboard.writeText(pairCode).then(()=>setPairMessage("Koppelcode gekopieerd.")).catch(()=>setPairMessage("Selecteer en kopieer de code handmatig."))}>Kopieer</button></div>}
          <Toggle title="Privé Focus-dashboard op iPhone" sub="Alleen de huidige gekoppelde iPhone mag het bestaande Focus-dashboard via deze Mac openen. Ingetrokken bij nieuwe koppeling." on={privateDashboardEnabled} disabled={pending||state.active} onChange={()=>void dashboardPermission(!privateDashboardEnabled)}/>
          {pairMessage&&<p role="status" className="text-[12px] text-[var(--muted)]">{pairMessage}</p>}
        </div>}
        <Toggle title="Focus-gegevens delen" sub="Beperkte gespreksfeiten en bevestigde meldingsfeiten; geen volledige mailteksten, bijlagen, IBAN of tokens." on={cfg.delen} disabled={!cfg.enabled||state.active} onChange={()=>save({delen:!cfg.delen})}/>
        <div className="rounded-xl border border-[var(--line)] p-3"><label htmlFor="phonic-voice" className="text-[14px] font-medium">Stem van Sam</label>
          <div className="mt-2 flex gap-2"><select id="phonic-voice" className={input+" min-w-0 flex-1"} value={cfg.voice} disabled={state.active} onChange={e=>chooseVoice(e.target.value)}>
            {(voices.length?([...(voices.some(v=>v.id===cfg.voice)?[]:[{id:cfg.voice,name:cfg.voice}]),...voices]):Array.from(new Set([cfg.voice,"sabrina","hana","alice","michelle","stella","gina","mei"])).map(id=>({id,name:id.charAt(0).toUpperCase()+id.slice(1)}))).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
          </select><button type="button" className={button+" shrink-0"} disabled={!status?.configured||pending||state.active} onClick={()=>void loadVoices()}>Laad stemmen</button></div>
          <p className="mt-2 text-[11px] text-[var(--muted)]">{previewBusy?"Stemvoorbeeld wordt afgespeeld…":"Bij een nieuwe keuze hoor je één korte Nederlandse voorbeeldzin."}</p>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" className={button+" inline-flex items-center gap-2"} disabled={!cfg.enabled||!status?.configured||previewBusy} onClick={state.active?stopPhonic:startPhonic}>{state.active?<><MicOff size={15}/> Stop gesprek</>:<><Mic size={15}/> Start gesprek</>}</button>
        {cfg.enabled&&cfg.wake&&!state.armed&&!state.active&&<button type="button" className={button} onClick={()=>void phonicPost("wake",{account:owner,enabled:true}).catch(e=>setError(e.message))}><Radio size={14} className="inline"/> Heractiveer ‘Hey Sam’</button>}</div>
        </>}
        {(error||state.message)&&<p role="status" className="text-[12px] text-[var(--muted)]">{error||state.message}</p>}
      </>:<p className="text-[13px] text-[var(--muted)]">{status?.configured?"Phonic-account gekoppeld":status?.credential_state==="locked"?"Sleutelhanger vergrendeld · open Instellingen":status?"Nog niet gekoppeld":"Account controleren…"}{state.message?` · ${state.message}`:""}</p>}
      {gesprekView&&<p className="flex gap-2 text-[12px] text-[var(--muted)] leading-relaxed"><ShieldCheck size={16} className="shrink-0"/> Phonic Starter bewaart gesprekken standaard. De live route stuurt audio en het karakter naar Phonic; alleen relevante persoonlijke herinneringen met Het Brein ingeschakeld en geselecteerde Focus-feiten met de aparte toestemming hierboven worden gedeeld. Lokale briefings en meldingen gebruiken deze route niet. <a className="underline" href="https://docs.phonic.ai/docs/platform/retention" target="_blank" rel="noreferrer">Privacy</a></p>}
    </div>
    {!blocked&&audioView&&<div className={card+" p-4 space-y-3"}>
      <h4 className="text-[17px] font-semibold">Geluid</h4>
      <button type="button" className={button} disabled={state.active||calibrating} onClick={()=>void calibrateEcho()}>{calibrating?"Kalibreert…":"Kalibreer echo"}</button>
      {calibrationMessage&&<p role="status" className="text-[12px] text-[var(--muted)]">{calibrationMessage}</p>}
    </div>}
    {!blocked&&budgetView&&<div className={card+" p-4 space-y-3"}>
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Wallet size={19} style={{color:accent}}/><h4 className="text-[17px] font-semibold">Maandbudget</h4></div><span className="text-[11px] text-[var(--muted)]">Starter · USD</span></div>
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <div className="flex justify-between gap-2 text-[13px]"><span className="font-medium">Dagverbruik · lokale verbindingstijd</span><strong>{dag?`${(dag.seconds/60).toFixed(1).replace(".",",")} / 14 min.`:"Nog niet beschikbaar"}</strong></div>
        <div role="progressbar" aria-label="Lokaal gemeten dagverbruik" aria-valuemin={0} aria-valuemax={100} aria-valuenow={dag?Math.round(dag.ratio*100):undefined} className="h-1 overflow-hidden rounded-full bg-[var(--line)]"><span className="block h-full rounded-full bg-[var(--muted)]" style={{width:`${(dag?.ratio??0)*100}%`}}/></div>
        <p className="text-[11px] text-[var(--muted)]">Lokale verbindingstijd inclusief stemvoorbeelden, zonder aftrek van geschatte stiltekorting. Dagelijks vanaf 05:00 Nederlandse tijd; geen daglimiet. Geen officiële facturatiemeting.{dag?.availableSince?` Eerste meting: ${new Date(dag.availableSince).toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}.`:""}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat verbruikt</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.spent):"—"}</div><p className="text-[11px] text-[var(--muted)]">{b?b.minutes.toFixed(1).replace(".",",")+" geschat factureerbare min.":"Nog niet geladen"}</p></div>
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat restant van ingestelde $30</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.remaining):"—"}</div><p className="text-[11px] text-[var(--muted)]">$0,07 per minuut · geen werkelijk creditsaldo</p></div>
      </div>
      <p className="text-[12px] text-[var(--muted)]">De lokale bedragen zijn schattingen voor je ingestelde budget, niet je werkelijke Phonic-tegoed of factuur. Het officiële Phonic-account is leidend.</p>
      {displayResetDay!==cfg.resetDay&&<p className="text-[11px] text-[var(--muted)]">De meter volgt de aangekondigde resetdag uit e-mail; de veiligheidslimiet blijft op je handmatig ingestelde resetdag staan.</p>}
      <div role="progressbar" aria-label="Geschat maandverbruik" aria-valuemin={0} aria-valuemax={30} aria-valuenow={b?Math.min(30,b.spent):undefined} className="h-2 overflow-hidden rounded-full bg-[var(--line)]"><span className="block h-full rounded-full" style={{width:`${(b?.ratio??0)*100}%`,background:accent}}/></div>
      {(mailBudget.reset||mailBudget.balance!==undefined||mailBudget.confirmedResetAt)&&<div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <p className={label}>Phonic · laatste billingmail</p>
        {mailBudget.reset&&<div className="flex justify-between gap-2 text-[13px]"><span>{mailBudget.passed?"Nieuwe periode volgens e-mail":"Aangekondigde reset"}</span><span>{new Date(mailBudget.reset+"T12:00:00Z").toLocaleDateString("nl-NL",{day:"numeric",month:"long",year:"numeric",timeZone:"Europe/Amsterdam"})}</span></div>}
        {mailBudget.balance!==undefined&&<div className="flex justify-between gap-2 text-[13px]"><span>Gemeld saldo</span><strong>{formatDollar(mailBudget.balance)}</strong></div>}
        {mailBudget.balanceReceivedAt&&<p className="text-[11px] text-[var(--muted)]">Bericht ontvangen {new Date(mailBudget.balanceReceivedAt).toLocaleDateString("nl-NL")}.</p>}
        {mailBudget.passed&&mailBudget.balance===undefined&&<p className="text-[12px] text-[var(--muted)]">Het oude gemelde saldo is vervallen en de lokale schatting volgt de nieuwe periode. Wacht op bevestiging van het nieuwe saldo.</p>}
        <p className="text-[11px] text-[var(--muted)]">Overgenomen uit de mail, niet live gecontroleerd bij Phonic. De onafhankelijke veiligheidslimiet wordt nooit door mail verruimd.</p>
      </div>}
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <div className="flex justify-between gap-2"><span className="text-[13px] font-medium">Volgende lokale reset</span><span className="text-[13px]">{resetLabel}</span></div>
      </div>
      <p className="text-[12px] text-[var(--muted)]">Veiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)}). De veiligheidslimiet blijft conservatief. De schatting rekent 95% korting op stilte na tien seconden; eerdere gesprekken zonder meting tellen volledig. {status&&"Verbindingstijd: "+((status.connected_seconds??status.used_seconds)/60).toFixed(1).replace(".",",")+" min."}</p>
      {error&&<p role="status" className="text-[12px] text-[var(--muted)]">{error}</p>}
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={()=>void refresh().catch(e=>setError(e.message))}>Ververs lokale meter</button><a href="https://phonic.co/" target="_blank" rel="noreferrer" className={button+" inline-flex items-center gap-1.5"}>Officiële billing <ExternalLink size={12}/></a></div>
    </div>}
    {!blocked&&accountView&&<div className={card+" p-4 space-y-3"}>
      <h4 className="text-[17px] font-semibold">Budgetinstellingen</h4>
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--muted)]">Dag van de maand (UTC) <select className="rounded-lg border border-[var(--line)] bg-transparent p-1.5 text-[var(--ink)]" value={cfg.resetDay} disabled={state.active} onChange={e=>save({resetDay:Number(e.target.value)})}>{Array.from({length:31},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>
        <p className="text-[11px] text-[var(--muted)]">Stel de dag in op basis van je Phonic Billing-scherm. De officiële accountreset wordt niet door de openbare API gemeld. Expliciete reset- en saldomeldingen uit Phonic-mail verschijnen hierboven automatisch.</p>
      </div>
      <label className="block text-[13px] font-medium" htmlFor="phonic-limit">Veiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)})</label>
      <input id="phonic-limit" aria-label="Phonic maandlimiet in minuten" type="range" min={1} max={428} step={1} value={cfg.limitMinutes} disabled={state.active} onChange={e=>save({limitMinutes:Number(e.target.value)})} className="w-full"/>
      <p className="text-[12px] text-[var(--muted)]">De budgetmeter schat de factureerbare tijd apart van de conservatieve veiligheidslimiet. Op de Mac sluit Sam een gesprek na acht seconden zonder nieuwe spraak, behalve als jij of Sam spreekt of Sam nadenkt. Een sessie stopt na maximaal vijf minuten of eerder bij de maandlimiet. Gebruik buiten Focus en werkelijk accounttegoed staan alleen in het Phonic-dashboard. {state.active&&"Tijdens een actief gesprek wordt de gereserveerde duur meegeteld."}</p>
    </div>}
  </section>;
}
