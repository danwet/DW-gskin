"use client";

import { isGskin2 } from "@/lib/settings";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "framer-motion";

import { AgendaPanel } from "./AgendaPanel";
import { startOfLogicalDay } from "@/lib/day-boundary";
import type { MailAssessment, ShipmentInfo } from "@/lib/agent/types";
import { useInbox, type InboxProgress } from "./AgentInbox";
import { useApp } from "./AppProvider";
import { useRandVeeg } from "@/lib/use-rand-veeg";
import { createPortal } from "react-dom";
import { useSluier } from "@/lib/use-sluier";
import { InboxGrid } from "./InboxGrid";
import { ArrowLeft, ArrowRight, Mail, Pin } from "lucide-react";
import { useVoorkeurenprofiel } from "./Voorkeurenprofiel";
import { KomendeActies } from "./KomendeActies";
import { GskinDocumentvel } from "./GskinDocumentvel";
import { GskinContext, GskinVooruitzicht, useVooruitzicht } from "./GskinVooruitzicht";
import {webKaartToegestaan} from "@/lib/gev/kaart-platform";
import { dagActies } from "@/lib/agent/dagbriefing";
import { komendeActies, tijdlijnHorizonDagen } from "@/lib/agent/komende-acties";
import { dedupeInvoices } from "@/lib/agent/factuur-samenvoegen";
import { geplandeIncassodatum } from "@/lib/agent/incasso";
import { setFocusTab } from "@/lib/focus-tab";
import { LegacyLoopsCard } from "./LegacyLoopsCard";
import { BestellingDialog, type TrailStep } from "./BestellingDialog";
import { TodayHeader } from "./TodayHeader";
import type { Task } from "@/lib/tasks/types";
import { AtelierRail } from "./AtelierRail";
import { ShipmentsPanel } from "./ShipmentsPanel";
import { SchermKop } from "./SchermKop";
import { PAGINA_VAK } from "@/lib/page-layout";

const GMAIL_NOTICES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  connected: { tone: "ok", text: "Gmail is gekoppeld. De eerste import start automatisch." },
  denied: { tone: "warn", text: "Je hebt geen toestemming gegeven voor Gmail. Koppel opnieuw om te proberen." },
  scope_rejected: {
    tone: "warn",
    text: "Gmail is niet gekoppeld: de alleen-lezen scope ontbreekt of er zijn ruimere Gmail-rechten verleend.",
  },
  no_refresh_token: { tone: "warn", text: "Google gaf geen langdurig token terug. Koppel opnieuw en sta offline toegang toe." },
  profile_error: { tone: "warn", text: "Het Gmail-adres kon niet worden opgehaald. Koppel opnieuw." },
  state_error: { tone: "warn", text: "De koppelpoging is verlopen. Koppel opnieuw." },
  exchange_error: { tone: "warn", text: "De koppeling met Google is mislukt. Probeer het opnieuw." },
  db_missing: {
    tone: "warn",
    text: "De Supabase-tabellen voor Gmail ontbreken nog. Voer supabase/migrate-gmail.sql uit in de Supabase SQL-editor en koppel daarna opnieuw.",
  },
  save_error: { tone: "warn", text: "De koppeling kon niet worden opgeslagen." },
  not_configured: { tone: "warn", text: "Google OAuth is niet geconfigureerd (AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET)." },
};

const geenTaken: Task[] = [];

