/**
 * Handtekeningen uit een mailclient bevatten soms stukjes die geen geldige HTML
 * zijn (zoals een losse `<style=font-size: 14px;="">`) of scripts. Die halen we
 * eruit voordat we de handtekening tonen of versturen.
 */
export function opschonenHandtekening(html: string): string {
  if (!html.trim()) return "";
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    // Een kapotte tag als <style=font-size: 14px;=""> is geen element.
    .replace(/<style=[^>]*>/gi, "")
    .replace(/<\/style=[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    // Alleen écht lege blokken gaan weg. <br>-regels blijven staan: die geven
    // de optische ruimte tussen twee mails en zijn dus de bedoeling.
    .replace(/<div[^>]*>(\s|&nbsp;)*<\/div>/gi, "")
    .trim();
}

// De handtekening wordt bij het openen van de mail-popup gebruikt. Om te
// voorkomen dat de sheet eerst zonder en daarna mét handtekening wordt getoond
// (en dus verspringt), halen we hem één keer op en bewaren we hem.
let handtekeningCache: string | null = null;

/** De al opgehaalde handtekening, of null als die nog niet bekend is. */
export function handtekeningUitCache(): string | null {
  return handtekeningCache;
}

/** Haalt de handtekening uit de instellingen en bewaart hem voor volgende keren. */
export async function haalHandtekening(): Promise<string> {
  if (handtekeningCache !== null) return handtekeningCache;
  try {
    const response = await fetch("/api/settings", { cache: "no-store" });
    if (!response.ok) {
      handtekeningCache = "";
      return "";
    }
    const data = (await response.json()) as { email?: { signature?: string } };
    handtekeningCache = opschonenHandtekening(data.email?.signature?.trim() ?? "");
  } catch {
    handtekeningCache = "";
  }
  return handtekeningCache;
}
