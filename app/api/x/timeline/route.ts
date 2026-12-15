import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xFollowingTimeline, xFoutAntwoord,
} from "@/lib/x/socialit";
import { leesXTimelineCache, schrijfXTimelineCache } from "@/lib/x/store";
import { verrijkXRetweets, verrijkXVideos } from "@/lib/x/tweet-result";
import { voegXPostsSamen } from "@/lib/x/types";

export const dynamic = "force-dynamic";

const FORCE_MIN_MS = 12_000;
const MAX_CURSOR = 2000;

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
    const cache = await leesXTimelineCache(user.id);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (!cursor && !force && geldig) {
      const posts = await verrijkXVideos(geldig.posts);
      if (posts !== geldig.posts) await schrijfXTimelineCache(user.id, { ...geldig, posts });
      return Response.json({
        posts, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!cursor && force && geldig && nu - geldig.fetchedAt < FORCE_MIN_MS) {
      const posts = await verrijkXVideos(geldig.posts);
      if (posts !== geldig.posts) await schrijfXTimelineCache(user.id, { ...geldig, posts });
      return Response.json({
        posts, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true, throttled: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    try {
      if (!cursor) {
        const pagina = await xFollowingTimeline(account.id, null, 10);
        const metRetweets = await verrijkXRetweets(pagina.posts);
        const samengevoegd = voegXPostsSamen(geldig?.posts ?? [], metRetweets);
        const posts = samengevoegd.slice(0, 400);
        const nextCursor = geldig && (geldig.nextCursor !== null || geldig.posts.length > pagina.posts.length)
          ? geldig.nextCursor
          : pagina.nextCursor;
        const nieuwe = { accountId: account.id, posts, nextCursor, fetchedAt: nu };
        await schrijfXTimelineCache(user.id, nieuwe);
        return Response.json({ posts, nextCursor, fetchedAt: nu, cached: false }, { headers: { "Cache-Control": "private, no-store" } });
      }
      const pagina = await xFollowingTimeline(account.id, cursor, 10);
      const metRetweets = await verrijkXRetweets(pagina.posts);
      const samengevoegd = voegXPostsSamen(geldig?.posts ?? [], metRetweets);
      const posts = samengevoegd.slice(0, 400);
      const nieuwe = { accountId: account.id, posts, nextCursor: pagina.nextCursor ?? null, fetchedAt: geldig?.fetchedAt ?? nu };
      await schrijfXTimelineCache(user.id, nieuwe);
      return Response.json({
        posts, nextCursor: nieuwe.nextCursor, fetchedAt: nieuwe.fetchedAt, cached: false,
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (fout) {
      if (!cursor && geldig && geldig.posts.length > 0) {
        const { body } = xFoutAntwoord(fout);
        const posts = await verrijkXVideos(geldig.posts);
        if (posts !== geldig.posts) await schrijfXTimelineCache(user.id, { ...geldig, posts });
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
