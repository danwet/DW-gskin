"use client";

import { AtelierList } from "./AtelierList";
import { useApp } from "./AppProvider";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { subscribeFocusTab } from "@/lib/focus-tab";
import { orderNewestFirst, urgencyFor, type UrgencyTone } from "@/lib/agent/urgency";
import { sorteerOpUrgentie } from "@/lib/agent/sorteer";
import { startOfLogicalDay } from "@/lib/day-boundary";
import { invoiceTier } from "@/lib/agent/invoice-tier";
import { cardTier, focusTabFor } from "@/lib/agent/focus-tab";
import { deadlineIsNow, deadlineTier } from "@/lib/agent/deadline-tier";
import { opschonenHandtekening } from "@/lib/handtekening";
import type { MailAssessment } from "@/lib/agent/types";
import { InvoiceBlock, timeZoneOf, UrgencyPill } from "./AgentInbox";
import { BetaalVelden } from "./BetaalVelden";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { declareLabel } from "@/lib/declare-label";
import { actieTekst } from "@/lib/actie-tekst";

// De tab-indeling staat in de gedeelde module; hier her-uitgegeven voor de
// bestaande importeurs (notificaties, topbar).
export { focusTabFor };
import { LijstPlaceholder, MobieleLijst } from "./MobieleLijst";
import { Modal } from "@/components/kit/modal";
import { PlattePillen } from "@/components/kit/platte-pillen";
import { animate, motion, useMotionValue } from "framer-motion";
import { enqueueMailAction } from "@/lib/actie-wachtrij";
import { useSmal } from "@/lib/use-smal";
import { useGeschiedenisLaag } from "@/lib/use-geschiedenis-laag";
import { SchuifPagina } from "./SchuifPagina";

type FocusTab = "urgent" | "later" | "info" | "declare";
const tabOrde: FocusTab[] = ["urgent", "later", "info", "declare"];
const MOBIELE_DASHBOARD_TUSSENRUIMTE = 10;

/**
 * Rood betekent "nu, in Moet". Dezelfde boodschap in Mag of Hoeft niet is
 * oranje: het is dan geen acute actie.
 */
/**
 * Rood is voor Moet, oranje voor Mag, en Hoeft niet houdt zijn eigen kleur.
 * Zo lees je aan het bolletje meteen in welke tab je kijkt.
 */
function pillTone(item: MailAssessment, tone: UrgencyTone): UrgencyTone {
  // Betaald is betaald: groen blijft groen, in welke tab het kaartje ook staat.
  if (tone === "green") return "green";
  // Een bewaarde mail waar nog actie op wacht is rood, ook al staat hij in
  // Hoeft niet: dat oordeel komt van het model, niet van de tab.
  if (item.savedVerdict && !item.savedVerdict.stopped) return "red";
  // Bij een factuur met betaaldatum bepaalt het tijdvak de kleur, niet de tab.
  if (item.invoice && item.invoice.dueDate) return tone === "red" ? "red" : tone;
  const tab = focusTabFor(item);
  if (tab === "urgent") return "red";
  if (tab === "info") return tone === "red" ? "blue" : tone;
  return "orange";
}

/** No deadline is neutral: grey, not the urgency colour. */
function deadlineClass(item: MailAssessment, urgency: { tone: UrgencyTone; deadlineText: string }): string {
  if (!urgency.deadlineText || urgency.deadlineText === "Geen deadline") return "text-[var(--muted)]";
  // Dezelfde kleur als de pil: anders staat er een oranje datum naast een rode
  // pil en lijkt het of er twee waarheden zijn.
  return TONE_TEXT[pillTone(item, urgency.tone)];
}

const TONE_TEXT: Record<UrgencyTone, string> = {
  red: "text-[var(--danger)]",
  orange: "text-[var(--orange)]",
  yellow: "text-[var(--yellow)]",
  blue: "text-[var(--blue)]",
  green: "text-[var(--green)]",
  grey: "text-[var(--muted)]",
};

/**
 * Het actievak op de kaart draagt dezelfde kleur als de pil rechtsboven: zo zie
 * je in één oogopslag bij welke urgentie de actie hoort.
 */

