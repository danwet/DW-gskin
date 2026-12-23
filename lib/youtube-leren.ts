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
  youtubeTags?: string[];
  youtubeBeschrijving?: string;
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
    youtubeTags: nieuwste.youtubeTags ?? a.youtubeTags ?? b.youtubeTags,
    youtubeBeschrijving: nieuwste.youtubeBeschrijving ?? a.youtubeBeschrijving ?? b.youtubeBeschrijving,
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

type VideoContext = { youtubeTags?: string[]; youtubeBeschrijving?: string };
type VideoKandidaat = VideoContext & { youtube?: string; link?: string; titel: string; bron: string; datum: number; kanaalId?: string };
export type FocusStem = VideoContext & { stem: "like" | "dislike"; titel?: string; kanaal?: string; kanaalId?: string };

const FOCUS_FALLBACK_MAX = 60;
const FOCUS_BUITEN_MAX = 90;
const FOCUS_EIGEN_MAX = 8;
const MAX_AANBEVELINGSQUERIES = 5;

// Beschrijvende woorden kunnen een thema verfijnen, maar zijn geen onderwerp
// op zichzelf. "Silence" mag bijvoorbeeld Joker-motivatie nooit verbinden met
// meditatie, filmreviews of ASMR uitsluitend vanwege dat woord.
const BREDE_FOCUS_TERMEN = new Set(("silence silent quiet power powerful strength mindset motivation motivational inspiration inspirational speech speeches quotes quote psychology wisdom success discipline confidence respect disrespect darkness dark force truth fear pain attitude advice lesson lessons music song moment moments tips guide tutorial relaxing relaxation focus energy emotional emotion motivation motivatie stil stilte kracht inspiratie life levensles official channel").split(" "));
const MOTIVATIE_CONTEXT = new Set("motivation motivational motivatie inspirational inspiration mindset speech speeches quotes quote discipline selfimprovement".split(" "));
const ZOEK_RUIS = new Set(["dark", "force", "official", "channel"]);
const kanaalSleutel = (naam: string) => naam.trim().toLowerCase();
const termenLijst = (...teksten: string[]) => new Set(teksten.flatMap(termenVan));
function contextTermen(titel: string, kanaal: string, context: VideoContext) {
  const kern = termenLijst(titel, kanaal, ...(context.youtubeTags ?? []).slice(0, 25));
  const beschrijving = context.youtubeBeschrijving ?? "";
  // Beschrijvingen bevatten vaak boilerplate; alleen de eerste alinea helpt
  // als aanvullend bewijs, nooit als enige identiteit van een onderwerp.
  const uitleg = termenLijst(beschrijving.slice(0, 450).replace(/https?:\/\/\S+/g, ""));
  return { kern, uitleg, alles: new Set([...kern, ...uitleg]) };
}

