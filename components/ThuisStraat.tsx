"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { HueLamp } from "@/lib/hue";
import { berekenZonMaan, gewichtenVoorZonhoogte, maanSchaduwOffset, type ZonMaan } from "@/lib/hue/astronomie";
import { STANDAARD_DEBUG, useHueDebugAan, type HueDebugState } from "@/lib/hue/debug";
import { bepaalHueStand, rgbCss, sterkteVoorNiveau } from "@/lib/hue/kleur";
import { WEER_OPTIES, weerSoort, weerZonZichtbaarheid, type WeerSoort } from "@/lib/hue/weer";
import type { ThuisSceneNaam } from "./ThuisScene";
import { LICHTPUNTEN, lichtClip } from "@/lib/hue/street";
import { ThuisStraatDebug } from "./ThuisStraatDebug";

type Props = {
  zichtbaar?:boolean;
  lampen: HueLamp[];
  gekoppeld: boolean;
  eigenHuis: number;
  customLichten?: string[];
  gewenst?: { niveau: number; kleur?: ThuisSceneNaam } | null;
  weerConditie?: string | null;
};

type HuisLaag = { nr: number; hue?: boolean; kleur: string; buitenKleur: string; vensterOpacity: number; buitenOpacity: number };

const HUIS_NUMMERS = [1, 2, 3, 4, 5] as const;
const AMBIENT_VENSTER: Record<number, [number, number, number]> = {
  1: [255, 194, 120],
  2: [255, 203, 138],
  3: [255, 192, 116],
  4: [255, 186, 104],
  5: [255, 199, 130],
};
const AMBIENT_BUITEN: [number, number, number] = [255, 214, 164];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number, min: number, max: number) => {
  const t = clamp01((v - min) / (max - min));
  return t * t * (3 - 2 * t);
};
const hemelX = (azimut: number) => 8 + clamp01((azimut - 40) / 280) * 84;
const hemelY = (hoogte: number, max: number) => (160 - clamp01(hoogte / max) * 38) / 887 * 100;

function huisFactor(nr: number, datum: Date) {
  const dag = Math.floor(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()) / 86_400_000);
  const ruis = Math.abs(Math.sin(dag * 12.9898 + nr * 78.233) * 43758.5453) % 1;
  let factor = 0.58 + 0.42 * ruis;
  const uur = datum.getHours() + datum.getMinutes() / 60;
  if (uur < 5.5) factor *= 0.5;
  else if (uur < 7) factor *= 0.78;
  else if (uur >= 23.5) factor *= 0.7;
  return factor;
}

function maanFaseNaamVoor(verlichting: number, wassend: boolean) {
  if (verlichting < 0.04) return "Nieuwe maan";
  if (verlichting > 0.96) return "Volle maan";
  if (verlichting < 0.46) return wassend ? "Wassende sikkel" : "Afnemende sikkel";
  if (verlichting < 0.54) return wassend ? "Eerste kwartier" : "Laatste kwartier";
  return wassend ? "Wassende maan" : "Afnemende maan";
}

function gedeeldeStijl(kleur: string, opacity: number, mask: string, clipPath?: string): CSSProperties {
  const maskImage = `url(${mask})` + (mask.includes("exterior-") ? ", linear-gradient(to bottom, #000 74%, rgba(0,0,0,.32) 84%)" : "");
  return {
    backgroundColor: kleur,
    opacity,
    WebkitMaskImage: maskImage,
    maskImage,
    clipPath,
  };
}

