/**
 * Leert van kijkgedrag: welke kanalen en onderwerpen (woorden uit titels) je
 * vaker afmaakt, en rangschikt nieuwe video's op basis daarvan. Geen model
 * nodig: klein, voorspelbaar en goedkoop.
 */

export const kijkdrempel = 5_000;
export type Kijkmoment = { videoId: string; titel: string; kanaal: string; volledig: boolean };
export type RecentKijkmoment = Kijkmoment & { tijd: number; voorlopig?: boolean; datum?: number };

export type Kijkprofiel = {
  recent?: RecentKijkmoment[];
  /** Kanaalnaam (kleine letters) → gewicht. */
  kanalen: Record<string, number>;
  /** Term uit de titel → gewicht. */
  termen: Record<string, number>;
  /** Bekeken video’s (id → moment). */
  gekeken: Record<string, string>;
  volledig: number;
  gestart: number;
  bijgewerkt: string | null;
};

export const leegProfiel: Kijkprofiel = { kanalen: {}, termen: {}, gekeken: {}, volledig: 0, gestart: 0, bijgewerkt: null };

const STOP = new Set(
  ("de het een en van voor met dat die dit deze naar bij op om te je jouw jou hij zij ze we wij ons onze " +
    "is zijn was waren wordt worden kan kunnen moet moeten nog al als dan ook maar niet wel wat wie hoe waar " +
    "the a an and or of for with that this these those to in on at by is are was were be been being " +
    "how what why who when where you your my we our it its from new now").split(" "),
);

/** Woorden uit een titel die iets zeggen over het onderwerp. */
export function termenVan(titel: string): string[] {
  return [...new Set(
    titel
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((term) => term.length >= 4 && !STOP.has(term) && !/^\d+$/.test(term)),
  )].slice(0, 12);
}

function ruim(op: Record<string, number>, max: number): Record<string, number> {
  const paren = Object.entries(op)
    .filter(([, waarde]) => waarde >= 0.05)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max);
  return Object.fromEntries(paren.map(([sleutel, waarde]) => [sleutel, Math.round(waarde * 1000) / 1000]));
}

/** Verwerkt één kijkmoment; volledig afkijken telt zwaarder dan starten. */
export function leer(profiel: Kijkprofiel, kijk: Omit<Kijkmoment, "videoId"> & { videoId?: string }, nu = Date.now()): Kijkprofiel {
  const eerder = profiel.recent?.find(moment => moment.videoId === kijk.videoId);
  // Meermaals dezelfde video afspelen telt binnen één dag als één interesse.
  if (eerder && nu - eerder.tijd < 86_400_000 && (eerder.volledig || !kijk.volledig)) return profiel;
  const tijd = new Date(nu).toISOString();
  const gewicht = kijk.volledig ? 1 : 0.35;
  const decay = 0.985;
  const kanalen: Record<string, number> = {};
  const termen: Record<string, number> = {};
  for (const [naam, waarde] of Object.entries(profiel.kanalen)) kanalen[naam] = waarde * decay;
  for (const [term, waarde] of Object.entries(profiel.termen)) termen[term] = waarde * decay;
  const kanaal = kijk.kanaal.trim().toLowerCase();
  if (kanaal) kanalen[kanaal] = (kanalen[kanaal] ?? 0) + gewicht * 1.5;
  for (const term of termenVan(kijk.titel)) termen[term] = (termen[term] ?? 0) + gewicht;
  const gekeken = { ...(profiel.gekeken ?? {}) };
  if (kijk.videoId) gekeken[kijk.videoId] = tijd;
  const recent = Object.entries(gekeken)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, 400);
  return {
    kanalen: ruim(kanalen, 60),
    termen: ruim(termen, 80),
    gekeken: Object.fromEntries(recent),
    volledig: profiel.volledig + (kijk.volledig ? 1 : 0),
    gestart: profiel.gestart + (kijk.volledig ? 0 : 1),
    bijgewerkt: tijd,
    recent: kijk.videoId ? bewaarKijkmomenten(profiel.recent ?? [], [{ ...kijk, videoId: kijk.videoId, tijd: nu }], nu) : profiel.recent,
  };
}

