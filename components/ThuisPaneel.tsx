"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipForward } from "lucide-react";
import { ThuisScene, type ThuisSceneNaam } from "./ThuisScene";
import { ThuisSceneDag } from "./ThuisSceneDag";
import { useApp } from "./AppProvider";
import { hueLampen, type HueScene } from "@/lib/hue";

const SCENES: { id: ThuisSceneNaam; naam: string; dim: number; stip: string }[] = [
  { id: "avond", naam: "Avond", dim: 65, stip: "#e89155" },
  { id: "lezen", naam: "Lezen", dim: 100, stip: "#ffe9b6" },
  { id: "film", naam: "Film", dim: 30, stip: "#aa95e8" },
  { id: "uit", naam: "Uit", dim: 0, stip: "#737483" },
];

const KAMERS = ["Woonkamer", "Keuken", "Slaapkamer"];

/** Volgt het dark-thema (de app zet daarvoor de `dark`-klasse op <html>). */
function useDonker() {
  const [donker, zetDonker] = useState(false);
  useEffect(() => {
    const html = document.documentElement;
    const meet = () => zetDonker(html.classList.contains("dark"));
    meet();
    const kijker = new MutationObserver(meet);
    kijker.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => kijker.disconnect();
  }, []);
  return donker;
}

/**
 * Thuis: Hue-scènes met dimmer en het Sonos-blok. Vormgeving volgt de mockup
 * (nachtraam + lavendel accent); kleuren komen uit het thema zodat light en
 * dark allebei kloppen.
 */
export function ThuisPaneel() {
  const [scene, zetScene] = useState<ThuisSceneNaam>("avond");
  const [dim, zetDim] = useState(65);
  const [kamer, zetKamer] = useState(0);
  const [speelt, zetSpeelt] = useState(true);
  const [alternatief, zetAlternatief] = useState(false);
  const donker = useDonker();
  const { desktop, settings: { hueBrug, hueSleutel, hueLampIds } } = useApp();
  const gekoppeld = desktop && !!hueBrug.trim() && !!hueSleutel.trim() && hueLampIds.length === 2;
  const [hueFout, zetHueFout] = useState("");
  const revisie = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const reeks = useRef(Promise.resolve());

  useEffect(() => {
    if (!gekoppeld) return;
    const controller = new AbortController();
    const start = revisie.current;
    void hueLampen(hueBrug.trim(), hueSleutel.trim(), undefined, controller.signal).then(lampen => {
      if (controller.signal.aborted || start !== revisie.current) return;
      const groep = lampen.filter(lamp=>hueLampIds.includes(lamp.id));
      if (groep.length !== 2) throw new Error("Haal de lampen opnieuw op in Instellingen.");
      zetDim(Math.round((groep[0].niveau + groep[1].niveau) / 2));
      zetHueFout("");
    }).catch(fout => {
      if (!controller.signal.aborted && start === revisie.current) zetHueFout(fout.message);
    });
    return () => {
      controller.abort();
      revisie.current++;
      window.clearTimeout(timer.current);
    };
  }, [gekoppeld, hueBrug, hueSleutel, hueLampIds]);

  function stelDimIn(niveau: number, kleur?: HueScene) {
    zetDim(niveau);
    if (!gekoppeld) return;
    const versie = ++revisie.current;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      reeks.current = reeks.current.then(async () => {
        if (versie !== revisie.current) return;
        try {
          await hueLampen(hueBrug.trim(), hueSleutel.trim(), { ids: hueLampIds, niveau, scene: kleur });
          if (versie === revisie.current) zetHueFout("");
        } catch (fout) {
          if (versie === revisie.current) zetHueFout(fout instanceof Error ? fout.message : "Dimmen is mislukt.");
        }
      });
    }, 140);
  }


  const kiesScene = (id: ThuisSceneNaam, niveau: number) => {
    zetScene(id);
    stelDimIn(niveau, id === "uit" ? undefined : id);
  };

  return <div className="thuis">
    <div className="thuis-venster">
      {donker ? <ThuisScene scene={scene} dim={dim} /> : <ThuisSceneDag scene={scene} dim={dim} />}
      <button type="button" className="thuis-kamer focus-ring" aria-label="Kamer kiezen"
        onClick={() => zetKamer((huidig) => (huidig + 1) % KAMERS.length)}>
        {KAMERS[kamer]} ⌄
      </button>
      <span className="thuis-aanwezig">Ik ben thuis</span>
    </div>

    <div className="thuis-scenes" role="group" aria-label="Lichtscène">
      {SCENES.map((optie) => (
        <button key={optie.id} type="button" aria-pressed={scene === optie.id}
          className={"thuis-scene-knop" + (scene === optie.id ? " is-aan" : "")}
          onClick={() => kiesScene(optie.id, optie.dim)}>
          <span className="thuis-dot" style={{ background: optie.stip }} aria-hidden />
          {optie.naam}
        </button>
      ))}
    </div>

    <div className="thuis-dim">
      <input type="range" min={0} max={100} value={dim} aria-label="Helderheid"
        onChange={(event) => {
          const niveau = Number(event.target.value);
          stelDimIn(niveau);
          if (niveau > 0 && scene === "uit") zetScene("avond");
          if (niveau === 0) zetScene("uit");
        }} />
      <small>{dim}%</small>
    </div>

    {gekoppeld && hueFout && <p role="status" className="text-[12px] text-[var(--muted)]">{hueFout}</p>}

    <div className="thuis-sonos">
      <small className="thuis-label">SONOS / {KAMERS[kamer].toUpperCase()}</small>
      <div className="thuis-speler">
        <span className="thuis-hoes" aria-hidden />
        <span className="thuis-nummer">
          <strong>{alternatief ? "Gravity" : "Slow Dancing in a Burning Room"}</strong>
          <small>{alternatief ? "John Mayer · Continuum" : "John Mayer · Continuum"}</small>
        </span>
        <span className="thuis-knoppen">
          <button type="button" className="thuis-speel focus-ring" aria-label={speelt ? "Pauzeren" : "Afspelen"}
            onClick={() => zetSpeelt((huidig) => !huidig)}>
            {speelt ? <Pause size={16} fill="currentColor" aria-hidden /> : <Play size={16} fill="currentColor" aria-hidden />}
          </button>
          <button type="button" className="thuis-volgende focus-ring" aria-label="Volgende"
            onClick={() => zetAlternatief((huidig) => !huidig)}>
            <SkipForward size={20} aria-hidden />
          </button>
        </span>
      </div>
      <div className="thuis-tijden">
        <small>1:39</small>
        <small>{alternatief ? "3:24" : "4:02"}</small>
      </div>
    </div>
  </div>;
}
