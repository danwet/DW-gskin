import type { HueLamp } from "../hue";

export type SceneNaam = "avond" | "lezen" | "film" | "uit";
export type Kleurmodus = "ct" | "hs" | "vast";

export type HueKleur = {
  aan: boolean;
  niveau: number;
  sterkte: number;
  rgb: [number, number, number];
  modus: Kleurmodus;
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function rgbCss(rgb: [number, number, number]) {
  return `rgb(${Math.round(rgb[0])} ${Math.round(rgb[1])} ${Math.round(rgb[2])})`;
}

/** Kleurtemperatuur (mired, zoals Hue die gebruikt) naar RGB. */
export function ctNaarRgb(ct: number): [number, number, number] {
  const kelvin = clamp(1_000_000 / Math.max(1, ct), 1000, 40_000);
  const t = kelvin / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255)];
}

/** Hue verzadiging (0–254) en tint (0–65535) naar RGB. */
export function hsNaarRgb(hue: number, sat: number): [number, number, number] {
  const h = ((((hue % 65_536) + 65_536) % 65_536) / 65_536) * 6;
  const s = clamp(sat / 254, 0, 1);
  const i = Math.floor(h);
  const f = h - i;
  const p = 1 - s;
  const q = 1 - s * f;
  const t = 1 - s * (1 - f);
  const [r, g, b] = i === 0 ? [1, t, p] : i === 1 ? [q, 1, p] : i === 2 ? [p, 1, t] : i === 3 ? [p, q, 1] : i === 4 ? [t, p, 1] : [1, p, q];
  return [r * 255, g * 255, b * 255];
}

export const SCENE_KLEUR: Record<SceneNaam, [number, number, number]> = {
  avond: hsNaarRgb(5800, 185),
  lezen: ctNaarRgb(250),
  film: hsNaarRgb(0, 254),
  uit: [255, 214, 170],
};

export function lampKleur(lamp: HueLamp): { rgb: [number, number, number]; modus: Kleurmodus } {
  const modus = lamp.kleurmodus?.toLowerCase();
  const heeftHs = typeof lamp.hue === "number" && typeof lamp.sat === "number";
  const heeftCt = typeof lamp.ct === "number";
  if (modus === "ct" && heeftCt) return { rgb: ctNaarRgb(lamp.ct!), modus: "ct" };
  if ((modus === "hs" || modus === "hsbk" || modus === "xy") && heeftHs) return { rgb: hsNaarRgb(lamp.hue!, lamp.sat!), modus: "hs" };
  if (heeftCt && (!heeftHs || (lamp.sat ?? 0) < 12)) return { rgb: ctNaarRgb(lamp.ct!), modus: "ct" };
  if (heeftHs) return { rgb: hsNaarRgb(lamp.hue!, lamp.sat!), modus: "hs" };
  if (heeftCt) return { rgb: ctNaarRgb(lamp.ct!), modus: "ct" };
  return { rgb: [255, 206, 155], modus: "vast" };
}

export function sterkteVoorNiveau(niveau: number): number {
  if (niveau <= 0) return 0;
  return clamp(0.12 + 0.88 * Math.pow(clamp(niveau, 0, 100) / 100, 0.5), 0, 1);
}

export type HueStand = { aan: boolean; niveau: number; sterkte: number; rgb: [number, number, number]; modus: Kleurmodus };

/**
 * Bepaalt de eigen woningverlichting uit de Hue-lampen. Een lokale bediening
 * (scèneknop/dimmer) geeft tijdelijk een optimistische kleur en helderheid.
 */
export function bepaalHueStand(lampen: HueLamp[], gewenst?: { niveau: number; kleur?: SceneNaam }): HueStand {
  if (gewenst) {
    const niveau = clamp(Math.round(gewenst.niveau), 0, 100);
    if (niveau <= 0 || gewenst.kleur === "uit") return { aan: false, niveau: 0, sterkte: 0, rgb: [255, 206, 155], modus: "vast" };
    if (gewenst.kleur) return { aan: true, niveau, sterkte: sterkteVoorNiveau(niveau), rgb: [...SCENE_KLEUR[gewenst.kleur]], modus: "vast" };
    const actuele = bepaalHueStand(lampen);
    return { ...actuele, aan: true, niveau, sterkte: sterkteVoorNiveau(niveau) };
  }
  if (!lampen.length) return { aan: false, niveau: 0, sterkte: 0, rgb: [255, 206, 155], modus: "vast" };
  const actief = lampen.filter((lamp) => lamp.aan !== false && (lamp.niveau ?? 0) > 0);
  if (!actief.length) return { aan: false, niveau: 0, sterkte: 0, rgb: [255, 206, 155], modus: "vast" };
  const niveau = Math.round(actief.reduce((som, lamp) => som + lamp.niveau, 0) / actief.length);
  let r = 0, g = 0, b = 0, totaal = 0;
  let modus: Kleurmodus = "vast";
  for (const lamp of actief) {
    const gewicht = Math.max(0.15, lamp.niveau / 100);
    const kleur = lampKleur(lamp);
    r += kleur.rgb[0] * gewicht;
    g += kleur.rgb[1] * gewicht;
    b += kleur.rgb[2] * gewicht;
    totaal += gewicht;
    if (modus === "vast") modus = kleur.modus;
  }
  const rgb: [number, number, number] = [r / totaal, g / totaal, b / totaal];
  // Zeer verzadigd kleurlicht iets verzachten zodat het als gloed natuurlijk blijft.
  const zacht: [number, number, number] = [clamp(rgb[0] * 0.88 + 255 * 0.12, 0, 255), clamp(rgb[1] * 0.88 + 255 * 0.12, 0, 255), clamp(rgb[2] * 0.88 + 255 * 0.12, 0, 255)];
  return { aan: true, niveau, sterkte: sterkteVoorNiveau(niveau), rgb: zacht, modus };
}
