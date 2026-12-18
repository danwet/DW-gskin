import { invoiceDetails } from "@/lib/scan/invoice-details";
import { sessionUser, unauthorized } from "@/lib/api-auth";
import { attachScanToAssessment, findInvoiceDuplicate, readAssessment, readAssessments, upsertAssessments } from "@/lib/agent/store";
import type { MailAssessment } from "@/lib/agent/types";
import { isValidCalendarDate } from "@/lib/scan/validate";
import { magItemZien } from "@/lib/eigenaar";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatAmount(amount: number, currency: string): string {
  const upper = currency.toUpperCase();
  const symbol = upper === "USD" ? "$" : upper === "GBP" ? "£" : "€";
  return `${symbol}${amount % 1 === 0 ? amount : amount.toFixed(2)}`;
}

export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Ongeldige aanvraag." }, { status: 400 });
  }

  const scanId = str(body.scanId);
  const storedName = str(body.storedName);
  const fileName = str(body.fileName);
  const mime = str(body.mime);
  const attachTo = str(body.attachToConversationId);
  const confirmDuplicate = body.confirmDuplicate === true;

  const supplier = str(body.supplier);
  const invoiceNumber = str(body.invoiceNumber);
  const dueDate = str(body.dueDate);
  const overtreding = str(body.overtreding);
  const korteOvertreding = str(body.korteOvertreding);
  const kenteken = str(body.kenteken).toUpperCase();
  // Het CJIB int boetes, geen facturen; een bekeuring heet hier ook zo.
  const isBoete = Boolean(overtreding || kenteken) || /justitieel incasso|\bcjib\b/i.test(supplier);
  // Wat de gebruiker op de kaart wil lezen: kenteken en waarvoor de boete is,
  // niet het nummer van het CJIB.
  const boeteTitel = [kenteken, korteOvertreding || overtreding].filter(Boolean).join(", ");

  if (!isValidCalendarDate(dueDate)) {
    return Response.json({ error: "Een geldige uiterste betaaldatum is verplicht." }, { status: 400 });
  }

  // Attach the scan to an existing invoice van dezelfde gebruiker.
  if (attachTo) {
    const existing = await readAssessment(attachTo);
    if (!existing || !magItemZien(existing, user)) {
      return Response.json({ error: "Bestaande factuur niet gevonden." }, { status: 404 });
    }
    const updated = await attachScanToAssessment(attachTo, { scanFileName: fileName, scanFilePath: storedName, scanMime: mime, ownerId: user.id });
    return Response.json({ ok: true, item: updated, attached: true });
  }

  // Prevent duplicates unless the user explicitly confirms a second copy.
  if (!confirmDuplicate) {
    const duplicate = await findInvoiceDuplicate(supplier, invoiceNumber);
    if (duplicate && magItemZien(duplicate, user)) {
      return Response.json({ ok: false, duplicate: true, existing: duplicate }, { status: 409 });
    }
  }

  if (storedName) {
    const bestaand = (await readAssessments()).filter((entry) => entry.scanFilePath === storedName);
    if (bestaand.some((entry) => !magItemZien(entry, user))) {
      return Response.json({ error: "Scan niet gevonden." }, { status: 404 });
    }
  }

  if (!scanId) {
    return Response.json({ error: "scanId ontbreekt." }, { status: 400 });
  }

  const amountRaw = typeof body.amount === "number" && Number.isFinite(body.amount) && body.amount > 0
    ? Math.round(body.amount * 100) / 100
    : null;
  const currency = str(body.currency) || (amountRaw != null ? "EUR" : "");
  const paid = body.paid === true;
  const senderSays = str(body.senderSays);
  const now = new Date().toISOString();

  const assessment: MailAssessment = {
    conversationId: `scan-${scanId}`,
    subject: isBoete
      ? `Bekeuring${boeteTitel ? ` ${boeteTitel}` : ""}`
      : invoiceNumber
        ? `Factuur ${invoiceNumber}`
        : supplier || "Papieren factuur",
    from: supplier || "Papieren factuur",
    fromEmail: "",
    classification: "action_needed",
    // Boven de actie staat al dat het om een bekeuring gaat; daar hoeft het
    // woord niet nog eens in. Met een bedrag is "Betaal € 213" genoeg; het
    // woord "factuur" voegt op de kaart niets toe.
    nextAction: paid
      ? "Geen actie nodig — betaald"
      : amountRaw != null
        ? `Betaal ${formatAmount(amountRaw, currency)}`
        : isBoete
          ? "Betaal"
          : "Betaal factuur",
    priorityReason: paid ? "Betaald" : isBoete ? "Openstaande bekeuring" : "Onbetaalde factuur",
    deadline: dueDate,
    consequence: senderSays ? { senderSays } : undefined,
    impact: paid ? undefined : senderSays ? "Incassokosten" : "Aanmaning volgt",
    invoice: {
      ...invoiceDetails({lines:body.lines, vat:body.vat}),
      supplier,
      invoiceNumber,
      invoiceDate: isValidCalendarDate(str(body.invoiceDate)) ? str(body.invoiceDate) : undefined,
      amount: amountRaw ?? undefined,
      currency,
      iban: str(body.iban),
      dueDate,
      reference: str(body.reference),
      overtreding: overtreding || undefined,
      korteOvertreding: korteOvertreding || undefined,
      kenteken: kenteken || undefined,
      paymentStatus: paid ? "paid_confirmed" : "unknown",
      paymentAdvice: paid ? "Handmatig als betaald gemarkeerd." : "Papieren factuur — controleer of deze al betaald is.",
      unreadAttachment: "",
    },
    preparedAction: "Scan opgeslagen",
    sourceMessageId: `scan-${scanId}`,
    receivedAt: now,
    updatedAt: now,
    handledByUser: paid,
    handledAt: paid ? now : undefined,
    paidAt: paid ? now : undefined,
    source: "scan",
    ownerId: user.id,
    scanFileName: fileName || storedName,
    scanFilePath: storedName,
    scanMime: mime,
  };

  const [saved] = await upsertAssessments([assessment]);
  return Response.json({ ok: true, item: saved });
}
