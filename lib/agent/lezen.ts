import { dashboardDate, shiftDag } from "../tasks/day";
import type { MailAssessment } from "./types";

/**
 * "Even lezen": informatieve mail die nú relevant is, maar vanzelf vervalt.
 * De beoordeling is bewust regelgebaseerd en niet van een model afhankelijk,
 * zodat de lijst ook op de telefoon klopt als de Mac uit staat.
 *
 * Relevantie volgt de gebeurtenis in de mail: een datum (en tijd als die er
 * staat) uit het onderwerp, of het veld `relevantUntil` dat het cloudmodel bij
 * de beoordeling invulde. Zonder datum telt de mail 36 uur na ontvangst.
 */

const MAANDEN = [
  "januari", "februari", "maart", "april", "mei", "juni",
  "juli", "augustus", "september", "oktober", "november", "december",
];

/** Amsterdamse klok als "YYYY-MM-DD HH:MM", zodat strings vergeleken kunnen worden. */
function amsterdamMoment(moment: number | Date): string {
  const onderdelen = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Amsterdam",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(moment instanceof Date ? moment : new Date(moment));
  const deel = Object.fromEntries(onderdelen.map(({ type, value }) => [type, value]));
  return `${deel.year}-${deel.month}-${deel.day} ${deel.hour}:${deel.minute}`;
}

/** Telt minuten op bij een losse datum/tijd; blijft in de Amsterdamse wandklok. */
function plusMinuten(datum: string, tijd: string, minuten: number): string {
  const [jaar, maand, dag] = datum.split("-").map(Number);
  const [uur, minuut] = tijd.split(":").map(Number);
  const totaal = new Date(Date.UTC(jaar, maand - 1, dag, uur, minuut + minuten));
  const j = totaal.getUTCFullYear();
  const m = String(totaal.getUTCMonth() + 1).padStart(2, "0");
  const d = String(totaal.getUTCDate()).padStart(2, "0");
  const u = String(totaal.getUTCHours()).padStart(2, "0");
  const mi = String(totaal.getUTCMinutes()).padStart(2, "0");
  return `${j}-${m}-${d} ${u}:${mi}`;
}

/**
 * Het moment waarop een mail over een gebeurtenis zijn nut verliest. Een
 * ochtenddienst is 's middags voorbij, dus zonder bekend tijdstip vervalt de
 * mail om 13:30 op die dag; met tijdstip negentig minuten daarna.
 */
function momentVanDatum(datum: string, tijd?: string): string {
  return tijd ? plusMinuten(datum, tijd, 90) : plusMinuten(datum, "13:30", 0);
}

function jaarKiezen(dag: number, maand: number, vandaag: string, jaar?: number): string {
  const vandaagDatum = new Date(`${vandaag}T12:00:00Z`);
  const kandidaat = (gekozen: number) => `${gekozen}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
  if (jaar) return kandidaat(jaar < 100 ? 2000 + jaar : jaar);
  let uit = kandidaat(vandaagDatum.getUTCFullYear());
  if (Date.parse(uit) < Date.parse(vandaag) - 180 * 86_400_000) {
    uit = kandidaat(vandaagDatum.getUTCFullYear() + 1);
  }
  return uit;
}

export function datumUitTekst(tekst: string, vandaag: string): { datum: string; tijd?: string } | null {
  const plat = tekst.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const tijdMatch = /\b(\d{1,2})[:.](\d{2})(?:\s*uur)?\b/.exec(plat);
  const tijd = tijdMatch && Number(tijdMatch[1]) < 24 && Number(tijdMatch[2]) < 60
    ? `${tijdMatch[1].padStart(2, "0")}:${tijdMatch[2]}` : undefined;
  const metMaand = new RegExp(`\\b(\\d{1,2})\\s+(${MAANDEN.join("|")})\\.?\\s*(\\d{2,4})?`).exec(plat);
  if (metMaand) {
    const dag = Number(metMaand[1]);
    const maand = MAANDEN.indexOf(metMaand[2]) + 1;
    if (dag >= 1 && dag <= 31 && maand >= 1) {
      return { datum: jaarKiezen(dag, maand, vandaag, metMaand[3] ? Number(metMaand[3]) : undefined), tijd };
    }
  }
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(plat);
  if (iso) return { datum: `${iso[1]}-${iso[2]}-${iso[3]}`, tijd };
  if (/\bovermorgen\b/.test(plat)) return { datum: shiftDag(vandaag, 2), tijd };
  if (/\bmorgen(?:dag)?\b/.test(plat)) return { datum: shiftDag(vandaag, 1), tijd };
  if (/\bvandaag\b/.test(plat)) return { datum: vandaag, tijd };
  return null;
}

function momentUitVeld(waarde: string | undefined): string | null {
  if (!waarde) return null;
  const schoon = waarde.trim();
  // "YYYY-MM-DDTHH:MM" is een Amsterdamse wandkloktijd van het model.
  const datumTijd = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(schoon);
  if (datumTijd) return `${datumTijd[1]} ${datumTijd[2]}:${datumTijd[3]}`;
  const alleenDatum = /^(\d{4}-\d{2}-\d{2})$/.exec(schoon);
  if (alleenDatum) return momentVanDatum(alleenDatum[1]);
  const tijd = Date.parse(schoon);
  return Number.isFinite(tijd) ? amsterdamMoment(tijd) : null;
}

export type LeesKandidaat = { item: MailAssessment; moment: string; wanneer: string };

/**
 * Zet het Amsterdamse moment ("YYYY-MM-DD HH:MM") om in een epoch, zodat
 * secties met een uiterste datum erop kunnen sorteren. Het verschil van een
 * uur door zomer-/wintertijd is voor de volgorde niet van belang.
 */
export function momentEpoch(moment: string): number {
  return Date.parse(moment.replace(" ", "T") + ":00+01:00");
}

export function leesKandidaten(items: MailAssessment[], klok: number): LeesKandidaat[] {
  const nu = amsterdamMoment(klok);
  const vandaag = dashboardDate(new Date(klok));
  const morgen = shiftDag(vandaag, 1);
  const grens = shiftDag(vandaag, 3);
  return items.flatMap(item => {
    if (item.classification !== "info" || item.category === "newsletter") return [];
    if (item.invoice || item.payment) return [];
    if (item.archivedAt || item.savedAt || item.handledAt || item.handledByUser) return [];
    if (item.snoozedUntil && Date.parse(item.snoozedUntil) > klok) return [];
    if (item.mailbox === "fixtures") return [];
    const tekst = [item.subject, item.shortSubject, item.nextAction].join(" ");
    const gevonden = datumUitTekst(tekst, vandaag);
    const moment = momentUitVeld(item.relevantUntil) ?? (gevonden ? momentVanDatum(gevonden.datum, gevonden.tijd) : null);
    // Alleen mail met een echt moment hoort hier: een losse infomail is geen
    // "even lezen" maar blijft in Overig staan.
    if (!moment || moment <= nu) return [];
    if (gevonden && gevonden.datum > grens) return [];
    const dagen = gevonden ? Math.round((Date.parse(gevonden.datum) - Date.parse(vandaag)) / 86_400_000) : 0;
    const wanneer = !gevonden ? "" : gevonden.datum === vandaag ? "vandaag" :
      gevonden.datum === morgen ? "morgen" : `over ${dagen} dagen`;
    return [{ item, moment, wanneer }];
  }).sort((a, b) => a.moment.localeCompare(b.moment) ||
    Date.parse(b.item.receivedAt) - Date.parse(a.item.receivedAt)).slice(0, 3);
}
