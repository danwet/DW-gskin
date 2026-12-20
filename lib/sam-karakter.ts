"use client";

import { KARAKTER_MAX, leesSamVarianten } from "./agent/spreektekst";
import { vraagLokaalMetStatus, type Engine } from "./agent/lokaal-vooruitzicht";

export const SAM_KARAKTER_SLEUTEL = "gskin-sam-karakter-v1";
export const SAM_KARAKTER_GEWIJZIGD = "gskin2:sam-karakter";
export const SAM_LEEG_STANDAARD = "Heyy ik heb nu even niks voor je. Sorrie...";
export const SAM_KARAKTER_MAX = KARAKTER_MAX;
const VARIANTEN_SLEUTEL = "gskin-sam-leeg-varianten-v2";
const LAATST_SLEUTEL = "gskin-sam-leeg-laatst-v2";

type VariantenOpslag = { karakter: string; varianten: string[] };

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

export function leesSamLeegVarianten(karakter = leesSamKarakter()): string[] {
  if (typeof window === "undefined") return [];
  const stijl = schoonKarakter(karakter);
  try {
    const opgeslagen = JSON.parse(localStorage.getItem(VARIANTEN_SLEUTEL) ?? "null") as VariantenOpslag | null;
    if (!opgeslagen || schoonKarakter(opgeslagen.karakter) !== stijl || !Array.isArray(opgeslagen.varianten)) return [];
    return leesSamVarianten({ varianten: opgeslagen.varianten }) ?? [];
  } catch {
    return [];
  }
}

export function bewaarSamLeegVarianten(karakter: string, varianten: string[]): void {
  const schoon = leesSamVarianten({ varianten });
  if (!schoon) return;
  try {
    localStorage.setItem(VARIANTEN_SLEUTEL, JSON.stringify({ karakter: schoonKarakter(karakter), varianten: schoon } satisfies VariantenOpslag));
  } catch { /* Opslag kan uitgeschakeld zijn. */ }
}

export function kiesSamLegeZin(karakter = leesSamKarakter()): string {
  const stijl = schoonKarakter(karakter);
  const varianten = leesSamLeegVarianten(stijl);
  if (!varianten.length) return SAM_LEEG_STANDAARD;
  let index = 0;
  try {
    const vorige = JSON.parse(localStorage.getItem(LAATST_SLEUTEL) ?? "null") as { karakter?: unknown; index?: unknown } | null;
    index = vorige && vorige.karakter === stijl && Number.isInteger(vorige.index)
      ? (Number(vorige.index) + 1) % varianten.length
      : Math.floor(Math.random() * varianten.length);
    localStorage.setItem(LAATST_SLEUTEL, JSON.stringify({ karakter: stijl, index }));
  } catch {
    index = Math.floor(Math.random() * varianten.length);
  }
  return varianten[index] ?? SAM_LEEG_STANDAARD;
}

export async function genereerSamLeegVarianten(
  engine: Engine,
  karakter = leesSamKarakter(),
  verstuur = fetch,
  signaal?: AbortSignal,
): Promise<string[]> {
  const stijl = schoonKarakter(karakter);
  const bestaand = leesSamLeegVarianten(stijl);
  if (bestaand.length) return bestaand;
  const antwoord = await vraagLokaalMetStatus(engine, JSON.stringify({ samVarianten: true, karakter: stijl }), verstuur, signaal);
  const varianten = leesSamVarianten(antwoord.waarde);
  if (!varianten) return [];
  bewaarSamLeegVarianten(stijl, varianten);
  return varianten;
}
