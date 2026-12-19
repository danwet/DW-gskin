"use client";

import { useEffect, useRef, useState } from "react";
import { SonosSpeler } from "./Sonos";
import { ThuisScene, type ThuisSceneNaam } from "./ThuisScene";
import { ThuisSceneDag } from "./ThuisSceneDag";
import { useApp } from "./AppProvider";
import { hueLampen, type HueScene } from "@/lib/hue";
import { thuisWebVerzoek, type ThuisVerbinding } from "@/lib/thuis-verbinding";

const SCENES: { id: ThuisSceneNaam; naam: string; dim: number; stip: string }[] = [
  { id: "avond", naam: "Avond", dim: 40, stip: "#ec8b4d" },
  { id: "lezen", naam: "Lezen", dim: 100, stip: "#ffe9b6" },
  { id: "film", naam: "Film", dim: 30, stip: "#e44646" },
  { id: "uit", naam: "Uit", dim: 0, stip: "#737483" },
];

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
export function ThuisPaneel({verbinding}:{verbinding:ThuisVerbinding}) {
  const [scene, zetScene] = useState<ThuisSceneNaam>("avond");
  const [dim, zetDim] = useState(SCENES[0].dim);
  const donker = useDonker();
  const { desktop, settings: { hueBrug, hueSleutel, hueLampIds } } = useApp();
  const gekoppeld = verbinding.hue;
  const [hueFout, zetHueFout] = useState("");
  const revisie = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const reeks = useRef(Promise.resolve());

  useEffect(() => {
    if (!gekoppeld || verbinding.lampen.length !== 2 || timer.current !== undefined) return;
    const gemiddeld = Math.round((verbinding.lampen[0].niveau + verbinding.lampen[1].niveau) / 2);
    zetDim(gemiddeld);
    zetScene(huidig => gemiddeld === 0 ? "uit" : huidig === "uit" ? "avond" : huidig);
  },[gekoppeld,verbinding.lampen]);

  useEffect(() => () => {
    revisie.current++;
    window.clearTimeout(timer.current);
  },[]);

  function stelDimIn(niveau: number, kleur?: HueScene) {
    zetDim(niveau);
    if (!gekoppeld) return;
    const versie = ++revisie.current;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      reeks.current = reeks.current.then(async () => {
        if (versie !== revisie.current) return;
        try {
          if (desktop) {
            await hueLampen(hueBrug.trim(), hueSleutel.trim(), { ids: hueLampIds, niveau, scene: kleur });
          } else {
            const response = await thuisWebVerzoek("/hue", {method:"POST",headers:{"Content-Type":"application/json"},
              body:JSON.stringify({niveau,scene:kleur})});
            if (!response.ok) throw new Error("Hue kon niet worden ingesteld.");
          }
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
      <span className="thuis-aanwezig">Ik ben thuis</span>
    </div>

    {gekoppeld && <>
    <div className="thuis-scenes" role="group" aria-label="Lichtscène">
      {SCENES.map((optie) => (
        <button key={optie.id} type="button" aria-pressed={scene === optie.id}
          className={"thuis-scene-knop" + (optie.id === "uit" ? " thuis-scene-uit" : "") + (scene === optie.id ? " is-aan" : "")}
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

    </>}
    {gekoppeld && hueFout && <p role="status" className="text-[12px] text-[var(--muted)]">{hueFout}</p>}

    {verbinding.sonos && <SonosSpeler lokaalWeb={!desktop}/>}
  </div>;
}