export function InboxGrid({
  items,
  infoItems,
  declareItems,
  loading,
  error,
  onToggleHandled,
  onPaid,
  onSnooze,
  onDeclare,
  onSave,
  onReload,
  onRemove,
  onTerug,
  onUpdate,
  onError,
  onSeen,
  unreadIds,
  ongelezenIds,
  openId = null,
}: {
  items: MailAssessment[];
  infoItems: MailAssessment[];
  declareItems: MailAssessment[];
  loading: boolean;
  error: string | null;
  onToggleHandled: (item: MailAssessment) => void;
  onPaid?: (item: MailAssessment, paid: boolean) => void;
  onSnooze: (item: MailAssessment, until: string, tier?: "later" | "info") => void;
  onDeclare: (item: MailAssessment, declaration: "none" | "pending" | "declared") => void;
  onSave: (item: MailAssessment, saved: boolean) => void;
  onReload?: () => void;
  onRemove?: (conversationId: string, action?: "archive" | "trash") => void;
  /** Terugzetten als een actie op de server mislukt. */
  onTerug?: (item: MailAssessment) => void;
  onUpdate?: (item: MailAssessment) => void;
  onError?: (message: string) => void;
  /** Een kaart is geopend: dan is hij geen nieuwe melding meer. */
  onSeen?: (item: MailAssessment) => void;
  /** Gesprekken die nieuw zijn sinds de laatste keer kijken. */
  unreadIds?: string[];
  /** Ongelezen gesprekken, voor de open/gesloten enveloppe in de mobiele lijst. */
  ongelezenIds?: string[];
  /** Kaart die al opengeklapt moet staan (via ?open=…). */
  openId?: string | null;
}) {
  const { settings } = useApp();
  const [selected, setSelected] = useState<MailAssessment | null>(null);

  // A notification in the header asks for a tab; nothing else needs to know.
  useEffect(() => subscribeFocusTab((tab) => setActiveTab(tab)), []);

  // Een ?open=… hoort bij de sprong vanuit het notificatiecentrum. Bij een
  // herlaadbeurt negeren we hem: dan begin je weer op de hoogste prioriteit in
  // plaats van de mail van de vorige keer opnieuw open te klappen.
  const beginOpenId = useRef(openId);
  const bijHerladen = useRef<boolean | null>(null);
  if (bijHerladen.current === null) {
    const navigatie = typeof performance !== "undefined"
      ? (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)
      : undefined;
    bijHerladen.current = navigatie?.type === "reload";
  }
  const openIdVoorKaart = bijHerladen.current && openId === beginOpenId.current ? null : openId;

  // Met ?open=… moet de focuspagina zelf de juiste tab kiezen, ook als je vanaf
  // een ander scherm navigeert en de bel de tab nog niet kon zetten.
  useEffect(() => {
    if (!openIdVoorKaart) {
      // Bij een herlaadbeurt met een oude ?open=… mag de URL weer schoon.
      if (openId && bijHerladen.current && openId === beginOpenId.current) {
        const url = new URL(window.location.href);
        if (url.searchParams.has("open")) {
          url.searchParams.delete("open");
          window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        }
      }
      return;
    }
    const item = [...items, ...infoItems, ...declareItems].find((entry) => entry.conversationId === openIdVoorKaart);
    if (item) setActiveTab(focusTabFor(item));
  }, [openId, openIdVoorKaart, items, infoItems, declareItems]);
  // Trash straight from the card, without opening it.
  const trashFromCard = (item: MailAssessment) => {
    onRemove?.(item.conversationId, "trash");
    enqueueAction(async () => {
      try {
        const response = await fetch("/api/gmail/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: item.conversationId, action: "trash" }),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => null)) as { error?: string } | null;
          onError?.(data?.error ?? "Verwijderen mislukt.");
          onReload?.();
        }
      } catch {
        onError?.("Verwijderen mislukt: geen verbinding.");
        onReload?.();
      }
    });
  };
  const [activeTab, setActiveTab] = useState<"urgent" | "later" | "info" | "declare">("urgent");
  const [clock, setClock] = useState(() => new Date());
  const now = clock;
  const timeZone = timeZoneOf();
  // Binnen een tab: wat het eerst moet bovenaan, wat nog ver weg is onderaan.
  const ordered = sorteerOpUrgentie(items);
  const orderedInfo = sorteerOpUrgentie(
    infoItems.filter((item) => !item.snoozedUntil || Date.parse(item.snoozedUntil) <= Date.now()),
  );
  const orderedDeclare = orderNewestFirst(
    declareItems.filter((item) => !item.snoozedUntil || Date.parse(item.snoozedUntil) <= Date.now()),
  );

  const nowMs = Date.now();
  const urgent: MailAssessment[] = [];
  const later: MailAssessment[] = [];
  const snoozedIntoInfo: MailAssessment[] = [];
  for (const item of ordered) {
    // "Moet" = something is expected from you, regardless of whether the
    // sender set a hard deadline. Snoozed cards sit one tier lower.
    const tier = cardTier(item, nowMs);
    if (tier === "urgent") urgent.push(item);
    else if (tier === "later") later.push(item);
    else snoozedIntoInfo.push(item);
  }

  // Alles samen opnieuw sorteren: een afgelopen snooze hoorde niet onderaan te
  // belanden maar gewoon op zijn plek tussen de rest.
  const infoTab = sorteerOpUrgentie([...orderedInfo, ...snoozedIntoInfo]);

  const isEmpty = ordered.length === 0 && orderedInfo.length === 0 && orderedDeclare.length === 0;

  const declareTotal = orderedDeclare.reduce((sum, item) => sum + (item.invoice?.amount ?? 0), 0);
  const declareLabel = `€ ${declareTotal % 1 === 0 ? declareTotal : declareTotal.toFixed(2)}`;

  const tabs: { id: "urgent" | "later" | "info" | "declare"; label: string; count: number | string }[] = [
    { id: "urgent", label: "Moet", count: urgent.length },
    { id: "later", label: "Mag", count: later.length },
    { id: "info", label: "Hoeft niet", count: infoTab.length },
    { id: "declare", label: "Declareren", count: declareLabel },
  ];

  // De selector toont het aantal achter het label, net als de oude pillen.
  // Staat er nieuwe, ongelezen mail in een categorie, dan kleurt dat balletje
  // rood; zodra je die mail leest dooft het weer.
  const ongelezen = new Set(unreadIds ?? []);
  const heeftNieuwe = (tabId: (typeof tabs)[number]["id"]) => {
    if (ongelezen.size === 0) return false;
    const inTab =
      tabId === "urgent" ? urgent : tabId === "later" ? later : tabId === "info" ? infoTab : orderedDeclare;
    return inTab.some((item) => ongelezen.has(item.conversationId));
  };

  // Vegen wisselt van focus. De lijst volgt de vinger (of de muis) en de
  // volgende of vorige focus schuift alvast mee in beeld. Loslaten beslist:
  // is de nieuwe lijst meer dan de helft zichtbaar, dan gaat hij open,
  // anders veert de oude terug.
  const SCHUINHEID = 1.5;
  // Minimale loslaatsnelheid (px/ms) om een korte veeg alsnog te laten doorglijden.
  const GLIJ_DREMPEL = 0.5;

  const mobieleTussenruimte = settings.skin !== "cards" ? MOBIELE_DASHBOARD_TUSSENRUIMTE : 0;
  const desktopVlak = useRef<HTMLDivElement>(null);
  const smalDashboard = useSmal();

  useLayoutEffect(() => {
    const vlak = desktopVlak.current;
    if (!vlak || smalDashboard || loading || error) return;
    const stap = (vlak.scrollWidth - vlak.clientWidth) / (tabOrde.length - 1);
    vlak.scrollTo({ left: tabOrde.indexOf(activeTab) * stap, behavior: "smooth" });
    // Begin binnen het verticale scrollbereik. De 2px bovenruimte vangt
    // de eerste beweging op, ook bij een lijst die verder helemaal past.
    const lijst = vlak.querySelector<HTMLElement>(".atelier-desktop-paneel:not([inert]) > .atelier-list");
    if (lijst && lijst.scrollTop === 0) lijst.scrollTop = 1;
  }, [activeTab, smalDashboard, loading, error, settings.skin]);

  // scrollLeft blijft bij resizen in pixels staan, terwijl de panelen
  // meeschalen. Lijn de gekozen lijst bij een breedtewijziging opnieuw uit.
  useLayoutEffect(() => {
    const vlak = desktopVlak.current;
    if (!vlak || smalDashboard || loading || error) return;
    let breedte = vlak.getBoundingClientRect().width;
    const waarnemer = new ResizeObserver(() => {
      const nieuw = vlak.getBoundingClientRect().width;
      if (nieuw === breedte) return;
      breedte = nieuw;
      const stap = (vlak.scrollWidth - vlak.clientWidth) / (tabOrde.length - 1);
      vlak.scrollLeft = tabOrde.indexOf(activeTab) * stap;
    });
    waarnemer.observe(vlak);
    return () => waarnemer.disconnect();
  }, [activeTab, smalDashboard, loading, error, settings.skin]);

  useEffect(() => {
    const vlak = desktopVlak.current;
    if (!vlak || smalDashboard || loading || error) return;
    let start = 0;
    let afstand = 0;
    let laatste = -Infinity;
    let laatsteDuidelijkeBeweging = -Infinity;
    let beslist = false;
    let timer = 0;
    const afronden = () => {
      const richting = Math.abs(afstand) >= 48 ? Math.sign(afstand) : 0;
      const doel = Math.max(0, Math.min(tabOrde.length - 1, start + richting));
      const stap = (vlak.scrollWidth - vlak.clientWidth) / (tabOrde.length - 1);
      beslist = true;
      setActiveTab(tabOrde[doel]);
      vlak.scrollTo({ left: doel * stap, behavior: "smooth" });
    };
    // Ligt de muisaanwijzer op iets dat zelf horizontaal kan scrollen (zoals
    // een brede mail in een open kaart)? Dan is de veeg voor dat vlak bedoeld
    // en niet voor het wisselen van focuslijst.
    const zelfScrollbaar = (doel: EventTarget | null, delta: number): boolean => {
      let el = doel instanceof Element ? (doel as HTMLElement) : null;
      while (el && el !== vlak) {
        if (el.scrollWidth > el.clientWidth + 1) {
          const kanRechts = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
          const kanLinks = el.scrollLeft > 0;
          if ((delta > 0 && kanRechts) || (delta < 0 && kanLinks)) return true;
        }
        el = el.parentElement;
      }
      return false;
    };
    const schuif = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (zelfScrollbaar(event.target, event.deltaX)) return;
      // Lees je een open kaart? Dan wisselt een horizontale veeg geen lijst.
      if (document.querySelector(".atelier-detail")) return;
      event.preventDefault();
      const stap = (vlak.scrollWidth - vlak.clientWidth) / (tabOrde.length - 1);
      if (!stap) return;
      const delta = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stap : 1);
      const pauze = event.timeStamp - laatste;
      // Kleine momentum-events mogen de invoer niet blijven blokkeren.
      // Een losse piek na de uitloop moet nog steeds zelf de veegdrempel halen.
      const krachtig = Math.abs(delta) >= 8;
      const nieuweInzet = beslist && krachtig && event.timeStamp - laatsteDuidelijkeBeweging >= 95;
      if (krachtig) laatsteDuidelijkeBeweging = event.timeStamp;
      if (pauze >= 120 || nieuweInzet) {
        window.clearTimeout(timer);
        start = tabOrde.indexOf(activeTabRef.current);
        afstand = 0;
        beslist = false;
      }
      laatste = event.timeStamp;
      if (beslist) return;
      afstand = Math.max(-stap, Math.min(stap, afstand + delta));
      vlak.scrollLeft = start * stap + afstand;
      window.clearTimeout(timer);
      if (Math.abs(afstand) >= Math.min(80, stap / 2)) afronden();
      else timer = window.setTimeout(afronden, 120);
    };
    vlak.addEventListener("wheel", schuif, { passive: false });
    return () => {
      window.clearTimeout(timer);
      vlak.removeEventListener("wheel", schuif);
    };
  }, [smalDashboard, loading, error, settings.skin]);

  /** Het scrollvlak van de mobiele lijst; op desktop wordt het niet gebruikt. */
  const lijstRef = useRef<HTMLDivElement | null>(null);
  // De lijst bestaat pas nadat de gegevens geladen zijn; met deze state weet
  // het veeg-effect wanneer het zich aan het vlak moet hangen.
  const [lijstEl, setLijstEl] = useState<HTMLDivElement | null>(null);
  const koppelLijst = useCallback((node: HTMLDivElement | null) => {
    lijstRef.current = node;
    setLijstEl(node);
  }, []);
  useLayoutEffect(() => {
    const venster = lijstEl?.closest<HTMLElement>(".atelier-veegvenster");
    if (!venster) return;
    const muis = window.matchMedia("(max-width: 767px) and (hover: hover) and (pointer: fine)");
    const centreer = () => {
      const midden = muis.matches ? 2 : 0;
      if (venster.scrollLeft !== midden) venster.scrollLeft = midden;
    };
    centreer();
    muis.addEventListener("change", centreer);
    venster.addEventListener("scroll", centreer, { passive: true });
    return () => {
      muis.removeEventListener("change", centreer);
      venster.removeEventListener("scroll", centreer);
    };
  }, [lijstEl]);

  /** Horizontale verschuiving van de twee panelen tijdens het vegen. */
  const x = useMotionValue(0);
  const desktopTabs = useRef<HTMLDivElement>(null);
  const mobieleTabs = useRef<HTMLDivElement>(null);
  const afgerondeVeeg = useRef<FocusTab | null>(null);
  useLayoutEffect(() => {
    const rij = smalDashboard ? mobieleTabs.current : desktopTabs.current;
    const vlak = desktopVlak.current;
    if (!rij || !vlak) return;
    // Herstel de lijstpositie pas in de layoutfase van de nieuwe tab.
    // De oude tab en een teruggezette x komen zo nooit samen in beeld.
    if (afgerondeVeeg.current === activeTab) {
      afgerondeVeeg.current = null;
      x.set(0);
    }
    const knoppen = Array.from(rij.querySelectorAll("button"));
    let maten: { links: number; breedte: number }[] = [];
    const teken = () => {
      if (!maten.length) return;
      const index = tabOrde.indexOf(activeTab);
      const positie = smalDashboard ? index - x.get() / ((lijstEl?.clientWidth ?? 0) + mobieleTussenruimte || 1)
        : vlak.scrollWidth > vlak.clientWidth && !loading && !error ? vlak.scrollLeft * (tabOrde.length - 1) / (vlak.scrollWidth - vlak.clientWidth) : index;
      const begrensd = Math.max(0, Math.min(maten.length - 1, positie));
      const begin = Math.floor(begrensd);
      const van = maten[begin];
      const naar = maten[Math.min(begin + 1, maten.length - 1)];
      const deel = begrensd - begin;
      rij.style.setProperty("--focus-streep-links", `${van.links + deel * (naar.links - van.links)}px`);
      rij.style.setProperty("--focus-streep-breedte", `${van.breedte + deel * (naar.breedte - van.breedte)}px`);
    };
    const meet = () => {
      maten = knoppen.map(knop => ({ links: knop.offsetLeft, breedte: knop.offsetWidth }));
      teken();
    };
    meet();
    const wijzigingen = new ResizeObserver(meet);
    wijzigingen.observe(rij);
    knoppen.forEach(knop => wijzigingen.observe(knop));
    const stop = smalDashboard ? x.on("change", teken) : undefined;
    if (!smalDashboard) vlak.addEventListener("scroll", teken, { passive: true });
    return () => {
      stop?.();
      vlak.removeEventListener("scroll", teken);
      wijzigingen.disconnect();
    };
  }, [activeTab, smalDashboard, lijstEl, x, settings.skin, loading, error, mobieleTussenruimte]);
  const [sleep, setSleep] = useState<{ tab: FocusTab; top: number; richting: 1 | -1 } | null>(null);
  // Zodra de nieuwe lijst meer dan de helft zichtbaar is, volgt de selector-pil
  // alvast; anders blijft de oude pil actief.
  const [voorbij, setVoorbij] = useState(false);
  const voorbijRef = useRef(false);
  // De tab waar de volgende veeg vanuit gaat. Die loopt voor op de React-stand,
  // zodat je direct na een veeg kunt doorgaan zonder op de animatie te wachten.
  const basisTab = useRef<FocusTab>(activeTab);
  const activeTabRef = useRef<FocusTab>(activeTab);
  // Zolang een veeg of zijn animatie loopt, mag een tabwissel de boel niet
  // resetten; anders onderbreekt een snelle tweede veeg zichzelf.
  const bezigRef = useRef(false);
  // Vangt de klik op die na een veeg volgt, zodat je niet per ongeluk een
  // bericht opent terwijl je alleen van focus wilde wisselen.
  const geveegd = useRef(false);
  // Een lopende release-animatie (uitschuiven/terugveren), om hem te stoppen
  // zodra er een nieuwe veeg begint.
  const animatieRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const vlak = document.querySelector("main");
    const el = lijstEl;
    if (!vlak || !el) return;

    type Stand = {
      pointerId: number;
      startX: number;
      startY: number;
      dragging: boolean;
      richting: 1 | -1;
      doel: FocusTab;
      top: number;
      breedte: number;
      vorigeOverflow: string;
      geenDoel: boolean;
      // Loslaatsnelheid (px/ms, negatief = naar links) voor korte fling-vegen.
      laatsteX: number;
      laatsteTijd: number;
      snelheid: number;
    };
    let stand: Stand | null = null;
    let wiel: {
      richting: 1 | -1;
      doel: FocusTab;
      breedte: number;
      vorigeOverflow: string;
      dx: number;
      geenDoel: boolean;
    } | null = null;
    let vorigeWieltijd = 0;
    let wielTimer = 0;
    // Na een voltooide trackpad-/Magic-Mouse-veeg stuurt macOS nog ~1–2 s
    // "momentum"-wheel-events. Die even inslikken, anders houdt de natrap de
    // veeg open (de wissel wacht op de timer) of wisselt hij een tweede tab.
    let wielPauze = 0;
    // |deltaX| van de vorige horizontale wheel-event. Momentum dooft uit (de
    // waarde daalt); een nieuwe veeg laat hem juist weer stijgen — zo herkennen
    // we een nieuwe veeg tijdens de natrap in plaats van hem in te slikken.
    let wielLaatste = 0;
    // As-vergrendeling voor trackpad/Magic Mouse: een gebaar is horizontaal
    // (swipen) of verticaal (scrollen), nooit allebei. Zo beweegt een diagonale
    // scroll niet tegelijk de lijst opzij én omhoog/omlaag.
    let wielAs: "x" | "y" | null = null;
    let wielAsTimer = 0;

    const zetVoorbij = (waarde: boolean) => {
      if (voorbijRef.current === waarde) return;
      voorbijRef.current = waarde;
      setVoorbij(waarde);
    };
    const doelVoor = (richting: 1 | -1): FocusTab | null => {
      const index = tabOrde.indexOf(basisTab.current) + richting;
      return index >= 0 && index < tabOrde.length ? tabOrde[index] : null;
    };
    const zetDoel = (richting: 1 | -1, top: number) => {
      const doel = doelVoor(richting);
      if (!doel) return null;
      x.set(0);
      setSleep({ tab: doel, top, richting });
      return doel;
    };
    const stopAnimatie = () => {
      animatieRef.current?.stop();
      animatieRef.current = null;
    };
    const afronden = (
      doel: FocusTab,
      richting: 1 | -1,
      breedte: number,
      vorigeOverflow: string,
      geenDoel = false,
      snelheid = 0,
      altijd = false,
    ) => {
      // Een korte maar snelle veeg mag doorglijden: de loslaatsnelheid telt mee.
      const glijSnelheid = richting === 1 ? -snelheid : snelheid;
      const wisselen =
        !geenDoel &&
        (altijd || Math.abs(x.get()) >= breedte / 2 || glijSnelheid >= GLIJ_DREMPEL);
      if (wisselen) {
        basisTab.current = doel;
        // Snappy uitschuif: laat de nieuwe lijst kort doorschuiven tot hij vol
        // staat en wissel dan pas van tab (naadloos, geen sprong).
        const doelPunt = richting === 1 ? -breedte : breedte;
        stopAnimatie();
        animatieRef.current = animate(x, doelPunt, {
          duration: 0.16,
          ease: [0.2, 0.8, 0.2, 1],
          onComplete: () => {
            animatieRef.current = null;
            if (mobieleTabs.current) afgerondeVeeg.current = doel;
            else x.set(0);
            setActiveTab(doel);
            setSleep(null);
            zetVoorbij(false);
            bezigRef.current = false;
          },
        });
      } else {
        // Kort terugveren naar de oude lijst.
        stopAnimatie();
        animatieRef.current = animate(x, 0, {
          duration: 0.13,
          ease: [0.2, 0.8, 0.2, 1],
          onComplete: () => {
            animatieRef.current = null;
            x.set(0);
            setSleep(null);
            zetVoorbij(false);
            bezigRef.current = false;
          },
        });
      }
    };

    const begin = (
      clientX: number,
      clientY: number,
      pointerId: number,
      doelElement: Element | null,
    ): boolean => {
      if (!media.matches) return false;
      // Een nieuwe aanraking is altijd een nieuwe veeg. Zo blijft een gemiste
      // pointerup (bijvoorbeeld na een onderbroken gebaar) de volgende veeg
      // niet blokkeren. Ook een tik op de selector of een knop na een veeg moet
      // weer gewoon werken.
      geveegd.current = false;
      stand = null;
      wiel = null;
      window.clearTimeout(wielTimer);
      window.clearTimeout(wielPauze);
      window.clearTimeout(wielAsTimer);
      wielPauze = 0;
      wielLaatste = 0;
      wielAs = null;
      stopAnimatie();
      bezigRef.current = false;
      if (activeTabRef.current !== basisTab.current) setActiveTab(basisTab.current);
      if (
        doelElement?.closest?.(
          '[role="dialog"], [data-zijbalk], input, textarea, select, [role="tablist"], header',
        )
      ) {
        return false;
      }
      if (document.querySelector(".atelier-detail")) return false;
      x.set(0);
      setSleep(null);
      zetVoorbij(false);
      stand = {
        pointerId,
        startX: clientX,
        startY: clientY,
        dragging: false,
        richting: 1,
        doel: basisTab.current,
        top: el.scrollTop,
        breedte: el.clientWidth + mobieleTussenruimte,
        vorigeOverflow: el.style.overflowY,
        geenDoel: false,
        laatsteX: clientX,
        laatsteTijd: performance.now(),
        snelheid: 0,
      };
      return true;
    };

    const start = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      begin(event.clientX, event.clientY, event.pointerId, event.target as Element | null);
    };

    const beweegNaar = (clientX: number, clientY: number, pointerId: number): boolean => {
      if (!stand || pointerId !== stand.pointerId) return false;
      const nu = performance.now();
      const dt = nu - stand.laatsteTijd;
      if (dt > 0) {
        const v = (clientX - stand.laatsteX) / dt;
        // Licht dempen zodat één hapering de snelheid niet weggooit.
        stand.snelheid = stand.snelheid * 0.5 + v * 0.5;
      }
      stand.laatsteX = clientX;
      stand.laatsteTijd = nu;
      const dx = clientX - stand.startX;
      const dy = clientY - stand.startY;
      if (!stand.dragging) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy) * SCHUINHEID) return false;
        const richting: 1 | -1 = dx < 0 ? 1 : -1;
        const doel = doelVoor(richting);
        stand.dragging = true;
        bezigRef.current = true;
        stand.richting = richting;
        stand.geenDoel = !doel;
        stand.doel = doel ?? basisTab.current;
        if (doel) {
          zetDoel(richting, stand.top);
        } else {
          x.set(0);
          setSleep(null);
        }
        // De lijst kan tussen aanraken en slepen nog verticaal bewogen zijn.
        stand.top = el.scrollTop;
        geveegd.current = true;
      }
      const grens = stand.breedte;
      let waarde = stand.richting === 1 ? Math.min(0, dx) : Math.max(0, dx);
      if (Math.abs(waarde) > grens) waarde = stand.richting === 1 ? -grens : grens;
      if (stand.geenDoel) waarde = 0;
      x.set(waarde);
      zetVoorbij(!stand.geenDoel && Math.abs(waarde) >= stand.breedte / 2);
      return true;
    };

    const beweeg = (event: PointerEvent) => {
      if (!beweegNaar(event.clientX, event.clientY, event.pointerId)) return;
      if (mobieleTussenruimte && event.pointerType === "mouse" && event.buttons === 1 &&
          !vlak.hasPointerCapture(event.pointerId)) {
        vlak.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
    };

    const eindigNaar = (pointerId: number) => {
      if (!stand || pointerId !== stand.pointerId) return;
      const huidige = stand;
      stand = null;
      if (!huidige.dragging) return;
      afronden(
        huidige.doel,
        huidige.richting,
        huidige.breedte,
        huidige.vorigeOverflow,
        huidige.geenDoel,
        huidige.snelheid,
        true,
      );
    };

    const breekAf = (pointerId: number) => {
      if (!stand || pointerId !== stand.pointerId) return;
      stand = null;
      stopAnimatie();
      x.set(0);
      setSleep(null);
      zetVoorbij(false);
      bezigRef.current = false;
    };

    const eindig = (event: PointerEvent) => {
      if (stand && event.pointerId === stand.pointerId && stand.dragging) event.preventDefault();
      eindigNaar(event.pointerId);
    };
    const afbreken = (event: PointerEvent) => {
      breekAf(event.pointerId);
    };

    // Eén klik na een veeg opvangen, daarna weer normaal.
    const klik = (event: MouseEvent) => {
      if (!geveegd.current) return;
      geveegd.current = false;
      event.preventDefault();
      event.stopPropagation();
    };

    // Trackpad en Magic Mouse: horizontaal scrollen is een veeg. De browser
    // krijgt hem niet (geen geschiedenis-navigatie), wij schuiven de lijst.
    const wielBeweging = (event: WheelEvent) => {
      if (!media.matches || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const gebied = el;
      const doelElement = event.target as Element | null;
      if (!doelElement) return;
      // Open kaart? Dan is de veeg voor de mailinhoud, niet voor de lijst.
      if (document.querySelector(".atelier-detail")) return;
      if (mobieleTussenruimte) {
        if (doelElement.closest('[role="dialog"], [data-zijbalk]')) return;
      } else if (!gebied.contains(doelElement)) return;

      const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? gebied.clientHeight : 1;
      const dx = -event.deltaX * factor;
      const dy = -event.deltaY * factor;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      // Claim ook het eerste kleine horizontale event en de uitloop.
      // Wachten op de veegdrempel geeft de browser tijd om Terug te starten.
      if (mobieleTussenruimte && ax > ay * 1.2) event.preventDefault();
      if (stand) return;
      if (ax < 1 && ay < 1) return;
      // Kies bij het eerste event een as en houd die vast tot het gebaar stilvalt.
      // Zo kan een diagonale scroll nooit tegelijk swipen én verticaal scrollen.
      if (mobieleTussenruimte && !wiel && ax >= 4 && ax > ay * 1.2) wielAs = "x";
      if (!wielAs) {
        wielAs = ax > ay * 1.2 ? "x" : "y";
      }
      window.clearTimeout(wielAsTimer);
      wielAsTimer = window.setTimeout(() => {
        wielAs = null;
      }, 180);
      if (wielAs === "y") return;
      event.preventDefault();
      // Geen horizontale uitslag en geen lopende veeg: niets te swipen, maar de
      // verticale scroll wel blokkeren omdat dit gebaar horizontaal is vergrendeld.
      if (ax < 1 && !wiel) return;
      const abs = ax;
      if (wielPauze) {
        // Nieuwe veeg herkennen: de delta stijgt duidelijk ten opzichte van de
        // uitdovende momentum (die alleen maar daalt). Dan mag hij er meteen
        // doorheen; anders blijft het natrappen inslikken.
        if (abs >= 24 && abs > wielLaatste * 1.5) {
          window.clearTimeout(wielPauze);
          wielPauze = 0;
        } else {
          wielLaatste = abs;
          window.clearTimeout(wielPauze);
          wielPauze = window.setTimeout(() => {
            wielPauze = 0;
            wielLaatste = 0;
          }, 160);
          return;
        }
      }
      wielLaatste = abs;
      const interval = event.timeStamp - vorigeWieltijd;
      const snelheid = wiel && interval > 0 && interval < 100 ? dx / interval : 0;
      vorigeWieltijd = event.timeStamp;
      if (!wiel) {
        stopAnimatie();
        const richting: 1 | -1 = dx < 0 ? 1 : -1;
        const doel = doelVoor(richting);
        if (doel) {
          zetDoel(richting, media.matches ? el.scrollTop : 0);
        } else {
          x.set(0);
          setSleep(null);
        }
        wiel = {
          richting,
          doel: doel ?? basisTab.current,
          breedte: gebied.clientWidth + mobieleTussenruimte,
          vorigeOverflow: el.style.overflowY,
          dx: 0,
          geenDoel: !doel,
        };
        bezigRef.current = true;
      }
      wiel.dx += dx;
      let waarde = wiel.richting === 1 ? Math.min(0, wiel.dx) : Math.max(0, wiel.dx);
      if (Math.abs(waarde) > wiel.breedte) waarde = wiel.richting === 1 ? -wiel.breedte : wiel.breedte;
      if (wiel.geenDoel) waarde = 0;
      x.set(waarde);
      zetVoorbij(!wiel.geenDoel && Math.abs(waarde) >= wiel.breedte / 2);
      window.clearTimeout(wielTimer);
      if (media.matches && !wiel.geenDoel && Math.abs(waarde) >= wiel.breedte / 2) {
        // De nieuwe lijst is meer dan de helft zichtbaar: direct wisselen en de
        // trackpad-natrap inslikken, zodat de veeg niet doorschiet naar de tab
        // dáárna.
        const huidige = wiel;
        wiel = null;
        afronden(
          huidige.doel,
          huidige.richting,
          huidige.breedte,
          huidige.vorigeOverflow,
          huidige.geenDoel,
        );
        window.clearTimeout(wielPauze);
        wielPauze = window.setTimeout(() => {
          wielPauze = 0;
        }, 160);
      } else {
        wielTimer = window.setTimeout(() => {
          const huidige = wiel;
          wiel = null;
          if (!huidige) return;
          afronden(
            huidige.doel,
            huidige.richting,
            huidige.breedte,
            huidige.vorigeOverflow,
            huidige.geenDoel,
            mobieleTussenruimte ? snelheid : 0,
            mobieleTussenruimte > 0 && Math.abs(huidige.dx) >= 48,
          );
          window.clearTimeout(wielPauze);
          wielPauze = window.setTimeout(() => {
            wielPauze = 0;
          }, 160);
        }, 140);
      }
    };

    const geenSleep = (event: DragEvent) => {
      if (media.matches) event.preventDefault();
    };

    // `touch-action: pan-y` laat de browser de as kiezen: bij verticaal scrollen
    // krijgen we pointercancel en blijft de native scroll/overscroll intact;
    // bij horizontaal blijven de pointermoves bij ons en voorkomt preventDefault
    // dat de lijst diagonaal meebeweegt.
    const vorigeTouchAction = vlak.style.touchAction;
    // Staat er een kaart open (mailpreview)? Dan mag de vinger horizontaal in
    // de mail panselen en niet tussen lijsten vegen.
    const zetTouchAction = () => {
      vlak.style.touchAction = document.querySelector(".atelier-detail") ? "" : "pan-y";
    };
    zetTouchAction();
    const mutatie = new MutationObserver(zetTouchAction);
    mutatie.observe(document.body, { childList: true, subtree: true });

    vlak.addEventListener("pointerdown", start);
    vlak.addEventListener("pointermove", beweeg, { passive: false });
    vlak.addEventListener("pointerup", eindig);
    vlak.addEventListener("pointercancel", afbreken);
    vlak.addEventListener("click", klik, true);
    vlak.addEventListener("wheel", wielBeweging, { passive: false, capture: true });
    vlak.addEventListener("dragstart", geenSleep);
    return () => {
      window.clearTimeout(wielTimer);
      window.clearTimeout(wielPauze);
      window.clearTimeout(wielAsTimer);
      stopAnimatie();
      zetVoorbij(false);
      bezigRef.current = false;
      mutatie.disconnect();
      vlak.style.touchAction = vorigeTouchAction;
      vlak.removeEventListener("pointerdown", start);
      vlak.removeEventListener("pointermove", beweeg);
      vlak.removeEventListener("pointerup", eindig);
      vlak.removeEventListener("pointercancel", afbreken);
      vlak.removeEventListener("click", klik, true);
      vlak.removeEventListener("wheel", wielBeweging, true);
      vlak.removeEventListener("dragstart", geenSleep);

    };
  }, [lijstEl, mobieleTussenruimte]);

  // Mobiel: de pagina zelf scrolt niet meer, alleen de lijst. Daardoor blijft
  // de selector staan en veert de lijst aan de boven- en onderkant als een
  // pagina in Safari. Op desktop verandert er niets.
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const main = document.querySelector("main");
    if (!main) return;
    const vorige = { overflow: main.style.overflow, overscroll: main.style.overscrollBehavior };
    // In het dashboard regelt CSS het vaste frame (selector + scrollende lijst).
    // Deze JS-vulling is alleen voor de kaarten-weergave; zonder deze uitstap
    // schuift de lijst onder de selector en plakt de kaartkop achter de tabbalk.
    if (settings.skin !== "cards") {
      const el = lijstRef.current;
      if (el) {
        el.style.height = "";
        el.style.marginTop = "";
        el.style.paddingTop = "";
      }
      return;
    }
    let frame = 0;

    const herstel = () => {
      main.style.overflow = vorige.overflow;
      main.style.overscrollBehavior = vorige.overscroll;
      if (lijstRef.current) {
        lijstRef.current.style.height = "";
        lijstRef.current.style.marginTop = "";
        lijstRef.current.style.paddingTop = "";
      }
    };

    const meet = () => {
      const el = lijstRef.current;
      if (!el) return;
      if (!media.matches) {
        herstel();
        return;
      }
      // De pagina staat vast; alleen de lijst scrolt.
      main.scrollTop = 0;
      main.style.overflow = "hidden";
      main.style.overscrollBehavior = "none";
      const mainRect = main.getBoundingClientRect();
      // Het scrollvlak begint achter de kop, met evenveel vulling erboven als de
      // kop + selector innemen. Zo begint de lijst op zijn gewone plek, maar kan
      // hij bij het scrollen onder de kop door schuiven en zie je de blur.
      const selector = el.previousElementSibling as HTMLElement | null;
      const kop = selector?.previousElementSibling as HTMLElement | null;
      const kopTop = kop ? kop.getBoundingClientRect().top : mainRect.top;
      const selectorMarge =
        (selector ? Number.parseFloat(getComputedStyle(selector).marginBottom) : 0) || 0;
      const natuurlijkeTop = selector
        ? selector.getBoundingClientRect().bottom + selectorMarge
        : el.getBoundingClientRect().top;
      const boven = Math.max(0, Math.round(natuurlijkeTop - kopTop));
      el.style.marginTop = `${-boven}px`;
      el.style.paddingTop = `${boven}px`;
      // Het vlak loopt door tot onderaan het scherm, dus ook achter de menubalk
      // en door de veilige marge. De inhoud houdt zelf ruimte voor de balk vrij.
      el.style.height = `${Math.max(160, Math.round(mainRect.bottom - kopTop))}px`;
    };

    const plan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(meet);
    };
    plan();
    media.addEventListener("change", plan);
    window.addEventListener("resize", plan);
    window.addEventListener("orientationchange", plan);
    void document.fonts?.ready.then(plan).catch(() => undefined);
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener("change", plan);
      window.removeEventListener("resize", plan);
      window.removeEventListener("orientationchange", plan);
      herstel();
    };
  }, [lijstEl, settings.skin]);

  // Een nieuwe focus begint bovenaan, ook als de vorige lijst verder was
  // gescrold.
  useEffect(() => {
    if (!bezigRef.current) {
      x.set(0);
      setSleep(null);
      setVoorbij(false);
      voorbijRef.current = false;
      basisTab.current = activeTab;
    }
    if (lijstRef.current) lijstRef.current.scrollTop = 0;
    activeTabRef.current = activeTab;
  }, [activeTab, x]);

  const selectorOpties = tabs.map((tab) => ({
    waarde: tab.id,
    label: tab.label,
    badge: String(tab.count),
    // Ook op mobiel het bedrag achter "Declareren": de rij heeft er ruimte voor.
    badgeMobiel: tab.id === "declare" ? declareLabel : undefined,
    titel: tab.id === "declare" ? `Declareren · ${declareLabel}` : tab.label,
    badgeAlert: heeftNieuwe(tab.id),
  }));
  const kaartenVoorTab = (id: (typeof tabOrde)[number]) =>
    id === "urgent" ? urgent : id === "later" ? later : id === "info" ? infoTab : orderedDeclare;
  const leegBericht = (id: (typeof tabOrde)[number]) =>
    id === "urgent"
      ? "Ik moet helemaal niks"
      : id === "later"
        ? "Niks moet, alles mocht"
        : id === "info"
          ? "Dat had nou ook weer niet gehoeven"
          : "Declareren kun je leren";
  const activeCards = kaartenVoorTab(activeTab);
  /** Inhoud van de mobiele pagina in dashboard-stijl. */
  const atelierPaneel = (id: FocusTab, toonLegeLijst = false) => {
    const cards = kaartenVoorTab(id);
    if (cards.length === 0 && !toonLegeLijst) return null;
    return <AtelierList key={id} desktopFocus={toonLegeLijst} items={cards} empty={leegBericht(id)} onSeen={onSeen} toonDeadline={id !== "declare"}
      onDraft={setSelected} onRemove={onRemove} onTerug={onTerug} onUpdate={onUpdate} openId={openIdVoorKaart} ongelezenIds={unreadIds} />;
  };

  /** Inhoud van de mobiele pagina (de lijst, of de lege staat). */
  const paneelInhoud = (id: (typeof tabOrde)[number]) => {
    const cards = kaartenVoorTab(id);
    if (cards.length === 0) {
      return (
        <div className="flex min-h-[320px] items-center justify-center px-6 text-center">
          <p className="text-[15px] font-medium text-[var(--ink)]">{leegBericht(id)}</p>
        </div>
      );
    }
    return (
      <MobieleLijst
        items={cards}
        now={now}
        timeZone={timeZone}
        ongelezenIds={ongelezenIds}
        onOpen={(item) => {
          onSeen?.(item);
          setSelected(item);
        }}
      />
    );
  };

  useEffect(() => {
    if (settings.skin !== "cards") return;
    setActiveTab((current) => {
      const currentCards =
        current === "urgent" ? urgent : current === "later" ? later : current === "info" ? infoTab : orderedDeclare;
      if (currentCards.length > 0) return current;
      if (urgent.length > 0) return "urgent";
      if (later.length > 0) return "later";
      if (infoTab.length > 0) return "info";
      if (orderedDeclare.length > 0) return "declare";
      return current;
    });
  }, [settings.skin, urgent.length, later.length, orderedInfo.length, orderedDeclare.length]);

  useEffect(() => {
    const tick = () => setClock(new Date());
    const untilMorning = (() => {
      const next = new Date();
      next.setHours(6, 0, 0, 0);
      if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
      return next.getTime() - Date.now() + 1000;
    })();
    const timer = window.setTimeout(tick, untilMorning);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Mobiel: dezelfde lijst-interface als in de kaarten-weergave — de selector
  // plakt boven de lijst, vegen wisselt van focus en de lijst glijdt eronderdoor.
  const mobieleWeergave = () => (
    <>
      <div className="-mx-2 mb-5 max-md:mb-[5px] max-md:pb-[20px] md:mx-0 md:mb-12 max-md:sticky max-md:top-[calc(var(--kop-inset,0px)+var(--kop-hoogte,0px)+var(--kop-gat,0px))] max-md:z-[19]">
        {/* Eén doorlopend glas over de hele band (kop + selector + ondermarge).
            Het glas loopt van rand tot rand: de selector staat 16 px van links en
            18 px van rechts (pagina-padding 24/26 min de -mx-2 van de selector),
            dus die trekken we er weer af. */}
        <div
          aria-hidden="true"
          className="glas-pagina pointer-events-none absolute z-[-1] hidden max-md:block"
          style={{
            top: "calc(-1 * (var(--kop-inset, 0px) + var(--kop-hoogte, 0px) + var(--kop-gat, 0px)))",
            bottom: 0,
            left: -16,
            right: -18,
          }}
        />
        <PlattePillen
          opties={selectorOpties}
          waarde={sleep && voorbij ? sleep.tab : activeTab}
          onChange={(next) => setActiveTab(next)}
          label="Kies een categorie"
        />
      </div>

      {loading ? (
        <div aria-hidden="true" className="md:hidden">
          <LijstPlaceholder rijen={5} />
        </div>
      ) : error ? (
        <p className="text-[14px] leading-6 text-[var(--muted)] md:hidden">{error}</p>
      ) : (
        <>
          {/* Mobiel: regels in plaats van kaarten. Vegen wisselt van focus:
              geen meesleep-gebaar, maar één pagina per veeg, met een veer. */}
          <div
            ref={koppelLijst}
            className="relative overflow-x-hidden overflow-y-auto overscroll-contain md:hidden"
            style={{
              touchAction: "pan-y",
              userSelect: "none",
              WebkitUserSelect: "none",
              WebkitOverflowScrolling: "touch",
            }}
          >
            {/* Altijd een haar scrollbaar: dan veert iOS ook bij een korte
                lijst, terwijl de bovenste regel niet zichtbaar verschuift. */}
            <div
              style={{
                minHeight: "calc(100% + 2px)",
                boxSizing: "border-box",
                // Ruimte voor de menubalk en de home-indicator binnen de
                // scrollende inhoud; bij een korte lijst valt die binnen de
                // min-height en blijft hij dus even stil liggen.
                paddingBottom: "calc(var(--nav-ruimte) + env(safe-area-inset-bottom))",
              }}
            >
              <motion.div style={{ x }} className="relative">
                <div>{paneelInhoud(activeTab)}</div>
                {sleep ? (
                  <div
                    className="absolute w-full"
                    style={{
                      top: sleep.top,
                      left: sleep.richting === 1 ? "100%" : "-100%",
                    }}
                  >
                    {paneelInhoud(sleep.tab)}
                  </div>
                ) : null}
              </motion.div>
            </div>
          </div>
        </>
      )}
    </>
  );

  return (
    <section>
      {settings.skin !== "cards" ? <>
        <div ref={desktopVlak} className="atelier-desktop-vlak hidden md:block">
          <div ref={desktopTabs} className="atelier-tabs atelier-focustabs">{tabs.map(tab => <button key={tab.id} aria-pressed={tab.id === activeTab}
            onClick={() => setActiveTab(tab.id)}>{tab.label}{heeftNieuwe(tab.id) ? <span className="atelier-tab-stip" aria-hidden="true" title="Nieuwe mail" /> : null} <small>{tab.count}</small></button>)}</div>
          {loading ? <p className="atelier-laden"><span>Berichten laden…</span></p> : error ? <p role="alert" className="atelier-laden"><span>{error}</span></p> : (
            !smalDashboard && tabOrde.map(tab => (
              <div key={tab} className="atelier-desktop-paneel" inert={activeTab !== tab}>
                {atelierPaneel(tab, true)}
              </div>
            ))
          )}
        </div>
        <div className="atelier-mobiel-vlak md:hidden">
          <div ref={mobieleTabs} className="atelier-tabs atelier-tabs-plak atelier-focustabs">{tabs.map(tab => <button key={tab.id} aria-pressed={tab.id === activeTab}
            onClick={() => setActiveTab(tab.id)}>{tab.label}{heeftNieuwe(tab.id) ? <span className="atelier-tab-stip" aria-hidden="true" title="Nieuwe mail" /> : null} <small>{tab.count}</small></button>)}</div>
          {loading ? <p className="atelier-laden"><span>Berichten laden…</span></p> : error ? <p role="alert" className="atelier-laden"><span>{error}</span></p> : (
            <div className="atelier-veegvenster">
              <div ref={koppelLijst} className="atelier-mobiel-lijst"
                style={{ touchAction: "pan-y", userSelect: "none", WebkitUserSelect: "none" }}>
                {/* De extra 2px houden de native iOS-bounce beschikbaar bij een korte lijst. */}
                <div style={{ minHeight: "calc(100% + 2px)", boxSizing: "border-box", paddingBottom: "calc(var(--nav-ruimte) + env(safe-area-inset-bottom))" }}>
                  <motion.div style={{ x }} className="atelier-veegpagina">
                    <div>{atelierPaneel(activeTab)}</div>
                    {sleep ? (
                      <div className="absolute w-full" style={{ top: sleep.top, left: `calc(${sleep.richting * 100}% + ${sleep.richting * mobieleTussenruimte}px)` }}>
                        {atelierPaneel(sleep.tab)}
                      </div>
                    ) : null}
                  </motion.div>
                </div>
              </div>
              {(activeCards.length === 0 || (sleep && kaartenVoorTab(sleep.tab).length === 0)) && (
                <motion.div className="atelier-meldingenbaan" style={{ x }}>
                  {[{ tab: activeTab, offset: 0 }, ...(sleep ? [{ tab: sleep.tab, offset: sleep.richting }] : [])].map(({ tab, offset }) =>
                    kaartenVoorTab(tab).length === 0 && (
                      <div key={tab} className="atelier-leeg-vlak" style={{ left: `calc(${offset * 100}% + ${offset * mobieleTussenruimte}px)` }}>
                        <p className="atelier-laden atelier-leeg-melding"><span>{leegBericht(tab)}</span></p>
                      </div>
                    )
                  )}
                </motion.div>
              )}
            </div>
          )}
        </div>
      </> : <>
      {/* Op mobiel plakt de selector onder de paginakop, zodat de lijst er
          onderdoor schuift. De achtergrond dekt de kaarten af en de fade eronder
          maakt de overgang zacht. */}
      {/* Op mobiel is de ondermarge (15 px) een padding van de selector zelf, niet
          een los element eronder: een backdrop-filter binnen een ander element
          met backdrop-filter blurrt de inhoud erachter niet. Zo hoort de
          ondermarge bij hetzelfde glas als de selector en de kop. */}
      <div className="-mx-2 mb-5 max-md:mb-[5px] max-md:pb-[20px] md:mx-0 md:mb-12 max-md:sticky max-md:top-[calc(var(--kop-inset,0px)+var(--kop-hoogte,0px)+var(--kop-gat,0px))] max-md:z-[19]">
        {/* Eén doorlopend glas over de hele band (kop + selector + ondermarge).
            Het glas loopt van rand tot rand: de selector staat 16 px van links en
            18 px van rechts (pagina-padding 24/26 min de -mx-2 van de selector),
            dus die trekken we er weer af. */}
        <div
          aria-hidden="true"
          className="glas-pagina pointer-events-none absolute z-[-1] hidden max-md:block"
          style={{
            top: "calc(-1 * (var(--kop-inset, 0px) + var(--kop-hoogte, 0px) + var(--kop-gat, 0px)))",
            bottom: 0,
            left: -16,
            right: -18,
          }}
        />
        <PlattePillen
          opties={selectorOpties}
          waarde={sleep && voorbij ? sleep.tab : activeTab}
          onChange={(next) => setActiveTab(next)}
          label="Kies een categorie"
        />
      </div>

      {loading ? (
        // Op mobiel geen kaarten als plaatshouder: die zijn groot en wit, en
        // dan zie je eerst een laag vlakken voordat de lijst verschijnt.
        <div aria-hidden="true">
          <div className="md:hidden">
            <LijstPlaceholder rijen={5} />
          </div>
          <div className="hidden gap-x-3 gap-y-4 sm:grid-cols-2 md:grid">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="card-surface h-[270px] animate-pulse rounded-2xl opacity-70 sm:h-[410px]" />
            ))}
          </div>
        </div>
      ) : error ? (
        <p className="text-[14px] leading-6 text-[var(--muted)]">{error}</p>
      ) : (
        <>
          {/* Mobiel: regels in plaats van kaarten. Vegen wisselt van focus:
              geen meesleep-gebaar, maar één pagina per veeg, met een veer. */}
          <div
            ref={koppelLijst}
            className="relative overflow-x-hidden overflow-y-auto overscroll-contain md:hidden"
            style={{
              touchAction: "pan-y",
              userSelect: "none",
              WebkitUserSelect: "none",
              WebkitOverflowScrolling: "touch",
            }}
          >
            {/* Altijd een haar scrollbaar: dan veert iOS ook bij een korte
                lijst, terwijl de bovenste regel niet zichtbaar verschuift. */}
            <div
              style={{
                minHeight: "calc(100% + 2px)",
                boxSizing: "border-box",
                // Ruimte voor de menubalk en de home-indicator binnen de
                // scrollende inhoud; bij een korte lijst valt die binnen de
                // min-height en blijft hij dus even stil liggen.
                paddingBottom: "calc(var(--nav-ruimte) + env(safe-area-inset-bottom))",
              }}
            >
              <motion.div style={{ x }} className="relative">
                <div>{paneelInhoud(activeTab)}</div>
                {sleep ? (
                  <div
                    className="absolute w-full"
                    style={{
                      top: sleep.top,
                      left: sleep.richting === 1 ? "100%" : "-100%",
                    }}
                  >
                    {paneelInhoud(sleep.tab)}
                  </div>
                ) : null}
              </motion.div>
            </div>
          </div>
          <div className="hidden md:block">
            {activeCards.length === 0 ? (
              <div className="flex min-h-[320px] items-center justify-center text-center">
                <p className="text-[15px] font-medium text-[var(--ink)]">{leegBericht(activeTab)}</p>
              </div>
            ) : (
            <CardGrid
              items={activeCards}
              now={now}
              timeZone={timeZone}
              onDeclare={onDeclare}
              onOpen={(item) => {
                // Gelezen vanuit het overzicht: dan is hij geen nieuwe melding meer.
                onSeen?.(item);
                setSelected(item);
              }}
              onTrash={trashFromCard}
            />
            )}
          </div>
        </>
      )}

      </>}
      {selected ? (
        <InboxModal
          item={selected}
          now={now}
          timeZone={timeZone}
          onClose={() => setSelected(null)}
          onToggleHandled={onToggleHandled}
          onPaid={onPaid}
          onDeclare={onDeclare}
          onSnooze={onSnooze}
          onSave={onSave}
          onRemove={onRemove}
          onUpdate={onUpdate}
          onReload={onReload}
          onError={onError}
        />
      ) : null}

    </section>
  );
}

