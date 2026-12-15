import { sessionUser, unauthorized } from "@/lib/api-auth";
import { resolveerXAccount, verrijkXQuotes, xTweet, xFoutAntwoord } from "@/lib/x/socialit";
import { verrijkXRetweets } from "@/lib/x/tweet-result";
import { xTweetId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const { id } = await context.params;
  const parsed = xTweetId.safeParse(id);
  if (!parsed.success) return Response.json({ error: "Ongeldige tweet-id." }, { status: 400 });
  try {
    const account = await resolveerXAccount();
    const ruw = await xTweet(account.id, parsed.data);
    const [metRetweet] = await verrijkXRetweets([ruw]);
    const [tweet] = await verrijkXQuotes(account.id, [metRetweet], 2);
    return Response.json({ tweet }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
