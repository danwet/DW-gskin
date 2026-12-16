import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xEigenPosts, xFoutAntwoord, xLikingUsers, xRecenteMentions, xRecenteReacties,
} from "@/lib/x/socialit";
import { leesXRepliesFeedCache, schrijfXRepliesFeedCache } from "@/lib/x/store";
import { verrijkXRetweets, verrijkXVideos } from "@/lib/x/tweet-result";
import { voegXPostsSamen, type XPost } from "@/lib/x/types";

export const dynamic = "force-dynamic";

// Reacties op je recente posts, mentions en likes: maximaal één verversing
// per 15 minuten, handmatig verversen kan (met een korte marge tegen dubbelklikken).
const TTL_MS = 15 * 60_000;
const FORCE_MIN_MS = 12_000;
const MAX_CURSOR = 2000;
const LIMIET = 10;
const MAX_POSTS = 200;
const EIGEN_LIMIET = 50;
const MAX_LIKE_POSTS = 10;
const LIKE_VENSTER_MS = 7 * 86_400_000;

type BronCursor = { replies: string | null; mentions: string | null };

function decodeerCursor(cursor: string | null): BronCursor {
  if (!cursor) return { replies: null, mentions: null };
  if (!cursor.startsWith("v2.")) return { replies: cursor, mentions: null };
  try {
    const raw = JSON.parse(Buffer.from(cursor.slice(3), "base64url").toString("utf8")) as Record<string, unknown>;
    return {
      replies: typeof raw.replies === "string" && raw.replies ? raw.replies : null,
      mentions: typeof raw.mentions === "string" && raw.mentions ? raw.mentions : null,
    };
  } catch {
    return { replies: null, mentions: null };
  }
}

function codeerCursor(cursor: BronCursor): string | null {
  if (!cursor.replies && !cursor.mentions) return null;
  return "v2." + Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

async function haalBronnen(accountId: string, cursor: BronCursor, eerste: boolean) {
  const [replies, mentions] = await Promise.allSettled([
    eerste || cursor.replies ? xRecenteReacties(accountId, cursor.replies, LIMIET) : Promise.resolve({ replies: [] as XPost[], nextCursor: null }),
    eerste || cursor.mentions ? xRecenteMentions(accountId, cursor.mentions, LIMIET) : Promise.resolve({ mentions: [] as XPost[], nextCursor: null }),
  ]);
  if (replies.status === "rejected" && mentions.status === "rejected") throw replies.reason;
  return {
    posts: [
      ...(replies.status === "fulfilled" ? replies.value.replies : []),
      ...(mentions.status === "fulfilled" ? mentions.value.mentions : []),
    ],
    nextCursor: codeerCursor({
      replies: replies.status === "fulfilled" ? replies.value.nextCursor : cursor.replies,
      mentions: mentions.status === "fulfilled" ? mentions.value.nextCursor : cursor.mentions,
    }),
  };
}

async function haalLikes(accountId: string, bestaand: Map<string, XPost>): Promise<Map<string, XPost>> {
  const posten = new Map<string, XPost>();
  let eigen: XPost[];
  try {
    eigen = (await xEigenPosts(accountId, null, EIGEN_LIMIET)).posts;
  } catch {
    return posten;
  }
  const grens = Date.now() - LIKE_VENSTER_MS;
  const kandidaten = eigen
    .filter(post => post.likes > 0 && (Date.parse(post.createdAt) || 0) >= grens)
    .slice(0, MAX_LIKE_POSTS);
  let index = 0;
  async function werk() {
    while (index < kandidaten.length) {
      const post = kandidaten[index++];
      const eerder = bestaand.get(post.id);
      if (eerder?.interactie?.soort === "like" && eerder.likes === post.likes) {
        posten.set(post.id, { ...post, interactie: eerder.interactie });
        continue;
      }
      try {
        const { likers, totaal } = await xLikingUsers(accountId, post.id, 20);
        if (likers.length) posten.set(post.id, { ...post, interactie: { soort: "like", likers, totaal } });
      } catch {
        if (eerder?.interactie?.soort === "like") posten.set(post.id, { ...post, interactie: eerder.interactie });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, kandidaten.length) }, werk));
  return posten;
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const params = new URL(request.url).searchParams;
  const cursor = params.get("cursor")?.trim() || null;
  const force = params.get("force") === "1";
  if (cursor && cursor.length > MAX_CURSOR) return Response.json({ error: "Ongeldige paginering." }, { status: 400 });

  try {
    const account = await resolveerXAccount();
    const cache = await leesXRepliesFeedCache(user.id);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (!cursor && !force && geldig && nu - geldig.fetchedAt < TTL_MS) {
      const posts = await verrijkXVideos(geldig.posts);
      if (posts !== geldig.posts) await schrijfXRepliesFeedCache(user.id, { ...geldig, posts });
      return Response.json({
        posts, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!cursor && force && geldig && nu - geldig.fetchedAt < FORCE_MIN_MS) {
      const posts = await verrijkXVideos(geldig.posts);
      if (posts !== geldig.posts) await schrijfXRepliesFeedCache(user.id, { ...geldig, posts });
      return Response.json({
        posts, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true, throttled: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    try {
      if (!cursor) {
        const bron = await haalBronnen(account.id, { replies: null, mentions: null }, true);
        const verrijkt = await verrijkXRetweets(bron.posts);
        const bestaand = new Map((geldig?.posts ?? []).map(post => [post.id, post]));
        const likes = await haalLikes(account.id, bestaand);
        const posts = voegXPostsSamen(geldig?.posts ?? [], [...verrijkt, ...likes.values()]).slice(0, MAX_POSTS);
        await schrijfXRepliesFeedCache(user.id, {
          accountId: account.id, posts, nextCursor: bron.nextCursor, fetchedAt: nu,
        });
        return Response.json({ posts, nextCursor: bron.nextCursor, fetchedAt: nu, cached: false }, { headers: { "Cache-Control": "private, no-store" } });
      }
      const bron = await haalBronnen(account.id, decodeerCursor(cursor), false);
      const verrijkt = await verrijkXRetweets(bron.posts);
      const posts = voegXPostsSamen(geldig?.posts ?? [], verrijkt).slice(0, MAX_POSTS);
      const nieuwe = {
        accountId: account.id, posts,
        nextCursor: bron.nextCursor,
        fetchedAt: geldig?.fetchedAt ?? nu,
      };
      await schrijfXRepliesFeedCache(user.id, nieuwe);
      return Response.json({
        posts, nextCursor: nieuwe.nextCursor, fetchedAt: nieuwe.fetchedAt, cached: false,
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (fout) {
      if (!cursor && geldig && geldig.posts.length > 0) {
        const { body } = xFoutAntwoord(fout);
        const posts = await verrijkXVideos(geldig.posts);
        if (posts !== geldig.posts) await schrijfXRepliesFeedCache(user.id, { ...geldig, posts });
        return Response.json({
          posts, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt,
          cached: true, stale: true, warning: body,
        }, { headers: { "Cache-Control": "private, no-store" } });
      }
      throw fout;
    }
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
