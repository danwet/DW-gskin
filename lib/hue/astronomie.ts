export const ALKMAAR = { breedte: 52.6324, lengte: 4.7534, tijdzone: "Europe/Amsterdam" } as const;

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const sin = (d: number) => Math.sin(d * RAD);
const cos = (d: number) => Math.cos(d * RAD);
const tan = (d: number) => Math.tan(d * RAD);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const mod = (v: number, m: number) => ((v % m) + m) % m;

export type ZonMaan = {
  datum: Date;
  zonsopkomst: Date | null;
  zonsondergang: Date | null;
  ochtendschemering: Date | null;
  avondschemering: Date | null;
  zonnehoogte: number;
  zonAzimut: number;
  maanhoogte: number;
  maanAzimut: number;
  maanVerlichting: number;
  maanWassend: boolean;
  maanFaseNaam: string;
  dagGewicht: number;
  schemerGewicht: number;
  nachtGewicht: number;
  fase: "nacht" | "ochtendschemering" | "dag" | "avondschemering";
};

type ZonStand = { declinatie: number; eqTijd: number; hoogte: number; azimut: number };

function juliaanseEeuw(datum: Date) {
  const jd = datum.getTime() / 86_400_000 + 2_440_587.5;
  return { jd, T: (jd - 2_451_545) / 36_525 };
}

function zonStand(datum: Date, breedte: number, lengte: number, stand = false): ZonStand {
  const { T } = juliaanseEeuw(datum);
  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const wareLengte = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = wareLengte - 0.00569 - 0.00478 * sin(omega);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * cos(omega);
  const declinatie = Math.asin(sin(eps) * sin(lambda)) * DEG;
  const y = tan(eps / 2) ** 2;
  const eqTijd = 4 * DEG * (y * sin(2 * L0) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L0) - 0.5 * y * y * sin(4 * L0) - 1.25 * e * e * sin(2 * M));
  if (!stand) return { declinatie, eqTijd, hoogte: 0, azimut: 0 };
  const utcMinuten = datum.getUTCHours() * 60 + datum.getUTCMinutes() + datum.getUTCSeconds() / 60 + datum.getUTCMilliseconds() / 60_000;
  const wareZonnetijd = mod(utcMinuten + eqTijd + 4 * lengte, 1440);
  const uurhoek = wareZonnetijd / 4 - 180;
  const zenit = Math.acos(clamp(sin(breedte) * sin(declinatie) + cos(breedte) * cos(declinatie) * cos(uurhoek), -1, 1));
  const hoogte = 90 - zenit * DEG;
  const azimut = mod(Math.atan2(sin(uurhoek), cos(uurhoek) * sin(breedte) - tan(declinatie) * cos(breedte)) * DEG + 180, 360);
  return { declinatie, eqTijd, hoogte, azimut };
}

/** Richting naar de zon in aardvaste ECEF-assen (geografische noordpool,
 * Greenwich en 90° oost). Onafhankelijk van locatie en tijdzone. */
export function zonrichtingOpAarde(datum: Date): readonly [number, number, number] {
  const { declinatie, eqTijd } = zonStand(datum, 0, 0);
  const utcMinuten = datum.getUTCHours() * 60 + datum.getUTCMinutes() + datum.getUTCSeconds() / 60 + datum.getUTCMilliseconds() / 60_000;
  // De subsolaire lengte is de meridiaan waar de ware zonnetijd 12:00 is.
  const lengte = 180 - (utcMinuten + eqTijd) / 4;
  return [cos(declinatie) * cos(lengte), cos(declinatie) * sin(lengte), sin(declinatie)];
}

