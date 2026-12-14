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
export const sonosKeuze = z.object({ huis: id, speakers: speakerIds });
export const sonosActie = z.discriminatedUnion("actie", [
  z.object({ actie: z.literal("groepeer"), keuze: sonosKeuze }),
  z.object({ actie: z.enum(["play", "pause", "skipToNextTrack"]) }),
  z.object({ actie: z.literal("volume"), volume: z.number().int().min(0).max(100) }),
  z.object({ actie: z.literal("mute"), muted: z.boolean() }),
]);

const huisSchema = z.object({ id, name: z.string().optional() });
const groepSchema = z.object({ id, name: z.string(), playerIds: z.array(id), playbackState: z.string().optional() });
const groepenSchema = z.object({ groups: z.array(groepSchema), players: z.array(z.object({ id, name: z.string() })) });
const volumeSchema = z.object({ volume: z.number().min(0).max(100), muted: z.boolean(), fixed: z.boolean().optional() });
const metadataSchema = z.object({
  currentItem: z.object({ track: z.object({ name: z.string().optional(), durationMillis: z.number().nonnegative().optional(),
    artist: z.object({ name: z.string() }).optional(), album: z.object({ name: z.string() }).optional() }).optional() }).optional(),
});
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

async function sonosToken(params: URLSearchParams) {
  const config = sonosConfig();
  if (!config) throw new SonosFout("Sonos is nog niet ingesteld op de Gskin-server.");
  const reactie = await fetch("https://api.sonos.com/login/v3/oauth/access", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(config.client + ":" + config.secret).toString("base64") },
    body: params,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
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

async function control(token: string, pad: string, body?: Record<string, unknown>) {
  const antwoord = await fetch("https://api.ws.sonos.com/control/api/v1/" + pad, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!antwoord.ok) {
    if (antwoord.status === 401 || antwoord.status === 403) throw new SonosFout("Sonos geeft geen toegang meer. Koppel je account opnieuw.", 401);
    throw new SonosFout(antwoord.status === 404 ? "Deze Sonos-groep is niet meer beschikbaar." : "Sonos kon de opdracht niet uitvoeren.");
  }
  if (body !== undefined) return null;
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

export async function sonosStatus(id: string, speakers: boolean) {
  const configured = !!sonosConfig();
  const token = configured ? await toegang(id) : null;
  if (!token) return { configured, verbonden: false };
  const keuze = await gekozenGroep(id);
  if (speakers) {
    const { households } = z.object({ households: z.array(huisSchema) }).parse(await control(token, "households"));
    const huizen = await Promise.all(households.map(async huis => ({ ...huis, spelers: (await huizengroepen(token, huis.id)).players })));
    return { configured, verbonden: true, huizen, keuze };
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
  return { configured, verbonden: true, speler: { naam: groep.name, ...volume,
    speelt: (afspelen.playbackState ?? groep.playbackState) === "PLAYBACK_STATE_PLAYING",
    positie: afspelen.positionMillis, nummer: metadata?.currentItem?.track } };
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
    await bewaar(groepSleutel(id), invoer.keuze);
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
  } else await control(token, pad + "/playback/" + invoer.actie, {});
}
