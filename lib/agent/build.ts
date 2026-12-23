import { invoiceTier } from "./invoice-tier";
import { SHORT_SUBJECT_VERSION } from "./short-subject";
import type { InvoiceAssessment } from "./types";
import type { AssessmentDraft, ShipmentDraft } from "./classify";
import type { PurchaseInfo } from "./types";
import type { InboundMessage, MailAssessment, ShipmentInfo } from "./types";
import { detectUnsubscribe } from "./unsubscribe";
import { deadlineUitBerichten, deadlineUitTermijn, TERMIJN_VERSION } from "./deadline-termijn";
import { tijdslotUur, meldtMislukteBetaling } from "./mail-voorkeur";
import { meldtIncasso, meldtIncassoRuim, incassoDatum, incassoDatumUitMail, incassoFeitenUitMail, isFactuurmail, isOnvoorwaardelijkeIncasso, bevatLeesdocumentenBijIncasso } from "./incasso";
import { normaliseerStatus } from "../zendingsstatus";
import { extractLogoUrl } from "../gmail/logo";
import { detectShipment } from "./shipment";
import { detectPayment } from "./payment";
import { isValidIban } from "../epc";
import { htmlToText } from "../gmail/html";
import { parseInvoiceText } from "../scan/extract";

const BIJLAGE_MARKERS = ["--- Factuurbijlage:", "--- Bijlage:"];

/** The text that came out of a PDF attachment, if the mail carried one. */
export function extractAttachmentText(body?: string): string {
  if (!body) return "";
  const plekken = BIJLAGE_MARKERS.map((marker) => body.indexOf(marker)).filter((plek) => plek >= 0);
  return plekken.length ? body.slice(Math.min(...plekken)) : "";
}

/**
 * Reads the amount to pay from invoice text. Totaal/Door u te betalen wins,
 * otherwise the largest amount, so subtotals do not win by accident.
 */
/** The message body without the extracted attachment block. */
export function stripAttachmentText(body: string): string {
  if (!body) return body;
  const plekken = BIJLAGE_MARKERS.map((marker) => body.indexOf(marker)).filter((plek) => plek >= 0);
  return plekken.length ? body.slice(0, Math.min(...plekken)) : body;
}

/**
 * What is still owed, if the mail says so. Only the explicit labels count: a
 * detailed invoice lists dozens of amounts and none of them is the total.
 */