function CardGrid({
  items,
  now,
  timeZone,
  onDeclare,
  onOpen,
  onTrash,
}: {
  items: MailAssessment[];
  now: Date;
  timeZone: string;
  onDeclare: (item: MailAssessment, declaration: "none" | "pending" | "declared") => void;
  onOpen: (item: MailAssessment) => void;
  onTrash?: (item: MailAssessment) => void;
}) {
  return (
    <div className="grid gap-x-3 gap-y-0 sm:grid-cols-2">
      {items.map((item, index) => (
        <InboxCard
          key={item.conversationId}
          item={item}
          index={index}
          now={now}
          timeZone={timeZone}
          onDeclare={onDeclare}
          onClick={() => onOpen(item)}
          onTrash={onTrash ? () => onTrash(item) : undefined}
        />
      ))}
    </div>
  );
}

/**
 * An invoice only drives the card when the mail actually expects action.
 * Informational mail (security alerts, newsletters, order confirmations) must
 * never show a pay button, even if the model attached invoice fields.
 */
function hasPayableInvoice(item: MailAssessment): boolean {
  // Een automatische incasso is geen te betalen factuur: geen QR/betaalactie.
  if (!item.invoice || item.incasso) return false;
  return item.classification !== "info" && item.classification !== "unclassified";
}

