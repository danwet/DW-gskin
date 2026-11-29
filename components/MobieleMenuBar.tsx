"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { startScanMet } from "@/lib/scan-start";
import { GearIcon, NavIcon, type NavIconNaam } from "./nav-iconen";

/**
 * De menubalk onderaan op mobiel: één zwevende pil van glas met vijf keuzes.
 * Vier pagina's en het tandwiel voor de instellingen. De actieve keuze heeft
 * een "druppel" die naar de gekozen kolom schuift en bij het wisselen heel even
 * oplicht — één element, zodat hij nooit verspringt.
 */
const TABS: { href: string; label: string; icon: NavIconNaam }[] = [
  { href: "/bewaren", label: "Apart", icon: "save" },
  { href: "/scan", label: "Scannen", icon: "scan" },
  // Home staat in het midden van de balk: twee keuzes links, één rechts.
  { href: "/", label: "Focus", icon: "home" },
  { href: "/afgehandeld", label: "Verwerkt", icon: "done" },
];

/** De instellingen staan als vijfde keuze in de balk; het zijn een pagina. */
const INSTELLINGEN = { href: "/instellingen", label: "Instellingen" };

const AANTAL = TABS.length + 1;

export function MobieleMenuBar() {
  const pathname = usePathname();
  const router = useRouter();
  const cameraRef = useRef<HTMLInputElement | null>(null);

  /**
   * Scannen opent meteen de camera: die moet binnen de tik starten, anders
   * weigert iOS hem. Het scherm gaat alvast naar /scan, zodat de foto daar
   * direct in het controleformulier belandt en je bij annuleren gewoon op het
   * scanscherm staat.
   */
  const openCamera = () => {
    router.push("/scan");
    cameraRef.current?.click();
  };

  const gevonden = pathname.startsWith(INSTELLINGEN.href)
    ? TABS.length
    : TABS.findIndex((tab) => (tab.href === "/" ? pathname === "/" : pathname.startsWith(tab.href)));
  // Geen enkele tab actief (zoals op /agent, dat in de instellingen zit): dan
  // staat de druppel nergens, in plaats van op de eerste.
  const index: number | null = gevonden >= 0 ? gevonden : null;

  // De druppel licht 140 ms op als de keuze verandert; dat korte moment maakt
  // het vloeibaar. Langer voelt onrustig.
  const [lift, setLift] = useState(false);
  const vorige = useRef(index);
  useEffect(() => {
    if (vorige.current === index) return;
    vorige.current = index;
    if (index === null) return;
    setLift(true);
    const timer = window.setTimeout(() => setLift(false), 140);
    return () => window.clearTimeout(timer);
  }, [index]);

  return (
    <nav className="menubalk md:hidden" aria-label="Hoofdnavigatie">
      <div className="menubalk-glas">
        <div className="menubalk-tabs" style={{ gridTemplateColumns: `repeat(${AANTAL}, 1fr)` }}>
          {/* De druppel: één element binnen het raster, zodat zijn breedte
              precies één kolom is. De positie doet een CSS-transitie; het
              optillen en de kleur doet een binnenlaag, zodat die twee
              bewegingen elkaar niet overschrijven. */}
          {index !== null ? (
            <span
              className="menubalk-druppel"
              style={{
                width: `calc(100% / ${AANTAL})`,
                transform: `translateX(${index * 100}%)`,
              }}
              aria-hidden="true"
            >
              <span className="menubalk-druppel-vulling" data-lift={lift ? "aan" : "uit"} />
            </span>
          ) : null}
          {TABS.map((tab, tabIndex) => {
            const active = tabIndex === index;
            const inhoud = (
              <>
                <motion.span
                  className="menubalk-icoon"
                  initial={false}
                  animate={active ? { scale: [0.92, 1.08, 1] } : { scale: 1 }}
                  transition={{ duration: 0.3, ease: "easeInOut" }}
                >
                  <NavIcon name={tab.icon} active={active} size={20} stroke={active ? 2.4 : 2} />
                </motion.span>
                <span className="menubalk-label">{tab.label}</span>
              </>
            );
            // Scannen is geen link maar een camera: de tik zelf moet de camera
            // openen, en daarna gaat de foto naar het scanscherm.
            if (tab.href === "/scan") {
              return (
                <button
                  key={tab.href}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  className={`menubalk-tab ${active ? "is-actief" : ""}`}
                  onClick={openCamera}
                >
                  {inhoud}
                </button>
              );
            }
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`menubalk-tab ${active ? "is-actief" : ""}`}
              >
                {inhoud}
              </Link>
            );
          })}

          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              const bestand = event.target.files?.[0];
              event.currentTarget.value = "";
              if (!bestand) return;
              startScanMet(bestand);
              router.push("/scan");
            }}
          />

          <Link
            href={INSTELLINGEN.href}
            aria-current={index === TABS.length ? "page" : undefined}
            className={`menubalk-tab ${index === TABS.length ? "is-actief" : ""}`}
            onClick={(event) => {
              // Sta je al in een submenu van de instellingen, dan brengt een
              // nieuwe tik je terug naar het hoogste niveau.
              if (pathname.startsWith(INSTELLINGEN.href)) {
                event.preventDefault();
                window.dispatchEvent(new Event("dw:instellingen-naar-boven"));
              }
            }}
          >
            <span className="menubalk-icoon">
              <GearIcon size={20} stroke={index === TABS.length ? 2.4 : 2} />
            </span>
            <span className="menubalk-label">{INSTELLINGEN.label}</span>
          </Link>
        </div>
      </div>
    </nav>
  );
}
