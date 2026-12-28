import { zonedDay, zonedTimeToUtc } from "../calendar-events";
import { dashboardDate } from "../tasks/day";
import type { MailAssessment } from "./types";
import type { Aandachtspunt } from "./vooruitzicht";

const zone = "Europe/Amsterdam";
export const herinneringsdatum = /\b(?:overleden|overlijden|sterfdag|sterfdatum|gedenkdag|herdenkingsdag|in memoriam|death anniversary|passed away)\b/i;

/** Een losse ISO-datum is een lokale kalenderdag; een tijdstempel krijgt de Amsterdamse datum. */
export function briefingDatum(waarde: unknown): string | undefined {
  if (typeof waarde !== "string") return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(waarde)) return waarde;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(waarde)) return waarde.slice(0, 10);
  const moment = Date.parse(waarde);
  return Number.isFinite(moment) ? zonedDay(zone, new Date(moment)) : undefined;
}
function tijdstip(waarde: unknown): number {
  if (typeof waarde !== "string") return NaN;
  const lokaal = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2}))?$/.exec(waarde);
  return lokaal ? zonedTimeToUtc(`${lokaal[1]}:${lokaal[2] ?? "00"}`, zone).getTime() : Date.parse(waarde);
}
/** Bekijk uitsluitend afspraken op deze dashboarddag die nog bezig zijn of moeten beginnen. */
export function afspraakNogActueel(afspraak: { titel: string; datum?: string; start?: unknown; einde?: unknown; heleDag?: unknown; uur?: unknown; minuut?: unknown }, dag: string, nu: number) {
  if (herinneringsdatum.test(afspraak.titel)) return false;
  const startDag = briefingDatum(afspraak.start) ?? afspraak.datum ?? dag;
  if (afspraak.heleDag) {
    const eindDag = briefingDatum(afspraak.einde);
    // De Google-einddatum van een hele-dag-afspraak is exclusief.
    return startDag <= dag && (eindDag ? dag < eindDag : startDag === dag) && (eindDag ? zonedDay(zone, new Date(nu)) < eindDag : zonedDay(zone, new Date(nu)) <= dag);
  }
  if ((afspraak.datum ?? startDag) !== dag || startDag !== dag) return false;
  const eind = tijdstip(afspraak.einde);
  if (Number.isFinite(eind)) return eind > nu;
  const start = tijdstip(afspraak.start);
  if (Number.isFinite(start)) return start >= nu;
  const { uur, minuut } = afspraak;
  if (typeof uur !== "number" || typeof minuut !== "number" || !Number.isInteger(uur) || !Number.isInteger(minuut) || uur < 0 || uur > 23 || minuut < 0 || minuut > 59) return false;
  const hhmm = `${String(uur).padStart(2, "0")}:${String(minuut).padStart(2, "0")}`;
  return zonedTimeToUtc(`${dag}T${hhmm}:00`, zone).getTime() >= nu;
}
/** Een factuur zonder bevestigde termijn is geen concrete betaalopdracht voor vandaag. */
export function factuurVoorVandaag(item: MailAssessment, dag: string, termijn?: string) {
  if (!item.invoice) return true;
  const datum = briefingDatum(item.invoice.dueDate || termijn || (!item.deadlineIsEstimate ? item.deadline : undefined));
  return !!datum && datum <= dag && !item.paidAt && item.invoice.paymentStatus !== "paid_confirmed" && !item.incasso;
}
export function puntenVoorDagbriefing(punten: Aandachtspunt[], dag: string) {
  return punten.filter(p => {
    if (!factuurVoorVandaag(p.item, dag, p.termijn)) return false;
    const termijn = briefingDatum(p.termijn);
    return !termijn || termijn <= dag;
  });
}
export function briefingDag(nu = new Date()) { return dashboardDate(nu); }
