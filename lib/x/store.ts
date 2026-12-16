import "server-only";

import { supabaseReadJson, supabaseWriteJson } from "@/lib/supabase/kv";
import { normaliseerXDMGesprek, normaliseerXPost, type XBookmark, type XDMGesprek, type XPost } from "./types";

export type XTimelineCache = {
  accountId: string;
  posts: XPost[];
  nextCursor: string | null;
  fetchedAt: number;
};

export type XReplyCache = {
  accountId: string;
  tweetId: string;
  replies: XPost[];
  nextCursor: string | null;
  fetchedAt: number;
};

export type XRepliesFeedCache = {
  accountId: string;
  posts: XPost[];
  nextCursor: string | null;
  fetchedAt: number;
};

export type XDMLijstCache = {
  accountId: string;
  gesprekken: XDMGesprek[];
  nextCursor: string | null;
  fetchedAt: number;
};

export type XDMItemCache = {
  accountId: string;
  gesprek: XDMGesprek;
  fetchedAt: number;
};

const timelineSleutel = (userId: string) => `x-timeline-v3:${userId}`;
const repliesSleutel = (userId: string, tweetId: string) => `x-replies-v2:${userId}:${tweetId}`;
const repliesFeedSleutel = (userId: string) => `x-replies-feed-v2:${userId}`;
const dmSleutel = (userId: string) => `x-dm-v2:${userId}`;
const dmItemSleutel = (userId: string, gesprekId: string) => `x-dm-item-v2:${userId}:${gesprekId}`;
const bookmarksSleutel = (userId: string) => `x-bookmarks:${userId}`;

const MAX_TIMELINE_CACHE = 400;
const MAX_REPLY_CACHE = 600;
const MAX_REPLIES_FEED_CACHE = 200;
export const MAX_DM_CACHE = 500;

function geldigePosts(waarde: unknown): XPost[] {
  if (!Array.isArray(waarde)) return [];
  const gezien = new Set<string>();
  const posts: XPost[] = [];
  for (const item of waarde) {
    const post = normaliseerXPost(item);
    if (!post || gezien.has(post.id)) continue;
    gezien.add(post.id);
    posts.push(post);
  }
  return posts;
}

export async function leesXTimelineCache(userId: string): Promise<XTimelineCache | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", timelineSleutel(userId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return null;
  const raw = doc.value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt)) return null;
  return {
    accountId: raw.accountId,
    posts: geldigePosts(raw.posts),
    nextCursor: typeof raw.nextCursor === "string" && raw.nextCursor ? raw.nextCursor : null,
    fetchedAt: raw.fetchedAt,
  };
}

export async function schrijfXTimelineCache(userId: string, cache: XTimelineCache): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", timelineSleutel(userId), {
    accountId: cache.accountId,
    posts: cache.posts.slice(0, MAX_TIMELINE_CACHE),
    nextCursor: cache.nextCursor,
    fetchedAt: cache.fetchedAt,
  });
}

export async function leesXReplyCache(userId: string, tweetId: string): Promise<XReplyCache | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", repliesSleutel(userId, tweetId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return null;
  const raw = doc.value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || raw.tweetId !== tweetId || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt)) return null;
  return {
    accountId: raw.accountId,
    tweetId,
    replies: geldigePosts(raw.replies),
    nextCursor: typeof raw.nextCursor === "string" && raw.nextCursor ? raw.nextCursor : null,
    fetchedAt: raw.fetchedAt,
  };
}

export async function schrijfXReplyCache(userId: string, cache: XReplyCache): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", repliesSleutel(userId, cache.tweetId), {
    accountId: cache.accountId,
    tweetId: cache.tweetId,
    replies: cache.replies.slice(0, MAX_REPLY_CACHE),
    nextCursor: cache.nextCursor,
    fetchedAt: cache.fetchedAt,
  });
}

function geldigeGesprekken(waarde: unknown): XDMGesprek[] {
  if (!Array.isArray(waarde)) return [];
  const gezien = new Set<string>();
  const gesprekken: XDMGesprek[] = [];
  for (const item of waarde) {
    const gesprek = normaliseerXDMGesprek(item);
    if (!gesprek || gezien.has(gesprek.id)) continue;
    gezien.add(gesprek.id);
    gesprekken.push(gesprek);
  }
  return gesprekken;
}

export async function leesXRepliesFeedCache(userId: string): Promise<XRepliesFeedCache | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", repliesFeedSleutel(userId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return null;
  const raw = doc.value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt)) return null;
  return {
    accountId: raw.accountId,
    posts: geldigePosts(raw.posts),
    nextCursor: typeof raw.nextCursor === "string" && raw.nextCursor ? raw.nextCursor : null,
    fetchedAt: raw.fetchedAt,
  };
}

export async function schrijfXRepliesFeedCache(userId: string, cache: XRepliesFeedCache): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", repliesFeedSleutel(userId), {
    accountId: cache.accountId,
    posts: cache.posts.slice(0, MAX_REPLIES_FEED_CACHE),
    nextCursor: cache.nextCursor,
    fetchedAt: cache.fetchedAt,
  });
}

