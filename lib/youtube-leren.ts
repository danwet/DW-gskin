/**
 * Leert van kijkgedrag: welke kanalen en onderwerpen (woorden uit titels) je
 * vaker afmaakt, en rangschikt nieuwe video's op basis daarvan. Geen model
 * nodig: klein, voorspelbaar en goedkoop.
 */

export const kijkdrempel = 5_000;
/** Een bekeken video blijft tot 12 uur na het kijken zichtbaar in de YouTube- en Focus-lijsten. */
export const kijkZichtbaarheidsduurMs = 12 * 60 * 60 * 1000;
/** Recente interesses blijven langer bewaard voor de Focus-rangschikking dan voor de zichtbaarheid. */
export const kijkInteresseDuurMs = 7 * 24 * 60 * 60 * 1000;
const KANAAL_ID_PATROON = /^UC[\w-]{22}$/;
export type Kijkmoment = {
  videoId: string;
  titel: string;
  kanaal: string;
  kanaalId?: string;
  volledig: boolean;
  /** Werkelijk afgespeelde seconden in deze sessie. */
  gespeeld?: number;
  /** Duur van de video in seconden. */
  duur?: number;
  /** Afgespeelde deel van de video, 0..1. */
  percentage?: number;
};
export type RecentKijkmoment = Kijkmoment & { tijd: number; voorlopig?: boolean; datum?: number };

export type Kijkprofiel = {
  recent?: RecentKijkmoment[];
  /** Kanaalnaam (kleine letters) → gewicht. */
  kanalen: Record<string, number>;
  /** Kanaalnaam (kleine letters) → YouTube-kanaal-id, voor uploads van gekeken kanalen. */
  kanaalIds?: Record<string, string>;
  /** Term uit de titel → gewicht. */
  termen: Record<string, number>;
  /** Bekeken video’s (id → moment). */
  gekeken: Record<string, string>;
  volledig: number;
  gestart: number;
  bijgewerkt: string | null;
};

export const leegProfiel: Kijkprofiel = { kanalen: {}, kanaalIds: {}, termen: {}, gekeken: {}, volledig: 0, gestart: 0, bijgewerkt: null };

function getal(waarde: unknown): number | undefined {
  return typeof waarde === "number" && Number.isFinite(waarde) && waarde >= 0 ? waarde : undefined;
}

function begrens(waarde: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, waarde));
}

/** Het deel van de video dat echt is afgespeeld (0..1), ook voor oudere momenten. */
export function kijkPercentage(kijk: Pick<Kijkmoment, "volledig" | "gespeeld" | "duur" | "percentage">): number | undefined {
  if (kijk.volledig) return 1;
  const percentage = getal(kijk.percentage);
  if (percentage != null) return begrens(percentage);
  const gespeeld = getal(kijk.gespeeld);
  const duur = getal(kijk.duur);
  if (gespeeld != null && duur != null && duur > 0) return begrens(gespeeld / duur);
  return kijk.volledig ? 1 : undefined;
}

/** Gewicht van één kijkmoment: afkijken telt duidelijk zwaarder dan een korte start of deel. */
export function kijkGewicht(kijk: Pick<Kijkmoment, "volledig" | "gespeeld" | "duur" | "percentage">): number {
  if (kijk.volledig) return 1.45;
  const percentage = kijkPercentage(kijk);
  if (percentage == null) return 0.25;
  return Math.max(0.05, 0.1 + 0.65 * percentage);
}

function schoonKijkmoment(kijk: Kijkmoment): Kijkmoment {
  const gespeeld = getal(kijk.gespeeld);
  const duur = getal(kijk.duur);
  let percentage = getal(kijk.percentage);
  if (percentage != null) percentage = begrens(percentage);
  else if (gespeeld != null && duur != null && duur > 0) percentage = begrens(gespeeld / duur);
  return {
    ...kijk,
    kanaalId: typeof kijk.kanaalId === "string" && KANAAL_ID_PATROON.test(kijk.kanaalId) ? kijk.kanaalId : undefined,
    gespeeld: gespeeld == null ? undefined : Math.min(gespeeld, 86_400),
    duur: duur == null ? undefined : Math.min(duur, 86_400),
    percentage,
  };
}

function combineerKijkmoment(a: RecentKijkmoment, b: RecentKijkmoment): RecentKijkmoment {
  const nieuwste = b.tijd >= a.tijd ? b : a;
  const percentageA = kijkPercentage(a);
  const percentageB = kijkPercentage(b);
  const percentage = percentageA == null && percentageB == null
    ? undefined
    : Math.max(percentageA ?? 0, percentageB ?? 0);
  const gespeeld = Math.max(a.gespeeld ?? 0, b.gespeeld ?? 0);
  const duur = nieuwste.duur ?? a.duur ?? b.duur;
  return {
    videoId: nieuwste.videoId,
    titel: nieuwste.titel || a.titel || b.titel,
    kanaal: nieuwste.kanaal || a.kanaal || b.kanaal,
    kanaalId: nieuwste.kanaalId ?? a.kanaalId ?? b.kanaalId,
    volledig: Boolean(a.volledig || b.volledig),
    gespeeld: gespeeld > 0 ? Math.round(gespeeld * 1000) / 1000 : undefined,
    duur,
    percentage: percentage == null ? undefined : Math.round(percentage * 1000) / 1000,
    tijd: Math.max(a.tijd, b.tijd),
    datum: nieuwste.datum ?? a.datum ?? b.datum,
    voorlopig: a.voorlopig && b.voorlopig ? true : undefined,
  };
}

