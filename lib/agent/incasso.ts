import type { MailAssessment } from "./types";
import { meldtMislukteBetaling } from "./mail-voorkeur";
import { dedupeInvoices, factuurSleutel } from "./factuur-samenvoegen";
import { invoiceTier } from "./invoice-tier";

type Incassogegevens = {
  datum: string;
  verwerktOp: string;
  ontvangenOp: string;
  leverancier?: string;
  factuurnummer?: string;
  bedrag?: number;
  valuta?: string;
};

/** Registratie voor Verwerkt, met bij een incasso alleen de benodigde factuurgegevens. */
export type VerwijderdeMail = {
  conversationId: string;
  from: string;
  subject: string;
  shortSubject?: string;
  at: string;
  incasso?: Incassogegevens;
};

const MAANDEN = [
  "januari", "februari", "maart", "april", "mei", "juni",
  "juli", "augustus", "september", "oktober", "november", "december",
];

/**
 * Herkent een factuur/afrekening zelf: factuurnummer, factuurdatum, een
 * maandfactuur of een rekening die klaarstaat. Zo'n mail blijft een te betalen
 * factuur, ook als er in staat dat het bedrag automatisch wordt geïncasseerd.
 */
export function isFactuurmail(tekst: string): boolean {
  if (!tekst) return false;
  return new RegExp([
    String.raw`factuurnummer|factuurdatum|notanummer|maandfactuur|maandafrekening|termijnfactuur`,
    String.raw`\bfactuur\b\s*[:#-]?\s*[A-Z0-9][A-Z0-9./-]{2,}`,
    String.raw`\bfactuur\b[^.\n]{0,80}\b(?:staat\s+klaar|is\s+beschikbaar|bijgevoegd|in\s+de\s+bijlage|te\s+betalen|nummer|nr\.?)\b`,
    String.raw`\b(?:je|uw)\s+(?:maand)?rekening\b[^.\n]{0,100}\b(?:bedraagt|is\s+bijgevoegd|toegevoegd|staat\s+klaar)\b`,
  ].join("|"), "i").test(tekst);
}

/**
 * Herkent een automatische incasso: het bedrag wordt vanzelf afgeschreven, dus
 * er valt niets te betalen. Een mislukte of geweigerde incasso telt niet mee.
 */
export function meldtIncasso(tekst: string): boolean {
  if (!tekst) return false;
  const actueel = tekst.slice(0, 3000);
  if (/(?:mislukt|geweigerd|gestorneerd|afgewezen|niet gelukt)/i.test(actueel)) return false;
  return /(?:automatisch|automatische)?\s*ge[ïi]ncasseerd|automatische incasso|sepa[- ]?incasso|wordt .{0,40}afgeschreven|(?:ge[ïi]ncasseerd|incasso).{0,40}(?:rond|op)\s+\d/i.test(actueel);
}

