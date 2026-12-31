"use client";

import { useEffect, useRef, useState } from "react";
import { SonosSpeler } from "./Sonos";
import type { ThuisSceneNaam } from "./ThuisScene";
import { ThuisStraat } from "./ThuisStraat";
import { useApp } from "./AppProvider";
import { hueLampen, type HueScene } from "@/lib/hue";
import { thuisWebVerzoek, type ThuisVerbinding } from "@/lib/thuis-verbinding";

const SCENES: { id: ThuisSceneNaam; naam: string; dim: number; stip: string }[] = [
  { id: "avond", naam: "Avond", dim: 40, stip: "#ec8b4d" },
  { id: "lezen", naam: "Lezen", dim: 100, stip: "#ffe9b6" },
  { id: "film", naam: "Film", dim: 30, stip: "#e44646" },
  { id: "uit", naam: "Uit", dim: 0, stip: "#737483" },
];

/**
 * Thuis: de Hue Living Street met scènes, dimmer en het Sonos-blok.
 * De straat volgt de astronomie en de echte Hue-status; bij een gekozen eigen
 * woning krijgen de overige woningen zacht autonoom omgevingslicht.
 */
export function ThuisPaneel({verbinding,zichtbaar=true}:{verbinding:ThuisVerbinding;zichtbaar?:boolean}) {
  const beginDim=verbinding.hue&&verbinding.lampen.length===2?Math.round((verbinding.lampen[0].niveau+verbinding.lampen[1].niveau)/2):SCENES[0].dim;
  const [scene, zetScene] = useState<ThuisSceneNaam>(beginDim===0?"uit":"avond");
  const [dim, zetDim] = useState(beginDim);
  const [gewenst, zetGewenst] = useState<{ niveau: number; kleur?: ThuisSceneNaam } | null>(null);
  const { desktop, weather, settings: { hueBrug, hueSleutel, hueLampIds, hueEigenHuis, hueCustomLightsAan, hueCustomLights } } = useApp();
  const gekoppeld = verbinding.hue;
  const [hueFout, zetHueFout] = useState("");
  const revisie = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const optimistischTimer = useRef<number | undefined>(undefined);
  const reeks = useRef(Promise.resolve());

  useEffect(() => {
    if (!gekoppeld || verbinding.lampen.length !== 2 || timer.current !== undefined || gewenst) return;
    const gemiddeld = Math.round((verbinding.lampen[0].niveau + verbinding.lampen[1].niveau) / 2);
    zetDim(gemiddeld);
    zetScene(huidig => gemiddeld === 0 ? "uit" : huidig === "uit" ? "avond" : huidig);
  },[gekoppeld,verbinding.lampen]);

  useEffect(() => () => {
    revisie.current++;
    window.clearTimeout(timer.current);
    window.clearTimeout(optimistischTimer.current);
  },[]);

  function stelDimIn(niveau: number, kleur?: HueScene) {
    zetDim(niveau);
    if (!gekoppeld) return;
    const versie = ++revisie.current;
    window.clearTimeout(timer.current);
    window.clearTimeout(optimistischTimer.current);
    zetGewenst({ niveau, kleur });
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
          if (versie === revisie.current) {
            zetHueFout("");
            window.dispatchEvent(new Event("gskin2:thuis-verbinding"));
            optimistischTimer.current = window.setTimeout(() => {
              if (versie === revisie.current) zetGewenst(null);
            }, 900);
          }
        } catch (fout) {
          if (versie === revisie.current) {
            zetGewenst(null);
            zetHueFout(fout instanceof Error ? fout.message : "Dimmen is mislukt.");
          }
        }
      });
    }, 140);
  }

  const kiesScene = (id: ThuisSceneNaam, niveau: number) => {
    zetScene(id);
    stelDimIn(niveau, id === "uit" ? undefined : id);
  };

  return <div className="thuis">
    <ThuisStraat zichtbaar={zichtbaar} lampen={verbinding.lampen} gekoppeld={gekoppeld} eigenHuis={hueEigenHuis ?? 0} customLichten={hueCustomLightsAan ? hueCustomLights : undefined}
      gewenst={gekoppeld ? gewenst : null} weerConditie={weather?.condition ?? null} />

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

    {verbinding.sonos && <SonosSpeler lokaalWeb={!desktop} zichtbaar={zichtbaar}/>}
  </div>;
}