/**
 * Which column a card belongs to right now. A snoozed card drops one tier for
 * a day and returns to its own tier automatically when the snooze expires.
 */
/** Which Focus tab a card belongs to, so a notification can jump straight there. */
function preparedLabel(item: MailAssessment): string {
  if (item.preparedAction) return item.preparedAction;
  if (hasPayableInvoice(item) && item.invoice?.iban) return "QR-code aangemaakt";
  if (hasPayableInvoice(item)) return "Factuurgegevens voorbereid";
  if (item.classification === "reply_needed") return "Concept gemaakt";
  if (item.classification === "info") return "Gefilterd";
  if (item.classification === "waiting") return "Wacht op reactie";
  return "Actie voorbereid";
}


function ctaLabel(item: MailAssessment): string {
  if (item.declaration === "pending") return "Declareer";
  if (hasPayableInvoice(item)) {
    // A receipt for a payment that already went through is never payable.
    const settled = item.invoice?.paymentStatus === "paid_confirmed" || item.handledByUser;
    // Een gescande factuur met bedrag en IBAN is gewoon te betalen; pas als dat
    // niet kan, is "Bekijk scan" de actie.
    if (!settled) return "Betalen";
    if (item.source === "scan") return "Bekijk scan";
    return "Betaald";
  }
  if (item.source === "scan") return "Bekijk scan";
  if (item.classification === "reply_needed") return "Concept";
  if (item.classification === "action_needed") return "Afhandelen";
  return "Bekijken";
}

