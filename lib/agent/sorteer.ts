import type { MailAssessment } from "./types";
import { cardTier } from "./focus-tab";

/**
 * Volgorde binnen een focus-tab: wat het eerst moet, staat bovenaan. Een kaart
 * zonder datum of met een datum ver weg (volgende maand) zakt naar onderen.
 */

type Rang = 0 | 1 | 2;
const RANG: Record<"urgent" | "later" | "info", Rang> = { urgent: 0, later: 1, info: 2 };

/** De eerstvolgende datum die iets van je vraagt: deadline of vervaldatum. */
function uitersteDatum(item: MailAssessment): number {
  const kandidaten = [item.deadline, item.invoice?.dueDate].filter(
    (datum): datum is string => Boolean(datum),
  );
  let vroegst = Number.POSITIVE_INFINITY;
  for (const datum of kandidaten) {
    const tijd = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(datum) ? `${datum}T23:59:59` : datum);
    if (Number.isFinite(tijd) && tijd < vroegst) vroegst = tijd;
  }
  return vroegst;
}

export function sorteerOpUrgentie(items: MailAssessment[], nowMs = Date.now()): MailAssessment[] {
  return [...items].sort((a, b) => {
    const datumA = uitersteDatum(a);
    const datumB = uitersteDatum(b);
    // Eerder = hoger. Kaarten zonder datum (oneindig) staan onderaan.
    if (datumA !== datumB) return datumA - datumB;
    const rangA = RANG[cardTier(a, nowMs) as "urgent" | "later" | "info"];
    const rangB = RANG[cardTier(b, nowMs) as "urgent" | "later" | "info"];
    if (rangA !== rangB) return rangA - rangB;
    // Zelfde urgentie: de nieuwste eerst, zoals voorheen.
    return Date.parse(b.receivedAt) - Date.parse(a.receivedAt);
  });
}
