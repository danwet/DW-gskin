"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { herhaalBinnenVenster, lijnKlikActie, liveLijnStatus, maakLijnbeweging, type Stemming } from "@/lib/briefing-lijnen";
import { abonneerSamAudio, isSamAudioSpelend, isSamSpraakBezig, leesSamAudioMeter, speelSam, type VoorbereideSamAudio, type VoorbereideSamBoodschap } from "@/lib/sam-stem";
import { usePhonicState, isPhonicActief, leesPhonicMeter, leesPhonicConfig, PHONIC_CONFIG_EVENT, startPhonic, stopPhonic, phonicStatus } from "@/lib/phonic-live";
import { onthoudSamReactie, type SamContext } from "@/lib/sam-reactie";
import { kanStopActieveMelding, stopActieveMelding, abonneerSamMute, leesOnderbrokenGesprek, sluitOnderbrokenGesprek } from "@/lib/sam-melding";

import {phonicDagBudget} from "@/lib/phonic-budget";
import {abonneerSchermLock} from "@/lib/achtergrond-poll";

export const BriefingLijnenPlek = createContext<HTMLElement | null>(null);
const GEHOORD_SLEUTEL = "focus-sam-gehoorde-briefings-v1";
const gehoordeBerichten = new Set<string>();
const gehoordeSleutels = new Set<string>();
let gehoordeBerichtenGeladen = false;
function leesGehoordeBerichten() {
  if (!gehoordeBerichtenGeladen && typeof window !== "undefined") {
    gehoordeBerichtenGeladen = true;
    try {
      const bewaard = JSON.parse(localStorage.getItem(GEHOORD_SLEUTEL) ?? "[]");
      if (Array.isArray(bewaard)) for (const id of bewaard.slice(-200)) if (typeof id === "string") { gehoordeBerichten.add(id); gehoordeSleutels.add(id); }
    } catch { /* Sessiegeheugen blijft beschikbaar. */ }
  }
  return gehoordeBerichten;
}
/** Eerder gehoorde bundels tellen ook als afzonderlijk gelezen mededelingen. */
export function leesGehoordeMededelingen(account:string):string[] {
  const uit=new Set<string>();
  for(const sleutel of leesGehoordeBerichten()) {
    try {
      const [eigenaar,,mededelingen]=JSON.parse(sleutel);
      if(typeof eigenaar==="string"&&eigenaar.trim().toLowerCase()===account.trim().toLowerCase()&&Array.isArray(mededelingen)) {
        for(const m of mededelingen)if(typeof m==="string")uit.add(m);
      }
    } catch { /* Alleen stabiele berichtsleutels, niet eerdere tekst. */ }
  }
  return [...uit].slice(-250);
}
const serverStil = () => false;
const abonneerPhonicConfig = (update:()=>void) => {
  window.addEventListener(PHONIC_CONFIG_EVENT,update);
  return ()=>window.removeEventListener(PHONIC_CONFIG_EVENT,update);
};

function PhonicDagMeter({account,active}:{account:string;active:boolean}){
  const [budget,setBudget]=useState<ReturnType<typeof phonicDagBudget>>(null);
  useEffect(()=>{
    let alive=true,locked=true,controller:AbortController|null=null,timer:number|undefined;
    const clear=()=>{controller?.abort();controller=null;window.clearTimeout(timer);};
    const load=()=>{
      if(!alive||locked||document.visibilityState!=="visible"||controller)return;
      window.clearTimeout(timer);const c=new AbortController();controller=c;
      void phonicStatus(account,leesPhonicConfig(account).resetDay,c.signal).then(status=>{
        if(!alive||c.signal.aborted||locked)return;
        const d=phonicDagBudget(status);setBudget(d);
        const next=d?Math.max(1000,d.reset-Date.now()+250):60_000;
        timer=window.setTimeout(load,active?Math.min(next,15_000):next);
      }).catch(()=>{if(alive&&!c.signal.aborted&&!locked){setBudget(null);timer=window.setTimeout(load,60_000);}}).finally(()=>{if(controller===c)controller=null;});
    };
    const lock=abonneerSchermLock(v=>{locked=v;if(v){clear();setBudget(null);}else load();});
    const zicht=()=>{if(document.visibilityState==="visible")load();else{clear();setBudget(null);}};
    document.addEventListener("visibilitychange",zicht);
    return()=>{alive=false;clear();lock();document.removeEventListener("visibilitychange",zicht);};
  },[account,active]);
  return budget?<div className="gskin-phonic-dagmeter" role="progressbar" aria-label="Lokaal gemeten dagelijks Phonic-verbruik" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(budget.ratio*100)}><span style={{width:`${budget.ratio*100}%`}}/></div>:null;
}

