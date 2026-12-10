"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { GEBEURTENIS, KANAAL_INBOX, KANAAL_TAKEN } from "./realtime-topics";

/** Hoe lang we na een bericht wachten voordat we verversen (bursts bundelen). */
const VERTRAGING_MS = 200;

/**
 * Luistert op een kanaal en roept `bijBericht` aan zodra een ander apparaat iets
 * wijzigde. Geeft terug of de verbinding staat; de aanroeper kan daarmee zijn
 * vangnet-poll trager maken.
 *
 * De verbinding gebruikt de publieke anon-sleutel. Dat is veilig: de tabellen
 * staan dicht (geen policies), dus met die sleutel is niets te lézen. Het
 * kanaal vervoert alleen "er is iets veranderd", nooit inhoud.
 */
function useRealtime(kanaalNaam: string, bijBericht: () => void): boolean {
  const berichtRef = useRef(bijBericht);
  berichtRef.current = bijBericht;
  const [verbonden, setVerbonden] = useState(false);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
    if (!url || !anon) return;

    const db = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let wacht: number | null = null;
    let weg = false;

    function meld() {
      if (weg) return;
      if (wacht !== null) window.clearTimeout(wacht);
      wacht = window.setTimeout(() => {
        wacht = null;
        if (!weg) berichtRef.current();
      }, VERTRAGING_MS);
    }

    const kanaal = db.channel(kanaalNaam);
    kanaal.on("broadcast", { event: GEBEURTENIS }, meld);
    kanaal.subscribe((status) => {
      if (!weg) setVerbonden(status === "SUBSCRIBED");
    });

    return () => {
      weg = true;
      if (wacht !== null) window.clearTimeout(wacht);
      setVerbonden(false);
      void db.removeChannel(kanaal);
    };
  }, [kanaalNaam]);

  return verbonden;
}

/** Live-updates van de inbox (mail). */
export function useInboxRealtime(bijBericht: () => void): boolean {
  return useRealtime(KANAAL_INBOX, bijBericht);
}

/** Live-updates van de persoonlijke taken (volgorde, afvinken, wijzigen). */
export function useTakenRealtime(bijBericht: () => void): boolean {
  return useRealtime(KANAAL_TAKEN, bijBericht);
}
