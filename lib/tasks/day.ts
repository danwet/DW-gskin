import { DAY_ROLLOVER_HOUR } from "../day-boundary";

/** Taken leven in dezelfde tijdzone als de gebruiker (NL). */
export const TASK_TIME_ZONE = "Europe/Amsterdam";

const dagFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

/**
 * De dashboarddag wisselt om 05:00 lokale tijd (net als Weggewerkt). Vóór 05:00
 * hoort het moment nog bij de vorige dag. We rekenen bewust in de opgegeven
 * tijdzone, niet in de tijdzone van de server.
 */
export function dashboardDate(now = new Date(), timeZone = TASK_TIME_ZONE): string {
  const shifted = new Date(now.getTime() - DAY_ROLLOVER_HOUR * 60 * 60 * 1000);
  return dagFormatter(timeZone).format(shifted);
}

/** Bij een ISO-tijdstip: bij welke dashboarddag hoort het? */
export function dashboardDateOf(iso: string, timeZone = TASK_TIME_ZONE): string {
  return dashboardDate(new Date(iso), timeZone);
}

/** Schuift een YYYY-MM-DD datum een aantal dagen op of terug. */
export function shiftDag(iso: string, dagen: number): string {
  const [jaar, maand, dag] = iso.split("-").map(Number);
  return new Date(Date.UTC(jaar, maand - 1, dag + dagen)).toISOString().slice(0, 10);
}

/** "Vandaag", "Morgen", "14 dec" — compact label voor een geplande dag. */
export function dagLabel(datum: string, vandaag = dashboardDate()): string {
  if (datum === vandaag) return "Vandaag";
  if (datum === shiftDag(vandaag, 1)) return "Morgen";
  const [jaar, maand, dag] = datum.split("-").map(Number);
  return new Date(jaar, maand - 1, dag).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
}

/** True als de taak op de gegeven dashboarddag in de agenda hoort (datum + tijd). */
export function isGeplandOp(task: { dueDate: string | null; dueTime: string | null }, dag: string): boolean {
  return Boolean(task.dueDate && task.dueTime) && task.dueDate === dag;
}