export function bewaarKijkmomenten(
  oud: RecentKijkmoment[],
  nieuw: RecentKijkmoment[],
  nu = Date.now(),
  maxLeeftijd = kijkZichtbaarheidsduurMs,
) {
  const uniek = new Map<string, RecentKijkmoment>();
  for (const moment of [...oud, ...nieuw]) {
    if (nu - moment.tijd >= maxLeeftijd || moment.tijd > nu + 60_000) continue;
    const bestaand = uniek.get(moment.videoId);
    uniek.set(moment.videoId, bestaand ? combineerKijkmoment(bestaand, moment) : { ...moment });
  }
  return [...uniek.values()].sort((a,b) => b.tijd-a.tijd).slice(0, 200);
}

const STOP = new Set(
  ("de het een en van voor met dat die dit deze naar bij op om te je jouw jou hij zij ze we wij ons onze " +
    "is zijn was waren wordt worden kan kunnen moet moeten nog al als dan ook maar niet wel wat wie hoe waar " +
    "heeft hebben maakt maken gaan gaat komt komen ziet zien weer meer veel tijdens zonder waarom welke " +
    "hem haar hun jullie mij mijn zichzelf zelf iets niets iemand niemand altijd nooit soms vaak terug verder " +
    "eigen andere ander weinig groot klein nieuw oud goed slecht " +
    "the a an and or but if of to in on at by for with from as is are was were be been being have has had " +
    "do does did doing done will would shall should can could may might must this that these those there " +
    "they them their theirs then than just also very much many more most some any all each every both few " +
    "other others such only own same too now new old get gets got getting make makes made making take takes " +
    "took taken give gives gave given know knows knew known think thinks thought want wants wanted need needs " +
    "needed feel feels felt look looks looked see sees saw seen come comes came coming go goes went gone going " +
    "say says said tell tells told ask asks asked use uses used using find finds found keep keeps kept let lets " +
    "put puts seem seems seemed become becomes became leave leaves left still even back way ways thing things " +
    "time times day days week weeks year years people person men man women woman life world best better good " +
    "great real really never always ever often sometimes again once here about after before over under between " +
    "through during against among around because while without within maybe perhaps " +
    "dangerous everything powerful question nothing anyone someone everyone something hear heard kind until wish " +
    "side stay made seen much found then about most didn doesn isn aren wasn weren won wouldn couldn shouldn " +
    "hasn haven hadn alone " +
    "video videos youtube official officieel update updates review reviews reactie reacties breaking nieuwste " +
    "laatste vandaag aflevering episode deel part full live livestream shorts short clip clips trailer teaser " +
    "your yours yourself youre youve youll youd when whenever wherever where what whatever who whom whose why how " +
    "reaction reactions react reacts reacting giving anything stop stops stopped stopping long longer longest " +
    "listen listening watch watching watched word words single cking fcking fucking fcked damn podcast podcasts " +
    "episode episodes daily").split(" "),
);

export function isStopterm(term: string): boolean {
  return STOP.has(term);
}

function bruikbareTerm(term: string): boolean {
  return term.length >= 4 && !STOP.has(term) && !/^\d+$/.test(term) && !/^ep\d+$/i.test(term);
}

/** Woorden uit een titel die iets zeggen over het onderwerp. */
export function termenVan(titel: string): string[] {
  return [...new Set(
    titel
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter(bruikbareTerm),
  )].slice(0, 12);
}

/** Schoont een opgeslagen profiel van termen die inmiddels als stopwoord gelden. */
export function schoonKijkprofiel(profiel: Kijkprofiel): Kijkprofiel {
  const termen = Object.fromEntries(
    Object.entries(profiel.termen ?? {}).filter(([term, gewicht]) => bruikbareTerm(term) && gewicht >= 0.05),
  );
  return {
    ...profiel,
    kanalen: profiel.kanalen ?? {},
    kanaalIds: profiel.kanaalIds ?? {},
    termen,
    gekeken: profiel.gekeken ?? {},
    recent: profiel.recent ?? [],
  };
}

function ruim(op: Record<string, number>, max: number): Record<string, number> {
  const paren = Object.entries(op)
    .filter(([, waarde]) => waarde >= 0.05)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max);
  return Object.fromEntries(paren.map(([sleutel, waarde]) => [sleutel, Math.round(waarde * 1000) / 1000]));
}

