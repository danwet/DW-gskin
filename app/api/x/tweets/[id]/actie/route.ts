import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, SocialitError, xFoutAntwoord, xLike, xRepost, xUndoRepost, xUnlike,
} from "@/lib/x/socialit";
import { xTweetId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  actie: z.enum(["like", "unlike", "repost", "unrepost"]),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{8,128}$/).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const { id } = await context.params;
  const tweet = xTweetId.safeParse(id);
  if (!tweet.success) return Response.json({ error: "Ongeldige tweet-id." }, { status: 400 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige actie." }, { status: 400 });
  try {
    const account = await resolveerXAccount();
    const { actie, idempotencyKey } = parsed.data;
    if (actie === "like") await xLike(account.id, tweet.data, idempotencyKey);
    else if (actie === "unlike") await xUnlike(account.id, tweet.data, idempotencyKey);
    else if (actie === "repost") await xRepost(account.id, tweet.data, idempotencyKey);
    else await xUndoRepost(account.id, tweet.data, idempotencyKey);
    return Response.json({ ok: true, actie }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (fout) {
    if ((parsed.data.actie === "like" || parsed.data.actie === "unlike") && fout instanceof SocialitError &&
        (/enterprise/i.test(fout.message) || (fout.status === 403 && fout.missingScopes.length === 0) || fout.code === "feature_unavailable")) {
      return Response.json({
        error: "Liken en unliken zijn op X alleen beschikbaar met X API Enterprise-toegang.",
        code: "likes_unavailable",
      }, { status: 403 });
    }
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
