"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useGeschiedenisLaag } from "@/lib/use-geschiedenis-laag";
import { SchuifPagina } from "./SchuifPagina";
import { NavIcon } from "./nav-iconen";
import {
  enableNotifications,
  notificationPermission,
  notificationsSupported,
  setWantedOnThisDevice,
  wantedOnThisDevice,
} from "@/lib/desktop-notify";
import { timeZoneOf } from "./AgentInbox";
import { focusTabFor, InboxModal } from "./InboxGrid";
import { setFocusTab } from "@/lib/focus-tab";
import { useApp } from "./AppProvider";
import type { MailAssessment } from "@/lib/agent/types";

/**
 * Eén breedte voor alle schermen; het dashboard is daarin leidend. Zo ziet het
 * paneel er overal hetzelfde uit, ook op pagina's zonder rechterkolom.
 */
const PANEEL_BREEDTE = 356;

/** Open enveloppe voor gelezen mail, gesloten voor ongelezen. */
function Enveloppe({ ongelezen, scan }: { ongelezen: boolean; scan?: boolean }) {
  return (
    <span aria-hidden className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center">
      <NavIcon
        name={scan ? "scan" : ongelezen ? "mail" : "mail-open"}
        active={scan ? false : ongelezen}
        size={15}
        stroke={1.7}
        className={!scan && ongelezen ? "translate-y-px" : undefined}
      />
    </span>
  );
}

/** Is dit label een focus (waar de kaart staat) of een uitkomst? */
function isFocusLabel(label: string): boolean {
  // Declareren is een tab op het focus-dashboard, dus een huisje; "Gedeclareerd"
  // is een echte uitkomst en houdt de pijl.
  return label === "Moet" || label === "Mag" || label === "Hoeft niet" || label === "Declareren";
}

/** De tab waar een nieuwe kaart in komt, zodat je dat al bij de melding ziet. */
function focusLabel(item: MailAssessment): string {
  switch (focusTabFor(item)) {
    case "urgent":
      return "Moet";
    case "later":
      return "Mag";
    case "declare":
      return "Declareren";
    default:
      return "Hoeft niet";
  }
}

