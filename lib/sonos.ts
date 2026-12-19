import "server-only";

import { z } from "zod/v4";
import { verwijderEmoji } from "./x/tekst";
import { AsyncLocalStorage } from "node:async_hooks";
import { decryptSecret, encryptSecret } from "@/lib/token-crypto";
import { supabaseReadJson } from "@/lib/supabase/kv";

const database = "dw_user_state";
const tokenSleutel = (id: string) => "sonos-token:" + id;
const groepSleutel = (id: string) => "sonos-groep:" + id;
const tokenData = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), expires_in: z.number().positive() });
const opgeslagenToken = z.object({ toegang: z.string(), vernieuwing: z.string(), tot: z.number() });
const id = z.string().min(1).max(160);
export const speakerIds = z.array(id).min(1).max(32).refine(ids => new Set(ids).size === ids.length);
export type SonosFavoriet = { id: string; naam: string; dienst?: string; afbeelding?: string };
const favorietSchema = z.object({
  id: z.string().min(1).max(36), naam: z.string().min(1).max(100),
  dienst: z.string().max(100).optional(), afbeelding: z.string().max(1200).optional(),
});
export const sonosKeuze = z.object({ huis: id, speakers: speakerIds, favorieten: z.array(favorietSchema).optional() });
export const sonosActie = z.discriminatedUnion("actie", [
  z.object({ actie: z.literal("groepeer"), keuze: sonosKeuze }),
  z.object({ actie: z.enum(["play", "pause", "skipToNextTrack"]) }),
  z.object({ actie: z.literal("volume"), volume: z.number().int().min(0).max(100) }),
  z.object({ actie: z.literal("mute"), muted: z.boolean() }),
  z.object({ actie: z.literal("favoriet"), favoriteId: z.string().min(1).max(36) }),
]);

const huisSchema = z.object({ id, name: z.string().optional() });
const groepSchema = z.object({ id, name: z.string(), playerIds: z.array(id), playbackState: z.string().optional() });
const groepenSchema = z.object({ groups: z.array(groepSchema), players: z.array(z.object({ id, name: z.string() })) });
function schoneFavoriet(favoriet: SonosFavoriet): SonosFavoriet {
  const naam = verwijderEmoji(favoriet.naam).replace(/\s+/g, " ").trim();
  return { ...favoriet, naam: naam || favoriet.id };
}

const favorietenSchema = z.object({
  items: z.array(z.object({
    id: z.string().min(1).max(36), name: z.string().max(100),
    imageUrl: z.string().nullable().optional(), images: z.unknown().optional(),
    service: z.object({ name: z.string().nullable().optional(), imageUrl: z.string().nullable().optional() }).nullable().optional(),
  })),
});
const volumeSchema = z.object({ volume: z.number().min(0).max(100), muted: z.boolean(), fixed: z.boolean().optional() });
const trackSchema = z.object({
  name: z.string().nullable().optional(),
  imageUrl: z.string().nullable().optional(), images: z.unknown().optional(),
  durationMillis: z.number().nonnegative().nullable().optional(),
  artist: z.object({ name: z.string().nullable().optional(), imageUrl: z.string().nullable().optional() }).nullable().optional(),
  album: z.object({ name: z.string().nullable().optional(), imageUrl: z.string().nullable().optional() }).nullable().optional(),
});
const metadataSchema = z.object({
  streamInfo: z.string().nullable().optional(),
  stream_info: z.string().nullable().optional(),
  track: trackSchema.nullable().optional(),
  container: z.object({
    name: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    imageUrl: z.string().nullable().optional(), images: z.unknown().optional(),
    service: z.object({ name: z.string().nullable().optional(), imageUrl: z.string().nullable().optional() }).nullable().optional(),
  }).nullable().optional(),
  currentItem: z.object({ track: trackSchema.nullable().optional() }).nullable().optional(),
});

const GEBRUIKER = "Gskin/1.0 (+https://dw-gskin.vercel.app)";

