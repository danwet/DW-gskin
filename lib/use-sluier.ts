"use client";

import { useLayoutEffect } from "react";

type Sluier = "paneel" | "lade" | "sheet";

// Ieder open vlak krijgt een eigen positie, ook als er twee sheets open zijn.
const stapel: { soort: Sluier }[] = [];

export function useSluier(soort: Sluier | null): void {
  useLayoutEffect(() => {
    if (soort === null) return;
    const vlak = { soort };
    stapel.push(vlak);
    pasToe();

    return () => {
      stapel.splice(stapel.indexOf(vlak), 1);
      pasToe();
    };
  }, [soort]);
}

function pasToe(): void {
  const wortel = document.documentElement;
  const boven = stapel.at(-1);
  if (boven) wortel.dataset.sluier = boven.soort;
  else delete wortel.dataset.sluier;
}
