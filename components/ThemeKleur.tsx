"use client";

import { useEffect } from "react";

/**
 * Volgt de actuele achtergrond voor browsers die `theme-color` gebruiken.
 *
 * De kleur wordt als hex in de meta gezet: de gemeten waarde kan
 * `color(srgb …)` zijn (bij een `color-mix`), en die notatie wordt door de
 * theme-color-parser van Safari niet overal geaccepteerd — dan valt de strook
 * terug op zijn standaardkleur.
 */
export function ThemeKleur(): null {
  useEffect(() => {
    const wortel = document.documentElement;
    const mobiel = window.matchMedia("(max-width: 767px)");
    const zet = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) return;
      const kleur = naarHex(getComputedStyle(wortel).backgroundColor);
      if (kleur && kleur !== meta.content) meta.content = kleur;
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

/** `rgb(…)`, `color(srgb …)` of `#rrggbb` omzetten naar `#rrggbb`. */
function naarHex(waarde: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(waarde)) return waarde.toLowerCase();
  const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(waarde);
  const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(waarde);
  const delen = srgb
    ? [Number(srgb[1]), Number(srgb[2]), Number(srgb[3])].map((v) => Math.round(v * 255))
    : rgb
      ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
      : null;
  if (!delen) return null;
  return `#${delen.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
