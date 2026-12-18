import { sessionUser, unauthorized } from "@/lib/api-auth";
import { readAssessments, upsertAssessments } from "@/lib/agent/store";
import type { MailAssessment } from "@/lib/agent/types";
import { invoiceDetails } from "@/lib/scan/invoice-details";
import { isValidCalendarDate } from "@/lib/scan/validate";
import { magItemZien } from "@/lib/eigenaar";

export const dynamic = "force-dynamic";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function bedrag(value: unknown): number | null {
  const getal = typeof value === "number" ? value : Number(str(value).replace(",", "."));
  return Number.isFinite(getal) && getal > 0 ? Math.round(getal * 100) / 100 : null;
}

function regels(value: unknown) {
  return Array.isArray(value) ? value.flatMap(regel => {
    if (!regel || typeof regel !== "object") return [];
    const r = regel as { description?: unknown; amount?: unknown };
    const omschrijving = str(r.description);
    if (!omschrijving) return [];
    const amount = bedrag(r.amount);
    return [{ description: omschrijving.slice(0, 240), ...(amount != null ? { amount } : {}) }];
  }).slice(0, 100) : [];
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
  if (!scanId || !storedName) return Response.json({ error: "Scan ontbreekt." }, { status: 400 });
  const bestaand = (await readAssessments()).filter((entry) => entry.scanFilePath === storedName);
  if (bestaand.some((entry) => !magItemZien(entry, user))) {
    return Response.json({ error: "Scan niet gevonden." }, { status: 404 });
  }
  const datum = str(body.datum);
  if (!isValidCalendarDate(datum)) return Response.json({ error: "Vul een geldige datum in." }, { status: 400 });
  const totaal = bedrag(body.totaal);
  if (totaal == null) return Response.json({ error: "Vul een geldig totaalbedrag in." }, { status: 400 });
  const bedrijfsnaam = str(body.bedrijfsnaam) || "Bonnetje";
  const bonnummer = str(body.bonnummer);
  const currency = str(body.valuta).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "EUR";
  const lines = regels(body.lines);
  const vat = bedrag(body.btw);
  const adres = str(body.adres).slice(0, 240);
  const woonplaats = str(body.woonplaats).slice(0, 120);
  const telefoon = str(body.telefoon).slice(0, 80);
  const pasnummer = str(body.pasnummer).slice(0, 40);
  const betaalmethode = str(body.betaalmethode).slice(0, 80);
  const nu = new Date().toISOString();
  const assessment: MailAssessment = {
    conversationId: `bonnetje-${scanId}`,
    subject: bonnummer ? `Bonnetje ${bonnummer}` : bedrijfsnaam,
    from: bedrijfsnaam,
    fromEmail: "",
    classification: "info",
    nextAction: "Declareren",
    priorityReason: "Te declareren bonnetje",
    invoice: {
      ...invoiceDetails({ lines, vat: vat ?? undefined }),
      supplier: bedrijfsnaam,
      invoiceNumber: bonnummer,
      invoiceDate: datum,
      dueDate: datum,
      amount: totaal,
      currency,
      paymentStatus: "paid_confirmed",
      paymentAdvice: "Bonnetje — al betaald.",
      unreadAttachment: "",
    },
    preparedAction: "Bonnetje opgeslagen",
    sourceMessageId: `bonnetje-${scanId}`,
    receivedAt: nu,
    updatedAt: nu,
    handledByUser: true,
    handledAt: nu,
    paidAt: nu,
    source: "scan",
    ownerId: user.id,
    scanFileName: str(body.fileName) || storedName,
    scanFilePath: storedName,
    scanMime: str(body.mime),
    declaration: "pending",
    bonnetje: { bedrijfsnaam, adres, woonplaats, telefoon, datum, bonnummer, pasnummer, betaalmethode, lines, totaal, valuta: currency, btw: vat },
  };
  try {
    const [opgeslagen] = await upsertAssessments([assessment]);
    return Response.json({ ok: true, item: opgeslagen });
  } catch {
    return Response.json({ error: "Bonnetje opslaan mislukt." }, { status: 503 });
  }
}
