import type { Artikel } from "./media";
import { supabaseReadJson, supabaseWriteJson } from "./supabase/kv";
import { aanbevolenVideos, filterShorts, vulVideoDuren } from "./youtube";
import { aanbevelingsQueries, type FocusStem, type Kijkprofiel } from "./youtube-leren";

const CACHE_TTL = 4 * 3_600_000;
// De zoek-API kost 100 quota-eenheden per query. De cache blijft vier uur
// geldig zolang de zoekopdrachten uit het kijkprofiel niet veranderen.
const MAX_ITEMS = 50;

const sleutel = (id: string) => "youtube-aanbevelingen:" + id;

type Cache = {
  bijgewerkt: number;
  queries: string[];
  items: Artikel[];
};

function leesCache(waarde: unknown): Cache | null {
  if (!waarde || typeof waarde !== "object") return null;
  const c = waarde as Partial<Cache>;
  if (!Array.isArray(c.items) || typeof c.bijgewerkt !== "number" || !Number.isFinite(c.bijgewerkt)) return null;
  const items = c.items.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const a = item as unknown as Record<string, unknown>;
    if (typeof a.youtube !== "string" || !/^[\w-]{11}$/.test(a.youtube) ||
        typeof a.titel !== "string" || !a.titel || typeof a.bron !== "string") return [];
    return [{
      youtube: a.youtube,
      kanaalId: typeof a.kanaalId === "string" ? a.kanaalId : undefined,
      titel: a.titel,
      bron: a.bron,
      tekst: "",
      datum: typeof a.datum === "number" && Number.isFinite(a.datum) ? a.datum : 0,
      duur: typeof a.duur === "number" && Number.isFinite(a.duur) && a.duur > 0 ? a.duur : undefined,
      link: typeof a.link === "string" ? a.link : "https://www.youtube.com/watch?v=" + a.youtube,
      foto: typeof a.foto === "string" ? a.foto : "https://i.ytimg.com/vi/" + a.youtube + "/mqdefault.jpg",
    }];
  });
  return {
    bijgewerkt: c.bijgewerkt,
    queries: Array.isArray(c.queries) ? c.queries.filter((q): q is string => typeof q === "string") : [],
    items,
  };
}

function zelfdeQueries(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((query, index) => query === b[index]);
}

/**
 * Haalt video's buiten de abonnementen op die passen bij de onderwerpen en
 * kanalen waar de gebruiker echt naar kijkt. Resultaten worden gecachet in
 * Supabase vanwege de zoekquota; bij een API-fout blijven oude resultaten
 * bruikbaar en werkt de Focus-lijst gewoon door.
 */
export async function aanbevelingenVoorProfiel(
  userId: string,
  token: string,
  profiel: Kijkprofiel,
  stemmen: Record<string, FocusStem> = {},
): Promise<Artikel[]> {
  const queries = aanbevelingsQueries(profiel, stemmen);
  if (!queries.length) return [];

  let cache: Cache | null = null;
  try {
    const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
    if (doc.ok) cache = leesCache(doc.value);
  } catch { /* Zonder cache gewoon verder. */ }

  const nu = Date.now();
  if (cache) {
    const leeftijd = nu - cache.bijgewerkt;
    if (leeftijd >= 0 && leeftijd < CACHE_TTL && zelfdeQueries(cache.queries, queries)) return filterShorts(cache.items);
  }

  const resultaten = await Promise.all(queries.map(async query => {
    try {
      return { gelukt: true, items: await aanbevolenVideos(token, query) };
    } catch {
      return { gelukt: false, items: [] as Artikel[] };
    }
  }));
  if (!resultaten.some(resultaat => resultaat.gelukt)) return cache ? filterShorts(cache.items) : [];

  const gezien = new Set<string>();
  const items = await filterShorts(await vulVideoDuren(token, resultaten.flatMap(resultaat => resultaat.items).filter(item => {
    if (!item.youtube || gezien.has(item.youtube)) return false;
    gezien.add(item.youtube);
    return true;
  }).slice(0, MAX_ITEMS)));

  try {
    await supabaseWriteJson("dw_user_state", "user_id", sleutel(userId), { bijgewerkt: nu, queries, items });
  } catch { /* Cache schrijven is optioneel. */ }
  return items;
}
