"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { XMedia, XPost } from "@/lib/x/types";

type VergrootAfbeelding = (media: XMedia, tweet: XPost) => void;

const XAfbeeldingContext = createContext<VergrootAfbeelding | null>(null);

export function useXAfbeeldingVergroten() {
  return useContext(XAfbeeldingContext);
}

/** Lokale vergroting bovenop de preview (geen extra OpenUI-document). */
export function XAfbeeldingProvider({ children }: { children: ReactNode }) {
  const [actief, zetActief] = useState<{ media: XMedia; tweet: XPost } | null>(null);
  const [uitgezoomd, zetUitgezoomd] = useState(false);
  const sluitKnop = useRef<HTMLButtonElement | null>(null);
  const sluit = useCallback(() => { zetActief(null); zetUitgezoomd(false); }, []);
  const vergroot = useCallback<VergrootAfbeelding>((media, tweet) => { zetUitgezoomd(false); zetActief({ media, tweet }); }, []);

  useEffect(() => {
    if (!actief) return;
    function toets(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      sluit();
    }
    window.addEventListener("keydown", toets, true);
    sluitKnop.current?.focus({ preventScroll: true });
    return () => window.removeEventListener("keydown", toets, true);
  }, [actief, sluit]);

  const src = actief
    ? (actief.media.type === "video" || actief.media.type === "animated_gif"
        ? actief.media.previewImageUrl ?? actief.media.url
        : actief.media.url ?? actief.media.previewImageUrl)
    : null;
  const overlay = actief && src ? <div
    className="gskin-x-afbeelding-overlay"
    data-gskin-lokaal-popup=""
    role="dialog"
    aria-modal="true"
    aria-label={actief.media.altText || "Afbeelding groot bekijken"}
    onClick={sluit}
  >
    <button ref={sluitKnop} type="button" className="gskin-x-afbeelding-sluit focus-ring"
      aria-label="Sluiten" title="Sluiten" onClick={event => { event.stopPropagation(); sluit(); }}>
      <X size={17} aria-hidden />
    </button>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className={`gskin-x-afbeelding-groot${uitgezoomd ? " is-zoom" : ""}`} src={src} alt={actief.media.altText || "Afbeelding in tweet"}
      referrerPolicy="no-referrer" title={uitgezoomd ? "Klik om in te passen" : "Klik om te vergroten"}
      onClick={event => { event.stopPropagation(); zetUitgezoomd(huidig => !huidig); }} />
  </div> : null;

  return <XAfbeeldingContext.Provider value={vergroot}>
    {children}
    {overlay && (typeof document !== "undefined" ? createPortal(overlay, document.body) : overlay)}
  </XAfbeeldingContext.Provider>;
}
