"use client";

import { useEffect } from "react";

/** Volgt de actuele achtergrond voor browsers die `theme-color` gebruiken. */
export function ThemeKleur(): null {
  useEffect(() => {
    const wortel = document.documentElement;
    const mobiel = window.matchMedia("(max-width: 767px)");
    const zet = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) return;
      const kleur = getComputedStyle(wortel).backgroundColor;
      if (kleur !== meta.content) meta.content = kleur;
    };

    zet();
    const kijker = new MutationObserver(zet);
    kijker.observe(wortel, {
      attributes: true,
      attributeFilter: ["class", "style", "data-sluier"],
    });
    mobiel.addEventListener("change", zet);
    return () => {
      kijker.disconnect();
      mobiel.removeEventListener("change", zet);
    };
  }, []);

  return null;
}
