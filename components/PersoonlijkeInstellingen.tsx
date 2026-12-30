"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "./AppProvider";
import { leesLokaleWerkafspraken, leesWerkafsprakenSyncStatus, synchroniseerWerkafspraken, WERKAFSPRAKEN_LOKAAL_GEWIJZIGD, WERKAFSPRAKEN_SYNC_GEWIJZIGD, type LokaleWerkafspraken } from "@/lib/werkafspraken-lokaal";
import {
  STANDAARD_PERSOONLIJKE_DETAILS,
  PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD,
  STANDAARD_WERKAFSPRAKEN,
  type PersoonlijkeInstructies,
} from "@/lib/persoonlijke-instructies";

type Veld = "werkafspraken" | "persoonlijkeDetails";

const veldClass =
  "mt-3 min-h-[240px] w-full resize-y rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-3 text-[13.5px] leading-[1.6] text-[var(--ink)] outline-none focus:border-[var(--blue)]";

const knopClass =
  "btn-primary focus-ring shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold disabled:opacity-60";

export function PersoonlijkeInstellingen() {
  const {desktop,account}=useApp();
  const eigenaar=account?.email??"";
  const [waarden, zetWaarden] = useState<PersoonlijkeInstructies>({
    werkafspraken: STANDAARD_WERKAFSPRAKEN,
    persoonlijkeDetails: STANDAARD_PERSOONLIJKE_DETAILS,
  });
  const [laden, zetLaden] = useState(true);
  const [bezig, zetBezig] = useState<Veld | null>(null);
  const [melding, zetMelding] = useState("");
  const [fout, zetFout] = useState("");
  const [lokaal,zetLokaal]=useState<LokaleWerkafspraken|null>(null);
  const [syncMelding,zetSyncMelding]=useState("");
  const [syncBezig,zetSyncBezig]=useState(false);
  const [serverOnline,zetServerOnline]=useState(false);
  const [detailsGeladen,zetDetailsGeladen]=useState(false);
  const meldingTimer = useRef<number | null>(null);
  const onbewerkt=useRef(new Set<Veld>());
  const herlaad=useRef<(()=>Promise<void>)|null>(null);
  const opslaanController=useRef<AbortController|null>(null);
  const accountNu=useRef(eigenaar);accountNu.current=eigenaar;
  const pending=lokaal?.regels.filter(r=>r.status==="pending")??[];

  useEffect(() => {
    const c = new AbortController();onbewerkt.current.clear();zetLaden(true);zetBezig(null);zetFout("");zetMelding("");zetLokaal(null);zetDetailsGeladen(false);zetServerOnline(false);zetSyncMelding("");zetSyncBezig(false);
    zetWaarden({werkafspraken:desktop?"":STANDAARD_WERKAFSPRAKEN,persoonlijkeDetails:desktop?"":STANDAARD_PERSOONLIJKE_DETAILS});
    const pasLokaalToe=(staat:LokaleWerkafspraken|null)=>{
      if(c.signal.aborted)return;
      zetLokaal(staat);
      if(!onbewerkt.current.has("werkafspraken"))zetWaarden(h=>({...h,werkafspraken:staat?.canonical?.werkafspraken??""}));
    };
    let detailsGeladenActueel=false;
    const laadDetails=async()=>{
      try{
        const r=await fetch("/api/persoonlijke-instructies",{cache:"no-store",signal:c.signal});
        const data=await r.json().catch(()=>({}));if(!r.ok||typeof data.persoonlijkeDetails!=="string")throw Error("Laden mislukt.");if(c.signal.aborted)return;
        zetWaarden(h=>({...h,...(!desktop&&!onbewerkt.current.has("werkafspraken")?{werkafspraken:typeof data.werkafspraken==="string"?data.werkafspraken:STANDAARD_WERKAFSPRAKEN}:{}),...(!onbewerkt.current.has("persoonlijkeDetails")?{persoonlijkeDetails:data.persoonlijkeDetails}:{})}));detailsGeladenActueel=true;zetDetailsGeladen(true);
      }catch{if(!c.signal.aborted){detailsGeladenActueel=false;zetDetailsGeladen(false);if(!desktop)zetFout("Persoonlijke voorkeuren konden niet worden geladen.");}}
    };
    let bezigMetSync=false;
    const sync=async()=>{
      if(bezigMetSync||c.signal.aborted||!eigenaar)return;
      bezigMetSync=true;zetSyncBezig(true);
      try{
        // Eerst de lokale inhoud tonen, ook als het netwerk langdurig onbereikbaar is.
        pasLokaalToe(await leesLokaleWerkafspraken(eigenaar,{signaal:c.signal}));
        const resultaat=await synchroniseerWerkafspraken(eigenaar,{signaal:c.signal});
        if(c.signal.aborted)return;
        pasLokaalToe(resultaat.lokaal);zetServerOnline(resultaat.online);zetSyncMelding(resultaat.melding);
        if(resultaat.online)await laadDetails();
      }finally{bezigMetSync=false;if(!c.signal.aborted){zetSyncBezig(false);zetLaden(false);}}
    };
    const lokaalGewijzigd=()=>void leesLokaleWerkafspraken(eigenaar,{signaal:c.signal}).then(pasLokaalToe);
    const syncGewijzigd=(event:Event)=>{
      const detail=(event as CustomEvent).detail;if(detail?.account!==eigenaar.toLowerCase()||c.signal.aborted)return;
      const uitkomst=leesWerkafsprakenSyncStatus(eigenaar);zetServerOnline(uitkomst.online);zetSyncMelding(uitkomst.melding);lokaalGewijzigd();
      if(uitkomst.online&&!bezigMetSync&&!detailsGeladenActueel)void laadDetails();
    };
    if(desktop&&eigenaar){
      herlaad.current=sync;window.addEventListener(WERKAFSPRAKEN_LOKAAL_GEWIJZIGD,lokaalGewijzigd);window.addEventListener(WERKAFSPRAKEN_SYNC_GEWIJZIGD,syncGewijzigd);void sync();
    }else if(!desktop){void laadDetails().finally(()=>{if(!c.signal.aborted)zetLaden(false);});}
    return () => {
      c.abort();opslaanController.current?.abort();herlaad.current=null;
      window.removeEventListener(WERKAFSPRAKEN_LOKAAL_GEWIJZIGD,lokaalGewijzigd);window.removeEventListener(WERKAFSPRAKEN_SYNC_GEWIJZIGD,syncGewijzigd);
      if (meldingTimer.current) window.clearTimeout(meldingTimer.current);
    };
  }, [desktop,eigenaar]);

  const geblokkeerd=(veld:Veld)=>laden||bezig!==null||desktop&&(syncBezig||!serverOnline||(veld==="werkafspraken"? !lokaal?.canonical||pending.length>0:!detailsGeladen));
  async function opslaan(veld: Veld) {
    if (geblokkeerd(veld)) return;
    const c=new AbortController();opslaanController.current=c;
    zetBezig(veld);
    zetFout("");
    zetMelding("");
    try {
      const r = await fetch("/api/persoonlijke-instructies", {
        method: "PUT",signal:c.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [veld]: waarden[veld] }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof data.error === "string" ? data.error : "Opslaan mislukt.");
      if(c.signal.aborted||accountNu.current!==eigenaar)return;
      onbewerkt.current.delete(veld);
      zetWaarden(huidig => ({
        ...huidig,
        werkafspraken: !onbewerkt.current.has("werkafspraken")&&typeof data.werkafspraken === "string" ? data.werkafspraken : huidig.werkafspraken,
        persoonlijkeDetails: !onbewerkt.current.has("persoonlijkeDetails")&&typeof data.persoonlijkeDetails === "string" ? data.persoonlijkeDetails : huidig.persoonlijkeDetails,
      }));
      window.dispatchEvent(new Event(PERSOONLIJKE_INSTRUCTIES_GEWIJZIGD));
      zetMelding(data.verwerkt ? "Door AI verwerkt en opgeslagen." : "Opgeslagen.");
      if (meldingTimer.current) window.clearTimeout(meldingTimer.current);
      meldingTimer.current = window.setTimeout(() => zetMelding(""), 2500);
      if(desktop)void herlaad.current?.();
    } catch (error) {
      if(!c.signal.aborted)zetFout(error instanceof Error ? error.message : "Opslaan mislukt.");
    } finally {
      if(!c.signal.aborted)zetBezig(null);
      if(opslaanController.current===c)opslaanController.current=null;
    }
  }

  function wijzig(veld: Veld, waarde: string) {
    onbewerkt.current.add(veld);
    zetWaarden(huidig => ({ ...huidig, [veld]: waarde }));
    zetMelding("");
    zetFout("");
  }

  const velden: { veld: Veld; titel: string; uitleg: string }[] = [
    {
      veld: "werkafspraken",
      titel: "Werkafspraken",
      uitleg: "Afspraken over hoe de agent omgaat met inkomende e-mail, facturen, betalingen, bonnetjes, YouTube, X en overige streams. De categorieën staan als kopjes in het tekstveld. Bij opslaan verwerkt AI je wijziging automatisch in de volledige werkafspraken.",
    },
    {
      veld: "persoonlijkeDetails",
      titel: "Persoonlijke details",
      uitleg: "Context over jou, je omgeving, kennissen en relaties die de agent later kan gebruiken. Ook hier staan de categorieën als kopjes in het tekstveld.",
    },
  ];

  return <div className="space-y-5">
    <p className="px-1 text-[12px] leading-5 text-[var(--muted)]">
      De agent gebruikt deze afspraken en context bij het beoordelen van je e-mail en documenten. Hermes leest bovendien bij iedere opdracht de laatst bevestigde werkafspraken én nieuwe lokale afspraken.
    </p>
    {fout && <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">{fout}</p>}
    {velden.map(({ veld, titel, uitleg }) => <section key={veld} className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <div>
        <h2 className="text-[16px] font-semibold text-[var(--ink)]">{titel}</h2>
        <p className="mt-1 text-[12.5px] leading-5 text-[var(--muted)]">{uitleg}</p>
      </div>
      {desktop&&veld==="werkafspraken"&&<div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-[12.5px] leading-5 text-[var(--muted)]">
        <div className="flex items-center justify-between gap-3">
          <div role="status" aria-live="polite"><span className="font-semibold text-[var(--ink)]">{syncBezig?"Synchroniseren…":pending.length?`${pending.length} ${pending.length===1?"werkafspraak":"werkafspraken"} lokaal actief`:lokaal?.canonical&&serverOnline?"Gesynchroniseerd":lokaal?.canonical?"Laatste bevestigde serverversie":"Geen bevestigde serverversie"}</span><p>{syncMelding||lokaal?.melding}</p>{syncMelding&&lokaal?.melding&&/(?:niet verwerkt|geen opslag bevestigd)/i.test(lokaal.melding)&&lokaal.melding!==syncMelding&&<p className="mt-1 text-[var(--danger)]">{lokaal.melding}</p>}</div>
          <button type="button" className={knopClass} onClick={()=>void herlaad.current?.()} disabled={!eigenaar||syncBezig||bezig!==null}>Synchroniseren</button>
        </div>
        {!!pending.length&&<ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink)]">{pending.map(r=><li key={r.id}>{r.tekst}</li>)}</ul>}
        {!!pending.length&&<p className="mt-2">Sam past deze afspraken direct lokaal toe. Ze blijven hier staan totdat de server ze heeft bevestigd.</p>}
        {!serverOnline&&<p className="mt-2">{lokaal?.canonical?"De getoonde servertekst is alleen-lezen zolang de verbinding ontbreekt.":"De opgeslagen servertekst is niet geladen. Nieuwe lokale regels blijven behouden."}</p>}
      </div>}
      {desktop&&veld==="persoonlijkeDetails"&&!detailsGeladen&&<p className="mt-2 text-[12.5px] text-[var(--muted)]">Persoonlijke details zijn nog niet bevestigd geladen; je kunt ze niet overschrijven.</p>}
      <label className="block">
        <span className="sr-only">{titel}</span>
        <textarea
          className={veldClass}
          rows={veld === "werkafspraken" ? 18 : 16}
          value={waarden[veld]}
          disabled={geblokkeerd(veld)}
          spellCheck
          aria-label={titel}
          onChange={event => wijzig(veld, event.target.value)}
        />
      </label>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span role="status" className="text-[12.5px] text-[var(--muted)]">{melding}</span>
        <button type="button" className={knopClass} disabled={geblokkeerd(veld)}
          onClick={() => void opslaan(veld)}>
          {bezig === veld ? (veld === "werkafspraken" ? "AI verwerkt…" : "Opslaan…") : "Opslaan"}
        </button>
      </div>
    </section>)}
  </div>;
}