function GmailNotice() {
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const yt=params.get("youtube");
    if(yt){
      setNotice(yt==="ok"?{tone:"ok",text:"YouTube gekoppeld. Kies je abonnementen via Instellingen → Account → YouTube."}:
        {tone:"warn",text:yt==="api"?"Controleer je YouTube-kanaal en de activering van YouTube Data API v3.":"YouTube is niet gekoppeld. Probeer het opnieuw via Account."});
      const url=new URL(window.location.href);
      url.searchParams.delete("youtube");
      window.history.replaceState({},"",url.toString());
      return;
    }
    const status = params.get("gmail");
    if (!status) return;
    const reason = params.get("reason");
    const entry = GMAIL_NOTICES[status];
    if (entry) {
      setNotice(
        status === "scope_rejected" && reason ? { tone: "warn", text: `Gmail is niet gekoppeld: ${reason}` } : entry,
      );
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("gmail");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
  }, []);

  if (!notice) return null;
  return (
    <div
      className={`mb-4 rounded-2xl px-4 py-3 text-[13px] ${
        notice.tone === "ok" ? "bg-[var(--blue-soft)] text-[var(--active-ink)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="leading-6">{notice.text}</p>
        <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-[12px] font-medium underline">
          Sluiten
        </button>
      </div>
      {notice.tone === "warn" ? (
        <a href="/api/gmail/connect" className="mt-2 inline-block text-[12px] font-semibold underline">
          Opnieuw koppelen
        </a>
      ) : null}
    </div>
  );
}

export function TodayView({ openId = null, kaartVerborgen = false }: { openId?: string | null; kaartVerborgen?: boolean }) {
  const { account, setSyncProgress, ready, settings, syncNonce, skinGewijzigd,desktop:native } = useApp();
  const gskin2 = isGskin2(settings.skin);
  const [desktop, zetDesktop] = useState(false);
  const [mailOpen, zetMailOpen] = useState(false);
  const [dashboardTaken, zetDashboardTaken] = useState<Task[] | null>(null);
  const envelop = useRef<HTMLButtonElement>(null);
  const mailPaneel = useRef<HTMLDivElement>(null);
  const contextTabs = useRef<HTMLDivElement>(null);
  const documentBestemming = useRef<HTMLDivElement>(null);
  const kolommenRef = useRef<HTMLDivElement>(null);
  const [linksIngeklapt, zetLinksIngeklapt] = useState(true);
  const [contextPeek, zetContextPeek] = useState(false);
  const [linksOvergang, zetLinksOvergang] = useState(false);
  const overgangTimer = useRef<number | null>(null);
  const peekOnderdruk = useRef(false);
  // Start each dashboard/account with the left panel folded. Explicit pin,
  // unpin and hover remain the existing session controls, never overwritten
  // by ordinary rerenders, theme changes or data refreshes.
  useEffect(() => {
    if (overgangTimer.current) window.clearTimeout(overgangTimer.current);
    overgangTimer.current = null;
    peekOnderdruk.current = false;
    zetLinksOvergang(false);
    zetContextPeek(false);
    zetLinksIngeklapt(true);
  }, [account?.email]);


  useEffect(() => {
    const breedte = window.matchMedia("(min-width: 1024px)");
    const meet = () => zetDesktop(breedte.matches);
    meet();
    breedte.addEventListener("change", meet);
    return () => breedte.removeEventListener("change", meet);
  }, []);

  useEffect(() => {
    if (openId && gskin2 && desktop && performance.getEntriesByType("navigation")[0]?.toJSON().type !== "reload") {
      zetMailOpen(true);
    }
  }, [openId, gskin2, desktop]);

  useEffect(() => {
    if (!gskin2 || !desktop || !mailOpen) return;
    if (mailPaneel.current) {
      const knop = mailPaneel.current.querySelector<HTMLButtonElement>('.atelier-desktop-vlak button[aria-pressed="true"]');
      (knop || mailPaneel.current).focus({ preventScroll: true });
    }
    const dialoogOpen = () => Array.from(
      document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [role="alertdialog"]'),
    ).some(dialoog => !dialoog.closest('[inert], [aria-hidden="true"], [data-state="closed"]') &&
      dialoog.getClientRects().length > 0 && getComputedStyle(dialoog).visibility === "visible");
    const sluit = () => {
      zetMailOpen(false);
      if (mailPaneel.current?.contains(document.activeElement) || document.activeElement === document.body) {
        envelop.current?.focus({ preventScroll: true });
      }
    };
    const ontgrendel = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialoogOpen()) return;
      e.preventDefault();
      sluit();
      envelop.current?.focus({ preventScroll: true });
    };
    const klikBuiten = (e: MouseEvent) => {
      if (!(e.target instanceof Node) || mailPaneel.current?.contains(e.target) ||
          envelop.current?.contains(e.target) || dialoogOpen()) return;
      sluit();
    };
    document.addEventListener("click", klikBuiten, true);
    document.addEventListener("keydown", ontgrendel);
    return () => {
      document.removeEventListener("click", klikBuiten, true);
      document.removeEventListener("keydown", ontgrendel);
    };
  }, [gskin2, desktop, mailOpen]);

  const inbox = useInbox();
  const [klok, verzetKlok] = useState(Date.now);
  useEffect(() => {
    if (!gskin2 || !desktop) return;
    verzetKlok(Date.now());
    const timer = window.setInterval(() => verzetKlok(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [gskin2, desktop]);
  const { profiel } = useVoorkeurenprofiel(gskin2 && desktop, syncNonce);
  const punten = useMemo(() => gskin2 && desktop ? dagActies(inbox.items, klok, profiel) : [],
    [gskin2, desktop, inbox.items, klok, profiel]);
  // Zelfde telling als de Bewaren-lijst: alles wat een savedAt heeft.
  const [progress, setProgress] = useState<InboxProgress | null>(inbox.progress);

  useEffect(() => {
    setProgress(inbox.progress);
  }, [inbox.progress]);

  const syncing = progress?.phase === "importing" || (progress?.phase === "triaging" && (progress.pending ?? 0) > 0);
  const vooruitblikLaden = inbox.loading || dashboardTaken === null;
  const vooruitblikVerouderd = Boolean(progress?.lastError || syncing ||
    inbox.meta?.lastRunAt && Date.now() - Date.parse(inbox.meta.lastRunAt) > 86400000);
  const vooruitblikReden = !gskin2 || !desktop ? "Dashboardweergave niet actief" :
    inbox.error ? "Inbox onbereikbaar" : vooruitblikLaden ? "Inbox wordt geladen" :
    vooruitblikVerouderd ? "Inboxgegevens zijn verouderd" : !profiel ? "Interesseprofiel nog niet geladen" :
    skinGewijzigd ? "Weergave gewijzigd" : undefined;
  const { plan, dashboard } = useVooruitzicht(punten, vooruitblikReden, profiel, klok, settings.lokaleEngine,
    dashboardTaken ?? geenTaken, inbox.items, dashboardTaken !== null);
  const elders = useMemo(() => {
    if (!gskin2 || !desktop) return [];
    const klaargezet = new Set(plan?.secties.flatMap(sectie => sectie.ids));
    return [...punten.filter(({item}) => klaargezet.has(item.conversationId)).map(({item}) => item),
      ...komendeActies(inbox.items,new Date(klok), [], tijdlijnHorizonDagen).map(({item}) => item)];
  }, [gskin2, desktop, plan, punten, inbox.items, klok]);

  // Client-driven runner: repeats the resumable step until the import and the
  // triage are done, then reloads the cards. Every step is persisted in
  // Supabase, so closing the tab only pauses it.
  // Keep the loop alive across re-renders: only a phase change may stop it,
  // otherwise every progress update cancelled the runner halfway.
  const reloadRef = useRef(inbox.reload);
  useEffect(() => {
    reloadRef.current = inbox.reload;
  }, [inbox.reload]);

  useEffect(() => {
    if (!syncing) return;
    let cancelled = false;

    const run = async () => {
      while (!cancelled) {
        try {
          const response = await fetch("/api/gmail/import", { method: "POST" });
          const data = (await response.json().catch(() => null)) as { progress?: InboxProgress } | null;
          if (cancelled) return;
          if (data?.progress) {
            setProgress(data.progress);
            // The sidebar reads this from the app context; without it the bar
            // kept showing whatever the last inbox load reported.
            setSyncProgress(data.progress);
          }
          const phase = data?.progress?.phase;
          if (phase !== "importing" && phase !== "triaging") break;
          if (phase === "triaging" && (data?.progress?.pending ?? 0) === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 250));
        } catch {
          if (cancelled) return;
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
      if (!cancelled) void reloadRef.current();
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [syncing]);

  // Bewaren moves a mail out of Focus, and order mail the agent archived itself
  // leaves too (it stays available for the shipments panel). Een geplande
  // automatische incasso staat op de tijdlijn en onder Up to date; hij vraagt
  // geen actie meer en hoort daarom niet meer in Focus/Mag.
  const visibleItems = dedupeInvoices(inbox.items.filter((item) =>
    !item.archivedAt && !item.savedAt && !geplandeIncassodatum(item),
  ));

  const activeItems = visibleItems.filter(
    (item) =>
      (item.focusCorrectie === "moet" || item.focusCorrectie === "mag" ||
        (item.classification !== "info" && item.classification !== "unclassified")) &&
      item.handledByUser !== true,
  );
  const infoItems = visibleItems.filter(
    (item) => (!item.focusCorrectie && item.classification === "info") ||
      (item.focusCorrectie === "hoeft_niet" && ["info", "unclassified"].includes(item.classification)) ||
      (item.source === "scan" && item.handledByUser === true),
  );
  // A paid invoice that still has to be declared keeps its card, even though the
  // mail itself is already archived.
  // Alles wat op declareren staat hoort in dat tabblad, ook als de factuur-
  // gegevens (nog) niet compleet zijn. Anders kan een kaart stil verdwijnen.
  // Mobiel: de rechterkolom zit achter een zwart lipje aan de rand. De stand
  // van het paneel is één motion value, zodat het lipje en het paneel samen
  // met de vinger meebewegen in plaats van pas na het loslaten te springen.
  const [zijbalkOpen, setZijbalkOpen] = useState(false);
  const [agendaOvergang, zetAgendaOvergang] = useState<number | null>(null);
  useEffect(() => {
    if (agendaOvergang === null) return;
    return () => window.clearTimeout(agendaOvergang);
  }, [agendaOvergang]);
  // Het lipje, de sluier en het paneel hangen in een portal aan `body`; dat kan
  // pas na de eerste render aan de clientkant.
  const [portalKlaar, setPortalKlaar] = useState(false);
  const paginaRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const agendaLijnRef = useRef<HTMLSpanElement>(null);
  useEffect(() => setPortalKlaar(true), []);
  const sleep = useMotionValue(0);
  const paneelRef = useRef<HTMLElement | null>(null);
  const paneelX = useTransform(sleep, (waarde) => `calc(100% - ${waarde}px)`);
  // Eén lipje voor beide standen: het schuift mee met het paneel en klapt op
  // zijn plek om, in plaats van te verdwijnen en ergens anders terug te komen.
  const lipX = useTransform(sleep, (waarde) => -waarde);
  /** Schaduw van het paneel pas zodra het paneel echt in beeld komt. */
  const schaduwOpacity = useTransform(sleep, [0, 30], [0, 1]);
  /** De sluier (donker + blur) loopt mee met hoe ver het paneel open staat. */
  const sluierOpacity = useTransform(sleep, (waarde) => {
    const breedte = paneelRef.current?.offsetWidth ?? 300;
    return Math.max(0, Math.min(1, waarde / breedte));
  });

  /**
   * Op mobiel moet de zijbalk eerst dichtglijden voordat een agendascherm opent;
   * anders schuift dat scherm open achter een paneel dat nog in beeld is.
   */

  // Hou de sluier ook vast terwijl het paneel plaatsmaakt voor de agenda.
  // Let op: dit attribuut heet bewust niet `data-zijbalk`; dat gebruiken de
  // lipje en het paneel zelf, en de focus-veeg slaat alles met dat attribuut
  // over. Op de html zou daardoor elke veeg worden genegeerd.
  useSluier(zijbalkOpen || agendaOvergang !== null ? "paneel" : null);

  // Veeg vanaf de rechterrand: het paneel volgt de vinger, net als het lipje.
  useRandVeeg("rechts", {
    onStart: () => {
      void animate(sleep, sleep.get(), { duration: 0 });
    },
    onMove: (afstand) => {
      sleepGesleept.current = true;
      const breedte = paneelRef.current?.offsetWidth ?? 300;
      sleep.set(Math.max(0, Math.min(breedte, afstand)));
    },
    onEnd: (_afstand, genoeg) => {
      const breedte = paneelRef.current?.offsetWidth ?? 300;
      if (genoeg || sleep.get() > breedte * 0.5) openZijbalk();
      else sluitZijbalk();
      // De klik na de veeg mag het paneel niet meteen weer sluiten.
      window.setTimeout(() => {
        sleepGesleept.current = false;
      }, 320);
    },
  });

  const openVanuitZijbalk = (actie: () => void) => {
    if (!zijbalkOpen) {
      actie();
      return;
    }
    sluitZijbalk();
    zetAgendaOvergang(window.setTimeout(() => {
      actie();
      zetAgendaOvergang(null);
    }, 380));
  };

  const openZijbalk = () => {
    const breedte = paneelRef.current?.offsetWidth ?? 300;
    setZijbalkOpen(true);
    void animate(sleep, breedte, { type: "spring", stiffness: 420, damping: 38, mass: 0.9 });
  };
  const sluitZijbalk = () => {
    setZijbalkOpen(false);
    void animate(sleep, 0, { type: "spring", stiffness: 420, damping: 38, mass: 0.9 });
  };
  const declareItems = inbox.items.filter((item) => item.declaration === "pending");
  const missedItems = visibleItems.filter((item) => item.classification === "unclassified");

  // Op mobiel tonen Bestellingen en Weggewerkt alleen iets als er iets te
  // melden is; op desktop houden ze hun rustige "nog niets"-regel.
  const zijbalk = (mobiel = false) => (
    <>
      <AgendaPanel voorOpenen={openVanuitZijbalk} />
      {/* Bestellingen: ook op desktop het hele blok weglaten als er niets
          onderweg is, in plaats van een lege sectie met "Bestel maar". */}
      <ShipmentsPanel items={inbox.items} verwijderd={inbox.verwijderdeMails} leegVerbergen openVanuitZijbalk={openVanuitZijbalk} />
      <DaySummary
        items={inbox.items}
        verwijderd={inbox.verwijderdeMails ?? []}
        dailyChanges={inbox.meta?.dailyChanges}
        dailyAnswered={inbox.meta?.dailyAnswered}
        leegVerbergen={mobiel}
      />
    </>
  );

  /**
   * Slepen met window-luisteraars in plaats van pointer capture. Safari op iOS
   * breekt die capture halverwege af; dan stopte het lipje met volgen en klapte
   * het paneel alsnog open door de klik die daarna kwam.
   */
  const sleepSleep = useRef<{ startX: number; startY: number; basis: number; actief: boolean } | null>(null);
  // Na een echte sleep volgt er nog een klik; die mag het paneel niet meteen
  // weer openen of sluiten.
  const sleepGesleept = useRef(false);
  const sleepOpruimen = useRef<(() => void) | null>(null);

  const beweegSleep = (event: { clientX: number; clientY: number }) => {
    const stand = sleepSleep.current;
    if (!stand?.actief) return;
    const dx = event.clientX - stand.startX;
    const dy = event.clientY - stand.startY;
    // Verticaal scrollen wint: dan laten we het paneel met rust.
    if (Math.abs(dy) > Math.abs(dx) * 1.2) {
      stand.actief = false;
      sleepGesleept.current = true;
      return;
    }
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) sleepGesleept.current = true;
    const breedte = paneelRef.current?.offsetWidth ?? 300;
    // Nooit verder dan het paneel breed is, anders laat het lipje los.
    sleep.set(Math.max(0, Math.min(breedte, stand.basis - dx)));
  };

  const eindSleep = (geannuleerd: boolean) => {
    const stand = sleepSleep.current;
    sleepSleep.current = null;
    sleepOpruimen.current?.();
    if (!stand?.actief) return;
    // Afgebroken door de browser? Dan geen beslissing nemen: het paneel blijft
    // staan waar de vinger het liet, en de klik erna doet niets.
    if (geannuleerd) {
      sleepGesleept.current = true;
      return;
    }
    // Niet bewogen? Dan is het een tik; die handelt de klik af.
    if (!sleepGesleept.current) return;
    // De klik die op de sleep volgt mag geen knop indrukken.
    window.setTimeout(() => {
      sleepGesleept.current = false;
    }, 320);
    const breedte = paneelRef.current?.offsetWidth ?? 300;
    const stand0 = sleep.get();
    // Zeventig pixel is genoeg om te wisselen; minder veert terug.
    if (stand.basis > breedte / 2) {
      if (breedte - stand0 > 70) sluitZijbalk();
      else openZijbalk();
    } else if (stand0 > 70) {
      openZijbalk();
    } else {
      sluitZijbalk();
    }
  };

  const beginSleep = (event: React.PointerEvent) => {
    const doel = event.target as Element | null;
    // Ligt er een sheet bovenop? Dan is die leidend en doen lipje en paneel
    // niet mee met slepen.
    if (document.querySelector('[data-slot="dialog-content"]')) return;
    // Het hele paneel is sleepbaar, ook vanaf een kaart of agendaregel. Alleen
    // tekstvelden laten we met rust, anders kun je daar niet meer selecteren.
    if (doel?.closest?.("input, textarea, select, [contenteditable]")) return;

    // Een lopende veer stilleggen, anders vecht hij met de vinger.
    void animate(sleep, sleep.get(), { duration: 0 });
    sleepSleep.current = { startX: event.clientX, startY: event.clientY, basis: sleep.get(), actief: true };
    sleepGesleept.current = false;

    const beweeg = (native: PointerEvent) => beweegSleep(native);
    const stop = () => eindSleep(false);
    const afbreken = () => eindSleep(true);
    window.addEventListener("pointermove", beweeg, { passive: true });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", afbreken);
    sleepOpruimen.current = () => {
      window.removeEventListener("pointermove", beweeg);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", afbreken);
      sleepOpruimen.current = null;
    };
  };

  // Desktop-rechterkolom uitlijnen op de paginakop: de basislijn van
  // "Op de agenda" op de basislijn van de paginatitel. Gemeten aan de echte
  // font-metriek, dus het schaalt mee als de titel groter wordt.
  useEffect(() => {
    const wrap = railRef.current;
    if (!wrap) return;
    const dashboard = gskin2 ? wrap.closest<HTMLElement>(".gskin2-dashboard") : null;
    const watermerk = dashboard?.querySelector<HTMLElement>(".gskin2-watermerk");
    // Y-positie van de basislijn van een element (via de font-metriek).
    const basislijn = (el: Element): number | null => {
      const cs = getComputedStyle(el);
      const fontSize = parseFloat(cs.fontSize);
      const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.15;
      const padTop = parseFloat(cs.paddingTop) || 0;
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) return null;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = ctx.measureText("Ag");
      const ascent =
        m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent ?? fontSize * 0.9;
      const zoom = dashboard ? el.currentCSSZoom || 1 : 1;
      return el.getBoundingClientRect().top + (padTop + (lineHeight - fontSize) / 2 + ascent) * zoom;
    };
    const verbindLijnen = () => {
      const lijn = agendaLijnRef.current;
      const kolommen = lijn?.closest<HTMLElement>(".atelier-columns");
      const tabs = gskin2 ? contextTabs.current?.querySelector(".gskin2-context-tabs")
        : paginaRef.current?.querySelector(".atelier-desktop-vlak .atelier-focustabs");
      const doel = wrap.querySelector<HTMLElement>("[data-agenda-vandaag] .atelier-dag-rijen")
        ?? wrap.querySelector<HTMLElement>(".atelier-rail .atelier-dag-rijen");
      if (!lijn || !kolommen) return;
      if (!tabs || !wrap.getBoundingClientRect().width) {
        lijn.hidden = true;
        return;
      }

      const vlak = kolommen.getBoundingClientRect();
      const zoom = kolommen.currentCSSZoom || vlak.width / kolommen.offsetWidth || 1;
      const tabRand = tabs.getBoundingClientRect();
      // Als de linkerkolom is weggeklapt, schuift de tabsrij links buiten beeld;
      // de lijn moet dan gewoon vanaf de linkerkant van de kolommen beginnen.
      const links = Math.max(0, (tabRand.left - vlak.left) / zoom);
      const randDikte = parseFloat(getComputedStyle(tabs).borderBottomWidth);
      const boven = (tabRand.bottom - vlak.top) / zoom - randDikte;
      if (dashboard && watermerk) {
        const watermerkKader = watermerk.getBoundingClientRect();
        const watermerkZoom = watermerk.currentCSSZoom || 1;
        const ondergrens = (tabRand.bottom - randDikte * zoom - watermerkKader.top) / watermerkZoom;
        dashboard.style.setProperty("--gskin2-watermerk-ondergrens", `${ondergrens}px`);
      }
      wrap.querySelectorAll<HTMLElement>(".atelier-dag-rijen[data-agenda-aansluiting]").forEach((rijen) => {
        rijen.removeAttribute("data-agenda-aansluiting");
        rijen.style.removeProperty("--lijn-aansluiting");
      });
      let rechts = ((gskin2 ? mailPaneel.current?.parentElement?.getBoundingClientRect().right ?? tabRand.right : tabRand.right) - vlak.left) / zoom;
      if (doel) {
        const tijdlijn = doel.getBoundingClientRect();
        const stijl = getComputedStyle(doel, "::before");
        rechts = (tijdlijn.left - vlak.left) / zoom + parseFloat(stijl.left) + parseFloat(stijl.width);
        const aansluiting = boven - (tijdlijn.top - vlak.top) / zoom;
        doel.style.setProperty("--lijn-aansluiting", `${aansluiting}px`);
        doel.setAttribute("data-agenda-aansluiting", "");
      }
      lijn.style.left = `${links}px`;
      lijn.style.top = gskin2 ? "" : `${boven}px`;
      lijn.style.width = `${Math.max(0, rechts - links)}px`;
      lijn.hidden = false;
      // De kaart eindigt precies bij het hoekpunt van de bestaande bovenlijn.
      const kaartbord = gskin2 ? dashboard?.querySelector<HTMLElement>(".gskin2-vooruitzicht") : null;
      if (kaartbord) {
        const bord = kaartbord.getBoundingClientRect();
        const schaal = kaartbord.currentCSSZoom || 1;
        const rand = `${(bord.right - lijn.getBoundingClientRect().right)/schaal}px`;
        if (kaartbord.style.getPropertyValue("--kaart-rechts") !== rand)
          kaartbord.style.setProperty("--kaart-rechts", rand);
      }
    };
    const meet = () => {
      if (wrap.getBoundingClientRect().width === 0) {
        verbindLijnen();
        return;
      }
      const titel = document.querySelector<HTMLElement>(".atelier-hero h1");
      if (!titel) return;
      // Basislijn van "Op de agenda" gelijk aan de basislijn van de titel.
      wrap.style.marginTop = "0px";
      const kop = wrap.querySelector(".atelier-rail h2");
      const titelBasis = titel.querySelector("[data-gskin2-grondlijn]")?.getBoundingClientRect().top ?? basislijn(titel);
      const kopBasis = kop ? kop.querySelector("[data-gskin2-grondlijn]")?.getBoundingClientRect().top ?? basislijn(kop) : null;
      if (titelBasis != null && kopBasis != null) {
        const zoom = dashboard ? wrap.currentCSSZoom || 1 : 1;
        wrap.style.marginTop = `${(titelBasis - kopBasis) / zoom}px`;
      }
      const acties = dashboard && wrap.querySelector<HTMLElement>("[data-gskin2-rail-actions]");
      const bel = dashboard?.querySelector(".atelier-hero [data-topbar-rij] [data-meldingenknop]");
      if (acties?.offsetHeight && bel) {
        const rij = acties.getBoundingClientRect();
        const meldingen = bel.getBoundingClientRect();
        const zoom = acties.currentCSSZoom || rij.height / acties.offsetHeight || 1;
        const verschil = meldingen.top + meldingen.height / 2 - (rij.top + rij.height / 2);
        acties.style.setProperty("--gskin2-rail-acties-verschuiving", `${verschil / zoom}px`);
      }
      // "Vandaag" volgt de focus-labels; dezelfde 10px extra ruimte als de
      // tabrij onder "Focus studio", zodat de tussenruimte gelijk blijft.
      const events = wrap.querySelector(".atelier-events") as HTMLElement | null;
      const dag = wrap.querySelector(".atelier-day h3");
      const tabKnop = gskin2 ? contextTabs.current?.querySelector("button") : document.querySelector(".atelier-desktop-vlak .atelier-focustabs button");
      if (events && dag && tabKnop) {
        events.style.marginTop = "0px";
        const tabBasis = basislijn(tabKnop);
        const dagBasis = basislijn(dag);
        if (tabBasis != null && dagBasis != null) {
          const zoom = dashboard ? events.currentCSSZoom || 1 : 1;
          // Compenseer de 17px margin-top van de eerste .atelier-day: die
          // klapt anders samen met deze margin-top en dan valt de extra ruimte weg.
          events.style.marginTop = `${(tabBasis - dagBasis) / zoom + (gskin2 ? 17 : 0)}px`;
        }
      }
      if (gskin2) {
        // De rechterkolom loopt door tot de onderkant van het scherm en mag
        // achter de tijdlijn langs lopen. Met de extra onderruimte kan de
        // inhoud bij scrollen volledig boven de tijdlijn uitkomen.
        const kader = wrap.getBoundingClientRect();
        const zoom = wrap.currentCSSZoom || 1;
        const hoogte = `${Math.max(180, Math.round((window.innerHeight - kader.top) / zoom))}px`;
        if (wrap.style.height !== hoogte) wrap.style.height = hoogte;
        const tijdlijn = dashboard?.querySelector<HTMLElement>(".gskin2-vooruitzicht .komend");
        const tijdlijnTop = tijdlijn?.getBoundingClientRect().height
          ? tijdlijn.getBoundingClientRect().top
          : window.innerHeight;
        const ruimte = `${Math.max(0, Math.round(window.innerHeight - tijdlijnTop))}px`;
        if (wrap.style.getPropertyValue("--gskin2-rail-tijdlijnruimte") !== ruimte) {
          wrap.style.setProperty("--gskin2-rail-tijdlijnruimte", ruimte);
        }
        const lijn = dashboard?.querySelector<HTMLElement>(".gskin2-vooruitzicht .komend-as");
        const lijnTop = lijn ? lijn.getBoundingClientRect().top : window.innerHeight;
        const onderlijn = `${Math.max(0, Math.round(window.innerHeight - lijnTop))}px`;
        // Laat de kaart exact bij de bestaande onderste tijdlijn eindigen.
        const kaartbord = dashboard?.querySelector<HTMLElement>(".gskin2-vooruitzicht");
        if (kaartbord) {
          const bord = kaartbord.getBoundingClientRect();
          const schaal = kaartbord.currentCSSZoom || 1;
          const onder = `${Math.max(0, (bord.bottom - lijnTop)/schaal)}px`;
          if (kaartbord.style.getPropertyValue("--kaart-onder") !== onder)
            kaartbord.style.setProperty("--kaart-onder", onder);
        }
        if (wrap.style.getPropertyValue("--gskin2-rail-onderlijn") !== onderlijn) {
          wrap.style.setProperty("--gskin2-rail-onderlijn", onderlijn);
        }
      } else if (wrap.style.height) {
        wrap.style.height = "";
        wrap.style.removeProperty("--gskin2-rail-tijdlijnruimte");
        wrap.style.removeProperty("--gskin2-rail-onderlijn");
      }
      verbindLijnen();
    };
    meet();
    const kijker = new ResizeObserver(meet);
    kijker.observe(document.body);
    kijker.observe(wrap);
    const kop = dashboard?.querySelector(".atelier-hero");
    if (kop) kijker.observe(kop);
    const vooruitzicht = dashboard?.querySelector(".gskin2-vooruitzicht");
    const tijdlijn = vooruitzicht?.querySelector(".komend");
    if (vooruitzicht) kijker.observe(vooruitzicht);
    if (tijdlijn) kijker.observe(tijdlijn);
    const wijzigingen = new MutationObserver(meet);
    wijzigingen.observe(wrap, { childList: true, subtree: true });
    const tijdlijnWijziging = new MutationObserver(meet);
    if (vooruitzicht) tijdlijnWijziging.observe(vooruitzicht, { childList: true, subtree: true });
    window.addEventListener("resize", meet);
    const t1 = window.setTimeout(meet, 300);
    const t2 = window.setTimeout(meet, 1200);
    const t3 = window.setTimeout(meet, 2200);
    return () => {
      wijzigingen.disconnect();
      tijdlijnWijziging.disconnect();
      kijker.disconnect();
      wrap.style.removeProperty("height");
      wrap.style.removeProperty("--gskin2-rail-tijdlijnruimte");
      wrap.style.removeProperty("--gskin2-rail-onderlijn");
      window.removeEventListener("resize", meet);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      dashboard?.style.removeProperty("--gskin2-watermerk-ondergrens");
    };
  }, [settings.skin]);

  const lipjeKnoppen = (open: boolean) => (
    <svg width={34} height={122} viewBox="-2 -10 34 122" aria-hidden className={`lipje-vlak touch-pan-y${open ? " lipje-vlak-open" : ""}`}>
      {/* Altijd dezelfde vorm: ook als het paneel open is blijft dit lipje
          hetzelfde, alleen de punt wijst dan de andere kant op. De holle
          bochten vallen dan over het paneel heen, in dezelfde kleur. */}
      <path
        d="M0 9 A9 9 0 0 1 9 0 L22 0 Q32 -1 32 -8 L32 112 Q32 105 22 104 L9 104 A9 9 0 0 1 0 95 Z"
        fill="#202026"
      />
      <path
        d={open ? "M13 45l7 9-7 9" : "M19 45l-7 9 7 9"}
        fill="none"
        stroke="rgba(255,255,255,0.85)"
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  const focusInbox = (
    <>
      <InboxGrid
        items={activeItems}
        infoItems={infoItems}
        declareItems={declareItems}
        loading={inbox.loading}
        error={inbox.error}
        onToggleHandled={inbox.toggleHandled}
        onPaid={inbox.markPaid}
        onSnooze={inbox.snoozeItem}
        onDeclare={inbox.declareInvoice}
        onSave={inbox.saveItem}
        onReload={inbox.reload}
        onRemove={inbox.removeItem}
        onTerug={inbox.herstelItem}
        onUpdate={inbox.updateItem}
        onError={inbox.setNotice}
        onSeen={inbox.openNewItem}
        unreadIds={inbox.unreadIds}
        ongelezenIds={inbox.ongelezenIds}
        openId={openId}
      />

      <LegacyLoopsCard />
    </>
  );
  // Onder de desktopgrens heeft de focuslijst dezelfde flexketen als Atelier.
  const desktopDashboard = gskin2 && desktop;
  const memosBeschikbaar=desktopDashboard&&!!account?.email&&(native||webKaartToegestaan());

  // De linkerkolom schuift over de vaste kaart en post-its. Meet de breedte
  // alleen voor de smalle inbox en document-overlay, niet voor de kaart.
  useEffect(() => {
    if (!desktopDashboard) return;
    const kolommen = kolommenRef.current;
    const vak = contextTabs.current;
    if (!kolommen || !vak) return;
    const meet = () => {
      const zoom = kolommen.currentCSSZoom || 1;
      const breedte = vak.getBoundingClientRect().width / zoom;
      if (breedte > 0) kolommen.style.setProperty("--links-breedte", `${Math.round(breedte)}px`);
    };
    meet();
    const kijker = new ResizeObserver(meet);
    kijker.observe(vak);
    kijker.observe(kolommen);
    window.addEventListener("resize", meet);
    return () => {
      kijker.disconnect();
      window.removeEventListener("resize", meet);
      kolommen.style.removeProperty("--links-breedte");
    };
  }, [desktopDashboard, settings.skin]);

  const meetLinksBreedte = () => {
    const kolommen = kolommenRef.current;
    const vak = contextTabs.current;
    if (!kolommen || !vak) return;
    const zoom = kolommen.currentCSSZoom || 1;
    const breedte = vak.getBoundingClientRect().width / zoom;
    if (breedte > 0) kolommen.style.setProperty("--links-breedte", `${Math.round(breedte)}px`);
  };

  // Ingeklapte linkerkolom: zweven in de linkermarge schuift hem tijdelijk
  // terug zodat je een andere selectie kunt maken; van het paneel af glijden
  // klapt hem weer weg.
  useEffect(() => {
    if (!desktopDashboard || !linksIngeklapt) {
      zetContextPeek(false);
      return;
    }
    const kolommen = kolommenRef.current;
    const vak = contextTabs.current;
    if (!kolommen || !vak) return;
    const sluit = () => zetContextPeek(false);
    const beweeg = (event: PointerEvent) => {
      const r = kolommen.getBoundingClientRect();
      const breedte = vak.getBoundingClientRect().width || vak.offsetWidth;
      if (event.clientY < r.top || event.clientY > r.bottom) {
        zetContextPeek(false);
        return;
      }
      if (event.clientX <= r.left + 2) {
        if (!peekOnderdruk.current) zetContextPeek(true);
        return;
      }
      peekOnderdruk.current = false;
      if (event.clientX > r.left + breedte + 29) zetContextPeek(false);
    };
    window.addEventListener("pointermove", beweeg, { passive: true });
    document.documentElement.addEventListener("pointerleave", sluit);
    return () => {
      window.removeEventListener("pointermove", beweeg);
      document.documentElement.removeEventListener("pointerleave", sluit);
    };
  }, [desktopDashboard, linksIngeklapt]);

  useEffect(() => () => {
    if (overgangTimer.current) window.clearTimeout(overgangTimer.current);
  }, []);

  // Every explicit map activation uses the same sidebar state as the pin.
  // Prevent a pending hover or animation from immediately reopening it;
  // when the user deliberately hovers again normal access still works.
  const maakVrijVoorKaart = useCallback(() => {
    if (overgangTimer.current) window.clearTimeout(overgangTimer.current);
    overgangTimer.current = null;
    peekOnderdruk.current = true;
    zetLinksOvergang(false);
    zetContextPeek(false);
    zetLinksIngeklapt(true);
  }, []);

  const linksDicht = linksIngeklapt && !contextPeek;

  const pinKnop = (klasse: string) => (
    <button
      type="button"
      className={`gskin2-pin focus-ring ${klasse}`}
      aria-pressed={!linksIngeklapt}
      aria-label={linksIngeklapt ? "Linkerkolom terugzetten" : "Linkerkolom wegklappen"}
      title={linksIngeklapt ? "Linkerkolom terugzetten" : "Linkerkolom wegklappen"}
      onClick={() => {
        if (overgangTimer.current) {
          window.clearTimeout(overgangTimer.current);
          overgangTimer.current = null;
        }
        if (linksIngeklapt) {
          zetLinksOvergang(true);
          overgangTimer.current = window.setTimeout(() => {
            zetLinksOvergang(false);
            overgangTimer.current = null;
          }, 220);
        } else {
          zetLinksOvergang(false);
        }
        meetLinksBreedte();
        peekOnderdruk.current = !linksIngeklapt;
        zetLinksIngeklapt((huidig) => !huidig);
      }}
    >
      <motion.span
        className="gskin2-pin-icoon"
        initial={false}
        animate={{ rotate: linksIngeklapt ? 40 : 0 }}
        transition={{ type: "spring", stiffness: 620, damping: 24, mass: 0.55 }}
        style={{ display: "inline-flex" }}
      >
        <Pin size={17} strokeWidth={1.9} fill="currentColor" aria-hidden />
      </motion.span>
    </button>
  );

  return (
    <GskinDocumentvel bestemming={documentBestemming} actief={gskin2 && desktop && !mailOpen}>
    <div ref={paginaRef} className={PAGINA_VAK}>
        {inbox.notice ? (
          <div className="glass-float fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-2xl px-4 py-2.5 text-[13px] text-[var(--ink)]">
            {inbox.notice}
          </div>
        ) : null}
      <GmailNotice />
      {settings.skin === "cards" && <TodayHeader />}
      <div ref={kolommenRef} data-memo-archive={memosBeschikbaar?"true":undefined} data-links-weg={desktopDashboard && linksIngeklapt ? "true" : undefined}
        data-links-peek={contextPeek ? "true" : undefined}
        data-links-overgang={linksOvergang ? "true" : undefined}
        className={`atelier-columns relative grid gap-0 lg:grid-cols-3 lg:gap-8${gskin2 ? " gskin2-columns" : ""}`}>
        <div className="lg:col-span-2">
          {desktopDashboard && pinKnop("gskin2-pin--rust")}
          {desktopDashboard && <div ref={contextTabs} className="gskin2-context-vak"
            inert={linksDicht} aria-hidden={linksDicht || undefined}>
            {pinKnop("gskin2-pin--meeglijden")}
            <GskinContext gedimd={desktop && mailOpen} zichtbaar={!linksDicht&&!mailOpen} memosBeschikbaar={memosBeschikbaar} items={desktop ? inbox.items : []} elders={elders} declareItems={declareItems} klok={klok} />
          </div>}
          <div className={desktopDashboard ? "gskin2-midden space-y-6" : "w-full space-y-6"}>
            {desktopDashboard ? <>
              <div className="gskin2-midden-kop">
                <button ref={envelop} type="button" className="focus-ring" aria-expanded={mailOpen}
                  aria-controls="gskin2-inbox" aria-label={mailOpen ? "Inbox sluiten" : "Inbox openen"}
                  onClick={() => {
                    zetMailOpen(!mailOpen);
                  }}>
                  {!mailOpen && <ArrowLeft size={13} strokeWidth={1.7} aria-hidden="true" />}
                  <Mail size={18} strokeWidth={1.6} aria-hidden="true" />
                  {mailOpen && <ArrowRight size={13} strokeWidth={1.7} aria-hidden="true" />}
                </button>
              </div>
              {desktop && <div className="gskin2-vooruitzicht">
                <div ref={documentBestemming} className="gskin2-document-bestemming" aria-hidden="true" />
                <div className="gskin2-daginhoud" inert={mailOpen} aria-hidden={mailOpen || undefined}>
                <GskinVooruitzicht kaartVerborgen={kaartVerborgen}
                  punten={punten}
                  plan={plan}
                  dashboard={dashboard}
                  profiel={profiel}
                  loading={vooruitblikLaden}
                  error={inbox.error}
                  verouderd={vooruitblikVerouderd}
                  items={inbox.items}
                  klok={klok}
                  onKaartOpen={maakVrijVoorKaart}
                  mailOpen={mailOpen}
                />
                </div>
                <KomendeActies klok={klok} mailOpen={mailOpen}/>
              </div>}
              <div className="gskin2-inbox-venster">
                <div id="gskin2-inbox" ref={mailPaneel} className="gskin2-inbox" data-open={mailOpen}
                  role={desktop ? "region" : undefined} aria-label={desktop ? "Inbox" : undefined}
                  tabIndex={desktop ? -1 : undefined} inert={desktop && !mailOpen}>
                  {focusInbox}
                </div>
              </div>
            </> : focusInbox}
          </div>
          {settings.skin !== "cards" && (
            <span ref={agendaLijnRef} aria-hidden="true" hidden className="atelier-focus-agendalijn" />
          )}
        </div>
        {/* Desktop: de kolom rechts. Mobiel: diezelfde inhoud achter het lipje. */}
        {/* Geen `self-start`: de kolom rekt mee tot de hoogte van de rij, dus
            de lijn loopt door tot de langste van de twee kolommen — ook als
            links meer kaarten staan dan rechts inhoud. */}
        <div ref={railRef} className="gskin2-rail-kolom relative z-10 hidden lg:flex lg:flex-col lg:pl-8">
          {settings.skin !== "cards" ? (
            <AtelierRail gskin2Tools={gskin2} onTaken={gskin2 && desktop ? zetDashboardTaken : undefined} items={inbox.items} verwijderd={inbox.verwijderdeMails ?? []} dailyChanges={inbox.meta?.dailyChanges} dailyAnswered={inbox.meta?.dailyAnswered} />
          ) : (
            zijbalk(false)
          )}
        </div>
      </div>

      {/* Het lipje, de sluier en het paneel hangen in een portal aan `body`:
          binnen het scrollvlak van `main` tekende Safari ze niet boven de
          inhoud, waardoor kaarten en de selector niet meedimden. */}
      {portalKlaar
        ? createPortal(
            <>
      {/* Mobiel: een zwart lipje aan de rechterrand, zoals iOS een beeld-in-beeld
          laat staan. Tikken opent dezelfde kolom als op de desktop. */}
      <motion.button
        type="button"
        onClick={() => {
          if (sleepGesleept.current) {
            sleepGesleept.current = false;
            return;
          }
          if (sleep.get() < 4) openZijbalk();
          else if (zijbalkOpen) sluitZijbalk();
        }}
        aria-label={zijbalkOpen ? "Zijbalk sluiten" : "Open de zijbalk met agenda, bestellingen en de dag"}
        data-zijbalk="lipje"
        onPointerDown={beginSleep}
        // De verticale correctie zit in de motion-transform: een class met
        // -translate-y-1/2 wordt door framer-motion overschreven, waardoor het
        // lipje onder het midden hing.
        style={{ x: lipX, y: "-50%", top: "calc(50% + env(safe-area-inset-top) / 2)" }}
        className="fixed right-0 z-50 touch-pan-y lg:hidden"
      >
        {lipjeKnoppen(zijbalkOpen)}
      </motion.button>

      <div className="lg:hidden">
        {/* Altijd gemonteerd, zodat hij met de veeg meekleurt: opacity volgt
            de stand van het paneel; hij vangt pas klikken als hij open is. */}
        <motion.button
          type="button"
          aria-label="Sluiten"
          aria-hidden={!zijbalkOpen}
          tabIndex={zijbalkOpen ? 0 : -1}
          disabled={!zijbalkOpen}
          onClick={() => {
            // De klik die op een veeg volgt mag het paneel niet meteen sluiten.
            if (sleepGesleept.current) {
              sleepGesleept.current = false;
              return;
            }
            sluitZijbalk();
          }}
          // Het vlak waar het paneel over heen schuift wordt wazig; het paneel
          // zelf blijft scherp omdat het boven deze laag ligt.
          data-zijbalk="sluier"
          style={{ opacity: sluierOpacity, pointerEvents: zijbalkOpen ? "auto" : "none" }}
          className="fixed inset-0 z-[35] !cursor-default bg-black/15 backdrop-blur-xs"
        />

        {/* Pas tevoorschijn als de gegevens er zijn: anders schuift er een leeg
            paneel open. Het paneel is zo hoog als zijn inhoud, gecentreerd
            naast het lipje, met een maximum en eigen scroll. */}
        {ready ? (
        <motion.aside
          ref={paneelRef}
          role="dialog"
          aria-hidden={!zijbalkOpen}
          aria-label="Zijbalk"
          data-zijbalk="paneel"
          onPointerDown={beginSleep}
          onClickCapture={(event) => {
            if (!sleepGesleept.current) return;
            sleepGesleept.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          style={{ x: paneelX, y: "-50%", top: "calc(50% + env(safe-area-inset-top) / 2)", pointerEvents: zijbalkOpen ? "auto" : "none" }}
          className={`zijvlak donker-paneel dark fixed right-0 z-40 flex max-h-[calc(100dvh-2.5rem)] w-[82.5vw] max-w-[339px] touch-pan-y flex-col rounded-l-[22px] ${
            settings.skin !== "cards" ? "" : "[&_h2]:!mt-5 [&_h2]:!text-[19px] [&_h2:first-of-type]:!mt-0 [&_p]:!text-[14px] [&_p:first-child]:!text-[13px]"
          }`}
        >
          {/* De schaduw zit op een eigen laag die meeschuift met de stand van het
              paneel: ingeklapt valt hij weg, anders zag je een schaduwband langs
              de schermrand zonder dat er iets te zien was. */}
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-l-[22px]"
            style={{ opacity: schaduwOpacity, boxShadow: zijbalkOpen ? "none" : "-10px 0 30px -18px rgba(0,0,0,0.35)" }}
          />
          {/* Onder- en bovenmarge gelijk (pt-7/pb-7), zodat het laatste item
              evenveel lucht heeft als "Op de agenda" bovenaan. */}
          <div className="tekstzoom min-h-0 overflow-y-auto pt-7 pr-6 pb-7 pl-8">
            {settings.skin !== "cards" ? (
              <div className="atelier-rail-mobiel">
                <AtelierRail items={inbox.items} verwijderd={inbox.verwijderdeMails ?? []} dailyChanges={inbox.meta?.dailyChanges} dailyAnswered={inbox.meta?.dailyAnswered} />
              </div>
            ) : (
              zijbalk(true)
            )}
          </div>
        </motion.aside>
        ) : null}
      </div>
            </>,
            document.body,
          )
        : null}
    </div>
    </GskinDocumentvel>
  );
}

function DaySummary({
  items,
  verwijderd = [],
  dailyChanges,
  dailyAnswered,
  leegVerbergen = false,
}: {
  items: MailAssessment[];
  /** Mails die je vandaag zelf verwijderde: die tellen als afgehandeld. */
  verwijderd?: { at: string }[];
  dailyChanges?: { date: string; orderStatus: number; paymentStatus: number };
  dailyAnswered?: { date: string; count: number };
  /** Op mobiel het hele blok weglaten als er niets gebeurd is. */
  leegVerbergen?: boolean;
}) {
  // Counters only apply to today; yesterday's numbers must not linger.
  const today = startOfLogicalDay().toLocaleDateString("sv-SE");
  const orderChanges = dailyChanges?.date === today ? dailyChanges.orderStatus : 0;
  const paymentChanges = dailyChanges?.date === today ? dailyChanges.paymentStatus : 0;

  const startOfToday = startOfLogicalDay();
  const isToday = (iso?: string) => Boolean(iso) && new Date(iso!).getTime() >= startOfToday.getTime();

  let beantwoord = 0;
  let betaald = 0;
  let afgehandeld = 0;
  let gescand = 0;
  let bestellingen = 0;
  let verwijderdVandaag = verwijderd.filter((regel) => isToday(regel.at)).length;
  // Zelfde venster als de Bestellingen-lijst: betalingen kijken een dag extra terug.
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;

  for (const item of items) {
    if (item.source === "scan" && isToday(item.receivedAt)) gescand += 1;
    if (item.sentAt && isToday(item.sentAt)) beantwoord += 1;
    // Alleen bestellingen van vandaag: het moment van binnenkomen telt, niet
    // wanneer de app hem verwerkte. Een oude mail die vandaag gearchiveerd wordt
    // is geen bestelling van vandaag. Eén mail met zowel betaling als aankoop
    // blijft één bestelling.
    if (item.purchase || item.payment) {
      const grens = item.payment ? startOfPaymentWindow : startOfToday.getTime();
      if (Date.parse(item.receivedAt) >= grens) bestellingen += 1;
    }
    if (item.handledByUser && isToday(item.handledAt ?? item.paidAt)) {
      // Betaald is een eigen feit (de Betaald-knop). Archiveren of afvinken
      // van een factuur is geen betaling.
      const echtBetaald =
        Boolean(item.paidAt && isToday(item.paidAt)) || item.invoice?.paymentStatus === "paid_confirmed";
      if (item.invoice && echtBetaald) {
        betaald += 1;
      } else {
        afgehandeld += 1;
      }
    }
  }

  // De betaald-teller komt uit de kaarten zelf (paidAt van vandaag). Een
  // opgeslagen teller bleek verouderd te kunnen raken doordat archiveren ook
  // als betaling werd geteld.
  if (dailyAnswered?.date === today) beantwoord = Math.max(beantwoord, dailyAnswered.count);

  const leeg =
    beantwoord === 0 &&
    betaald === 0 &&
    bestellingen === 0 &&
    afgehandeld === 0 &&
    verwijderdVandaag === 0 &&
    gescand === 0 &&
    orderChanges === 0 &&
    paymentChanges === 0;
  if (leegVerbergen && leeg) return null;

  return (
    <section className="mt-6">
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Weggewerkt</h2>
      {beantwoord === 0 &&
      betaald === 0 &&
      bestellingen === 0 &&
      afgehandeld === 0 &&
      verwijderdVandaag === 0 &&
      gescand === 0 &&
      orderChanges === 0 &&
      paymentChanges === 0 ? (
        <p className="mt-4 text-[14px] text-[var(--muted)]">Je hebt nog helemaal niks gedaan vandaag</p>
      ) : (
        <ul className="mt-4 space-y-2 text-[14px] leading-6 text-[var(--ink)]">
          {beantwoord > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-blue)" }} />
              <span>{beantwoord} {beantwoord === 1 ? "bericht beantwoord" : "berichten beantwoord"}</span>
            </li>
          ) : null}
          {bestellingen > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-green)" }} />
              <span>
                {bestellingen} {bestellingen === 1 ? "bestelling verwerkt" : "bestellingen verwerkt"}
              </span>
            </li>
          ) : null}
          {betaald > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-green)" }} />
              <span>{betaald} {betaald === 1 ? "factuur betaald" : "facturen betaald"}</span>
            </li>
          ) : null}
          {afgehandeld > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--muted)" }} />
              <span>{afgehandeld} {afgehandeld === 1 ? "bericht afgehandeld" : "berichten afgehandeld"}</span>
            </li>
          ) : null}
          {verwijderdVandaag > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-red)" }} />
              <span>
                {verwijderdVandaag} {verwijderdVandaag === 1 ? "bericht verwijderd" : "berichten verwijderd"}
              </span>
            </li>
          ) : null}
          {orderChanges > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-blue)" }} />
              <span>{orderChanges} orderstatus bijgewerkt</span>
            </li>
          ) : null}
          {paymentChanges > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-green)" }} />
              <span>{paymentChanges} betaalstatus bijgewerkt</span>
            </li>
          ) : null}
          {gescand > 0 ? (
            <li className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-green)" }} />
              <span>{gescand} {gescand === 1 ? "factuur gescand" : "facturen gescand"}</span>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
