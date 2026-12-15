import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { bewaarXBookmark, leesXBookmarks, verwijderXBookmark } from "@/lib/x/store";
import { normaliseerXPost } from "@/lib/x/types";
import { xPostSchema, xTweetId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

const bookmarksOn = () => Response.json({ error: "Bookmarks-opslag is niet beschikbaar." }, { status: 503 });

export async function GET() {
  const user = await sessionUser();
  if (!user) return unauthorized();
  try {
    const items = await leesXBookmarks(user.id);
    return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return bookmarksOn();
  }
}

export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = z.object({ tweet: xPostSchema }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige tweet." }, { status: 400 });
  const tweet = normaliseerXPost(parsed.data.tweet);
  if (!tweet) return Response.json({ error: "Ongeldige tweet." }, { status: 400 });
  const resultaat = await bewaarXBookmark(user.id, tweet).catch(() => ({ ok: false as const }));
  if (!resultaat.ok) return bookmarksOn();
  return Response.json({ ok: true, bookmark: resultaat.bookmark }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  const parsed = z.object({ id: xTweetId }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldige tweet-id." }, { status: 400 });
  const ok = await verwijderXBookmark(user.id, parsed.data.id).catch(() => false);
  if (!ok) return bookmarksOn();
  return Response.json({ ok: true });
}
