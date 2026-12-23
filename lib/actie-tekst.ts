import type { MailAssessment } from "./agent/types";

/**
 * De actieregel zoals hij op de kaart staat. Het model schrijft de actie in
 * woorden en laat het bedrag er vaak uit (het staat dan alleen in de bijlage);
 * de kaart moet het bedrag wél laten zien, want dat is wat je moet overmaken.
 */

const GEEN_ACTIE = /^\s*(geen actie|no action|niets te doen|niets|none)\s*[.!]?\s*$/i;
const DIENSTWAARSCHUWING_BRON = [
  String.raw`(?:account|credit|api|prepaid|wallet|usage)?\s*balance\b[^.!?\n]{0,140}\b(?:low|below|empty|zero|insufficient|depleted|negative|0(?:[.,]\d{2})?)\b`,
  String.raw`\bbelow\s+(?:the\s+)?(?:alert|warning|minimum|low[- ]balance)\s+threshold\b`,
  String.raw`\b(?:saldo|tegoed|krediet)\b[^.!?\n]{0,120}\b(?:laag|leeg|onvoldoende|negatief|bijna\s+op)\b`,
  String.raw`\b(?:saldo|tegoed|krediet)\s+(?:is\s+|was\s+|raakt\s+|wordt\s+)?(?:bijna\s+)?op\b`,
  String.raw`\b(?:service|services|api|access|account|toegang|dienst|werk)\b[^.!?\n]{0,120}\b(?:stop(?:s|ped|ping)?|paused|suspended|interrupted|unavailable|onderbroken|stopt|gepauzeerd|opgeschort)\b`,
  String.raw`\b(?:exceeded|overschreden)\b[^.!?\n]{0,50}\b(?:limit|limiet|quota)\b`,
  String.raw`\b(?:will|wordt)\b[^.!?\n]{0,50}\b(?:paused|gepauzeerd|suspended|opgeschort)\b`,
].join("|");
const WAARSCHUWING = new RegExp(
  `approaching your limits|usage at \\d+%|free tier|service disruption|will be paused|worden .* gepauzeerd|limiet bijna|quota|bijna aan je limiet|${DIENSTWAARSCHUWING_BRON}`,
  "i",
);
const DIENSTWAARSCHUWING = new RegExp(DIENSTWAARSCHUWING_BRON, "i");

/** Een concrete waarschuwing dat een account/dienst stopt of beperkt raakt. */
export function isDringendeDienstwaarschuwing(tekst: string): boolean {
  return DIENSTWAARSCHUWING.test(tekst || "");
}

export function dienstwaarschuwingTekst(tekst: string): { priorityReason: string; impact: string } | null {
  if (!isDringendeDienstwaarschuwing(tekst)) return null;
  const saldo = /balance|saldo|tegoed|krediet|top[- ]?up|alert\s*threshold|alertdrempel/i.test(tekst);
  return saldo
    ? { priorityReason: "Saldo laag, top-up nodig", impact: "Dienst stopt zonder top-up" }
    : { priorityReason: "Dienst stopt of wordt beperkt", impact: "Dienst stopt of wordt beperkt" };
}

const BEVEILIGING =
  /security alert|beveiligings|beveiliging|wachtwoord|verificatie|inlog|login|sign-?in|aanmelding|oauth|nieuwe apparaat|onbekend apparaat|verdachte|twee-staps|2fa|toegang tot je account|inbraak/i;

/**
 * Een beveiligingsmelding (nieuwe login, wachtwoord, gekoppelde app, verdachte
 * activiteit) leest niet als "geen actie": er valt wél iets te doen — opletten.
 */

/** Een factuur in Declareren met het bedrag: "Declareer € 245,15". */
/**
 * Actielabels zijn korte opdrachten en eindigen niet op een punt (behalve als
 * het hele label uit leestekens bestaat).
 */
const ACTIE_VERKORTINGEN: readonly [RegExp, string][] = [
  [/\bcreditcard[\s-]*rekening\b/gi, "rekening"],
];