/** Verwerkt één kijkmoment; volledig afkijken telt zwaarder dan gedeeltelijk kijken. */
export function leer(profiel: Kijkprofiel, kijk: Omit<Kijkmoment, "videoId"> & { videoId?: string }, nu = Date.now()): Kijkprofiel {
  const basis = schoonKijkprofiel(profiel);
  const schoon = schoonKijkmoment({ ...kijk, videoId: kijk.videoId ?? "" });
  // Een kijkmoment telt pas vanaf vijf seconden daadwerkelijk afspelen.
  if (schoon.gespeeld != null && schoon.gespeeld < kijkdrempel / 1000) return basis;
  const tijd = new Date(nu).toISOString();
  const bestaand = kijk.videoId ? (basis.recent ?? []).find(moment => moment.videoId === kijk.videoId) : undefined;
  const zelfdeDag = Boolean(bestaand && nu - bestaand.tijd < 86_400_000 && nu >= bestaand.tijd - 60_000);
  const nieuwMoment: RecentKijkmoment | undefined = kijk.videoId
    ? { ...(schoon as Kijkmoment), videoId: kijk.videoId, tijd: nu }
    : undefined;
  const moment = nieuwMoment && bestaand && zelfdeDag ? combineerKijkmoment(bestaand, nieuwMoment) : nieuwMoment;
  const oudMoment = bestaand && zelfdeDag ? bestaand : undefined;

  if (oudMoment && moment) {
    // Ook een herstart van een al afgekeken video is een nieuw kijkmoment:
    // de tijd moet opschuiven, anders blijft de oude video als laatste staan.
    const veranderd = moment.tijd > oudMoment.tijd ||
      moment.volledig !== oudMoment.volledig ||
      Math.abs((kijkPercentage(moment) ?? 0) - (kijkPercentage(oudMoment) ?? 0)) > 0.001 ||
      Math.abs((moment.gespeeld ?? 0) - (oudMoment.gespeeld ?? 0)) > 0.5;
    if (!veranderd) return basis;
  }

  const oudGewicht = oudMoment ? kijkGewicht(oudMoment) : 0;
  const nieuwGewicht = kijkGewicht(moment ?? schoon);
  const delta = Math.max(0, nieuwGewicht - oudGewicht);
  const nieuweVideo = !oudMoment;
  const decay = nieuweVideo ? 0.985 : 1;
  const kanalen: Record<string, number> = {};
  const termen: Record<string, number> = {};
  for (const [naam, waarde] of Object.entries(basis.kanalen)) kanalen[naam] = waarde * decay;
  for (const [term, waarde] of Object.entries(basis.termen)) termen[term] = waarde * decay;

  const bron = moment ?? schoon;
  if (delta > 0) {
    const kanaal = bron.kanaal.trim().toLowerCase();
    if (kanaal) kanalen[kanaal] = (kanalen[kanaal] ?? 0) + delta * 1.5;
    for (const term of termenVan(bron.titel)) termen[term] = (termen[term] ?? 0) + delta;
  }

  const gekeken = { ...(basis.gekeken ?? {}) };
  if (kijk.videoId) gekeken[kijk.videoId] = tijd;
  let volledig = basis.volledig;
  let gestart = basis.gestart;
  if (oudMoment && moment) {
    if (moment.volledig && !oudMoment.volledig) {
      volledig += 1;
      gestart = Math.max(0, gestart - 1);
    }
  } else if (moment) {
    if (moment.volledig) volledig += 1;
    else gestart += 1;
  } else if (schoon.volledig) {
    volledig += 1;
  } else {
    gestart += 1;
  }

  const recentGekeken = Object.entries(gekeken)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, 400);
  const kanaalIds: Record<string, string> = { ...(basis.kanaalIds ?? {}) };
  const kanaalNaam = bron.kanaal.trim().toLowerCase();
  if (kanaalNaam && typeof bron.kanaalId === "string" && KANAAL_ID_PATROON.test(bron.kanaalId)) {
    kanaalIds[kanaalNaam] = bron.kanaalId;
  }
  const schoneKanalen = ruim(kanalen, 60);
  const schoneKanaalIds = Object.fromEntries(
    Object.entries(kanaalIds).filter(([naam]) => naam in schoneKanalen).slice(0, 80),
  );
  return {
    kanalen: schoneKanalen,
    kanaalIds: schoneKanaalIds,
    termen: ruim(termen, 80),
    gekeken: Object.fromEntries(recentGekeken),
    volledig,
    gestart,
    bijgewerkt: tijd,
    recent: moment ? bewaarKijkmomenten(basis.recent ?? [], [moment], nu, kijkInteresseDuurMs) : basis.recent,
  };
}

type VideoKandidaat = { youtube?: string; link?: string; titel: string; bron: string; datum: number; kanaalId?: string };
export type FocusStem = { stem: "like" | "dislike"; titel?: string; kanaal?: string; kanaalId?: string };

const FOCUS_KANAAL_DREMPEL = 3;
const FOCUS_TERM_DREMPEL = 1.4;
const FOCUS_FALLBACK_MAX = 60;
const FOCUS_BUITEN_MAX = 90;
const FOCUS_EIGEN_MAX = 8;
const MAX_AANBEVELINGSQUERIES = 5;

