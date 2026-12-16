import "server-only";

import { z } from "zod/v4";
import { decryptSecret, encryptSecret } from "@/lib/token-crypto";
import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";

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
export const sonosKeuze = z.object({ huis: id, speakers: speakerIds, favorieten: z.array(favorietSchema).max(3).optional() });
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

function schoneAfbeelding(ruw: unknown): string | undefined {
  if (typeof ruw !== "string") return undefined;
  const s = ruw.trim();
  if (!s) return undefined;
  try {
    const url = new URL(s);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.protocol === "http:") url.protocol = "https:";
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
  if (naam && zender && naam.toLowerCase() === zender.toLowerCase() && streamTekst && !streamIsStation) {
    naam = streamTekst;
  } else if (!naam && streamTekst && !streamIsStation) {
    naam = streamTekst;
  }
  if (!naam && !zender) naam = containerNaam;
  const dienst = container?.service?.name?.trim() || undefined;
  const trackAfbeelding = afbeeldingUit(track?.imageUrl) ?? afbeeldingUit(track?.images) ??
    afbeeldingUit(track?.album?.imageUrl) ?? afbeeldingUit(track?.artist?.imageUrl);
  const containerAfbeelding = afbeeldingUit(container?.imageUrl) ?? afbeeldingUit(container?.images);
  const dienstAfbeelding = afbeeldingUit(container?.service?.imageUrl);
  const nummer = naam || track?.artist?.name || track?.album?.name ? {
    name: naam,
    durationMillis: track?.durationMillis ?? undefined,
    artist: track?.artist?.name ? { name: track.artist.name } : undefined,
    album: track?.album?.name ? { name: track.album.name } : undefined,
  } : undefined;
  return { nummer, zender, dienst, afbeelding: (naam ? trackAfbeelding : undefined) ?? containerAfbeelding, dienstAfbeelding };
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

const GEBRUIKER = "Gskin/1.0 (+https://dw-gskin.vercel.app)";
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

async function lees(sleutel: string) {
  const doc = await supabaseReadJson(database, "user_id", sleutel);
  if (!doc.ok) throw new SonosFout("Sonos-instellingen konden niet worden gelezen.");
  return doc.value;
}

async function bewaar(sleutel: string, data: Record<string, unknown>) {
  if (!await supabaseWriteJson(database, "user_id", sleutel, data)) throw new SonosFout("Sonos-instellingen konden niet worden opgeslagen.");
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

async function gekozenGroep(id: string) {
  const doc = await lees(groepSleutel(id));
  return sonosKeuze.safeParse(doc).data ?? null;
}

async function favorietenVoor(token: string, huis: string): Promise<{ lijst: SonosFavoriet[]; fout?: string }> {
  try {
    const data = await control(token, "households/" + encodeURIComponent(huis) + "/favorites");
    const parsed = favorietenSchema.safeParse(data);
    if (!parsed.success) return { lijst: [], fout: "Sonos gaf ongeldige favorietgegevens terug." };
    return { lijst: parsed.data.items.map(item => ({
      id: item.id, naam: item.name, dienst: item.service?.name?.trim() || undefined,
      afbeelding: afbeeldingUit(item.imageUrl) ?? afbeeldingUit(item.images) ?? afbeeldingUit(item.service?.imageUrl),
    })) };
  } catch (fout) {
    return { lijst: [], fout: fout instanceof SonosFout ? fout.message : "Favorieten konden niet worden geladen." };
  }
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
    return { configured, verbonden: true, huizen, keuze, favorietenLijst: favorieten.lijst, favorietenFout: favorieten.fout };
  }
  if (!keuze) return { configured, verbonden: true };
  const groep = (await huizengroepen(token, keuze.huis)).groups.find(groep => zelfdeGroep(groep, keuze.speakers));
  if (!groep) return { configured, verbonden: true, groepGewijzigd: true };
  const pad = groepspad(groep.id);
  const [volume, afspelen, metadata] = await Promise.all([
    control(token, pad + "/groupVolume").then(data => volumeSchema.parse(data)),
    control(token, pad + "/playback").then(data => playbackSchema.parse(data)),
    control(token, pad + "/playbackMetadata").then(data => metadataSchema.parse(data)).catch(() => null),
  ]);
  const { nummer, zender, dienst, afbeelding, dienstAfbeelding } = leesMetadata(metadata);
  const favorietAfbeelding = zender ? (keuze.favorieten ?? []).find(favoriet =>
    favoriet.naam.trim().toLowerCase() === zender.trim().toLowerCase())?.afbeelding : undefined;
  return { configured, verbonden: true, speler: { naam: groep.name, ...volume,
    speelt: (afspelen.playbackState ?? groep.playbackState) === "PLAYBACK_STATE_PLAYING",
    positie: afspelen.positionMillis, nummer, zender, dienst,
    afbeelding: afbeelding ?? favorietAfbeelding ?? dienstAfbeelding,
    favorieten: keuze.favorieten ?? [] } };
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
  const groep = keuze && (await huizengroepen(token, keuze.huis)).groups.find(groep => zelfdeGroep(groep, keuze.speakers));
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
