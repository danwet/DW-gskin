import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, verrijkXQuotes, X_REACTIES_TTL_MS, xFoutAntwoord, xReacties,
} from "@/lib/x/socialit";
import { leesXReplyCache, schrijfXReplyCache } from "@/lib/x/store";
import { voegXPostsSamen } from "@/lib/x/types";
import { xTweetId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const { id } = await context.params;
  const parsed = xTweetId.safeParse(id);
  if (!parsed.success) return Response.json({ error: "Ongeldige tweet-id." }, { status: 400 });
  const cursor = new URL(request.url).searchParams.get("cursor")?.trim() || null;
  if (cursor && cursor.length > 2000) return Response.json({ error: "Ongeldige paginering." }, { status: 400 });
  const tweetId = parsed.data;
  try {
    const account = await resolveerXAccount();
    const cache = await leesXReplyCache(user.id, tweetId);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (!cursor && geldig && nu - geldig.fetchedAt < X_REACTIES_TTL_MS) {
      return Response.json({
        tweetId, replies: geldig.replies, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const pagina = await xReacties(account.id, tweetId, cursor, 20);
    const verrijkt = await verrijkXQuotes(account.id, pagina.replies, 4);
    const replies = voegXPostsSamen(geldig?.replies ?? [], verrijkt);
    const nieuwe = {
      accountId: account.id, tweetId, replies,
      nextCursor: pagina.nextCursor ?? null,
      fetchedAt: nu,
    };
    await schrijfXReplyCache(user.id, nieuwe);
    return Response.json({
      tweetId, replies, nextCursor: nieuwe.nextCursor, fetchedAt: nu, cached: false,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
