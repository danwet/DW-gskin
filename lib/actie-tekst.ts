import type { MailAssessment } from "./agent/types";

/**
 * De actieregel zoals hij op de kaart staat. Het model schrijft de actie in
 * woorden en laat het bedrag er vaak uit (het staat dan alleen in de bijlage);
 * de kaart moet het bedrag wél laten zien, want dat is wat je moet overmaken.
 */
export function actieTekst(item: MailAssessment): string {
  const actie = (item.nextAction ?? "").trim();
  const bedrag = Number(item.invoice?.amount ?? 0);
  if (!item.invoice || !Number.isFinite(bedrag) || bedrag <= 0) return actie;
  // Staat het bedrag er al in, of is het geen betaalactie? Dan niets toevoegen.
  if (/€|\beur\b/i.test(actie)) return actie;
  if (!/betaal|betalen|voldoe|maak .* over|overmaken/i.test(actie)) return actie;
  const getal = bedrag % 1 === 0 ? String(bedrag) : bedrag.toFixed(2).replace(".", ",");
  return `${actie} €${getal}`;
}