function recenteSignalen(profiel: Kijkprofiel | null, nu = Date.now()): Map<string, number> {
  const uit = new Map<string, number>();
  for (const moment of profiel?.recent ?? []) {
    if (moment.voorlopig) continue;
    const leeftijd = Math.max(0, nu - moment.tijd);
    if (leeftijd >= kijkInteresseDuurMs) continue;
    const gewicht = 2 ** (-leeftijd / (24 * 3_600_000)) * kijkGewicht(moment);
    const kanaal = kanaalSleutel(moment.kanaal ?? "");
    if (kanaal) {
      const sleutel = "kanaal:" + kanaal;
      uit.set(sleutel, (uit.get(sleutel) ?? 0) + gewicht);
    }
    for (const term of termenVan(moment.titel ?? "")) {
      uit.set(term, (uit.get(term) ?? 0) + gewicht);
    }
  }
  return uit;
}

function videoIdVan(item: VideoKandidaat): string {
  return item.youtube ?? item.link ?? item.titel + "|" + item.bron;
}

function uniekeVideos<T extends VideoKandidaat>(items: T[]): T[] {
  const gezien = new Set<string>();
  return items.filter(item => {
    const id = videoIdVan(item);
    if (gezien.has(id)) return false;
    gezien.add(id);
    return true;
  });
}

function focusSignaal(item: VideoKandidaat, profiel: Kijkprofiel | null): { match: boolean; score: number } {
  const kanalen = profiel?.kanalen ?? {};
  const termen = profiel?.termen ?? {};
  const kanaalGewicht = kanalen[kanaalSleutel(item.bron)] ?? 0;
  let score = kanaalGewicht > 0 ? kanaalGewicht * 1.5 : 0;
  let match = kanaalGewicht >= FOCUS_KANAAL_DREMPEL;
  for (const term of termenVan(item.titel)) {
    const gewicht = termen[term] ?? 0;
    if (gewicht > 0) score += gewicht;
    if (gewicht >= FOCUS_TERM_DREMPEL) match = true;
  }
  return { match, score };
}

function heeftKijkprofiel(profiel: Kijkprofiel | null): profiel is Kijkprofiel {
  return Boolean(profiel && (Object.keys(profiel.kanalen ?? {}).length || Object.keys(profiel.termen ?? {}).length));
}

/**
 * Houd voor Focus alleen video's over die aansluiten op kanalen of onderwerpen
 * waar echt naar gekeken is. Zonder profiel (of bij te weinig matches) valt de
 * lijst terug op de nieuwste video's, maar begrensd zodat hij hanteerbaar blijft.
 */
export function focusKandidaten<T extends VideoKandidaat>(items: T[], profiel: Kijkprofiel | null): T[] {
  const nieuwste = [...items].sort((a, b) => b.datum - a.datum).slice(0, FOCUS_FALLBACK_MAX);
  if (!heeftKijkprofiel(profiel)) return nieuwste;
  const relevant = items.filter(item => focusSignaal(item, profiel).match);
  if (relevant.length >= 6) return relevant;
  return [...items]
    .sort((a, b) => focusSignaal(b, profiel).score - focusSignaal(a, profiel).score || b.datum - a.datum)
    .slice(0, FOCUS_FALLBACK_MAX);
}

/**
 * Focus-databronnen: maximaal acht video's uit abonnementen die bij het
 * kijkprofiel passen; de rest komt uit video's buiten de abonnementen die
 * daarbij passen. Bij minder dan zes matches of zonder profiel vullen we aan
 * met de top 60 op score en datum (of de nieuwste 60).
 */
export function focusBronnen<T extends VideoKandidaat>(
  eigen: T[],
  buiten: T[],
  profiel: Kijkprofiel | null,
  maxEigen = FOCUS_EIGEN_MAX,
  stemmen: Record<string, FocusStem> = {},
): T[] {
  // Een expliciet gedislikete video of kanaal hoort niet terug te komen in Focus.
  const afgewezen = (item: T) => Boolean(
    (item.youtube && stemmen[item.youtube]?.stem === "dislike") ||
    stemScore(item, stemmen) <= -6
  );
  const eigenBasis = uniekeVideos(eigen);
  const eigenUniek = eigenBasis.filter(item => !afgewezen(item));
  const eigenIds = new Set(eigenBasis.map(videoIdVan));
  const buitenUniek = uniekeVideos(buiten).filter(item => !afgewezen(item) && !eigenIds.has(videoIdVan(item)));
  const alles = [...eigenUniek, ...buitenUniek];
  const nieuwste = [...alles].sort((a, b) => b.datum - a.datum).slice(0, FOCUS_FALLBACK_MAX);
  const heeftStemmen = Object.values(stemmen).some(stem => stem.stem === "like" || stem.stem === "dislike");
  if (!heeftKijkprofiel(profiel) && !heeftStemmen) return nieuwste;
  const isGeliked = (item: T) => {
    const kanaal = kanaalSleutel(item.bron);
    const itemTermen = new Set(termenVan(item.titel));
    for (const [videoId, stem] of Object.entries(stemmen)) {
      if (stem.stem !== "like") continue;
      if (item.youtube === videoId) return true;
      if (kanaal && kanaal === kanaalSleutel(stem.kanaal ?? "")) return true;
      const gedeeld = termenVan(stem.titel ?? "").filter(term => itemTermen.has(term));
      if (gedeeld.length >= 2) return true;
      if (gedeeld.length === 1 && (profiel?.termen?.[gedeeld[0]] ?? 0) >= FOCUS_TERM_DREMPEL) return true;
    }
    return false;
  };
  const past = (item: T) => focusSignaal(item, profiel).match || isGeliked(item);
  const totaalScore = (item: T) => focusSignaal(item, profiel).score + stemScore(item, stemmen);
  const eigenMatches = eigenUniek.filter(past);
  const buitenMatches = buitenUniek.filter(past)
    .sort((a, b) => totaalScore(b) - totaalScore(a) || b.datum - a.datum)
    .slice(0, FOCUS_BUITEN_MAX);
  const topEigen = verdeel(eigenMatches, profiel, "focus", stemmen).slice(0, Math.max(0, maxEigen));
  if (topEigen.length + buitenMatches.length >= 6) return [...topEigen, ...buitenMatches];
  return [...alles]
    .sort((a, b) => totaalScore(b) - totaalScore(a) || b.datum - a.datum)
    .slice(0, FOCUS_FALLBACK_MAX);
}