function schoneAfbeelding(ruw: unknown): string | undefined {
  if (typeof ruw !== "string") return undefined;
  const s = ruw.trim();
  if (!s) return undefined;
  try {
    const url = new URL(s);
    // Lokale Sonos-URL's (/getaa, 127.0.0.1, 192.168.x.x) zijn vanuit de
    // cloud-API en de webview niet bereikbaar; die vallen terug op de
    // albumcover-lookup of het favorietlogo.
    if (url.protocol !== "https:") return undefined;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.startsWith("[") ||
        /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function afbeeldingUit(ruw: unknown): string | undefined {
  if (typeof ruw === "string") return schoneAfbeelding(ruw);
  if (Array.isArray(ruw)) {
    for (const item of ruw) {
      const gevonden = afbeeldingUit(item);
      if (gevonden) return gevonden;
    }
    return undefined;
  }
  if (ruw && typeof ruw === "object") {
    const object = ruw as Record<string, unknown>;
    for (const sleutel of ["url", "value", "imageUrl", "href"]) {
      const gevonden = afbeeldingUit(object[sleutel]);
      if (gevonden) return gevonden;
    }
  }
  return undefined;
}

export function normaliseerSonosMetadata(waarde: unknown) {
  const parsed = metadataSchema.safeParse(waarde);
  return parsed.success ? leesMetadata(parsed.data) : null;
}

function bruikbareStreamInfo(ruw?: string | null): string | undefined {
  let s = ruw?.trim();
  if (!s) return undefined;
  s = s.replace(/^(?:now playing|currently playing|nu)\s*[:\-]\s*/i, "").trim();
  if (!s || /^https?:\/\//i.test(s)) return undefined;
  if (/^[a-z0-9._-]+\.(?:aac|mp3|m4a|ogg|opus|flac|m3u8)(?:\?.*)?$/i.test(s)) return undefined;
  if (/^[a-z0-9_-]+-(?:hifi|high|low|lo|hi)(?:\.(?:aac|mp3))?$/i.test(s)) return undefined;
  if (/^(?:ZPSTR_|TYPE=)/i.test(s)) return undefined;
  return s;
}

function splitsStreamTekst(tekst: string): { naam: string; artiest?: string } {
  const match = /^(.+?)\s+[-–—]\s+(.+)$/.exec(tekst.trim());
  if (!match) return { naam: tekst.trim() };
  const artiest = match[1].trim();
  const naam = match[2].trim();
  return artiest && naam ? { naam, artiest } : { naam: tekst.trim() };
}

function leesMetadata(metadata: z.infer<typeof metadataSchema> | null) {
  const container = metadata?.container;
  const track = metadata?.currentItem?.track ?? metadata?.track;
  const type = (container?.type ?? "").toLowerCase();
  const isZender = type === "station" || type.startsWith("station.");
  const containerNaam = container?.name?.trim() || undefined;
  const zender = isZender ? containerNaam : undefined;
  const trackNaam = track?.name?.trim() || undefined;
  const streamTekst = bruikbareStreamInfo(metadata?.streamInfo ?? metadata?.stream_info);
  const streamIsStation = streamTekst && (streamTekst.toLowerCase() === (containerNaam ?? "").toLowerCase() ||
    streamTekst.toLowerCase() === (zender ?? "").toLowerCase());
  let naam = trackNaam;
  let streamArtiest: string | undefined;
  const gebruikStream = Boolean(streamTekst && !streamIsStation &&
    ((naam && zender && naam.toLowerCase() === zender.toLowerCase()) || !naam));
  if (gebruikStream && streamTekst) {
    const delen = splitsStreamTekst(streamTekst);
    naam = delen.naam;
    streamArtiest = delen.artiest;
  }
  if (!naam && !zender) naam = containerNaam;
  const dienst = container?.service?.name?.trim() || undefined;
  let artiest = track?.artist?.name?.trim() || streamArtiest;
  if (!artiest && zender && naam) {
    const delen = splitsStreamTekst(naam);
    if (delen.artiest) { artiest = delen.artiest; naam = delen.naam; }
  }
  const album = track?.album?.name?.trim() || undefined;
  const trackAfbeelding = afbeeldingUit(track?.imageUrl) ?? afbeeldingUit(track?.images) ??
    afbeeldingUit(track?.album?.imageUrl) ?? afbeeldingUit(track?.artist?.imageUrl);
  const zenderAfbeelding = afbeeldingUit(container?.imageUrl) ?? afbeeldingUit(container?.images);
  const dienstAfbeelding = afbeeldingUit(container?.service?.imageUrl);
  const airplay = type.includes("airplay") || (containerNaam ?? "").toLowerCase() === "airplay";
  const nummer = naam || artiest || album ? {
    name: naam,
    durationMillis: track?.durationMillis ?? undefined,
    artist: artiest ? { name: artiest } : undefined,
    album: album ? { name: album } : undefined,
  } : undefined;
  return { nummer, zender, containerNaam, dienst, airplay, trackAfbeelding: naam ? trackAfbeelding : undefined, zenderAfbeelding, dienstAfbeelding };
}

type AlbumcoverResultaat = { url?: string; tot: number };
const albumcoverCache = new Map<string, AlbumcoverResultaat>();
const albumcoverBezig = new Map<string, Promise<string | undefined>>();
const ALBUMCOVER_TTL_MS = 24 * 60 * 60_000;
const ALBUMCOVER_NEGATIEF_MS = 30 * 60_000;

function titelKern(tekst: string) {
  return tekst.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*[\(\[][^\)\]]*(?:radio|edit|remix|live|version|single)[^\)\]]*[\)\]]/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function titelPast(kandidaat: string, titel: string) {
  const a = titelKern(kandidaat);
  const b = titelKern(titel);
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
}

