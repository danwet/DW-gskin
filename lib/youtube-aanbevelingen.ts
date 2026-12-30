import type { Artikel } from "./media";
import { supabaseReadJson, supabaseWriteJson } from "./supabase/kv";
import { aanbevolenVideos, filterShorts, vulVideoDuren } from "./youtube";
import { aanbevelingsQueries, type FocusStem, type Kijkprofiel } from "./youtube-leren";
import { ontdekQuerySlot } from "./youtube-hermes-discovery";

const QUERY_TTL = 6 * 3_600_000;
// De zoek-API kost 100 quota-eenheden per query. Daarom cachen we per query:
// nieuwe opdrachten kosten alleen quota, bestaande resultaten blijven tot 6 uur
// bruikbaar, ook als het kijkprofiel alweer iets is veranderd.
const MAX_QUERIES = 5;
const MAX_QUERY_RESULTS = 50;
const MAX_ITEMS = 150;
const MAX_CACHE_QUERIES = 30;

const sleutel = (id: string) => "youtube-aanbevelingen-v2:" + id;

type QueryCache = {
  bijgewerkt: number;
  items: Artikel[];
};

type Cache = {
  queryCache: Record<string, QueryCache>;
};

function leesArtikel(waarde: unknown): Artikel | null {
  if (!waarde || typeof waarde !== "object") return null;
  const a = waarde as unknown as Record<string, unknown>;
  if (typeof a.youtube !== "string" || !/^[\w-]{11}$/.test(a.youtube) ||
      typeof a.titel !== "string" || !a.titel || typeof a.bron !== "string") return null;
  return {
    youtube: a.youtube,
    kanaalId: typeof a.kanaalId === "string" ? a.kanaalId : undefined,
    titel: a.titel,
    bron: a.bron,
    tekst: "",
    youtubeTags: Array.isArray(a.youtubeTags) ? a.youtubeTags.filter((tag):tag is string => typeof tag === "string").slice(0,25) : undefined,
    youtubeBeschrijving: typeof a.youtubeBeschrijving === "string" ? a.youtubeBeschrijving.slice(0,450) : undefined,
    datum: typeof a.datum === "number" && Number.isFinite(a.datum) ? a.datum : 0,
    duur: typeof a.duur === "number" && Number.isFinite(a.duur) && a.duur > 0 ? a.duur : undefined,
    link: typeof a.link === "string" ? a.link : "https://www.youtube.com/watch?v=" + a.youtube,
    foto: typeof a.foto === "string" ? a.foto : "https://i.ytimg.com/vi/" + a.youtube + "/mqdefault.jpg",
  };
}

function leesCache(waarde: unknown): Cache | null {
  if (!waarde || typeof waarde !== "object") return null;
  const ruw = waarde as { queryCache?: unknown };
  if (!ruw.queryCache || typeof ruw.queryCache !== "object" || Array.isArray(ruw.queryCache)) return null;
  const queryCache: Record<string, QueryCache> = {};
  for (const [query, entry] of Object.entries(ruw.queryCache as Record<string, unknown>)) {
    if (typeof query !== "string" || !query || !entry || typeof entry !== "object") continue;
    const e = entry as { bijgewerkt?: unknown; items?: unknown };
    if (typeof e.bijgewerkt !== "number" || !Number.isFinite(e.bijgewerkt) || !Array.isArray(e.items)) continue;
    queryCache[query] = {
      bijgewerkt: e.bijgewerkt,
      items: e.items.map(leesArtikel).filter((item): item is Artikel => Boolean(item)),
    };
  }
  return { queryCache };
}

/** Wisselt resultaten van de verschillende zoekopdrachten af, zodat één query niet alles domineert. */
function wisselAf(lijsten: Artikel[][]): Artikel[] {
  const uit: Artikel[] = [];
  const langste = Math.max(0, ...lijsten.map(lijst => lijst.length));
  for (let i = 0; i < langste; i++) {
    for (const lijst of lijsten) {
      if (i < lijst.length) uit.push(lijst[i]);
    }
  }
  return uit;
}

/**
 * Haalt video's buiten de abonnementen op die passen bij de onderwerpen en
 * kanalen waar de gebruiker echt naar kijkt. Elke zoekopdracht wordt apart
 * gecachet in Supabase vanwege de zoekquota; bij een API-fout blijven oude
 * resultaten van die query bruikbaar en werkt de Focus-lijst gewoon door.
 */
export async function aanbevelingenVoorProfiel(
  userId: string,
  token: string,
  profiel: Kijkprofiel,
  stemmen: Record<string, FocusStem> = {},
  ontdekThema?:string,
): Promise<Artikel[]> {
  const queries = ontdekQuerySlot(aanbevelingsQueries(profiel, stemmen),ontdekThema,MAX_QUERIES);
  if (!queries.length) return [];

  let queryCache: Record<string, QueryCache> = {};
  try {
    const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
    if (doc.ok) queryCache = leesCache(doc.value)?.queryCache ?? {};
  } catch { /* Zonder cache gewoon verder. */ }

  const nu = Date.now();
  let cacheGewijzigd = false;
  const perQuery = await Promise.all(queries.map(async query => {
    const bestaand = queryCache[query];
    if (bestaand && nu - bestaand.bijgewerkt >= 0 && nu - bestaand.bijgewerkt < QUERY_TTL) {
      return bestaand.items;
    }
    try {
      const items = await aanbevolenVideos(token, query, MAX_QUERY_RESULTS);
      const metDuur = await vulVideoDuren(token, items).catch(() => items);
      queryCache[query] = { bijgewerkt: nu, items: metDuur };
      cacheGewijzigd = true;
      return metDuur;
    } catch {
      return bestaand?.items ?? [];
    }
  }));

  if (cacheGewijzigd) {
    const nieuwste = Object.entries(queryCache)
      .sort((a, b) => b[1].bijgewerkt - a[1].bijgewerkt)
      .slice(0, MAX_CACHE_QUERIES);
    try {
      await supabaseWriteJson("dw_user_state", "user_id", sleutel(userId), {
        queryCache: Object.fromEntries(nieuwste),
      });
    } catch { /* Cache schrijven is optioneel. */ }
  }

  const gezien = new Set<string>();
  const items = wisselAf(perQuery).filter(item => {
    if (!item.youtube || gezien.has(item.youtube)) return false;
    gezien.add(item.youtube);
    return true;
  }).slice(0, MAX_ITEMS);
  if (!items.length) return [];
  return filterShorts(await vulVideoDuren(token, items));
}
