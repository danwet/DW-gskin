export const X_MAX_TEKST = 280;

const cjk = /[\u1100-\u11FF\u2E80-\uA4CF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

export function xTekstLengte(tekst: string): number {
  const zonderUrls = (tekst ?? "").replace(/https?:\/\/[^\s]+/gi, "x".repeat(23));
  let lengte = 0;
  for (const teken of zonderUrls) {
    lengte += cjk.test(teken) ? 2 : 1;
  }
  return lengte;
}

export function xTekstTeLang(tekst: string): boolean {
  return xTekstLengte(tekst) > X_MAX_TEKST;
}

const datumTijd = new Intl.DateTimeFormat("nl-NL", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam",
});
const datumVolledig = new Intl.DateTimeFormat("nl-NL", {
  day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam",
});

export function xDatum(iso: string, volledig = false): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return (volledig ? datumVolledig : datumTijd).format(d);
}

/** Is dit een directe X-video-URL (video.twimg.com of .mp4/.m3u8), geen thumb? */
export function isXVideoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && (parsed.hostname === "video.twimg.com" || /\.(?:mp4|m3u8)$/i.test(parsed.pathname));
  } catch {
    return false;
  }
}

/** Haalt het "RT @account: "-voorvoegsel van een repost weg (alleen voor kaarten). */
export function verwijderRtVoorvoegsel(tekst: string): string {
  return (tekst ?? "").replace(/^(?:RT\s+@[A-Za-z0-9_]{1,15}:\s*)+/i, "");
}

/** Eerste x.com/twitter.com-statuslink in een tweettekst. */
export function eersteXStatusId(tekst: string): string | null {
  const match = /(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/(\d{1,25})/i.exec(tekst ?? "");
  return match?.[1] ?? null;
}

/**
 * Op een kaart hoeft de t.co-link niet meer in de tekst als de media of de
 * geciteerde tweet al op de kaart geladen is. In de OpenUI-preview blijft de
 * oorspronkelijke tekst staan.
 */
export function verwijderGeladenLinks(tekst: string, opties: { media?: number; quoted?: boolean }): string {
  let resultaat = tekst ?? "";
  if ((opties.media ?? 0) > 0 || opties.quoted) {
    resultaat = resultaat.replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi, "");
  }
  if (opties.quoted) {
    resultaat = resultaat.replace(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d{1,25}(?:\?\S*)?/gi, "");
  }
  return resultaat
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

/** Haalt emoji's (en variant-selectoren/ZWJ-resten) uit weergavenamen. */
export function verwijderEmoji(tekst: string): string {
  return (tekst ?? "")
    .replace(/[0-9#*]\uFE0F?\u20E3/gu, "")
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
