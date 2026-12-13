/**
 * Korte Nederlandse status voor een zendingsupdate. Het model levert normaal al
 * Nederlands, maar carrier-mails (en oudere data) kunnen Engels bevatten.
 */
const REGELS: [RegExp, string][] = [
  [/ready for pickup|klaar om (?:op|af) te halen|afhaalpunt|afhaal/, "Klaar om op te halen"],
  [/delivered|afgeleverd|bezorgd|geleverd/, "Afgeleverd"],
  [/picked up|opgehaald|collected|ingehaald/, "Opgehaald"],
  [/customs cleared|ingeklaard|cleared customs|douane|in clearing/, "Ingeklaard"],
  [/out for delivery|in transit|onderweg|onder weg|on the way|underway|onderweg naar/, "Onderweg"],
  [/shipped|verzonden|verstuurd|dispatched|sent/, "Verzonden"],
  [/order confirmed|order bevestigd|bevestigd|confirmed/, "Order bevestigd"],
  [/delayed|vertraagd|delay/, "Vertraagd"],
  [/returned|retour|return to sender/, "Retour"],
  [/arrived|aangekomen|arrival/, "Aangekomen"],
];

export function normaliseerStatus(status?: string | null): string {
  const waarde = (status ?? "").trim();
  if (!waarde) return "Update";
  const tekst = waarde.toLowerCase();
  for (const [patroon, kort] of REGELS) {
    if (patroon.test(tekst)) return kort;
  }
  return waarde; // onbekend: laat staan; het model levert normaal Nederlands
}
