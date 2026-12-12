import type { MailAssessment } from "./types";

export function leverancierSleutel(item: MailAssessment) {
  return item.invoice?.supplier?.trim().toLowerCase() ?? "";
}

export function factuurSleutel(item: MailAssessment) {
  const nummer = item.invoice?.invoiceNumber?.trim().toLowerCase();
  const leverancier = leverancierSleutel(item);
  return leverancier && nummer ? `${leverancier}::${nummer}` : "";
}

/**
 * One card per invoice: a supplier that chases the same invoice in several
 * mails (reminder, final notice) must not fill the overview twice. The newest
 * message wins.
 */
/**
 * Dezelfde factuur in meerdere mails (origineel + herinnering): de nieuwste
 * mail wint, maar wat die mail niet noemt (zoals het IBAN voor de betaal-QR)
 * vullen we aan uit de andere mail over dezelfde factuur.
 */
function voegFactuurSamen(nieuw: MailAssessment, oud: MailAssessment): MailAssessment {
  if (!oud.invoice) return nieuw;
  const samen = { ...oud.invoice } as unknown as Record<string, unknown>;
  for (const [sleutel, waarde] of Object.entries(nieuw.invoice ?? {})) {
    if (waarde !== undefined && waarde !== null && waarde !== "") samen[sleutel] = waarde;
  }
  return { ...nieuw, invoice: samen as unknown as MailAssessment["invoice"] };
}

export function dedupeInvoices(items: MailAssessment[]): MailAssessment[] {
  const byInvoice = new Map<string, number>();
  const out: MailAssessment[] = [];

  for (const item of items) {
    const key = factuurSleutel(item);
    if (!key) {
      out.push(item);
      continue;
    }
    const existingIndex = byInvoice.get(key);
    if (existingIndex === undefined) {
      byInvoice.set(key, out.length);
      out.push(item);
      continue;
    }
    // Same invoice seen before: keep whichever message is newer, met de
    // ontbrekende factuurgegevens uit de andere mail erbij.
    const bestaand = out[existingIndex];
    const nieuwer = Date.parse(item.receivedAt) > Date.parse(bestaand.receivedAt) ? item : bestaand;
    const ouder = nieuwer === item ? bestaand : item;
    out[existingIndex] = voegFactuurSamen(nieuwer, ouder);
  }
  return out;
}
