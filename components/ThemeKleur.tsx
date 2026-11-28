"use client";

import { useEffect } from "react";

/** Houdt de browserkleur bij het gekozen thema tijdens paneelanimaties. */
export function ThemeKleur(): null {
  useEffect(() => {
    const wortel = document.documentElement;
    const zet = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) return;
      const kleur = getComputedStyle(wortel).getPropertyValue("--page").trim();
      if (kleur && kleur !== meta.content) meta.content = kleur;
    };

    zet();
    const kijker = new MutationObserver(zet);
    kijker.observe(wortel, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => kijker.disconnect();
  }, []);

  return null;
}
