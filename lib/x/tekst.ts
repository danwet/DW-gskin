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
