"use client";

import { useEffect, useRef, type ReactNode } from "react";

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
  links,
  sluitX = false,
  plakkerig = true,
  totDeNotch = false,
  plakTop,
  plakMarge = 0,
}: {
  titel: string;
  /** Laat het glas tot in de iOS-veilige marge lopen (schermen van rechts). */
  totDeNotch?: boolean;
  /** Kleine regel onder de titel, bijvoorbeeld het e-mailadres. */
  ondertitel?: string;
  onTerug: () => void;
  rechts?: ReactNode;
  /** Vervangt de terugknop links (bijvoorbeeld de bel in het notificatiecentrum). */
  links?: ReactNode;
  /** Toon rechts een X-sluitknop in plaats van `rechts`. */
  sluitX?: boolean;
  /** Staat de kop zelf in het scrollvlak (instellingen) of erbuiten (panelen)? */
  plakkerig?: boolean;
  /** Waar de kop plakt; in de instellingen onder de vaste bovenbalk. */
  plakTop?: string;
  /** Dek deze marge boven de kop mee, zodat de kop niet omhoog springt. */
  plakMarge?: number;
}) {
  // De hoogte van de plakkende kop, zodat inhoud eronder (zoals de
  // Verwerkt-tabs) precies daaronder kan blijven staan.
  const kopRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!plakkerig || !kopRef.current) return;
    const el = kopRef.current;
    const meet = () => {
      document.documentElement.style.setProperty(
        "--scherm-kop-hoogte",
        `${Math.round(el.getBoundingClientRect().height)}px`,
      );
    };
    meet();
    const kijker = new ResizeObserver(meet);
    kijker.observe(el);
    return () => {
      kijker.disconnect();
      document.documentElement.style.removeProperty("--scherm-kop-hoogte");
    };
  }, [plakkerig]);

  return (
    <div
      ref={kopRef}
      style={plakkerig && plakTop ? { top: plakTop } : undefined}
      // `-mt-3`: de kop begint precies bovenaan het scrollvlak, zodat hij bij
      // scrollen meteen blijft staan en niet eerst nog een stukje meeschuift.
      className={`relative z-20 -mx-6 px-6 pb-3 md:-mx-8 md:px-8 ${totDeNotch ? "pt-[calc(1rem+env(safe-area-inset-top))]" : "pt-4"} ${
        plakkerig ? "sticky top-0 -mt-3 md:-mt-14" : "shrink-0"
      }`}
    >
      {/* Glas achter de kop. Het vlak begint bovenaan de kop — die reikt op
          mobiel tot in de iOS-veilige marge — en loopt eronder nog 24 px door
          met een fade, zodat de inhoud er zacht onderdoor gaat. */}
      <div aria-hidden="true" className="kop-glas pointer-events-none absolute inset-0" />
      {plakMarge > 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-full"
          style={{ height: plakMarge, backgroundColor: "var(--page)" }}
        />
      ) : null}
      <div aria-hidden="true" className="kop-fade pointer-events-none absolute inset-x-0 top-full h-6" />

      {/* De knoppen zijn op mobiel 21% opgezoomd; de kolommen groeien mee,
          zodat de terugknop links blijft en het belletje rechts. */}
      <div className="relative grid grid-cols-[44px_1fr_44px] items-center md:grid-cols-[36px_1fr_36px]">
        {links ?? (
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
        )}
        <div className="min-w-0 text-center">
          <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-[var(--ink)]">{titel}</h1>
          {ondertitel ? (
            <p className="mt-0.5 truncate text-[12px] leading-tight text-[var(--muted)]">{ondertitel}</p>
          ) : null}
        </div>
        {sluitX ? (
          <button
            type="button"
            onClick={onTerug}
            aria-label="Sluiten"
            className="glass-chip focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--ink)]"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12" />
              <path d="M18 6L6 18" />
            </svg>
          </button>
        ) : (
          rechts ?? <span aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