function artiestPast(kandidaat: string, artiest: string) {
  if (!kandidaat.trim() || !artiest.trim()) return true;
  const woorden = (tekst: string) => new Set(titelKern(tekst).split(" ").filter(woord => woord.length >= 2));
  const a = woorden(kandidaat);
  const b = woorden(artiest);
  if (!a.size || !b.size) return true;
  for (const woord of a) if (b.has(woord)) return true;
  return false;
}

function albumcoverOpdrachten(artiest: string, titel: string) {
  const titels = [...new Set([
    titel.trim(),
    titel.replace(/\s*[\(\[][^\)\]]*[\)\]]\s*/g, " ").replace(/\s+/g, " ").trim(),
  ].filter(Boolean))];
  const artiesten = [...new Set([
    artiest.trim(),
    ...artiest.split(/\s*(?:&|,|feat\.?|ft\.?|\+)\s*/i).map(deel => deel.trim()),
  ].filter(Boolean))].slice(0, 2);
  const queries: string[] = [];
  if (artiest.trim()) queries.push(`${artiest.trim()} ${titels[0]}`);
  for (const a of artiesten) for (const t of titels) queries.push(`${a} ${t}`);
  for (const t of titels) queries.push(t);
  return [...new Set(queries.map(q => q.replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 3);
}

function vergrootItunesCover(url: string) {
  return url.replace(/\/\d+x\d+bb\.(jpg|png)(\?.*)?$/i, "/600x600bb.$1$2");
}

async function itunesAlbumcover(artiest: string, titel: string): Promise<string | undefined> {
  for (const term of albumcoverOpdrachten(artiest, titel)) {
    try {
      const url = new URL("https://itunes.apple.com/search");
      url.searchParams.set("term", term);
      url.searchParams.set("entity", "song");
      url.searchParams.set("limit", "5");
      url.searchParams.set("country", "NL");
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": GEBRUIKER },
        cache: "no-store", signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const data = await res.json() as { results?: Record<string, unknown>[] };
      for (const item of data.results ?? []) {
        const naam = typeof item.trackName === "string" ? item.trackName : "";
        const art = typeof item.artistName === "string" ? item.artistName : "";
        if (!titelPast(naam, titel) || !artiestPast(art, artiest)) continue;
        const cover = schoneAfbeelding(item.artworkUrl100 ?? item.artworkUrl60);
        if (cover) return vergrootItunesCover(cover);
      }
    } catch { /* volgende zoekterm of bron */ }
  }
  return undefined;
}

async function deezerAlbumcover(artiest: string, titel: string): Promise<string | undefined> {
  for (const term of albumcoverOpdrachten(artiest, titel)) {
    try {
      const url = new URL("https://api.deezer.com/search");
      url.searchParams.set("q", term);
      url.searchParams.set("limit", "5");
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": GEBRUIKER },
        cache: "no-store", signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const data = await res.json() as { data?: Record<string, unknown>[] };
      for (const item of data.data ?? []) {
        const naam = typeof item.title === "string" ? item.title : "";
        const artiestObj = item.artist && typeof item.artist === "object" ? item.artist as Record<string, unknown> : {};
        const art = typeof artiestObj.name === "string" ? artiestObj.name : "";
        if (!titelPast(naam, titel) || !artiestPast(art, artiest)) continue;
        const albumObj = item.album && typeof item.album === "object" ? item.album as Record<string, unknown> : {};
        const cover = schoneAfbeelding(albumObj.cover_xl ?? albumObj.cover_big ?? albumObj.cover_medium);
        if (cover) return cover;
      }
    } catch { /* volgende zoekterm of bron */ }
  }
  return undefined;
}

export function zoekAlbumcover(artiest: string, titel: string): Promise<string | undefined> {
  const a = artiest.trim();
  const t = titel.trim();
  if (!t) return Promise.resolve(undefined);
  const sleutel = `${a.toLowerCase()}|${t.toLowerCase()}`;
  const bekend = albumcoverCache.get(sleutel);
  if (bekend && bekend.tot > Date.now()) return Promise.resolve(bekend.url);
  const bezig = albumcoverBezig.get(sleutel);
  if (bezig) return bezig;
  const zoek = (async () => {
    const url = await itunesAlbumcover(a, t) ?? await deezerAlbumcover(a, t);
    albumcoverCache.set(sleutel, { url, tot: Date.now() + (url ? ALBUMCOVER_TTL_MS : ALBUMCOVER_NEGATIEF_MS) });
    if (albumcoverCache.size > 200) {
      const oudste = albumcoverCache.keys().next().value;
      if (oudste) albumcoverCache.delete(oudste);
    }
    return url;
  })().finally(() => albumcoverBezig.delete(sleutel));
  albumcoverBezig.set(sleutel, zoek);
  return zoek;
}
const playbackSchema = z.object({ playbackState: z.string().optional(), positionMillis: z.number().nonnegative().optional() });

export class SonosFout extends Error {
  constructor(message: string, public status = 503) { super(message); }
}

export function sonosConfig() {
  const client = process.env.SONOS_CLIENT_ID?.trim();
  const secret = process.env.SONOS_CLIENT_SECRET?.trim();
  const redirect = process.env.SONOS_REDIRECT_URI?.trim();
  if (!client || !secret || !redirect) return null;
  try {
    const url = new URL(redirect);
    if (url.protocol !== "https:" || url.pathname !== "/api/sonos" || url.search || url.hash || url.username || url.password) return null;
    return { client, secret, redirect: url.href };
  } catch { return null; }
}

const wacht = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function sonosVerzoek(url: string, init: RequestInit, opties: { herhaalStatus?: boolean } = {}): Promise<Response> {
  const methode = (init.method ?? "GET").toUpperCase();
  const magHerhalen = opties.herhaalStatus === true || methode === "GET";
  for (let poging = 0; poging < 3; poging++) {
    let antwoord: Response;
    try {
      antwoord = await fetch(url, {
        ...init,
        headers: { "User-Agent": GEBRUIKER, ...(init.headers ?? {}) },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      if (magHerhalen && poging < 2) { await wacht(250 * (poging + 1) + Math.random() * 120); continue; }
      throw new SonosFout("Sonos is tijdelijk niet bereikbaar.");
    }
    if (antwoord.status === 429 && poging < 2) {
      const hdr = Number(antwoord.headers.get("retry-after"));
      await wacht(Math.min(1200, Math.max(150, Number.isFinite(hdr) ? hdr * 1000 : 300)) + Math.random() * 120);
      continue;
    }
    if (magHerhalen && [500, 502, 503, 504].includes(antwoord.status) && poging < 2) {
      await wacht(300 * (poging + 1) + Math.random() * 120);
      continue;
    }
    return antwoord;
  }
  throw new SonosFout("Sonos is tijdelijk niet bereikbaar.");
}

async function sonosToken(params: URLSearchParams) {
  const config = sonosConfig();
  if (!config) throw new SonosFout("Sonos is nog niet ingesteld op de Gskin-server.");
  const reactie = await sonosVerzoek("https://api.sonos.com/login/v3/oauth/access", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(config.client + ":" + config.secret).toString("base64") },
    body: params,
  });
  if (!reactie.ok) throw new SonosFout("Sonos-aanmelding verlopen of geweigerd. Koppel je account opnieuw.", 401);
  return tokenData.parse(await reactie.json());
}

type LokaleSonos = { eigenaar: string; waarden: Record<string, unknown> };
const lokaleSonos = new AsyncLocalStorage<LokaleSonos>();

export async function metLokaleSonos<T>(id: string, pakket: string, werk: () => Promise<T>) {
  let gegevens: LokaleSonos = { eigenaar: id, waarden: {} };
  if (pakket === "nieuw") {
    // Eenmalig de bestaande koppeling overnemen. Daarna is de Mac leidend.
    for (const sleutel of [tokenSleutel(id), groepSleutel(id)]) {
      const doc = await supabaseReadJson(database, "user_id", sleutel);
      if (!doc.ok) throw new SonosFout("Bestaande Sonos-instellingen konden niet worden overgenomen.");
      if (doc.value) gegevens.waarden[sleutel] = doc.value;
    }
  } else if (pakket !== "leeg") {
    try {
      gegevens = JSON.parse(decryptSecret(pakket));
      if (gegevens.eigenaar !== id || !gegevens.waarden || typeof gegevens.waarden !== "object") throw new Error();
    } catch { throw new SonosFout("Ongeldige lokale Sonos-koppeling.", 401); }
  }
  const begin = JSON.stringify(gegevens);
  return lokaleSonos.run(gegevens, async () => {
    let resultaat: T | undefined;
    let fout: unknown;
    try { resultaat = await werk(); } catch (reden) { fout = reden; }
    const einde = JSON.stringify(gegevens);
    const gewijzigd = pakket === "nieuw" || pakket === "leeg" || begin !== einde;
    return { resultaat, fout, pakket: gewijzigd ? encryptSecret(einde) : undefined };
  });
}

async function lees(sleutel: string) {
  const gegevens = lokaleSonos.getStore();
  if (!gegevens) throw new SonosFout("Sonos is alleen beschikbaar in de Mac-app.");
  return gegevens.waarden[sleutel] ?? null;
}

async function bewaar(sleutel: string, data: Record<string, unknown>) {
  const gegevens = lokaleSonos.getStore();
  if (!gegevens) throw new SonosFout("Sonos is alleen beschikbaar in de Mac-app.");
  gegevens.waarden[sleutel] = data;
}

async function bewaarToken(id: string, token: z.infer<typeof tokenData>) {
  await bewaar(tokenSleutel(id), { toegang: encryptSecret(token.access_token),
    vernieuwing: encryptSecret(token.refresh_token), tot: Date.now() + token.expires_in * 1000 });
  return token.access_token;
}

export async function verbindSonos(id: string, code: string, redirect: string) {
  const token = await sonosToken(new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect }));
  await bewaarToken(id, token);
}

