import "server-only";

import { normaliseerXPost, type XPost } from "./types";

const EINDPUNT = "https://cdn.syndication.twimg.com/tweet-result";

const tekst = (waarde: unknown): string => typeof waarde === "string" ? waarde : typeof waarde === "number" ? String(waarde) : "";
const getal = (waarde: unknown): number => typeof waarde === "number" && Number.isFinite(waarde) ? Math.max(0, Math.round(waarde)) : 0;
const object = (waarde: unknown): Record<string, unknown> | null =>
  waarde && typeof waarde === "object" && !Array.isArray(waarde) ? waarde as Record<string, unknown> : null;

function mediaLijst(data: Record<string, unknown>) {
  const bron = Array.isArray(data.mediaDetails) ? data.mediaDetails
    : Array.isArray(data.photos) ? data.photos : [];
  return bron.flatMap(item => {
    const media = object(item);
    if (!media) return [];
    const type = tekst(media.type).trim() || "photo";
    const origineel = object(media.original_info);
    const video = object(media.video_info);
    let url = tekst(media.media_url_https).trim() || null;
    if (type === "video" || type === "animated_gif") {
      const varianten = Array.isArray(video?.variants) ? video.variants : [];
      const mp4 = varianten
        .map(object)
        .filter((variant): variant is Record<string, unknown> => Boolean(variant))
        .filter(variant => tekst(variant.content_type) === "video/mp4" || /\.mp4(?:\?|$)/i.test(tekst(variant.url)))
        .sort((a, b) => getal(b.bitrate) - getal(a.bitrate))[0];
      if (mp4 && tekst(mp4.url).trim()) url = tekst(mp4.url).trim();
    }
    if (!url) return [];
    return [{
      media_key: tekst(media.id_str).trim() || undefined,
      type,
      url,
      preview_image_url: tekst(media.media_url_https).trim() || null,
      width: getal(origineel?.width) || undefined,
      height: getal(origineel?.height) || undefined,
      duration_ms: getal(video?.duration_millis) || undefined,
      alt_text: tekst(media.ext_alt_text).trim() || undefined,
    }];
  });
}

function ruweTweetVanSyndicatie(data: Record<string, unknown>, diepte = 0): Record<string, unknown> | null {
  const id = tekst(data.id_str ?? data.id).trim();
  if (!/^\d{1,25}$/.test(id)) return null;
  const user = object(data.user) ?? {};
  const screen = tekst(user.screen_name).trim().replace(/^@/, "");
  const raw: Record<string, unknown> = {
    id,
    text: tekst(data.text),
    created_at: tekst(data.created_at),
    url: screen ? `https://x.com/${screen}/status/${id}` : `https://x.com/i/status/${id}`,
    kind: "post",
    author_id: tekst(user.id_str).trim(),
    author_username: screen,
    author_name: tekst(user.name).trim(),
    author_avatar_url: tekst(user.profile_image_url_https).trim(),
    conversation_id: id,
    media: mediaLijst(data),
    likes: getal(data.favorite_count),
    replies: getal(data.conversation_count),
    reposts: getal(data.retweet_count),
    quotes: getal(data.quote_count),
  };
  if (diepte < 1) {
    const geciteerd = object(data.quoted_tweet);
    if (geciteerd) {
      const quote = ruweTweetVanSyndicatie(geciteerd, diepte + 1);
      if (quote) raw.quotedTweet = normaliseerXPost(quote, 1);
    }
  }
  return raw;
}

/**
 * Socialit levert bij een retweet alleen een afgekapte "RT @user: ..."-wrapper
 * zonder originele tweet-id. Voor kaarten halen we de originele tweet daarom
 * via X's publieke tweet-result-endpoint op; lukt dat niet, dan blijft de
 * wrapper bruikbaar.
 */
export async function haalRetweetOrigineel(wrapperId: string): Promise<XPost | null> {
  if (!/^\d{1,25}$/.test(wrapperId)) return null;
  try {
    const url = new URL(EINDPUNT);
    url.searchParams.set("id", wrapperId);
    url.searchParams.set("lang", "nl");
    url.searchParams.set("token", "a");
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const data = object(await res.json());
    if (!data) return null;
    const raw = ruweTweetVanSyndicatie(data);
    if (!raw || raw.id === wrapperId) return null;
    return normaliseerXPost(raw);
  } catch {
    return null;
  }
}

export async function verrijkXRetweets(posts: XPost[]): Promise<XPost[]> {
  const retweets = posts.filter(post => !post.retweetedTweet && /^RT @[A-Za-z0-9_]{1,15}:/i.test(post.text)).slice(0, 20);
  if (!retweets.length) return posts;
  const originelen = new Map<string, XPost>();
  let volgende = 0;
  async function werk() {
    while (volgende < retweets.length) {
      const post = retweets[volgende++];
      const origineel = await haalRetweetOrigineel(post.id);
      if (origineel) originelen.set(post.id, origineel);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, retweets.length) }, werk));
  return posts.map(post => {
    const origineel = originelen.get(post.id);
    return origineel ? { ...post, retweetedTweet: origineel } : post;
  });
}
