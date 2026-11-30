"use client";

import { useEffect, useRef } from "react";

import { TopBar } from "./TopBar";

/**
 * De hoogte van de plakkende kop, zodat wat eronder plakt (de focus-selector)
 * precies daar begint. In een CSS-variabele op het document, want de selector
 * staat in een ander component.
 */
/**
 * Welke kop de variabelen bezit. Er kunnen meerdere paginakoppen in de boom
 * staan (bijvoorbeeld een verborgen variant); alleen de eigenaar mag ze bij
 * het opruimen weer weghalen, anders wist een verborgen kop de stand van de
 * zichtbare.
 */
let kopEigenaar: symbol | null = null;

function useKopHoogte(plakkend: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!plakkend || !ref.current) return;
    const kop = ref.current;
    const id = Symbol("kop");
    kopEigenaar = id;
    const meet = () => {
      if (kopEigenaar !== id) return;
      const hoogte = Math.round(kop.getBoundingClientRect().height);
      const main = kop.closest("main");
      let marge = 0;
      // De natuurlijke afstand tot de bovenkant van het scrollvlak: alleen
      // betrouwbaar zolang er niet gescrold is (anders plakt de kop al).
      if (main && main.scrollTop <= 1) {
        marge = Math.max(0, Math.round(kop.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop));
        document.documentElement.style.setProperty("--kop-plak-top", `${marge}px`);
      }
      // De selector plakt onder de kop: de bovenmarge plus de hoogte.
      const plakTop = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--kop-plak-top") || "0",
      );
      document.documentElement.style.setProperty("--kop-hoogte", `${Math.round((Number.isFinite(plakTop) ? plakTop : 0) + hoogte)}px`);
    };
    meet();
    const waarnemer = new ResizeObserver(meet);
    waarnemer.observe(kop);
    return () => {
      waarnemer.disconnect();
      if (kopEigenaar !== id) return;
      kopEigenaar = null;
      document.documentElement.style.removeProperty("--kop-hoogte");
      document.documentElement.style.removeProperty("--kop-plak-top");
    };
  }, [plakkend]);
  return ref;
}

/**
 * Eén vast stramien voor elke paginakop: klein kopje, de titel, en de
 * knoppencluster rechts uitgelijnd op de titelregel. Geen aparte marges per
 * pagina meer; alles zit hier.
 *
 * Op mobiel staat er geen witte balk boven: het iconen-eiland ligt rechtsboven
 * op de kop zelf, met de datum en de titel eronder. De navigatie zit daar
 * onderaan in de menubalk.
 */
export function PageTitle({
  eyebrow,
  title,
  subtitle,
  plakkend = true,
  eiland = true,
}: {
  eyebrow: string;
  title: string;
  /** Optionele regel onder de titel, voor een korte toelichting. */
  subtitle?: string;
  /**
   * Blijft bovenaan staan terwijl de inhoud eronder scrolt, met hetzelfde glas
   * en dezelfde fade als de losse rechterpagina's. Standaard aan; een kop die
   * binnen een schuifpagina staat zet dit uit.
   */
  plakkend?: boolean;
  /** Toon het iconen-eiland rechtsboven (belletje); op de scanpagina niet. */
  eiland?: boolean;
}) {
  const kopRef = useKopHoogte(plakkend);
  // `flow-root` houdt de bovenmarge van de datum binnen de kop; zonder dat
  // klapt die marge naar buiten en schuift de datum onder het eiland.
  return (
    <header
      ref={kopRef}
      className={`relative flow-root mb-[38px] md:mb-[52px] ${plakkend ? "sticky top-[var(--kop-plak-top,0px)] z-20" : ""}`}
    >
      {plakkend ? (
        <>
          <div
            aria-hidden="true"
            className="kop-glas pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: "calc(-1 * var(--kop-plak-top, 0px))" }}
          />
          <div aria-hidden="true" className="kop-fade pointer-events-none absolute inset-x-0 top-full h-6" />
        </>
      ) : null}
      {/* Op mobiel trekt het eiland 8 px naar buiten, zodat het rechts gelijk
          staat met de focus-selector (die ook 8 px buiten de marge valt). */}
      {/* De rechterrand van het eiland valt samen met de rechterrand van de
          rijen eronder; op desktop blijft de oude marge. */}
      {eiland ? (
        <div className="absolute top-0 right-0 flex items-center max-md:right-0 md:static md:float-right md:mt-[22px] md:-right-2">
          <TopBar />
        </div>
      ) : null}

      {/* Op mobiel ligt het eiland boven de kop; de datum begint daaronder. */}
      <p className="relative mt-[37px] text-[11px] leading-none font-medium tracking-[0.16em] text-[var(--muted)] uppercase md:mt-0">
        {eyebrow}
      </p>
      <div className="relative mt-2 flex items-center justify-between gap-6">
        <h1 className="min-w-0 text-[26px] leading-[1.08] font-bold tracking-[-0.025em] text-[var(--ink)] md:text-[36px] md:leading-[1.05] md:tracking-[-0.03em]">
          {title}
        </h1>
      </div>
      {subtitle ? (
        <p className="relative mt-1 text-[13px] text-[var(--muted)] max-md:text-[14px]">{subtitle}</p>
      ) : null}
    </header>
  );
}
