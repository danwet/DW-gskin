import "server-only";
import { askModel, askModelMetBeeld } from "@/lib/agent/classify";
import { agentInstructiesBlok, werkafsprakenSectie, type PersoonlijkeInstructies } from "@/lib/persoonlijke-instructies";

function instructiesBlok(instructies?: PersoonlijkeInstructies | null): string {
  if (!instructies) return "";
  return agentInstructiesBlok({
    ...instructies,
    werkafspraken: werkafsprakenSectie(instructies.werkafspraken, ["Algemeen en veiligheid", "Factuur en bonnetje uitlezen"]),
  });
}

import { loadAgentConfig } from "@/lib/agent/config";
import { leegBonnetje, type BonnetjeGegevens, type BonnetjeRegel } from "./bonnetje";

const SYSTEM = `Je leest één kassabon, bonnetje of banktransactie-screenshot en haalt de belangrijke gegevens eruit. Antwoord met precies deze JSON:
{"bedrijfsnaam":"","adres":"","woonplaats":"","telefoon":"","datum":"YYYY-MM-DD of \"\"","bonnummer":"","pasnummer":"","betaalmethode":"","lines":[{"description":"","amount":0}],"totaal":0 of null,"valuta":"EUR","btw":null}
Regels:
- Het kan gaan om een gewone kassabon, maar ook om een screenshot van een bankafschrift of betaalbevestiging (bijv. Knab, ING, Rabobank, ABN AMRO, BNG, bunq, Apple Pay, iDEAL).
- Bij een banktransactie: neem de winkel/het bedrijf uit de transactietitel en uit de omschrijving, niet de rekeninghouder of de bank. "Van", "Knab Betaalrekening", IBAN en de naam van de rekeninghouder horen NIET bij de bedrijfsnaam.
- Strip betaalkaart-/netwerkprefixen uit de bedrijfsnaam, zoals "BNG*", "BETAAL*", "POS*", "SEPA*" of "IDEAL*". Voorbeeld: "BNG*Parkeergarage Pape" wordt "Parkeergarage Pape".
- woonplaats en adres: haal ze uit de omschrijving of het adresblok, bijvoorbeeld "UTRECHT NL" wordt woonplaats "Utrecht". Verzin niets; laat leeg wat ontbreekt.
- datum: bij voorkeur de valutadatum of transactiedatum, anders de datum in de omschrijving. Zet hem om naar YYYY-MM-DD. Voorbeeld: "15 december 2026" of "15-12-2026" wordt "2026-12-15".
- bonnummer: het bon-, kassa-, transactie- of referentienummer. Bij een bankomschrijving is dat bijvoorbeeld de waarde achter "Term:" (bijv. "CT480561"). Verwar dit niet met het pasnummer.
- pasnummer: het pasnummer als dat genoemd wordt, bijvoorbeeld achter "Pas:" (bijv. "1270"). Anders leeg.
- betaalmethode: bijvoorbeeld "Apple Pay", "iDEAL", "pin", "creditcard" of "betaalautomaat" als dat vermeld staat. Anders leeg.
- lines bevat de gekochte producten/diensten met omschrijving en bedrag per regel. Bij een banktransactie zonder losse productregels: maak één regel met de bedrijfsnaam of omschrijving en het totaalbedrag.
- totaal is het eindtotaal dat betaald is, inclusief btw. Bij een bankafschrift staat er vaak een minteken voor het bedrag (bijv. "- € 11,95"); geef het bedrag positief terug als 11.95.
- valuta is EUR, USD, GBP enz. Standaard EUR.
- btw is het totaalbedrag aan btw als dat apart vermeld staat, anders null.
- Geef alleen de JSON terug, zonder uitleg of tekst eromheen.`;

type AiBonnetje = {
  bedrijfsnaam?: unknown;
  adres?: unknown;
  woonplaats?: unknown;
  telefoon?: unknown;
  datum?: unknown;
  bonnummer?: unknown;
  lines?: unknown;
  totaal?: unknown;
  valuta?: unknown;
  btw?: unknown;
  pasnummer?: unknown;
  betaalmethode?: unknown;
};

