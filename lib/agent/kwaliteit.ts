import "server-only";

import { dienstwaarschuwingTekst } from "../actie-tekst";
import { readAssessments, updateMeta, upsertAssessments } from "./store";
import type { MailAssessment } from "./types";

/** Een concrete dienst-/tegoedwaarschuwing hoort altijd urgent in beeld. */
export function dienstwaarschuwingPatch(item: MailAssessment, extraTekst = ""): Partial<MailAssessment> | null {
  // Een incasso-kaart hoort in de incassoflow. Dit patchen naar
  // action_needed/Waarschuwing liet incasso staan en maakte hem daardoor
  // onvindbaar in zowel de acties als de incassolijst.
  if (item.incasso) return null;
  if (item.archivedAt || item.handledByUser || item.handledAt || item.savedAt || item.focusCorrectie) return null;
  const tekst = [
    item.subject,
    item.shortSubject,
    item.nextAction,
    item.priorityReason,
    item.impact,
    extraTekst,
  ].join("\n");
  const waarschuwing = dienstwaarschuwingTekst(tekst);
  if (!waarschuwing) return null;
  if (
    item.classification === "action_needed" &&
    item.tier === "moet" &&
    item.nextAction === "Waarschuwing" &&
    item.priorityReason === waarschuwing.priorityReason &&
    item.impact === waarschuwing.impact
  ) return null;
  return {
    classification: "action_needed",
    tier: "moet",
    nextAction: "Waarschuwing",
    priorityReason: waarschuwing.priorityReason,
    impact: waarschuwing.impact,
    category: !item.category || item.category === "other" ? "admin" : item.category,
    preparedAction: item.preparedAction || "Actie voorbereid",
  };
}

export async function herstelDienstwaarschuwingen(items: MailAssessment[]): Promise<number> {
  const nu = new Date().toISOString();
  const aanpassingen: MailAssessment[] = [];
  for (const item of items) {
    const patch = dienstwaarschuwingPatch(item);
    if (!patch) continue;
    Object.assign(item, patch, { updatedAt: nu });
    aanpassingen.push({ ...item });
  }
  if (aanpassingen.length > 0) await upsertAssessments(aanpassingen);
  return aanpassingen.length;
}

/**
 * Een controle ronde over de kaarten: de agent kijkt zelf of de regels zijn
 * gevolgd en repareert wat duidelijk fout is. Geen model nodig — alleen
 * controles die objectief te toetsen zijn, zodat een lange afzendernaam of een
 * ontbrekende korte titel zichzelf herstelt in plaats van de gebruiker erop te
 * laten stuiten.
 */

/** Langer dan dit past niet op een kaart of in de mobiele lijst. */
const MAX_NAAM = 42;
const MAX_TITEL = 60;

/** "J.E. Huurdeman, tandarts mw. J.P. Moransard, tandarts" → "J.E. Huurdeman, tandarts". */
function korteNaam(naam: string): string {
  const schoon = naam.replace(/\s+/g, " ").trim();
  if (schoon.length <= MAX_NAAM) return schoon;
  const delen = schoon.split(", ");
  if (delen.length >= 2) {
    // Alleen het eerste woord van het tweede deel: de rol ("tandarts"), niet de
    // namen van de behandelaars die erachter staan.
    const rol = delen[1].split(" ")[0];
    const kort = `${delen[0]}, ${rol}`;
    if (kort.length <= MAX_NAAM) return kort;
    return delen[0].slice(0, MAX_NAAM).trim();
  }
  return schoon.slice(0, MAX_NAAM).trim();
}

function korteTitel(tekst: string): string {
  const schoon = tekst.replace(/\s+/g, " ").trim();
  if (schoon.length <= MAX_TITEL) return schoon;
  return `${schoon.slice(0, MAX_TITEL - 1).trimEnd()}…`;
}

export type Kwaliteitsverslag = {
  at: string;
  gecontroleerd: number;
  gerepareerd: number;
  voorbeelden: string[];
};

/** Loopt de kaarten na en repareert wat aantoonbaar tegen de regels is. */
export async function controleerKaarten(limit = 300): Promise<Kwaliteitsverslag> {
  const items = (await readAssessments()).slice(0, limit);
  const aanpassingen: MailAssessment[] = [];
  const voorbeelden: string[] = [];

  for (const item of items) {
    const update: MailAssessment = { ...item };
    let gewijzigd = false;

    // 1. Afzender en leverancier kort houden.
    if (item.from && item.from.length > MAX_NAAM) {
      update.from = korteNaam(item.from);
      gewijzigd = true;
      voorbeelden.push(`afzender ingekort: ${item.from} → ${update.from}`);
    }
    if (item.invoice?.supplier && item.invoice.supplier.length > MAX_NAAM) {
      update.invoice = { ...item.invoice, supplier: korteNaam(item.invoice.supplier) };
      gewijzigd = true;
    }

    // 2. Een korte titel hoort er altijd te zijn, en niet te lang.
    if (!item.shortSubject) {
      update.shortSubject = korteTitel(item.subject ?? "");
      gewijzigd = true;
    } else if (item.shortSubject.length > MAX_TITEL) {
      update.shortSubject = korteTitel(item.shortSubject);
      gewijzigd = true;
    }

    // 3. Geen plaatsvervanger als actie als er niets gevraagd wordt.
    if (/^beoordeel deze mail\.?$/i.test((item.nextAction ?? "").trim())) {
      if (item.classification === "info" || item.classification === "waiting") {
        update.nextAction = "Geen actie";
        gewijzigd = true;
        voorbeelden.push(`actie opgeschoond: ${item.subject?.slice(0, 30)}`);
      }
    }

    // 4. Een factuurnummer is geen bedrag. Het model las "26134502" (het
    // factuurnummer) als € 26.134.502,00; zo'n bedrag hoort nooit op een kaart.
    const nummerCijfers = (item.invoice?.invoiceNumber ?? "").replace(/\D/g, "");
    const bedragCijfers = String(item.invoice?.amount ?? "").replace(/\D/g, "");
    const onwaarschijnlijkBedrag =
      item.invoice?.amount != null &&
      (item.invoice.amount >= 1_000_000 ||
        (nummerCijfers.length >= 5 && bedragCijfers === nummerCijfers));
    if (onwaarschijnlijkBedrag && item.invoice) {
      update.invoice = { ...item.invoice, amount: undefined };
      gewijzigd = true;
      voorbeelden.push(`bedrag onwaarschijnlijk: ${item.invoice?.amount} bij ${item.from?.slice(0, 20)}`);
    }

    // 5. Een waarschuwing dat een dienst stopt of een accounttegoed leeg raakt,
    // hoort nooit als informatieve "Geen actie"-mail te blijven staan.
    const waarschuwing = dienstwaarschuwingPatch(item);
    if (waarschuwing) {
      Object.assign(update, waarschuwing);
      gewijzigd = true;
      voorbeelden.push(`waarschuwing hersteld: ${item.subject?.slice(0, 40)}`);
    }

    if (gewijzigd) {
      update.updatedAt = new Date().toISOString();
      aanpassingen.push(update);
    }
  }

  if (aanpassingen.length > 0) await upsertAssessments(aanpassingen);

  const verslag: Kwaliteitsverslag = {
    at: new Date().toISOString(),
    gecontroleerd: items.length,
    gerepareerd: aanpassingen.length,
    voorbeelden: voorbeelden.slice(0, 5),
  };
  await updateMeta({ kwaliteit: verslag }).catch(() => null);
  return verslag;
}
