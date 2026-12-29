"use client";
import {useEffect,useState} from "react";
import {AudioLines, ExternalLink, Mic, MicOff, ShieldCheck, Wallet, Radio} from "lucide-react";
import {useApp} from "./AppProvider";
import {leesSamKarakter} from "@/lib/sam-karakter";
import {leesPhonicBilling,phonicBillingDisplay,PHONIC_BILLING_EVENT} from "@/lib/phonic-billing";
import {leesPhonicConfig,bewaarPhonicConfig,PHONIC_CONFIG_EVENT,PHONIC_DEFAULT,phonicPost,phonicRemotePost,phonicStatus,budgetPhonic,phonicResetDatum,startPhonic,stopPhonic,usePhonicState,type PhonicConfig} from "@/lib/phonic-live";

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
function useConfig(account:string) {
  const [config,setConfig]=useState<PhonicConfig>(()=>account?leesPhonicConfig(account):PHONIC_DEFAULT);
  useEffect(()=>{
    const update=()=>setConfig(account?leesPhonicConfig(account):PHONIC_DEFAULT);
    update();window.addEventListener(PHONIC_CONFIG_EVENT,update);
    return()=>window.removeEventListener(PHONIC_CONFIG_EVENT,update);
  },[account]);
  return [config,(patch:Partial<PhonicConfig>)=>{if(account)setConfig(bewaarPhonicConfig(account,patch));}] as const;
}
const stateText={idle:"In rust",armed:"Wacht lokaal op ‘Hey Sam’",wake:"Hey Sam herkend",connecting:"Verbinding maken",listening:"Sam luistert",thinking:"Sam denkt",speaking:"Sam spreekt",error:"Niet beschikbaar"} as const;
export function PhonicBediening(){
  const {desktop,account}=useApp();
  const [cfg]=useConfig(account?.email??"");
  const live=usePhonicState();
  if(!desktop||!cfg.enabled)return null;
  const title=live.active?"Stop live gesprek":live.state==="armed"?"Start een gesprek met Sam, of zeg Hey Sam":"Start live gesprek met Sam";
  return <button type="button" className="glass-chip focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium" title={title} aria-label={title} aria-pressed={live.active} onClick={live.active?stopPhonic:startPhonic} style={{color:live.active?accent:"var(--muted)"}}>
    {live.active?<MicOff size={13}/>:<Mic size={13}/>}<span>{live.active?stateText[live.state]:"Hey Sam"}</span>
  </button>;
}
export function PhonicInstellingen({view}:{view:"dashboard"|"settings"}){
  const {desktop,account}=useApp();
  return <PhonicInstellingenPaneel desktop={desktop} owner={account?.email??""} view={view}/>;
}
export function PhonicInstellingenPaneel({desktop,owner,view}:{desktop:boolean;owner:string;view:"dashboard"|"settings"}){
  const [cfg,save]=useConfig(owner);
  const state=usePhonicState();
  const [credential,setCredential]=useState("");
  const [status,setStatus]=useState<Awaited<ReturnType<typeof phonicStatus>>|null>(null);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [testing,setTesting]=useState(false);const [testResult,setTestResult]=useState("");
  const [voices,setVoices]=useState<{id:string;name:string}[]>([]);
  const [mobileDiagnostic,setMobileDiagnostic]=useState("");
  const [pairCode,setPairCode]=useState("");const [pairMessage,setPairMessage]=useState("");
  const [privateDashboardEnabled,setPrivateDashboardEnabled]=useState(false);
  async function dashboardPermission(enabled?:boolean){try{const r=await fetch("/native/phonic-remote/dashboard",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:owner,...(enabled===undefined?{}:{enabled})}),cache:"no-store"});const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||"Privé dashboardtoegang niet beschikbaar.");setPrivateDashboardEnabled(data.enabled===true);if(enabled!==undefined)setPairMessage(enabled?"Privé Focus-dashboard toegestaan voor de huidige koppeling.":"Privé dashboardtoegang ingetrokken.");}catch(e){if(enabled!==undefined)setPairMessage(e instanceof Error?e.message:"Privé dashboardtoegang niet beschikbaar.");}}
  useEffect(()=>{if(desktop&&cfg.enabled&&cfg.mobile&&owner)void dashboardPermission();else setPrivateDashboardEnabled(false);},[desktop,cfg.enabled,cfg.mobile,owner]);
  async function checkMobileDiagnostic(){
    try{const r=await fetch("/native/phonic-remote/diagnostics",{cache:"no-store",signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error();const {last,health}=await r.json();
      const entries=[last,health].filter(Boolean);if(!entries.length){setMobileDiagnostic("Sinds het starten van Focus is er nog geen iPhone-aanvraag ontvangen.");return;}
      setMobileDiagnostic(entries.map(v=>`${new Date(v.at*1000).toLocaleTimeString("nl-NL")} · ${v.websocket?"WebSocket":"HTTPS"} · HTTP ${v.status} · ${v.origin_ok?"Focus-oorsprong klopt":"Oorsprong niet toegestaan"} · ${v.identity_present?"Tailscale-identiteit ontvangen":"Tailscale-identiteit ontbreekt"}${v.websocket&&!v.upgrade?" · Upgrade ontbreekt":""}`).join("\n"));
    }catch{setMobileDiagnostic("Diagnose niet beschikbaar.");}
  }
  async function pairMobile(revoke=false){
    setError("");setPending(true);setPairMessage("");
    try{await phonicRemotePost("config",{account:owner,enabled:cfg.enabled&&cfg.mobile,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});const r=await phonicRemotePost<{token?:string;paired:boolean}>("pair",{account:owner,revoke});setPairCode(r.token??"");setPrivateDashboardEnabled(false);setPairMessage(revoke?"Koppelcode ingetrokken.":"Kopieer deze code naar je iPhone. Deel hem niet met anderen.");}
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
    const c=new AbortController();
    phonicStatus(owner,displayResetDay,c.signal).then(s=>{if(!c.signal.aborted)setStatus(s);}).catch(()=>{});
    return()=>c.abort();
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
      if(cfg.enabled){await phonicPost("wake",{account:owner,enabled:cfg.wake,memory:cfg.memory});if(cfg.mobile)await phonicRemotePost("config",{account:owner,enabled:true,voice:cfg.voice,karakter:leesSamKarakter(),delen:cfg.delen,memory:cfg.memory,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:new Date().toLocaleString("nl-NL",{timeZone:"Europe/Amsterdam"})});}
      setError(r.pairing_access==="locked"?"Phonic-sleutel toegankelijk. De iPhone-koppeling wacht nog op Sleutelhanger-toestemming.":"Sleutelhanger toegankelijk. Je bestaande gegevens zijn behouden.");
    }catch(e){setError(e instanceof Error?e.message:"Sleutelhanger niet beschikbaar.");}finally{setPending(false);}
  }
  async function loadVoices(){
    setPending(true);setError("");
    try{const r=await phonicPost<{voices:{id:string;name:string}[]}>("voices",{account:owner});setVoices(r.voices);await refresh();}
    catch(e){setError(e instanceof Error?e.message:"Stemmen niet beschikbaar.");}finally{setPending(false);}
  }
  async function testConnection(){
    if(!owner||testing||state.active)return;setTesting(true);setTestResult("");
    try{const r=await phonicPost<{connected:boolean;audio:boolean}>("test-connection",{account:owner,voice:cfg.voice,karakter:"",delen:false,memory:false,limit_minutes:cfg.limitMinutes,reset_day:cfg.resetDay,tijd:""},AbortSignal.timeout(22000));setTestResult(r.connected&&r.audio?"Verbonden: Phonic heeft daadwerkelijk audio teruggestuurd.":"Verbonden, maar nog geen audio ontvangen.");await refresh();}
    catch(e){setTestResult(e instanceof Error?e.message:"Verbindingstest mislukt.");}finally{setTesting(false)}
  }
  const b=status?budgetPhonic(status.used_seconds,cfg.limitMinutes):null;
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
      {blocked?<p className="text-[13px] text-[var(--muted)]">Phonic is beschikbaar in de Mac-app met een aangemeld Focus-account.</p>:view==="settings"?<>
        <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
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
        </div>
        <Toggle title="Live gesprekken gebruiken" sub="Verbinding alleen tijdens een gesprek; standaard uit." on={cfg.enabled} disabled={!status?.configured||pending} onChange={()=>save({enabled:!cfg.enabled,wake:cfg.enabled?false:cfg.wake})}/>
        <Toggle title="‘Hey Sam’ herkennen" sub="Met expliciete macOS-toestemming; uitsluitend lokale spraakherkenning." on={cfg.wake&&cfg.enabled} disabled={!cfg.enabled||state.active} onChange={()=>save({wake:!cfg.wake})}/>
        <Toggle title="Het Brein gebruiken tijdens gesprekken" sub="Belangrijke feiten na afloop lokaal verwerken; alleen passende herinneringen op een concrete vraag teruggeven aan Phonic." on={cfg.memory} disabled={!cfg.enabled||state.active} onChange={()=>save({memory:!cfg.memory})}/>
        <Toggle title="Mobiel bellen via Tailscale" sub="Privétoegang voor je eigen iPhone. De Phonic-sleutel, het budget en Het Brein blijven op deze Mac." on={cfg.mobile} disabled={!cfg.enabled||!status?.configured||state.active} onChange={()=>{save({mobile:!cfg.mobile});setPairCode("");setPairMessage("");}}/>
        {cfg.enabled&&cfg.mobile&&<div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
          <p className="text-[14px] font-medium">Koppel je iPhone</p>
          <p className="text-[12px] text-[var(--muted)]">Installeer Tailscale op Mac en iPhone, meld beide aan op hetzelfde privé-netwerk. Deel uitsluitend de lokale poort 47191 met Tailscale Serve (niet Funnel).</p>
          <code className="text-[11px] break-all text-[var(--muted)]">tailscale serve --bg http://127.0.0.1:47191</code>
          <p className="text-[12px] text-[var(--muted)]">Voer het HTTPS-adres dat Tailscale toont en onderstaande koppelcode één keer in bij de Sam-knop op je iPhone.</p>
          <div className="flex flex-wrap gap-2"><button className={button} disabled={pending||state.active} onClick={()=>void pairMobile()}>Nieuwe koppelcode</button><button className={button} disabled={pending||state.active} onClick={()=>void pairMobile(true)}>Intrekken</button></div>
          {pairCode&&<div className="flex items-center gap-2"><input className={input+" min-w-0 flex-1"} type="password" readOnly value={pairCode} aria-label="Koppelcode voor iPhone"/><button className={button} onClick={()=>void navigator.clipboard.writeText(pairCode).then(()=>setPairMessage("Koppelcode gekopieerd.")).catch(()=>setPairMessage("Selecteer en kopieer de code handmatig."))}>Kopieer</button></div>}
          <Toggle title="Privé Focus-dashboard op iPhone" sub="Alleen de huidige gekoppelde iPhone mag het bestaande Focus-dashboard via deze Mac openen. Ingetrokken bij nieuwe koppeling." on={privateDashboardEnabled} disabled={pending||state.active} onChange={()=>void dashboardPermission(!privateDashboardEnabled)}/>
          {pairMessage&&<p role="status" className="text-[12px] text-[var(--muted)]">{pairMessage}</p>}<button type="button" className={button} onClick={()=>void checkMobileDiagnostic()}>Controleer laatste iPhone-poging</button>{mobileDiagnostic&&<p role="status" className="whitespace-pre-line text-[12px] text-[var(--muted)]">{mobileDiagnostic}</p>}
        </div>}
        <Toggle title="Focus-gegevens delen tijdens gesprekken" sub="Alleen op aanvraag een beperkt overzicht; geen mailteksten, bijlagen, IBAN of tokens." on={cfg.delen} disabled={!cfg.enabled||state.active} onChange={()=>save({delen:!cfg.delen})}/>
        <div className="rounded-xl border border-[var(--line)] p-3"><label htmlFor="phonic-voice" className="text-[14px] font-medium">Stem van Sam</label>
          <div className="mt-2 flex gap-2"><select id="phonic-voice" className={input+" min-w-0 flex-1"} value={cfg.voice} disabled={state.active} onChange={e=>save({voice:e.target.value})}>
            {(voices.length?([...(voices.some(v=>v.id===cfg.voice)?[]:[{id:cfg.voice,name:cfg.voice}]),...voices]):Array.from(new Set([cfg.voice,"sabrina","hana","alice","michelle","stella","gina","mei"])).map(id=>({id,name:id.charAt(0).toUpperCase()+id.slice(1)}))).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
          </select><button type="button" className={button+" shrink-0"} disabled={!status?.configured||pending||state.active} onClick={()=>void loadVoices()}>Laad stemmen</button></div>
          <p className="mt-2 text-[11px] text-[var(--muted)]">Nederlandse taal; de bestaande Chatterbox-stemmen worden niet veranderd.</p>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" className={button+" inline-flex items-center gap-2"} disabled={!cfg.enabled||!status?.configured} onClick={state.active?stopPhonic:startPhonic}>{state.active?<><MicOff size={15}/> Stop gesprek</>:<><Mic size={15}/> Probeer live gesprek</>}</button>
        {cfg.enabled&&cfg.wake&&!state.armed&&!state.active&&<button type="button" className={button} onClick={()=>void phonicPost("wake",{account:owner,enabled:true}).catch(e=>setError(e.message))}><Radio size={14} className="inline"/> Heractiveer ‘Hey Sam’</button>}</div>
        {(error||state.message)&&<p role="status" className="text-[12px] text-[var(--muted)]">{error||state.message}</p>}
      </>:<p className="text-[13px] text-[var(--muted)]">{status?.configured?"Phonic-account gekoppeld":status?.credential_state==="locked"?"Sleutelhanger vergrendeld · open Instellingen":status?"Nog niet gekoppeld":"Account controleren…"}{state.message?` · ${state.message}`:""}</p>}
      {view==="settings"&&<p className="flex gap-2 text-[12px] text-[var(--muted)] leading-relaxed"><ShieldCheck size={16} className="shrink-0"/> Phonic Starter bewaart gesprekken standaard. De live route stuurt audio en het karakter naar Phonic; alleen relevante persoonlijke herinneringen met Het Brein ingeschakeld en geselecteerde Focus-feiten met de aparte toestemming hierboven worden gedeeld. Lokale briefings en meldingen gebruiken deze route niet. <a className="underline" href="https://docs.phonic.ai/docs/platform/retention" target="_blank" rel="noreferrer">Privacy</a></p>}
    </div>
    {!blocked&&view==="dashboard"&&<div className={card+" p-4 space-y-3"}>
      <h4 className="text-[17px] font-semibold">Phonic-verbinding</h4>
      <button type="button" className={button} onClick={()=>void testConnection()} disabled={!status?.configured||testing||state.active}>{testing?"Verbinding testen…":"Test Phonic-verbinding"}</button>
      <p className="text-[12px] text-[var(--muted)]">Korte echte audiotest zonder microfoon of persoonlijke gegevens; maximaal circa twee dollarcent van je tegoed.</p>
      {testResult&&<p role="status" className="text-[13px] text-[var(--muted)]">{testResult}</p>}
    </div>}
    {!blocked&&view==="dashboard"&&<div className={card+" p-4 space-y-3"}>
      <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Wallet size={19} style={{color:accent}}/><h4 className="text-[17px] font-semibold">Maandbudget</h4></div><span className="text-[11px] text-[var(--muted)]">Starter · USD</span></div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat verbruikt</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.spent):"—"}</div><p className="text-[11px] text-[var(--muted)]">{b?b.minutes.toFixed(1).replace(".",",")+" minuten":"Nog niet geladen"}</p></div>
        <div className="rounded-xl border border-[var(--line)] p-3"><p className="text-[11px] text-[var(--muted)]">Geschat resterend van $30</p><div className="mt-1 text-[24px] font-semibold tracking-tight">{b?formatDollar(b.remaining):"—"}</div><p className="text-[11px] text-[var(--muted)]">$0,07 per minuut</p></div>
      </div>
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
      <p className="text-[12px] text-[var(--muted)]">Veiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)}). De meter telt verbindingstijd conservatief. {state.active&&"Tijdens een actief gesprek wordt de gereserveerde duur meegeteld."}</p>
      {error&&<p role="status" className="text-[12px] text-[var(--muted)]">{error}</p>}
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={()=>void refresh().catch(e=>setError(e.message))}>Ververs lokale meter</button><a href="https://phonic.co/" target="_blank" rel="noreferrer" className={button+" inline-flex items-center gap-1.5"}>Officiële billing <ExternalLink size={12}/></a></div>
    </div>}
    {!blocked&&view==="settings"&&<div className={card+" p-4 space-y-3"}>
      <h4 className="text-[17px] font-semibold">Budgetinstellingen</h4>
      <div className="rounded-xl border border-[var(--line)] p-3 space-y-2">
        <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--muted)]">Dag van de maand (UTC) <select className="rounded-lg border border-[var(--line)] bg-transparent p-1.5 text-[var(--ink)]" value={cfg.resetDay} disabled={state.active} onChange={e=>save({resetDay:Number(e.target.value)})}>{Array.from({length:31},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>
        <p className="text-[11px] text-[var(--muted)]">Stel de dag in op basis van je Phonic Billing-scherm. De officiële accountreset wordt niet door de openbare API gemeld. Expliciete reset- en saldomeldingen uit Phonic-mail verschijnen hierboven automatisch.</p>
      </div>
      <label className="block text-[13px] font-medium" htmlFor="phonic-limit">Veiligheidslimiet: {cfg.limitMinutes} minuten ({formatDollar(cfg.limitMinutes*.07)})</label>
      <input id="phonic-limit" aria-label="Phonic maandlimiet in minuten" type="range" min={1} max={428} step={1} value={cfg.limitMinutes} disabled={state.active} onChange={e=>save({limitMinutes:Number(e.target.value)})} className="w-full"/>
      <p className="text-[12px] text-[var(--muted)]">De app telt verbindingstijd conservatief, inclusief stiltes. Een sessie stopt na maximaal vijf minuten of eerder bij de maandlimiet. Gebruik buiten Focus en werkelijk accounttegoed staan alleen in het Phonic-dashboard. {state.active&&"Tijdens een actief gesprek wordt de gereserveerde duur meegeteld."}</p>
    </div>}
  </section>;
}