const onderwerpenVan = (titel: string, kanaal: string) => new Set(termenVan(titel).concat(termenVan(kanaal)));
const kanaalSleutel = (naam: string) => naam.trim().toLowerCase();

function stemScore(item: VideoKandidaat, stemmen: Record<string, FocusStem>): number {
  let score = 0;
  const itemKanaal = kanaalSleutel(item.bron);
  const itemTermen = new Set(termenVan(item.titel));
  for (const [videoId, stem] of Object.entries(stemmen)) {
    if (stem.stem !== "like" && stem.stem !== "dislike") continue;
    const richting = stem.stem === "like" ? 1 : -1;
    if (item.youtube === videoId) score += richting * 10;
    const kanaal = kanaalSleutel(stem.kanaal ?? "");
    if (kanaal && itemKanaal === kanaal) score += richting * 6;
    const stemTermen = termenVan(stem.titel ?? "");
    let gedeeld = 0;
    for (const term of stemTermen) if (itemTermen.has(term)) gedeeld += 1;
    if (gedeeld) score += richting * Math.min(8, gedeeld * 2.5);
  }
  return score;
}

/**
 * Houd de door de server gekozen Focus-volgorde als basis en haal alleen de
 * sterkste actuele interesse naar voren. Eerder werd de lijst hier opnieuw op
 * datum gesorteerd, waardoor de persoonlijke weging verloren ging.
 */
export function recenteFocus<T extends VideoKandidaat>(
  items: T[], kijkmomenten: RecentKijkmoment[], _bekeken?: ReadonlySet<string>, nu = Date.now(),
  stemmen: Record<string, FocusStem> = {},
): T[] {
  const basis = [...items];
  const recent = bewaarKijkmomenten([], kijkmomenten, nu, kijkInteresseDuurMs).filter(moment => !moment.voorlopig);
  const kandidaten = basis.map(item => ({ item, termen: onderwerpenVan(item.titel, item.bron), kanaal: kanaalSleutel(item.bron) }));
  const interesses = new Map<string, { aantal: number; score: number }>();
  for (const moment of recent) {
    const gewicht = 2 ** (-(nu - moment.tijd) / (24 * 3_600_000)) * kijkGewicht(moment);
    const signalen = [...onderwerpenVan(moment.titel, moment.kanaal)];
    if (moment.kanaal.trim()) signalen.push("kanaal:" + kanaalSleutel(moment.kanaal));
    for (const signaal of signalen) {
      const vorig = interesses.get(signaal) ?? { aantal: 0, score: 0 };
      interesses.set(signaal, { aantal: vorig.aantal + 1, score: vorig.score + gewicht });
    }
  }
  const sterkste = [...interesses].filter(([sleutel, waarde]) =>
    waarde.aantal >= 2 && waarde.score >= 1 && kandidaten.some(({termen,kanaal}) => termen.has(sleutel) || sleutel === "kanaal:" + kanaal)
  ).sort(([a,x],[b,y]) => y.score-x.score || Number(a.startsWith("kanaal:"))-Number(b.startsWith("kanaal:")))[0]?.[0];
  let volgorde = basis;
  if (sterkste) {
    const focus = kandidaten.filter(({termen,kanaal}) => termen.has(sterkste) || sterkste === "kanaal:" + kanaal)
      .map(({item}) => item);
    const focusSet = new Set(focus);
    const variatie = basis.filter(item => !focusSet.has(item));
    const gemengd = [...focus.slice(0,4), ...variatie.slice(0,1), ...focus.slice(4,7), ...variatie.slice(1,3)];
    const getoond = new Set(gemengd);
    volgorde = [...gemengd, ...basis.filter(item => !getoond.has(item))];
  }
  if (Object.keys(stemmen).length) {
    const positie = new Map(volgorde.map((item, index) => [item, index]));
    volgorde = [...volgorde].sort((a, b) =>
      stemScore(b, stemmen) - stemScore(a, stemmen) || (positie.get(a) ?? 0) - (positie.get(b) ?? 0));
  }
  return volgorde;
}

/**
 * Zoekopdrachten voor YouTube-aanbevelingen op basis van het kijkprofiel en
 * expliciete likes/dislikes. Likes en recent bekeken video's wegen zwaar; we
 * mengen kanalen en onderwerpen zodat de kandidatenpool breder wordt dan twee
 * losse zoektermen.
 */
