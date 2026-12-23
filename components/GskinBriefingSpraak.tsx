"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { maakLijnbeweging, type Stemming } from "@/lib/briefing-lijnen";
import { isSamSpraakBezig, leesSamStem, speelSam } from "@/lib/sam-stem";
import { onthoudSamReactie, type SamContext } from "@/lib/sam-reactie";

export const BriefingLijnenPlek = createContext<HTMLElement | null>(null);
const automatischGeprobeerd = new Set<string>();

export function GskinBriefingSpraak({ tekst, stemming, desktop, onLezen, legeTekst, autoSleutel }: {
  tekst: string; stemming: Stemming; desktop: boolean; onLezen: (tekst: string | null) => void; legeTekst?: (signaal: AbortSignal) => Promise<{ tekst: string; context: SamContext }>; autoSleutel?: string;
}) {
  const plek = useContext(BriefingLijnenPlek);
  const [status, zetStatus] = useState<"rust" | "wacht" | "spreekt">("rust");
  const [melding, zetMelding] = useState("");
  const [spraakFout, zetSpraakFout] = useState(false);
  const [geladen, zetGeladen] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const beweging = useRef<Awaited<ReturnType<typeof maakLijnbeweging>> | null>(null);
  const sessie = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (!plek || !svg.current) return;
    let weg = false;
    void maakLijnbeweging(svg.current).then(lijnen => {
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

  const profiel = useRef(stemming);
  useEffect(() => {
    beweging.current?.beweeg(status, profiel.current);
  }, [status, geladen]);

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

  const beschikbaar = !!tekst.trim();
  const actief = status !== "rust";
  const bediening = async () => {
    if (!desktop) return;
    if (sessie.current) {
      const vorige = sessie.current;
      sessie.current = null;
      vorige.stop();
      onLezen(null);
      zetMelding("Voorlezen gestopt.");
      zetStatus("rust");
      return;
    }
    if (autoSleutel) automatischGeprobeerd.add(autoSleutel);
    profiel.current = beschikbaar ? stemming : "rust";
    if (beschikbaar) onLezen(tekst);
    zetMelding("Sam bereidt de spraak voor.");
    zetStatus("wacht");
    zetSpraakFout(false);
    const controller = new AbortController();
    let stop = () => controller.abort();
    const poging = { stop: () => stop() };
    sessie.current = poging;
    const reactie = beschikbaar ? undefined : await legeTekst?.(controller.signal);
    const gesprokenTekst = beschikbaar ? tekst : reactie?.tekst;
    if (sessie.current !== poging || controller.signal.aborted) return;
    if (!gesprokenTekst?.trim()) { sessie.current = null; zetStatus("rust"); zetMelding(""); return; }
    stop = speelSam(gesprokenTekst, leesSamStem().actief, (gebeurtenis, uitleg) => {
      if (sessie.current !== poging) return;
      if (gebeurtenis === "spreekt") {
        onthoudSamReactie(gesprokenTekst, reactie?.context);
        zetStatus("spreekt");
        zetMelding("Sam spreekt.");
        return;
      }
      sessie.current = null;
      zetStatus("rust");
      onLezen(null);
      zetSpraakFout(gebeurtenis === "fout");
      zetMelding(gebeurtenis === "fout" ? uitleg ?? "Sam kon geen spraak genereren." : "");
    });
  };

  const bedieningRef = useRef(bediening);
  bedieningRef.current = bediening;
  useEffect(() => {
    if (!desktop || !autoSleutel || !tekst.trim() || automatischGeprobeerd.has(autoSleutel)) return;
    let timer: number;
    const start = () => {
      if (automatischGeprobeerd.has(autoSleutel)) return;
      if (sessie.current || isSamSpraakBezig()) { timer = window.setTimeout(start, 250); return; }
      automatischGeprobeerd.add(autoSleutel);
      bedieningRef.current();
    };
    timer = window.setTimeout(start, 2500);
    return () => clearTimeout(timer);
  }, [desktop, autoSleutel, tekst]);

  if (!plek) return null;
  if (!desktop) return createPortal(<div className="gskin-briefing-spraak" style={{ pointerEvents: "none", cursor: "default" }} aria-hidden="true">
    {!geladen && <img src="/atelier-lijnen-rust.svg" alt="" />}
    <svg ref={svg} viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" />
  </div>, plek);
  const label = actief ? "Stop met voorlezen" : beschikbaar ? "Lees de briefing voor" : "Hoor of er een briefing klaarstaat";
  return createPortal(<>
    <button type="button" className="gskin-briefing-spraak" aria-label={label} title={beschikbaar || actief ? label : undefined}
      aria-pressed={actief} onClick={bediening}>
      {!geladen && <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" />}
      <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" />
    </button>
    <span role="status" className={spraakFout || status === "wacht" ? "gskin-briefing-spraak-melding" : "sr-only"}>
      {melding || (!beschikbaar ? label : "")}
    </span>
  </>, plek);
}
