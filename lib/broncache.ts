import type { Artikel } from "./nieuwsbronnen";

export const broncacheDuur = 15 * 60_000;
type Broncache = { versie: number; config?: string; items: Artikel[]; bijgewerkt: number };

export function broncacheSleutel(tab: "Nieuws" | "Media", email?: string | null, modus?: "standaard" | "focus") {
  return email ? `bronnen-v2:${tab}:${email}${tab === "Media" && modus ? `:${modus}` : ""}` : "";
}

// Vervang dit opslagpunt door appopslag zodra Gskin als Mac-app draait.
export function leesBroncache(sleutel: string): Broncache | null {
  if (!sleutel) return null;
  try {
    const data = JSON.parse(localStorage.getItem(sleutel) ?? sessionStorage.getItem(sleutel) ?? "null");
    return Array.isArray(data?.items) && typeof data.bijgewerkt === "number" ? data : null;
  } catch { return null; }
}

export function schrijfBroncache(sleutel: string, data: Broncache) {
  if (sleutel) try { localStorage.setItem(sleutel, JSON.stringify(data)); } catch {}
}

export function wisBroncache(sleutel: string) {
  if (!sleutel) return;
  try { localStorage.removeItem(sleutel); sessionStorage.removeItem(sleutel); } catch {}
}
