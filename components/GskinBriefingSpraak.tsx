"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { maakLijnbeweging, type Stemming } from "@/lib/briefing-lijnen";
import { speelElevenLabs } from "@/lib/elevenlabs-spraak";
import { leesBriefing } from "@/lib/briefing-spraak";

export const BriefingLijnenPlek = createContext<HTMLElement | null>(null);

export function GskinBriefingSpraak({ tekst, stemming, desktop, elevenLabsAan, onLezen }: {
  tekst: string; stemming: Stemming; desktop: boolean; elevenLabsAan: boolean; onLezen: (tekst: string | null) => void;
}) {
  const plek = useContext(BriefingLijnenPlek);
  const [status, zetStatus] = useState<"rust" | "wacht" | "spreekt">("rust");
  const [melding, zetMelding] = useState("");
  const [spraakFout, zetSpraakFout] = useState<"lokaal" | "elevenlabs" | null>(null);
  const [geladen, zetGeladen] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const beweging = useRef<Awaited<ReturnType<typeof maakLijnbeweging>> | null>(null);
  const sessie = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (!desktop) window.speechSynthesis?.getVoices();
  }, [desktop]);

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

  useEffect(() => {
    if (elevenLabsAan || spraakFout !== "elevenlabs") return;
    zetMelding("");
    zetSpraakFout(null);
  }, [elevenLabsAan, spraakFout]);

  const beschikbaar = !!tekst.trim();
  const gebruiktElevenLabs = !beschikbaar && elevenLabsAan;
  const toonMelding = elevenLabsAan || spraakFout !== "elevenlabs";
  const actief = status !== "rust";
  const bediening = () => {
    if (sessie.current) {
      const vorige = sessie.current;
      sessie.current = null;
      vorige.stop();
      onLezen(null);
      zetMelding("Voorlezen gestopt.");
      zetStatus("rust");
      return;
    }
    profiel.current = beschikbaar ? stemming : "rust";
    const bijStart = onLezen;
    if (beschikbaar) bijStart(tekst);
    zetMelding("Voorlezen wordt gestart.");
    zetStatus("wacht");
    let stopAudio = () => {};
    let tijdslimiet: number | undefined;
    const poging = {
      stop: () => {
        clearTimeout(tijdslimiet);
        stopAudio();
      },
    };
    sessie.current = poging;
    zetSpraakFout(null);
    const bijSpraak = (
      gebeurtenis: Parameters<Parameters<typeof leesBriefing>[2]>[0],
      uitleg?: string,
      bron: "lokaal" | "elevenlabs" = gebruiktElevenLabs ? "elevenlabs" : "lokaal",
    ) => {
      if (sessie.current !== poging) return;
      clearTimeout(tijdslimiet);
      if (gebeurtenis === "spreekt") {
        const duur = beschikbaar ? Math.max(15_000, tekst.length * 140) : 8_000;
        tijdslimiet = window.setTimeout(() => {
          bijSpraak("fout", "Het afspelen is onderbroken.");
        }, duur);
        zetMelding(beschikbaar ? "Briefing wordt voorgelezen." : "Sam meldt dat er geen briefing klaarstaat.");
        zetStatus("spreekt");
        return;
      }
      sessie.current = null;
      if (gebeurtenis === "fout") poging.stop();
      zetStatus("rust");
      bijStart(null);
      zetSpraakFout(gebeurtenis === "fout" || gebeurtenis === "onbeschikbaar" ? bron : null);
      zetMelding(gebeurtenis === "onbeschikbaar" ? "Geen lokale Nederlandse stem beschikbaar."
        : gebeurtenis === "fout" ? uitleg ?? "Het afspelen is mislukt." : beschikbaar ? "Briefing voorgelezen." : "");
    };
    const bewaakStart = () => {
      clearTimeout(tijdslimiet);
      tijdslimiet = window.setTimeout(() => {
        bijSpraak("fout", "De audio kon niet op tijd starten.");
      }, 8_000);
    };
    bewaakStart();
    const zin = beschikbaar ? tekst : "Hey, ik heb nu even niks voor je...";
    if (!gebruiktElevenLabs) {
      stopAudio = leesBriefing(zin, desktop, bijSpraak);
    } else {
      stopAudio = speelElevenLabs(zin, undefined, (status, uitleg) => {
        if (sessie.current !== poging) return;
        if (status === "niet_ingeschakeld") {
          bewaakStart();
          const reden = uitleg ?? "ElevenLabs is voor dit account niet beschikbaar.";
          stopAudio = leesBriefing(zin, desktop, gebeurtenis => {
            if (sessie.current !== poging) return;
            bijSpraak(gebeurtenis);
            zetSpraakFout("elevenlabs");
            zetMelding(`${reden} Gskin gebruikt de lokale stem.`);
          });
        } else {
          bijSpraak(status, uitleg);
        }
      });
    }
  };

  if (!plek) return null;
  const label = actief ? "Stop met voorlezen" : beschikbaar ? "Lees de briefing voor" : "Hoor of er een briefing klaarstaat";
  return createPortal(<>
    <button type="button" className="gskin-briefing-spraak" aria-label={label} title={beschikbaar || actief ? label : undefined}
      aria-pressed={actief} onClick={bediening}>
      {!geladen && <img src="/atelier-lijnen-rust.svg" alt="" aria-hidden="true" />}
      <svg ref={svg} aria-hidden="true" viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" />
    </button>
    <span role="status" className={spraakFout && toonMelding ? "gskin-briefing-spraak-melding" : "sr-only"}>
      {(toonMelding && melding) || (!beschikbaar ? label : "")}
    </span>
  </>, plek);
}
