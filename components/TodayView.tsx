"use client";

import { useEffect, useRef, useState } from "react";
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
      const breedte = paneelRef.current?.offsetWidth ?? 300;
      sleep.set(Math.max(0, Math.min(breedte, afstand)));
    },
    onEnd: (_afstand, genoeg) => {
      const breedte = paneelRef.current?.offsetWidth ?? 300;
      if (genoeg || sleep.get() > breedte * 0.5) openZijbalk();
      else sluitZijbalk();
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

  return (
    <div ref={paginaRef} className={PAGINA_VAK}>
        {inbox.notice ? (
          <div className="glass-float fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-2xl px-4 py-2.5 text-[13px] text-[var(--ink)]">
            {inbox.notice}
          </div>
        ) : null}
      <GmailNotice />
      {settings.skin !== "dashboard" && <TodayHeader />}
      <div className="atelier-columns grid gap-0 lg:grid-cols-3 lg:gap-8">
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
        </div>
        {/* Desktop: de kolom rechts. Mobiel: diezelfde inhoud achter het lipje. */}
        {/* Geen `self-start`: de kolom rekt mee tot de hoogte van de rij, dus
            de lijn loopt door tot de langste van de twee kolommen — ook als
            links meer kaarten staan dan rechts inhoud. */}
        <div className="hidden lg:flex lg:flex-col lg:pl-8">
          {settings.skin === "dashboard" ? (
            <AtelierRail items={inbox.items} verwijderd={inbox.verwijderdeMails ?? []} />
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
      {/* Zelfde hoogte als de ronde "nieuwe mail"-knop rechts: de wikkel is
          even hoog en staat op dezelfde onderkant, zodat de knoppen in één lijn
          staan. */}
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
          className="glas-als-menubalk focus-ring flex items-center gap-0.5 rounded-full px-3.5 py-2 text-[13px] font-normal text-[var(--ink)] max-md:text-[12.5px]"
        >
          {/* Pijl naar linksonder met een kort stokje. */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="-translate-x-[3px] -translate-y-px"
          >
            <path d="M11.5 4.5 5.5 10.5" />
            <path d="M10.5 10.5H5.5V5.5" />
          </svg>
          {/* Pijl en woord staan 1 px hoger en 1 px naar links. */}
          <span className="-translate-x-[3px] -translate-y-px">Apart gezet</span>
          {/* Zoals de tellers op de focus-selector (PlattePillen): kaal getal
              in --faint, geen cirkel of vulling. */}
          <span
            aria-label={`${aantalBewaard} bewaard`}
            className="text-[12px] tabular-nums text-[var(--faint)]"
          >
            {aantalBewaard}
          </span>
        </button>
      </div>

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
            <button type="button" onClick={sluitApart} aria-label="Terug" className="atelier-paneel-terug">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18 9 12l6-6" />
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
        style={{ x: lipX, y: "-50%" }}
        className="fixed top-1/2 right-0 z-50 touch-pan-y lg:hidden"
      >
        {lipjeKnoppen(zijbalkOpen)}
      </motion.button>

      <div className="lg:hidden">
        {zijbalkOpen ? (
          <button
            type="button"
            aria-label="Sluiten"
            onClick={sluitZijbalk}
            // Het vlak waar het paneel over heen schuift wordt wazig; het paneel
            // zelf blijft scherp omdat het boven deze laag ligt.
            className="fixed inset-0 z-[35] !cursor-default bg-black/15 backdrop-blur-xs transition-opacity"
          />
        ) : null}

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
          style={{ x: paneelX, y: "-50%", pointerEvents: zijbalkOpen ? "auto" : "none" }}
          className={`zijvlak donker-paneel dark fixed top-1/2 right-0 z-40 flex max-h-[calc(100dvh-2.5rem)] w-[82.5vw] max-w-[339px] touch-pan-y flex-col rounded-l-[22px] ${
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
                <AtelierRail items={inbox.items} verwijderd={inbox.verwijderdeMails ?? []} />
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

function item_archivedToday(supplier: string, items: MailAssessment[], startOfToday: Date): boolean {
  return items.some(
    (item) =>
      item.archivedAt &&
      Date.parse(item.archivedAt) >= startOfToday.getTime() &&
      (item.shipment?.supplier ?? item.from ?? "").toLowerCase().includes(supplier.toLowerCase()),
  );
}

function ShipmentsPanel({
  items,
  leegVerbergen = false,
  openVanuitZijbalk,
}: {
  items: MailAssessment[];
  leegVerbergen?: boolean;
  /** De zijbalk intrekken voordat de sheet opengaat (zoals bij afspraken). */
  openVanuitZijbalk?: (actie: () => void) => void;
}) {
  const open = openVanuitZijbalk ?? ((actie: () => void) => actie());
  const byKey = new Map<string, { shipment: ShipmentInfo; receivedAt: string; key: string }>();
  // Every order update carries one status; together they form the trail.
  const trails = new Map<string, TrailStep[]>();
  for (const item of items) {
    if (!item.shipment) continue;
    // One trail per order: the agent's order key already spans carrier mails.
    const key =
      item.shipment.orderKey ||
      `${item.shipment.supplier.toLowerCase()}::${item.shipment.orderNumber.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing || Date.parse(item.receivedAt) > Date.parse(existing.receivedAt)) {
      byKey.set(key, { shipment: item.shipment, receivedAt: item.receivedAt, key });
    }
    const steps = trails.get(key) ?? [];
    steps.push({
      at: item.receivedAt,
      status: item.shipment.status,
      detail: item.shipment.location ?? item.shipment.carrier ?? undefined,
    });
    trails.set(key, steps);
  }
  for (const steps of trails.values()) {
    steps.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }
  // A delivered order is relevant until 05:00 the next morning; then the
  // dashboard day rolls over and it drops out of the panel.
  const startOfToday = startOfLogicalDay();

  // Payment confirmations sit in the same panel, grouped per supplier so a
  // second receipt shows as "Leverancier (2)".
  const payments = new Map<string, { supplier: string; count: number; receivedAt: string; amount?: number }>();
  // Betaalbevestigingen blijven een dag extra staan: een betaling die 's nachts
  // vóór 05:00 binnenkomt hoort bij de dag ervoor en zou anders meteen uit het
  // paneel vallen.
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  for (const item of items) {
    if (!item.payment) continue;
    if (Date.parse(item.receivedAt) < startOfPaymentWindow) continue;
    const key = item.payment.supplier.toLowerCase();
    const existing = payments.get(key);
    if (existing) {
      // Het bedrag telt op: meerdere betalingen aan dezelfde leverancier.
      existing.count += 1;
      existing.amount = Number(existing.amount ?? 0) + Number(item.payment.amount ?? 0);
      if (Date.parse(item.receivedAt) > Date.parse(existing.receivedAt)) existing.receivedAt = item.receivedAt;
    } else {
      payments.set(key, {
        supplier: item.payment.supplier,
        count: 1,
        receivedAt: item.receivedAt,
        amount: Number(item.payment.amount ?? 0),
      });
    }
  }
  // Iets dat gekocht is (licentie, abonnement, trial) hoort bij Bestellingen,
  // ook als er geen pakket bij komt kijken.
  // Eén regel per aankoop, niet per bevestiging: een payment provider stuurt
  // vaak meerdere ontvangstbewijzen voor hetzelfde bedrag. Dezelfde
  // transactiereferentie, of hetzelfde bedrag bij dezelfde winkel, is dezelfde
  // aankoop; het aantal komt achter de regel te staan.
  const purchaseGroups = new Map<
    string,
    { item: (typeof items)[number]; count: number; amount: number; receivedAt: string }
  >();
  for (const item of items) {
    // Een betaalbevestiging staat al bij "Betaald"; hier zou hij dubbel tellen.
    if (item.payment) continue;
    // Bestellingen horen bij de dag: ze verdwijnen pas bij de wissel om 05:00,
    // niet zodra de mail gearchiveerd wordt.
    if (Date.parse(item.receivedAt) < startOfToday.getTime()) continue;
    const p = item.purchase;
    if (!p) continue;
    const bedrag = Number(p.amount ?? 0);
    // Een gratis trial kost niets; dat mag hem niet uit de lijst halen.
    // Dezelfde aankoop herken je aan de transactiereferentie, anders aan
    // hetzelfde bedrag (of dezelfde einddatum) bij dezelfde winkel.
    const shop = (p.shop ?? item.from ?? "").toLowerCase().trim();
    const key = p.orderNumber
      ? `ref:${shop}:${p.orderNumber.toLowerCase()}`
      : `amt:${shop}:${bedrag > 0 ? bedrag : (p.endsAt ?? "geen")}`;
    const group = purchaseGroups.get(key);
    if (!group) {
      purchaseGroups.set(key, { item, count: 1, amount: bedrag, receivedAt: item.receivedAt });
    } else {
      group.count += 1;
      group.amount += bedrag;
      if (Date.parse(item.receivedAt) > Date.parse(group.receivedAt)) {
        group.item = item;
        group.receivedAt = item.receivedAt;
      }
    }
  }
  const purchaseEntries = [...purchaseGroups.values()]
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .slice(0, 6);

  const paymentEntries = [...payments.values()].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));

  // Alles wat nog niet bezorgd is blijft staan tot de bezorging binnenkomt:
  // een orderbevestiging mag niet na één dag verdwijnen omdat de volgende
  // statusmail nog moet komen. Alleen "Geleverd" valt terug op de dag zelf.
  const AFGELEVERD = new Set(["Geleverd"]);
  const shipments = [...byKey.values()]
    .filter((entry) => {
      const vandaag = Date.parse(entry.receivedAt) >= startOfToday.getTime();
      if (vandaag) return true;
      const archivedToday = item_archivedToday(entry.shipment.supplier, items, startOfToday);
      if (archivedToday) return true;
      // Nog niet bezorgd: blijft zichtbaar, ook zonder nieuwe statusmail.
      return !AFGELEVERD.has(entry.shipment.status);
    })
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));

  const [openBestelling, setOpenBestelling] = useState<{
    titel: string;
    ondertitel?: string;
    stappen: TrailStep[];
  } | null>(null);

  // Dezelfde stipkleuren als op de kaarten, zodat de zijbalk één taal spreekt.
  const statusColor = (status: string) =>
    status === "Geleverd"
      ? "var(--dot-green)"
      : status === "Onderweg"
        ? "var(--dot-blue)"
        : status === "Verzonden"
          ? "var(--dot-orange)"
          : "var(--muted)";

  const formatDate = (iso: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return iso;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString("nl-NL", {
      day: "numeric",
      month: "short",
    });
  };

  const leeg = shipments.length === 0 && paymentEntries.length === 0 && purchaseEntries.length === 0;
  if (leegVerbergen && leeg) return null;

  return (
    <section className="mt-6">
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Bestellingen</h2>
      {shipments.length === 0 && paymentEntries.length === 0 && purchaseEntries.length === 0 ? (
        <p className="mt-4 text-[14px] text-[var(--muted)]">Bestel maar</p>
      ) : (
      <ul className="bestellingen-lijst mt-4 space-y-4">
        {shipments.map((entry, index) => {
          const s = entry.shipment;
          return (
            <li key={`${s.supplier}-${s.orderNumber}-${index}`}>
              <button
                type="button"
                onClick={() =>
                  open(() =>
                    setOpenBestelling({
                      titel: s.supplier,
                      ondertitel: s.orderNumber ? `Order ${s.orderNumber}` : undefined,
                      stappen: trails.get(entry.key) ?? [],
                    }),
                  )
                }
                className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
              >
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: statusColor(s.status) }} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-[var(--ink)]">
                  {s.status}
                  {s.deliveredAt ? <span className="font-normal text-[var(--muted)]"> · {formatDate(s.deliveredAt)}</span> : null}
                </p>
                {s.location ? <p className="mt-0.5 text-[12px] text-[var(--blue)]">{s.location}</p> : null}
                <div className="mt-1 flex items-baseline justify-between gap-3">
                  <p className="truncate text-[13px] text-[var(--ink)]">{s.supplier}</p>
                  {s.carrier ? <p className="shrink-0 text-[12px] text-[var(--muted)]">{s.carrier}</p> : null}
                </div>
                {s.orderNumber ? <p className="truncate text-[12px] text-[var(--muted)]">Order {s.orderNumber}</p> : null}
              </div>
              </button>
            </li>
          );
        })}
        {purchaseEntries.map((entry) => {
          const item = entry.item;
          const p = item.purchase ?? { status: "unknown" as const };
          const label =
            p.status === "trial"
              ? `Proefperiode${p.endsAt ? ` t/m ${formatDate(p.endsAt)}` : ""}`
              : p.status === "paid" || p.status === "unknown"
                ? "Betaald"
                : p.status === "renewed"
                  ? "Verlengd"
                  : p.status === "refunded"
                    ? "Terugbetaald"
                    : p.status === "cancelled"
                      ? "Opgezegd"
                      : "Betaald";
          const kleur =
            p.status === "trial"
              ? "var(--dot-orange)"
              : p.status === "refunded" || p.status === "cancelled"
                ? "var(--muted)"
                : "var(--dot-green)";
          return (
            <li key={`aankoop-${item.conversationId}`}>
              <button
                type="button"
                onClick={() =>
                  open(() =>
                    setOpenBestelling({
                      titel: p.shop ?? item.from,
                      ondertitel: p.product && p.product !== p.shop ? p.product : undefined,
                      stappen: [{ at: item.receivedAt, status: label, detail: entry.amount > 0 ? `€ ${entry.amount.toFixed(2).replace(".", ",")}` : undefined }],
                    }),
                  )
                }
                className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
              >
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: kleur }} />
              <div className="min-w-0 flex-1">
                {/* Status, daaronder de leverancier, daaronder wat je kocht
                    (of het ordernummer als dat niet duidelijk is) met het
                    bedrag op diezelfde regel. */}
                <p className="text-[13px] font-semibold text-[var(--ink)]">
                  {label}
                  {entry.count > 1 ? <span className="font-normal text-[var(--muted)]"> · {entry.count}×</span> : null}
                </p>
                <p className="mt-0.5 truncate text-[13px] text-[var(--ink)]">{p.shop || item.from}</p>
                <div className="mt-0.5 flex items-baseline justify-between gap-3">
                  <p className="truncate text-[13px] text-[var(--muted)]">
                    {p.product || (p.orderNumber ? `Order ${p.orderNumber}` : "Onbekend")}
                  </p>
                  {entry.amount > 0 ? (
                    <p className="shrink-0 text-[12px] text-[var(--muted)]">
                      € {entry.amount.toFixed(2).replace(".", ",")}
                    </p>
                  ) : null}
                </div>
              </div>
              </button>
            </li>
          );
        })}
        {paymentEntries.map((entry, index) => (
          <li key={`betaald-${entry.supplier}-${index}`}>
            <button
              type="button"
              onClick={() =>
                open(() =>
                  setOpenBestelling({
                    titel: entry.supplier,
                    ondertitel: entry.amount != null ? `€ ${entry.amount.toFixed(2).replace(".", ",")}` : undefined,
                    stappen: [{ at: entry.receivedAt, status: "Betaald" }],
                  }),
                )
              }
              className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
            >
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--dot-green)" }} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[var(--ink)]">Betaald</p>
              <div className="mt-1 flex items-baseline justify-between gap-3">
                <p className="truncate text-[13px] text-[var(--ink)]">
                  {entry.supplier}
                </p>
                {entry.amount != null ? (
                  <p className="shrink-0 text-[12px] text-[var(--muted)]">€ {entry.amount.toFixed(2).replace(".", ",")}</p>
                ) : null}
              </div>
            </div>
            </button>
          </li>
        ))}
      </ul>
      )}
      {openBestelling ? (
        <BestellingDialog
          titel={openBestelling.titel}
          ondertitel={openBestelling.ondertitel}
          stappen={openBestelling.stappen}
          onClose={() => setOpenBestelling(null)}
        />
      ) : null}
    </section>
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

  for (const item of items) {
    if (item.source === "scan" && isToday(item.receivedAt)) gescand += 1;
    if (item.sentAt && isToday(item.sentAt)) beantwoord += 1;
    // Alleen bestellingen van vandaag: het moment van binnenkomen telt, niet
    // wanneer de app hem verwerkte. Een oude mail die vandaag gearchiveerd wordt
    // is geen bestelling van vandaag. Eén mail met zowel betaling als aankoop
    // blijft één bestelling.
    if ((item.purchase || item.payment) && isToday(item.receivedAt)) {
      bestellingen += 1;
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
