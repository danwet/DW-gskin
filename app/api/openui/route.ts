import { sessionUser, unauthorized } from "@/lib/api-auth";
import { readAssessments } from "@/lib/agent/store";
import { storedMessageText } from "@/lib/gmail/store";
import { generateOpenuiLang } from "@/lib/openui/generate";
import type { MailAssessment } from "@/lib/agent/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side cache: de modeluitvoer hangt alleen af van de systeemprompt
 * (vast) en van `gegevensTekst`. Is die ongewijzigd, dan hoeven we OpenRouter
 * niet opnieuw aan te roepen. In-memory is genoeg voor de dev-server; op
 * serverless zou dit naar een persistente store moeten.
 */
const openuiCache = new Map<string, { invoer: string; lang: string }>();
const OPENUI_CACHE_MAX = 200;

/** Korte, vaste weergave van een datum als YYYY-MM-DD of "onbekend". */
function datum(waarde: string | null | undefined): string | null {
  if (!waarde) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(waarde) ? waarde : waarde;
}

function gegevensTekst(item: MailAssessment, brontekst: string | null): string {
  const regels: string[] = [];
  regels.push(`Afzender: ${item.from || "(onbekend)"}`);
  regels.push(`Onderwerp: ${item.subject || item.shortSubject || "(onbekend)"}`);
  regels.push(`Soort: ${item.classification || "(onbekend)"}${item.category ? ` / ${item.category}` : ""}`);
  if (item.nextAction) regels.push(`Openstaande actie: ${item.nextAction}`);
  const deadline = datum(item.deadline);
  regels.push(`Deadline: ${deadline ?? "geen harde deadline"}`);
  if (item.consequence?.senderSays) regels.push(`Wat de afzender zegt dat er gebeurt: ${item.consequence.senderSays}`);
  if (item.consequence?.possible) regels.push(`Mogelijk gevolg: ${item.consequence.possible}`);
  if (item.impact) regels.push(`Impact: ${item.impact}`);

  if (item.invoice) {
    const inv = item.invoice;
    regels.push(`Factuur leverancier: ${inv.supplier || item.from || "(onbekend)"}`);
    if (inv.amount != null) {
      regels.push(`Factuur bedrag: ${inv.currency || "EUR"} ${inv.amount}`);
    }
    if (inv.invoiceNumber) regels.push(`Factuurnummer: ${inv.invoiceNumber}`);
    regels.push(`Factuur vervaldatum: ${datum(inv.dueDate) ?? "onbekend"}`);
  }
  if (item.source === "scan" && item.scanFileName) regels.push(`Bijlage: ${item.scanFileName}`);

  regels.push(`Status: ${item.handledByUser ? "afgehandeld" : "open"}${item.savedAt ? ", apartgezet" : ""}${item.declaration === "pending" ? ", te declareren" : ""}`);
  const isNieuwsbrief =
    Boolean(item.unsubscribe) || item.classification === "info" || item.classification === "unclassified";
  if (isNieuwsbrief) regels.push("Nieuwsbrief: ja" + (item.unsubscribe ? ", afmelden mogelijk" : ""));
  if (item.draftReply) {
    regels.push(`Concept-antwoord (klaargezet): ${item.draftReply.slice(0, 600)}`);
  }

  if (brontekst) {
    regels.push(`Bronfragment uit de mail (letterlijk te citeren):`);
    regels.push(brontekst.slice(0, 1200));
  }

  return regels.join("\n");
}

export async function GET(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const url = new URL(request.url);
  const conversationId = url.searchParams.get("conversationId")?.trim();
  if (!conversationId) return Response.json({ error: "conversationId ontbreekt" }, { status: 400 });

  const items = await readAssessments();
  const item = items.find((it) => it.conversationId === conversationId);
  if (!item) return Response.json({ error: "Niet gevonden" }, { status: 404 });
  // Gescande facturen hebben een eigenaar; die moet overeenkomen met de sessie.
  if (item.ownerId && item.ownerId !== user.id) {
    return Response.json({ error: "Geen toegang" }, { status: 403 });
  }

  const berichtId = item.counterpartyMessageId ?? item.sourceMessageId;
  const brontekst = berichtId ? await storedMessageText(user.id, berichtId).catch(() => null) : null;
  const invoer = gegevensTekst(item, brontekst);

  const gecached = openuiCache.get(conversationId);
  if (gecached && gecached.invoer === invoer) {
    return Response.json({ lang: gecached.lang });
  }

  try {
    const lang = await generateOpenuiLang(invoer);
    if (lang && lang.trim()) {
      openuiCache.set(conversationId, { invoer, lang });
      if (openuiCache.size > OPENUI_CACHE_MAX) {
        const oudste = openuiCache.keys().next().value;
        if (oudste !== undefined) openuiCache.delete(oudste);
      }
    }
    return Response.json({ lang });
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 502 });
  }
}
