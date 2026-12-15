import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xGesprek, xFoutAntwoord,
} from "@/lib/x/socialit";
import { leesXDMItemCache, schrijfXDMItemCache } from "@/lib/x/store";
import { xGesprekId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

const TTL_MS = 15 * 60_000;
const FORCE_MIN_MS = 12_000;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const { id } = await context.params;
  const parsed = xGesprekId.safeParse(id);
  if (!parsed.success) return Response.json({ error: "Ongeldig DM-gesprek." }, { status: 400 });
  const force = new URL(request.url).searchParams.get("force") === "1";
  const gesprekId = parsed.data;

  try {
    const account = await resolveerXAccount();
    const selfId = account.externalId ?? null;
    const cache = await leesXDMItemCache(user.id, gesprekId);
    const geldig = cache && cache.accountId === account.id ? cache : null;
    const nu = Date.now();
    if (geldig && !force && nu - geldig.fetchedAt < TTL_MS) {
      return Response.json({
        gesprek: geldig.gesprek, selfId, fetchedAt: geldig.fetchedAt, cached: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (geldig && force && nu - geldig.fetchedAt < FORCE_MIN_MS) {
      return Response.json({
        gesprek: geldig.gesprek, selfId, fetchedAt: geldig.fetchedAt, cached: true, throttled: true,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    try {
      const gesprek = await xGesprek(account.id, gesprekId);
      await schrijfXDMItemCache(user.id, { accountId: account.id, gesprek, fetchedAt: nu });
      return Response.json({ gesprek, selfId, fetchedAt: nu, cached: false }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (fout) {
      if (geldig) {
        const { body } = xFoutAntwoord(fout);
        return Response.json({
          gesprek: geldig.gesprek, selfId, fetchedAt: geldig.fetchedAt, cached: true, stale: true, warning: body,
        }, { headers: { "Cache-Control": "private, no-store" } });
      }
      throw fout;
    }
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
