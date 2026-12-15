import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xGesprekken, xFoutAntwoord,
} from "@/lib/x/socialit";
import { leesXDMLijstCache, schrijfXDMLijstCache } from "@/lib/x/store";
import { voegXGesprekkenSamen } from "@/lib/x/types";

export const dynamic = "force-dynamic";

// DM-lijst: dezelfde verversingsregel als replies (15 minuten of handmatig),
// met een lage paginagrootte omdat DM-lezen duurder is per gesprek.
const TTL_MS = 15 * 60_000;
const FORCE_MIN_MS = 12_000;
const MAX_CURSOR = 2000;
const LIMIET = 5;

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
    const selfId = account.externalId ?? null;
    const cache = await leesXDMLijstCache(user.id);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (!cursor && !force && geldig && nu - geldig.fetchedAt < TTL_MS) {
      return Response.json({
        gesprekken: geldig.gesprekken, selfId, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!cursor && force && geldig && nu - geldig.fetchedAt < FORCE_MIN_MS) {
      return Response.json({
        gesprekken: geldig.gesprekken, selfId, nextCursor: geldig.nextCursor, fetchedAt: geldig.fetchedAt,
        cached: true, throttled: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    try {
      if (!cursor) {
        const pagina = await xGesprekken(account.id, null, LIMIET);
        const samengevoegd = voegXGesprekkenSamen(geldig?.gesprekken ?? [], pagina.gesprekken);
        const gesprekken = samengevoegd.slice(0, 60);
        const nextCursor = geldig && (geldig.nextCursor !== null || geldig.gesprekken.length > pagina.gesprekken.length)
          ? geldig.nextCursor
          : pagina.nextCursor;
        await schrijfXDMLijstCache(user.id, { accountId: account.id, gesprekken, nextCursor, fetchedAt: nu });
        return Response.json({ gesprekken, selfId, nextCursor, fetchedAt: nu, cached: false }, { headers: { "Cache-Control": "private, no-store" } });
      }
      const pagina = await xGesprekken(account.id, cursor, LIMIET);
      const samengevoegd = voegXGesprekkenSamen(geldig?.gesprekken ?? [], pagina.gesprekken);
      const gesprekken = samengevoegd.slice(0, 60);
      const nieuwe = {
        accountId: account.id, gesprekken,
        nextCursor: pagina.nextCursor ?? null,
        fetchedAt: geldig?.fetchedAt ?? nu,
      };
      await schrijfXDMLijstCache(user.id, nieuwe);
      return Response.json({
        gesprekken, selfId, nextCursor: nieuwe.nextCursor, fetchedAt: nieuwe.fetchedAt, cached: false,
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (fout) {
      if (!cursor && geldig && geldig.gesprekken.length > 0) {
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