const vernieuwt = new Map<string, Promise<string>>();
async function toegang(id: string) {
  const doc = await lees(tokenSleutel(id));
  if (!doc || !Object.keys(doc).length) return null;
  const token = opgeslagenToken.parse(doc);
  if (token.tot - Date.now() > 60_000) return decryptSecret(token.toegang);
  const bezig = vernieuwt.get(id);
  if (bezig) return bezig;
  const verzoek = sonosToken(new URLSearchParams({
    grant_type: "refresh_token", refresh_token: decryptSecret(token.vernieuwing),
  })).then(volgende => bewaarToken(id, volgende)).finally(() => vernieuwt.delete(id));
  vernieuwt.set(id, verzoek);
  return verzoek;
}

async function control(token: string, pad: string, body?: Record<string, unknown> | null) {
  const isPost = body !== undefined;
  const headers: Record<string, string> = { Authorization: "Bearer " + token };
  let init: RequestInit = { method: isPost ? "POST" : "GET", headers };
  if (isPost) {
    headers["Content-Type"] = "application/json";
    if (body !== null) init = { ...init, body: JSON.stringify(body) };
  }
  const antwoord = await sonosVerzoek("https://api.ws.sonos.com/control/api/v1/" + pad, init);
  if (!antwoord.ok) {
    const ruw = await antwoord.text().catch(() => "");
    let fout: Record<string, unknown> | null = null;
    try { fout = JSON.parse(ruw) as Record<string, unknown>; } catch { /* lege of niet-JSON-fout */ }
    const code = String(fout?.errorCode ?? fout?.errorcode ?? fout?.error ?? "").trim();
    const reden = String(fout?.reason ?? fout?.error_description ?? (fout?.fault as Record<string, unknown> | undefined)?.faultstring ?? "").trim();
    if (antwoord.status !== 401 && antwoord.status !== 403 && antwoord.status !== 404) {
      console.error("[sonos] opdracht mislukt:", antwoord.status, code || "-", reden || "-");
    }
    if (antwoord.status === 401 || antwoord.status === 403) throw new SonosFout("Sonos geeft geen toegang meer. Koppel je account opnieuw.", 401);
    if (antwoord.status === 429) throw new SonosFout("Sonos is even druk. Probeer het over een paar seconden opnieuw.", 503);
    if (antwoord.status === 404 || /INVALID_OBJECT_ID|RESOURCE_GONE/i.test(code)) throw new SonosFout("Deze Sonos-groep is niet meer beschikbaar.", 404);
    if (/MISSING_PARAMETER|INVALID_PARAMETER/i.test(code)) throw new SonosFout("Sonos kon de opdracht niet uitvoeren: ongeldige instelling.", 400);
    throw new SonosFout("Sonos kon de opdracht niet uitvoeren.");
  }
  if (isPost) return null;
  return antwoord.json();
}