export function outstandingAmountFromText(text: string): number | null {
  const pattern =
    /(?:nog\s+te\s+betalen|door\s+u\s+te\s+betalen|openstaand(?:e)?(?:\s+bedrag)?|resterend(?:e)?(?:\s+bedrag)?|achterstallig(?:e)?(?:\s+bedrag)?|saldo)\D{0,40}?(\d[\d.,]*)/gi;
  const values: number[] = [];
  for (const match of text.matchAll(pattern)) {
    const cleaned = match[1].replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
    const value = Number.parseFloat(cleaned);
    if (Number.isFinite(value) && value > 0) values.push(value);
  }
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * The closing balance of a Dutch invoice ("Restant afrekening"): the sum that
 * is actually due, which sits after that label and is the largest of its trio.
 */
export function closingBalanceFromText(text: string): number | null {
  const match = /restant\s*(?:afrekening|bedrag)?/i.exec(text);
  if (!match) return null;
  const window = text.slice(match.index + match[0].length, match.index + match[0].length + 220);
  const values = [...window.matchAll(/€\s*(\d[\d.,]*)/g)]
    .map((entry) => {
      const cleaned = entry[1].replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
      const value = Number.parseFloat(cleaned);
      return Number.isFinite(value) && value > 0 ? value : null;
    })
    .filter((value): value is number => value !== null);
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * The total, but only when the mail names exactly one. A detailed invoice has a
 * "Totaal" per section; guessing there is worse than trusting the model.
 */
export function singleTotalFromText(text: string): number | null {
  const pattern = /\b(?:totaal(?:bedrag)?|total|factuurbedrag)\b[^\d\n]{0,30}?(\d[\d.,]*)/gi;
  const values = new Set<number>();
  for (const match of text.matchAll(pattern)) {
    const cleaned = match[1].replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
    const value = Number.parseFloat(cleaned);
    if (Number.isFinite(value) && value > 0) values.add(value);
  }
  return values.size === 1 ? [...values][0] : null;
}

export function amountFromInvoiceText(text: string): number | null {
  const toNumber = (raw: string): number | null => {
    const cleaned = raw.replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
    const value = Number.parseFloat(cleaned);
    return Number.isFinite(value) ? value : null;
  };

  // What you still owe beats what the invoice was originally for: a reminder
  // mentions the old total too, and showing that would be plain wrong.
  const open = collect(
    /(?:nog\s+te\s+betalen|door\s+u\s+te\s+betalen|te\s+betalen|openstaand|openstaande|resterend|achterstallig|saldo|vervallen\s+bedrag)\D{0,40}?(\d[\d.,]*)/gi,
  );
  if (open.length > 0) return Math.max(...open);

  const total = collect(/\b(?:totaal(?:bedrag)?|total|factuurbedrag)\D{0,40}?(\d[\d.,]*)/gi);
  if (total.length > 0) return Math.max(...total);

  const all = collect(/€\s*(\d[\d.,]*)/gi);
  if (all.length > 0) return Math.max(...all);

  // Een declaratie of nota zet het bedrag vaak in een tabel, zonder "totaal" en
  // zonder euroteken (het staat dan bij "Bedrag" bovenaan). Het enige bedrag in
  // zo'n brief is dan het hoogste getal met twee decimalen.
  const bedragen = collect(/\b(\d{1,3}(?:\.\d{3})*,\d{2})\b/g);
  return bedragen.length > 0 ? Math.max(...bedragen) : null;

  function collect(pattern: RegExp): number[] {
    const values: number[] = [];
    for (const match of text.matchAll(pattern)) {
      const value = toNumber(match[1]);
      if (value !== null && value > 0) values.push(value);
    }
    return values;
  }
}

/** Staat dit bedrag echt in de tekst? Zo niet, dan is het een verzinsel. */
export function amountAppearsInText(amount: number, text: string): boolean {
  if (!Number.isFinite(amount) || amount <= 0 || !text) return false;
  const euro = Math.trunc(Math.abs(amount));
  const cents = Math.round((Math.abs(amount) - euro) * 100);
  const euroPatroon = String(euro).replace(/\B(?=(\d{3})+(?!\d))/g, "[.\\s\u00a0]?");
  const centen = String(cents).padStart(2, "0");
  // "717,72", "717.72", "1.234,56" en "1 234,56" moeten allemaal tellen.
  if (new RegExp(`(?:^|[^\\d])${euroPatroon}[.,]${centen}(?![\\d])`).test(text)) return true;
  // Een heel bedrag zonder centen telt alleen met een munteenheid ernaast,
  // anders zou een factuur- of klantnummer als bedrag doorgaan.
  if (cents !== 0) return false;
  return new RegExp(`(?:€|eur|euro)\\s*${euroPatroon}(?![\\d.,])|${euroPatroon}\\s*(?:€|eur|euro)(?![\\w])`, "i").test(text);
}

/**
 * The account to pay, taken from the attachment. A supplier puts its own
 * account near the payment instructions or in the footer, while the customer's
 * account shows up next to "afgeschreven van" or "uw rekening" — so candidates
 * are scored rather than taken in order of appearance.
 */
function isoFromDutch(day: string, month: string, year: string): string {
  const y = year.length === 2 ? `20${year}` : year;
  return `${y}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Telt dagen op bij een jjjj-mm-dd en geeft weer jjjj-mm-dd. */
function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Leest de uiterste betaaldatum uit een factuur. Naast een expliciete
 * "uiterste betaaldatum" komt de datum vaak indirect: een factuurdatum plus een
 * betaaltermijn ("binnen 14 dagen"), zoals bij energiefacturen.
 */
/**
 * Een aankoopbewijs noemt vaak de payment provider als afzender (Paddle, Stripe)
 * en het product in de tekst. Zonder die omkering staat er "Paddle" in je
 * bestellingen in plaats van wat je gekocht hebt.
 */
function purchaseFromDraft(
  draft: PurchaseInfo | undefined,
  sender: string | undefined,
  text: string,
): PurchaseInfo | undefined {
  if (!draft) return undefined;
  const provider = /^(paddle|stripe|mollie|paypal|apple|google|recurly|chargebee|lemonsqueezy)$/i;
  let shop = draft.shop?.trim();
  if (shop && provider.test(shop) && draft.product) shop = draft.product;
  const amount =
    draft.amount ??
    (/(?:€|eur)\s*(\d{1,6}(?:[.,]\d{2})?)/i.test(text) ? amountFromInvoiceText(text) ?? undefined : undefined);
  return {
    ...draft,
    shop: shop || draft.product || (sender && !provider.test(sender) ? sender : undefined),
    amount,
  };
}

/**
 * Een orderstatus zonder bedrag, product of ordernummer bewijst geen aankoop.
 * Een tweede mail over dezelfde bestelling mag daardoor niet als losse
 * "Betaald"-regel onder Up to date verschijnen.
 */
function betrouwbareAankoop(purchase: PurchaseInfo | undefined): PurchaseInfo | undefined {
  if (!purchase) return undefined;
  if (purchase.status === "unknown" && purchase.amount == null && !purchase.orderNumber && !purchase.product) return undefined;
  return purchase;
}

export function dueDateFromInvoiceText(text: string): string | null {
  const nl = text.match(
    /(?:uiterste\s+betaaldatum|betaal(?:datum|termijn)|vervaldatum|due\s+date|payment\s+due)[^0-9]{0,30}(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/i,
  );
  if (nl) {
    const [, d, m, y] = nl;
    const year = y.length === 2 ? `20${y}` : y;
    const dd = d.padStart(2, "0");
    const mm = m.padStart(2, "0");
    return `${year}-${mm}-${dd}`;
  }
  const iso = text.match(
    /(?:uiterste\s+betaaldatum|betaal(?:datum|termijn)|vervaldatum|due\s+date|payment\s+due)[^0-9]{0,30}(20\d{2})-(\d{2})-(\d{2})/i,
  );
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const uitersteDag = text.match(/(?:uiterste\s+betaaldatum|betaal(?:datum|termijn)|vervaldatum|(?:betaal|betalen|overmaken)[^.!?]{0,40}uiterlijk|uiterlijk(?:\s+op)?)[^0-9.!?]{0,20}(\d{1,2}\s+[a-z]+\s+20\d{2})/i);
  if (uitersteDag) {
    const datum = incassoDatum(uitersteDag[1]);
    if (datum) return datum;
  }

  const voorBetaling = text.match(
    /\bvoor\s+(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+[a-z]+\s+20\d{2})\b[^.!?\n]{0,100}?\b(?:over\s+te\s+maken|overmaken|te\s+betalen|betalen|voldoen)\b/i,
  );
  if (voorBetaling) {
    const datum = incassoDatum(voorBetaling[1]);
    if (datum) return datum;
  }

  // Betaaltermijn: "binnen 14 dagen" gerekend vanaf de factuurdatum.
  const term = text.match(/binnen\s+(\d{1,2})\s+(?:werk)?dagen/i);
  const invoiceDate = text.match(/factuurdatum[^0-9]{0,20}(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/i);
  if (term && invoiceDate) {
    const [, d, m, y] = invoiceDate;
    return addDays(isoFromDutch(d, m, y), Number(term[1]));
  }
  return null;
}

export function ibanFromInvoiceText(text: string): string | null {
  const pattern = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){10,30}\b/g;
  const scored: { iban: string; score: number; at: number }[] = [];

  for (const match of text.matchAll(pattern)) {
    const iban = match[0].replace(/\s+/g, "").toUpperCase();
    if (!isValidIban(iban)) continue;

    const at = match.index ?? 0;
    const before = text.slice(Math.max(0, at - 90), at).toLowerCase();
    const after = text.slice(at + match[0].length, at + match[0].length + 40).toLowerCase();

    let score = 0;
    if (/(te betalen|overmaken|betalen op|betaal|maak.{0,10}over|iban|rekeningnummer)/.test(before)) score += 3;
    if (/(afgeschreven van|van rekening|uw rekening|mijn rekening|jouw rekening|eigen rekening)/.test(before)) score -= 4;
    if (/(afgeschreven|incasso|machtiging)/.test(after)) score -= 2;
    // Invoices commonly carry the supplier's details in the footer.
    if (at > text.length * 0.75) score += 2;
    if (/(b\.v\.|n\.v\.|bv|nv|kvk|btw)/.test(before)) score += 2;

    scored.push({ iban, score, at });
  }

  if (scored.length === 0) return null;
  // Highest score wins; on a tie the later one (footer) is more likely the supplier.
  scored.sort((a, b) => b.score - a.score || b.at - a.at);
  return scored[0].iban;
}

/** Bouwt betaalgegevens uit de tekst van een PDF-factuurbijlage. */
export function invoiceFromAttachmentText(
  text: string,
  opts: { supplier?: string; open?: boolean } = {},
): InvoiceAssessment | undefined {
  if (!text?.trim()) return undefined;
  const schoon = text.replace(/[\u200b-\u200d\ufeff]/g, "");
  const parsed = parseInvoiceText(schoon);
  const nummer = parsed.invoiceNumber.trim();
  const bedrag =
    closingBalanceFromText(schoon) ??
    outstandingAmountFromText(schoon) ??
    amountFromInvoiceText(schoon) ??
    singleTotalFromText(schoon) ??
    parsed.amount;
  const iban = ibanFromInvoiceText(schoon) ?? (parsed.iban ? parsed.iban.replace(/\s+/g, "").toUpperCase() : "");
  const due = dueDateFromInvoiceText(schoon) ?? (parsed.dueDate || null);
  if (!nummer && bedrag == null && !iban && !due) return undefined;
  return {
    supplier: opts.supplier?.trim() || parsed.supplier || undefined,
    invoiceNumber: nummer || undefined,
    invoiceDate: parsed.invoiceDate || undefined,
    amount: bedrag ?? undefined,
    currency: parsed.currency || (bedrag != null ? "EUR" : undefined),
    iban: iban || undefined,
    dueDate: due || undefined,
    reference: parsed.reference.trim() || undefined,
    paymentStatus: opts.open ? "open_per_sender" : "unknown",
    paymentAdvice: opts.open ? "Afzender meldt dat de factuur nog openstaat." : undefined,
  };
}

/**
 * Een factuur kan in de bijlage zelf bevestigen dat het totaal al is betaald,
 * bijvoorbeeld met het label "Totaal betaald bedrag" bij een creditcard-
 * abonnement. Dan is er niets te betalen, ook al heet het document "Factuur".
 */
export function attachmentShowsPaidTotal(text: string): boolean {
  return /\b(?:totaal\s+betaald(?:\s+bedrag)?|total\s+(?:amount\s+)?paid|amount\s+paid|paid\s+in\s+full)\b/i.test(text) &&
    !/\b(?:nog\s+niet\s+betaald|niet\s+betaald|unpaid|openstaand|achterstallig)\b/i.test(text);
}

/**
 * A payment action names the amount, so the card reads "Betaal € 42,84"
 * instead of a bare command.
 */
export function withInvoiceAmount(
  nextAction: string,
  amount?: number | null,
  currency?: string,
  /** Alleen bij werk dat bij jou ligt; een incasso of info wordt niet "Betaal". */
  betaalbaar = true,
): string {
  if (amount == null || !betaalbaar) return nextAction;
  const code = (currency ?? "").toUpperCase();
  const symbol = code === "USD" ? "$" : code === "GBP" ? "£" : "€";
  const formatted = amount.toFixed(2).replace(".", ",");
  // A non-breaking space keeps the symbol glued to the amount; the card splits
  // actions over two lines and must never separate them.
  const label = symbol === "€" ? `€\u00A0${formatted}` : `${symbol}\u00A0${formatted}`;
  const text = (nextAction ?? "").trim();

  // A payable invoice always reads the same way, whatever wording the model
  // picked: the amount is what the card is for.
  if (/€|\$|£/.test(text) && /\d[.,]\d{2}/.test(text)) return text;
  return `Betaal ${label}`;
}

/** Subjects always start with a capital letter. */
/**
 * Keeps the action label consistent with the structured invoice data: when the
 * amount is unknown, a number must not leak into the action text.
 */
/** "Geen actie", "No action" en varianten: niets doen. */
function geenActie(text: string | undefined): boolean {
  return /^\s*(geen actie|no action|niets te doen|niets|none)\s*[.!]?\s*$/i.test(text ?? "");
}

export function normalizeNextAction(nextAction: string, invoiceAmount?: number | null): string {
  const text = (nextAction ?? "").trim();
  if (!text) return "Bekijk deze mail";
  if (invoiceAmount != null) return text;
  const cleaned = text
    .replace(/\s*(?:€|eur)\s*\d[\d.,]*/gi, "")
    .replace(/\s*\d[\d.,]*\s*(?:euro|eur)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || "Betaal factuur";
}

/** Emoji, variation selectors, zero-width joiners and skin tones. */
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;

/** Removes emoji so a subject reads as plain text. */
export function stripEmoji(value: string): string {
  return (value ?? "")
    .replace(EMOJI_PATTERN, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Subjects carry no emoji and always start with a capital letter. */
export function capitalizeSubject(value: string): string {
  const trimmed = stripEmoji(value).trim();
  if (!trimmed) return "(geen onderwerp)";
  return trimmed.charAt(0).toLocaleUpperCase("nl-NL") + trimmed.slice(1);
}

export function conversationKey(message: InboundMessage): string {
  if (message.threadId?.trim()) return message.threadId.trim();
  const subject = message.subject
    .replace(/^(?:re|fwd|antw|aw|wg|tr)\s*:\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return `${message.fromEmail.toLowerCase()}::${subject}`;
}

export function groupByConversation(messages: InboundMessage[]): Map<string, InboundMessage[]> {
  const grouped = new Map<string, InboundMessage[]>();
  for (const message of messages) {
    const key = conversationKey(message);
    const list = grouped.get(key) ?? [];
    list.push(message);
    grouped.set(key, list);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  }
  return grouped;
}

/**
 * The model understands the wording, the rules guarantee a status. Merge them so
 * a mail always has a usable shipment, with the model's reading in front.
 */
/** Drie dagen na ontvangst, als de mail zelf geen datum noemt. */
function adviesDeadline(receivedAt: string | undefined): string | undefined {
  const basis = receivedAt ? new Date(receivedAt) : new Date();
  if (Number.isNaN(basis.getTime())) return undefined;
  basis.setDate(basis.getDate() + 3);
  return basis.toLocaleDateString("sv-SE");
}

function mergeShipment(
  draft: ShipmentDraft | null | undefined,
  detected: ShipmentInfo | null,
): ShipmentInfo | undefined {
  if (!draft && !detected) return undefined;
  const status = draft?.status || detected?.status || "";
  const orderNumber = draft?.orderNumber || detected?.orderNumber || "";
  // "Update" is de terugvalstatus van de regels: dat is geen zending maar een
  // mededeling. Zonder nummer, vervoerder of tracking is het er dus geen.
  const echt = Boolean(orderNumber || draft?.tracking || detected?.tracking || detected?.carrier || draft?.carrier);
  if (!status || (status === "Update" && !echt)) return undefined;
  return {
    // Het model leest de winkel uit de mail; de regels vullen alleen aan wat
    // het model niet noemde. Andersom gooide weg wat de AI wél begreep.
    supplier: draft?.shop || detected?.supplier || "",
    shop: draft?.shop || detected?.shop || undefined,
    carrier: draft?.carrier || detected?.carrier || undefined,
    orderNumber,
    tracking: draft?.tracking || detected?.tracking || undefined,
    status: normaliseerStatus(status),
    international: detected?.international,
    deliveredAt: detected?.deliveredAt,
    location: detected?.location,
    orderKey: detected?.orderKey,
  };
}

/** Lees een betaalverzoek zonder factuurnummer uit de bron, los van het model. */
export function betaalverzoekUitMail(
  message: Pick<InboundMessage, "subject" | "from" | "body" | "bodyHtml">,
): InvoiceAssessment | undefined {
  const bron = stripAttachmentText(message.body || htmlToText(message.bodyHtml ?? ""))
    .replace(/&(?:#0*8364|#x0*20ac|euro);/gi, "€")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .split(/^\s*(?:On .+ wrote:|Op .+ schreef .+:|[- ]{2,}(?:Forwarded message|Oorspronkelijk bericht))/im)[0];
  const verzoek = /^(?:\s*[-–·•]?\s*)?(?:betaal|maak\b[^.!?\n]{0,80}\bover\b)|\b(?:verzoeken (?:wij )?u|vragen (?:wij )?u)\b[^.!?\n]{0,100}\b(?:te betalen|over te maken)\b/im;
  const herinnering = /\b(?:betalingsherinnering|betaalverzoek|aanmaning)\b/i.test(message.subject);
  const vraagtBetaling = verzoek.test(bron) || /[.!?]\s+Betaal\b/.test(bron);
  if (!vraagtBetaling && !herinnering) return;
  if (meldtIncasso(bron) || /\b(?:betaalbevestiging|betalingsbevestiging|betaling ontvangen|payment received)\b/i.test(message.subject)) return;
  const explicietBedrag = /(?:openstaand(?:e)?\s+(?:bedrag|saldo)|(?:nog\s+|door\s+u\s+)?te betalen(?:\s+bedrag)?|betaal(?:\s+nu)?|maak)\s*(?::|is\b|van\b)?\s*(?:€|EUR\b)\s*(\d+(?:\.\d{3})*(?:,\d{2})?)(?![\d.,]\d)/gi;
  const bedragen = new Set([...bron.matchAll(explicietBedrag)]
    .map(match => Number(match[1].replace(/\./g, "").replace(",", ".")))
    .filter(bedrag => Number.isFinite(bedrag) && bedrag > 0));
  if (bedragen.size !== 1) return;
  // De betaalgegevens moeten in hetzelfde overschrijfblok staan. Een IBAN
  // elders in de mail kan bijvoorbeeld het rekeningnummer van de lezer zijn.
  const rekening = /(?:^|\n)[ \t]*(?:iban(?:-nummer)?|(?:bank)?rekeningnummer)\s*:[ \t]*([^\n]+)/i.exec(bron);
  const blok = rekening ? bron.slice(rekening.index + rekening[0].length)
    .split("\n").map(regel => regel.trim()).filter(Boolean).slice(0, 4)
    .join("\n") : "";
  const iban = rekening?.[1].replace(/\s/g, "").trim().toUpperCase();
  const ontvanger = blok.match(/(?:^|\n)[ \t]*(?:ten name van|t\.?n\.?v\.?|begunstigde|ontvanger|rekeninghouder)\s*:[ \t]*([^\n]+)/i)?.[1].trim();
  const kenmerk = blok.match(/(?:^|\n)[ \t]*(?:betalingskenmerk|betaalkenmerk|betaalreferentie|referentie|omschrijving|mededeling)\s*:[ \t]*([^\n]+)/i)?.[1].trim();
  const deadline = dueDateFromInvoiceText(bron);
  return {
    supplier: message.from || ontvanger,
    paymentRequest: {
      iban: iban && isValidIban(iban) ? iban : undefined,
      recipientName: ontvanger,
      reference: kenmerk,
    },
    amount: [...bedragen][0],
    currency: "EUR",
    dueDate: deadline ?? undefined,
    paymentStatus: "open_per_sender",
  };
}

export function betaalverzoekActie(amount: number): string {
  return `Betaal €${amount.toFixed(2).replace(".", ",")}`;
}

export function buildAssessment(
  conversation: InboundMessage[],
  draft: AssessmentDraft,
  now: Date,
  mailbox: "gmail" | "fixtures" = "fixtures",
  ownerEmail?: string | null,
): MailAssessment {
  const latest = conversation[conversation.length - 1];
  const unsubscribeInfo = detectUnsubscribe(latest);

  // A card names the other party, never your own last reply. Use the most
  // recent message from the other party: in a group thread someone else can
  // take over the conversation, and the card should name that sender.
  const owner = (ownerEmail ?? "").trim().toLowerCase();
  const laatsteVanAnder =
    (owner
      ? [...conversation].reverse().find((message) => message.fromEmail && message.fromEmail.toLowerCase() !== owner)
      : undefined) ?? conversation[0] ?? latest;
  const counterparty = laatsteVanAnder;

  // The attachment text is authoritative for the amount: models routinely miss
  // it when the PDF splits the currency symbol from the number.
  const attachmentText = extractAttachmentText(latest.body);
  const attachmentAmount = attachmentText ? amountFromInvoiceText(attachmentText) : null;
  const mailZonderBijlage = stripAttachmentText(latest.body ?? "");
  // The mail text itself is decisive too: a model that reads a reminder often
  // quotes the original invoice total instead of what is still owed.
  // The invoice itself lives in the attachment when there is one, so read the
  // amounts there first; a reminder's prose rarely holds the table.
  const invoiceText = attachmentText || mailZonderBijlage;
  // Een betaaltermijn zonder absolute datum ("u heeft 21 dagen de tijd om te
  // betalen") begint op de dag dat de mail binnenkomt.
  const termijnDeadline = deadlineUitTermijn(`${latest.subject ?? ""}\n${latest.body ?? ""}`, latest.receivedAt);
  const bodyAmount = amountFromInvoiceText(mailZonderBijlage);
  // "Restant afrekening" and "nog te betalen" win over everything, the model included.
  const closing = closingBalanceFromText(invoiceText);
  const outstanding = outstandingAmountFromText(invoiceText);
  const singleTotal = singleTotalFromText(invoiceText);
  const attachmentIban = attachmentText ? ibanFromInvoiceText(attachmentText) : null;
  const herinneringOpen = /openstaand|herinnering|aanmaning|incasso|nog geen betaling|niet betaald|verzoeken/i.test(
    `${latest.subject ?? ""}\n${mailZonderBijlage}`,
  );

  // Een expliciete incassomededeling ("Je hoeft niets te doen" + automatische
  // afschrijving) blijft een incasso, ook als de mail het bedrag een factuur of
  // rekening noemt. Een echte factuur met factuurnummer en betaaltermijn blijft
  // wel een te betalen factuur.
  const incassoReferentie = latest.receivedAt && Number.isFinite(Date.parse(latest.receivedAt))
    ? new Date(latest.receivedAt) : now;
  const incassoBron = [draft.invoice?.paymentAdvice ?? "", latest.subject ?? "", latest.body ?? "", latest.snippet ?? ""].join("\n");
  const pureIncasso = isOnvoorwaardelijkeIncasso(incassoBron);
  const factuurInMail = !pureIncasso && isFactuurmail([latest.subject ?? "", latest.snippet ?? "", latest.body ?? "", draft.shortSubject ?? ""].join("\n"));
  // Het model las de mail en koos expliciet waiting/"Incasso". Als de tekst
  // (inclusief bijlagen) een automatische incasso noemt, laat dat zwaardere
  // wegen dan een losse vermelding van het woord "factuur": anders verdwijnt
  // een machtigingsnota met "factuur in de bijlage" ten onrechte uit de agenda.
  const modelZietIncasso = draft.classification === "waiting" && /^\s*incasso\b/i.test(draft.nextAction ?? "");
  const incassoGemeld = meldtIncasso(incassoBron) || (modelZietIncasso && meldtIncassoRuim(incassoBron));
  const attachmentInvoice = attachmentText && (
    draft.category === "invoice" ||
    draft.invoice ||
    factuurInMail ||
    /factuur|invoice|nota|rekening|aanmaning|herinnering|incasso|betaalverzoek/i.test(
      `${latest.subject ?? ""}\n${mailZonderBijlage}\n${draft.shortSubject ?? ""}`,
    )
  ) ? invoiceFromAttachmentText(attachmentText, { supplier: counterparty.from, open: herinneringOpen }) : undefined;

  // Het model mag een bedrag alleen doorgeven als het echt in de mail staat:
  // anders komt er een factuurnummer of iets anders als "te betalen" op de kaart.
  const tekstVoorBedrag = [
    latest.subject,
    latest.snippet,
    latest.body,
    ...conversation.flatMap((message) => [message.subject, message.body]),
  ]
    .filter((deel): deel is string => Boolean(deel))
    .join("\n");
  const nummerCijfers = (draft.invoice?.invoiceNumber ?? "").replace(/\D/g, "");
  const bedragCijfers = String(draft.invoice?.amount ?? "").replace(/\D/g, "");
  const bedragIsFactuurnummer = nummerCijfers.length >= 5 && bedragCijfers === nummerCijfers;
  const modelAmount =
    draft.invoice?.amount != null &&
    !bedragIsFactuurnummer &&
    amountAppearsInText(draft.invoice.amount, tekstVoorBedrag)
      ? draft.invoice.amount
      : undefined;

  // Een automatische incasso is geen te betalen factuur. Herstel dat hier ook
  // wanneer het model hem als factuur zag, zodat de opgeslagen rij klopt.
  const incassoVlag = incassoGemeld && (!factuurInMail || pureIncasso || modelZietIncasso);
  const incassoFeiten = incassoVlag ? incassoFeitenUitMail(incassoBron, incassoReferentie) : undefined;
  const incassoDag = incassoVlag ? incassoFeiten?.datum
    ?? incassoDatumUitMail(latest.body ?? "", incassoReferentie)
    ?? incassoDatumUitMail(latest.snippet ?? "", incassoReferentie)
    ?? incassoDatum(incassoBron, incassoReferentie)
    ?? draft.invoice?.dueDate ?? undefined : undefined;

  let invoice: InvoiceAssessment | undefined = draft.invoice
    ? {
        supplier: draft.invoice.supplier || attachmentInvoice?.supplier || counterparty.from || undefined,
        invoiceDate: draft.invoice.invoiceDate || attachmentInvoice?.invoiceDate,
        vat: draft.invoice.vat,
        lines: draft.invoice.lines,
        invoiceNumber: draft.invoice.invoiceNumber || attachmentInvoice?.invoiceNumber || undefined,
        amount: closing ?? outstanding ?? attachmentAmount ?? singleTotal ?? modelAmount ?? bodyAmount ?? attachmentInvoice?.amount ?? undefined,
        currency: draft.invoice.currency || attachmentInvoice?.currency || undefined,
        iban: draft.invoice.iban || attachmentIban || attachmentInvoice?.iban || undefined,
        dueDate: incassoDag ?? dueDateFromInvoiceText(latest.body ?? "") ?? draft.invoice.dueDate ?? attachmentInvoice?.dueDate ?? undefined,
        reference: attachmentInvoice?.reference,
        paymentStatus: draft.invoice.paymentStatus,
        paymentAdvice: draft.invoice.paymentAdvice || undefined,
        unreadAttachment: draft.invoice.unreadAttachment || undefined,
      }
    : attachmentInvoice;
  // Een bank-incassomelding is vaak geen factuur voor het model: leid de
  // crediteur, het bedrag en de incassodatum dan zelf uit de mail af, zodat
  // de incasso op de tijdlijn en onder Up to date kan verschijnen.
  if (incassoVlag) {
    const leverancier = incassoFeiten?.leverancier || invoice?.supplier || counterparty.from || undefined;
    const bedrag = invoice?.amount ?? incassoFeiten?.bedrag;
    const valuta = invoice?.currency ?? incassoFeiten?.valuta ?? (bedrag != null ? "EUR" : undefined);
    const datum = incassoDag ?? invoice?.dueDate;
    if (invoice || leverancier || bedrag != null || datum) {
      invoice = {
        ...(invoice ?? {}),
        supplier: leverancier,
        amount: bedrag,
        currency: valuta,
        dueDate: datum,
        paymentStatus: invoice?.paymentStatus ?? "unknown",
        // Een herkende incasso vraagt geen betaling van de gebruiker; zo blijft
        // normaliseerIncasso hem ook herkennen als de mail "factuur" noemt.
        paymentAdvice: "Je hoeft niets te doen; automatisch afgeschreven",
      };
    }
  }
  if (invoice && !/\d/.test(invoice.invoiceNumber ?? "")) {
    if (incassoVlag) delete invoice.invoiceNumber;
    else invoice = undefined;
  }
  const betaaldInBijlage = Boolean(invoice && !incassoVlag && attachmentShowsPaidTotal(attachmentText));
  if (invoice && betaaldInBijlage) {
    invoice = {
      ...invoice,
      paymentStatus: "paid_confirmed",
      paymentAdvice: "Al betaald volgens de bijlage; geen actie nodig.",
    };
  }
  if (!incassoVlag && draft.invoice?.paymentStatus !== "paid_confirmed" &&
      (!owner || latest.fromEmail?.toLowerCase() !== owner) &&
      (!invoice?.invoiceNumber || !tekstVoorBedrag.includes(invoice.invoiceNumber))) {
    invoice = betaalverzoekUitMail(latest) ?? invoice;
  }
  const termijnIsDeadline = Boolean(invoice && termijnDeadline && !betaaldInBijlage && !invoice.dueDate);
  if (invoice && termijnIsDeadline && termijnDeadline) {
    invoice = { ...invoice, dueDate: termijnDeadline };
  }
  const factuurZonderIncasso = Boolean(factuurInMail && !incassoVlag && invoice && invoice.paymentStatus !== "paid_confirmed");
  const classification = incassoVlag ? "waiting" : betaaldInBijlage ? "info" : invoice?.paymentRequest || factuurZonderIncasso ? "action_needed" : draft.classification;
  const consequence = draft.senderSays || draft.possibleConsequence
    ? {
        senderSays: draft.senderSays ?? undefined,
        possible: draft.possibleConsequence ?? undefined,
      }
    : undefined;
  const actieVerwacht = classification === "action_needed" || classification === "reply_needed";
  const explicieteDeadline = betaaldInBijlage ? undefined : invoice?.paymentRequest ? invoice.dueDate :
    (termijnIsDeadline ? termijnDeadline : undefined) ?? (!invoice && actieVerwacht ? deadlineUitBerichten(conversation) : undefined) ?? draft.deadline;
  const paymentFailed = meldtMislukteBetaling(latest.subject, latest.body || latest.snippet);
  const subject = capitalizeSubject(latest.subject);
  const shortSubject = invoice?.paymentRequest ? subject : draft.shortSubject;
  const shipment = mergeShipment(draft.shipment, detectShipment(latest));
  const purchase = betrouwbareAankoop(purchaseFromDraft(draft.purchase, counterparty.from || latest.from, invoiceText));
  return {
    mailbox,
    conversationId: conversationKey(latest),
    subject,
    from: counterparty.from,
    fromEmail: counterparty.fromEmail,
    link: latest.link,
    classification,
    tijdslotUur: draft.classification === "reply_needed"
      ? tijdslotUur(latest.subject + "\n" + (latest.body || latest.snippet)) : undefined,
    category: draft.category,
    shortSubject,
    shortSubjectVersion: shortSubject ? SHORT_SUBJECT_VERSION : undefined,
    footerStart: draft.footerStart || undefined,
    viaModel: draft.viaModel ?? false,
    // Een factuur volgt de uiterste betaaldatum, niet het bedrag en niet het
    // model: ver weg is 'mag', dichtbij (of onbekend) is 'moet'.
    tier: incassoVlag
      ? "mag"
      : betaaldInBijlage
        ? "hoeft_niet"
      : invoice && invoice.paymentStatus
        ? (invoiceTier(invoice, now.getTime()) ?? draft.tier)
        : draft.tier,
    nextAction: incassoVlag ? "Incasso" : betaaldInBijlage ? "Geen actie" : invoice?.paymentRequest
      ? betaalverzoekActie(invoice.amount!)
      : withInvoiceAmount(
      factuurZonderIncasso
        ? "Betaal factuur"
        : // 'Geen actie' kan niet samengaan met werk dat bij jou ligt.
          normalizeNextAction(
            geenActie(draft.nextAction) && draft.classification !== "info" && draft.classification !== "waiting"
              ? "Beoordeel deze mail"
              : draft.nextAction || "Bekijk deze mail",
            invoice?.amount,
          ),
      invoice?.amount,
      invoice?.currency,
      factuurZonderIncasso || draft.classification === "action_needed",
    ),
    priorityReason: betaaldInBijlage ? "Al betaald volgens de bijlage" : draft.priorityReason || "",
    // Geen datum in de mail? Dan hanteren we een normale reactietermijn van
    // drie dagen in plaats van een verzonnen datum. Zo blijft de pil eerlijk:
    // "over 3 dagen" en de datum eronder wijzen dezelfde kant op.
    deadlineVersion: TERMIJN_VERSION,
    deadline: incassoVlag ? undefined : explicieteDeadline ?? (actieVerwacht ? adviesDeadline(latest.receivedAt) : undefined),
    deadlineIsEstimate: !incassoVlag && !explicieteDeadline && actieVerwacht || undefined,
    incasso: incassoVlag || undefined,
    incassoDate: incassoDag,
    inboxLaten: incassoVlag && bevatLeesdocumentenBijIncasso(incassoBron) || undefined,
    relevantUntil: /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(draft.relevantUntil ?? "")
      ? draft.relevantUntil : undefined,
    paymentFailed: paymentFailed || undefined,
    consequence,
    impact: betaaldInBijlage ? undefined : draft.impact ?? undefined,
    invoice,
    preparedAction: draft.preparedAction || undefined,
    draftReply: incassoVlag ? undefined : invoice?.paymentRequest ? undefined : draft.draftReply || undefined,
    sourceMessageId: latest.id,
    // Voor weergave: het laatste bericht van de andere partij, zodat je niet je
    // eigen antwoord te zien krijgt als je de mail opent.
    counterpartyMessageId: laatsteVanAnder.id,
    receivedAt: latest.receivedAt,
    updatedAt: now.toISOString(),
    unsubscribe: unsubscribeInfo ?? undefined,
    // Bulk mail may use its leading image; anything else only a picture that
    // calls itself a logo, so a signature photo never ends up on the card.
    logoUrl: latest.bodyHtml
      ? extractLogoUrl(latest.bodyHtml, {
          requireHint: !(
            unsubscribeInfo ||
            draft.classification === "info" ||
            draft.classification === "unclassified"
          ),
        })
      : undefined,
    // De mailtekst blijft in dw_gmail_messages staan: hier zou hij elke keer
    // meegelezen en -geschreven worden met het hele statusdocument.
    hasHtml: Boolean(latest.bodyHtml),
    // The model read the mail and named shop, carrier and numbers; fall back to
    // the rules when it did not.
    shipment,
    // Iets dat gekocht is hoort bij Bestellingen, niet bij de losse berichten.
    purchase,
    payment: betaaldInBijlage
      ? {
          supplier: invoice?.supplier ?? counterparty.from,
          amount: invoice?.amount,
          currency: invoice?.currency,
          paidAt: latest.receivedAt,
          reference: invoice?.invoiceNumber,
        }
      : (paymentFailed || invoice?.paymentRequest || (invoice && invoice.paymentStatus !== "paid_confirmed")) ? undefined : detectPayment(latest) ?? undefined,
    // Geen gesprekskopie in de kaart: die werd nergens gelezen en kostte 230 KB
    // in het statusdocument. De berichten staan in dw_gmail_messages.
  };
}