function dagVanDatum(datum: Date): { jaar: number; maand: number; dag: number } {
  const delen = new Intl.DateTimeFormat("en-CA", { timeZone: ALKMAAR.tijdzone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(datum);
  const getal = (type: string) => Number(delen.find((deel) => deel.type === type)?.value ?? 0);
  return { jaar: getal("year"), maand: getal("month"), dag: getal("day") };
}

function zonTijden(datum: Date, breedte: number, lengte: number) {
  const { jaar, maand, dag } = dagVanDatum(datum);
  const middag = new Date(Date.UTC(jaar, maand - 1, dag, 12));
  const { declinatie, eqTijd } = zonStand(middag, breedte, lengte);
  const middernacht = Date.UTC(jaar, maand - 1, dag);
  const zonneMiddag = 720 - 4 * lengte - eqTijd;
  const maak = (minuten: number | null) => minuten === null ? null : new Date(middernacht + Math.round(minuten * 60_000));
  const uurhoek = (h0: number) => {
    const waarde = (sin(h0) - sin(breedte) * sin(declinatie)) / (cos(breedte) * cos(declinatie));
    if (waarde > 1 || waarde < -1) return null;
    return Math.acos(waarde) * DEG;
  };
  const op = uurhoek(-0.833);
  const schemer = uurhoek(-6);
  return {
    zonsopkomst: maak(op === null ? null : zonneMiddag - 4 * op),
    zonsondergang: maak(op === null ? null : zonneMiddag + 4 * op),
    ochtendschemering: maak(schemer === null ? null : zonneMiddag - 4 * schemer),
    avondschemering: maak(schemer === null ? null : zonneMiddag + 4 * schemer),
  };
}

function maanStand(datum: Date, breedte: number, lengte: number, zonLambda: number) {
  const { jd, T } = juliaanseEeuw(datum);
  const Lp = mod(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T + T ** 3 / 538_841 - T ** 4 / 65_194_000, 360);
  const D = mod(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T + T ** 3 / 545_868 - T ** 4 / 113_065_000, 360);
  const M = mod(357.5291092 + 35999.0502909 * T - 0.0001536 * T * T + T ** 3 / 24_490_000, 360);
  const Mp = mod(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T + T ** 3 / 69_699 - T ** 4 / 14_712_000, 360);
  const F = mod(93.272095 + 483202.0175233 * T - 0.0036539 * T * T - T ** 3 / 3_526_000 + T ** 4 / 863_310_000, 360);
  const lengteMaan = mod(Lp + 6.289 * sin(Mp) + 1.274 * sin(2 * D - Mp) + 0.658 * sin(2 * D) + 0.214 * sin(2 * Mp)
    - 0.186 * sin(M) - 0.114 * sin(2 * F) + 0.059 * sin(2 * D - 2 * Mp) + 0.057 * sin(2 * D - M - Mp)
    + 0.053 * sin(2 * D + Mp) + 0.046 * sin(2 * D - M) + 0.041 * sin(M - Mp) - 0.035 * sin(D)
    - 0.031 * sin(M + Mp) - 0.015 * sin(2 * F - 2 * D) + 0.011 * sin(Mp - 4 * D), 360);
  const breedteMaan = 5.128 * sin(F) + 0.280 * sin(Mp + F) + 0.277 * sin(Mp - F) + 0.173 * sin(2 * D - F)
    + 0.055 * sin(2 * D - Mp + F) + 0.046 * sin(2 * D - Mp - F) + 0.033 * sin(2 * D + F) + 0.017 * sin(2 * Mp + F);
  const eps = 23.439291 - 0.0130042 * T;
  const RA = mod(Math.atan2(sin(lengteMaan) * cos(eps) - tan(breedteMaan) * sin(eps), cos(lengteMaan)) * DEG, 360);
  const dec = Math.asin(sin(breedteMaan) * cos(eps) + cos(breedteMaan) * sin(eps) * sin(lengteMaan)) * DEG;
  const gmst = mod(280.46061837 + 360.98564736629 * (jd - 2_451_545) + 0.000387933 * T * T - T ** 3 / 38_710_000, 360);
  const uurhoek = mod(gmst + lengte - RA, 360);
  const hoogte = Math.asin(sin(breedte) * sin(dec) + cos(breedte) * cos(dec) * cos(uurhoek)) * DEG;
  const azimut = mod(Math.atan2(sin(uurhoek), cos(uurhoek) * sin(breedte) - tan(dec) * cos(breedte)) * DEG + 180, 360);
  const elongatie = mod(lengteMaan - zonLambda, 360);
  const verlichting = (1 - cos(elongatie)) / 2;
  const wassend = elongatie < 180;
  let naam: string;
  if (verlichting < 0.04) naam = "Nieuwe maan";
  else if (verlichting > 0.96) naam = "Volle maan";
  else if (verlichting < 0.46) naam = wassend ? "Wassende sikkel" : "Afnemende sikkel";
  else if (verlichting < 0.54) naam = wassend ? "Eerste kwartier" : "Laatste kwartier";
  else naam = wassend ? "Wassende maan" : "Afnemende maan";
  return { lengteMaan, hoogte, azimut, verlichting, wassend, naam };
}

export function gewichtenVoorZonhoogte(hoogte: number) {
  const smooth = (waarde: number, min: number, max: number) => {
    const t = clamp((waarde - min) / (max - min), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const dag = smooth(hoogte, -2, 8);
  const nacht = 1 - smooth(hoogte, -14, -0.5);
  const schemer = Math.max(0, 1 - dag - nacht);
  return { dagGewicht: dag, schemerGewicht: schemer, nachtGewicht: nacht };
}

export function berekenZonMaan(datum: Date, breedte = ALKMAAR.breedte, lengte = ALKMAAR.lengte): ZonMaan {
  const zon = zonStand(datum, breedte, lengte, true);
  const tijden = zonTijden(datum, breedte, lengte);
  const { T } = juliaanseEeuw(datum);
  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const zonLambda = mod(L0 + C - 0.00569 - 0.00478 * sin(omega), 360);
  const maan = maanStand(datum, breedte, lengte, zonLambda);
  const gewichten = gewichtenVoorZonhoogte(zon.hoogte);
  const tijd = datum.getTime();
  let fase: ZonMaan["fase"];
  if (zon.hoogte >= -0.833) fase = "dag";
  else if (zon.hoogte >= -6) {
    if (tijden.zonsopkomst && tijd < tijden.zonsopkomst.getTime()) fase = "ochtendschemering";
    else if (tijden.zonsondergang && tijd >= tijden.zonsondergang.getTime()) fase = "avondschemering";
    else fase = datum.getUTCHours() < 12 ? "ochtendschemering" : "avondschemering";
  } else fase = "nacht";
  return {
    datum,
    ...tijden,
    zonnehoogte: zon.hoogte,
    zonAzimut: zon.azimut,
    maanhoogte: maan.hoogte,
    maanAzimut: maan.azimut,
    maanVerlichting: maan.verlichting,
    maanWassend: maan.wassend,
    maanFaseNaam: maan.naam,
    ...gewichten,
    fase,
  };
}

export function naarDateTimeLokaal(datum: Date): string {
  const twee = (n: number) => String(n).padStart(2, "0");
  return `${datum.getFullYear()}-${twee(datum.getMonth() + 1)}-${twee(datum.getDate())}T${twee(datum.getHours())}:${twee(datum.getMinutes())}`;
}

export function maanSchaduwOffset(verlichting: number): number {
  const doel = clamp(1 - verlichting, 0, 1);
  if (doel <= 0.0001) return 1;
  if (doel >= 0.9999) return 0;
  let laag = 0;
  let hoog = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (laag + hoog) / 2;
    const bedekt = (2 / Math.PI) * (Math.acos(mid) - mid * Math.sqrt(Math.max(0, 1 - mid * mid)));
    if (bedekt > doel) laag = mid; else hoog = mid;
  }
  return (laag + hoog) / 2;
}