/** "rond 20 december 2026" → "2026-12-20". */
export function incassoDatum(tekst: string): string | null {
  const m = /(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\s+(\d{2,4})/i.exec(tekst);
  if (!m) return null;
  const dag = Number(m[1]);
  const maand = MAANDEN.indexOf(m[2].toLowerCase()) + 1;
  const jaar = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  if (dag < 1 || dag > 31 || maand < 1 || maand > 12) return null;
  return `${jaar}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
}

export function incassoDatumUitMail(tekst: string): string | null {
  // Alleen een datum uit de zin over de afschrijving. Een factuurdatum
  // eerder in de mail zegt niets over het moment van incasso.
  const zinnen = tekst.replace(/\s+/g, " ").split(/[.!?;]\s+/);
  const passage = zinnen.map(zin => zin.match(/(?:rond|op|omstreeks|vanaf)\s+(\d{1,2}\s+[a-z]+\s+\d{4})(?=[^.!?]{0,80}(?:afgeschreven|afschrijven|ge[ïi]ncasseerd|incasseren))|(?:afgeschreven|afschrijven|ge[ïi]ncasseerd|incasseren|incasso)[^.!?]{0,60}?(?:rond|op|omstreeks|vanaf)\s+(\d{1,2}\s+[a-z]+\s+\d{4})/i))
    .find(Boolean);
  return passage ? incassoDatum(passage[1] ?? passage[2]) : null;
}


function betaalActie(amount?: number | null, currency?: string): string {
  if (amount == null || !Number.isFinite(amount)) return "Betaal factuur";
  const code = (currency ?? "").toUpperCase();
  const symbool = code === "USD" ? "$" : code === "GBP" ? "£" : "€";
  const bedrag = amount.toFixed(2).replace(".", ",");
  return `Betaal ${symbool}\u00A0${bedrag}`;
}

/**
 * Houdt facturen en incasso's gescheiden. Een factuur/afrekening blijft een te
 * betalen factuur, ook als de mail meldt dat het bedrag automatisch wordt
 * geïncasseerd. Een zuivere incasso-opdracht of -melding wordt "waiting" met
 * "Incasso", zonder betaaldatum; de incassodatum blijft bewaard voor de
 * tijdlijn en Bestellingen.
 */
export function normaliseerIncasso(item: MailAssessment): MailAssessment {
  const bron = [item.invoice?.paymentAdvice ?? "", item.nextAction ?? "", item.subject ?? ""].join("\n");
  const factuurBron = [
    item.subject ?? "",
    item.shortSubject ?? "",
    item.invoice?.paymentAdvice ?? "",
    item.invoice?.invoiceNumber ?? "",
    ...(item.invoice?.lines?.map(regel => regel.description) ?? []),
  ].join("\n");
  if (isFactuurmail(factuurBron)) {
    if (!item.incasso) return item;
    const betaald = Boolean(item.paidAt || item.invoice?.paymentStatus === "paid_confirmed" || item.payment);
    const autoGearchiveerd = !item.handledByUser && !item.handledAt && Boolean(item.archivedAt);
    return {
      ...item,
      incasso: undefined,
      incassoDate: undefined,
      category: item.category ?? "invoice",
      classification: betaald ? "info" : "action_needed",
      nextAction: betaald ? "Geen actie" : betaalActie(item.invoice?.amount, item.invoice?.currency),
      priorityReason: betaald ? item.priorityReason || "Betaling bevestigd" : "Openstaande factuur",
      tier: betaald ? "hoeft_niet" : invoiceTier(item.invoice) ?? "moet",
      deadline: betaald ? undefined : item.invoice?.dueDate ?? item.deadline,
      deadlineIsEstimate: undefined,
      archivedAt: !betaald && autoGearchiveerd ? undefined : item.archivedAt,
    };
  }
  if (!meldtIncasso(bron)) return item;
  const datum = item.incassoDate ?? incassoDatum(bron) ?? item.invoice?.dueDate ?? undefined;
  return {
    ...item,
    incasso: true,
    incassoDate: datum,
    classification: "waiting",
    nextAction: "Incasso",
    deadline: undefined,
    deadlineIsEstimate: undefined,
    tier: "mag",
    invoice: item.invoice ? { ...item.invoice, dueDate: datum ?? item.invoice.dueDate } : item.invoice,
  };
}

export function geplandeIncassodatum(item: MailAssessment) {
  const datum = item.incassoDate || item.invoice?.dueDate;
  if (item.incasso && item.invoice && datum && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(datum) && Number.isFinite(Date.parse(datum)) &&
    !item.paidAt && item.invoice.paymentStatus !== "paid_confirmed" &&
    !item.paymentFailed && !meldtMislukteBetaling(item.subject, item.body)) {
    return datum.includes("T") ? incassoKalenderdag(new Date(datum)) : datum;
  }
}

export const incassoKalenderdag = (nu: Date) => nu.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

export function maakIncassogegevens(item: MailAssessment, verwerktOp: string): Incassogegevens | undefined {
  const datum = geplandeIncassodatum(item);
  if (!datum || !item.invoice) return;
  return {
    datum, verwerktOp: item.archivedAt ?? item.handledAt ?? verwerktOp, ontvangenOp: item.receivedAt,
    leverancier: item.invoice.supplier, factuurnummer: item.invoice.invoiceNumber,
    bedrag: item.invoice.amount, valuta: item.invoice.currency,
  };
}

export function incassosUitVerwijderdeMails(verwijderd: VerwijderdeMail[], items: MailAssessment[]): MailAssessment[] {
  const aanwezig = new Set(items.map(item => item.conversationId));
  return verwijderd.flatMap(mail => {
    const incasso = mail.incasso;
    if (!incasso || aanwezig.has(mail.conversationId)) return [];
    return [{
      conversationId: mail.conversationId, from: mail.from, fromEmail: "", subject: mail.subject,
      shortSubject: mail.shortSubject, sourceMessageId: "", updatedAt: mail.at, receivedAt: incasso.ontvangenOp,
      archivedAt: incasso.verwerktOp, classification: "waiting" as const, nextAction: "Incasso", priorityReason: "Incasso gepland",
      incasso: true, incassoDate: incasso.datum,
      invoice: { supplier: incasso.leverancier, invoiceNumber: incasso.factuurnummer,
        amount: incasso.bedrag, currency: incasso.valuta, dueDate: incasso.datum, paymentStatus: "unknown" as const },
    }];
  });
}

export function recenteIncassos(items: MailAssessment[], verwijderd: VerwijderdeMail[], nu: Date) {
  const grens = nu.getTime() - 86_400_000;
  const betaald = new Set(items.filter(item => item.paidAt || item.invoice?.paymentStatus === "paid_confirmed")
    .map(factuurSleutel).filter(Boolean));
  return dedupeInvoices([...items, ...incassosUitVerwijderdeMails(verwijderd, items)]).filter(item => {
    const datum = geplandeIncassodatum(item);
    const verwerkt = Date.parse(item.archivedAt ?? item.handledAt ?? item.receivedAt);
    return datum && !betaald.has(factuurSleutel(item)) && verwerkt > grens && verwerkt <= nu.getTime();
  }).sort((a, b) => Date.parse(b.archivedAt ?? b.handledAt ?? b.receivedAt) - Date.parse(a.archivedAt ?? a.handledAt ?? a.receivedAt));
}

export function magIncassoArchiveren(item: MailAssessment) {
  return Boolean(geplandeIncassodatum(item) && item.classification === "waiting" && item.focusCorrectie !== "moet" &&
    !item.savedAt && !item.handledAt && !item.handledByUser && !item.draftReply);
}
