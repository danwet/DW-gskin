"use client";

import { useEffect, useRef } from "react";

/**
 * Een laag die met de terug-veeg van iOS (en met de terugknop van de browser)
 * sluit in plaats van de pagina te verlaten. Bij openen komt er één stap in de
 * geschiedenis bij; `popstate` sluit de laag, en de eigen sluitknop eet die
 * stap weer op.
 *
 * Geeft de functie terug die je op je eigen terugknop moet zetten.
 */
export function useGeschiedenisLaag(open: boolean, sluit: () => void): () => void {
  const openRef = useRef(open);
  openRef.current = open;
  const sluitRef = useRef(sluit);
  sluitRef.current = sluit;
  // Aantal popstates dat we zelf veroorzaakten en dus moeten negeren.
  const negeer = useRef(0);
  // `null` = nog niet eerder gezien, zodat een laag die al open is bij het
  // mounten (zoals een berichtenscherm) óók een stap in de geschiedenis zet.
  const vorige = useRef<boolean | null>(null);

  // Openen: één geschiedenisstap erbij.
  useEffect(() => {
    if (open === vorige.current) return;
    vorige.current = open;
    if (open) {
      // Next bewaart zijn eigen gegevens in history.state; die laten we staan.
      window.history.pushState({ ...(window.history.state ?? {}), dwLaag: true }, "");
    }
  }, [open]);

  useEffect(() => {
    const bijPop = () => {
      if (negeer.current > 0) {
        negeer.current -= 1;
        return;
      }
      if (!openRef.current) return;
      sluitRef.current();
    };
    window.addEventListener("popstate", bijPop);
    return () => window.removeEventListener("popstate", bijPop);
  }, []);

  return () => {
    if (window.history.state?.dwLaag) {
      negeer.current += 1;
      // Pas na de animatie de stap opeten. Meteen `history.back()` noemt iOS de
      // terug-navigatie al aan, waardoor de eigen uitgaande beweging wegvalt.
      window.setTimeout(() => window.history.back(), 320);
    }
    sluitRef.current();
  };
}
