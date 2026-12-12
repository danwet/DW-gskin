import type { MailAssessment } from "./types";

const MAANDEN = [
  "januari", "februari", "maart", "april", "mei", "juni",
  "juli", "augustus", "september", "oktober", "november", "december",
];

/**
 * Herkent een automatische incasso: het bedrag wordt vanzelf afgeschreven, dus
 * er valt niets te betalen. Een mislukte of geweigerde incasso telt niet mee.
 */
export function meldtIncasso(tekst: string): boolean {
  if (!tekst) return false;
  const actueel = tekst.slice(0, 3000);
  if (/(?:mislukt|geweigerd|gestorneerd|afgewezen|niet gelukt)/i.test(actueel)) return false;
  return /(?:automatisch|automatische)?\s*ge[ïi]ncasseerd|automatische incasso|sepa[- ]?incasso|wordt .{0,40}afgeschreven|(?:ge[ïi]ncasseerd|incasso).{0,40}(?:rond|op)\s+\d/i.test(actueel);
}

/** "rond 20 december 2026" → "2026-12-20". */
export function incassoDatum(tekst: string): string | null {
  const m = /(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\s+(\d{2,4})/i.exec(tekst);
  if (!m) return null;
  const dag = Number(m[1]);
  const maand = MAANDEN.indexOf(m[2].toLowerCase()) + 1;
  const jaar = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  if (dag < 1 || dag > 31 || maand < 1 || maand > 12) return null;
  return `${jaar}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
}

/**
 * Herstelt een automatische incasso die het model als betaalfactuur zag: het
 * wordt "waiting" met "Incasso", zonder betaaldatum. De incassodatum blijft
 * bewaard zodat de tijdlijn en Bestellingen hem kunnen tonen.
 */
export function normaliseerIncasso(item: MailAssessment): MailAssessment {
  const bron = [item.invoice?.paymentAdvice ?? "", item.nextAction ?? "", item.subject ?? ""].join("\n");
  if (!meldtIncasso(bron)) return item;
  const datum = incassoDatum(bron) ?? item.invoice?.dueDate ?? undefined;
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
