import "server-only";

import { normaliseerXPost, type XPost } from "./types";
import { eersteXStatusId, isXVideoUrl } from "./tekst";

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
export async function haalTweetResult(tweetId: string): Promise<XPost | null> {
  if (!/^\d{1,25}$/.test(tweetId)) return null;
  try {
    const url = new URL(EINDPUNT);
    url.searchParams.set("id", tweetId);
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
    if (!raw) return null;
    return normaliseerXPost(raw);
  } catch {
    return null;
  }
}

export async function haalRetweetOrigineel(wrapperId: string): Promise<XPost | null> {
  const origineel = await haalTweetResult(wrapperId);
  return origineel && origineel.id !== wrapperId ? origineel : null;
}

/**
 * Vervangt video-thumbnails (Socialit levert bij video's alleen de jpg-URL)
 * door de echte mp4-URL uit X's publieke tweet-result. Geen API-kosten.
 */
function videoMediaOnvolledig(media: XPost["media"]) {
  return media.some(item =>
    (item.type === "video" || item.type === "animated_gif") &&
    (!isXVideoUrl(item.url) || !item.previewImageUrl));
}

function vulVideoMediaAan(media: XPost["media"], bron: XPost["media"]): XPost["media"] {
  if (!media.length || !bron.length) return media;
  const videos = bron.filter(item => item.type === "video" || item.type === "animated_gif");
  let teller = 0;
  return media.map(item => {
    if ((item.type !== "video" && item.type !== "animated_gif") || (isXVideoUrl(item.url) && item.previewImageUrl)) return item;
    const alternatief = videos[teller++] ?? bron.find(kandidaat => kandidaat.type === item.type);
    if (!alternatief) return item;
    return {
      ...item,
      url: isXVideoUrl(item.url) ? item.url : alternatief.url ?? item.url,
      previewImageUrl: item.previewImageUrl ?? alternatief.previewImageUrl ?? null,
      width: item.width ?? alternatief.width,
      height: item.height ?? alternatief.height,
      durationMs: item.durationMs ?? alternatief.durationMs,
      mediaKey: item.mediaKey ?? alternatief.mediaKey,
      altText: item.altText ?? alternatief.altText,
    };
  });
}

export async function verrijkXVideos(posts: XPost[]): Promise<XPost[]> {
  if (!posts.length) return posts;
  const nodig = posts.filter(post =>
    videoMediaOnvolledig(post.media) ||
    Boolean(post.retweetedTweet && videoMediaOnvolledig(post.retweetedTweet.media))).slice(0, 12);
  if (!nodig.length) return posts;
  const vervangen = new Map<string, XPost["media"]>();
  let volgende = 0;
  async function werk() {
    while (volgende < nodig.length) {
      const post = nodig[volgende++];
      let resultaat = await haalTweetResult(post.retweetedTweet?.id ?? post.id);
      if (!resultaat && post.retweetedTweet) resultaat = await haalTweetResult(post.id);
      const bruikbaar = resultaat?.media.some(media =>
        (media.type === "video" || media.type === "animated_gif") && isXVideoUrl(media.url));
      if (resultaat && bruikbaar) vervangen.set(post.id, resultaat.media);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, nodig.length) }, werk));
  if (!vervangen.size) return posts;
  return posts.map(post => {
    const bron = vervangen.get(post.id);
    if (!bron) return post;
    const media = vulVideoMediaAan(post.media, bron);
    const retweetedTweet = post.retweetedTweet
      ? { ...post.retweetedTweet, media: vulVideoMediaAan(post.retweetedTweet.media, bron) }
      : post.retweetedTweet;
    return retweetedTweet ? { ...post, media, retweetedTweet } : { ...post, media };
  });
}

/**
 * Verrijkt een batch posts zonder Socialit/X API-kosten via X's publieke tweet-result:
 * - RT-wrappers krijgen hun originele tweet;
 * - teksten die met een ellipsis zijn afgekapt, worden aangevuld;
 * - quote-tweets krijgen hun geciteerde tweet;
 * - video's krijgen hun speelbare mp4-URL.
 */
export async function verrijkXRetweets(posts: XPost[]): Promise<XPost[]> {
  if (!posts.length) return posts;
  const retweets = posts.filter(post => !post.retweetedTweet && /^RT @[A-Za-z0-9_]{1,15}:/i.test(post.text)).slice(0, 20);
  const afgekapt = posts.filter(post => !post.retweetedTweet && post.text.endsWith("…") && !retweets.includes(post)).slice(0, 12);
  const quoteIds: string[] = [];
  for (const post of posts) {
    if (post.quotedTweet) continue;
    const quoteId = post.quotedId || eersteXStatusId(post.text);
    if (!quoteId || quoteId === post.id || quoteIds.includes(quoteId)) continue;
    quoteIds.push(quoteId);
    if (quoteIds.length >= 4) break;
  }
  const originelen = new Map<string, XPost>();
  const volledige = new Map<string, XPost>();
  const quotes = new Map<string, XPost>();
  let volgende = 0;
  async function werk() {
    while (volgende < retweets.length) {
      const post = retweets[volgende++];
      const origineel = await haalRetweetOrigineel(post.id);
      if (origineel) originelen.set(post.id, origineel);
    }
  }
  let volgendeTekst = 0;
  async function werkTekst() {
    while (volgendeTekst < afgekapt.length) {
      const post = afgekapt[volgendeTekst++];
      const resultaat = await haalTweetResult(post.id);
      if (resultaat && resultaat.text.length > post.text.length) volledige.set(post.id, resultaat);
    }
  }
  let volgendeQuote = 0;
  async function werkQuote() {
    while (volgendeQuote < quoteIds.length) {
      const quoteId = quoteIds[volgendeQuote++];
      const resultaat = await haalTweetResult(quoteId);
      if (resultaat) quotes.set(quoteId, resultaat);
    }
  }
  await Promise.all([
    ...Array.from({ length: Math.min(6, Math.max(0, retweets.length)) }, werk),
    ...Array.from({ length: Math.min(4, Math.max(0, afgekapt.length)) }, werkTekst),
    ...Array.from({ length: Math.min(4, Math.max(0, quoteIds.length)) }, werkQuote),
  ]);
  const verrijkt = posts.map(post => {
    let volgendePost = post;
    const origineel = originelen.get(post.id);
    if (origineel) volgendePost = { ...volgendePost, retweetedTweet: origineel };
    const tekst = volledige.get(post.id);
    if (tekst) {
      volgendePost = {
        ...volgendePost,
        text: tekst.text,
        media: tekst.media.length ? tekst.media : volgendePost.media,
        poll: tekst.poll ?? volgendePost.poll,
      };
    }
    if (!volgendePost.quotedTweet) {
      const quoteId = post.quotedId || eersteXStatusId(post.text);
      const quote = quoteId && quoteId !== post.id ? quotes.get(quoteId) : undefined;
      if (quote) volgendePost = { ...volgendePost, quotedTweet: quote };
    }
    return volgendePost;
  });
  return verrijkXVideos(verrijkt);
}
