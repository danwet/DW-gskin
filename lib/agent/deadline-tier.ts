import { TIER_WINDOW_DAYS } from "./invoice-tier";

/**
 * Een datum die de mail zelf noemt (uiterste betaaldatum, einddatum van een
 * abonnement, een aangekondigde actie) is tijdsdruk: zodra hij binnen het venster
 * valt, telt hij zwaarder dan het rustige oordeel van het model. Zo schuift een
 * abonnement dat bijna verloopt vanzelf naar "Moet".
 */
export function deadlineIsNow(deadline: string | null | undefined, nowMs: number = Date.now()): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(deadline ?? "");
  if (!match) return false;
  const dag = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  const vandaag = new Date(nowMs).setHours(0, 0, 0, 0);
  const dagen = Math.round((dag - vandaag) / 86_400_000);
  // Ook iets van gisteren of vandaag is nog "nu"; lang verleden niet meer.
  return dagen <= TIER_WINDOW_DAYS && dagen >= -14;
}
