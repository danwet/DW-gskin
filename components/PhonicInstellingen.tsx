"use client";
import {useEffect,useRef,useState} from "react";
import {AudioLines, ExternalLink, Mic, MicOff, ShieldCheck, Wallet, Radio} from "lucide-react";
import {useApp} from "./AppProvider";
import {openAudioContext} from "@/lib/geluid";
import {leesSamKarakter} from "@/lib/sam-karakter";
import FishRealtimeSettings from "@/components/FishRealtimeSettings";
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
import {zetPhonicDagBeleid,verversPhonicDag} from "@/lib/phonic-dagstatus";
import {phonicDagBudget,phonicBudgetRefreshDelay,phonicTopupCents,phonicTopupIntent} from "@/lib/phonic-budget";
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
  const statusRefresh=useRef<(()=>Promise<void>)|null>(null);
  const [statusProbleem,zetStatusProbleem]=useState(false);const [statusBezig,zetStatusBezig]=useState(false);
  const actiefRef=useRef(state.active);actiefRef.current=state.active;const vorigeActief=useRef(state.active);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [dagBeleidBezig,zetDagBeleidBezig]=useState(false);
  const [historieBezig,zetHistorieBezig]=useState(false),[historieMelding,zetHistorieMelding]=useState("");const historieSlot=useRef(false);
  useEffect(()=>{zetHistorieMelding("");},[owner]);
  async function vulDagGebruikAan(){if(!desktop||!owner||historieSlot.current||status?.daily_history_eligible!==true||status.daily_history_imported===true)return;historieSlot.current=true;zetHistorieBezig(true);zetHistorieMelding("");try{const r=await phonicPost<{daily_history_imported?:boolean;daily_historical_minimum_seconds?:number}>("import-daily-history",{account:owner,reset_day:cfg.resetDay},AbortSignal.timeout(15000));if(r.daily_history_imported!==true||typeof r.daily_historical_minimum_seconds!=="number"||!Number.isFinite(r.daily_historical_minimum_seconds)||r.daily_historical_minimum_seconds<0)throw Error("Aanvulling niet bevestigd.");zetHistorieMelding("De aantoonbare eerdere verbindingstijd van vandaag is aangevuld. Dit is een ondergrens, geen exacte providerrekening.");verversPhonicDag();await refresh().catch(()=>{});}catch{zetHistorieMelding("Aanvulling niet bevestigd. Controleer de huidige dagmeter; probeer zo nodig dezelfde aanvulling opnieuw.");}finally{historieSlot.current=false;zetHistorieBezig(false);}}

  const [topupBedrag,zetTopupBedrag]=useState(""),[topupVraag,zetTopupVraag]=useState<number|null>(null),[topupBezig,zetTopupBezig]=useState(false),[topupMelding,zetTopupMelding]=useState("");
  const [topupIntent,zetTopupIntent]=useState<ReturnType<typeof phonicTopupIntent>>(null);
  const topupKey=(account:string)=>"gskin-phonic-topup-intent:"+account.trim().toLowerCase();
  const topupOwner=useRef(owner);topupOwner.current=owner;const topupSerial=useRef<string|null>(null);
  useEffect(()=>{zetTopupVraag(null);zetTopupBedrag("");zetTopupMelding("");zetTopupBezig(false);try{zetTopupIntent(phonicTopupIntent(JSON.parse(localStorage.getItem(topupKey(owner))??"null")));}catch{zetTopupIntent(null);}},[owner]);
  async function registreerTopup(){
    if(!desktop||!owner||topupBezig||topupSerial.current||topupVraag===null)return;
    const intent=topupIntent??{id:crypto.randomUUID(),amount_cents:topupVraag,reset_day:cfg.resetDay,period_end:phonicResetDatum(cfg.resetDay).getTime()};if(intent.amount_cents!==topupVraag||intent.reset_day!==cfg.resetDay||intent.period_end<=Date.now())return;
    topupSerial.current=intent.id;zetTopupVraag(null);zetTopupBezig(true);zetTopupMelding("");
    try{localStorage.setItem(topupKey(owner),JSON.stringify(intent));}catch{zetTopupMelding("De registratie kon niet veilig worden vastgelegd. Er is niets verstuurd.");zetTopupBezig(false);topupSerial.current=null;return;}
    zetTopupIntent(intent);
    try{
      const r=await phonicPost<{registered_id?:string;registered_amount_cents?:number;topup_registered_cents?:number;topup_registered_seconds?:number;daily_target_seconds?:number}>("register-top-up",{account:owner,reset_day:intent.reset_day,id:intent.id,amount_cents:intent.amount_cents},AbortSignal.timeout(8000));
      if(r.registered_id!==intent.id||r.registered_amount_cents!==intent.amount_cents)throw Error("Registratie niet bevestigd.");
      localStorage.removeItem(topupKey(owner));if(topupOwner.current!==owner)return;
      zetTopupIntent(null);zetTopupBedrag("");zetTopupMelding("Extra gekochte credits zijn lokaal geregistreerd. Dit is geen betaling.");verversPhonicDag();await refresh().catch(()=>{});
    }catch{if(topupOwner.current===owner)zetTopupMelding("Registratie niet bevestigd. Probeer dezelfde registratie opnieuw; koop geen extra credits vanwege dit bericht.");}
    finally{if(topupSerial.current===intent.id)topupSerial.current=null;if(topupOwner.current===owner)zetTopupBezig(false);}
  }
  async function dagBeleid(enabled:boolean){if(!desktop||!owner||dagBeleidBezig)return;zetDagBeleidBezig(true);setError("");try{const r=await phonicPost<{daily_silence_enabled?:boolean;daily_auto_speech_paused?:boolean}>("daily-budget-policy",{account:owner,enabled});if(r.daily_silence_enabled!==enabled)throw Error("Dagbudgetbeleid niet bevestigd.");zetPhonicDagBeleid(owner,enabled);setStatus(s=>s?{...s,daily_silence_enabled:enabled,daily_auto_speech_paused:r.daily_auto_speech_paused}:s);await refresh();}catch(e){setError(e instanceof Error?e.message:"Dagbudgetbeleid niet opgeslagen.");}finally{zetDagBeleidBezig(false);}}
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
  // Local allowance and registered top-ups use one configured period; provider notices remain separate.
  const displayResetDay=cfg.resetDay;
  useEffect(()=>{
    if(!desktop||!owner){setStatus(null);zetStatusProbleem(false);zetStatusBezig(false);return;}
    setStatus(null);zetStatusProbleem(false);const c=new AbortController();let timer:number|undefined,request:Promise<void>|null=null,lastRead=0,failures=0,validMonthThrough=0;
    const visible=()=>!c.signal.aborted&&document.visibilityState==="visible";
    const plan=(delay:number)=>{window.clearTimeout(timer);if(visible())timer=window.setTimeout(()=>void load().catch(()=>{}),delay);};
    const retry=()=>{failures++;if(failures<=3)plan([30_000,60_000,120_000][failures-1]);};
    const load=(explicit=false):Promise<void>=>{
      if(c.signal.aborted||(!explicit&&!visible()))return Promise.resolve();
      if(request)return request;
      window.clearTimeout(timer);lastRead=Date.now();zetStatusBezig(true);if(validMonthThrough&&lastRead>=validMonthThrough)setStatus(null);const monthAtStart=phonicResetDatum(displayResetDay,new Date(lastRead)).getTime();
      request=phonicStatus(owner,displayResetDay,AbortSignal.any([c.signal,AbortSignal.timeout(8000)]),cfg.limitMinutes).then(s=>{
        if(c.signal.aborted)return;
        const moment=Date.now();
        if(moment>=monthAtStart){setStatus(null);plan(1000);return;}
        validMonthThrough=monthAtStart;setStatus(s);const onbeschikbaar=s.usage_available===false||s.credential_state==="unavailable";zetStatusProbleem(onbeschikbaar);if(onbeschikbaar)retry();else{failures=0;plan(phonicBudgetRefreshDelay(s,monthAtStart,moment,actiefRef.current));}
      }).catch(e=>{if(!c.signal.aborted){setStatus(null);zetStatusProbleem(true);retry();}throw e;}).finally(()=>{request=null;if(!c.signal.aborted)zetStatusBezig(false);});
      return request;
    };
    const forced=async()=>{if(request)await request.catch(()=>{});if(!c.signal.aborted){failures=0;await load(true);}};
    statusRefresh.current=forced;
    const wake=()=>{if(!visible()){window.clearTimeout(timer);return;}failures=0;if(!request){if(Date.now()-lastRead>=1000)void load().catch(()=>{});else plan(1000);}};
    document.addEventListener("visibilitychange",wake);window.addEventListener("focus",wake);void load(true).catch(()=>{});
    return()=>{c.abort();statusRefresh.current=null;window.clearTimeout(timer);document.removeEventListener("visibilitychange",wake);window.removeEventListener("focus",wake);};
  },[desktop,owner,displayResetDay,cfg.limitMinutes]);
  useEffect(()=>{if(vorigeActief.current===state.active)return;vorigeActief.current=state.active;void statusRefresh.current?.().catch(()=>{});},[state.active]);
  useEffect(()=>{setCredential("");setVoices([]);setError("");},[owner]);
  const refresh=async()=>{await statusRefresh.current?.();};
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
  const nominal=30+(typeof status?.topup_registered_cents==="number"&&status.topup_registered_cents>=0?status.topup_registered_cents/100:0);
  const b=status&&typeof status.estimated_seconds==="number"&&Number.isFinite(status.estimated_seconds)&&status.estimated_seconds>=0?budgetPhonic(status.estimated_seconds,cfg.limitMinutes,nominal):null;
  const dag=phonicDagBudget(status,now.getTime());
  const topupVerlopen=!!topupIntent&&(topupIntent.period_end<=now.getTime()||topupIntent.reset_day!==cfg.resetDay);
  const reset=phonicResetDatum(cfg.resetDay,now);
  const resetLabel=reset.toLocaleString("nl-NL",{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Amsterdam"});
  const blocked=!desktop||!owner;
  return <section className="space-y-3" aria-label="Phonic-1.1">
    <p className={label+" px-1"}>Live spraak · Focus 3.0</p>
    {gesprekView&&<FishRealtimeSettings owner={owner} desktop={desktop}/>}
    <div className={card+" p-4 space-y-3"}>
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--line)]" style={{color:accent}}><AudioLines size={22}/></div>
        <div className="min-w-0 flex-1"><h3 className="text-[20px] font-semibold tracking-tight">Phonic-1.1</h3><div className="mt-1 text-[12px] text-[var(--muted)]">Realtime gesprek · gedeeld geheugen met Hermes</div></div>
        <span className="rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] text-[var(--muted)]">{cfg.enabled?stateText[state.state]:"Uit"}</span>
      </div>
      {!blocked&&statusProbleem&&<div role="status" className="rounded-xl border border-[var(--line)] p-3 space-y-2"><p className="text-[13px] text-[var(--muted)]">{status?.credential_state==="unavailable"?"De sleutelstatus kon niet worden gecontroleerd; er is niets gewist.":status?"De lokale gebruiksstatistiek is niet beschikbaar.":"De lokale Phonic-status kon niet worden opgehaald. De sleutelstatus is onbekend; er is niets gewist."}</p><button type="button" className={button} disabled={statusBezig} onClick={()=>void refresh().catch(()=>{})}>{statusBezig?"Controleren…":"Opnieuw proberen"}</button></div>}
      {blocked?<p className="text-[13px] text-[var(--muted)]">Phonic is beschikbaar in de Mac-app met een aangemeld Focus-account.</p>:(accountView||gesprekView)?<>
        {accountView&&<div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2"><p className="text-[14px] font-medium">Phonic-account</p><span className="text-[11px] text-[var(--muted)]">{status?.configured?"Sleutel opgeslagen":status?.credential_state==="locked"?"Sleutelhanger vergrendeld":status?.credential_state==="unavailable"?"Sleutelstatus onbekend":status?"Niet gekoppeld":statusProbleem?"Status niet beschikbaar":"Controleren…"}</span></div>
          {status?.credential_state==="locked"&&<p className="text-[12px] text-[var(--muted)]">De bestaande sleutel is niet gewist. macOS vraagt na een gewijzigde app-handtekening opnieuw om toestemming.</p>}
          {status&&<button type="button" className={button} disabled={pending||state.active} onClick={()=>void unlockKeychain()}>Sleutelhanger ontgrendelen</button>}
          <label className="block text-[12px] text-[var(--muted)]" htmlFor="phonic-key">API-sleutel</label>
          <input id="phonic-key" className={input} type="password" autoComplete="new-password" spellCheck={false} value={credential} onChange={e=>setCredential(e.target.value)} placeholder={status?.configured?"••••••••••••••••":status&&status.configured!==null?"ph_…":"Status onbekend"} disabled={state.active||pending}/>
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
        <div className="flex justify-between gap-2 text-[13px]"><span className="font-medium">Dagverbruik · lokale verbindingstijd</span><strong>{dag?`${(dag.seconds/60).toFixed(1).replace(".",",")} / ${(dag.target/60).toFixed(1).replace(".",",")} min.`:"Nog niet beschikbaar"}</strong></div>
        <div role="progressbar" aria-label="Lokaal gemeten dagverbruik" aria-valuemin={0} aria-valuemax={100} aria-valuenow={dag?Math.round(dag.ratio*100):undefined} className="h-1 overflow-hidden rounded-full bg-[var(--line)]"><span className="block h-full rounded-full bg-[var(--muted)]" style={{width:`${(dag?.ratio??0)*100}%`}}/></div>
        <p className="text-[11px] text-[var(--muted)]">Lokale verbindingstijd inclusief stemvoorbeelden, zonder aftrek van geschatte stiltekorting. Dagelijks vanaf 05:00 Nederlandse tijd; geen daglimiet. Geen officiële facturatiemeting.{dag?.availableSince?` Eerste meting: ${new Date(dag.availableSince).toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}.`:""}</p>
        {status?.daily_history_imported===true&&typeof status.daily_historical_minimum_seconds==="number"&&<p className="text-[11px] text-[var(--muted)]">Eerdere sessies van vandaag: minimaal {(status.daily_historical_minimum_seconds/60).toFixed(1).replace(".",",")} minuten aangevuld uit lokale metingen; geen exacte historische totaalstand.</p>}
        {status?.daily_history_eligible===true&&status.daily_history_imported!==true&&<button type="button" className={button} disabled={historieBezig} onClick={()=>void vulDagGebruikAan()}>{historieBezig?"Aanvullen…":"Gebruik van vandaag aanvullen"}</button>}
        {historieMelding&&<p role="status" className="text-[11px] text-[var(--muted)]">{historieMelding}</p>}
      </div>
      <Toggle title="Stil na daglimiet" sub={dag?`Na ${(dag.target/60).toFixed(1).replace(".",",")} minuten alleen een rood knipperend speakertje als Sam iets heeft. Je kunt zelf blijven bellen.`:"Na het dagelijkse doel alleen een rood knipperend speakertje als Sam iets heeft. Je kunt zelf blijven bellen."} on={status?.daily_silence_enabled!==false} disabled={dagBeleidBezig||typeof status?.daily_silence_enabled!=="boolean"} onChange={()=>void dagBeleid(status?.daily_silence_enabled===false)}/>
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-3">
        <div className="flex justify-between gap-2 text-[13px]"><span className="font-medium">Extra credits geregistreerd</span><strong>{typeof status?.topup_registered_cents==="number"?formatDollar(status.topup_registered_cents/100):"—"}</strong></div>
        <p className="text-[12px] text-[var(--muted)]">Reken alleen al gekochte credits mee in Focus. Je koopt ze zelf bij Phonic. Dit is lokale planning, geen werkelijk creditsaldo.</p>
        {typeof status?.topup_registered_seconds==="number"&&<p className="text-[12px] text-[var(--muted)]">Lokale maandruimte: {((cfg.limitMinutes*60+status.topup_registered_seconds)/60).toFixed(1).replace(".",",")} min. · extra { (status.topup_registered_seconds/60).toFixed(1).replace(".",",")} min. Registratie geldt voor deze lokale periode{status.topup_next_reset_at&&Number.isFinite(Date.parse(status.topup_next_reset_at))?` tot ${new Date(status.topup_next_reset_at).toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}`:""}.</p>}
        <a href="https://phonic.ai/" target="_blank" rel="noreferrer" className={button+" inline-flex items-center gap-1.5"}>Phonic openen (Billing) <ExternalLink size={12}/></a>
        {topupIntent?<p className="text-[12px] text-[var(--muted)]">Nog te bevestigen registratie: {formatDollar(topupIntent.amount_cents/100)}.</p>:<label className="flex items-center justify-between gap-3 text-[13px]">Reeds gekocht bedrag (USD)<input aria-label="Reeds gekochte extra credits in USD" className={input+" !w-28"} inputMode="decimal" value={topupBedrag} disabled={topupBezig} onChange={e=>zetTopupBedrag(e.target.value.slice(0,7))}/></label>}
        {topupVerlopen?<><p role="status" className="text-[12px] text-[var(--muted)]">De eerdere onbevestigde registratie hoort niet bij deze lokale budgetperiode; die wordt niet opnieuw ingestuurd.</p><button type="button" className={button} onClick={()=>{try{localStorage.removeItem(topupKey(owner));zetTopupIntent(null);zetTopupVraag(null);zetTopupMelding("");}catch{}}}>Oude registratie sluiten</button></>:topupVraag===null?<button type="button" className={button} disabled={topupBezig||(topupIntent===null&&phonicTopupCents(topupBedrag)===null)} onClick={()=>zetTopupVraag(topupIntent?.amount_cents??phonicTopupCents(topupBedrag))}>{topupBezig?"Registreren…":topupIntent?"Registratie opnieuw controleren":"Gekochte credits registreren"}</button>:<div role="group" aria-label="Registratie extra credits bevestigen" className="rounded-lg border border-[var(--line)] p-2 space-y-2"><p className="text-[13px]">Bevestig dat je {formatDollar(topupVraag/100)} daadwerkelijk bij Phonic hebt gekocht. Focus registreert dit lokaal en voert geen betaling uit.</p><div className="flex flex-wrap gap-2"><button type="button" autoFocus className={button} onClick={()=>zetTopupVraag(null)}>Annuleren</button><button type="button" className={button} disabled={topupBezig} onClick={()=>void registreerTopup()}>Bevestig aankoop</button></div></div>}
        {topupMelding&&<p role="status" className="text-[12px] text-[var(--muted)]">{topupMelding}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat verbruikt</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.spent):"—"}</div><p className="text-[11px] text-[var(--muted)]">{b?b.minutes.toFixed(1).replace(".",",")+" geschat factureerbare min.":"Nog niet geladen"}</p></div>
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat restant van lokaal {formatDollar(nominal)}</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.remaining):"—"}</div><p className="text-[11px] text-[var(--muted)]">$0,07 per minuut · geen werkelijk creditsaldo</p></div>
      </div>
      <p className="text-[12px] text-[var(--muted)]">De lokale bedragen zijn schattingen voor je ingestelde budget, niet je werkelijke Phonic-tegoed of factuur. Het officiële Phonic-account is leidend.</p>
      <div role="progressbar" aria-label="Geschat maandverbruik" aria-valuemin={0} aria-valuemax={nominal} aria-valuenow={b?Math.min(nominal,b.spent):undefined} className="h-2 overflow-hidden rounded-full bg-[var(--line)]"><span className="block h-full rounded-full" style={{width:`${(b?.ratio??0)*100}%`,background:accent}}/></div>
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
      <p className="text-[12px] text-[var(--muted)]">Basisveiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)}). De veiligheidslimiet blijft conservatief. De schatting rekent 95% korting op stilte na tien seconden; eerdere gesprekken zonder meting tellen volledig. {status&&typeof (status.connected_seconds??status.used_seconds)==="number"&&"Verbindingstijd: "+((status.connected_seconds??status.used_seconds!)/60).toFixed(1).replace(".",",")+" min."}</p>
      {error&&<p role="status" className="text-[12px] text-[var(--muted)]">{error}</p>}
    </div>}
    {!blocked&&accountView&&<div className={card+" p-4 space-y-3"}>
      <h4 className="text-[17px] font-semibold">Budgetinstellingen</h4>
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--muted)]">Dag van de maand (UTC) <select className="rounded-lg border border-[var(--line)] bg-transparent p-1.5 text-[var(--ink)]" value={cfg.resetDay} disabled={state.active} onChange={e=>save({resetDay:Number(e.target.value)})}>{Array.from({length:31},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>
        <p className="text-[11px] text-[var(--muted)]">Stel de dag in op basis van je Phonic Billing-scherm. De officiële accountreset wordt niet door de openbare API gemeld. Expliciete reset- en saldomeldingen uit Phonic-mail verschijnen hierboven automatisch.</p>
      </div>
      <label className="block text-[13px] font-medium" htmlFor="phonic-limit">Basisveiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)})</label>
      <input id="phonic-limit" aria-label="Phonic maandlimiet in minuten" type="range" min={1} max={428} step={1} value={cfg.limitMinutes} disabled={state.active} onChange={e=>save({limitMinutes:Number(e.target.value)})} className="w-full"/>
      <p className="text-[12px] text-[var(--muted)]">De budgetmeter schat de factureerbare tijd apart van de conservatieve veiligheidslimiet. Op de Mac sluit Sam een gesprek na acht seconden zonder nieuwe spraak, behalve als jij of Sam spreekt of Sam nadenkt. Een sessie stopt na maximaal vijf minuten of eerder bij de maandlimiet. Gebruik buiten Focus en werkelijk accounttegoed staan alleen in het Phonic-dashboard. {state.active&&"Tijdens een actief gesprek wordt de gereserveerde duur meegeteld."}</p>
    </div>}
  </section>;
}
