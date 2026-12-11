"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, CalendarDays } from "lucide-react";

const WEEKDAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"] as const;

type Zicht = { jaar: number; maand: number };

function todayIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}
function fromIso(iso: string): Date {
  const [jaar, maand, dag] = iso.split("-").map(Number);
  return new Date(Date.UTC(jaar, maand - 1, dag));
}
function maandTitel(zicht: Zicht): string {
  const tekst = new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(zicht.jaar, zicht.maand, 1)),
  );
  return tekst.charAt(0).toUpperCase() + tekst.slice(1);
}
function zichtVan(iso: string): Zicht {
  const bron = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayIso();
  return { jaar: Number(bron.slice(0, 4)), maand: Number(bron.slice(5, 7)) - 1 };
}
function voegMaandToe(zicht: Zicht, delta: number): Zicht {
  const d = new Date(Date.UTC(zicht.jaar, zicht.maand + delta, 1));
  return { jaar: d.getUTCFullYear(), maand: d.getUTCMonth() };
}
function cellen(zicht: Zicht): { iso: string; inMaand: boolean }[] {
  const eerste = new Date(Date.UTC(zicht.jaar, zicht.maand, 1));
  const offset = (eerste.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(zicht.jaar, zicht.maand, 1 - offset));
  return Array.from({ length: 42 }, (_, index) => {
    const dag = new Date(start);
    dag.setUTCDate(start.getUTCDate() + index);
    const iso = dag.toISOString().slice(0, 10);
    return { iso, inMaand: dag.getUTCMonth() === zicht.maand };
  });
}
function toonDatum(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    fromIso(iso),
  );
}
function ariaDatum(iso: string): string {
  const tekst = new Intl.DateTimeFormat("nl-NL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(fromIso(iso));
  return tekst.charAt(0).toUpperCase() + tekst.slice(1);
}

const slide = {
  enter: (richting: number) => ({ x: richting > 0 ? "100%" : "-100%" }),
  center: { x: 0 },
  exit: (richting: number) => ({ x: richting > 0 ? "-100%" : "100%" }),
};

/**
 * Datumpicker zoals in de GodsDienst-app (maandsgewijs vegen met vinger, muis
 * of trackpad), maar in de huisstijl van Gskin.
 */
export function DatumKalender({
  waarde,
  onChange,
  label = "Datum",
  leeg = "Kies",
  onOpenChange,
  nietInHetVerleden = false,
}: {
  waarde: string;
  onChange: (iso: string) => void;
  label?: string;
  leeg?: string;
  onOpenChange?: (open: boolean) => void;
  /** Dagen vóór vandaag niet aanklikbaar maken (voor taken). */
  nietInHetVerleden?: boolean;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const paneelRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [zicht, setZicht] = useState<Zicht>(() => zichtVan(waarde));
  const [richting, setRichting] = useState(1);
  const [drag, setDrag] = useState(false);
  const pointerStart = useRef({ x: 0, y: 0 });
  const geswiped = useRef(false);
  const laatsteWielTijd = useRef(0);
  const wielGewisseld = useRef(false);
  const vandaag = todayIso();
  const weergave = toonDatum(waarde);

  const sluit = () => setOpen(false);
  const openKalender = () => {
    setOpen(true);
    setZicht(zichtVan(waarde));
    setRichting(1);
  };
  const gaNaar = (delta: number) => {
    setRichting(delta);
    setZicht((huidig) => voegMaandToe(huidig, delta));
  };

  useEffect(() => {
    if (open) setZicht(zichtVan(waarde));
  }, [open, waarde]);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // Laat het kalendervenster bijna de volle breedte van het formulier pakken,
  // ook als het datumveld zelf maar een deel van de breedte is (tijd ernaast).
  useLayoutEffect(() => {
    if (!open) return;
    const el = paneelRef.current;
    if (!el) return;
    const form = root.current?.closest(".plan-form") as HTMLElement | null;
    if (form && root.current) {
      const veld = root.current.getBoundingClientRect();
      const kader = form.getBoundingClientRect();
      el.style.left = `${kader.left - veld.left}px`;
      el.style.width = `${kader.width}px`;
      el.style.right = "auto";
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function buiten(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) sluit();
    }
    function toets(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      sluit();
    }
    document.addEventListener("mousedown", buiten);
    document.addEventListener("keydown", toets, true);
    return () => {
      document.removeEventListener("mousedown", buiten);
      document.removeEventListener("keydown", toets, true);
    };
  }, [open]);

  function bijPointerDown(event: React.PointerEvent) {
    pointerStart.current = { x: event.clientX, y: event.clientY };
    geswiped.current = false;
    setDrag(true);
  }
  function bijPointerUp(event: React.PointerEvent) {
    setDrag(false);
    const dx = event.clientX - pointerStart.current.x;
    const dy = event.clientY - pointerStart.current.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      geswiped.current = true;
      gaNaar(dx < 0 ? 1 : -1);
    }
  }
  function bijWheel(event: React.WheelEvent) {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    // Eén maand per veeg. Binnen dezelfde veeg (momentum-events < ~30ms apart)
    // wisselen we maar één keer; pas na een korte stilte telt een nieuwe veeg.
    const nu = performance.now();
    if (nu - laatsteWielTijd.current > 30) wielGewisseld.current = false;
    laatsteWielTijd.current = nu;
    if (wielGewisseld.current) return;
    if (Math.abs(event.deltaX) < 6) return;
    wielGewisseld.current = true;
    gaNaar(event.deltaX > 0 ? 1 : -1);
  }

  return (
    <div ref={root} className="datumkalender-veld">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={weergave ? `${label}, ${ariaDatum(waarde)}` : label}
        onClick={() => (open ? sluit() : openKalender())}
        className="veld-underline datumkalender-trigger"
      >
        <span className={weergave ? "" : "datumkalender-leeg"}>{weergave || leeg}</span>
        <CalendarDays size={16} className="datumkalender-icoon" aria-hidden />
      </button>

      {open ? (
        <div ref={paneelRef} className="datumkalender-paneel" role="dialog" aria-modal="false" aria-label={label}>
          <div className="datumkalender-kop">
            <button type="button" className="datumkalender-nav" aria-label="Vorige maand" onClick={() => gaNaar(-1)}>
              <ArrowLeft size={16} aria-hidden />
            </button>
            <span className="datumkalender-maand">{maandTitel(zicht)}</span>
            <button type="button" className="datumkalender-nav" aria-label="Volgende maand" onClick={() => gaNaar(1)}>
              <ArrowRight size={16} aria-hidden />
            </button>
          </div>
          <div
            className={"datumkalender-veeg" + (drag ? " is-drag" : "")}
            onPointerDown={bijPointerDown}
            onPointerUp={bijPointerUp}
            onPointerCancel={() => setDrag(false)}
            onWheel={bijWheel}
            style={{ touchAction: "pan-y" }}
          >
            <AnimatePresence initial={false} mode="popLayout" custom={richting}>
              <motion.div
                key={`${zicht.jaar}-${zicht.maand}`}
                custom={richting}
                variants={slide}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: "spring", stiffness: 320, damping: 34 }}
              >
                <div className="datumkalender-weekrij">
                  {WEEKDAGEN.map((dag) => (
                    <span key={dag} className="datumkalender-week">{dag}</span>
                  ))}
                </div>
                <div className="datumkalender-raster">
                  {cellen(zicht).map((cel) => {
                    const gekozen = cel.iso === waarde;
                    const isVandaag = cel.iso === vandaag;
                    const verleden = nietInHetVerleden && cel.iso < vandaag;
                    return (
                      <button
                        key={cel.iso}
                        type="button"
                        disabled={verleden}
                        aria-pressed={gekozen}
                        aria-label={ariaDatum(cel.iso)}
                        data-vandaag={isVandaag ? "true" : undefined}
                        className={
                          "datumkalender-dag" +
                          (cel.inMaand ? "" : " is-uit") +
                          (gekozen ? " is-gekozen" : "") +
                          (isVandaag ? " is-vandaag" : "") +
                          (verleden ? " is-verleden" : "")
                        }
                        onClick={() => {
                          if (geswiped.current) {
                            geswiped.current = false;
                            return;
                          }
                          onChange(cel.iso);
                          sluit();
                        }}
                      >
                        {Number(cel.iso.slice(8, 10))}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      ) : null}
    </div>
  );
}
