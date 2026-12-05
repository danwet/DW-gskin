/** Maakt van het eerste teken een hoofdletter (alleen bij een kleine letter). */
export function hoofdletter(tekst: string): string {
  const schoon = tekst.trimStart();
  if (!schoon) return tekst;
  return schoon.replace(/^([a-zà-öø-ÿ])/u, (eerste) => eerste.toUpperCase());
}