function isPrimaryCta(item: MailAssessment): boolean {
  if (item.invoice?.paymentStatus === "paid_confirmed") return false;
  return hasPayableInvoice(item) || item.classification === "reply_needed";
}

function balanceTwoLines(text: string): [string, string | null] {
  // Keep "€ 12,34" together: a currency symbol alone on a line reads wrong.
  const glued = text
    .trim()
    .replace(/([€$£])\s+(\d)/g, "$1\u00A0$2")
    .replace(/(\d)\s+([€$£])/g, "$1\u00A0$2");
  // Split on whitespace but never on the non-breaking space we just inserted.
  const words = glued.split(/[^\S\u00A0]+/).filter(Boolean);
  // Two lines are balanced for any multi-word action, so short actions line up
  // with long ones instead of sitting on a single line. "Geen actie" is simply
  // too short for that and stays on one line.
  if (words.length <= 1 || /^geen actie$/i.test(text.trim())) return [words.join(" "), null];
  let bestIndex = Math.ceil(words.length / 2);
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(" ");
    const right = words.slice(i).join(" ");
    const diff = Math.abs(left.length - right.length);
    if (diff <= bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  const tidy = (value: string) => value.replace(/\u00A0/g, " ");
  return [tidy(words.slice(0, bestIndex).join(" ")), tidy(words.slice(bestIndex).join(" "))];
}

/** Deterministische "willekeur" per kaart:zelfde kaart, zelfde plek. */
function lossePlek(key: string): { hoek: number; x: number; y: number } {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = (n: number) => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return Math.abs(h % n);
  };
  // Kleine hoek, klein beetje schuiven: het moet gevallen lijken, niet scheef.
  const hoek = -2.4 + rand(49) / 10; // −2,4° t/m +2,4°
  const x = rand(13) - 6; // −6 t/m +6 px
  const y = rand(9) - 4; // −4 t/m +4 px
  return { hoek: Math.round(hoek * 10) / 10, x, y };
}

function BalancedText({ text, className }: { text: string; className: string }) {
  const [line1, line2] = balanceTwoLines(text);
  return (
    <p className={className}>
      <span className="block truncate">{line1}</span>
      {line2 ? <span className="block truncate">{line2}</span> : null}
    </p>
  );
}

// Every action rewrites the same agent document, so run them one at a time.
// De wachtrij staat in lib/actie-wachtrij.ts, zodat de undo-knop in de topbalk
// dezelfde volgorde deelt.
const enqueueAction = enqueueMailAction;

export function InboxCard({
  item,
  index,
  now,
  timeZone,
  onDeclare,
  onClick,
  onTrash,
  flat,
}: {
  item: MailAssessment;
  index: number;
  now: Date;
  timeZone: string;
  onDeclare: (item: MailAssessment, declaration: "none" | "pending" | "declared") => void;
  onClick: () => void;
  onTrash?: () => void;
  /** Straight, non-overlapping card for multi-column overviews. */
  flat?: boolean;
}) {
  const urgency = urgencyFor(item, now, timeZone);
  // Kaarten horen los op tafel te liggen, niet in een ritme. De hoek en de
  // verschuiving komen daarom uit een hash van het gesprek: elke kaart heeft
  // zijn eigen plek, maar wel dezelfde bij elke herlaadbeurt.
  const los = flat ? null : lossePlek(item.conversationId);
  const zIndex = Math.min(2 + index, 39);
  const consequence = item.consequence?.senderSays ?? item.consequence?.possible;
  const cta = ctaLabel(item);

  const isScan = item.source === "scan";
  const isNewsletter =
    Boolean(item.unsubscribe) || item.classification === "info" || item.classification === "unclassified";
  // Een gescande factuur met betaalgegevens opent de betaalvelden; de scan
  // zelf blijft via de kaart te bekijken.
  const [veldenOpen, setVeldenOpen] = useState(false);
  const scanBetaalbaar =
    isScan && hasPayableInvoice(item) && item.invoice?.paymentStatus !== "paid_confirmed" && !item.handledByUser;
  const openCta = () => {
    if (scanBetaalbaar) setVeldenOpen(true);
    else if (isScan) window.open(`/api/scan/${item.conversationId}/file`, "_blank", "noopener,noreferrer");
    else if (item.declaration === "pending") onDeclare(item, "declared");
    else onClick();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      }}
      style={
        {
          "--card-z": zIndex,
          ...(los ? { "--card-tilt": `rotate(${los.hoek}deg) translate(${los.x}px, ${los.y}px)` } : {}),
        } as React.CSSProperties
      }
      className="card-surface kaart-los focus-ring relative z-[var(--card-z)] flex min-h-[270px] cursor-pointer flex-col items-center rounded-2xl px-[46px] pt-4 pb-6 text-center transition-transform hover:z-40 hover:rotate-0 sm:min-h-[410px]"
    >
      <div className="absolute top-3 right-3 z-10">
        <UrgencyPill tone={pillTone(item, urgency.tone)} label={urgency.label} />
      </div>
      {item.logoUrl && !isNewsletter ? (
        <img
          src={item.logoUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute top-[15px] left-[15px] z-10 h-6 w-auto max-w-[88px] object-contain"
        />
      ) : null}

      {isScan ? (
        <span
          // Zelfde maat, marge en hoogte als de urgentiepil rechtsboven, zodat
          // beide labels op gelijke hoogte zweven.
          className={`absolute left-3 rounded-full bg-[var(--blue-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--blue)] ${
            item.logoUrl && !isNewsletter ? "top-11" : "top-3"
          }`}
        >
          Papieren factuur
        </span>
      ) : null}

      {/* Nieuwsbrief-logo zweeft boven de tekst: de tekst begint altijd op
          dezelfde hoogte, ongeacht hoe hoog het logo is. */}
      {item.logoUrl && isNewsletter ? (
        <img
          src={item.logoUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-x-0 top-[100px] mx-auto max-h-12 w-1/2 object-contain"
        />
      ) : null}

      <div className={`flex w-full flex-col items-center gap-2 ${isNewsletter ? "pt-[162px]" : "pt-12"}`}>
        {/* Het logo staat bij een nieuwsbrief boven de afzender; naam en
            onderwerp schuiven daardoor samen naar beneden. */}
        <p className="line-clamp-2 w-full text-balance text-[22px] leading-7 font-semibold text-[var(--ink)]">
          {item.from}
        </p>
        <BalancedText
          // Past het onderwerp niet op twee regels, dan gaf het model een korte
          // versie; die houdt de kaart leesbaar.
          text={item.shortSubject || item.subject}
          className="flex min-h-[40px] w-full flex-col justify-start text-[14px] leading-5 text-[var(--muted)]"
        />
      </div>

      <div className="flex w-full flex-1 flex-col justify-between py-4">
        {!isNewsletter ? (
          <div
            data-toon={pillTone(item, urgency.tone)}
            className="actie-kader flex w-full flex-col items-center gap-1 rounded-2xl border-2 bg-[var(--bg)] px-3 py-2.5 shadow-[0_2px_8px_rgba(16,24,40,0.12)]"
          >
            <p className="text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)]">Actie:</p>
            <BalancedText
              text={item.declaration === "pending" ? declareLabel(item) : actieTekst(item)}
              className="flex min-h-[40px] w-full flex-col justify-start text-[16px] font-semibold leading-5 text-[var(--ink)]"
            />
          </div>
        ) : null}

        {!isNewsletter && urgency.deadlineValue != null ? (
          <div className="flex w-full flex-col items-center gap-1">
            <p className="translate-y-[7px] text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Uiterste datum:</p>
            <p className={`tnum text-[13px] font-medium ${deadlineClass(item, urgency)}`}>{urgency.deadlineText}</p>
          </div>
        ) : null}

        <div className={isNewsletter ? "mt-auto w-full" : "w-full"}>
            {/* Actie en prullenbak naast elkaar, onderaan, met een beetje
                ruimte ertussen. Geen pixelgegoochel: gewoon een flex-rij. */}
            <div className={`flex items-center justify-center gap-3 ${isNewsletter ? "" : "mt-3"}`}>
              {item.declaration === "pending" ? (
                // Links van de declareer-knop: de factuur ophalen.
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    window.location.href = `/api/gmail/bijlage?conversationId=${encodeURIComponent(item.conversationId)}`;
                  }}
                  className="btn-secondary focus-ring rounded-full px-4 py-2 text-[13px]"
                >
                  Download
                </button>
              ) : null}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openCta();
                }}
                className={`focus-ring rounded-full px-5 py-2 text-[13px] ${
                  isPrimaryCta(item) ? "btn-primary" : "btn-secondary"
                }`}
              >
                {cta}
              </button>
              {isNewsletter && onTrash ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onTrash();
                  }}
                  aria-label="Naar de prullenbak"
                  title="Naar de prullenbak"
                  className="glass-chip focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--muted)] hover:text-[var(--danger)]"
                >
                  <TrashIcon />
                </button>
              ) : null}
            </div>
          </div>
      </div>

      {scanBetaalbaar ? (
        <BetaalVelden
          open={veldenOpen}
          onOpenChange={setVeldenOpen}
          naam={item.invoice?.supplier || item.from}
          iban={item.invoice?.iban}
          bedrag={
            item.invoice?.amount != null
              ? `€${item.invoice.amount.toFixed(2).replace(".", ",")}`
              : undefined
          }
          kenmerk={item.invoice?.invoiceNumber}
          betaalkenmerk={item.invoice?.reference}
        />
      ) : null}
    </div>
  );
}