export function aanbevelingsQueries(
  profiel: Kijkprofiel | null,
  stemmen: Record<string, FocusStem> = {},
): string[] {
  const schoonProfiel = schoonKijkprofiel(profiel ?? leegProfiel);
  const likes = Object.values(stemmen).filter(stem => stem.stem === "like");
  const dislikes = Object.values(stemmen).filter(stem => stem.stem === "dislike");
  const likeTermen = new Set<string>();
  for (const stem of likes) {
    for (const term of termenVan(stem.titel ?? "")) likeTermen.add(term);
  }
  const vermijdKanalen = new Set<string>();
  const vermijdTermen = new Set<string>();
  const vermijdIds = new Set<string>();
  for (const stem of dislikes) {
    const kanaal = kanaalSleutel(stem.kanaal ?? "");
    if (kanaal) vermijdKanalen.add(kanaal);
    if (stem.kanaalId) vermijdIds.add(stem.kanaalId);
  }
  for (const stem of dislikes) {
    for (const term of termenVan(stem.titel ?? "")) {
      // Een enkel gedisliket onderwerp-video mag een sterk bekeken/geliket
      // onderwerp (bv. "joker") niet volledig uit de zoekopdrachten weren.
      if ((schoonProfiel.termen[term] ?? 0) >= 0.5 || likeTermen.has(term)) continue;
      vermijdTermen.add(term);
    }
  }
  const queries: string[] = [];
  const gezien = new Set<string>();
  const voeg = (waarde: string, kanaalQuery = false) => {
    const q = waarde.replace(/\s+/g, " ").trim().slice(0, 100);
    const sleutel = q.toLowerCase();
    if (q.length < 3 || gezien.has(sleutel)) return;
    if (vermijdKanalen.has(kanaalSleutel(q))) return;
    if (!kanaalQuery) {
      const termen = termenVan(q);
      if (q.includes(" ") ? termen.some(term => vermijdTermen.has(term)) : termen.length > 0 && termen.every(term => vermijdTermen.has(term))) return;
    }
    if (queries.length >= MAX_AANBEVELINGSQUERIES) return;
    gezien.add(sleutel);
    queries.push(q);
  };
  const voegKanaal = (naam?: string | null) => {
    const kanaal = (naam ?? "").trim();
    if (kanaal.length >= 3 && !vermijdKanalen.has(kanaalSleutel(kanaal))) voeg(kanaal, true);
  };

  // Likes zijn het sterkste expliciete signaal: kanalen waarvan je meerdere
  // video's likete krijgen voorrang.
  const likeKanalen = new Map<string, { naam: string; aantal: number }>();
  for (const stem of likes) {
    const k = kanaalSleutel(stem.kanaal ?? "");
    if (!k || vermijdKanalen.has(k) || vermijdIds.has(stem.kanaalId ?? "")) continue;
    const bestaand = likeKanalen.get(k);
    if (bestaand) bestaand.aantal += 1;
    else likeKanalen.set(k, { naam: (stem.kanaal ?? "").trim(), aantal: 1 });
  }
  for (const like of [...likeKanalen.values()].sort((a, b) => b.aantal - a.aantal).slice(0, 2)) {
    voegKanaal(like.naam);
  }

  const nu = Date.now();
  const recenteKanaalScores = new Map<string, number>();
  const recenteTermScores = new Map<string, number>();
  const recent = (profiel?.recent ?? [])
    .filter(moment => !moment.voorlopig && nu - moment.tijd < kijkInteresseDuurMs)
    .sort((a, b) => b.tijd - a.tijd)
    .slice(0, 12);
  for (const moment of recent) {
    const leeftijd = Math.max(0, nu - moment.tijd);
    const gewicht = 2 ** (-leeftijd / (24 * 3_600_000)) * kijkGewicht(moment);
    if (gewicht < 0.3) continue;
    const kanaal = kanaalSleutel(moment.kanaal ?? "");
    if (kanaal) recenteKanaalScores.set(kanaal, (recenteKanaalScores.get(kanaal) ?? 0) + gewicht);
    for (const term of termenVan(moment.titel ?? "")) {
      if (vermijdTermen.has(term)) continue;
      recenteTermScores.set(term, (recenteTermScores.get(term) ?? 0) + gewicht);
    }
  }

  const termScores = new Map<string, number>();
  for (const [term, gewicht] of Object.entries(schoonProfiel.termen)) {
    if (gewicht < 0.5 || !bruikbareTerm(term) || vermijdTermen.has(term)) continue;
    termScores.set(term, gewicht + (recenteTermScores.get(term) ?? 0) * 0.8);
  }
  for (const [term, gewicht] of recenteTermScores) {
    if (gewicht >= 0.8 && bruikbareTerm(term) && !vermijdTermen.has(term) && !termScores.has(term)) {
      termScores.set(term, gewicht);
    }
  }
  const kanaalIds = new Map<string, string>();
  for (const [naam, id] of Object.entries(profiel?.kanaalIds ?? {})) {
    if (KANAAL_ID_PATROON.test(id)) kanaalIds.set(kanaalSleutel(naam), id);
  }
  const kanaalScores = new Map<string, number>();
  for (const [kanaal, gewicht] of Object.entries(profiel?.kanalen ?? {})) {
    const k = kanaalSleutel(kanaal);
    if (k.length < 3 || gewicht < 0.8 || vermijdKanalen.has(k) || vermijdIds.has(kanaalIds.get(k) ?? "")) continue;
    kanaalScores.set(k, gewicht + (recenteKanaalScores.get(k) ?? 0) * 0.8);
  }
  for (const stem of likes) {
    const k = kanaalSleutel(stem.kanaal ?? "");
    if (!k || vermijdKanalen.has(k) || vermijdIds.has(stem.kanaalId ?? "")) continue;
    kanaalScores.set(k, (kanaalScores.get(k) ?? 0) + 2);
    if (stem.kanaalId) kanaalIds.set(k, stem.kanaalId);
  }

  const topKanalen = [...kanaalScores].filter(([k, score]) => {
    const id = kanaalIds.get(k);
    return score > 0 && !vermijdKanalen.has(k) && (!id || !vermijdIds.has(id));
  }).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const topTermen = [...termScores].sort((a, b) => b[1] - a[1]).map(([term]) => term);

  // Sterkste kanaal, dan het sterkste onderwerp als anker met 1-2 verwante
  // termen ernaast (zoals "joker speech"), zodat één los stopwoord geen ruis geeft.
  if (topKanalen[0]) voegKanaal(topKanalen[0]);
  const anker = topTermen[0];
  if (anker) {
    voeg(anker);
    let paren = 0;
    for (let i = 1; i < topTermen.length && paren < 2 && queries.length < MAX_AANBEVELINGSQUERIES; i++) {
      const voor = queries.length;
      voeg(`${anker} ${topTermen[i]}`);
      if (queries.length > voor) paren += 1;
    }
  }
  for (const kanaal of topKanalen) {
    if (queries.length >= MAX_AANBEVELINGSQUERIES) break;
    voegKanaal(kanaal);
  }
  for (const term of topTermen) {
    if (queries.length >= MAX_AANBEVELINGSQUERIES) break;
    voeg(term);
  }
  return queries;
}