type FocusBron = VideoContext & { titel: string; kanaal: string; kanaalId?: string; gewicht: number };
type FocusThema = { kanaal: string; kanaalId?: string; gewicht: number; ankers: string[]; termen: string[] };
function focusThemas(profiel: Kijkprofiel | null, stemmen: Record<string, FocusStem>, nu = Date.now()): FocusThema[] {
  const bronnen = new Map<string, FocusBron>();
  for (const moment of profiel?.recent ?? []) {
    if (moment.voorlopig || nu - moment.tijd >= kijkInteresseDuurMs) continue;
    if (stemmen[moment.videoId]?.stem === "dislike") continue;
    const gewicht = 2 ** (-Math.max(0, nu - moment.tijd) / (24 * 3_600_000)) * kijkGewicht(moment);
    if (gewicht < .15) continue;
    bronnen.set(moment.videoId, { ...moment, gewicht: gewicht * 3 });
  }
  for (const [id, stem] of Object.entries(stemmen)) {
    if (stem.stem !== "like") continue;
    const vorig = bronnen.get(id);
    bronnen.set(id, { ...vorig, ...stem, titel: stem.titel || vorig?.titel || "", kanaal: stem.kanaal || vorig?.kanaal || "", gewicht: (vorig?.gewicht ?? 0) + (vorig ? 2.5 : 1.6) });
  }
  const groepen = new Map<string, FocusBron[]>();
  for (const bron of bronnen.values()) {
    if (!bron.kanaal && !bron.titel) continue;
    const sleutel = bron.kanaalId || kanaalSleutel(bron.kanaal) || bron.titel;
    const groep = groepen.get(sleutel) ?? [];
    groep.push(bron); groepen.set(sleutel, groep);
  }
  // Voor oudere profielen zonder bewaarde voorbeelden zijn de bekende
  // kanalen nog bruikbaar; losse historische titelwoorden zijn dat niet.
  if (!groepen.size) for (const [kanaal, gewicht] of Object.entries(profiel?.kanalen ?? {}).sort((a,b)=>b[1]-a[1]).slice(0, 6)) {
    if (gewicht < .8) continue;
    groepen.set(kanaal, [{ titel: "", kanaal, kanaalId: profiel?.kanaalIds?.[kanaal], gewicht: Math.min(3, gewicht) }]);
  }
  const themas = [...groepen.values()].map(groep => {
    const gewichten = new Map<string, number>();
    const identiteit = new Map<string, number>();
    const uitlegSteun = new Map<string, { aantal: number; gewicht: number }>();
    const gewicht = groep.reduce((som, bron) => som + bron.gewicht, 0);
    const voeg = (map: Map<string, number>, term: string, waarde: number) => map.set(term, (map.get(term) ?? 0) + waarde);
    for (const bron of groep) {
      const titel = termenLijst(bron.titel), kanaal = termenLijst(bron.kanaal);
      const tags = termenLijst(...(bron.youtubeTags ?? []).slice(0,25));
      const { alles, uitleg } = contextTermen(bron.titel, bron.kanaal, bron);
      for (const term of uitleg) {
        const steun = uitlegSteun.get(term) ?? { aantal: 0, gewicht: 0 };
        uitlegSteun.set(term, { aantal: steun.aantal + 1, gewicht: steun.gewicht + bron.gewicht });
      }
      for (const term of alles) {
        const t = titel.has(term), k = kanaal.has(term), tag = tags.has(term);
        voeg(gewichten, term, bron.gewicht * ((t ? 1 : 0) + (k ? 1.25 : 0) + (tag ? 1.5 : 0) + .1));
        if (!BREDE_FOCUS_TERMEN.has(term) && (k || tag || t)) {
          voeg(identiteit, term, bron.gewicht * ((k ? 1.6 : 0) + (tag ? 1.8 : 0) + (t ? .7 : 0)));
        }
      }
    }
    // Herhaald beschrijvend bewijs kan een personage of onderwerp onthullen
    // dat in de titels en kanalen zelf niet wordt genoemd.
    for (const [term, steun] of uitlegSteun) {
      if (steun.aantal < 2) continue;
      voeg(gewichten,term,steun.gewicht*.8);
      if (!BREDE_FOCUS_TERMEN.has(term)) voeg(identiteit,term,steun.gewicht*1.1);
    }
    const termen = [...gewichten].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([term])=>term);
    const ankers = [...identiteit].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([term])=>term);
    return { kanaal: kanaalSleutel(groep[0].kanaal), kanaalId: groep[0].kanaalId, gewicht, ankers, termen };
  });
  // Hetzelfde onderwerp dat je bij verschillende makers bekijkt, is één
  // sterkere actuele interesse. Tel alleen steun van andere kanalen mee als
  // er een onderscheidend anker én een aanvullende contextterm overeenkomen.
  return themas.map(thema => ({ ...thema, gewicht: thema.gewicht + themas.reduce((steun,ander) => {
    if (ander === thema) return steun;
    const gedeeld = thema.ankers.filter(term=>ander.ankers.includes(term));
    const aanvullendeTerm = thema.termen.some(term=>!gedeeld.includes(term)&&ander.termen.includes(term));
    return gedeeld.length && aanvullendeTerm ? steun + ander.gewicht*.65 : steun;
  },0) })).sort((a,b)=>b.gewicht-a.gewicht).slice(0,8);
}

function contextScore(item: Pick<VideoKandidaat, "titel" | "bron" | "kanaalId" | "youtubeTags" | "youtubeBeschrijving">, themas: FocusThema[]): number {
  const kanaal = kanaalSleutel(item.bron);
  const { kern, alles } = contextTermen(item.titel, item.bron, item);
  let score = 0;
  for (const thema of themas) {
    const zelfde = Boolean((kanaal && thema.kanaal === kanaal) || (item.kanaalId && item.kanaalId === thema.kanaalId));
    const ankers = thema.ankers.filter(term => kern.has(term));
    const themaTermen = thema.termen.filter(term => alles.has(term));
    // Een extern kanaal moet minimaal een onderscheidend onderwerp EN een
    // tweede term uit dezelfde bekeken/gelikete context hebben. Geen match
    // door één titelwoord of door woorden uit verschillende interesses.
    if (!zelfde && (!ankers.length || !themaTermen.some(term => !ankers.includes(term)) && ankers.length < 2)) continue;
    // Een personage alleen is ook te breed: motivatievideo's over een
    // personage zijn bijvoorbeeld niet hetzelfde als filmrecensies erover.
    const genre = thema.termen.filter(term => MOTIVATIE_CONTEXT.has(term));
    if (!zelfde && genre.length >= 2 && !genre.some(term => alles.has(term))) continue;
    const sterkte = Math.log2(1 + thema.gewicht);
    score = Math.max(score, sterkte * (zelfde ? 2.2 : 1.9) + Math.min(3, ankers.length * .7 + themaTermen.length * .18));
  }
  return score;
}