const huizengroepen = async (token: string, huis: string) =>
  groepenSchema.parse(await control(token, "households/" + encodeURIComponent(huis) + "/groups"));
const groepspad = (id: string) => "groups/" + encodeURIComponent(id);

function zelfdeGroep(groep: z.infer<typeof groepSchema>, ids: string[]) {
  return groep.playerIds.length === ids.length && ids.every(id=>groep.playerIds.includes(id));
}

export function kiesSonosGroep(groepen: z.infer<typeof groepSchema>[], ids: string[]) {
  if (!groepen.length) return undefined;
  const exact = groepen.find(groep => zelfdeGroep(groep, ids));
  if (exact) return exact;
  // Als de gekozen groep in Sonos is heringedeeld (bijv. één speaker los of
  // een andere combinatie), blijf de speler bruikbaar: kies de actuele groep
  // die het beste past. Een spelende groep gaat voor; daarna de groep met de
  // meeste gekozen speakers.
  const overlapt = (groep: z.infer<typeof groepSchema>) =>
    groep.playerIds.filter(id => ids.includes(id)).length;
  const speelt = (groep: z.infer<typeof groepSchema>) =>
    groep.playbackState === "PLAYBACK_STATE_PLAYING" ? 1 : 0;
  return [...groepen].sort((a, b) =>
    speelt(b) - speelt(a) || overlapt(b) - overlapt(a))[0];
}

