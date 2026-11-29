"use client";

import { useEffect, useState } from "react";

/**
 * `true` op een telefoon (tot 767 px). Eén bron voor de vraag "is dit het
 * smalle scherm", zodat een component niet zelf met `matchMedia` hoeft te
 * rommelen en netjes meeschakelt als het venster van maat verandert.
 */
export function useSmal(): boolean {
  // Meteen de juiste waarde: dit component verschijnt pas na een klik, dus er
  // is geen server-render waar de uitkomst mee in botsing komt.
  const [smal, setSmal] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const zet = () => setSmal(media.matches);
    zet();
    media.addEventListener("change", zet);
    return () => media.removeEventListener("change", zet);
  }, []);

  return smal;
}