export function GskinBriefingSpraak({ account, tekst, stemming, desktop, onLezen, onGehoord, legeTekst, berichtSleutel, replayScope, voorbereideAudio, wachtOpBoodschap, actieVoorrang }: {
  account: string; tekst: string; stemming: Stemming; desktop: boolean; onLezen: (tekst: string | null) => void; onGehoord?: () => void; legeTekst?: (signaal: AbortSignal) => Promise<{ tekst: string; context: SamContext; herhaalbaar?: boolean }>; berichtSleutel?: string; replayScope?: string; voorbereideAudio?:VoorbereideSamBoodschap; wachtOpBoodschap?:()=>Promise<VoorbereideSamBoodschap|null>; actieVoorrang?:boolean;
}) {
  const plek = useContext(BriefingLijnenPlek);
  const [status, zetStatus] = useState<"rust" | "wacht" | "spreekt">("rust");
  const [melding, zetMelding] = useState("");
  const [spraakFout, zetSpraakFout] = useState(false);
  const [liveFout,zetLiveFout]=useState("");
  const wasLive=useRef(false);
  const [geladen, zetGeladen] = useState(false);
  const [, vernieuwGehoord] = useState(0);
  const speeltAudio = useSyncExternalStore(abonneerSamAudio, isSamAudioSpelend, serverStil);
  const onderbroken=useSyncExternalStore(abonneerSamMute,leesOnderbrokenGesprek,serverStil);
  const bericht = berichtSleutel ?? (tekst.trim() ? tekst : "");
  const beschikbaar = !!tekst.trim() && (!desktop||!!voorbereideAudio) && !leesGehoordeBerichten().has(bericht);
  const live = usePhonicState();
  useEffect(()=>{
    if(wasLive.current&&!live.active&&live.state==="error"&&live.message)zetLiveFout(live.message.slice(0,200));
    if(live.active&&!wasLive.current)zetLiveFout("");
    wasLive.current=live.active;
  },[live.active,live.state,live.message]);
  useEffect(()=>{
    if(!desktop)return;
    const native=(event:Event)=>{const v=(event as CustomEvent).detail;if(v?.type==="ended"&&v.remote!==true&&typeof v.message==="string"&&v.message.trim())zetLiveFout(v.message.slice(0,200));};
    window.addEventListener("gskin:phonic",native);return()=>window.removeEventListener("gskin:phonic",native);
  },[desktop,account]);
  const phonicAan = useSyncExternalStore(abonneerPhonicConfig,()=>desktop && !!account && leesPhonicConfig(account).enabled,serverStil);
  const visueel = !live.active&&live.screenWaiting ? "denkt" : liveLijnStatus(live, desktop && beschikbaar, desktop && speeltAudio, desktop && status === "wacht");
  const svg = useRef<SVGSVGElement>(null);
  const beweging = useRef<Awaited<ReturnType<typeof maakLijnbeweging>> | null>(null);
  const sessie = useRef<{ stop: () => void; gestart?: boolean } | null>(null);
  const laatsteSpraak=useRef<{tekst:string;moment:number;bericht:string|null;gehoord:boolean;onGehoord?:()=>void;context?:SamContext;audio?:VoorbereideSamAudio}|null>(null);
  useEffect(()=>{laatsteSpraak.current=null;},[replayScope]);

  useEffect(() => {
    if (!plek || !svg.current) return;
    let weg = false;
    void maakLijnbeweging(svg.current, () => isPhonicActief() ? leesPhonicMeter() : leesSamAudioMeter()).then(lijnen => {
      if (weg) { lijnen.ruimOp(); return; }
      beweging.current = lijnen;
      zetGeladen(true);
    }).catch(() => { /* Het originele basisframe blijft beschikbaar. */ });
    return () => {
      weg = true;
      beweging.current?.ruimOp();
      beweging.current = null;
    };
  }, [plek]);

  useEffect(() => {
    beweging.current?.beweeg(visueel, stemming, live.active);
  }, [visueel, stemming, geladen, live.active]);

  useEffect(() => {
    const stop = () => {
      const actief = sessie.current;
      sessie.current = null;
      actief?.stop();
    };
    const vertrek = () => { stop(); zetStatus("rust"); zetMelding(""); };
    window.addEventListener("pagehide", vertrek);
    return () => { window.removeEventListener("pagehide", vertrek); stop(); };
  }, []);

  const actief = status !== "rust";
  const bediening = async () => {
    if (!desktop) return;
    zetLiveFout("");
    if (sessie.current) {
      const vorige = sessie.current;
      sessie.current = null;
      vorige.stop();
      if(vorige.gestart&&laatsteSpraak.current)laatsteSpraak.current.moment=Date.now();
      onLezen(null);
      zetMelding("Voorlezen gestopt.");
      zetStatus("rust");
      return;
    }
    if (stopActieveMelding(account)) { zetStatus("rust"); zetMelding("Voorlezen gestopt."); return; }
    if (isPhonicActief() || live.screenWaiting) { stopPhonic(); return; }
    if (isSamSpraakBezig()) return;
    const vorig=laatsteSpraak.current;
    const herhaal=vorig&&herhaalBinnenVenster(vorig.moment)&&(!actieVoorrang||vorig.bericht===bericht)?vorig:null;
    // Hergebruik exact het start-event van de voormalige Hey Sam-knop.
    // Nog niet klaargemaakte briefings starten géén lokale wachtroutine als Phonic aanstaat.
    if (lijnKlikActie(!!account && leesPhonicConfig(account).enabled,beschikbaar,!!herhaal)==="live") {
      zetSpraakFout(false);
      zetMelding("");
      startPhonic();
      return;
    }
    const teHoren=herhaal ? (herhaal.gehoord?null:herhaal.bericht) : beschikbaar||wachtOpBoodschap ? bericht : null;
    if (beschikbaar && (!herhaal||herhaal.bericht===bericht)) onLezen(herhaal?.tekst??tekst);
    zetMelding("Sam denkt.");
    zetStatus("wacht");
    zetSpraakFout(false);
    const controller = new AbortController();
    let stop = () => controller.abort();
    const poging:{stop:()=>void;gestart?:boolean} = { stop: () => stop() };
    sessie.current = poging;
    const wachtendeAudio=!beschikbaar&&!herhaal&&wachtOpBoodschap?await wachtOpBoodschap().catch(()=>null):undefined;
    const reactie = beschikbaar||herhaal||wachtOpBoodschap ? undefined : await legeTekst?.(controller.signal).catch(() => undefined);
    const audio=herhaal?.audio;
    const boodschap=beschikbaar?voorbereideAudio:wachtendeAudio??undefined;
    const gesprokenTekst = herhaal?.tekst ?? boodschap?.tekst ?? (beschikbaar ? tekst : reactie?.tekst);
    if (sessie.current !== poging || controller.signal.aborted) return;
    if (!gesprokenTekst?.trim()) { sessie.current = null; zetStatus("rust"); onLezen(null); zetMelding(""); return; }
    while (isSamSpraakBezig() && !controller.signal.aborted && sessie.current === poging) await new Promise(resolve => window.setTimeout(resolve, 120));
    if (sessie.current !== poging || controller.signal.aborted) return;
    const herhaalbaar=reactie?.herhaalbaar!==false;
    if(!herhaalbaar)laatsteSpraak.current=null;
    const teOnthouden=herhaal??{tekst:gesprokenTekst,moment:Date.now(),bericht:teHoren,gehoord:false,onGehoord,context:reactie?.context,audio};
    stop = speelSam(gesprokenTekst, account, (gebeurtenis, uitleg, ontvangenAudio) => {
      if (sessie.current !== poging) return;
      if (gebeurtenis === "spreekt") {
        poging.gestart=true;
        teOnthouden.moment=Date.now();
        if(ontvangenAudio)teOnthouden.audio=ontvangenAudio;
        if(herhaalbaar)laatsteSpraak.current=teOnthouden;
        if(herhaalbaar&&!herhaal&&ontvangenAudio?.uitgesproken)onthoudSamReactie(ontvangenAudio.uitgesproken, reactie?.context);
        zetStatus("spreekt");
        zetMelding("Sam spreekt.");
        return;
      }
      sessie.current = null;
      if(gebeurtenis==="klaar"&&laatsteSpraak.current===teOnthouden)teOnthouden.moment=Date.now();
      if (gebeurtenis === "klaar" && teHoren) {
        gehoordeBerichten.add(teHoren);
        if (gehoordeBerichten.size > 200) gehoordeBerichten.delete(gehoordeBerichten.values().next().value!);
        // Bewaar alleen stabiele mededelingssleutels, niet de gesproken tekst.
        if (berichtSleutel) {
          gehoordeSleutels.add(teHoren);
          if (gehoordeSleutels.size > 200) gehoordeSleutels.delete(gehoordeSleutels.values().next().value!);
          try { localStorage.setItem(GEHOORD_SLEUTEL, JSON.stringify([...gehoordeSleutels])); } catch {}
        }
        vernieuwGehoord(n => n + 1);
        teOnthouden.gehoord=true;
        teOnthouden.onGehoord?.();
      }
      zetStatus("rust");
      onLezen(null);
      zetSpraakFout(gebeurtenis === "fout");
      zetMelding(gebeurtenis === "fout" ? uitleg ?? "Sam kon geen spraak genereren." : "");
    },{herhaal:audio});
  };

  if (!plek) return null;
  if (!desktop) return createPortal(<div className="gskin-briefing-spraak" style={{ pointerEvents: "none", cursor: "default" }} aria-hidden="true">
    {!geladen && <img src="/atelier-lijnen-rust.svg" alt="" />}
    <svg ref={svg} viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" />
  </div>, plek);
  const label = live.screenWaiting&&!live.active ? "Stop Sams lokale analyse" : live.active ? "Stop live gesprek met Sam" : actief ? "Stop met voorlezen" : kanStopActieveMelding(account) ? "Stop met voorlezen" : speeltAudio ? "Sam spreekt" : beschikbaar ? "Sam heeft een boodschap voor je. Klik om te luisteren." : phonicAan ? "Start live gesprek met Sam" : wachtOpBoodschap?"Sam bereidt een boodschap voor":"Vraag Sam wat je aandacht verdient";
  return createPortal(<>
    <button type="button" className="gskin-briefing-spraak" data-lijnstatus={visueel} aria-label={label} title={liveFout||label}
      aria-pressed={actief || live.active || !!live.screenWaiting || kanStopActieveMelding(account)} onClick={bediening}>
      {!geladen && <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" />}
      <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" />
    </button>
    {phonicAan&&account&&<PhonicDagMeter key={account} account={account} active={live.active}/>}
    {onderbroken&&!live.active&&!speeltAudio&&phonicAan?<span className="gskin-briefing-spraak-melding"><button type="button" className="focus-ring" onClick={()=>{if(isSamSpraakBezig())return;sluitOnderbrokenGesprek(account);startPhonic();}}>Verder praten</button><button type="button" className="focus-ring" style={{marginLeft:8}} onClick={()=>sluitOnderbrokenGesprek(account)}>Annuleer</button></span>:<span role="status" className={spraakFout||liveFout ? "gskin-briefing-spraak-melding" : "sr-only"}>
      {liveFout || melding || (!beschikbaar ? label : "")}
    </span>}
  </>, plek);
}
