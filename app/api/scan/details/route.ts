import { sessionUser, unauthorized } from "@/lib/api-auth";
import { readAssessments, setInvoiceDetails } from "@/lib/agent/store";
import { extractTextFromBuffer } from "@/lib/scan/extract";
import { leesFactuurFotoMetModel, leesFactuurMetModel } from "@/lib/scan/ai-factuur";
import { invoiceDetails } from "@/lib/scan/invoice-details";
import { readScanFile } from "@/lib/scan/files";
import { leesPersoonlijkeInstructies } from "@/lib/agent/persoonlijke-instructies";
import { magItemZien } from "@/lib/eigenaar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Leest een bestaande scan opnieuw uit om de factuurregels en btw aan te
 * vullen. Oudere scans zijn opgeslagen vóór die velden werden bewaard; zonder
 * deze stap ontbreken de line items bij het beoordelen van de factuur.
 */
export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as { conversationId?: string } | null;
  const conversationId = body?.conversationId?.trim();
  if (!conversationId) return Response.json({ error: "conversationId ontbreekt" }, { status: 400 });

  const item = (await readAssessments()).find((entry) => entry.conversationId === conversationId);
  if (!item) return Response.json({ error: "Niet gevonden" }, { status: 404 });
  if (!magItemZien(item, user)) {
    return Response.json({ error: "Geen toegang" }, { status: 403 });
  }
  if (item.source !== "scan" || !item.scanFilePath || !item.invoice) {
    return Response.json({ error: "Geen scanfactuur." }, { status: 400 });
  }
  if (item.invoice.lines?.length) return Response.json({ item });

  try {
    const { buffer, mime } = await readScanFile(item.scanFilePath);
    let text = "";
    try {
      text = await extractTextFromBuffer(buffer, mime);
    } catch {
      text = "";
    }
    const instructies = await leesPersoonlijkeInstructies(user.id).catch(() => null);
    const vanModel =
      (await leesFactuurMetModel(text, instructies).catch(() => null)) ??
      (text.length === 0 && mime.startsWith("image/")
        ? await leesFactuurFotoMetModel(buffer, mime, instructies).catch(() => null)
        : null);
    const details = invoiceDetails({ lines: vanModel?.lines, vat: vanModel?.vat });
    if (!details.lines?.length && details.vat == null) {
      return Response.json({ error: "Geen regels gevonden." }, { status: 422 });
    }
    const updated = await setInvoiceDetails(conversationId, details.lines ?? [], details.vat);
    return Response.json({ item: updated });
  } catch {
    return Response.json({ error: "Uitlezen mislukt." }, { status: 503 });
  }
}
