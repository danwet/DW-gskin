import "server-only";

import { GEBEURTENIS, KANAAL_INBOX } from "./realtime-topics";

/**
 * Stuurt een piepklein "er is iets veranderd"-bericht naar Supabase Realtime,
 * zodat een ander apparaat met dezelfde inbox meteen ververst in plaats van
 * pas bij het opnieuw openen van de app.
 *
 * Nooit fataal: is Realtime niet bereikbaar, dan merkt het apparaat dat de
 * wijziging deed daar niets van (zijn scherm is al bijgewerkt).
 */
export async function meldInboxWijziging(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !sleutel) return;

  try {
    await fetch(`${url.replace(/\/+$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: sleutel,
        Authorization: `Bearer ${sleutel}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [{ topic: KANAAL_INBOX, event: GEBEURTENIS, payload: { t: Date.now() } }],
      }),
      // Kort: een schrijfactie mag nooit op de melding wachten.
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Stil laten mislukken: de schrijfactie zelf is al gelukt.
  }
}