export function ThuisStraat({ zichtbaar=true,lampen, gekoppeld, eigenHuis, customLichten, gewenst, weerConditie }: Props) {
  const debugAan = useHueDebugAan();
  const [debug, zetDebug] = useState<HueDebugState>(STANDAARD_DEBUG);
  const [nu, zetNu] = useState(() => new Date());

  useEffect(() => {
    if(!zichtbaar)return;zetNu(new Date());
    const timer = window.setInterval(() => { if (!document.hidden) zetNu(new Date()); }, 60_000);
    const bijZicht = () => { if (!document.hidden) zetNu(new Date()); };
    document.addEventListener("visibilitychange", bijZicht);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", bijZicht); };
  }, [zichtbaar]);

  const vandaag = useMemo<ZonMaan>(() => berekenZonMaan(nu), [nu]);
  const debugTijd = debugAan && debug.modus === "auto" && debug.tijd ? new Date(debug.tijd).getTime() : null;
  const autoBerekening = useMemo<ZonMaan>(
    () => berekenZonMaan(debugTijd !== null && Number.isFinite(debugTijd) ? new Date(debugTijd) : nu),
    [debugTijd, nu],
  );

  const handmatig = debugAan && debug.modus === "handmatig";
  const zonHoogte = handmatig ? debug.zonHoogte : autoBerekening.zonnehoogte;
  const zonAzimut = handmatig ? debug.zonAzimut : autoBerekening.zonAzimut;
  const maanHoogte = handmatig ? debug.maanHoogte : autoBerekening.maanhoogte;
  const maanAzimut = handmatig ? debug.maanAzimut : autoBerekening.maanAzimut;
  const maanVerlichting = handmatig ? clamp01(debug.maanVerlichting / 100) : autoBerekening.maanVerlichting;
  const maanWassend = handmatig ? debug.maanWassend : autoBerekening.maanWassend;
  const maanFaseNaam = handmatig ? maanFaseNaamVoor(maanVerlichting, maanWassend) : autoBerekening.maanFaseNaam;
  const gewichten = handmatig ? gewichtenVoorZonhoogte(zonHoogte) : {
    dagGewicht: autoBerekening.dagGewicht, schemerGewicht: autoBerekening.schemerGewicht, nachtGewicht: autoBerekening.nachtGewicht,
  };
  const { dagGewicht: dag, schemerGewicht: schemer, nachtGewicht: nacht } = gewichten;
  const fase = handmatig
    ? (dag > 0.55 ? "dag" : nacht > 0.55 ? "nacht" : zonAzimut < 180 ? "ochtendschemering" : "avondschemering")
    : autoBerekening.fase;

  const autoWeer = weerSoort(weerConditie);
  const soortWeer: WeerSoort = debugAan && debug.weer !== "auto" ? debug.weer : autoWeer;
  const weerZicht = weerZonZichtbaarheid(soortWeer);
  const weerLabel = WEER_OPTIES.find((optie) => optie.id === soortWeer)?.label ?? "Onbekend";

  const huisKeuze = debugAan && debug.eigenHuis !== null ? debug.eigenHuis : eigenHuis;
  const eigenHuisNr = Number.isInteger(huisKeuze) && huisKeuze >= 1 && huisKeuze <= 5 ? huisKeuze : 0;
  const gesimuleerd = debugAan && debug.hueSimulatie;
  const gesimuleerdeLampen = useMemo<HueLamp[]>(() => {
    if (!gesimuleerd) return [];
    const niveau = Math.round(debug.hueNiveau);
    const basis: HueLamp = {
      id: 1, naam: "Simulatie", niveau, aan: niveau > 0, bri: Math.round(niveau * 254 / 100),
      kleurmodus: debug.hueModus,
    };
    if (debug.hueModus === "ct") basis.ct = debug.hueCt;
    else { basis.hue = debug.hueHue; basis.sat = debug.hueSat; }
    return [basis, { ...basis, id: 2 }];
  }, [gesimuleerd, debug.hueNiveau, debug.hueModus, debug.hueCt, debug.hueHue, debug.hueSat]);
  const actueleLampen = gesimuleerdeLampen.length ? gesimuleerdeLampen : lampen;
  const hueStand = bepaalHueStand(actueleLampen, gewenst ?? undefined);
  const hueGekoppeld = gesimuleerd || gekoppeld;

  const donkerte = 1 - smooth(zonHoogte, -6, -0.833);
  const huizen = useMemo<HuisLaag[]>(() => HUIS_NUMMERS.map((nr) => {
    let modus: "hue" | "ambient" | "uit";
    if (eigenHuisNr === 0) modus = hueGekoppeld ? (hueStand.aan ? "hue" : "uit") : "ambient";
    else if (Math.min(nr, 4) === Math.min(eigenHuisNr, 4)) modus = hueGekoppeld ? (hueStand.aan ? "hue" : "uit") : "ambient";
    else modus = "ambient";
    if (modus === "hue") {
      return {
        nr,
        hue: true,
        kleur: rgbCss(hueStand.rgb),
        buitenKleur: rgbCss(hueStand.rgb),
        vensterOpacity: hueStand.sterkte,
        buitenOpacity: clamp01(hueStand.sterkte * 1.15 * donkerte * (0.26 + 0.74 * (1 - dag)) * 0.9),
      };
    }
    if (modus === "uit") return { nr, kleur: "", buitenKleur: "", vensterOpacity: 0, buitenOpacity: 0 };
    const factor = huisFactor(nr, nu);
    return {
      nr,
      kleur: rgbCss(AMBIENT_VENSTER[nr]),
      buitenKleur: rgbCss(AMBIENT_BUITEN),
      vensterOpacity: donkerte > 0 ? sterkteVoorNiveau(Math.max(15, (20 * schemer + 34 * nacht) * factor * donkerte)) : 0,
      buitenOpacity: clamp01((0.07 * schemer + 0.19 * nacht) * factor * donkerte),
    };
  }), [eigenHuisNr, hueGekoppeld, hueStand.aan, hueStand.sterkte, hueStand.rgb, dag, schemer, nacht, donkerte, nu]);

  const zonOpacity = smooth(zonHoogte, -3, 1.2) * weerZicht * clamp01(0.2 + 0.8 * Math.max(dag, schemer));
  const maanOpacity = (maanVerlichting > 0.02 ? smooth(maanHoogte, -1, 5) : 0) * weerZicht
    * clamp01(1 - dag * 1.15) * (0.3 + 0.7 * maanVerlichting);
  const maanSchaduw = maanSchaduwOffset(maanVerlichting);
  const sterrenOpacity = clamp01(1 - dag * 1.15) * (soortWeer === "helder" || soortWeer === "onbekend" ? 0.65 : soortWeer === "half" ? 0.3 : 0);

  const kleurNaam = soortWeer === "onbekend" ? "" : `, ${weerLabel.toLowerCase()}`;
  const hueTekst = !hueGekoppeld
    ? "Hue is niet gekoppeld; de straat heeft zacht omgevingslicht."
    : eigenHuisNr > 0
      ? `Woning ${eigenHuisNr} staat ${hueStand.aan ? `aan op ${hueStand.niveau}%` : "uit"}; de overige woningen hebben zacht omgevingslicht.`
      : `Alle woningen ${hueStand.aan ? `volgen Hue op ${hueStand.niveau}%` : "staan uit"}.`;

  const straatLagen = <>
        <img className="thuis-laag" src="/hue/street-base.png" alt="" draggable={false} />
        <img className="thuis-laag" src="/hue/street-night.png" alt="" draggable={false} style={{ opacity: nacht }} />
        <img className="thuis-laag" src="/hue/street-day.png" alt="" draggable={false} style={{ opacity: dag }} />
  </>;

  function lichtLagen(soort: "windows" | "exterior", halo = false) {
    if (customLichten === undefined) {
      return huizen.map(laag => {
        if (halo && !laag.hue) return null;
        const buiten = soort === "exterior";
        const opacity = halo ? laag.vensterOpacity * 0.22 : buiten ? laag.buitenOpacity : laag.vensterOpacity;
        return <span key={`${halo ? "halo" : soort}-${laag.nr}`} className={buiten ? "thuis-gloed thuis-buitenlicht" : "thuis-gloed"} style={gedeeldeStijl(buiten ? laag.buitenKleur : laag.kleur, opacity, `/hue/${halo ? "window-halo" : `${!buiten ? "windows-hue" : soort}-house`}-${laag.nr}.png`)} />;
      });
    }
    return LICHTPUNTEN.filter(punt => punt.soort === soort && customLichten.includes(punt.id)).map(punt => {
      const laag = huizen[punt.masker - 1];
      if (halo && !laag.hue) return null;
      const buiten = soort === "exterior";
      const opacity = halo ? laag.vensterOpacity * 0.22 : buiten ? laag.buitenOpacity : laag.vensterOpacity;
      return <span key={(halo ? "halo-" : "") + punt.id + punt.masker} className={buiten ? "thuis-gloed thuis-buitenlicht" : "thuis-gloed"} style={gedeeldeStijl(buiten ? laag.buitenKleur : laag.kleur, opacity, `/hue/${halo ? "window-halo" : `${!buiten ? "windows-hue" : soort}-house`}-${punt.masker}.png`, lichtClip(punt))} />;
    });
  }

  return <>
    <div className="thuis-venster thuis-straat" role="img" aria-label={`Hue-straat in Alkmaar: ${fase}${kleurNaam}. ${hueTekst}`}>
      <div className="thuis-wereld" aria-hidden="true">
        {straatLagen}

        {lichtLagen("windows")}
        <div className="thuis-gevel">{straatLagen}</div>
        {lichtLagen("windows", true)}
        {lichtLagen("exterior")}
        <span className="thuis-lantaarn-grond" style={{ opacity: Math.min(donkerte, smooth(1 - dag, .35, .9)) }} />
        <span className="thuis-straatlantaarn" style={{ opacity: Math.min(donkerte, smooth(1 - dag, .35, .9)) }} />

        {sterrenOpacity > 0.02 && <div className="thuis-sterren" style={{ opacity: sterrenOpacity }} />}

        {zonOpacity > 0.02 && <div className="thuis-hemellichaam thuis-zon" style={{ left: `${hemelX(zonAzimut)}%`, top: `${hemelY(zonHoogte, 60)}%`, opacity: zonOpacity }}>
          <img src="/hue/sun.png" alt="" draggable={false} />
        </div>}

        {maanOpacity > 0.02 && <div className="thuis-hemellichaam thuis-maan" style={{ left: `${hemelX(maanAzimut)}%`, top: `${hemelY(maanHoogte, 65)}%`, opacity: maanOpacity }}>
          <img src="/hue/moon.png" alt="" draggable={false} />
          <span className="thuis-maan-schijf">
            <span className="thuis-maan-schaduw" style={{
              opacity: maanVerlichting >= 0.985 ? 0 : 0.94,
              transform: `translateX(${(maanWassend ? -1 : 1) * maanSchaduw * 100}%)`,
            }} />
          </span>
        </div>}

        {soortWeer !== "helder" && soortWeer !== "onbekend" && <div className={`thuis-weer thuis-weer-${soortWeer}`} />}
      </div>
      <span className="thuis-aanwezig">Ik ben thuis</span>
    </div>
    {debugAan && <ThuisStraatDebug debug={debug} zetDebug={zetDebug} autoBerekening={autoBerekening} vandaag={vandaag}
      eigenHuisInstelling={eigenHuis} weerLabel={`${weerLabel}${debug.weer === "auto" && weerConditie ? ` — ${weerConditie}` : ""}`} />}
  </>;
}