export async function leesXDMLijstCache(userId: string): Promise<XDMLijstCache | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", dmSleutel(userId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return null;
  const raw = doc.value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt)) return null;
  return {
    accountId: raw.accountId,
    gesprekken: geldigeGesprekken(raw.gesprekken),
    nextCursor: typeof raw.nextCursor === "string" && raw.nextCursor ? raw.nextCursor : null,
    fetchedAt: raw.fetchedAt,
  };
}

export async function schrijfXDMLijstCache(userId: string, cache: XDMLijstCache): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", dmSleutel(userId), {
    accountId: cache.accountId,
    gesprekken: cache.gesprekken.slice(0, MAX_DM_CACHE),
    nextCursor: cache.nextCursor,
    fetchedAt: cache.fetchedAt,
  });
}

export async function leesXDMItemCache(userId: string, gesprekId: string): Promise<XDMItemCache | null> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", dmItemSleutel(userId, gesprekId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return null;
  const raw = doc.value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt)) return null;
  const gesprek = normaliseerXDMGesprek(raw.gesprek);
  if (!gesprek || gesprek.id !== gesprekId) return null;
  return { accountId: raw.accountId, gesprek, fetchedAt: raw.fetchedAt };
}

export async function schrijfXDMItemCache(userId: string, cache: XDMItemCache): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", dmItemSleutel(userId, cache.gesprek.id), {
    accountId: cache.accountId,
    gesprek: cache.gesprek,
    fetchedAt: cache.fetchedAt,
  });
}

export async function leesXBookmarks(userId: string): Promise<XBookmark[]> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", bookmarksSleutel(userId));
  if (!doc.ok || !doc.value || typeof doc.value !== "object" || Array.isArray(doc.value)) return [];
  const resultaat: XBookmark[] = [];
  for (const [id, waarde] of Object.entries(doc.value as Record<string, unknown>)) {
    if (!waarde || typeof waarde !== "object" || Array.isArray(waarde)) continue;
    const raw = waarde as Record<string, unknown>;
    const tweet = normaliseerXPost(raw.tweet);
    const savedAt = typeof raw.savedAt === "string" && Number.isFinite(Date.parse(raw.savedAt)) ? raw.savedAt : null;
    if (!tweet || tweet.id !== id || !savedAt) continue;
    resultaat.push({ tweet, savedAt });
  }
  return resultaat.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}

async function schrijfXBookmarks(userId: string, bookmarks: Map<string, XBookmark>): Promise<boolean> {
  return supabaseWriteJson("dw_user_state", "user_id", bookmarksSleutel(userId),
    Object.fromEntries(bookmarks.entries()));
}

export async function bewaarXBookmark(userId: string, tweet: XPost): Promise<{ ok: boolean; bookmark?: XBookmark }> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", bookmarksSleutel(userId));
  if (!doc.ok) return { ok: false };
  const bookmarks = new Map<string, XBookmark>();
  if (doc.value && typeof doc.value === "object" && !Array.isArray(doc.value)) {
    for (const [id, waarde] of Object.entries(doc.value as Record<string, unknown>)) {
      if (!waarde || typeof waarde !== "object" || Array.isArray(waarde)) continue;
      const raw = waarde as Record<string, unknown>;
      const bestaand = normaliseerXPost(raw.tweet);
      const savedAt = typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString();
      if (bestaand) bookmarks.set(bestaand.id, { tweet: bestaand, savedAt });
    }
  }
  const bestaand = bookmarks.get(tweet.id);
  const bookmark: XBookmark = {
    tweet: bestaand ? { ...bestaand.tweet, ...tweet, media: tweet.media.length ? tweet.media : bestaand.tweet.media, poll: tweet.poll ?? bestaand.tweet.poll } : tweet,
    savedAt: bestaand?.savedAt ?? new Date().toISOString(),
  };
  bookmarks.set(tweet.id, bookmark);
  const ok = await schrijfXBookmarks(userId, bookmarks);
  return ok ? { ok, bookmark } : { ok };
}

export async function verwijderXBookmark(userId: string, tweetId: string): Promise<boolean> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", bookmarksSleutel(userId));
  if (!doc.ok) return false;
  const bookmarks = new Map<string, XBookmark>();
  if (doc.value && typeof doc.value === "object" && !Array.isArray(doc.value)) {
    for (const [id, waarde] of Object.entries(doc.value as Record<string, unknown>)) {
      if (!waarde || typeof waarde !== "object" || Array.isArray(waarde)) continue;
      const raw = waarde as Record<string, unknown>;
      const tweet = normaliseerXPost(raw.tweet);
      const savedAt = typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString();
      if (tweet) bookmarks.set(tweet.id, { tweet, savedAt });
    }
  }
  if (!bookmarks.delete(tweetId)) return true;
  return schrijfXBookmarks(userId, bookmarks);
}
