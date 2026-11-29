"use client";

import { useEffect, useRef } from "react";

/**
 * Eén stapel van open lagen. De geschiedenis is één rij, dus een terug-veeg of
 * de terugknop van de browser hoort altijd de **bovenste** laag te sluiten —
 * niet allemaal tegelijk. Zonder deze stapel sloot een mail die je vanuit de
 * notificaties opende ook het notificatievenster eronder, en belandde je op het
 * dashboard.
 */
type Laag = { id: number; sluit: () => void };

const stapel: Laag[] = [];
let volgendeId = 0;
/** Popstates die we zelf veroorzaakten (de eigen sluitknop) en dus negeren. */
let negeer = 0;
let luistert = false;

function verwijder(id: number) {
  const index = stapel.findIndex((laag) => laag.id === id);
  if (index >= 0) stapel.splice(index, 1);
}

function zorgVoorLuisteraar() {
  if (luistert || typeof window === "undefined") return;
  luistert = true;
  window.addEventListener("popstate", () => {
    if (negeer > 0) {
      negeer -= 1;
      return;
    }
    // Alleen de bovenste laag sluit; wat eronder open stond blijft staan.
    const bovenste = stapel.pop();
    bovenste?.sluit();
  });
}

/**
 * Een laag die met de terug-veeg van iOS (en met de terugknop van de browser)
 * sluit in plaats van de pagina te verlaten. Bij openen komt er één stap in de
 * geschiedenis bij; `popstate` sluit de bovenste laag, en de eigen sluitknop
 * eet die stap weer op.
 *
 * Geeft de functie terug die je op je eigen terugknop moet zetten.
 */
export function useGeschiedenisLaag(open: boolean, sluit: () => void): () => void {
  const sluitRef = useRef(sluit);
  sluitRef.current = sluit;
  const mijnId = useRef(0);
  // `null` = nog niet eerder gezien, zodat een laag die al open is bij het
  // mounten (zoals een berichtenscherm) óók een stap in de geschiedenis zet.
  const vorige = useRef<boolean | null>(null);

  // Openen: één geschiedenisstap erbij, en deze laag bovenop de stapel.
  useEffect(() => {
    if (open === vorige.current) return;
    vorige.current = open;
    if (!open) {
      verwijder(mijnId.current);
      return;
    }
    zorgVoorLuisteraar();
    mijnId.current = ++volgendeId;
    stapel.push({ id: mijnId.current, sluit: () => sluitRef.current() });
    // Next bewaart zijn eigen gegevens in history.state; die laten we staan.
    window.history.pushState({ ...(window.history.state ?? {}), dwLaag: true }, "");
  }, [open]);

  return () => {
    verwijder(mijnId.current);
    if (window.history.state?.dwLaag) {
      negeer += 1;
      // Pas na de animatie de stap opeten. Meteen `history.back()` noemt iOS de
      // terug-navigatie al aan, waardoor de eigen uitgaande beweging wegvalt.
      window.setTimeout(() => window.history.back(), 320);
    }
    sluitRef.current();
  };
}
