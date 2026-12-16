import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xChatGesprekkenAlles, xLegacyGesprekkenAlles, xFoutAntwoord,
} from "@/lib/x/socialit";
import { leesXDMLijstCache, schrijfXDMLijstCache, MAX_DM_CACHE } from "@/lib/x/store";
import { voegXGesprekkenSamen } from "@/lib/x/types";

export const dynamic = "force-dynamic";

// DM-lijst: dezelfde verversingsregel als replies (15 minuten of handmatig).
// X Chat-gesprekken (inclusief groepen) én legacy-DM's worden over alle
// pagina's opgehaald; de API pagineert met next_cursor.
const TTL_MS = 15 * 60_000;
const FORCE_MIN_MS = 12_000;

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const force = new URL(request.url).searchParams.get("force") === "1";

  try {
    const account = await resolveerXAccount();
    const selfId = account.externalId ?? null;
    const cache = await leesXDMLijstCache(user.id);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (!force && geldig && nu - geldig.fetchedAt < TTL_MS) {
      return Response.json({
        gesprekken: geldig.gesprekken, selfId, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (force && geldig && nu - geldig.fetchedAt < FORCE_MIN_MS) {
      return Response.json({
        gesprekken: geldig.gesprekken, selfId, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt,
        cached: true, throttled: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    try {
      const [chatResultaat, legacyResultaat] = await Promise.all([
        xChatGesprekkenAlles(account.id).then(gesprekken => ({ ok: true as const, gesprekken }))
          .catch(fout => ({ ok: false as const, fout })),
        xLegacyGesprekkenAlles(account.id).then(gesprekken => ({ ok: true as const, gesprekken }))
          .catch(fout => ({ ok: false as const, fout })),
      ]);
      if (!chatResultaat.ok && !legacyResultaat.ok) throw chatResultaat.fout;
      const gesprekken = voegXGesprekkenSamen(
        chatResultaat.ok ? chatResultaat.gesprekken : [],
        legacyResultaat.ok ? legacyResultaat.gesprekken : [],
      ).slice(0, MAX_DM_CACHE);
      await schrijfXDMLijstCache(user.id, { accountId: account.id, gesprekken, nextCursor: null, fetchedAt: nu });
      return Response.json({
        gesprekken, selfId, nextCursor: null, fetchedAt: nu, cached: false,
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (fout) {
      if (geldig && geldig.gesprekken.length > 0) {
        const { body } = xFoutAntwoord(fout);
        return Response.json({
          gesprekken: geldig.gesprekken, selfId, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt,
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
