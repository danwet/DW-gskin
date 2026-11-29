"use client";

import type { ReactNode } from "react";

/**
 * De kop van een pagina die van rechts inschuift: terugknop links, de titel in
 * het midden en eventueel een knop rechts. Hij blijft bovenaan staan terwijl de
 * inhoud eronder scrolt, met een doorschijnend glas en een zachte fade aan de
 * onderrand zodat de inhoud er niet hard tegenaan stoot.
 */
export function SchermKop({
  titel,
  onTerug,
  rechts,
  plakkerig = true,
}: {
  titel: string;
  onTerug: () => void;
  rechts?: ReactNode;
  /** Staat de kop zelf in het scrollvlak (instellingen) of erbuiten (panelen)? */
  plakkerig?: boolean;
}) {
  return (
    <div
      // `-mt-3`: de kop begint precies bovenaan het scrollvlak, zodat hij bij
      // scrollen meteen blijft staan en niet eerst nog een stukje meeschuift.
      className={`relative z-20 -mx-6 px-6 pt-4 pb-3 md:-mx-8 md:px-8 ${
        plakkerig ? "sticky top-0 -mt-3 md:-mt-14" : "shrink-0"
      }`}
    >
      {/* Doorschijnend glas achter de kop, met een masker dat de onderkant
          geleidelijk laat weglopen. Zo is er geen harde rand onder de kop: het
          glas en de blur faden samen uit over de laatste 40 px. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[calc(100%+40px)] backdrop-blur-xl"
        style={{
          backgroundColor: "color-mix(in srgb, var(--page) 78%, transparent)",
          maskImage: "linear-gradient(to bottom, #000 0%, #000 calc(100% - 40px), transparent 100%)",
          WebkitMaskImage: "linear-gradient(to bottom, #000 0%, #000 calc(100% - 40px), transparent 100%)",
        }}
      />

      {/* De knoppen zijn op mobiel 21% opgezoomd; de kolommen groeien mee,
          zodat de terugknop links blijft en het belletje rechts. */}
      <div className="relative grid grid-cols-[44px_1fr_44px] items-center md:grid-cols-[36px_1fr_36px]">
        <button
          type="button"
          onClick={onTerug}
          aria-label="Terug"
          className="glass-chip focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--ink)]"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <h1 className="min-w-0 truncate text-center text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
          {titel}
        </h1>
        {rechts ?? <span aria-hidden="true" />}
      </div>
    </div>
  );
}
