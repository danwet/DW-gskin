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
  ondertitel,
  onTerug,
  rechts,
  plakkerig = true,
  totDeNotch = false,
}: {
  titel: string;
  /** Laat het glas tot in de iOS-veilige marge lopen (schermen van rechts). */
  totDeNotch?: boolean;
  /** Kleine regel onder de titel, bijvoorbeeld het e-mailadres. */
  ondertitel?: string;
  onTerug: () => void;
  rechts?: ReactNode;
  /** Staat de kop zelf in het scrollvlak (instellingen) of erbuiten (panelen)? */
  plakkerig?: boolean;
}) {
  return (
    <div
      // `-mt-3`: de kop begint precies bovenaan het scrollvlak, zodat hij bij
      // scrollen meteen blijft staan en niet eerst nog een stukje meeschuift.
      className={`relative z-20 -mx-6 px-6 pb-3 md:-mx-8 md:px-8 ${totDeNotch ? "pt-[calc(1rem+env(safe-area-inset-top))]" : "pt-4"} ${
        plakkerig ? "sticky top-0 -mt-3 md:-mt-14" : "shrink-0"
      }`}
    >
      {/* Doorschijnend glas achter de kop, met een masker dat de onderkant
          geleidelijk laat weglopen. Zo is er geen harde rand onder de kop: het
          glas en de blur faden samen uit over de laatste 24 px. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[calc(100%+24px)] backdrop-blur-xl"
        style={{
          backgroundColor: "color-mix(in srgb, var(--page) 78%, transparent)",
          maskImage: "linear-gradient(to bottom, #000 0%, #000 calc(100% - 24px), transparent 100%)",
          WebkitMaskImage: "linear-gradient(to bottom, #000 0%, #000 calc(100% - 24px), transparent 100%)",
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
        <div className="min-w-0 text-center">
          <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]">{titel}</h1>
          {ondertitel ? (
            <p className="mt-0.5 truncate text-[12px] leading-tight text-[var(--muted)]">{ondertitel}</p>
          ) : null}
        </div>
        {rechts ?? <span aria-hidden="true" />}
      </div>
    </div>
  );
}
