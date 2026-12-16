import { sessionUser } from "@/lib/api-auth";
import { refreshGoogleAccessToken } from "@/lib/google-token";
import { getGmailRefreshToken } from "@/lib/gmail/connection";
import { fetchGmailMessage } from "@/lib/gmail/fetch";
import { sanitizeEmailHtml } from "@/lib/gmail/html";
import { GEEN_HTML, saveMessages, storedMessageHtml, storedMessageText } from "@/lib/gmail/store";

export const dynamic = "force-dynamic";

/**
 * Berichten van vóór de tekstopslag staan niet in de database. In plaats van
 * "geen inhoud" te tonen halen we ze dan één keer bij Gmail op en bewaren we
 * ze, zodat het de volgende keer meteen gaat.
 */
const MISLUKT = new Map<string, number>();
const MISLUKT_MS = 10 * 60_000;

async function haalUitGmail(userId: string, id: string): Promise<{ tekst: string; html: string } | null> {
  // Berichten die de agent uit Gmail heeft gehaald komen nooit meer terug; die
  // hoeven we niet bij elke opening opnieuw te proberen.
  const eerder = MISLUKT.get(id);
  if (eerder && Date.now() - eerder < MISLUKT_MS) return null;
  try {
    const refreshToken = await getGmailRefreshToken(userId);
    if (!refreshToken) return null;
    const token = await refreshGoogleAccessToken(refreshToken);
    if (!token) return null;
    const bericht = await Promise.race([
      fetchGmailMessage(token.access_token, id),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
    if (!bericht) {
      MISLUKT.set(id, Date.now());
      return null;
    }
    await saveMessages(userId, [bericht]).catch(() => undefined);
    return { tekst: (bericht.body ?? "").trim(), html: bericht.bodyHtml ?? "" };
  } catch {
    MISLUKT.set(id, Date.now());
    return null;
  }
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return new Response("Niet ingelogd", { status: 401 });

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id) return new Response("Onbekend bericht", { status: 400 });

  // De kaart bewaart zelf geen tekst meer, dus de tekstversie komt van hier.
  if (new URL(request.url).searchParams.get("tekst") === "1") {
    let tekst = await storedMessageText(user.id, id);
    if (!tekst) tekst = (await haalUitGmail(user.id, id))?.tekst ?? null;
    if (!tekst) return new Response("Geen inhoud", { status: 404 });
    return new Response(tekst, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  let html = await storedMessageHtml(user.id, id);
  // Al gecontroleerd en er is geen HTML (plaintext): niet opnieuw bij Gmail halen.
  if (html === GEEN_HTML) return new Response("Geen inhoud", { status: 404 });
  if (!html) html = (await haalUitGmail(user.id, id))?.html ?? null;
  if (!html || html === GEEN_HTML) return new Response("Geen inhoud", { status: 404 });

  const cleaned = sanitizeEmailHtml(html);
  return new Response(cleaned, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      // Only images may be fetched from anywhere; no scripts at all.
      "Content-Security-Policy":
        "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; font-src * data:;",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
