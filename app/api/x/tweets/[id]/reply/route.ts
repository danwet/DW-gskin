import { randomUUID } from "node:crypto";
import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { X_MAX_TEKST, xTekstLengte } from "@/lib/x/tekst";
import { resolveerXAccount, socialitConfigured, xFoutAntwoord, xPlaatsReactie } from "@/lib/x/socialit";
import { leesXReplyCache, schrijfXReplyCache } from "@/lib/x/store";
import { voegXPostsSamen } from "@/lib/x/types";
import { xTweetId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  text: z.string(),
  replyToId: xTweetId.optional(),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{8,128}$/).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const { id } = await context.params;
  const root = xTweetId.safeParse(id);
  if (!root.success) return Response.json({ error: "Ongeldige tweet-id." }, { status: 400 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige reactie." }, { status: 400 });
  const tekst = parsed.data.text.trim();
  if (!tekst) return Response.json({ error: "Schrijf eerst een reactie." }, { status: 422 });
  if (xTekstLengte(tekst) > X_MAX_TEKST) {
    return Response.json({ error: `Een reactie mag maximaal ${X_MAX_TEKST} tekens zijn.` }, { status: 422 });
  }
  const replyTo = parsed.data.replyToId ?? root.data;
  try {
    const account = await resolveerXAccount();
    const idempotencyKey = parsed.data.idempotencyKey ?? randomUUID();
    const reply = await xPlaatsReactie(account.id, replyTo, tekst, idempotencyKey);
    const cache = await leesXReplyCache(user.id, root.data);
    if (cache && cache.accountId === account.id) {
      await schrijfXReplyCache(user.id, {
        ...cache,
        replies: voegXPostsSamen(cache.replies, [reply]),
        fetchedAt: Date.now(),
      });
    }
    return Response.json({ reply }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