/**
 * Een link in een mail opent niet in het voorbeeldvenster zelf: we zetten een
 * base-target en vangen de klikken af, zodat de link buiten de app opengaat
 * (op een telefoon in de browser van het toestel).
 */
/** De afmeldlink uit de mail zelf halen (de knop "Afmeldpagina openen"). */
function afmeldLinkUitHtml(html: string): string | null {
  const decode = (waarde: string) =>
    waarde
      .replace(/&amp;/gi, "&")
      .replace(/&#0*38;/g, "&")
      .replace(/&quot;/gi, '"');
  const tekstVan = (ruw: string) =>
    ruw
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const trefwoord = /(afmeld|uitschrij|unsubscribe|opt[-_ ]?out|voorkeuren|preferences|abmeld)/i;
  const ankers = html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
  for (const [, href, tekst] of ankers) {
    const url = decode(href).trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (trefwoord.test(url) || trefwoord.test(tekstVan(tekst))) return url;
  }
  return null;
}

function metExterneLinks(html: string): string {
  const script = `<script>
(function () {
  function meld() {
    var doc = document.documentElement;
    var body = document.body;
    var hoogte = Math.max(doc ? doc.scrollHeight : 0, body ? body.scrollHeight : 0);
    if (parent) parent.postMessage({ dw: "mail-hoogte", hoogte: hoogte }, "*");
  }
  window.addEventListener("load", meld);
  document.addEventListener("DOMContentLoaded", meld);
  for (var i = 1; i <= 6; i++) setTimeout(meld, i * 400);
  if (window.ResizeObserver && document.body) new ResizeObserver(meld).observe(document.body);
  meld();
})();
document.addEventListener("click", function (event) {
  var link = event.target && event.target.closest ? event.target.closest("a") : null;
  if (!link) return;
  var href = link.getAttribute("href") || "";
  if (!/^(https?:|mailto:|tel:)/i.test(href)) return;
  event.preventDefault();
  window.open(href, "_blank", "noopener,noreferrer");
}, true);
// Scrollen binnen de preview gaat naar het scrollvlak van de app: de iframe
// zelf is zo hoog als de mail en scrollt dus niet.
(function () {
  function stuur(dy) {
    if (!dy) return;
    if (parent) parent.postMessage({ dw: "mail-scroll", dy: dy }, "*");
  }
  document.addEventListener("wheel", function (event) {
    if (!event.deltaY) return;
    stuur(event.deltaY);
    event.preventDefault();
  }, { passive: false });
  var laatste = null;
  document.addEventListener("touchstart", function (event) {
    laatste = event.touches && event.touches[0] ? event.touches[0].clientY : null;
  }, { passive: true });
  document.addEventListener("touchmove", function (event) {
    if (laatste == null) return;
    var y = event.touches && event.touches[0] ? event.touches[0].clientY : laatste;
    stuur(laatste - y);
    laatste = y;
    event.preventDefault();
  }, { passive: false });
  document.addEventListener("touchend", function () { laatste = null; }, { passive: true });
  document.addEventListener("touchcancel", function () { laatste = null; }, { passive: true });
})();
</script>`;
  const pas = `<style>
html, body { max-width: 100%; overflow-x: hidden; }
img, video, table { max-width: 100% !important; height: auto !important; }
</style>`;
  const base = `<base target="_blank">${pas}`;
  // Naar de kop van het document, en als er geen <head> is gewoon vooraan.
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, `<head$1>${base}${script}`);
  return `${base}${script}${html}`;
}

function TrashIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
      <path d="M18.5 6 17.6 19a1.7 1.7 0 0 1-1.7 1.6H8.1A1.7 1.7 0 0 1 6.4 19L5.5 6" />
      <path d="M10 10.5v6M14 10.5v6" />
    </svg>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="md:mx-[5%]">
      <dt className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">{label}</dt>
      <dd className="mt-0.5 text-[15px] leading-5 font-semibold text-[var(--ink)]">{children}</dd>
    </div>
  );
}

function extractImages(html: string): string[] {
  const urls: string[] = [];
  const pattern = /<img[^>]+src=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const url = match[1].trim();
    if (/^https:\/\//i.test(url)) urls.push(url);
  }
  return urls.slice(0, 20);
}

