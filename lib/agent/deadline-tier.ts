import { startOfLogicalDay } from "../day-boundary";
import { TIER_WINDOW_DAYS } from "./invoice-tier";

/**
 * Een datum die de mail zelf noemt (uiterste betaaldatum, einddatum van een
 * abonnement, een aangekondigde actie) is tijdsdruk: zodra hij binnen het venster
 * valt, telt hij zwaarder dan het rustige oordeel van het model. Zo schuift een
 * abonnement dat bijna verloopt vanzelf naar "Moet".
 */
export function dagenTotDeadline(deadline: string | null | undefined, nowMs: number = Date.now()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline ?? "");
  if (!match) return null;
  const dag = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  // De dag verspringt om 05:00, niet om middernacht.
  const vandaag = startOfLogicalDay(new Date(nowMs)).getTime();
  return Math.round((dag - vandaag) / 86_400_000);
}

/**
 * De tab die bij deze datum hoort: binnen drie kalenderdagen (of net verstreken)
 * is het nu, verder weg mag wachten. Kalenderdagen, geen uren: "over 3 dagen"
 * moet ook echt 3 dagen zijn en niet 3,1 dag die net buiten het venster valt.
 */
export function deadlineTier(
  deadline: string | null | undefined,
  nowMs: number = Date.now(),
): "moet" | "later" | null {
  const dagen = dagenTotDeadline(deadline, nowMs);
  if (dagen === null) return null;
  if (dagen <= TIER_WINDOW_DAYS && dagen >= -14) return "moet";
  return "later";
}

export function deadlineIsNow(deadline: string | null | undefined, nowMs: number = Date.now()): boolean {
  return deadlineTier(deadline, nowMs) === "moet";
}