export function NotificationsBell({
  items,
  newItems = [],
  recent = [],
  ongelezenIds = [],
  onToggleHandled,
  onDeclare,
  onOpenNewItem,
  onMarkAllNewRead,
  onRemoveItem,
  onReloadInbox,
  onInboxError,
}: {
  items: MailAssessment[];
  newItems?: MailAssessment[];
  /** Eerder binnengekomen mail met wat er daarna mee gebeurde. */
  recent?: { item: MailAssessment; uitkomst: string; at: string }[];
  /** Ongelezen gesprekken: open of gesloten enveloppe in de lijst. */
  ongelezenIds?: string[];
  onToggleHandled: (item: MailAssessment) => void;
  onDeclare: (item: MailAssessment, declaration: "none" | "pending" | "declared") => void;
  onOpenNewItem?: (item: MailAssessment) => void;
  onMarkAllNewRead?: () => void;
  onRemoveItem?: (conversationId: string) => void;
  onReloadInbox?: () => void;
  onInboxError?: (message: string) => void;
}) {
  const { settings } = useApp();
  const atelier = settings.skin === "dashboard";
  const ongelezen = new Set(ongelezenIds);
  const [open, setOpen] = useState(false);
  // Op een telefoon opent het belletje een eigen pagina van rechts; op een
  // groot scherm blijft het het losse paneel naast het eiland.
  const [mobiel, setMobiel] = useState(false);
  const [paginaOpen, setPaginaOpen] = useState(false);
  // De terug-veeg van iOS sluit deze pagina in plaats van de app te verlaten.
  const sluitPagina = useGeschiedenisLaag(paginaOpen, () => setPaginaOpen(false));
  // Een portal mag pas na de eerste render: op de server bestaat document niet.
  const [gemonteerd, setGemonteerd] = useState(false);
  useEffect(() => setGemonteerd(true), []);
  const knopRef = useRef<HTMLButtonElement | null>(null);
  /** Positie van het paneel: rechts tegen de kantlijn, pijl onder het icoon. */
  const [plaats, setPlaat] = useState<{ top: number; right: number; pijl: number; breedte: number } | null>(null);
  const [selected, setSelected] = useState<MailAssessment | null>(null);
  const [desktop, setDesktop] = useState<NotificationPermission | "unsupported">("default");
  const [desktopWanted, setDesktopWanted] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const bij = () => setMobiel(mq.matches);
    bij();
    mq.addEventListener("change", bij);
    return () => mq.removeEventListener("change", bij);
  }, []);

  // De toestemming van de browser is de waarheid: staat hij op "granted", dan
  // zijn meldingen aan — ook als de lokale vlag ooit is blijven hangen.
  const syncPermission = useCallback(() => {
    if (typeof window === "undefined") return;
    const permission = notificationPermission();
    setDesktop(permission);
    if (permission === "granted") {
      setWantedOnThisDevice(true);
      setDesktopWanted(true);
    } else {
      setDesktopWanted(wantedOnThisDevice());
    }
  }, []);

  useEffect(() => {
    syncPermission();
    window.addEventListener("focus", syncPermission);
    return () => window.removeEventListener("focus", syncPermission);
  }, [syncPermission]);

  // Het paneel hangt vast aan het scherm: rechts tegen dezelfde kantlijn als de
  // topbalk, met de pijl precies onder het icoon. Bij een maatwijziging opnieuw.
  useEffect(() => {
    if (!open) return;
    const bereken = () => {
      const knop = knopRef.current;
      const rij = knop?.parentElement?.parentElement;
      if (!knop || !rij) return;
      const k = knop.getBoundingClientRect();

      // Op mobiel de volle breedte (met een kleine kantlijn), daarboven een
      // vaste breedte die rechts tegen de kantlijn van de pagina staat.
      const mobiel = window.matchMedia("(max-width: 767px)").matches;
      // Op mobiel dezelfde kantlijn als het icooneiland rechts heeft.
      const rand = 18;
      const breedte = mobiel
        ? Math.round(document.documentElement.clientWidth - rand * 2)
        : Math.min(PANEEL_BREEDTE, Math.max(220, Math.round(window.innerWidth - 48)));
      // Rechts uitlijnen tegen de kantlijn van de pagina. Die halen we uit de
      // rij van de topbalk zelf: dat is op elk scherm dezelfde rand, ook op
      // pagina's zonder rechterkolom.
      const rijVak = document.querySelector('[data-topbar-rij]')?.getBoundingClientRect();
      // In het dashboard is de kantlijn de rechterrand van de pagina-inhoud
      // (dezelfde marge als de kaarten en de hero), niet die van de topbalk.
      const hero = atelier ? document.querySelector(".atelier-hero") : null;
      const heroRechts = hero
        ? hero.getBoundingClientRect().right - (Number.parseFloat(getComputedStyle(hero).paddingRight) || 0)
        : null;
      const kantlijn = Math.round(heroRechts ?? rijVak?.right ?? rij.getBoundingClientRect().right);
      const links = kantlijn - breedte;
      // clientWidth in plaats van innerWidth: zo valt de rand van het paneel
      // precies op de kantlijn, ook als er een scrollbar staat.
      const rechts = mobiel ? rand : Math.max(12, Math.round(document.documentElement.clientWidth - kantlijn));
      const pijl = Math.min(breedte - 20, Math.max(20, Math.round(k.left + k.width / 2 - links)));
      setPlaat({ top: Math.round(k.bottom + 15), right: rechts, pijl, breedte });
    };
    bereken();
    window.addEventListener("resize", bereken);
    window.addEventListener("scroll", bereken, { passive: true });
    return () => {
      window.removeEventListener("resize", bereken);
      window.removeEventListener("scroll", bereken);
    };
  }, [open]);

  // Klik buiten de popup (en buiten de bel zelf) sluit hem.
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Het paneel hangt via een portal aan body en valt dus buiten rootRef; zonder
  // deze verwijzing sluit elke klik in het paneel hem meteen.
  const paneelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    // Sluiten op `click`, niet op `pointerdown`: op iOS sloot de pointerdown
    // het paneel al, waarna de klik die erbij hoorde op de bel terechtkwam en
    // het paneel meteen weer opende. Nu valt die klik nog op de achtergrond.
    const onKlik = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && (rootRef.current?.contains(target) || paneelRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("click", onKlik);
    return () => document.removeEventListener("click", onKlik);
  }, [open]);
  // Het aanzetten van desktopmeldingen is een apparaatinstelling; die mag de
  // lijst en het bolletje nooit beïnvloeden. Nieuwe berichten blijven altijd
  // staan, ook als dit apparaat ze ook als systeemmelding toont.
  const desktopActive = desktop === "granted" && desktopWanted;

  /** Meldingen aanzetten; alleen een apparaatinstelling, niets wordt gelezen. */
  const schakelMeldingen = async () => {
    if (desktopActive) return;
    const result = await enableNotifications();
    setDesktop(result);
    setDesktopWanted(result === "granted");
  };
  const showNew = newItems.length > 0;
  // De teller telt ook ongelezen nieuwe mail mee, net als in het oude ontwerp.
  const count = Math.max(items.length + newItems.length, ongelezen.size);
  // Hoeveel regels staan er in het paneel? Tot tien groeit het paneel mee.
  const aantalMeldingen = (showNew ? newItems.length : 0) + items.length + recent.length;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (mobiel) {
            setOpen(false);
            setPaginaOpen(true);
            return;
          }
          setOpen((value) => !value);
        }}
        ref={knopRef}
        aria-label={`Notificaties (${count})`}
        aria-expanded={open}
        // !overflow-visible: de teller hangt boven de knop en mag niet afgeknipt
        // worden door de overflow van de glasstijl.
        // De knop vult het hele glas-eiland (de wikkel heeft geen padding meer),
        // zodat ook de rand van het zichtbare vlak klikbaar is.
        className="focus-ring relative grid h-9 w-9 !overflow-visible place-items-center rounded-full text-[var(--ink)] hover:bg-black/[0.06] max-md:h-11 max-md:w-11"
      >
        <BellIcon />
        {count > 0 ? (
          <span className="bel-teller absolute -top-[2px] -right-[2px] grid h-4 min-w-4 place-items-center rounded-full bg-[var(--danger)] px-1 text-[10px] font-semibold text-white">
            {count}
          </span>
        ) : null}
      </button>

      {/* Het paneel hangt aan body: het glas-eiland heeft een backdrop-filter en
          dat maakt `fixed` ten opzichte van het eiland in plaats van het scherm. */}
      {open && gemonteerd
        ? createPortal(
            <>
          {/* Achtergrond die het paneel sluit; geen handje als cursor, want hier
              is niets om op te klikken behalve sluiten. */}
          <button
            type="button"
            aria-label="Sluiten"
            className="fixed inset-0 z-40 !cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            ref={paneelRef}
            className={`glas-paneel fixed z-50 rounded-3xl p-2${atelier ? " atelier-notificaties" : ""}`}
            style={
              plaats
                ? { top: plaats.top, right: plaats.right, width: plaats.breedte }
                : { top: 64, right: 24, width: PANEEL_BREEDTE }
            }
          >
            {plaats ? (
              <span className="glas-paneel-pijl max-md:hidden" style={{ left: plaats.pijl }} aria-hidden />
            ) : null}

            {/* Het paneel groeit mee met het aantal meldingen tot tien regels;
                daarboven scrolt de lijst in plaats van het paneel. */}
            <div className={aantalMeldingen > 10 ? "max-h-[660px] overflow-y-auto" : ""}>

            {items.length === 0 && !showNew && recent.length === 0 ? (
              <p className="px-3 py-4 text-center text-[14px] text-[var(--muted)] max-md:text-[15px]">Geen notificaties.</p>
            ) : null}

            {showNew ? (
              <>
                <p className="px-3 pt-2 pb-1 text-[12px] font-medium tracking-[0.08em] text-[var(--muted)] max-md:text-[12px]">
                  {newItems.length === 1 ? "Nieuw bericht" : "Nieuwe berichten"}
                </p>
                <ul>
                  {newItems.map((item) => (
                    <li key={item.conversationId} className="border-t border-black/25 dark:border-[var(--line)]">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          // Land on the tab that holds this card and open it.
                          setFocusTab(focusTabFor(item));
                          setSelected(item);
                          onOpenNewItem?.(item);
                        }}
                        className="focus-ring w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.045] dark:hover:bg-white/10"
                      >
                        <span className="flex w-full items-start gap-2.5">
                          <Enveloppe ongelezen={ongelezen.has(item.conversationId)} scan={item.source === "scan"} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-3">
                              <span className="min-w-0 truncate text-[15px] font-semibold text-[var(--ink)]">
                                {item.from}
                              </span>
                              <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--faint)]">
                                <NavIcon name="home" active={false} size={12} stroke={2.2} />
                                {focusLabel(item)}
                              </span>
                            </span>
                            <span className="block truncate text-[14px] text-[var(--muted)]">{item.subject}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}

            {items.length > 0 ? (
              <>
                <p className="px-3 pt-2 pb-1 text-[12px] font-medium tracking-[0.08em] text-[var(--muted)] max-md:text-[12px]">Gemiste berichten</p>
                <ul>
                  {items.map((item) => (
                    <li key={item.conversationId} className="border-t border-black/55 dark:border-[var(--line)]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(item);
                          setOpen(false);
                        }}
                        className="focus-ring w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.045] dark:hover:bg-white/10"
                      >
                        <span className="flex w-full items-start gap-2.5">
                          <Enveloppe ongelezen={ongelezen.has(item.conversationId)} scan={item.source === "scan"} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-3">
                              <span className="min-w-0 truncate text-[15px] font-semibold text-[var(--ink)]">
                                {item.from}
                              </span>
                              <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--faint)]">
                                <NavIcon name="home" active={false} size={12} stroke={2.2} />
                                {focusLabel(item)}
                              </span>
                            </span>
                            <span className="block truncate text-[14px] text-[var(--muted)]">{item.subject}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}

            {recent.length > 0 ? (
              <>
                <p className="px-3 pt-2 pb-1 text-[12px] font-medium tracking-[0.08em] text-[var(--muted)] max-md:text-[12px]">
                  Eerder
                </p>
                <ul>
                  {recent.map(({ item, uitkomst }) => {
                    const inhoud = (
                      <span className="flex min-w-0 flex-1 items-start gap-2.5">
                      <Enveloppe ongelezen={ongelezen.has(item.conversationId) && uitkomst !== "Verwijderd"} scan={item.source === "scan"} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex min-w-0 items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate text-[15px] font-medium text-[var(--faint)] max-md:text-[15px]">
                            {item.from}
                          </span>
                          {isFocusLabel(uitkomst) ? (
                            <span className="flex shrink-0 items-center gap-1 text-[13px] text-[var(--faint)] max-md:text-[12px]">
                              <NavIcon name="home" active={false} size={12} stroke={2.2} />
                              {uitkomst}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-baseline gap-2">
                          <span
                            className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-[14px] text-[var(--faint)] max-md:text-[13px]"
                            style={{ maskImage: "linear-gradient(to right, #000 calc(100% - 22px), transparent)", WebkitMaskImage: "linear-gradient(to right, #000 calc(100% - 22px), transparent)" }}
                          >
                            {item.shortSubject || item.subject}
                          </span>
                          {/* Vaste kolombreedte: de fade van het onderwerp houdt
                              zo op dezelfde plek en de status staat in een kolom. */}
                          <span className="w-[112px] shrink-0 whitespace-nowrap text-right text-[13px] text-[var(--faint)] max-md:w-[102px] max-md:text-[12px]">
                            {isFocusLabel(uitkomst) ? null : `→ ${uitkomst}`}
                          </span>
                        </span>
                      </span>
                      </span>
                    );
                    return (
                      <li key={item.conversationId} className="border-t border-black/10 dark:border-[var(--line)]">
                        {uitkomst === "Verwijderd" ? (
                          <div className="flex w-full items-baseline justify-between gap-3 rounded-lg px-3 py-2">
                            {inhoud}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelected(item);
                              setOpen(false);
                            }}
                            className="focus-ring flex w-full items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-left"
                          >
                            {inhoud}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}

            </div>

            {/* Eén regel onderaan: links "gelezen" afvinken, rechts het
                belletje dat laat zien of meldingen aan staan. */}
            {notificationsSupported() || showNew ? (
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-black/10 px-1 pt-2 dark:border-[var(--line)]">
                {showNew ? (
                  <button
                    type="button"
                    onClick={() => {
                      onMarkAllNewRead?.();
                      setOpen(false);
                    }}
                    title="Alles markeren als gelezen"
                    className="focus-ring flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                  >
                    <CheckIcon />
                    Gelezen
                  </button>
                ) : (
                  <span aria-hidden />
                )}

                {notificationsSupported() ? (
                  <button
                    type="button"
                    onClick={() => void schakelMeldingen()}
                    aria-label={
                      desktop === "denied"
                        ? "Meldingen zijn geblokkeerd in de browser"
                        : desktopActive
                          ? "Meldingen staan aan"
                          : "Meldingen aanzetten"
                    }
                    title={
                      desktop === "denied"
                        ? "Geblokkeerd in de browser"
                        : desktopActive
                          ? "Meldingen staan aan"
                          : "Meldingen aanzetten"
                    }
                    className={`focus-ring grid h-7 w-7 place-items-center rounded-full ${
                      desktopActive ? "text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {desktopActive ? <BellIcon /> : <BellOffIcon />}
                  </button>
                ) : null}
              </div>
            ) : null}

          </div>
            </>,
            document.body,
          )
        : null}

      <SchuifPagina
        open={paginaOpen}
        titel="Notificaties"
        onSluit={sluitPagina}
        rechts={notificationsSupported() ? (
                      <button
                        type="button"
                        onClick={() => void schakelMeldingen()}
                        aria-label={
                          desktop === "denied"
                            ? "Meldingen zijn geblokkeerd in de browser"
                            : desktopActive
                              ? "Meldingen staan aan"
                              : "Meldingen aanzetten"
                        }
                        title={
                          desktop === "denied"
                            ? "Geblokkeerd in de browser"
                            : desktopActive
                              ? "Meldingen staan aan"
                              : "Meldingen aanzetten"
                        }
                        className={`glass-chip focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-full ${atelier ? "atelier-notificaties-chip " : ""}${
                          desktopActive ? "text-[var(--ink)]" : "text-[var(--muted)]"
                        }`}
                      >
                        {desktopActive ? <BellIcon /> : <BellOffIcon />}
                      </button>
                    ) : (
                      <span aria-hidden="true" />
                    )}
      >
        <div className="flex min-h-full flex-col">

                {/* Alleen als er écht niets is: geen nieuw, geen gemist, geen
                    eerdere berichten. */}
                {items.length === 0 && !showNew && recent.length === 0 ? (
                  <div className="pointer-events-none absolute inset-x-0 top-[50dvh] -translate-y-1/2 px-6 text-center">
                    <p className="text-[16px] text-[var(--muted)]">Geen notificaties.</p>
                  </div>
                ) : null}

                {showNew ? (
                  <>
                    <p className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
                      {newItems.length === 1 ? "Nieuw bericht" : "Nieuwe berichten"}
                    </p>
                    <div className="divide-y divide-[var(--line)]">
                      {newItems.map((item) => (
                        <button
                          key={item.conversationId}
                          type="button"
                          onClick={() => {
                            // De mail opent bovenop de notificaties; pas bij
                            // sluiten kom je terug in het venster.
                            setFocusTab(focusTabFor(item));
                            setSelected(item);
                            onOpenNewItem?.(item);
                          }}
                          className="focus-ring flex w-full flex-col gap-0.5 py-3 text-left"
                        >
                          <span className="flex w-full items-start gap-2.5">
                            <Enveloppe ongelezen={ongelezen.has(item.conversationId)} scan={item.source === "scan"} />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate text-[15px] font-semibold text-[var(--ink)]">{item.from}</span>
                                <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--faint)]">
                                  <NavIcon name="home" active={false} size={12} stroke={2.2} />
                                  {focusLabel(item)}
                                </span>
                              </span>
                              <span className="block truncate text-[13px] text-[var(--muted)]">{item.subject}</span>
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}

                {items.length > 0 ? (
                  <>
                    <p className="mt-5 mb-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
                      Gemiste berichten
                    </p>
                    <div className="divide-y divide-[var(--line)]">
                      {items.map((item) => (
                        <button
                          key={item.conversationId}
                          type="button"
                          onClick={() => setSelected(item)}
                          className="focus-ring flex w-full flex-col gap-0.5 py-3 text-left"
                        >
                          <span className="flex w-full items-start gap-2.5">
                            <Enveloppe ongelezen={ongelezen.has(item.conversationId)} scan={item.source === "scan"} />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate text-[15px] font-semibold text-[var(--ink)]">{item.from}</span>
                                <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--faint)]">
                                  <NavIcon name="home" active={false} size={12} stroke={2.2} />
                                  {focusLabel(item)}
                                </span>
                              </span>
                              <span className="block truncate text-[13px] text-[var(--muted)]">{item.subject}</span>
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}

                {recent.length > 0 ? (
                  <>
                    <p className="mt-5 mb-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
                      Eerder
                    </p>
                    <div className="divide-y divide-[var(--line)]">
                      {recent.map(({ item, uitkomst }) => {
                        const inhoud = (
                          <span className="flex min-w-0 flex-1 items-start gap-2.5">
                      <Enveloppe ongelezen={ongelezen.has(item.conversationId) && uitkomst !== "Verwijderd"} scan={item.source === "scan"} />
                      <span className="flex min-w-0 flex-1 flex-col">
                            <span className="flex min-w-0 items-baseline justify-between gap-3">
                              <span className="min-w-0 truncate text-[15px] font-medium text-[var(--faint)]">{item.from}</span>
                              {isFocusLabel(uitkomst) ? (
                                <span className="flex shrink-0 items-center gap-1 text-[12px] text-[var(--faint)]">
                                  <NavIcon name="home" active={false} size={12} stroke={2.2} />
                                  {uitkomst}
                                </span>
                              ) : null}
                            </span>
                            <span className="mt-0.5 flex min-w-0 items-baseline gap-2">
                              <span
                                className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-[13px] text-[var(--faint)]"
                                style={{ maskImage: "linear-gradient(to right, #000 calc(100% - 22px), transparent)", WebkitMaskImage: "linear-gradient(to right, #000 calc(100% - 22px), transparent)" }}
                              >
                                {item.shortSubject || item.subject}
                              </span>
                              {/* Vaste kolombreedte: fade op vaste plek, status in een kolom. */}
                              <span className="w-[102px] shrink-0 whitespace-nowrap text-right text-[12px] text-[var(--faint)]">
                                {isFocusLabel(uitkomst) ? null : `→ ${uitkomst}`}
                              </span>
                            </span>
                          </span>
                      </span>
                        );
                        return uitkomst === "Verwijderd" ? (
                          <div
                            key={item.conversationId}
                            className="flex w-full items-baseline justify-between gap-3 py-3"
                          >
                            {inhoud}
                          </div>
                        ) : (
                          <button
                            key={item.conversationId}
                            type="button"
                            onClick={() => setSelected(item)}
                            className="focus-ring flex w-full items-baseline justify-between gap-3 py-3 text-left"
                          >
                            {inhoud}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}

                {showNew ? (
                  <div className="mt-auto flex justify-center pt-6">
                    <button
                      type="button"
                      onClick={() => {
                        onMarkAllNewRead?.();
                        sluitPagina();
                      }}
                      className="glass-chip focus-ring inline-flex items-center rounded-full px-4 py-2.5 text-[13px] font-semibold text-[var(--ink)]"
                    >
                      Alles markeren als gelezen
                    </button>
                  </div>
                ) : null}
        </div>
      </SchuifPagina>

      {selected ? (
        <InboxModal
          item={selected}
          now={new Date()}
          timeZone={timeZoneOf()}
          onClose={() => setSelected(null)}
          onToggleHandled={onToggleHandled}
          onDeclare={onDeclare}
          onRemove={onRemoveItem}
          onReload={onReloadInbox}
          onError={onInboxError}
        />
      ) : null}
    </div>
  );
}

/** Vinkje voor de "gelezen"-actie. */
function CheckIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** Bel met een streep erdoor: meldingen staan uit of zijn geblokkeerd. */
function BellOffIcon() {
  return (
    <svg className="max-md:h-[17px] max-md:w-[17px]" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
      <path d="M3 3l18 18" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}
