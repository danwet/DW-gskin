"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { LegacyLoopsCard } from "./LegacyLoopsCard";
import { BestellingDialog, type TrailStep } from "./BestellingDialog";
import { SchuifPagina } from "./SchuifPagina";
import { TodayHeader } from "./TodayHeader";
import { BewaarLijst } from "./BewarenView";
import { AtelierRail } from "./AtelierRail";
import { ShipmentsPanel } from "./ShipmentsPanel";
import { SchermKop } from "./SchermKop";
import { useGeschiedenisLaag } from "@/lib/use-geschiedenis-laag";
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

function GmailNotice() {
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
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

/**
 * One card per invoice: a supplier that chases the same invoice in several
 * mails (reminder, final notice) must not fill the overview twice. The newest
 * message wins.
 */
/**
 * Dezelfde factuur in meerdere mails (origineel + herinnering): de nieuwste
 * mail wint, maar wat die mail niet noemt (zoals het IBAN voor de betaal-QR)
 * vullen we aan uit de andere mail over dezelfde factuur.
 */
function voegFactuurSamen(nieuw: MailAssessment, oud: MailAssessment): MailAssessment {
  if (!oud.invoice) return nieuw;
  const samen = { ...oud.invoice } as unknown as Record<string, unknown>;
  for (const [sleutel, waarde] of Object.entries(nieuw.invoice ?? {})) {
    if (waarde !== undefined && waarde !== null && waarde !== "") samen[sleutel] = waarde;
  }
  return { ...nieuw, invoice: samen as unknown as MailAssessment["invoice"] };
}

function dedupeInvoices(items: MailAssessment[]): MailAssessment[] {
  const byInvoice = new Map<string, number>();
  const out: MailAssessment[] = [];

  for (const item of items) {
    const invoice = item.invoice;
    const key =
      invoice?.invoiceNumber && invoice?.supplier
        ? `${invoice.supplier.toLowerCase()}::${invoice.invoiceNumber.toLowerCase()}`
        : "";
    if (!key) {
      out.push(item);
      continue;
    }
    const existingIndex = byInvoice.get(key);
    if (existingIndex === undefined) {
      byInvoice.set(key, out.length);
      out.push(item);
      continue;
    }
    // Same invoice seen before: keep whichever message is newer, met de
    // ontbrekende factuurgegevens uit de andere mail erbij.
    const bestaand = out[existingIndex];
    const nieuwer = Date.parse(item.receivedAt) > Date.parse(bestaand.receivedAt) ? item : bestaand;
    const ouder = nieuwer === item ? bestaand : item;
    out[existingIndex] = voegFactuurSamen(nieuwer, ouder);
  }
  return out;
}

export function TodayView({ openId = null }: { openId?: string | null }) {
  const { setSyncProgress, ready, settings } = useApp();
  const inbox = useInbox();
  // Zelfde telling als de Bewaren-lijst: alles wat een savedAt heeft.
  const aantalBewaard = inbox.items.filter((item) => Boolean(item.savedAt)).length;
  const [progress, setProgress] = useState<InboxProgress | null>(inbox.progress);

  useEffect(() => {
    setProgress(inbox.progress);
  }, [inbox.progress]);

  const syncing = progress?.phase === "importing" || progress?.phase === "triaging";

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

  const nowMs = Date.now();
  // Bewaren moves a mail out of Focus, and order mail the agent archived itself
  // leaves too (it stays available for the shipments panel).
  const visibleItems = dedupeInvoices(inbox.items.filter((item) => !item.archivedAt && !item.savedAt));

  const activeItems = visibleItems.filter(
    (item) =>
      item.classification !== "info" &&
      item.classification !== "unclassified" &&
      item.handledByUser !== true,
  );
  const infoItems = visibleItems.filter(
    (item) => item.classification === "info" || (item.source === "scan" && item.handledByUser === true),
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
  const [apartOpen, setApartOpen] = useState(false);
  // De terug-veeg van iOS sluit dit paneel in plaats van de pagina te verlaten.
  const sluitApart = useGeschiedenisLaag(apartOpen, () => setApartOpen(false));
  // De knop "Apartgezet" moet op dezelfde linkermarge staan als de kaarten,
  // en die marge verschuift mee als het venster breder wordt. Daarom meten we
  // hem aan de titel van de pagina in plaats van een vaste px-waarde.
  const paginaRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const agendaLijnRef = useRef<HTMLSpanElement>(null);
  const [apartLinks, setApartLinks] = useState<number | null>(null);
  const zijbalkStand = settings.sidebarMode;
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
      <ShipmentsPanel items={inbox.items} leegVerbergen openVanuitZijbalk={openVanuitZijbalk} />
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

  useEffect(() => {
    const vak = paginaRef.current;
    if (!vak) return;
    const meet = () => {
      const titel = vak.querySelector("h1");
      setApartLinks(Math.round((titel ?? vak).getBoundingClientRect().left));
    };
    meet();
    window.addEventListener("resize", meet);
    // De zijbalk kan ook van stand wisselen (vast of zwevend) zonder dat het
    // venster verandert; dan schuift de inhoud en moet de knop mee. Een
    // ResizeObserver ziet die breedteverandering, de time-out vangt het moment
    // waarop de animatie klaar is.
    const kijker = new ResizeObserver(meet);
    kijker.observe(vak);
    const na = window.setTimeout(meet, 260);
    return () => {
      window.removeEventListener("resize", meet);
      kijker.disconnect();
      window.clearTimeout(na);
    };
  }, [zijbalkStand]);

  // Desktop-rechterkolom uitlijnen op de paginakop: de basislijn van
  // "Op de agenda" op de basislijn van de paginatitel. Gemeten aan de echte
  // font-metriek, dus het schaalt mee als de titel groter wordt.
  useEffect(() => {
    const wrap = railRef.current;
    if (!wrap) return;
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
      return el.getBoundingClientRect().top + padTop + (lineHeight - fontSize) / 2 + ascent;
    };
    const verbindLijnen = () => {
      const lijn = agendaLijnRef.current;
      const kolommen = lijn?.closest<HTMLElement>(".atelier-columns");
      const tabs = paginaRef.current?.querySelector(".atelier-desktop-vlak .atelier-focustabs");
      const vandaag = wrap.querySelector<HTMLElement>("[data-agenda-vandaag] .atelier-dag-rijen");
      if (!lijn || !kolommen) return;
      if (!tabs || !wrap.getBoundingClientRect().width) {
        lijn.hidden = true;
        return;
      }

      const vlak = kolommen.getBoundingClientRect();
      const zoom = kolommen.currentCSSZoom || vlak.width / kolommen.offsetWidth || 1;
      const tabRand = tabs.getBoundingClientRect();
      const links = (tabRand.left - vlak.left) / zoom;
      const boven = (tabRand.bottom - vlak.top) / zoom - parseFloat(getComputedStyle(tabs).borderBottomWidth);
      let rechts = (tabRand.right - vlak.left) / zoom;
      if (vandaag) {
        const tijdlijn = vandaag.getBoundingClientRect();
        const stijl = getComputedStyle(vandaag, "::before");
        rechts = (tijdlijn.left - vlak.left) / zoom + parseFloat(stijl.left) + parseFloat(stijl.width);
        vandaag.style.setProperty("--lijn-aansluiting", `${boven - (tijdlijn.top - vlak.top) / zoom}px`);
      }
      lijn.style.left = `${links}px`;
      lijn.style.top = `${boven}px`;
      lijn.style.width = `${Math.max(0, rechts - links)}px`;
      lijn.hidden = false;
    };
    const meet = () => {
      if (wrap.getBoundingClientRect().width === 0) {
        verbindLijnen();
        return;
      }
      const titel = document.querySelector(".atelier-hero h1");
      if (!titel) return;
      // Basislijn van "Op de agenda" gelijk aan de basislijn van de titel.
      wrap.style.marginTop = "0px";
      const kop = wrap.querySelector(".atelier-rail h2");
      const titelBasis = basislijn(titel);
      const kopBasis = kop ? basislijn(kop) : null;
      if (titelBasis != null && kopBasis != null) {
        wrap.style.marginTop = `${Math.round(titelBasis - kopBasis)}px`;
      }
      // "Vandaag" op dezelfde basislijn als de focus-labels.
      const events = wrap.querySelector(".atelier-events") as HTMLElement | null;
      const dag = wrap.querySelector(".atelier-day h3");
      const tabKnop = document.querySelector(".atelier-desktop-vlak .atelier-focustabs button");
      if (events && dag && tabKnop) {
        events.style.marginTop = "0px";
        const tabBasis = basislijn(tabKnop);
        const dagBasis = basislijn(dag);
        if (tabBasis != null && dagBasis != null) {
          events.style.marginTop = `${Math.round(tabBasis - dagBasis + 18)}px`;
        }
      }
      verbindLijnen();
    };
    meet();
    const kijker = new ResizeObserver(meet);
    kijker.observe(document.body);
    kijker.observe(wrap);
    const wijzigingen = new MutationObserver(meet);
    wijzigingen.observe(wrap, { childList: true, subtree: true });
    window.addEventListener("resize", meet);
    const t1 = window.setTimeout(meet, 300);
    const t2 = window.setTimeout(meet, 1200);
    const t3 = window.setTimeout(meet, 2200);
    return () => {
      wijzigingen.disconnect();
      kijker.disconnect();
      window.removeEventListener("resize", meet);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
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

  const apartKnop = (
      <div
        // De onderkant valt samen met die van de ronde "nieuwe mail"-knop. Die
        // knop is op mobiel 10% opgezoomd, waardoor ook zijn onderafstand 10%
        // groter wordt; hier trekken we dat gelijk.
        className={`apart-knop fixed left-6 z-30 flex h-16 items-end max-md:bottom-[calc(var(--fab-onder)*1.21-11px)] md:bottom-[var(--fab-onder)] md:h-14 ${settings.skin === "dashboard" ? "apart-knop-atelier" : ""}`}
        style={{ left: settings.skin === "dashboard" ? undefined : apartLinks ?? undefined }}
      >
        <button
          type="button"
          onClick={() => setApartOpen(true)}
          className="glas-als-menubalk focus-ring flex items-center gap-0.5 rounded-full px-3.5 py-2 text-[14px] font-normal text-[var(--ink)]"
        >
          <svg
            width="9"
            height="9"
            viewBox="4.9 3.9 7.2 7.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="mx-[5px] -translate-x-[3px] -translate-y-px"
          >
            <path d="M11.5 4.5 5.5 10.5" />
            <path d="M10.5 10.5H5.5V5.5" />
          </svg>
          <span className="-translate-x-[3px] -translate-y-px">Apart gezet</span>
          {/* Zoals de tellers op de focus-selector (PlattePillen): kaal getal
              in --faint, geen cirkel of vulling. */}
          <span
            aria-label={`${aantalBewaard} bewaard`}
            className="text-[12px] tabular-nums text-[var(--atelier-muted)]"
          >
            {aantalBewaard}
          </span>
        </button>
      </div>
  );

  return (
    <div ref={paginaRef} className={PAGINA_VAK}>
        {inbox.notice ? (
          <div className="glass-float fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-2xl px-4 py-2.5 text-[13px] text-[var(--ink)]">
            {inbox.notice}
          </div>
        ) : null}
      <GmailNotice />
      {settings.skin !== "dashboard" && <TodayHeader />}
      <div className="atelier-columns relative grid gap-0 lg:grid-cols-3 lg:gap-8">
        <div className="lg:col-span-2">
          <div className="w-full space-y-6">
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

          </div>
          {settings.skin === "dashboard" && (
            <span ref={agendaLijnRef} aria-hidden="true" hidden className="atelier-focus-agendalijn" />
          )}
        </div>
        {/* Desktop: de kolom rechts. Mobiel: diezelfde inhoud achter het lipje. */}
        {/* Geen `self-start`: de kolom rekt mee tot de hoogte van de rij, dus
            de lijn loopt door tot de langste van de twee kolommen — ook als
            links meer kaarten staan dan rechts inhoud. */}
        <div ref={railRef} className="relative z-10 hidden lg:flex lg:flex-col lg:pl-8">
          {settings.skin === "dashboard" ? (
            <AtelierRail items={inbox.items} verwijderd={inbox.verwijderdeMails ?? []} dailyChanges={inbox.meta?.dailyChanges} dailyAnswered={inbox.meta?.dailyAnswered} />
          ) : (
            zijbalk(false)
          )}
        </div>
      </div>

      {/* Apartgezet: een glazen knop links onderin die de lijst van rechts laat
          inschuiven. Zo staat de sectie niet meer in de navigatie. */}
      {/* Het lipje, de sluier en het paneel hangen in een portal aan `body`:
          binnen het scrollvlak van `main` tekende Safari ze niet boven de
          inhoud, waardoor kaarten en de selector niet meedimden. */}
      {portalKlaar
        ? createPortal(
            <>
      {settings.skin === "dashboard" && document.getElementById("atelier-apart-knop")
        ? createPortal(apartKnop, document.getElementById("atelier-apart-knop")!)
        : apartKnop}



      {/* Zelfde rechterpagina als de rest van de app: één kop, glas en fade. */}
      <SchuifPagina open={apartOpen} titel="Apart gezet" onSluit={sluitApart} laag="z-[55]" kant="links"
        kop={
          <div className="atelier-paneel-kop">
            <div className="atelier-hero">
              <img className="atelier-hero-lijnen" src="/atelier-lijnen.svg" alt="" aria-hidden="true" />
              <div>
                <time suppressHydrationWarning>
                  {new Date().toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Amsterdam" })}
                </time>
                <h1><em>Apart</em> gezet</h1>
              </div>
            </div>
            <button type="button" onClick={sluitApart} aria-label="Sluiten" className="atelier-paneel-terug btn-primary focus-ring">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 6l12 12" />
                <path d="M18 6L6 18" />
              </svg>
            </button>
          </div>
        }>
        <BewaarLijst openId={openId} />
      </SchuifPagina>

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
            settings.skin === "dashboard" ? "" : "[&_h2]:!mt-5 [&_h2]:!text-[19px] [&_h2:first-of-type]:!mt-0 [&_p]:!text-[14px] [&_p:first-child]:!text-[13px]"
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
            {settings.skin === "dashboard" ? (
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
