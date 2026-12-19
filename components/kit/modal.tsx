"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { animate, motion, useDragControls, useMotionValue, useMotionValueEvent } from "framer-motion";
import { X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useScrollShadow } from "@/hooks/use-scroll-shadow";
import { cn } from "@/lib/utils";
import { useSluier } from "@/lib/use-sluier";
import { useApp } from "@/components/AppProvider";

/** Sluit de sheet met dezelfde animatie als de rode kruis-knop/ernaast klikken. */
const ModalSluitContext = createContext<(() => void) | null>(null);
export function useModalSluitAnimatie() {
  return useContext(ModalSluitContext);
}

/**
 * Eén modal voor de hele app: sheet-stijl (schuift van onderen omhoog,
 * afgeronde bovenhoeken, grabber om weg te vegen). Achtergrond wit.
 * Met `kop` blijft de titel staan als dekkend vlak; de schaduw verschijnt
 * pas als de lijst niet meer bovenaan staat.
 */
export function Modal({
  open,
  onOpenChange,
  title,
  beschrijving,
  beschrijvingKlasse = "t-meta",
  children,
  className,
  kop,
  voet,
  onOpenAutoFocus,
  gecentreerd = false,
  waarschuwing = false,
  icon,
  linksboven,
  rechtsboven,
  bottomPadding = 0,
  vastHoogte = false,
  vasteHoogte = false,
  opInhoud = false,
  inhoudVast = false,
  inhoudKlasse = "px-5",
  sluitRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lege string = geen titel tonen (wel voor screenreaders). */
  title: string;
  /** Weglaten als de dialoog geen ondertitel heeft. */
  beschrijving?: React.ReactNode;
  /** Type-rol van de regel onder de titel. Standaard `t-meta`. */
  beschrijvingKlasse?: string;
  children?: React.ReactNode;
  className?: string;
  /** Blijft bij de titel staan, boven de scrollende children. */
  kop?: React.ReactNode;
  /** Blijft onder de scrollende lijst staan. */
  voet?: React.ReactNode;
  onOpenAutoFocus?: (event: Event) => void;
  /** Ruime, gecentreerde bevestigingssheet: alle tekst gecentreerd en groter. */
  gecentreerd?: boolean;
  /** Grote donkergroene waarschuwingsdriehoek met uitroepteken boven de titel. */
  waarschuwing?: boolean;
  /** Optioneel icoon boven de titel, zoals een vinkje of waarschuwing. */
  icon?: React.ReactNode;
  /** Vrij element linksboven op de sheet, naast de sluitknop. */
  linksboven?: React.ReactNode;
  /** Vrij element rechtsboven, links van de sluitknop. */
  rechtsboven?: React.ReactNode;
  /** Extra witte ruimte onderaan de content (in px). */
  bottomPadding?: number;
  /**
   * Vul de maximale hoogte vanaf de eerste render. Nodig als de inhoud pas
   * later komt: anders groeit de sheet zichtbaar zodra de lijst laadt.
   */
  vastHoogte?: boolean;
  /** Vaste hoge sheet zonder de 50%-naar-80%-beweging (agenda, leveringen). */
  vasteHoogte?: boolean;
  /**
   * De sheet is zo hoog als zijn inhoud plus 20 px, in plaats van te beginnen
   * op de helft van het scherm. Voor korte lijsten zoals een bestelling.
   */
  opInhoud?: boolean;
  /** Horizontale marge en onderruimte van de scrollende inhoud. */
  inhoudKlasse?: string;
  /** De inhoud beheert zelf het scrollen binnen een vaste hoogte. */
  inhoudVast?: boolean;
  /** Krijgt de close-met-animatie, voor knoppen buiten de modal-children. */
  sluitRef?: { current: (() => void) | null };
}) {
  const { settings } = useApp();
  const atelier = settings.skin !== "cards";
  const gesplitst = kop !== undefined;
  const [lijst, setLijst] = useState<HTMLDivElement | null>(null);
  // In de eenvoudige modus scrolt de hele inhoud; die container bepaalt de gradient.
  const [lijstEenvoudig, setLijstEenvoudig] = useState<HTMLDivElement | null>(null);
  const schaduw = useScrollShadow(gesplitst ? lijst : lijstEenvoudig);
  const dragControls = useDragControls();
  // Sluiten animeert de sheet eerst naar beneden (zelfde beweging als bij het
  // openen); pas daarna gaat de dialoog echt dicht.
  const [naarBeneden, setNaarBeneden] = useState(false);
  const sluitBezig = useRef(false);
  // De donkere sluier achter de sheet loopt mee met dezelfde beweging: hij
  // fadet in tijdens het omhoogkomen en uit tijdens het wegzakken.
  const sluierFade = useMotionValue(1);
  useMotionValueEvent(sluierFade, "change", (waarde) => {
    document.documentElement.style.setProperty("--modal-sluier-dekking", String(waarde));
  });
  useEffect(() => {
    if (!open) return;
    setNaarBeneden(false);
    sluierFade.set(0);
    const beweging = animate(sluierFade, 1, { type: "spring", stiffness: 180, damping: 22, mass: 1 });
    return () => {
      beweging.stop();
      document.documentElement.style.removeProperty("--modal-sluier-dekking");
    };
  }, [open, sluierFade]);
  const sluitMetAnimatie = () => {
    if (sluitBezig.current) return;
    sluitBezig.current = true;
    setNaarBeneden(true);
    // Zelfde frame als de sheet-animatie, zodat dimmen en wegschuiven gelijk lopen.
    requestAnimationFrame(() => {
      void animate(sluierFade, 0, { duration: 0.18, ease: [0.3, 0, 0.8, 0.5] });
    });
    // Sluiten gebeurt pas als de sheet écht beneden is (zie onAnimationComplete
    // op de sheet), niet na een vaste tijd: anders knipt de animatie af.
  };
  useEffect(() => {
    if (sluitRef) sluitRef.current = sluitMetAnimatie;
  });

  // De sheet begint op de helft van het scherm. Scrollen laat hem meegroeien met
  // de beweging tot hij past (max 90% van het scherm); pas daarna scrolt de
  // inhoud. Past de inhoud al bij 60%, dan stopt hij daar en scrolt er niets.
  const groeiRef = useRef<HTMLDivElement | null>(null);
  const lijstRef = useRef<HTMLDivElement | null>(null);
  const [heeftVak, setHeeftVak] = useState(false);
  // Zolang een sheet open is, kleurt ook het gebied buiten de sheet mee.
  useSluier(open ? "sheet" : null);

  // iOS laat de pagina ingezoomd staan als er nog een veld focus heeft. Bij
  // sluiten het veld loslaten, dan springt het beeld terug.
  useEffect(() => {
    if (open) return;
    const actief = document.activeElement as HTMLElement | null;
    if (actief && actief !== document.body && typeof actief.blur === "function") actief.blur();
  }, [open]);

  const scherm = typeof window === "undefined" ? 800 : window.innerHeight;
  // De sheet begint op 60% van het scherm: genoeg om de mail te lezen zonder
  // eerst te hoeven slepen.
  const minHoogte = Math.round(scherm * 0.6);
  const maxHoogte = Math.round(scherm * 0.9);
  const hoogte = useMotionValue(minHoogte);

  // Hoe hoog moet de sheet zijn om de inhoud te laten passen? De bovenbalk
  // (h-14) zit buiten het scrollvak, dus die telt erbij.
  const pastHoogte = () => {
    const lijst = lijstRef.current;
    if (!lijst) return maxHoogte;
    return Math.min(maxHoogte, Math.max(minHoogte, lijst.scrollHeight + 56));
  };

  useEffect(() => {
    const vak = groeiRef.current;
    if (!vak || vasteHoogte || opInhoud) return;

    const groei = (delta: number, event: Event) => {
      const doel = pastHoogte();
      const huidig = hoogte.get();
      // Onder de minimumhoogte mag de sheet meebewegen met de vinger of het
      // trackpad: zo veeg je hem traploos naar beneden en daarna dicht.
      // Per beweging hooguit 36 px, anders schiet één momentum-tik van een
      // trackpad de sheet in één keer naar beneden.
      const stap = Math.max(-30, Math.min(30, delta));
      const volgende = Math.max(0, Math.min(doel, huidig + stap));
      const lijst = lijstRef.current;
      const bovenaan = !lijst || lijst.scrollTop <= 0;
      // Groeien doet de sheet alleen zolang de inhoud bovenaan staat; terug
      // scrollen gaat eerst door de inhoud en pas bovenaan krimpt de sheet.
      if (!bovenaan) return;
      const kanGroeien = delta > 0 ? huidig < doel - 0.5 : huidig > 0.5;
      if (!kanGroeien) return;
      event.preventDefault();
      hoogte.set(volgende);
      // Ver genoeg omlaag getrokken: dan sluiten.
      // Traploos volgt de sheet de beweging tot hij bijna weg is.
      if (volgende < Math.round(minHoogte * 0.25)) onOpenChange(false);
    };

    // Eén krachtige tik omlaag (een snelle veeg) sluit meteen, ook als de mail
    // nog niet bovenaan staat. Losse, langzame tikken blijven gewoon scrollen
    // en laten de sheet traploos meebewegen.
    const bijWiel = (event: WheelEvent) => {
      const lijst = lijstRef.current;
      const bovenaan = !lijst || lijst.scrollTop <= 0;
      if (event.deltaY <= -120) {
        onOpenChange(false);
        return;
      }
      groei(event.deltaY * 2.2, event);
    };

    let startY: number | null = null;
    let startHoogte = 0;
    // Netto beweging van deze aanraking; positief is omhoog (sheet groeit).
    let bewogen = 0;

    const bijAanraak = (event: TouchEvent) => {
      startY = event.touches[0]?.clientY ?? null;
      startHoogte = hoogte.get();
      bewogen = 0;
    };

    const bijBeweeg = (event: TouchEvent) => {
      const nu = event.touches[0]?.clientY ?? null;
      if (startY === null || nu === null) return;
      bewogen = startY - nu;
      const doel = pastHoogte();
      // Iets meer dan 1 op 1: de sheet haalt de vinger in, wat het laat
      // doorschieten in plaats van stug meeplakken.
      const volgende = Math.max(0, Math.min(doel, startHoogte + bewogen * 1.6));
      const lijst = lijstRef.current;
      const bovenaan = !lijst || lijst.scrollTop <= 0;
      if (!bovenaan) return;
      const kanGroeien = bewogen > 0 ? hoogte.get() < doel - 0.5 : hoogte.get() > 0.5;
      if (!kanGroeien) return;
      event.preventDefault();
      hoogte.set(volgende);
      if (volgende < Math.round(minHoogte * 0.25)) {
        onOpenChange(false);
      }
    };

    // Bij loslaten glijdt de sheet door naar de hoogte waarop de onderste
    // inhoud past, in plaats van halverwege de beweging te blijven staan.
    const bijEinde = () => {
      if (startY === null) return;
      startY = null;
      const lijst = lijstRef.current;
      const bovenaan = !lijst || lijst.scrollTop <= 0;
      if (!bovenaan) {
        // Een snelle veeg omlaag sluit ook als de mail nog niet bovenaan staat.
        if (bewogen <= -80) onOpenChange(false);
        return;
      }
      // Omlaag vegen sluit de sheet in één beweging, ook als hij uitgeklapt was;
      // eerst terug naar 60% en daar blijven hangen voelt als een muur.
      const begonUitgeklapt = startHoogte > minHoogte + 4;
      if (bewogen <= -60 || (begonUitgeklapt && bewogen <= -20)) {
        onOpenChange(false);
        return;
      }
      if (bewogen < 12) return;
      const doel = pastHoogte();
      if (hoogte.get() >= doel - 1) return;
      void animate(hoogte, doel, { type: "spring", stiffness: 240, damping: 28, mass: 0.9 });
    };

    document.addEventListener("wheel", bijWiel, { passive: false });
    document.addEventListener("touchstart", bijAanraak, { passive: true });
    document.addEventListener("touchmove", bijBeweeg, { passive: false });
    document.addEventListener("touchend", bijEinde, { passive: true });
    document.addEventListener("touchcancel", bijEinde, { passive: true });
    return () => {
      document.removeEventListener("wheel", bijWiel);
      document.removeEventListener("touchstart", bijAanraak);
      document.removeEventListener("touchmove", bijBeweeg);
      document.removeEventListener("touchend", bijEinde);
      document.removeEventListener("touchcancel", bijEinde);
    };
  }, [vasteHoogte, heeftVak, hoogte, minHoogte, maxHoogte, onOpenChange]);

  function bijVeeg(
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: { offset: { y: number }; velocity: { y: number } },
  ) {
    // Omlaag trekken sluit de sheet; de hoogte volgt het scrollen.

    if (info.offset.y > 70 || info.velocity.y > 500) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(value) => (value ? onOpenChange(true) : sluitMetAnimatie())}>
      <DialogContent
        showCloseButton={false}
        variant="sheet"
        onOpenAutoFocus={onOpenAutoFocus}
        {...(beschrijving === undefined ? { "aria-describedby": undefined } : {})}
        className={cn("bg-transparent p-0", className)}
      >
        <motion.div
          // iOS presenteert een sheet met een veer: stiffness 180, damping 22 is
          // de standaard die iOS 26 voor sheet-presentatie gebruikt (~0,82 damping,
          // gelijk aan Apple's spring(response: 0.5, dampingFraction: 0.825)).
          initial={{ y: "100%" }}
          animate={
            naarBeneden
              ? { y: "100%", transition: { duration: 0.18, ease: [0.3, 0, 0.8, 0.5] } }
              : { y: 0, transition: { type: "spring", stiffness: 180, damping: 22, mass: 1 } }
          }
          onAnimationComplete={() => {
            if (!naarBeneden) return;
            sluitBezig.current = false;
            onOpenChange(false);
          }}
          drag="y"
          dragListener={false}
          dragControls={dragControls}
          ref={(element) => {
            groeiRef.current = element;
            if (element && !heeftVak) setHeeftVak(true);
          }}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.5, bottom: 0.6 }}
          onDragEnd={bijVeeg}
          style={{
            height: opInhoud ? "auto" : vasteHoogte ? "85dvh" : hoogte,
            maxHeight: opInhoud ? "90dvh" : undefined,
            paddingBottom: opInhoud ? "calc(1rem + env(safe-area-inset-bottom))" : undefined,
          }}
          className={cn(
            "sheet-licht relative flex w-full flex-col overflow-hidden rounded-t-[2.25rem] border border-hairline bg-[var(--bg)] text-ink",
            atelier && "atelier-sheet",
          )}
        >
          {/* Bovenbalk: grabber, actie-pil links en de glazen sluitknop rechts.
              De inhoud schuift eronderdoor; de gradient verschijnt zodra er
              gescrold is. */}
          <div
            data-kleef-band="boven"
            data-schaduw={schaduw ? "aan" : "uit"}
            className={cn(
              "kleef pointer-events-none absolute inset-x-0 top-0 z-30 h-14",
              schaduw && "kleef-schaduw",
            )}
            style={{ ["--kleef-vlak" as string]: "var(--sheet-vlak, var(--bg))" }}
          >
            <div
              aria-hidden
              onPointerDown={(event) => dragControls.start(event)}
              className="pointer-events-auto absolute inset-x-0 top-[9px] flex cursor-grab touch-none justify-center pt-[5px] pb-[7px] select-none"
            >
              <div className="h-1 w-9 rounded-full bg-black/20 dark:bg-white/25" />
            </div>

            <div className="pointer-events-none absolute inset-x-0 top-2.5 flex items-start justify-between px-4">
              <div className="pointer-events-auto flex items-center gap-2">{linksboven}</div>
              <div className="pointer-events-auto flex items-center gap-2">
                {rechtsboven}
                {/* Zelfde glas als de nieuwe-mail-knop. */}
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Sluiten"
                  className="btn-primary focus-ring grid h-8 w-8 place-items-center rounded-full text-[var(--ink)] max-md:h-9 max-md:w-9"
                >
                  <X aria-hidden className="size-4 max-md:size-[18px]" strokeWidth={2.5} />
                </button>
              </div>
            </div>
          </div>

          {gesplitst ? (
            <>
              <div
                data-kleef=""
                data-kleef-band="titel"
                data-schaduw={schaduw ? "aan" : "uit"}
                className={cn(
                  "kleef kleef-titel relative z-20 shrink-0 px-5 pt-16",
                  schaduw && "kleef-schaduw",
                )}
                style={{ ["--kleef-vlak" as string]: "var(--sheet-vlak, var(--bg))" }}
              >
                <div className="flex flex-col gap-1 pb-4">
                  {waarschuwing && (
                    <div className="mb-2 flex justify-center" aria-hidden>
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        className="size-16 text-[var(--accent-fill)]"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path d="M12 3.34L2 20.66h20L12 3.34z" strokeLinejoin="round" />
                        <path d="M12 10v4M12 17h.01" strokeLinecap="round" strokeWidth={2.5} />
                      </svg>
                    </div>
                  )}
                  {icon && (
                    <div className="mb-2 flex justify-center" aria-hidden>
                      {icon}
                    </div>
                  )}
                  <DialogTitle className="t-title text-center text-ink">{title}</DialogTitle>
                  {beschrijving !== undefined && (
                    <DialogDescription className={cn(beschrijvingKlasse, "text-ink-muted")}>
                      {beschrijving}
                    </DialogDescription>
                  )}
                </div>
              </div>
              <div
                ref={(element) => {
                  setLijst(element);
                  lijstRef.current = element;
                }}
                className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
              >
                {kop !== undefined && (
                  <div
                    data-kleef-band="glas"
                    className="sticky top-0 z-10 shrink-0 bg-transparent px-5 pb-5"
                  >
                    {kop}
                  </div>
                )}
                {/* Ook de inhoud van een sheet houdt onderaan ruimte vrij voor
                    de home-indicator: daar staan vaak de knoppen. */}
                <div
                  className={`flex min-h-full flex-col gap-5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] ${inhoudKlasse}`}
                >
                  <ModalSluitContext.Provider value={sluitMetAnimatie}>{children}</ModalSluitContext.Provider>
                </div>
              </div>
              {voet !== undefined && (
                <div className="mx-[5%] flex shrink-0 justify-center px-5 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
                  {voet}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                ref={(element) => {
                  setLijstEenvoudig(element);
                  lijstRef.current = element;
                }}
                className={cn(
                  "flex min-h-0 flex-1 flex-col overscroll-contain",
                  inhoudVast ? "overflow-hidden" : "overflow-y-auto",
                  opInhoud ? "pb-0" : "pb-[calc(1rem+env(safe-area-inset-bottom))]",
                  gecentreerd ? "gap-6 px-6 pt-16 text-center" : cn("gap-4 pt-16", inhoudKlasse),
                )}
              >
                {title !== "" || beschrijving !== undefined ? (
                  <div
                    className={cn("flex flex-col", gecentreerd ? "gap-2 pb-4" : "gap-1 pb-4")}
                    style={{ paddingBottom: `${bottomPadding}px` }}
                  >
                    {waarschuwing && (
                      <div className="mb-3 flex justify-center" aria-hidden>
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          className="size-16 text-[var(--accent-fill)]"
                          stroke="currentColor"
                          strokeWidth={3}
                        >
                          <path d="M12 3.34L2 20.66h20L12 3.34z" strokeLinejoin="round" />
                          <path d="M12 10v4M12 17h.01" strokeLinecap="round" strokeWidth={2.5} />
                        </svg>
                      </div>
                    )}
                    {icon && (
                      <div className="mb-3 flex justify-center" aria-hidden>
                        {icon}
                      </div>
                    )}
                    {title !== "" && (
                      <DialogTitle className="t-title text-center text-ink">{title}</DialogTitle>
                    )}
                    {beschrijving !== undefined && (
                      <DialogDescription
                        className={cn(
                          gecentreerd ? "t-body text-center" : beschrijvingKlasse,
                          "text-ink-muted",
                        )}
                      >
                        {beschrijving}
                      </DialogDescription>
                    )}
                  </div>
                ) : (
                  <DialogTitle className="sr-only">Dialoog</DialogTitle>
                )}
                <ModalSluitContext.Provider value={sluitMetAnimatie}>{children}</ModalSluitContext.Provider>
              </div>
              {voet !== undefined && (
                <div className="mx-[5%] flex shrink-0 justify-center px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
                  {voet}
                </div>
              )}
            </>
          )}
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}
