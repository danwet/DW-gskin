"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { PAGINA_VAK } from "@/lib/page-layout";
import { SchermKop } from "./SchermKop";
import { useApp } from "./AppProvider";

/**
 * Eén universele rechterpagina voor de hele app. Schuift van rechts in, heeft
 * altijd dezelfde kop — terugknop links, de titel in het midden, optioneel een
 * knop rechts, met een glaslaag en een fade — en de inhoud scrolt daaronder
 * door. Sluiten doet de aanroeper, zodat elke pagina dezelfde beweging houdt en
 * de terug-veeg van iOS op dezelfde plek blijft werken.
 */
export function SchuifPagina({
  open,
  titel,
  ondertitel,
  onSluit,
  rechts,
  links,
  sluitX = false,
  laag = "z-50",
  kop,
  kant = "rechts",
  children,
}: {
  open: boolean;
  titel: string;
  /** Kleine regel onder de titel in de kop. */
  ondertitel?: string;
  onSluit: () => void;
  /** Optionele knop rechts in de kop. */
  rechts?: ReactNode;
  /** Vervangt de terugknop links (bijv. de bel in het notificatiecentrum). */
  links?: ReactNode;
  /** Toon rechts een X-sluitknop in plaats van `rechts`. */
  sluitX?: boolean;
  /** Laag boven de rest; het berichtenscherm moet boven het lipje uitkomen. */
  laag?: string;
  /** Eigen kop in plaats van de standaard scherm-kop (bijv. de hero). */
  kop?: ReactNode;
  /** Van welke kant de pagina inschuift. */
  kant?: "links" | "rechts";
  children: ReactNode;
}) {
  const { settings } = useApp();
  const atelier = settings.skin === "dashboard";
  // Portals kunnen pas na de eerste render aan de clientkant.
  const [klaar, setKlaar] = useState(false);
  useEffect(() => setKlaar(true), []);

  // Op mobiel schuift de pagina onder de bestaande kop door; daarvoor meten we
  // waar die kop ophoudt, zodat de bovenbalk zichtbaar blijft.
  const [balkHoogte, setBalkHoogte] = useState(51);
  useEffect(() => {
    if (!open || !atelier) return;
    const meet = () => {
      const balk = document.querySelector<HTMLElement>(".atelier>header");
      if (!balk) return;
      const mobiel = window.matchMedia("(max-width: 767px)").matches;
      setBalkHoogte(mobiel ? Math.round(balk.getBoundingClientRect().bottom) : 0);
    };
    meet();
    window.addEventListener("resize", meet);
    return () => window.removeEventListener("resize", meet);
  }, [open, atelier]);

  // Zolang er een scherm van rechts open staat, mag de vaste strook bovenin
  // (de iOS-veilige marge) transparant zijn: dan schuift de pagina zelf onder
  // de notch door in plaats van tegen een stilstaande band.
  useEffect(() => {
    if (!open) return;
    zetBovenrand("open");
    return () => zetBovenrand("dicht");
  }, [open]);
  if (!klaar) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <>
        {/* Bij een popup van links sluit je hem door ernaast te klikken. */}
        {kant === "links" ? (
          <button
            key="popup-sluier"
            type="button"
            aria-label="Sluiten"
            onClick={onSluit}
            className="atelier-popup-sluier"
          />
        ) : null}
        <motion.div
          key="schuifpagina"
          initial={{ x: kant === "links" ? "-100%" : "100%" }}
          animate={{ x: 0 }}
          exit={{ x: kant === "links" ? "-100%" : "100%" }}
          transition={{ duration: 0.26, ease: [0.32, 0.72, 0, 1] }}
          className={`fixed inset-0 ${laag} flex flex-col overflow-hidden${atelier ? " atelier-pagina" : ""}${kant === "links" ? " atelier-popup-links" : ""}`}
          style={{ backgroundColor: "var(--page)", ["--popup-top" as string]: `${balkHoogte}px` } as CSSProperties}
        >
          {kop ? (
            <>
              {/* Eigen kop (zoals de hero): die staat buiten het scrollvlak,
                  zodat de inhoud er nooit overheen kan schuiven. */}
              <div className="shrink-0"><div className={`${PAGINA_VAK} w-full`}>{kop}</div></div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className={`${PAGINA_VAK} w-full`}>{children}</div>
              </div>
            </>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className={`${PAGINA_VAK} w-full`}>
                <SchermKop
                  titel={titel}
                  ondertitel={ondertitel}
                  onTerug={onSluit}
                  rechts={rechts}
                  links={links}
                  sluitX={sluitX}
                  totDeNotch
                />
                {/* Vaste ruimte onder de kop, zodat geen enkele pagina zijn eerste
                    regel onder het glas begint. De kop is op mobiel 12 px omhoog
                    getrokken (-mt-3), dus die tellen we erbij op. */}
                <div className="pt-[27px] md:pt-[16px]">{children}</div>
              </div>
            </div>
          )}
        </motion.div>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/** Houdt bij hoeveel schermen er open staan, zodat de laatste de strook terugzet. */
let openSchermen = 0;
function zetBovenrand(stand: "open" | "dicht") {
  if (stand === "open") openSchermen += 1;
  else openSchermen = Math.max(0, openSchermen - 1);
  const wortel = document.documentElement;
  if (openSchermen > 0) wortel.dataset.schuif = "open";
  else delete wortel.dataset.schuif;
}
