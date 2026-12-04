"use client";

import { useEffect } from "react";

/** Volgt de actuele achtergrond voor browsers die `theme-color` gebruiken. */
export function ThemeKleur(): null {
  useEffect(() => {
    const wortel = document.documentElement;
    const mobiel = window.matchMedia("(max-width: 767px)");
    let timer = 0;
    const zet = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) return;
      const kleur = getComputedStyle(wortel).backgroundColor;
      if (kleur !== meta.content) meta.content = kleur;
    };
    // De randkleur animeert 120 ms. De mutatie-observer ziet alleen het begin
    // van die overgang, dus zonder tweede meting blijft de veilige marge op de
    // oude kleur staan.
    const plan = () => {
      window.clearTimeout(timer);
      zet();
      timer = window.setTimeout(zet, 180);
    };
    const naOvergang = (event: TransitionEvent) => {
      if (event.target === wortel) zet();
    };

    plan();
    const kijker = new MutationObserver(plan);
    kijker.observe(wortel, {
      attributes: true,
      attributeFilter: ["class", "style", "data-sluier"],
    });
    wortel.addEventListener("transitionend", naOvergang);
    mobiel.addEventListener("change", zet);
    return () => {
      window.clearTimeout(timer);
      kijker.disconnect();
      wortel.removeEventListener("transitionend", naOvergang);
      mobiel.removeEventListener("change", zet);
    };
  }, []);

  return null;
}