type FocusKanaalKandidaat = { naam: string; id?: string; score: number };

function focusKanaalKandidaten(
  profiel: Kijkprofiel | null,
  stemmen: Record<string, FocusStem> = {},
): FocusKanaalKandidaat[] {
  const namen = new Map<string, string>();
  const scores = new Map<string, number>();
  for (const [naam, id] of Object.entries(profiel?.kanaalIds ?? {})) {
    if (!KANAAL_ID_PATROON.test(id)) continue;
    const k = kanaalSleutel(naam);
    namen.set(k, id);
    scores.set(k, (scores.get(k) ?? 0) + (profiel?.kanalen?.[k] ?? 0));
  }
  const nu = Date.now();
  for (const moment of profiel?.recent ?? []) {
    if (moment.voorlopig || !moment.kanaalId || !KANAAL_ID_PATROON.test(moment.kanaalId)) continue;
    if (nu - moment.tijd >= kijkInteresseDuurMs) continue;
    const k = kanaalSleutel(moment.kanaal ?? "");
    if (!k) continue;
    namen.set(k, moment.kanaalId);
    const gewicht = 2 ** (-Math.max(0, nu - moment.tijd) / (24 * 3_600_000)) * kijkGewicht(moment);
    scores.set(k, (scores.get(k) ?? 0) + gewicht * 0.6);
  }
  const vermijdNamen = new Set<string>();
  const vermijdIds = new Set<string>();
  for (const stem of Object.values(stemmen)) {
    if (stem.stem !== "dislike") continue;
    if (stem.kanaal) vermijdNamen.add(kanaalSleutel(stem.kanaal));
    if (stem.kanaalId) vermijdIds.add(stem.kanaalId);
  }
  for (const stem of Object.values(stemmen)) {
    if (stem.stem !== "like") continue;
    const k = kanaalSleutel(stem.kanaal ?? "");
    if (!k) continue;
    if (stem.kanaalId && KANAAL_ID_PATROON.test(stem.kanaalId)) namen.set(k, stem.kanaalId);
    scores.set(k, (scores.get(k) ?? 0) + 4);
  }
  return [...scores]
    .filter(([k, score]) => score > 0 && !vermijdNamen.has(k) && !vermijdIds.has(namen.get(k) ?? ""))
    .sort((a, b) => b[1] - a[1])
    .map(([naam, score]) => ({ naam, id: namen.get(naam), score }));
}

/**
 * Kanaal-ID's van sterk gewaardeerde of recent bekeken kanalen, om via RSS hun
 * recente uploads op te halen zonder extra zoekquota.
 */
export function focusKanaalIds(
  profiel: Kijkprofiel | null,
  stemmen: Record<string, FocusStem> = {},
  uitsluiten: ReadonlySet<string> = new Set(),
  max = 4,
): string[] {
  const ids: string[] = [];
  for (const kanaal of focusKanaalKandidaten(profiel, stemmen)) {
    if (!kanaal.id || uitsluiten.has(kanaal.id) || ids.includes(kanaal.id)) continue;
    ids.push(kanaal.id);
    if (ids.length >= max) break;
  }
  return ids;
}