/** Kies de kortste vorm die dezelfde handeling beschrijft. */
export function kortsteActieVorm(actie: string): string {
  return ACTIE_VERKORTINGEN
    .reduce((tekst, [patroon, vervanging]) => tekst.replace(patroon, vervanging), actie)
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function schoneActie(tekst: string | null | undefined): string {
  const schoon = (tekst ?? "").trim().replace(/\.$/, "");
  // "Beantwoord e-mail"/"Beantwoord vacaturemail" zegt niet wát je moet doen;
  // zo'n mail stelt een vraag. Vang ook modelvariaties met extra woorden.
  if (/^(?:beantwoord|antwoord|reageer\s+op)\s+(?:(?:de|het|je|jouw|haar|zijn)\s+)?(?:[\w-]+\s+)*[\w-]*(?:e-?mail|mail|bericht|vraag)$/i.test(schoon)) {
    return "Beantwoord vraag";
  }
  return kortsteActieVorm(schoon);
}

export function declareerTekst(item: MailAssessment): string | null {
  if (item.declaration !== "pending") return null;
  const bedrag = Number(item.invoice?.amount);
  if (!Number.isFinite(bedrag) || bedrag <= 0) return item.bonnetje ? "Declareer bonnetje" : "Declareer factuur";
  const getal = bedrag % 1 === 0 ? String(bedrag) : bedrag.toFixed(2).replace(".", ",");
  return `Declareer € ${getal}`;
}


/** Een te betalen factuur met het bedrag: "Betaal € 172,23". */
export function betaalTekst(item: MailAssessment): string | null {
  if (item.declaration === "pending") return null;
  const bedrag = Number(item.invoice?.amount);
  if (!item.invoice || !Number.isFinite(bedrag) || bedrag <= 0) return null;
  const actie = (item.nextAction ?? "").trim();
  if (!/betaal|betalen|voldoe|maak .* over|overmaken/i.test(actie)) return null;
  const getal = bedrag % 1 === 0 ? String(bedrag) : bedrag.toFixed(2).replace(".", ",");
  return `Betaal €${item.invoice.paymentRequest ? "" : " "}${getal}`;
}

export function veiligheidsActie(item: MailAssessment): string | null {
  const actie = (item.nextAction ?? "").trim();
  if (!GEEN_ACTIE.test(actie)) return null;
  const tekst = `${item.subject ?? ""} ${item.nextAction ?? ""}`;
  return BEVEILIGING.test(tekst) || WAARSCHUWING.test(tekst) ? "Waarschuwing" : null;
}

/** Heeft deze mail echt geen actie voor de gebruiker? */
export function heeftGeenActie(item: MailAssessment): boolean {
  return GEEN_ACTIE.test((item.nextAction ?? "").trim());
}

/** Een betekenisvol label voor mail zonder actie, in plaats van "Geen actie". */
export function informatieLabel(item: MailAssessment): string {
  if (item.category === "newsletter" || item.unsubscribe) return "Nieuwsbrief";
  if (item.category === "appointment") return "Afspraak";
  if (item.shipment) return "Bestelling";
  if (item.purchase || item.payment) return "Bevestiging";
  // Een afzender als no-reply@ of nieuws@ is vrijwel altijd een nieuwsbrief.
  const afzender = `${item.fromEmail ?? ""} ${item.from ?? ""}`.toLowerCase();
  if (/no-?reply|noreply|nieuwsbrief|newsletter|digest|mailing|redactie/.test(afzender)) return "Nieuwsbrief";
  return "Ter informatie";
}

export function actieTekst(item: MailAssessment): string {
  const veilig = veiligheidsActie(item);
  if (veilig) return veilig;
  // Een factuur komt pas in Declareren als hij al betaald is; de actie is dan
  // declareren (met bedrag), niet betalen.
  const declareer = declareerTekst(item);
  if (declareer) return declareer;
  if (heeftGeenActie(item)) return informatieLabel(item);
  const ruw = (item.nextAction ?? "").trim();
  // Op de kaart is "Betaal €213" genoeg; "Betaal factuur €213" is te lang.
  const actie = schoneActie(ruw.replace(/^betaal\s+(?:de\s+)?factuur\b/i, "Betaal"));
  const bedrag = Number(item.invoice?.amount ?? 0);
  if (!item.invoice || !Number.isFinite(bedrag) || bedrag <= 0) return actie;
  // Staat het bedrag er al in, of is het geen betaalactie? Dan niets toevoegen.
  if (/€|\beur\b/i.test(actie)) return actie;
  if (!/betaal|betalen|voldoe|maak .* over|overmaken/i.test(actie)) return actie;
  const getal = bedrag % 1 === 0 ? String(bedrag) : bedrag.toFixed(2).replace(".", ",");
  return `${actie} €${getal}`;
}