function spreidKanalen<T extends VideoKandidaat>(items: T[]): T[] {
  const gekozen: T[] = [], rest: T[] = [];
  const aantal = new Map<string, number>();
  for (const item of items) {
    const kanaal = item.kanaalId || kanaalSleutel(item.bron);
    if (gekozen.length < 15 && (aantal.get(kanaal) ?? 0) < 3) {
      gekozen.push(item); aantal.set(kanaal, (aantal.get(kanaal) ?? 0) + 1);
    } else rest.push(item);
  }
  return [...gekozen, ...rest];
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

/** Zonder profiel blijft de recente lijst beschikbaar; met een bekend thema
 * worden alleen inhoudelijk verwante video's toegelaten. */
export function focusKandidaten<T extends VideoKandidaat>(items: T[], profiel: Kijkprofiel | null): T[] {
  const themas = focusThemas(profiel, {});
  if (!themas.length) return [...items].sort((a,b)=>b.datum-a.datum).slice(0,FOCUS_FALLBACK_MAX);
  return items.filter(item => contextScore(item, themas) > 0);
}

export function focusBronnen<T extends VideoKandidaat>(eigen: T[], buiten: T[], profiel: Kijkprofiel | null,
  maxEigen = FOCUS_EIGEN_MAX, stemmen: Record<string, FocusStem> = {}): T[] {
  const afgewezen = (item: T) => Boolean(item.youtube && stemmen[item.youtube]?.stem === "dislike") || stemScore(item, stemmen) <= -6;
  const eigenBasis = uniekeVideos(eigen);
  const eigenIds = new Set(eigenBasis.map(videoIdVan));
  const eigenUniek = eigenBasis.filter(item => !afgewezen(item));
  const buitenUniek = uniekeVideos(buiten).filter(item => !afgewezen(item) && !eigenIds.has(videoIdVan(item)));
  const themas = focusThemas(profiel, stemmen);
  if (!themas.length) return [...eigenUniek,...buitenUniek].sort((a,b)=>b.datum-a.datum).slice(0,FOCUS_FALLBACK_MAX);
  const past = (item: T) => contextScore(item, themas) > 0 || Boolean(item.youtube && stemmen[item.youtube]?.stem === "like");
  const score = (item: T) => contextScore(item,themas) + stemScore(item,stemmen) * .15;
  const opScore = (a: T,b: T) => score(b)-score(a) || b.datum-a.datum;
  const eigenMatches = spreidKanalen(eigenUniek.filter(past).sort(opScore)).slice(0,Math.max(0,maxEigen));
  const buitenMatches = buitenUniek.filter(past).sort(opScore).slice(0,FOCUS_BUITEN_MAX);
  return spreidKanalen([...eigenMatches,...buitenMatches].sort(opScore));
}

function stemScore(item: VideoKandidaat, stemmen: Record<string, FocusStem>): number {
  let score = 0;
  const itemKanaal = kanaalSleutel(item.bron);
  for (const [videoId, stem] of Object.entries(stemmen)) {
    const richting = stem.stem === "like" ? 1 : -1;
    if (item.youtube === videoId) score += richting * 10;
    const kanaal = kanaalSleutel(stem.kanaal ?? "");
    if ((kanaal && itemKanaal === kanaal) || (item.kanaalId && item.kanaalId === stem.kanaalId)) score += richting * 6;
  }
  return score;
}

/** Behoud de servervolgorde wanneer lokale voorbeelden geen nieuw bewijs geven.
 * Een recente interesse kan alleen op basis van dezelfde contextmatch opschuiven. */
export function recenteFocus<T extends VideoKandidaat>(items: T[], kijkmomenten: RecentKijkmoment[], _bekeken?: ReadonlySet<string>, nu = Date.now(), stemmen: Record<string, FocusStem> = {}): T[] {
  const perId = new Map(items.map(item => [item.youtube,item]));
  const metContext = kijkmomenten.map(moment => {
    const item = perId.get(moment.videoId);
    return { ...moment, youtubeTags: moment.youtubeTags ?? item?.youtubeTags, youtubeBeschrijving: moment.youtubeBeschrijving ?? item?.youtubeBeschrijving };
  });
  const themas = focusThemas({ ...leegProfiel, recent: bewaarKijkmomenten([],metContext,nu,kijkInteresseDuurMs) },stemmen,nu);
  if (!themas.length) return items;
  const scores = new Map(items.map(item => [item,contextScore(item,themas)]));
  return spreidKanalen([...items].sort((a,b)=>(scores.get(b)??0)-(scores.get(a)??0)));
}

/** Zoek naar samengestelde onderwerpen uit één bekeken/gelikete context.
 * YouTube zoekt op relevantie over alle kanalen; geen los titelwoord als query. */
export function aanbevelingsQueries(profiel: Kijkprofiel | null, stemmen: Record<string, FocusStem> = {}): string[] {
  const themas = focusThemas(profiel,stemmen);
  const queries: string[] = [];
  const gezien = new Set<string>();
  const perThema = themas.map(thema => {
    const uit: string[] = [];
    const anker = thema.ankers[0];
    if (!anker) return uit;
    const aanvullingen = [...thema.termen].sort((a,b)=>Number(MOTIVATIE_CONTEXT.has(b))-Number(MOTIVATIE_CONTEXT.has(a)));
    for (const term of aanvullingen) {
      if (term === anker || ZOEK_RUIS.has(term)) continue;
      const woorden = [anker,term];
      if (woorden.some(woord=>woord.length<3)) continue;
      uit.push(woorden.join(" "));
      if (uit.length >= 5) break;
    }
    return uit;
  });
  const voeg = (query?: string) => {
    if (!query || gezien.has(query) || queries.length >= MAX_AANBEVELINGSQUERIES) return;
    gezien.add(query); queries.push(query);
  };
  // Geef de meest actuele interesse drie zoekopdrachten en laat een tweede
  // interesse een plek houden. Vul de rest aan uit verwante zoekopdrachten.
  perThema[0]?.slice(0,3).forEach(voeg);
  for (const lijst of perThema.slice(1)) voeg(lijst[0]);
  for (const lijst of perThema) for (const query of lijst) voeg(query);
  return queries;
}

/** Zoek ook uploads van nieuwe kanalen waarvan meerdere zoekresultaten
 * inhoudelijk bij de actuele belangstelling aansluiten. */
export function ontdekteFocusKanalen(items: VideoKandidaat[], profiel: Kijkprofiel | null,
  stemmen: Record<string, FocusStem>, uitsluiten: ReadonlySet<string>, max = 2): string[] {
  const themas = focusThemas(profiel,stemmen);
  const kanalen = new Map<string,{aantal:number;score:number}>();
  for (const item of uniekeVideos(items)) {
    const id = item.kanaalId;
    if (!id || !KANAAL_ID_PATROON.test(id) || uitsluiten.has(id) || stemScore(item,stemmen) <= -6) continue;
    const score = contextScore(item,themas);
    if (!score) continue;
    const vorig = kanalen.get(id) ?? {aantal:0,score:0};
    kanalen.set(id,{aantal:vorig.aantal+1,score:vorig.score+score});
  }
  return [...kanalen].filter(([,v])=>v.aantal>=2).sort((a,b)=>b[1].score-a[1].score).slice(0,max).map(([id])=>id);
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
): number {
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
 * Verdeelt de video's over de lijst. Focus gebruikt contextuele relevantie
 * en maximaal drie per kanaal in de eerste groep waar mogelijk. Standaard krijgt een harde
 * spreiding (maximaal twee per kanaal en drie per onderwerp), met ongeveer vijf
 * plekken buiten je interesses zodat je altijd andere kanalen ziet.
 */
export function verdeel<T extends VideoKandidaat>(
  items: T[],
  profiel: Kijkprofiel | null,
  modus: Kijkmodus = "standaard",
  stemmen: Record<string, FocusStem> = {},
): T[] {
  if (!items.length) return items;
  if (modus === "focus") {
    const themas = focusThemas(profiel,stemmen);
    const scores = new Map(items.map(item => [item,contextScore(item,themas)+stemScore(item,stemmen)*.15]));
    return spreidKanalen([...items].sort((a,b)=>(scores.get(b)??0)-(scores.get(a)??0) || b.datum-a.datum));
  }
  const heeftInteresses = Boolean(profiel && (
    Object.keys(profiel.termen).length ||
    Object.keys(profiel.kanalen).length
  ));
  const actief = heeftInteresses ? profiel : null;
  const opDatum = [...items].sort((a, b) => b.datum - a.datum);
  const laatste = Math.max(opDatum.length - 1, 1);
  const recentheid = new Map(opDatum.map((item, i) => [item, 1 - i / laatste]));
  const scores = new Map(items.map(item => [item, actief ? interesseScore(item, actief, true) : 0]));
  const gewicht = 0.28;
  const gemengd = [...items].sort((a, b) => {
    const scoreVan = (item: T) => {
      const basis = (1 - gewicht) * recentheid.get(item)! + gewicht * Math.min(scores.get(item)! / 6, 1);
      return basis;
    };
    return scoreVan(b) - scoreVan(a) || b.datum - a.datum;
  });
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