export function bewaarKijkmomenten(oud: RecentKijkmoment[], nieuw: RecentKijkmoment[], nu = Date.now()) {
  const uniek = new Map<string, RecentKijkmoment>();
  for (const moment of [...oud, ...nieuw]) {
    if (nu - moment.tijd >= 86_400_000 || moment.tijd > nu + 60_000) continue;
    const bestaand = uniek.get(moment.videoId);
    if (!bestaand || (moment.tijd >= bestaand.tijd && (!moment.voorlopig || bestaand.voorlopig))) {
      uniek.set(moment.videoId, { ...moment, datum: moment.datum ?? bestaand?.datum });
    }
  }
  return [...uniek.values()].sort((a,b) => b.tijd-a.tijd).slice(0, 100);
}

type VideoKandidaat = { youtube?: string; titel: string; bron: string; datum: number };
const onderwerpenVan = (titel: string, kanaal: string) => new Set(termenVan(titel).concat(termenVan(kanaal)));
const kanaalSleutel = (naam: string) => naam.trim().toLowerCase();

/** Zet nieuwe (onbekeken) video's vooraan; bekeken video's blijven onderaan bereikbaar. */
export function recenteFocus<T extends VideoKandidaat>(
  items: T[], kijkmomenten: RecentKijkmoment[], bekeken: ReadonlySet<string>, nu = Date.now(),
): T[] {
  const nieuw = items.filter(item => !item.youtube || !bekeken.has(item.youtube));
  const oud = items.filter(item => item.youtube && bekeken.has(item.youtube));
  const recent = bewaarKijkmomenten([], kijkmomenten, nu).filter(moment => !moment.voorlopig);
  const kandidaten = nieuw.map(item => ({ item, termen: onderwerpenVan(item.titel, item.bron), kanaal: kanaalSleutel(item.bron) }));
  const interesses = new Map<string, { aantal: number; score: number }>();
  for (const moment of recent) {
    const gewicht = 2 ** (-(nu - moment.tijd) / (8 * 3_600_000)) * (moment.volledig ? 1.15 : 1);
    const signalen = [...onderwerpenVan(moment.titel, moment.kanaal)];
    if (moment.kanaal.trim()) signalen.push("kanaal:" + kanaalSleutel(moment.kanaal));
    for (const signaal of signalen) {
      const vorig = interesses.get(signaal) ?? { aantal: 0, score: 0 };
      interesses.set(signaal, { aantal: vorig.aantal + 1, score: vorig.score + gewicht });
    }
  }
  const sterkste = [...interesses].filter(([sleutel, waarde]) =>
    waarde.aantal >= 2 && waarde.score >= 1.25 && kandidaten.some(({termen,kanaal}) => termen.has(sleutel) || sleutel === "kanaal:" + kanaal)
  ).sort(([a,x],[b,y]) => y.score-x.score || Number(a.startsWith("kanaal:"))-Number(b.startsWith("kanaal:")))[0]?.[0];
  if (!sterkste) return [...nieuw, ...oud];
  const focus = kandidaten.filter(({termen,kanaal}) => termen.has(sterkste) || sterkste === "kanaal:" + kanaal)
    .map(({item}) => item);
  const focusSet = new Set(focus);
  const variatie = nieuw.filter(item => !focusSet.has(item));
  const gemengd = [...focus.slice(0,4), ...variatie.slice(0,1), ...focus.slice(4,7), ...variatie.slice(1,3)];
  const getoond = new Set(gemengd);
  return [...gemengd, ...nieuw.filter(item => !getoond.has(item)), ...oud];
}

/**
 * Twee standen voor Media. "Standaard" mengt: recentheid is de basis en
 * interesses mogen alleen licht herordenen. "Focus" zet je interesses voorop.
 */
export type Kijkmodus = "standaard" | "focus";

/** Een term telt pas mee na ongeveer twee video's, een kanaal na drie signalen. */
const STERKE_TERM = 1.5;
const STERK_KANAAL = 4.5;

function interesseScore(item: { titel: string; bron: string }, profiel: Kijkprofiel, alleenSterk: boolean): number {
  let punten = 0;
  const kanaal = item.bron.trim().toLowerCase();
  const kanaalGewicht = profiel.kanalen[kanaal] ?? 0;
  if (kanaalGewicht && (!alleenSterk || kanaalGewicht >= STERK_KANAAL)) punten += kanaalGewicht * 1.5;
  for (const term of termenVan(item.titel)) {
    const gewicht = profiel.termen[term] ?? 0;
    if (gewicht && (!alleenSterk || gewicht >= STERKE_TERM)) punten += gewicht;
  }
  return punten;
}

