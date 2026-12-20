"use client";

import type { Dispatch, SetStateAction } from "react";
import type { ZonMaan } from "@/lib/hue/astronomie";
import { naarDateTimeLokaal } from "@/lib/hue/astronomie";
import type { HueDebugState } from "@/lib/hue/debug";
import { HUIS_NAMEN } from "@/lib/hue/street";
import { WEER_OPTIES } from "@/lib/hue/weer";

type Props = {
  debug: HueDebugState;
  zetDebug: Dispatch<SetStateAction<HueDebugState>>;
  autoBerekening: ZonMaan;
  vandaag: ZonMaan;
  eigenHuisInstelling: number;
  weerLabel: string;
};

const tijd = (datum: Date | null) => datum ? datum.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" }) : "—";

export function ThuisStraatDebug({ debug, zetDebug, autoBerekening, vandaag, eigenHuisInstelling, weerLabel }: Props) {
  const wijzig = (deel: Partial<HueDebugState>) => zetDebug((huidig) => ({ ...huidig, ...deel }));
  const presetDatum = (uur: number, minuut: number, dagOffset = 0) => {
    const datum = new Date();
    datum.setDate(datum.getDate() + dagOffset);
    datum.setHours(uur, minuut, 0, 0);
    return naarDateTimeLokaal(datum);
  };
  const kiesScene = (scene: "avond" | "lezen" | "film" | "uit") => {
    if (scene === "uit") wijzig({ hueSimulatie: true, hueNiveau: 0 });
    else if (scene === "lezen") wijzig({ hueSimulatie: true, hueNiveau: 100, hueModus: "ct", hueCt: 250 });
    else if (scene === "film") wijzig({ hueSimulatie: true, hueNiveau: 30, hueModus: "hs", hueHue: 0, hueSat: 254 });
    else wijzig({ hueSimulatie: true, hueNiveau: 40, hueModus: "hs", hueHue: 5800, hueSat: 185 });
  };
  const schakelHandmatig = (modus: "auto" | "handmatig") => {
    if (modus === "handmatig") {
      wijzig({
        modus,
        zonHoogte: Math.round(autoBerekening.zonnehoogte),
        zonAzimut: Math.round(autoBerekening.zonAzimut),
        maanHoogte: Math.round(autoBerekening.maanhoogte),
        maanAzimut: Math.round(autoBerekening.maanAzimut),
        maanVerlichting: Math.round(autoBerekening.maanVerlichting * 100),
        maanWassend: autoBerekening.maanWassend,
      });
    } else wijzig({ modus });
  };
  const zicht = Math.round(autoBerekening.maanVerlichting * 100);
  return <details className="thuis-debug" open>
    <summary>Hue Living Street — debug (alleen lokaal)</summary>
    <div className="thuis-debug-vak">
      <div className="thuis-debug-rij">
        <strong>Tijd &amp; zon</strong>
        <select aria-label="Tijdmodus" value={debug.modus} onChange={(event) => schakelHandmatig(event.target.value as "auto" | "handmatig")}>
          <option value="auto">Auto (astronomie)</option>
          <option value="handmatig">Handmatig</option>
        </select>
        <input type="datetime-local" aria-label="Datum en tijd" value={debug.tijd} disabled={debug.modus === "handmatig"}
          onChange={(event) => wijzig({ tijd: event.target.value })} />
        <button type="button" onClick={() => wijzig({ tijd: "" })}>Nu</button>
        <button type="button" onClick={() => wijzig({ tijd: vandaag.zonsopkomst ? naarDateTimeLokaal(vandaag.zonsopkomst) : "" })}>Zonsopkomst</button>
        <button type="button" onClick={() => wijzig({ tijd: presetDatum(13, 0) })}>Middag</button>
        <button type="button" onClick={() => wijzig({ tijd: vandaag.zonsondergang ? naarDateTimeLokaal(new Date(vandaag.zonsondergang.getTime() + 25 * 60_000)) : "" })}>Blauwe uur</button>
        <button type="button" onClick={() => wijzig({ tijd: vandaag.zonsondergang ? naarDateTimeLokaal(vandaag.zonsondergang) : "" })}>Zonsondergang</button>
        <button type="button" onClick={() => wijzig({ tijd: presetDatum(1, 0, 1) })}>Middernacht</button>
      </div>
      {debug.modus === "handmatig" && <>
        <div className="thuis-debug-rij">
          <strong>Zon</strong>
          <label>Hoogte <input type="range" min={-15} max={60} value={debug.zonHoogte} onChange={(event) => wijzig({ zonHoogte: Number(event.target.value) })} /> <output>{debug.zonHoogte}°</output></label>
          <label>Azimut <input type="range" min={40} max={320} value={debug.zonAzimut} onChange={(event) => wijzig({ zonAzimut: Number(event.target.value) })} /> <output>{debug.zonAzimut}°</output></label>
        </div>
        <div className="thuis-debug-rij">
          <strong>Maan</strong>
          <label>Hoogte <input type="range" min={-10} max={60} value={debug.maanHoogte} onChange={(event) => wijzig({ maanHoogte: Number(event.target.value) })} /> <output>{debug.maanHoogte}°</output></label>
          <label>Azimut <input type="range" min={0} max={360} value={debug.maanAzimut} onChange={(event) => wijzig({ maanAzimut: Number(event.target.value) })} /> <output>{debug.maanAzimut}°</output></label>
          <label>Verlichting <input type="range" min={0} max={100} value={debug.maanVerlichting} onChange={(event) => wijzig({ maanVerlichting: Number(event.target.value) })} /> <output>{debug.maanVerlichting}%</output></label>
          <label><input type="checkbox" checked={debug.maanWassend} onChange={(event) => wijzig({ maanWassend: event.target.checked })} /> wassend</label>
        </div>
      </>}
      <div className="thuis-debug-rij">
        <strong>Hue</strong>
        <label><input type="checkbox" checked={debug.hueSimulatie} onChange={(event) => wijzig({ hueSimulatie: event.target.checked })} /> simuleren</label>
        <label>Helderheid <input type="range" min={0} max={100} value={debug.hueNiveau} onChange={(event) => wijzig({ hueSimulatie: true, hueNiveau: Number(event.target.value) })} /> <output>{debug.hueNiveau}%</output></label>
        <select aria-label="Hue kleurmodus" value={debug.hueModus} onChange={(event) => wijzig({ hueSimulatie: true, hueModus: event.target.value as "ct" | "hs" })}>
          <option value="ct">Kleurtemperatuur</option>
          <option value="hs">Kleur (hue/sat)</option>
        </select>
        {debug.hueModus === "ct"
          ? <label>CT <input type="range" min={153} max={500} value={debug.hueCt} onChange={(event) => wijzig({ hueSimulatie: true, hueCt: Number(event.target.value) })} /> <output>{Math.round(1_000_000 / debug.hueCt)} K</output></label>
          : <>
            <label>Tint <input type="range" min={0} max={65_535} step={100} value={debug.hueHue} onChange={(event) => wijzig({ hueSimulatie: true, hueHue: Number(event.target.value) })} /> <output>{Math.round(debug.hueHue / 65_536 * 360)}°</output></label>
            <label>Verzadiging <input type="range" min={0} max={254} value={debug.hueSat} onChange={(event) => wijzig({ hueSimulatie: true, hueSat: Number(event.target.value) })} /> <output>{debug.hueSat}</output></label>
          </>}
        <span className="thuis-debug-knoppen">
          <button type="button" onClick={() => kiesScene("avond")}>Avond</button>
          <button type="button" onClick={() => kiesScene("lezen")}>Lezen</button>
          <button type="button" onClick={() => kiesScene("film")}>Film</button>
          <button type="button" onClick={() => kiesScene("uit")}>Uit</button>
        </span>
      </div>
      <div className="thuis-debug-rij">
        <strong>Woning &amp; weer</strong>
        <select aria-label="Eigen woning (debug)" value={debug.eigenHuis === null ? "instelling" : String(debug.eigenHuis)}
          onChange={(event) => wijzig({ eigenHuis: event.target.value === "instelling" ? null : Number(event.target.value) })}>
          <option value="instelling">Instelling: {eigenHuisInstelling > 0 ? `woning ${eigenHuisInstelling}` : "geen"}</option>
          <option value={0}>Geen — alle woningen volgen Hue</option>
          {HUIS_NAMEN.map((naam, index) => <option key={naam} value={index + 1}>Woning {index + 1} — {naam}</option>)}
        </select>
        <select aria-label="Weer (debug)" value={debug.weer} onChange={(event) => wijzig({ weer: event.target.value as HueDebugState["weer"] })}>
          {WEER_OPTIES.map((optie) => <option key={optie.id} value={optie.id}>{optie.label}</option>)}
        </select>
      </div>
      <p className="thuis-debug-uitkomst">
        {autoBerekening.fase} · op {tijd(autoBerekening.zonsopkomst)} · onder {tijd(autoBerekening.zonsondergang)} · zon {Math.round(autoBerekening.zonnehoogte)}° / az {Math.round(autoBerekening.zonAzimut)}° · maan {Math.round(autoBerekening.maanhoogte)}° / az {Math.round(autoBerekening.maanAzimut)}° · {zicht}% {autoBerekening.maanFaseNaam} · weer: {weerLabel}
      </p>
    </div>
  </details>;
}