function tekst(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function bedrag(value: unknown, nul = false): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const getal = Math.abs(value);
    if (!nul || getal > 0) return Math.round(getal * 100) / 100;
  }
  const schoon = tekst(value).replace(/[^\d.,-]/g, "");
  if (!schoon) return null;
  const genormaliseerd = schoon.replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const getal = Math.abs(Number(genormaliseerd));
  if (!Number.isFinite(getal) || (nul && getal === 0)) return null;
  return Math.round(getal * 100) / 100;
}

function datum(value: unknown): string {
  const text = tekst(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(text);
  if (!m) return "";
  let jaar = Number(m[3]);
  if (jaar < 100) jaar += 2000;
  return `${jaar}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function regels(value: unknown): BonnetjeRegel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const regel = item as { description?: unknown; omschrijving?: unknown; amount?: unknown; bedrag?: unknown };
    const omschrijving = tekst(regel.description) || tekst(regel.omschrijving);
    if (!omschrijving) return [];
    const amount = bedrag(regel.amount ?? regel.bedrag);
    return [{ description: omschrijving.slice(0, 240), ...(amount != null ? { amount } : {}) }];
  }).slice(0, 100);
}

function schoonBedrijfsnaam(waarde: string): string {
  return waarde
    .replace(/^(?:BNG|ING|RABO|ABN|SNS|ASN|TRIODOS|BUNQ|KNAB|BETAAL|POS|SEPA|IDEAL|APPLE PAY|PAYPAL|PIN|CC)\s*\*\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function naarBonnetje(parsed: AiBonnetje): BonnetjeGegevens | null {
  const bedrijfsnaam = schoonBedrijfsnaam(tekst(parsed.bedrijfsnaam));
  const totaal = bedrag(parsed.totaal, true);
  const lines = regels(parsed.lines);
  if (!lines.length && totaal != null) {
    lines.push({ description: bedrijfsnaam || "Betaling", amount: totaal });
  }
  const uitkomst: BonnetjeGegevens = {
    bedrijfsnaam,
    adres: tekst(parsed.adres).slice(0, 240),
    woonplaats: tekst(parsed.woonplaats).slice(0, 120),
    telefoon: tekst(parsed.telefoon).slice(0, 80),
    datum: datum(parsed.datum),
    bonnummer: tekst(parsed.bonnummer).slice(0, 120),
    pasnummer: tekst(parsed.pasnummer).slice(0, 40),
    betaalmethode: tekst(parsed.betaalmethode).slice(0, 80),
    lines,
    totaal,
    valuta: (tekst(parsed.valuta).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "EUR"),
    btw: bedrag(parsed.btw),
  };
  if (!uitkomst.bedrijfsnaam && !uitkomst.bonnummer && uitkomst.totaal == null && !uitkomst.lines.length) return null;
  return uitkomst;
}

/** Eenvoudige terugval als er geen model is geconfigureerd of het model faalt. */
export function leesBonnetjeUitTekst(text: string): BonnetjeGegevens | null {
  const schoon = text.replace(/\r/g, "").trim();
  if (!schoon) return null;
  const lijnen = schoon.split(/\n+/).map(regel => regel.trim()).filter(Boolean);
  const resultaat = leegBonnetje();
  const datumMatch = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(schoon);
  if (datumMatch) resultaat.datum = datum(datumMatch[0]);
  const termMatch = /\bTerm:\s*([A-Za-z0-9-]+)/i.exec(schoon);
  if (termMatch) resultaat.bonnummer = termMatch[1].slice(0, 120);
  const pasMatch = /\bPas:\s*([A-Za-z0-9-]+)/i.exec(schoon);
  if (pasMatch) resultaat.pasnummer = pasMatch[1].slice(0, 40);
  if (/Apple Pay/i.test(schoon)) resultaat.betaalmethode = "Apple Pay";
  else if (/iDEAL/i.test(schoon)) resultaat.betaalmethode = "iDEAL";
  resultaat.bedrijfsnaam = schoonBedrijfsnaam(lijnen[0] ?? "");
  const ruweRegels: BonnetjeRegel[] = [];
  for (const regel of lijnen.slice(1)) {
    if (/^(?:totaal|total|te betalen|eindtotaal|btw|subtotaal|pin|contant|bedankt)/i.test(regel)) {
      if (/^(?:totaal|total|te betalen|eindtotaal)/i.test(regel)) {
        const bedragen = regel.match(/-?\d+(?:[.,]\d{2})/g);
        if (bedragen?.length) resultaat.totaal = bedrag(bedragen[bedragen.length - 1], true);
      }
      continue;
    }
    const match = /^(.+?)\s+([€$£]?\s*-?\d+(?:[.,]\d{2}))\s*$/.exec(regel);
    if (match) {
      const amount = bedrag(match[2]);
      if (match[1].trim() && amount != null) ruweRegels.push({ description: match[1].trim().slice(0, 240), amount });
    }
  }
  resultaat.lines = ruweRegels.slice(0, 100);
  if (!resultaat.lines.length && resultaat.totaal != null) {
    resultaat.lines.push({ description: resultaat.bedrijfsnaam || "Betaling", amount: resultaat.totaal });
  }
  if (!resultaat.bedrijfsnaam && !resultaat.totaal && !resultaat.lines.length && !resultaat.datum) return null;
  return resultaat;
}

/** Laat het model de tekst van een bonnetje lezen. */
export async function leesBonnetjeMetModel(text: string, instructies?: PersoonlijkeInstructies | null): Promise<BonnetjeGegevens | null> {
  const schoon = text.replace(/\r/g, "").trim();
  if (schoon.length < 5) return null;
  const config = await loadAgentConfig().catch(() => null);
  const provider = config?.defaultProvider ?? "openai";
  const entry = config?.providers?.[provider];
  if (!entry?.apiKey) return leesBonnetjeUitTekst(schoon);
  try {
    const antwoord = await askModel({
      provider,
      apiKey: entry.apiKey,
      model: entry.model,
      system: SYSTEM + instructiesBlok(instructies),
      user: schoon.slice(0, 12_000),
      maxTokens: 1200,
    });
    const start = antwoord.indexOf("{");
    const eind = antwoord.lastIndexOf("}");
    if (start < 0 || eind <= start) return leesBonnetjeUitTekst(schoon);
    return naarBonnetje(JSON.parse(antwoord.slice(start, eind + 1)) as AiBonnetje) ?? leesBonnetjeUitTekst(schoon);
  } catch {
    return leesBonnetjeUitTekst(schoon);
  }
}

/** Laat het model de foto van een bonnetje zelf lezen. */
export async function leesBonnetjeFotoMetModel(buffer: Buffer, mime: string, instructies?: PersoonlijkeInstructies | null): Promise<BonnetjeGegevens | null> {
  const config = await loadAgentConfig().catch(() => null);
  const provider = config?.defaultProvider ?? "openai";
  const entry = config?.providers?.[provider];
  if (!entry?.apiKey) return null;
  try {
    const antwoord = await askModelMetBeeld({
      provider,
      apiKey: entry.apiKey,
      model: entry.model,
      system: SYSTEM + instructiesBlok(instructies),
      user: "Lees het bonnetje op deze foto en geef de JSON terug.",
      afbeelding: { mime, base64: buffer.toString("base64") },
      maxTokens: 1200,
    });
    const start = antwoord.indexOf("{");
    const eind = antwoord.lastIndexOf("}");
    if (start < 0 || eind <= start) return null;
    return naarBonnetje(JSON.parse(antwoord.slice(start, eind + 1)) as AiBonnetje);
  } catch {
    return null;
  }
}
