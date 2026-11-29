"use client";

/**
 * Eén foto die net met de camera is gemaakt, op weg naar het scanscherm.
 *
 * De camera moet binnen de tik van de gebruiker starten (iOS staat het anders
 * niet toe), dus de menubalk opent hem en niet het scherm. Deze plek draagt de
 * foto vervolgens over: het scanscherm haalt hem op als het opent, of krijgt
 * hem meteen binnen als het al open staat.
 */
let wachtend: File | null = null;
const luisteraars = new Set<(bestand: File) => void>();

export function startScanMet(bestand: File): void {
  wachtend = bestand;
  for (const luisteraar of luisteraars) luisteraar(bestand);
}

/** Haalt de wachtende foto op en maakt de plek leeg. */
export function neemScanBestand(): File | null {
  const bestand = wachtend;
  wachtend = null;
  return bestand;
}

/** Luistert naar een foto die binnenkomt terwijl het scanscherm al open is. */
export function opScanBestand(cb: (bestand: File) => void): () => void {
  luisteraars.add(cb);
  return () => {
    luisteraars.delete(cb);
  };
}
