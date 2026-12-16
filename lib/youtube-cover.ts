import "server-only";

import { z } from "zod/v4";
import { decryptSecret } from "@/lib/token-crypto";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import { supabaseReadJson } from "@/lib/supabase/kv";

const GEBRUIKER = "Gskin/1.0 (+https://dw-gskin.vercel.app)";
const youtubeVerbinding = z.object({ token: z.string().min(1) }).passthrough();

type CoverResultaat = { url?: string; tot: number };
const coverCache = new Map<string, CoverResultaat>();
const coverBezig = new Map<string, Promise<string | undefined>>();
const COVER_TTL_MS = 24 * 60 * 60_000;
const COVER_NEGATIEF_MS = 30 * 60_000;

function kern(tekst: string) {
  return tekst.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function titelPast(kandidaat: string, titel: string) {
  const a = kern(kandidaat);
  const b = kern(titel);
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
}

async function youtubeToegang(userId: string) {
  const doc = await supabaseReadJson("dw_user_state", "user_id", "youtube:" + userId);
  if (!doc.ok || !doc.value || typeof doc.value !== "object") return null;
  const parsed = youtubeVerbinding.safeParse(doc.value);
  if (!parsed.success) return null;
  try {
    return (await refreshGoogleAccessToken(decryptSecret(parsed.data.token)))?.access_token ?? null;
  } catch {
    return null;
  }
}

async function zoekCover(userId: string, artiest: string, titel: string): Promise<string | undefined> {
  const token = await youtubeToegang(userId);
  if (!token) return undefined;
  const term = [artiest.trim(), titel.trim()].filter(Boolean).join(" ");
  if (!term) return undefined;
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("q", term);
  url.searchParams.set("type", "video");
  url.searchParams.set("maxResults", "5");
  url.searchParams.set("videoEmbeddable", "true");
  url.searchParams.set("fields", "items(id/videoId,snippet(title,channelTitle))");
  try {
    const antwoord = await fetch(url, {
      headers: { Authorization: "Bearer " + token, Accept: "application/json", "User-Agent": GEBRUIKER },
      cache: "no-store", signal: AbortSignal.timeout(4000),
    });
    if (!antwoord.ok) return undefined;
    const data = await antwoord.json() as { items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }[] };
    const items = data.items ?? [];
    const gevonden = items.find(item => item.id?.videoId && titelPast(item.snippet?.title ?? "", titel)) ?? items[0];
    const id = gevonden?.id?.videoId;
    return id && /^[\w-]{11}$/.test(id)
      ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
      : undefined;
  } catch {
    return undefined;
  }
}

/** Zoekt de YouTube-thumbnail bij een AirPlay-stream (titel + kanaal). */
export function zoekYoutubeCover(userId: string, artiest: string, titel: string): Promise<string | undefined> {
  const a = artiest.trim();
  const t = titel.trim();
  if (!t) return Promise.resolve(undefined);
  const sleutel = `${userId}|${a.toLowerCase()}|${t.toLowerCase()}`;
  const bekend = coverCache.get(sleutel);
  if (bekend && bekend.tot > Date.now()) return Promise.resolve(bekend.url);
  const bezig = coverBezig.get(sleutel);
  if (bezig) return bezig;
  const zoek = zoekCover(userId, a, t).then(url => {
    coverCache.set(sleutel, { url, tot: Date.now() + (url ? COVER_TTL_MS : COVER_NEGATIEF_MS) });
    if (coverCache.size > 200) {
      const oudste = coverCache.keys().next().value;
      if (oudste) coverCache.delete(oudste);
    }
    return url;
  }).catch(() => undefined).finally(() => coverBezig.delete(sleutel));
  coverBezig.set(sleutel, zoek);
  return zoek;
}
