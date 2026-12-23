"use client";

import { KARAKTER_MAX } from "./agent/spreektekst";

export const SAM_KARAKTER_SLEUTEL = "gskin-sam-karakter-v1";
export const SAM_KARAKTER_GEWIJZIGD = "gskin2:sam-karakter";
export const SAM_KARAKTER_MAX = KARAKTER_MAX;

function schoonKarakter(waarde: unknown): string {
  return typeof waarde === "string" ? waarde.replace(/\r\n?/g, "\n").trim().slice(0, SAM_KARAKTER_MAX) : "";
}

export function leesSamKarakter(): string {
  if (typeof window === "undefined") return "";
  try {
    return schoonKarakter(localStorage.getItem(SAM_KARAKTER_SLEUTEL));
  } catch {
    return "";
  }
}

export function bewaarSamKarakter(waarde: string): string {
  const schoon = schoonKarakter(waarde);
  try {
    localStorage.setItem(SAM_KARAKTER_SLEUTEL, schoon);
    window.dispatchEvent(new Event(SAM_KARAKTER_GEWIJZIGD));
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
  return schoon;
}
