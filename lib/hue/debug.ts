"use client";

import { useEffect, useState } from "react";
import type { WeerSoort } from "./weer";

export type HueDebugState = {
  tijd: string;
  modus: "auto" | "handmatig";
  zonHoogte: number;
  zonAzimut: number;
  maanHoogte: number;
  maanAzimut: number;
  maanVerlichting: number;
  maanWassend: boolean;
  hueSimulatie: boolean;
  hueNiveau: number;
  hueModus: "ct" | "hs";
  hueCt: number;
  hueHue: number;
  hueSat: number;
  eigenHuis: number | null;
  weer: WeerSoort | "auto";
};

export const STANDAARD_DEBUG: HueDebugState = {
  tijd: "",
  modus: "auto",
  zonHoogte: 10,
  zonAzimut: 180,
  maanHoogte: 25,
  maanAzimut: 180,
  maanVerlichting: 70,
  maanWassend: true,
  hueSimulatie: true,
  hueNiveau: 40,
  hueModus: "hs",
  hueCt: 250,
  hueHue: 5800,
  hueSat: 185,
  eigenHuis: null,
  weer: "auto",
};

const DEBUG_KEY = "gskin:hue-debug";

/** Alleen actief met ?hueDebug=1 (aan) of ?hueDebug=0 (uit); daarna onthouden in localStorage. */
export function useHueDebugAan(): boolean {
  const [aan, zetAan] = useState(false);
  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get("hueDebug");
      if (param === "1") { window.localStorage.setItem(DEBUG_KEY, "1"); zetAan(true); }
      else if (param === "0") { window.localStorage.removeItem(DEBUG_KEY); zetAan(false); }
      else zetAan(window.localStorage.getItem(DEBUG_KEY) === "1");
    } catch {
      zetAan(false);
    }
  }, []);
  return aan;
}
