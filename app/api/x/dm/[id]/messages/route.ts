import { z } from "zod/v4";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import {
  resolveerXAccount, socialitConfigured, xStuurDm, xFoutAntwoord,
} from "@/lib/x/socialit";
import {
  leesXDMLijstCache, leesXDMItemCache, schrijfXDMLijstCache, schrijfXDMItemCache,
} from "@/lib/x/store";
import { xGesprekId } from "@/lib/x/schema";

export const dynamic = "force-dynamic";

const invoer = z.object({
  text: z.string().max(10_000).optional(),
  media: z.string().max(4_000_000).optional(),
  idempotencyKey: z.string().min(8).max(255).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();
  if (!socialitConfigured()) {
    return Response.json({ error: "Socialit is nog niet geconfigureerd. Zet SOCIALIT_API_KEY op de server.", code: "not_configured" }, { status: 503 });
  }
  const { id } = await context.params;
  const parsedId = xGesprekId.safeParse(id);
  if (!parsedId.success) return Response.json({ error: "Ongeldig DM-gesprek." }, { status: 400 });
  const parsed = invoer.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ongeldig bericht." }, { status: 400 });
  const tekst = (parsed.data.text ?? "").trim();
  const media = parsed.data.media?.trim() || null;
  if (!tekst && !media) return Response.json({ error: "Schrijf een bericht of voeg media toe." }, { status: 400 });
  if (media && !/^(?:data:(?:image|video)\/[A-Za-z0-9.+-]+;base64,|https:\/\/)/i.test(media)) {
    return Response.json({ error: "Ongeldige media-bijlage." }, { status: 400 });
  }
  const gesprekId = parsedId.data;

  try {
    const account = await resolveerXAccount();
    const bericht = await xStuurDm(account.id, gesprekId, tekst, media, parsed.data.idempotencyKey);
    const laatste = bericht.text || (bericht.attachments.length ? "Bijlage" : "");
    try {
      const item = await leesXDMItemCache(user.id, gesprekId);
      if (item?.accountId === account.id) {
        const bestaat = item.gesprek.messages.some(m => m.id === bericht.id);
        const messages = bestaat ? item.gesprek.messages : [...item.gesprek.messages, bericht];
        await schrijfXDMItemCache(user.id, {
          accountId: account.id,
          gesprek: {
            ...item.gesprek,
            messages,
            lastMessage: laatste || item.gesprek.lastMessage,
            lastSenderId: bericht.senderId || account.externalId,
            updatedAt: bericht.sentAt || new Date().toISOString(),
            messageCount: Math.max(messages.length, item.gesprek.messageCount + (bestaat ? 0 : 1)),
            unreadCount: 0,
          },
          fetchedAt: Date.now(),
        });
      }
      const lijst = await leesXDMLijstCache(user.id);
      if (lijst?.accountId === account.id) {
        const gesprekken = lijst.gesprekken.map(gesprek => gesprek.id === gesprekId
          ? {
              ...gesprek,
              lastMessage: laatste || gesprek.lastMessage,
              lastSenderId: bericht.senderId || account.externalId,
              updatedAt: bericht.sentAt || new Date().toISOString(),
              messageCount: gesprek.messageCount + 1,
              unreadCount: 0,
            }
          : gesprek);
        await schrijfXDMLijstCache(user.id, {
          accountId: account.id, gesprekken, nextCursor: lijst.nextCursor, fetchedAt: lijst.fetchedAt,
        });
      }
    } catch {}
    return Response.json({ bericht }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (fout) {
    const { status, body } = xFoutAntwoord(fout);
    return Response.json(body, { status });
  }
}