/** Kanaalnamen van sterk gewaardeerde of recent bekeken kanalen, voor het matchen van zoekresultaten. */
export function focusKanaalNamen(
  profiel: Kijkprofiel | null,
  stemmen: Record<string, FocusStem> = {},
  max = 6,
): string[] {
  return focusKanaalKandidaten(profiel, stemmen).slice(0, max).map(kanaal => kanaal.naam);
}

/**
 * Twee standen voor Media. "Standaard" mengt: recentheid is de basis en
 * interesses mogen alleen licht herordenen. "Focus" zet je interesses voorop.
 */
export type Kijkmodus = "standaard" | "focus";

/** Een term telt pas mee na ongeveer twee video's, een kanaal na drie signalen. */
const STERKE_TERM = 1.5;
const STERK_KANAAL = 4.5;

function interesseScore(
  item: { titel: string; bron: string },
  profiel: Kijkprofiel,
  alleenSterk: boolean,
  recent?: Map<string, number>,
): number {
  let punten = 0;
  const kanaal = item.bron.trim().toLowerCase();
  const kanaalGewicht = profiel.kanalen[kanaal] ?? 0;
  if (kanaalGewicht && (!alleenSterk || kanaalGewicht >= STERK_KANAAL)) punten += kanaalGewicht * 1.5;
  if (recent) {
    const recentKanaal = recent.get("kanaal:" + kanaal) ?? 0;
    if (recentKanaal > 0 && (!alleenSterk || recentKanaal >= 1)) punten += Math.min(2.5, recentKanaal * 0.8);
  }
  for (const term of termenVan(item.titel)) {
    const gewicht = profiel.termen[term] ?? 0;
    if (gewicht && (!alleenSterk || gewicht >= STERKE_TERM)) punten += gewicht;
    if (recent) {
      const recentTerm = recent.get(term) ?? 0;
      if (recentTerm > 0 && (!alleenSterk || recentTerm >= 1)) punten += Math.min(2, recentTerm * 0.7);
    }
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
 * Verdeelt de video's over de lijst. Focus gebruikt alleen de weging
 * interesse/recentheid. Standaard krijgt op de eerste vijftien een harde
 * spreiding (maximaal twee per kanaal en drie per onderwerp), met ongeveer vijf
 * plekken buiten je interesses zodat je altijd andere kanalen ziet.
 */
export function verdeel<T extends { titel: string; bron: string; datum: number }>(
  items: T[],
  profiel: Kijkprofiel | null,
  modus: Kijkmodus = "standaard",
  stemmen: Record<string, FocusStem> = {},
): T[] {
  if (!items.length) return items;
  const heeftInteresses = Boolean(profiel && (
    Object.keys(profiel.termen).length ||
    Object.keys(profiel.kanalen).length ||
    (modus === "focus" && (profiel.recent ?? []).some(moment => !moment.voorlopig))
  ));
  const actief = heeftInteresses ? profiel : null;
  const recente = modus === "focus" && profiel ? recenteSignalen(profiel) : undefined;
  const opDatum = [...items].sort((a, b) => b.datum - a.datum);
  const laatste = Math.max(opDatum.length - 1, 1);
  const recentheid = new Map(opDatum.map((item, i) => [item, 1 - i / laatste]));
  const scores = new Map(items.map(item => [item, actief ? interesseScore(item, actief, modus === "standaard", recente) : 0]));
  const stemScores = new Map(items.map(item => [item, stemScore(item, stemmen)]));
  const gewicht = modus === "focus" ? 0.75 : 0.28;
  const gemengd = [...items].sort((a, b) => {
    const scoreVan = (item: T) => {
      const basis = (1 - gewicht) * recentheid.get(item)! + gewicht * Math.min(scores.get(item)! / 6, 1);
      const ruwStem = stemScores.get(item) ?? 0;
      // Likes tillen licht op; dislikes drukken duidelijk omlaag (vooral een gedisliket kanaal).
      const stem = modus === "focus"
        ? (ruwStem >= 0 ? Math.min(1, ruwStem / 9) * 0.45 : Math.max(-1.25, ruwStem / 6) * 0.6)
        : 0;
      return basis + stem;
    };
    return scoreVan(b) - scoreVan(a) || b.datum - a.datum;
  });
  // Focus volgt de interesse/recentheid-weging (75%/25%), zonder spreidingsquota.
  if (modus === "focus") return gemengd;
  const eerste = 15;
  const kanaalMax = 2;
  const onderwerpMax = 3;
  const interesseQuota = Math.round(eerste * 2 / 3);
  const kanalen = new Map<string, number>();
  const onderwerpen = new Map<string, number>();
  const gekozen: T[] = [];
  const rest: T[] = [];
  let metInteresse = 0;
  for (const item of gemengd) {
    if (gekozen.length >= eerste) { rest.push(item); continue; }
    if (actief && scores.get(item)! > 0 && metInteresse >= interesseQuota) { rest.push(item); continue; }
    const kanaal = item.bron.trim().toLowerCase();
    const thema = actief ? onderwerp(item, actief, true) : "";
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
