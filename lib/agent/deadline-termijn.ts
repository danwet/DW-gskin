export const TERMIJN_VERSION = 3;

/** Een termijn als "in 6 dagen", "over 2 weken", "binnen 14 dagen", "within 6 days". */
const TERMIJN = /(?:starting\s+in|over|binnen|within|in)\s+(\d{1,2})\s*(dag(?:en)?|day(?:s)?|week(?:en)?|weeks?)\b/i;
/** "U heeft 21 dagen de tijd om uw rekening te betalen": de termijn telt vanaf de mail. */
const TIJD_TERMIJN = /(?:u\s+|je\s+)?(?:heeft|hebt|hebben)\s+(\d{1,2})\s*(dag(?:en)?|day(?:s)?)\s+(?:de\s+)?tijd\b[^.!?\n]{0,100}\b(?:betalen|voldoen|overmaken)\b/i;

/** Rekent een genoemde termijn om naar een datum vanaf de ontvangstdatum. */
export function deadlineUitTermijn(tekst: string, receivedAt: string | undefined): string | null {
  const match = TERMIJN.exec(tekst ?? "") ?? TIJD_TERMIJN.exec(tekst ?? "");
  if (!match) return null;
  const aantal = Number(match[1]);
  if (!Number.isFinite(aantal) || aantal < 1 || aantal > 365) return null;
  const basis = new Date(receivedAt ?? "");
  if (Number.isNaN(basis.getTime())) return null;
  const dagen = /week/i.test(match[2]) ? aantal * 7 : aantal;
  basis.setDate(basis.getDate() + dagen);
  return basis.toLocaleDateString("sv-SE");
}

type Bericht = { subject?: string; body?: string; snippet?: string; receivedAt?: string };

/** Zoekt in de berichten (nieuwste eerst) een termijn en rekent die om. */
export function deadlineUitBerichten(berichten: Bericht[]): string | undefined {
  for (const bericht of [...berichten].reverse()) {
    const datum = deadlineUitTermijn(`${bericht.subject ?? ""} ${bericht.body ?? bericht.snippet ?? ""}`, bericht.receivedAt);
    if (datum) return datum;
  }
  return undefined;
}

/** receivedAt + N dagen als YYYY-MM-DD (voor het herkennen van de +3-fallback). */
export function plusDagen(receivedAt: string | undefined, dagen: number): string | null {
  const basis = new Date(receivedAt ?? "");
  if (Number.isNaN(basis.getTime())) return null;
  basis.setDate(basis.getDate() + dagen);
  return basis.toLocaleDateString("sv-SE");
}
