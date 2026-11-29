"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { PAGINA_VAK } from "@/lib/page-layout";
import { SchermKop } from "./SchermKop";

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
  onSluit,
  rechts,
  laag = "z-50",
  children,
}: {
  open: boolean;
  titel: string;
  onSluit: () => void;
  /** Optionele knop rechts in de kop. */
  rechts?: ReactNode;
  /** Laag boven de rest; het berichtenscherm moet boven het lipje uitkomen. */
  laag?: string;
  children: ReactNode;
}) {
  // Portals kunnen pas na de eerste render aan de clientkant.
  const [klaar, setKlaar] = useState(false);
  useEffect(() => setKlaar(true), []);
  if (!klaar) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="schuifpagina"
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ duration: 0.26, ease: [0.32, 0.72, 0, 1] }}
          className={`fixed inset-0 ${laag} flex flex-col overflow-hidden bg-[var(--page)]`}
          style={{ paddingTop: "env(safe-area-inset-top)" }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className={`${PAGINA_VAK} w-full`}>
              <SchermKop titel={titel} onTerug={onSluit} rechts={rechts} />
              {/* Vaste ruimte onder de kop, zodat geen enkele pagina zijn eerste
                  regel onder het glas begint. De kop is op mobiel 12 px omhoog
                  getrokken (-mt-3), dus die tellen we erbij op. */}
              <div className="pt-[42px] max-md:pt-[42px] md:pt-[16px]">{children}</div>
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