/**
 * Het sterkste bekende onderwerp van een titel, om spreiding te bewaken. In
 * Standaard telt alleen een onderwerp dat al vaker terugkwam; één video mag de
 * lijst niet kleuren.
 */
function onderwerp(item: { titel: string }, profiel: Kijkprofiel, alleenSterk: boolean): string {
  let beste = "";
  let hoogste = 0;
  for (const term of termenVan(item.titel)) {
    const gewicht = profiel.termen[term] ?? 0;
    if (alleenSterk && gewicht < STERKE_TERM) continue;
    if (gewicht > hoogste) { hoogste = gewicht; beste = term; }
  }
  return beste;
}

/**
 * Verdeelt de video's over de lijst. De eerste vijftien krijgen een harde
 * spreiding (maximaal twee per kanaal en drie per onderwerp in Standaard;
 * ruimer in Focus). In Standaard blijven bovendien ongeveer vijf van de
 * vijftien plekken buiten je interesses, zodat je altijd andere kanalen ziet.
 */
export function verdeel<T extends { titel: string; bron: string; datum: number }>(
  items: T[],
  profiel: Kijkprofiel | null,
  modus: Kijkmodus = "standaard",
): T[] {
  if (!items.length) return items;
  const actief = profiel && (Object.keys(profiel.termen).length || Object.keys(profiel.kanalen).length) ? profiel : null;
  const opDatum = [...items].sort((a, b) => b.datum - a.datum);
  const laatste = Math.max(opDatum.length - 1, 1);
  const recentheid = new Map(opDatum.map((item, i) => [item, 1 - i / laatste]));
  const scores = new Map(items.map(item => [item, actief ? interesseScore(item, actief, modus === "standaard") : 0]));
  const gewicht = modus === "focus" ? 0.72 : 0.28;
  const gemengd = [...items].sort((a, b) => {
    const wa = (1 - gewicht) * recentheid.get(a)! + gewicht * Math.min(scores.get(a)! / 6, 1);
    const wb = (1 - gewicht) * recentheid.get(b)! + gewicht * Math.min(scores.get(b)! / 6, 1);
    return wb - wa || b.datum - a.datum;
  });
  const eerste = 15;
  const kanaalMax = modus === "focus" ? 3 : 2;
  const onderwerpMax = modus === "focus" ? 6 : 3;
  const interesseQuota = modus === "focus" ? Infinity : Math.round(eerste * 2 / 3);
  const kanalen = new Map<string, number>();
  const onderwerpen = new Map<string, number>();
  const gekozen: T[] = [];
  const rest: T[] = [];
  let metInteresse = 0;
  for (const item of gemengd) {
    if (gekozen.length >= eerste) { rest.push(item); continue; }
    if (actief && scores.get(item)! > 0 && metInteresse >= interesseQuota) { rest.push(item); continue; }
    const kanaal = item.bron.trim().toLowerCase();
    const thema = actief ? onderwerp(item, actief, modus === "standaard") : "";
    if ((kanalen.get(kanaal) ?? 0) >= kanaalMax || (thema && (onderwerpen.get(thema) ?? 0) >= onderwerpMax)) {
      rest.push(item);
      continue;
    }
    kanalen.set(kanaal, (kanalen.get(kanaal) ?? 0) + 1);
    if (thema) onderwerpen.set(thema, (onderwerpen.get(thema) ?? 0) + 1);
    if (scores.get(item)! > 0) metInteresse += 1;
    gekozen.push(item);
  }
  return [...gekozen, ...rest];
}

/** Rangschikt video's: herkenbare onderwerpen en kanalen eerst, dan recent. */
export function rangschik<T extends { titel: string; bron: string; datum: number }>(
  items: T[],
  profiel: Kijkprofiel | null,
): T[] {
  if (!profiel || (!Object.keys(profiel.termen).length && !Object.keys(profiel.kanalen).length)) return items;
  const score = (item: T): number => {
    let punten = (profiel.kanalen[item.bron.trim().toLowerCase()] ?? 0) * 1.5;
    for (const term of termenVan(item.titel)) punten += profiel.termen[term] ?? 0;
    return punten;
  };
  return [...items].sort((a, b) => score(b) - score(a) || b.datum - a.datum);
}