async function gekozenGroep(id: string) {
  const doc = await lees(groepSleutel(id));
  return sonosKeuze.safeParse(doc).data ?? null;
}

async function favorietenVoor(token: string, huis: string): Promise<{ lijst: SonosFavoriet[]; fout?: string }> {
  try {
    const data = await control(token, "households/" + encodeURIComponent(huis) + "/favorites");
    const parsed = favorietenSchema.safeParse(data);
    if (!parsed.success) return { lijst: [], fout: "Sonos gaf ongeldige favorietgegevens terug." };
    return { lijst: parsed.data.items.map(item => schoneFavoriet({
      id: item.id, naam: item.name, dienst: item.service?.name?.trim() || undefined,
      afbeelding: afbeeldingUit(item.imageUrl) ?? afbeeldingUit(item.images) ?? afbeeldingUit(item.service?.imageUrl),
    })) };
  } catch (fout) {
    return { lijst: [], fout: fout instanceof SonosFout ? fout.message : "Favorieten konden niet worden geladen." };
  }
}

function normaliseerFavorietNaam(tekst: string) {
  return tekst.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

export function vindActieveFavoriet(favorieten: SonosFavoriet[], kandidaten: (string | undefined | null)[]): string | undefined {
  const genormaliseerd = kandidaten.map(tekst => normaliseerFavorietNaam(tekst ?? "")).filter(Boolean);
  if (!genormaliseerd.length) return undefined;
  const namen = favorieten.map(favoriet => ({ favoriet, naam: normaliseerFavorietNaam(favoriet.naam) })).filter(item => item.naam);
  const exact = namen.find(({ naam }) => genormaliseerd.some(kandidaat => kandidaat === naam));
  if (exact) return exact.favoriet.id;
  const gedeeltelijk = namen.find(({ naam }) => naam.length >= 5 &&
    genormaliseerd.some(kandidaat => kandidaat.includes(naam) || naam.includes(kandidaat)));
  return gedeeltelijk?.favoriet.id;
}

function metTijdslimiet<T>(belofte: Promise<T>, ms: number, terug: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    belofte.catch(() => terug),
    new Promise<T>(resolve => { timer = setTimeout(() => resolve(terug), ms); }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/** De lokale bereikbaarheid heeft alleen de gekozen speaker-ID's nodig. */
export async function sonosLokaleSelectie(id: string) {
  return { keuze: await gekozenGroep(id) };
}

export async function sonosStatus(id: string, speakers: boolean, huisQuery?: string | null) {
  const configured = !!sonosConfig();
  const token = configured ? await toegang(id) : null;
  if (!token) return { configured, verbonden: false };
  const keuze = await gekozenGroep(id);
  if (speakers) {
    const { households } = z.object({ households: z.array(huisSchema) }).parse(await control(token, "households"));
    const huizen = await Promise.all(households.map(async huis => ({ ...huis, spelers: (await huizengroepen(token, huis.id)).players })));
    const gekozenHuis = huisQuery && huizen.some(huis => huis.id === huisQuery) ? huisQuery
      : keuze?.huis && huizen.some(huis => huis.id === keuze.huis) ? keuze.huis : huizen[0]?.id;
    const favorieten = gekozenHuis ? await favorietenVoor(token, gekozenHuis) : { lijst: [] };
    const verrijkteKeuze = keuze ? {
      ...keuze,
      favorieten: keuze.favorieten?.map(favoriet => schoneFavoriet({
        ...favoriet,
        afbeelding: favoriet.afbeelding ?? favorieten.lijst.find(item => item.id === favoriet.id)?.afbeelding,
      })),
    } : keuze;
    return { configured, verbonden: true, huizen, keuze: verrijkteKeuze, favorietenLijst: favorieten.lijst, favorietenFout: favorieten.fout };
  }
  if (!keuze) return { configured, verbonden: true };
  const groep = kiesSonosGroep((await huizengroepen(token, keuze.huis)).groups, keuze.speakers);
  if (!groep) return { configured, verbonden: true, keuze, groepGewijzigd: true };
  const pad = groepspad(groep.id);
  const [volume, afspelen, metadata] = await Promise.all([
    control(token, pad + "/groupVolume").then(data => volumeSchema.parse(data)),
    control(token, pad + "/playback").then(data => playbackSchema.parse(data)),
    control(token, pad + "/playbackMetadata").then(data => metadataSchema.parse(data)).catch(() => null),
  ]);
  const { nummer, zender, containerNaam, dienst, airplay, trackAfbeelding, zenderAfbeelding, dienstAfbeelding } = leesMetadata(metadata);
  let favorieten = (keuze.favorieten ?? []).map(schoneFavoriet);
  let actieveFavoriet = vindActieveFavoriet(favorieten, [zender, containerNaam]);
  let favorietAfbeelding = actieveFavoriet
    ? favorieten.find(favoriet => favoriet.id === actieveFavoriet)?.afbeelding : undefined;
  // Oudere selecties hebben nog geen afbeelding. Vul die één keer aan uit de
  // Sonos-favorieten, zodat een playlist of radiostation zonder track-art
  // alsnog zijn eigen afbeelding toont.
  if ((zender || containerNaam) && !zenderAfbeelding && !favorietAfbeelding &&
      favorieten.some(favoriet => !favoriet.afbeelding)) {
    const { lijst } = await favorietenVoor(token, keuze.huis);
    if (lijst.length) {
      const perId = new Map(lijst.map(favoriet => [favoriet.id, favoriet]));
      const verrijkt = favorieten.map(favoriet => schoneFavoriet({
        ...favoriet, afbeelding: favoriet.afbeelding ?? perId.get(favoriet.id)?.afbeelding,
      }));
      if (verrijkt.some((favoriet, index) => favoriet.afbeelding !== favorieten[index].afbeelding)) {
        favorieten = verrijkt;
        await bewaar(groepSleutel(id), { ...keuze, favorieten }).catch(() => undefined);
        actieveFavoriet = vindActieveFavoriet(favorieten, [zender, containerNaam]);
        favorietAfbeelding = actieveFavoriet
          ? favorieten.find(favoriet => favoriet.id === actieveFavoriet)?.afbeelding : undefined;
      }
    }
  }
  const contextAfbeelding = zenderAfbeelding ?? favorietAfbeelding ?? dienstAfbeelding;
  let afbeelding = contextAfbeelding;
  if (nummer?.name) {
    const albumcover = trackAfbeelding ??
      await metTijdslimiet(zoekAlbumcover(nummer.artist?.name ?? "", nummer.name), 2500, undefined);
    afbeelding = albumcover ?? contextAfbeelding;
  }
  return { configured, verbonden: true, keuze, speler: { naam: groep.name, ...volume,
    speelt: (afspelen.playbackState ?? groep.playbackState) === "PLAYBACK_STATE_PLAYING",
    airplay, positie: afspelen.positionMillis, nummer, zender, dienst,
    afbeelding, actieveFavoriet,
    favorieten } };
}

export async function bedienSonos(id: string, invoer: z.infer<typeof sonosActie>) {
  const token = await toegang(id);
  if (!token) throw new SonosFout("Koppel eerst je Sonos-account.", 409);
  if (invoer.actie === "groepeer") {
    const { huis, speakers } = invoer.keuze;
    const { groups, players } = await huizengroepen(token, huis);
    if (!speakers.every(id => players.some(speler => speler.id === id))) throw new SonosFout("Een of meer gekozen speakers zijn niet beschikbaar.", 409);
    if (!groups.some(groep => zelfdeGroep(groep, speakers))) {
      const actieve = groups.find(groep => groep.playbackState === "PLAYBACK_STATE_PLAYING" && groep.playerIds.some(id=>speakers.includes(id)));
      await control(token, "households/" + encodeURIComponent(huis) + "/groups/createGroup",
        { playerIds: speakers, ...(actieve ? { musicContextGroupId: actieve.id } : {}) });
    }
    const bestaand = await gekozenGroep(id);
    await bewaar(groepSleutel(id), {
      ...invoer.keuze, favorieten: invoer.keuze.favorieten ?? bestaand?.favorieten ?? [],
    });
    return;
  }
  const keuze = await gekozenGroep(id);
  const groep = keuze && kiesSonosGroep((await huizengroepen(token, keuze.huis)).groups, keuze.speakers);
  if (!groep) throw new SonosFout("Kies de speakers opnieuw onder Instellingen → Thuis.", 409);
  const pad = groepspad(groep.id);
  if (invoer.actie === "mute") await control(token, pad + "/groupVolume/mute", { muted: invoer.muted });
  else if (invoer.actie === "volume") {
    const huidig = volumeSchema.parse(await control(token, pad + "/groupVolume"));
    if (huidig.fixed) throw new SonosFout("Het volume van deze Sonos-groep staat vast.", 409);
    await control(token, pad + "/groupVolume", { volume: invoer.volume, muted: huidig.muted });
  } else if (invoer.actie === "favoriet") {
    await control(token, pad + "/favorites", { favoriteId: invoer.favoriteId, playOnCompletion: true });
  } else await control(token, pad + "/playback/" + invoer.actie, null);
}
