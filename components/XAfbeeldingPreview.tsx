"use client";

import { xDatum } from "@/lib/x/tekst";
import type { XMedia, XPost } from "@/lib/x/types";
import { XLogo } from "./XLogo";

export function XAfbeeldingPreview({ media, tweet }: { media: XMedia; tweet: XPost }) {
  const src = media.url ?? media.previewImageUrl;
  if (!src) return <p className="gskin-x-status">Afbeelding niet beschikbaar.</p>;
  return <figure className="gskin-x-bijlage">
    <div className="gskin-x-bijlage-beeld">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={media.altText || `Afbeelding van @${tweet.author.username || "onbekend"}`} referrerPolicy="no-referrer" />
    </div>
    <figcaption className="gskin-x-bijlage-meta">
      <span>
        @{tweet.author.username || "onbekend"}
        {tweet.createdAt ? ` · ${xDatum(tweet.createdAt, true)}` : ""}
        {media.altText ? ` · ${media.altText}` : ""}
      </span>
      <a href={tweet.url} target="_blank" rel="noopener noreferrer" className="gskin-x-actie gskin-x-actie-open focus-ring">
        <XLogo size={12} /> Openen op X
      </a>
    </figcaption>
  </figure>;
}