export function InboxModal({
  item,
  now,
  timeZone,
  onClose,
  onToggleHandled,
  onPaid,
  onDeclare,
  onSnooze,
  onSave,
  onRemove,
  onUpdate,
  onReload,
  onError,
}: {
  item: MailAssessment;
  now: Date;
  timeZone: string;
  onClose: () => void;
  onToggleHandled: (item: MailAssessment) => void;
  onPaid?: (item: MailAssessment, paid: boolean) => void;
  onDeclare: (item: MailAssessment, declaration: "none" | "pending" | "declared") => void;
  onSnooze?: (item: MailAssessment, until: string, tier?: "later" | "info") => void;
  onSave?: (item: MailAssessment, saved: boolean) => void;
  onRemove?: (conversationId: string, action?: "archive" | "trash") => void;
  onUpdate?: (item: MailAssessment) => void;
  onReload?: () => void;
  onError?: (message: string) => void;
}) {
  const urgency = urgencyFor(item, now, timeZone);
  const { settings, account } = useApp();
  const [handled, setHandled] = useState(item.handledByUser === true);
  const [declaration, setDeclaration] = useState(item.declaration);
  const [saved, setSaved] = useState(Boolean(item.savedAt));
  const [showDeclarePrompt, setShowDeclarePrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState(item.draftReply ?? "");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(Boolean(item.sentAt));
  const [sendMessage, setSendMessage] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const addFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachments((current) => [...current, ...Array.from(files)]);
  };
  const removeFile = (index: number) => {
    setAttachments((current) => current.filter((_, i) => i !== index));
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Op een telefoon is dit geen sheet maar een scherm dat van rechts
  // inschuift; op desktop blijft de sheet.
  const smal = useSmal();
  const [dicht, setDicht] = useState(false);
  const sluit = () => {
    setDicht(true);
    window.setTimeout(onClose, 260);
  };
  const sluitLaag = useGeschiedenisLaag(smal && !dicht, sluit);
  useEffect(() => {
    setDicht(false);
  }, [item.conversationId]);

  const prepared = preparedLabel(item);
  const impactText = (item.impact ?? "").trim();
  const doneLabel = hasPayableInvoice(item) ? "Betaald" : "Afhandelen";
  const isNewsletter =
    Boolean(item.unsubscribe) || item.classification === "info" || item.classification === "unclassified";

  const unsub = item.unsubscribe;
  const [unsubState, setUnsubState] = useState<"idle" | "sending" | "sent" | "error">(unsub?.status ?? "idle");
  const [unsubMessage, setUnsubMessage] = useState<string | null>(unsub?.message ?? null);

  const onUnsubscribe = () => {
    const doel = previewAfmeldUrl ?? unsub?.url;
    if (doel) window.open(doel, "_blank", "noopener,noreferrer");
  };

  const unsubLabel = () => {
    if (unsubState === "sending") return "Bezig met afmelden";
    if (unsubState === "sent") return "Afmeldverzoek verstuurd";
    return "Afmelden";
  };

  // The newsletter HTML is fetched when the popup opens: keep the inbox light,
  // and fall back to the plain text when there is nothing to render.
  // Altijd proberen: ook een ouder bericht kan zijn HTML-inhoud nog krijgen via
  // de aanvulling, en dan moet de handtekening gewoon zichtbaar zijn.
  const berichtVoorWeergave = item.counterpartyMessageId ?? item.sourceMessageId;
  const canPreview = Boolean(berichtVoorWeergave && item.source !== "scan");
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  /** Het gesprek, zodat een antwoord dat je buiten de app stuurde eronder staat. */
  const [gesprek, setGesprek] = useState<
    { id: string; from: string; fromMe: boolean; receivedAt: string; text: string }[] | null
  >(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(
          `/api/inbox/thread?conversationId=${encodeURIComponent(item.conversationId)}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          messages?: { id: string; from: string; fromMe: boolean; receivedAt: string; text: string }[];
        };
        if (alive) setGesprek(data.messages ?? []);
      } catch {
        // Zonder gesprek blijft het bij de mail zelf.
      }
    })();
    return () => {
      alive = false;
    };
  }, [item.conversationId]);
  // Het hele gesprek: alles wat heen en weer ging, behalve de mail die al als
  // preview bovenaan staat. Dubbele berichten (synchronisatie) vallen weg.
  const gesprekZonderHuidig = (gesprek ?? [])
    .filter((bericht) => bericht.id !== berichtVoorWeergave)
    .filter((bericht, index, lijst) => lijst.findIndex((ander) => ander.text === bericht.text) === index);
  // De afmeldlink zoals hij in de mail zelf staat; die werkt beter dan wat de
  // agent eerder vond (soms een omleiding van de mailprovider).
  const [previewAfmeldUrl, setPreviewAfmeldUrl] = useState<string | null>(null);
  useEffect(() => {
    const bij = (event: MessageEvent) => {
      const data = event.data as { dw?: string; hoogte?: number; dy?: number } | null;
      if (!data) return;
      if (data.dw === "mail-scroll") {
        const scroller = previewScrollerRef.current;
        if (scroller && typeof data.dy === "number") scroller.scrollTop += data.dy;
        return;
      }
      if (data.dw !== "mail-hoogte" || typeof data.hoogte !== "number") return;
      setPreviewHoogte(Math.min(8000, Math.max(220, Math.ceil(data.hoogte))));
    };
    window.addEventListener("message", bij);
    return () => window.removeEventListener("message", bij);
  }, []);
  /** Tekstversie, alleen gebruikt als de opmaak ontbreekt. */
  const [previewTekst, setPreviewTekst] = useState<string>("");
  const [previewActief, setPreviewActief] = useState(false);
  // Hoogte van de mailpreview zoals de mail zelf hem meldt: dan scrolt de sheet
  // eroverheen in plaats van een eigen scrollvak in de iframe (dat werkt op
  // mobiel niet).
  const [previewHoogte, setPreviewHoogte] = useState(440);
  /** Het scrollvlak van de preview; daar landen de scrollberichten uit de mail. */
  const previewScrollerRef = useRef<HTMLDivElement | null>(null);
  // Eerste versie van de handtekening, één keer vastgelegd voor het bewerkbare
  // vlak; daarna bepaalt de browser de inhoud.
  const [beginHandtekening, setBeginHandtekening] = useState("");
  const [conceptHtml, setConceptHtml] = useState("");
  const conceptVeld = useRef<HTMLDivElement>(null);
  const [handtekeningKlaar, setHandtekeningKlaar] = useState(false);
  // Beginwaarde van het concept, één keer bepaald: React laat het vlak daarna
  // met rust, anders springt de cursor of verdwijnt de tekst.
  const [beginConcept] = useState(() => escapeHtml(item.draftReply ?? ""));
  const [previewFailed, setPreviewFailed] = useState(false);
  // Afbeeldingen komen uit de opgehaalde opmaak, niet meer uit de kaart.
  const newsletterImages = previewHtml ? extractImages(previewHtml) : [];

  // De handtekening uit Instellingen, zodat je onder het concept ziet wat er
  // automatisch onder de mail komt.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch("/api/settings", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { email?: { signature?: string } };
        if (!alive) return;
        const schoon = opschonenHandtekening(data.email?.signature?.trim() ?? "");
        setBeginHandtekening((huidig) => huidig || schoon);
      } catch {
        // Zonder handtekening blijft het concept gewoon staan.
      } finally {
        if (alive) setHandtekeningKlaar(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Concept plus handtekening in één vel, één keer gevuld.
  useEffect(() => {
    const element = conceptVeld.current;
    if (!element || !handtekeningKlaar || element.dataset.gevuld) return;
    element.innerHTML = `${beginConcept}${
      beginHandtekening ? `<div class="handtekening" style="margin-top:16px">${beginHandtekening}</div>` : ""
    }`;
    element.dataset.gevuld = "1";
  }, [handtekeningKlaar, beginConcept, beginHandtekening]);

  useEffect(() => {
    if (!canPreview || !item.sourceMessageId) return;
    let alive = true;
    const toonTekst = async () => {
      const tekstResponse = await fetch(
        `/api/inbox/preview?tekst=1&id=${encodeURIComponent(berichtVoorWeergave ?? "")}`,
      );
      const tekst = tekstResponse.ok ? await tekstResponse.text() : "";
      if (!alive) return;
      if (tekst.trim()) setPreviewTekst(tekst);
      else setPreviewFailed(true);
    };
    void (async () => {
      try {
        // Zonder opmaak (bekend via hasHtml) meteen de tekstversie: de
        // HTML-route geeft dan 404 en zonder deze stap bleef de preview leeg.
        if (item.hasHtml === false) {
          await toonTekst();
          return;
        }
        const response = await fetch(`/api/inbox/preview?id=${encodeURIComponent(berichtVoorWeergave ?? "")}`);
        if (response.ok) {
          const html = await response.text();
          if (alive && html.trim()) {
            setPreviewHoogte(440);
            setPreviewHtml(metExterneLinks(html));
            setPreviewAfmeldUrl(afmeldLinkUitHtml(html));
            return;
          }
        }
        // Geen (bruikbare) opmaak: val terug op de tekstversie.
        await toonTekst();
      } catch {
        if (alive) setPreviewFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [canPreview, berichtVoorWeergave, item.hasHtml]);

  // Snoozing drops the card exactly one tier for a day.
  const tier = cardTier(item, Date.now());
  const nextTier: "later" | "info" | null = tier === "urgent" ? "later" : tier === "later" ? "info" : null;

  const snoozeTomorrow = () => {
    if (!onSnooze || !nextTier) return;
    // Een snooze eindigt bij de dagrens van 05:00, niet om middernacht.
    const until = startOfLogicalDay();
    until.setDate(until.getDate() + 1);
    onSnooze(item, until.toISOString(), nextTier);
    onClose();
  };

  const [busyAction, setBusyAction] = useState<"archive" | "trash" | null>(null);

  // Sending is a deliberate click on Verstuur; no extra confirmation step.
  const sendReply = async () => {
    if (sending || !draft.trim()) return;
    setSending(true);
    try {
      const form = new FormData();
      form.set("conversationId", item.conversationId);
      form.set("body", draft);
      // Concept plus de handtekening zoals die nu in het vel staat; allebei
      // aanpasbaar voordat je verstuurt.
      form.set("html", conceptHtml || escapeHtml(draft));
      // De handtekening zit hierboven al in, dus niet nog eens toevoegen.
      form.set("signature", "included");
      // Naam uit Instellingen, anders de naam uit je account.
      form.set("fromName", (settings.emailName ?? "").trim() || (account?.name ?? "").trim());
      for (const file of attachments) form.append("files", file);

      const response = await fetch("/api/agent/send", { method: "POST", body: form });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; item?: MailAssessment } | null;
      if (!response.ok || !data?.ok) {
        onError?.(data?.error ?? "Versturen mislukt.");
        return;
      }
      // Show the reply as sent straight away: the counter moves with it.
      if (data.item) onUpdate?.(data.item);
      onReload?.();
      onClose();
    } catch {
      onError?.("Versturen mislukt: geen verbinding.");
    } finally {
      setSending(false);
    }
  };

  // This one does reach Gmail: archive removes the INBOX label, trash moves it
  // to the prullenbak (recoverable for 30 days).
  // Optimistic: close and drop the card at once; Gmail syncs in the background.
  const runAction = (action: "archive" | "trash") => {
    if (busyAction) return;
    setBusyAction(action);

    // De kaart gaat meteen uit het overzicht; het verplaatsen in Gmail en de
    // administratie gebeuren op de achtergrond. Alleen het sluiten van de sheet
    // krijgt een korte tel, zodat de klik zichtbaar is voordat het vlak wegvalt.
    onRemove?.(item.conversationId, action);
    setTimeout(() => {
      onClose();
    }, 140);
    if (item.source === "scan" && action === "archive") return;

    enqueueAction(async () => {
      try {
        const response = await fetch("/api/gmail/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: item.conversationId, action }),
        });
        const data = (await response.json().catch(() => null)) as
          | { error?: string; cleanupError?: string | null }
          | null;
        if (!response.ok) {
          onError?.(data?.error ?? "Actie mislukt.");
          onReload?.();
          return;
        }
        // The mail moved but the bookkeeping did not; say so instead of silence.
        if (data?.cleanupError) {
          onError?.("Mail verplaatst, maar de administratie bijwerken mislukte.");
          onReload?.();
        }
      } catch {
        onError?.("Actie mislukt: geen verbinding.");
        onReload?.();
      }
    });
  };

  /**
   * Archiveren zonder de kaart uit de lijst te halen. Bij "declareren?" moet de
   * kaart meteen onder Declareren staan; de Gmail-archivering loopt op de
   * achtergrond mee. Lukt die niet, dan volgt een melding en een herlaad.
   */
  const archiveerOpAchtergrond = () => {
    setTimeout(() => onClose(), 140);
    if (item.source === "scan") return;
    enqueueAction(async () => {
      try {
        const response = await fetch("/api/gmail/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: item.conversationId, action: "archive" }),
        });
        const data = (await response.json().catch(() => null)) as
          | { error?: string; cleanupError?: string | null }
          | null;
        if (!response.ok) {
          onError?.(data?.error ?? "Actie mislukt.");
          onReload?.();
          return;
        }
        if (data?.cleanupError) {
          onError?.("Mail verplaatst, maar de administratie bijwerken mislukte.");
          onReload?.();
        }
      } catch {
        onError?.("Actie mislukt: geen verbinding.");
        onReload?.();
      }
    });
  };

  // Boven de titel: dezelfde pillen als op de kaart.
  const badges = (
    <>
      <UrgencyPill tone={pillTone(item, urgency.tone)} label={urgency.label} />
      {item.needsAttention ? (
        <p className="rounded-full bg-[var(--orange-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--orange)]">
          Opnieuw aandacht
        </p>
      ) : null}
      {/* Zichtbaar wanneer de fallback is gebruikt, zodat een regelbeoordeling
          nooit voor modelwerk wordt aangezien. */}
      {item.viaModel === false ? (
        <p className="rounded-full bg-[var(--muted)]/15 px-2.5 py-1 text-[11px] font-medium text-ink-faint">
          Regelbeoordeling
        </p>
      ) : null}
    </>
  );

  const kop = (
    <span className="flex flex-col items-center gap-1">
      {item.fromEmail ? <span className="text-[12px] text-ink-muted">{item.fromEmail}</span> : null}
      <span className="mt-2.5 text-center text-balance text-[17px] leading-snug font-semibold tracking-[-0.01em] text-ink">
        {item.subject}
      </span>
    </span>
  );

  // Eerste rij knoppen: op mobiel boven de aanleiding, op desktop onderaan.
  const rijBoven = (
    <>
      {declaration === "pending" || item.invoice ? (
        <button
          type="button"
          onClick={() => {
            window.location.href = `/api/gmail/bijlage?conversationId=${encodeURIComponent(item.conversationId)}`;
          }}
          className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px]"
        >
          Download
        </button>
      ) : null}
      {!saved && (item.draftReply || (!item.draftReply && onSave && tier !== "info")) ? (
        <button
          type="button"
          onClick={() => {
            const next = !saved;
            setSaved(next);
            onSave?.(item, next);
            if (next) onClose();
          }}
          className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px]"
        >
          Apartzetten
        </button>
      ) : null}
      {nextTier && onSnooze && !handled ? (
        <button
          type="button"
          onClick={snoozeTomorrow}
          className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px]"
        >
          Snooze
        </button>
      ) : null}
    </>
  );

  const inhoud = (
    <>

        <div className="flex flex-col gap-3">
          {urgency.deadlineText !== "Geen deadline" ? (
            <p className={`tnum text-center text-[13px] font-medium ${deadlineClass(item, urgency)}`}>
              {hasPayableInvoice(item) ? "Uiterste betaaldatum" : "Uiterste datum"} · {urgency.deadlineText}
            </p>
          ) : null}

          {/* Op mobiel staan de pillen op een eigen regel onder de datum; op
              desktop hangen ze in de kop van de sheet. */}
          {smal ? (
            <div className="mt-1 mb-2 flex flex-wrap items-center justify-center gap-2">{badges}</div>
          ) : null}

        {!isNewsletter ? (
          <div className="md:mx-[5%] mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl bg-[var(--bg)] px-4 py-3">
              <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Actie</p>
              <p className="mt-1 text-[15px] font-semibold text-[var(--ink)]">{actieTekst(item)}</p>
            </div>
            <div className="rounded-2xl bg-[var(--bg)] px-4 py-3">
              <p className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Waarom</p>
              <p className="mt-1 text-[15px] leading-5 font-semibold text-[var(--ink)]">{item.priorityReason}</p>
            </div>
          </div>
        ) : null}

        {/* Alleen als er echt HTML is: een leeg venster met "laadt niet" helpt
            niemand. Ontbreekt de inhoud, dan staat de tekst eronder. */}
        {/* Op mobiel staat de eerste rij knoppen boven de aanleiding; op desktop
            gaan ze naar de onderste rij, rechts uitgelijnd. */}
        {smal ? (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{rijBoven}</div>
        ) : null}

        {previewHtml ? (
          // 30 px minder ruimte tussen de regel erboven en de preview.
          <section className="-mt-[10px]">
            {/* Bij een nieuwsbrief is het de mail zelf; bij al het andere de
                aanleiding van dit gesprek. */}
            <p className="md:ml-[5%] text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
              {item.unsubscribe ? "Nieuwsbrief" : "Aanleiding"}
            </p>
            {previewHtml ? (
              // Vast venster met een eigen scrollvlak: de mail zelf scrollt niet
              // (dat werkt op mobiel niet), wij scrollen de iframe.
              <div className="relative mx-auto mt-2 h-[440px] w-full md:w-[90%]">
                <div
                  ref={previewScrollerRef}
                  className="h-full w-full overflow-y-auto overscroll-contain rounded-2xl border border-[var(--line)] bg-white"
                >
                  <iframe
                    title={`Nieuwsbrief: ${item.subject}`}
                    srcDoc={previewHtml}
                    sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                    scrolling="no"
                    // Na de eerste klik is de mail zelf aanklikbaar (links openen
                    // in de browser); scrollen geeft de iframe door aan ons vlak.
                    style={{ height: previewHoogte, pointerEvents: previewActief ? "auto" : "none" }}
                    className="w-full"
                  />
                </div>
                {!previewActief ? (
                  <button
                    type="button"
                    onClick={() => setPreviewActief(true)}
                    className="focus-ring absolute inset-0 z-10 grid place-items-center rounded-2xl bg-[var(--card)]/45 backdrop-blur-[1px]"
                  >
                    <span className="rounded-full bg-[var(--card)] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)] shadow-[var(--shadow)]">
                      Klik eerst om de inhoud te scrollen
                    </span>
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="mt-2 mx-auto grid h-[440px] w-full md:w-[90%] place-items-center rounded-2xl border border-[var(--line)] bg-[var(--bg)]">
                {previewFailed ? (
                  <p className="px-6 text-center text-[13px] text-[var(--muted)]">De opmaak kon niet worden geladen.</p>
                ) : (
                  <div className="flex items-center gap-2" role="status" aria-label="Nieuwsbrief wordt geladen">
                    {[0, 1, 2].map((dot) => (
                      <span
                        key={dot}
                        className="dw-dot h-2.5 w-2.5 rounded-full bg-[var(--muted)]"
                        style={{ animationDelay: `${dot * 0.16}s` }}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
            {item.link ? (
              <div className="mt-3 text-center">
                <a
                  href={item.link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-[13px] font-medium text-[var(--blue)]"
                >
                  Open in Gmail →
                </a>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* Het hele gesprek eronder, ook antwoorden die je buiten de app stuurde. */}
        {gesprekZonderHuidig.length > 0 ? (
          <section className="-mt-[10px]">
            <p className="md:mx-[5%] text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
              Gesprek ({gesprekZonderHuidig.length})
            </p>
            <ul className="md:mx-[5%] mt-2 space-y-2">
              {gesprekZonderHuidig.map((bericht) => (
                <li
                  key={bericht.id}
                  className={`rounded-2xl border border-[var(--line)] px-3.5 py-2.5 ${
                    bericht.fromMe ? "bg-[var(--bg)]" : ""
                  }`}
                >
                  <p className="text-[11px] text-[var(--muted)]">
                    {bericht.fromMe ? "Jij" : bericht.from} ·{" "}
                    {new Date(bericht.receivedAt).toLocaleString("nl-NL", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                  <p className="mt-1 line-clamp-6 text-[13px] leading-5 whitespace-pre-line text-[var(--ink)]">
                    {bericht.text || "Geen inhoud."}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Geen tweede venster: de mail zelf staat al hierboven. Alleen als de
            opmaak ontbreekt, tonen we de tekstversie zodat er niets wegvalt. */}
        {!previewHtml && previewTekst ? (
          <section className="mt-5">
            <p className="md:mx-[5%] text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
              Bericht
            </p>
            <div
              className={`md:mx-[5%] mt-2 space-y-3 text-[14px] leading-6 text-[var(--ink)] ${
                item.draftReply ? "max-h-[220px] overflow-y-auto rounded-2xl bg-[var(--bg)] px-4 py-3" : ""
              }`}
            >
              {previewTekst.split(/\n{2,}/).map((paragraph, index) => (
                <p key={index} className="whitespace-pre-line">{paragraph.trim()}</p>
              ))}
            </div>
            {newsletterImages.length > 0 ? (
              <div className="mt-4 grid gap-2">
                {newsletterImages.map((src, index) => (
                  <img key={index} src={src} alt={`Afbeelding ${index + 1}`} className="w-full rounded-2xl" />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {!isNewsletter ? (
          <dl className="mt-4 space-y-3">
            <div className="md:mx-[5%] flex items-start justify-between gap-4">
              {/* Zonder impact is de hele regel "Wat als je niks doet" overbodig. */}
              {impactText ? (
                <div className="min-w-0">
                  <dt className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Wat als je niks doet</dt>
                  <dd className="mt-0.5 text-[15px] leading-5 font-semibold text-[var(--ink)]">{impactText}</dd>
                </div>
              ) : null}
              {/* Zonder de impact-regel staat "Voorbereid" gecentreerd. */}
              <div className={`min-w-0 ${impactText ? "text-right" : "mt-[10px] flex-1 text-center"}`}>
                <dt className="text-[11px] font-medium tracking-[0.08em] text-[var(--faint)]">Voorbereid</dt>
                <dd className="mt-0.5 text-[13px] leading-5 text-[var(--ink)]">{prepared}</dd>
              </div>
            </div>
            {item.consequence?.senderSays ? (
              <DetailRow label="Afzender meldt">{item.consequence.senderSays}</DetailRow>
            ) : null}
            {/* Identical to "Wat als je niks doet" is pure repetition. */}
            {item.consequence?.possible &&
            item.consequence.possible.trim().toLowerCase() !== (item.impact ?? "").trim().toLowerCase() ? (
              <DetailRow label="Mogelijk gevolg">{item.consequence.possible}</DetailRow>
            ) : null}
          </dl>
        ) : null}

        {hasPayableInvoice(item) ? (
          <div className="md:mx-[5%] mt-4">
            <InvoiceBlock item={item} />
          </div>
        ) : null}

        {/* De gescande factuur zelf in de kaart, net als de HTML-preview van
            een mail. Zo hoeft er geen losse browser-tab open (waar de sessie
            van de app niet geldt) om de factuur te bekijken. */}
        {item.source === "scan" && item.scanFilePath ? (
          <section className="mt-5">
            <p className="md:ml-[5%] text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
              {item.bonnetje ? "Bonnetje" : "Gescande factuur"}
            </p>
            <div className="relative mx-auto mt-2 h-[440px] w-full md:w-[90%]">
              {item.scanMime === "application/pdf" ? (
                <iframe
                  title={item.bonnetje ? "Bonnetje" : "Gescande factuur"}
                  src={`/api/scan/${item.conversationId}/file`}
                  style={{ pointerEvents: previewActief ? "auto" : "none" }}
                  className="h-full w-full rounded-2xl border border-[var(--line)] bg-white"
                />
              ) : (
                <div
                  className="h-full w-full overflow-y-auto overscroll-contain rounded-2xl border border-[var(--line)] bg-white"
                  style={{ pointerEvents: previewActief ? "auto" : "none" }}
                >
                  <img
                    src={`/api/scan/${item.conversationId}/file`}
                    alt={item.bonnetje ? "Bonnetje" : "Gescande factuur"}
                    className="w-full"
                  />
                </div>
              )}
              {!previewActief ? (
                <button
                  type="button"
                  onClick={() => setPreviewActief(true)}
                  className="focus-ring absolute inset-0 z-10 grid place-items-center rounded-2xl bg-[var(--card)]/45 backdrop-blur-[1px]"
                >
                  <span className="rounded-full bg-[var(--card)] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)] shadow-[var(--shadow)]">
                    Klik eerst om de scan te bekijken
                  </span>
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {item.draftReply ? (
          <div className="mt-4">
            <div className="md:mx-[5%] flex items-center justify-between">
              <p className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)]">CONCEPT</p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(draft);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  } catch {
                    setCopied(false);
                  }
                }}
                className="focus-ring rounded-md text-[12px] font-medium text-[var(--blue)]"
              >
                {copied ? "Gekopieerd" : "Kopieer"}
              </button>
            </div>
            <div className="md:mx-[5%] mt-2 flex flex-col gap-[35px] sm:flex-row">
              {/* Echt HTML-vlak: opmaak en links worden getoond zoals ze
                  verstuurd worden, niet als losse tekens. */}
              {/* Eén vel: het concept staat bovenaan, de handtekening eronder,
                  en je typt gewoon in hetzelfde vlak. */}
              <div className="veld-underline min-w-0 flex-1 px-0 py-2">
                <div
                  ref={conceptVeld}
                  contentEditable
                  role="textbox"
                  aria-multiline="true"
                  aria-label="Concept e-mail"
                  suppressContentEditableWarning
                  onInput={(event) => {
                    setDraft(event.currentTarget.innerText);
                    setConceptHtml(event.currentTarget.innerHTML);
                  }}
                  className="w-full bg-transparent text-[14px] leading-6 text-[var(--ink)] outline-none [font-family:Helvetica,Arial,sans-serif] [&_a]:text-[var(--blue)] [&_a]:underline"
                />
              </div>

              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOver(false);
                  addFiles(event.dataTransfer.files);
                }}
                className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-center transition-colors sm:w-[190px] ${
                  dragOver ? "border-[var(--blue)] bg-[var(--blue-soft)]" : "border-[var(--line)]"
                }`}
              >
                <p className="text-[12px] text-[var(--muted)]">Sleep bestanden hierheen, maximaal 25MB</p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[12px]"
                >
                  Kies bestanden
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(event) => addFiles(event.target.files)}
                />
                {attachments.length > 0 ? (
                  <ul className="mt-1 max-h-[80px] w-full space-y-1 overflow-y-auto text-left text-[12px] text-[var(--ink)]">
                    {attachments.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">{file.name}</span>
                        <button
                          type="button"
                          onClick={() => removeFile(index)}
                          className="shrink-0 text-[var(--muted)]"
                          aria-label="Bijlage verwijderen"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
            <p className="md:mx-[5%] mt-1 text-[12px] text-[var(--muted)]">Bewerk het concept voordat je verstuurt.</p>
          </div>
        ) : null}

        {/* Zonder preview staat de link hier; met preview staat hij eronder. */}
        {item.link && !canPreview ? (
          <div className="mt-4 text-center">
            <a
              href={item.link}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-[13px] font-medium text-[var(--blue)]"
            >
              Open in Gmail →
            </a>
          </div>
        ) : null}

        {/* Volle breedte (de pagina heeft al marge): zo passen er drie knoppen
            per rij, ook met de 1,21-zoom op mobiel. */}
        {/* Dezelfde marge als de blokken erboven (Actie, Aanleiding), zodat de
            knoppen niet buiten de content van de sheet vallen. */}
        <div className="md:mx-[5%] mt-5 flex flex-wrap items-center justify-center gap-2 md:justify-start">
                    {declaration === "pending" ? (
            <button
              type="button"
              onClick={() => {
                setDeclaration("declared");
                onDeclare(item, "declared");
                // Gedeclareerd is klaar: de mail gaat naar het archief.
                runAction("archive");
              }}
              className="btn-primary focus-ring rounded-full px-3 py-1.5 text-[13px] order-5"
            >
              Gedeclareerd
            </button>
          ) : null}
          {item.draftReply ? (
            <>
              <button
                type="button"
                onClick={() => void sendReply()}
                disabled={sending || !draft.trim()}
                className="btn-primary relative rounded-full px-4 py-2 text-[13px] disabled:opacity-60 order-5"
              >
                {sending ? "Versturen…" : "Verstuur"}
              </button>
              <button
                type="button"
                onClick={() => void runAction("archive")}
                disabled={Boolean(busyAction)}
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-6"
              >
                Archiveren
              </button>
              <button
                type="button"
                onClick={() => void runAction("trash")}
                disabled={Boolean(busyAction)}
                aria-label="Verwijderen"
                title="Verwijderen"
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-7"
              >
                <Trash2 size={15} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </>
          ) : tier === "later" || (tier === "urgent" && !hasPayableInvoice(item)) ? (
            <>
              {/* Ook in Mag hoort "Betaald" erbij: die zet de factuur op betaald
                  en vraagt daarna of hij gedeclareerd moet worden. */}
              {!hasPayableInvoice(item) ? null : handled ? (
                <button
                  type="button"
                  onClick={() => {
                    setHandled(false);
                    if (onPaid) onPaid(item, false);
                    else onToggleHandled(item);
                    setShowDeclarePrompt(false);
                  }}
                  className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] text-[var(--muted)] order-5"
                >
                  Ongedaan maken
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setHandled(true);
                    // Een factuur als betaald markeren is een eigen feit: dat
                    // telt voor de dagteller, afvinken of archiveren niet.
                    if (onPaid) onPaid(item, true);
                    else onToggleHandled(item);
                    if (hasPayableInvoice(item) && !declaration) setShowDeclarePrompt(true);
                  }}
                  className="btn-primary focus-ring rounded-full px-3 py-1.5 text-[13px] order-5"
                >
                  {doneLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => void runAction("archive")}
                disabled={Boolean(busyAction)}
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-6"
              >
                Archiveren
              </button>
              <button
                type="button"
                onClick={() => void runAction("trash")}
                disabled={Boolean(busyAction)}
                aria-label="Verwijderen"
                title="Verwijderen"
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-7"
              >
                <Trash2 size={15} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </>
          ) : tier === "urgent" ? (
            <>
              {/* Een betaalde factuur blijft betaald: geen "ongedaan maken". */}
              {handled && hasPayableInvoice(item) ? null : (
                <button
                  type="button"
                  onClick={() => {
                    const next = !handled;
                    setHandled(next);
                    onToggleHandled(item);
                    if (next && hasPayableInvoice(item) && !declaration) setShowDeclarePrompt(true);
                    if (!next) setShowDeclarePrompt(false);
                  }}
                  className={`focus-ring relative rounded-full px-3 py-1.5 text-[13px] ${
                    handled ? "btn-secondary text-[var(--muted)]" : "btn-primary"
                  } order-5`}
                >
                  {handled ? "Ongedaan maken" : doneLabel}
                </button>
              )}
              {handled && hasPayableInvoice(item) ? null : (
                <>
                  <button
                    type="button"
                    onClick={() => void runAction("archive")}
                    disabled={Boolean(busyAction)}
                    className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-6"
                  >
                    Archiveren
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction("trash")}
                    disabled={Boolean(busyAction)}
                aria-label="Verwijderen"
                title="Verwijderen"
                    className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-7"
                  >
                <Trash2 size={15} strokeWidth={1.7} aria-hidden="true" />
              </button>
                </>
              )}
            </>
          ) : null}
          {tier === "info" && !item.draftReply ? (
            <>
              <button
                type="button"
                onClick={() => void runAction("archive")}
                disabled={Boolean(busyAction)}
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-6"
              >
                Archiveren
              </button>
              <button
                type="button"
                onClick={() => void runAction("trash")}
                disabled={Boolean(busyAction)}
                aria-label="Verwijderen"
                title="Verwijderen"
                className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] order-7"
              >
                <Trash2 size={15} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </>
          ) : null}
          {unsub ? (
            <button
              type="button"
              onClick={onUnsubscribe}
              disabled={unsubState === "sending" || unsubState === "sent"}
              className="btn-secondary focus-ring rounded-full px-3 py-1.5 text-[13px] disabled:opacity-60 order-8"
            >
              {unsubLabel()}
            </button>
          ) : null}
          {unsubState === "error" && unsubMessage ? (
            <p className="order-9 w-full text-[12px] leading-5 text-[var(--danger)]">{unsubMessage}</p>
          ) : null}
          {sendMessage ? <p className="order-9 w-full text-[12px] leading-5 text-[var(--muted)]">{sendMessage}</p> : null}
          {!smal ? (
            <div className="order-[99] flex items-center gap-2 md:ml-auto">{rijBoven}</div>
          ) : null}
        </div>
        {showDeclarePrompt ? (
          <div className="mt-3 rounded-2xl bg-[var(--bg)] p-3">
            <p className="text-[13px] font-medium text-[var(--ink)]">Declareren?</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeclaration("pending");
                  onDeclare(item, "pending");
                  setShowDeclarePrompt(false);
                  // De kaart blijft staan (en verhuist naar Declareren); alleen
                  // de Gmail-archivering gebeurt op de achtergrond.
                  archiveerOpAchtergrond();
                }}
                className="btn-primary focus-ring rounded-full px-4 py-1.5 text-[13px]"
              >
                Ja, declareren
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeclaration("none");
                  onDeclare(item, "none");
                  setShowDeclarePrompt(false);
                  runAction("archive");
                }}
                className="btn-secondary focus-ring rounded-full px-4 py-1.5 text-[13px]"
              >
                Nee
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );

  if (smal) {
    // Op mobiel een eigen scherm met dezelfde kop als elke andere rechterpagina.
    return (
      <SchuifPagina
        open={!dicht}
        titel={item.from}
        ondertitel={item.fromEmail}
        onSluit={sluitLaag}
        laag="z-[60]"
      >
        {/* Het door het model ingekorte onderwerp, klein onder de afzender. */}
        <div className="mb-3 flex flex-col items-center gap-1 px-2">
          <span className="text-center text-balance text-[14px] leading-snug text-[var(--muted)]">
            {item.shortSubject || item.subject}
          </span>
        </div>
        {inhoud}
      </SchuifPagina>
    );
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && onClose()}
      title={item.from}
      beschrijvingKlasse=""
      beschrijving={kop}
      className="max-w-4xl"
      inhoudKlasse="px-5 max-md:px-[10px]"
      vastHoogte
      linksboven={badges}
    >
      {inhoud}
    </Modal>
  );
}


/** Platte tekst naar HTML, zodat het HTML-vak ook zonder opmaak klopt. */
function escapeHtml(text: string): string {
  const schoon = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const blokken = /\n\s*\n/.test(schoon) ? schoon.split(/\n\s*\n+/) : schoon.split(/\n/);
  return blokken
    .map((blok) => blok.trim())
    .filter(Boolean)
    .map((blok) => `<p>${blok.replace(/\n/g, "<br>")}</p>`)
    .join("");
}
