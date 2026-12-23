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

/**
 * Herkent een factuur/afrekening zelf: factuurnummer, factuurdatum, een
 * maandfactuur of een rekening die klaarstaat. Zo'n mail blijft een te betalen
 * factuur, ook als er in staat dat het bedrag automatisch wordt geïncasseerd.
 */
export function isFactuurmail(tekst: string): boolean {
  if (!tekst) return false;
  return new RegExp([
    String.raw`factuurnummer|factuurdatum|notanummer|maandfactuur|maandafrekening|termijnfactuur`,
    String.raw`\bfactuur(?:nummer|nr\.?)?\s*[:#-]?\s*[A-Z0-9./-]*\d[A-Z0-9./-]*`,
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
  const actueel = zonderVoorwaardelijkeIncassoZinnen(tekst.slice(0, 3000));
  if (/(?:mislukt|geweigerd|gestorneerd|afgewezen|niet gelukt)/i.test(actueel)) return false;
  return INCASSO_SIGNALEN.test(actueel);
}

const INCASSO_SIGNALEN = /(?:automatisch|automatische)?\s*ge[ïi]ncasseerd|automatische incasso|sepa[- ]?incasso|\bautomatisch\s+afgeschreven\b|(?:wordt|worden|is|zijn|schrijven|schrijft|schrijf|halen|haalt|nemen|neemt)[^.!?]{0,100}?\bautomatisch\s+af(?:geschreven)?\b|\bautomatische\s+afschrijving\b|(?:ge[ïi]ncasseerd|incasso).{0,40}(?:rond|op)\s+\d/i;

/**
 * "Betaalt u uw rekening per automatische incasso, dan hoeft u niets te doen"
 * beschrijft een betaalwijze, niet dat déze mail een incasso aankondigt. Haal
 * zulke voorwaardelijke zinnen weg voordat we op incassosignalen toetsen.
 */
function zonderVoorwaardelijkeIncassoZinnen(tekst: string): string {
  return tekst
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((zin) => !(
      INCASSO_SIGNALEN.test(zin) &&
      /\b(?:als|indien|wanneer|mocht|if|when)\b|\bbetaalt\s+(?:u|je|jij)\b|\bbetaal\s+(?:je|jij)\b|\?\s*$/i.test(zin)
    ))
    .join(" ");
}

/**
 * Zoekt een incasso door de hele tekst, inclusief de tekst van PDF-bijlagen
 * (die achter de mailtekst wordt geplakt). Gebruik dit alleen als het model de
 * mail al waiting/"Incasso" noemde: anders wordt een offerte met een optionele
 * incassomachtiging ten onrechte als incasso gezien.
 */
export function meldtIncassoRuim(tekst: string): boolean {
  if (!tekst) return false;
  const schoon = zonderVoorwaardelijkeIncassoZinnen(tekst);
  if (/(?:mislukt|geweigerd|gestorneerd|afgewezen|niet gelukt)/i.test(schoon.slice(0, 3000))) return false;
  return INCASSO_SIGNALEN.test(schoon) || /(?:periodieke\s+)?incasso[- ]?opdracht/i.test(schoon);
}

/**
 * Een expliciete incassomededeling waarbij de afzender zegt dat je niets hoeft
 * te doen en het bedrag automatisch wordt afgeschreven. Ook als de mail het
 * bedrag een "factuur" of "rekening" noemt, is dit een incasso en geen open
 * factuur die jij moet betalen.
 */
export function isOnvoorwaardelijkeIncasso(tekst: string): boolean {
  if (!tekst) return false;
  const actueel = zonderVoorwaardelijkeIncassoZinnen(tekst.slice(0, 3000));
  if (/(?:mislukt|geweigerd|gestorneerd|afgewezen|niet gelukt)/i.test(actueel)) return false;
  return /\b(?:je|u)\s+hoeft\s+niets\s+te\s+doen\b|\bniets\s+te\s+doen\b/i.test(actueel) && meldtIncasso(actueel);
}

/**
 * Een incassomail met daarnaast nog leesbare documenten (bijv. een polis)
 * blijft in de inbox staan: de incasso gaat de tijdlijn op, maar de app haalt
 * de mail niet weg voordat de gebruiker de rest heeft kunnen lezen.
 */
export function bevatLeesdocumentenBijIncasso(tekst: string): boolean {
  if (!tekst) return false;
  const bijlagen = (tekst.match(/^--- (?:Factuur)?bijlage:/gim) ?? []).length;
  return bijlagen > 1 || /\b(?:goed\s+)?door\s+te\s+(?:nemen|lezen)\b/i.test(tekst);
}

const MAANDNUMMERS: Record<string, number> = {
  januari: 1, februari: 2, maart: 3, april: 4, mei: 5, juni: 6,
  juli: 7, augustus: 8, september: 9, oktober: 10, november: 11, december: 12,
  january: 1, february: 2, march: 3, may: 5, june: 6, july: 7,
  august: 8, october: 10,
};

function isoDatum(dag: number, maand: number, jaar: number): string | null {
  if (!Number.isInteger(dag) || !Number.isInteger(maand) || !Number.isInteger(jaar) ||
      dag < 1 || dag > 31 || maand < 1 || maand > 12 || jaar < 1900 || jaar > 2200) return null;
  const controle = new Date(Date.UTC(jaar, maand - 1, dag));
  if (controle.getUTCFullYear() !== jaar || controle.getUTCMonth() !== maand - 1 || controle.getUTCDate() !== dag) return null;
  return `${jaar}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
}

const schoonTekst = (tekst: string) => tekst.replace(/[\u200b-\u200d\ufeff]/g, " ");

/** "rond 20 december 2026", "rond 26 december", "17-12-2026", "17/12/2026" of "December 17, 2026" → ISO-datum. */
export function incassoDatum(tekst: string, nu: Date = new Date()): string | null {
  const schoon = schoonTekst(tekst);
  const cijfers = /(?:^|[^\d])(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2,4})(?!\d)/.exec(schoon);
  if (cijfers) {
    const jaar = Number(cijfers[3]) < 100 ? 2000 + Number(cijfers[3]) : Number(cijfers[3]);
    const datum = isoDatum(Number(cijfers[1]), Number(cijfers[2]), jaar);
    if (datum) return datum;
  }
  const iso = /(?:^|[^\d])(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})(?!\d)/.exec(schoon);
  if (iso) {
    const datum = isoDatum(Number(iso[3]), Number(iso[2]), Number(iso[1]));
    if (datum) return datum;
  }
  const dagEerst = /(?:^|[^\d])(\d{1,2})\s+([a-z]+)\s+(\d{2,4})(?!\d)/i.exec(schoon);
  if (dagEerst) {
    const maand = MAANDNUMMERS[dagEerst[2].toLowerCase()];
    const jaar = Number(dagEerst[3]) < 100 ? 2000 + Number(dagEerst[3]) : Number(dagEerst[3]);
    if (maand) {
      const datum = isoDatum(Number(dagEerst[1]), maand, jaar);
      if (datum) return datum;
    }
  }
  const maandEerst = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i.exec(schoon);
  if (maandEerst) {
    const maand = MAANDNUMMERS[maandEerst[1].toLowerCase()];
    const datum = isoDatum(Number(maandEerst[2]), maand, Number(maandEerst[3]));
    if (datum) return datum;
  }
  // Zonder jaar: "rond 26 december" hoort bij het lopende jaar, of het volgende
  // jaar als die dag al ruim voorbij is (bijv. "3 januari" in december).
  const dagMaand = /(?:^|[^\d])(\d{1,2})\s+([a-z]+)(?!\s+\d{2,4})(?![a-z])/i.exec(schoon);
  if (dagMaand) {
    const maand = MAANDNUMMERS[dagMaand[2].toLowerCase()];
    if (maand) {
      const [refJaar, refMaand, refDag] = incassoKalenderdag(nu).split("-").map(Number);
      const vandaag = Date.UTC(refJaar, refMaand - 1, refDag);
      const kandidaat = Date.UTC(refJaar, maand - 1, Number(dagMaand[1]));
      const jaar = kandidaat < vandaag - 31 * 86_400_000 ? refJaar + 1 : refJaar;
      const datum = isoDatum(Number(dagMaand[1]), maand, jaar);
      if (datum) return datum;
    }
  }
  return null;
}

const DATUM_PATROON = String.raw`(?:\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{2,4}|\d{2,4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}|\d{1,2}\s+[a-z]+\s+\d{2,4}|\d{1,2}\s+[a-z]+|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`;

export function incassoDatumUitMail(tekst: string, nu: Date = new Date()): string | null {
  const schoon = schoonTekst(tekst).replace(/\s+/g, " ").trim();
  if (!schoon) return null;
  const patronen = [
    new RegExp(`\\b(?:gepland(?:\\s+op(?:\\s+datum)?)?|incassodatum|uitvoeringsdatum|datum\\s+van\\s+de\\s+incasso|wordt\\s+uitgevoerd\\s+op|zal\\s+op)\\s*[:\\-]?\\s*(${DATUM_PATROON})`, "i"),
    new RegExp(`\\b(?:rond|op|omstreeks|vanaf|on(?:\\s+or\\s+just\\s+after)?)\\s+(${DATUM_PATROON})[^.!?]{0,100}?\\b(?:afgeschreven|afschrijven|automatisch\\s+af|ge[ïi]ncasseerd|incasseren|uitgevoerd|uitvoeren|ge[ïi]nd|innen|debited|collected|charged)\\b`, "i"),
    new RegExp(`\\b(?:afgeschreven|afschrijven|ge[ïi]ncasseerd|incasseren|uitgevoerd|uitvoeren|gepland|incasso|debited|collected|charged)[^.!?]{0,80}?\\b(?:rond|op|omstreeks|vanaf|on(?:\\s+or\\s+just\\s+after)?)\\s+(${DATUM_PATROON})`, "i"),
  ];
  for (const patroon of patronen) {
    const match = patroon.exec(schoon);
    if (!match) continue;
    const datum = incassoDatum(match[1] ?? match[2], nu);
    if (datum) return datum;
  }
  return null;
}

function bedragUitTekst(raw: string): number | undefined {
  let waarde = raw.replace(/\s/g, "");
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(waarde)) waarde = waarde.replace(/\./g, "").replace(",", ".");
  else waarde = waarde.replace(",", ".");
  const bedrag = Number(waarde);
  return Number.isFinite(bedrag) && bedrag > 0 ? bedrag : undefined;
}

export type IncassoFeiten = { datum?: string; leverancier?: string; bedrag?: number; valuta?: string };

/** Leest de geplande datum, crediteur en het bedrag uit een incassomelding. */
export function incassoFeitenUitMail(tekst: string, nu: Date = new Date()): IncassoFeiten {
  const schoon = schoonTekst(tekst);
  const datum = incassoDatumUitMail(schoon, nu) ?? undefined;
  const leverancier = /\b(?:Naar\s+naam|Naam\s+ontvanger|Ontvanger|Begunstigde|Leverancier|Crediteur|Creditor)\s*:\s*([\s\S]+?)(?=\r?\n|\s+(?:Omschrijving|Bedrag|Gepland|Incassant|Machtiging|Van\s+jouw|Naar\s+rekening|Details)\b\s*:|$)/i.exec(schoon)?.[1]
    ?.replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "") || undefined;
  const bedragMatch = /\b(?:Bedrag|Amount)\s*:\s*(?:€\s*)?([0-9]+(?:[.,][0-9]+)*)/i.exec(schoon)
    ?? /€\s*([0-9]+(?:[.,][0-9]+)*)/.exec(schoon);
  const bedrag = bedragMatch ? bedragUitTekst(bedragMatch[1]) : undefined;
  const valuta = bedrag !== undefined ? (/€|\bEUR\b/i.test(schoon) ? "EUR" : undefined) : undefined;
  return { datum, leverancier, bedrag, valuta };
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
  const explicieteIncasso = Boolean(item.incasso) &&
    isOnvoorwaardelijkeIncasso(item.invoice?.paymentAdvice ?? "");
  if (isFactuurmail(factuurBron) && !explicieteIncasso) {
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
  if (!meldtIncasso(bron) && !explicieteIncasso) return item;
  const referentie = item.receivedAt && Number.isFinite(Date.parse(item.receivedAt)) ? new Date(item.receivedAt) : new Date();
  const datum = item.incassoDate ?? incassoDatum(bron, referentie) ?? item.invoice?.dueDate ?? undefined;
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

/** Een zuivere incasso-mededeling vraagt geen actie van de gebruiker. */
export function isIncassoMededeling(item: MailAssessment): boolean {
  return Boolean(item.incasso) && !item.paymentFailed && !meldtMislukteBetaling(item.subject, item.body);
}

/** Een incasso waarvan de geplande datum voorbij is en die dus van de tijdlijn valt. */
export function isVerlopenIncasso(item: MailAssessment, nu = new Date()): boolean {
  if (!isIncassoMededeling(item)) return false;
  const datum = geplandeIncassodatum(item);
  return Boolean(datum && datum < incassoKalenderdag(nu));
}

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
  const vandaag = incassoKalenderdag(nu);
  const betaald = new Set(items.filter(item => item.paidAt || item.invoice?.paymentStatus === "paid_confirmed")
    .map(factuurSleutel).filter(Boolean));
  return dedupeInvoices([...items, ...incassosUitVerwijderdeMails(verwijderd, items)]).filter(item => {
    const datum = geplandeIncassodatum(item);
    const verwerkt = Date.parse(item.archivedAt ?? item.handledAt ?? item.receivedAt);
    // Zodra de incassodatum verstreken is, is de post ook van de tijdlijn weg:
    // dan hoort hij niet langer onder Up to date te blijven staan.
    return datum && datum >= vandaag && !betaald.has(factuurSleutel(item)) && verwerkt > grens && verwerkt <= nu.getTime();
  }).sort((a, b) => Date.parse(b.archivedAt ?? b.handledAt ?? b.receivedAt) - Date.parse(a.archivedAt ?? a.handledAt ?? a.receivedAt));
}

export function magIncassoArchiveren(item: MailAssessment) {
  return Boolean(geplandeIncassodatum(item) && item.classification === "waiting" && item.focusCorrectie !== "moet" &&
    !item.savedAt && !item.handledAt && !item.handledByUser && !item.draftReply && !item.inboxLaten);
}
