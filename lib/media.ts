export type Artikel = {
  youtube?: string;
  /** YouTube-kanaal-id, zodat Focus aanbevelingen uit abonnementen kan weren. */
  kanaalId?: string;
  youtubeTags?: string[];
  youtubeBeschrijving?: string;
  /** Videolengte in seconden, uit YouTube contentDetails.duration. */
  duur?: number;
  x?: boolean;
  betaald?: boolean;
  titel: string;
  datum: number;
  bron: string;
  link: string;
  tekst: string;
  foto?: string;
  logo?: string;
  media?: string;
  soort?: string;
};

const dagMaand = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", timeZone: "Europe/Amsterdam" });

export function nieuwsDatum(datum: number) {
  return Number.isFinite(datum) && datum > 0 ? " · " + dagMaand.format(datum) : "";
}

export const berichtId = (a: Pick<Artikel, "link" | "media" | "bron" | "titel">) => a.link || a.media || a.bron + a.titel;
