"use client";

import { isGskin2 } from "@/lib/settings";
import { useBredeInstellingen } from "@/lib/use-brede-instellingen";

import { ontgrendelGeluid } from "@/lib/geluid";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { startNieuweScan } from "@/lib/scan-nieuw";
import { startScanMet } from "@/lib/scan-start";
import { useSluier } from "@/lib/use-sluier";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp, type SyncProgressView } from "./AppProvider";
import { DraftDialog } from "./DraftDialog";
import { LoopPreview } from "./LoopPreview";
import { NewMailSheet } from "./NewMailSheet";
import { openGskinDocumentvel, sluitGskinDocumentvel } from "./GskinDocumentvel";
import { InstellingenView } from "./InstellingenView";
import { ScanView } from "./ScanView";
import { PaymentModal } from "./PaymentModal";
import { TopBar } from "./TopBar";
import { WeatherChip } from "./WeatherChip";
import { BrandMark } from "./BrandMark";
import { MobieleMenuBar } from "./MobieleMenuBar";
import { MobieleSam } from "./MobieleSam";
import { MobieleKaartRust } from "./MobieleKaartRust";
import { GearIcon, NavIcon, PanelIcon } from "./nav-iconen";
import { plaatsLijnenspel } from "@/lib/briefing-lijnen";
import { BriefingLijnenPlek } from "./GskinBriefingSpraak";
import { WebSamLijnen } from "./WebSamLijnen";
import { usePhonicLive } from "./PhonicLive";
import { usePhonicBillingBewaking } from "./PhonicBillingBewaking";
import { useHermesBewaking } from "./HermesBewaking";
import { useReisBewaking } from "./ReisBewaking";
import { VerifiedBadge } from "./VerifiedBadge";
import {useFocusNotitieWachter} from "./FocusNotities";
import {useNativeYoutubeBewaking} from "./NativeYoutubeBewaking";

// De agent heeft een eigen scherm en staat in het instellingenmenu, niet meer
// in de navigatie zelf.
const NAV = [
  { href: "/", label: "Focus", icon: "home" as const },
  { href: "/scan", label: "Document", icon: "scan" as const },
];

export function AppShell({ children, desktopInstellingen, desktopAchtergrondpad }: {
  children: React.ReactNode;
  desktopInstellingen?: React.ReactNode;
  desktopAchtergrondpad?: string;
}) {
  useHermesBewaking();
  useReisBewaking();
  usePhonicLive();
  usePhonicBillingBewaking();
  // Eerste gebruikersactie ontgrendelt audio, zodat een later meldingsgeluid
  // niet stil blijft.
  useEffect(() => {
    const ontgrendel = () => ontgrendelGeluid();
    window.addEventListener("pointerdown", ontgrendel, { once: true });
    window.addEventListener("keydown", ontgrendel, { once: true });
    return () => {
      window.removeEventListener("pointerdown", ontgrendel);
      window.removeEventListener("keydown", ontgrendel);
    };
  }, []);
  const route = usePathname();
  const pathname = desktopInstellingen ? desktopAchtergrondpad ?? route : route;
  const { account, settings, updateSettings, syncProgress, settingsReady, desktop } = useApp();
  useFocusNotitieWachter(account?.email,desktop);
  useNativeYoutubeBewaking(account?.email,desktop,route);
  const bredeInstellingen = useBredeInstellingen(desktop);
  const documentNaastWeer = isGskin2(settings.skin);
  const [briefingPlek, zetBriefingPlek] = useState<HTMLDivElement | null>(null);
  useEffect(()=>briefingPlek ? plaatsLijnenspel(briefingPlek) : undefined,[briefingPlek]);
  const [agendaKolom, zetAgendaKolom] = useState(false);
  const [gskin2RailActionsTarget, zetGskin2RailActionsTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const breedte = window.matchMedia("(min-width: 1024px)");
    const meet = () => zetAgendaKolom(breedte.matches);
    meet();
    breedte.addEventListener("change", meet);
    return () => breedte.removeEventListener("change", meet);
  }, []);
  const zonderBovenbalk = documentNaastWeer && agendaKolom;
  // The wide browser has its own dashboard map, but not the native
  // GskinVooruitzicht tree. Mount the web assistant at the header itself.
  const webSamAccount = !desktop && bredeInstellingen && documentNaastWeer && agendaKolom && pathname === "/" ? account?.email : undefined;
  const nativeLijnenInKop = desktop && settings.skin === "gskin2" && agendaKolom && pathname === "/";
  useEffect(() => {
    if (!documentNaastWeer || pathname !== "/" || !agendaKolom) {
      zetGskin2RailActionsTarget(null);
      return;
    }
    zetGskin2RailActionsTarget(document.querySelector<HTMLElement>("[data-gskin2-rail-actions]"));
  }, [documentNaastWeer, pathname, agendaKolom]);

  // Een geïnstalleerde iPhone-app kan een kortere layoutviewport rapporteren
  // dan het scherm. Gebruik de schermmaat alleen in een schermvullend venster.
  useEffect(() => {
    if (settings.skin === "cards" || pathname !== "/") return;
    const standalone = matchMedia("(display-mode: standalone)");
    const root = document.documentElement;
    const measure = () => {
      const fullWidth = Math.abs(screen.width - innerWidth) <= 1;
      const installed = standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const fullScreen = installed && fullWidth && innerWidth <= 767;
      root.toggleAttribute("data-focus-schermvullend", fullScreen);
      if (fullScreen) {
        root.style.setProperty("--focus-schermhoogte", screen.height + "px");
      } else {
        root.style.removeProperty("--focus-schermhoogte");
      }
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("pageshow", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("pageshow", measure);
      root.removeAttribute("data-focus-schermvullend");
      root.style.removeProperty("--focus-schermhoogte");
    };
  }, [pathname, settings.skin]);

  const pinned = settings.sidebarMode === "pinned";
  const [floatingOpen, setFloatingOpen] = useState(false);
  const [nieuweMail, setNieuweMail] = useState(false);
  // De vaste band bovenaan en de menubalk kunnen pas na de eerste render aan
  // `document.body` hangen.
  const [portalKlaar, setPortalKlaar] = useState(false);
  useEffect(() => setPortalKlaar(true), []);

  const asideRef = useRef<HTMLElement | null>(null);
  // De hero op /bewaren plakt; de opengeklapte kaart schuift er precies onder.
  const heroRef = useRef<HTMLDivElement | null>(null);
  const router = useRouter();
  /** Verborgen camera-invoer: op mobiel opent "Scannen" meteen de camera. */
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  const fullName = account?.name?.trim() ?? "";
  const accountLabel = fullName ? fullName.split(/\s+/)[0] : account?.email || "Account";
  const initial = accountLabel.trim().charAt(0).toUpperCase() || "?";

  const cancelTimers = useCallback(() => {
    if (openTimer.current) window.clearTimeout(openTimer.current);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);

  const openFloating = useCallback(() => {
    cancelTimers();
    setFloatingOpen(true);
  }, [cancelTimers]);

  const scheduleClose = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      // Een klik op een menu-item laat de knop focus houden; zonder dit bleef de
      // balk daardoor staan terwijl de muis al weg was.
      const actief = document.activeElement;
      if (actief instanceof HTMLElement && asideRef.current?.contains(actief)) actief.blur();
      setFloatingOpen(false);
    }, 250);
  }, []);

  // A quick swipe across the screen should not drag the sidebar open, so the
  // edge waits a moment and only opens if the pointer is still there.
  const pointerOnEdge = useRef(false);

  useEffect(() => {
    if (!settingsReady) return;
    // De hoogte van de vaste bovenbalk hebben alle atelier-pagina's nodig; de
    // hero meten we alleen waar hij vastgezet wordt (ref is dan gezet).
    const balk = document.querySelector<HTMLElement>("#app-inhoud.atelier > header");
    const hero = heroRef.current;
    if (!balk && !hero) return;
    const meet = () => {
      // De bovenbalk (Focus/Scannen) blijft staan; de hero plakt daar direct
      // onder, zodat de hele kop incl. de ruimte boven de datum vast blijft.
      if (balk) {
        document.documentElement.style.setProperty(
          "--atelier-topbalk",
          `${Math.round(balk.getBoundingClientRect().height - parseFloat(getComputedStyle(balk).paddingTop))}px`,
        );
      }
      if (hero) {
        document.documentElement.style.setProperty(
          "--kop-hoogte",
          `${Math.round(hero.getBoundingClientRect().height)}px`,
        );
      }
    };
    meet();
    const kijker = new ResizeObserver(meet);
    if (hero) kijker.observe(hero);
    if (balk) kijker.observe(balk);
    return () => {
      kijker.disconnect();
      document.documentElement.style.removeProperty("--kop-hoogte");
      document.documentElement.style.removeProperty("--atelier-topbalk");
    };
  }, [pathname, settingsReady, zonderBovenbalk]);
  /**
   * Op mobiel opent "Scannen" meteen de camera, net als in het oude ontwerp.
   * iOS staat dat alleen toe binnen de tik van de gebruiker zelf, dus de klik
   * op de link start de camera en navigeert pas daarna.
   */
  const openScan = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (typeof window === "undefined" || !window.matchMedia("(max-width: 767px)").matches) {
      startNieuweScan();
      return;
    }
    event.preventDefault();
    startNieuweScan();
    router.push("/scan");
    cameraRef.current?.click();
  };
  /**
   * Op het Gskin 2.0-dashboard opent Document hetzelfde vel op papier als mail en
   * afspraken: uploadvak → uitlezen → preview + invulvelden. Lukt dat niet (mobiel
   * of een andere pagina), dan valt het terug op de losse /scan-pagina.
   */
  const openScanAction = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (openGskinDocumentvel(event as unknown as React.MouseEvent<HTMLButtonElement>, {
      sleutel: "scan", titel: "Document", metKader: true,
      inhoud: <ScanView embedded onClose={() => sluitGskinDocumentvel()} />,
    })) {
      event.preventDefault();
      return;
    }
    openScan(event);
  };

  /** Mac en brede desktopbrowser openen een echte interne instellingenworkspace. Alleen het bestaande
   * mobiele gedrag behoudt de oorspronkelijke documentvelroute. */
  const openInstellingen = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (bredeInstellingen || pathname.startsWith("/instellingen")) return false;
    if (!openGskinDocumentvel(event as unknown as React.MouseEvent<HTMLButtonElement>, {
      sleutel: "instellingen",
      titel: "Instellingen",
      inhoud: <InstellingenView embedded />,
    })) return false;
    return true;
  };

  const edgeEnter = useCallback(() => {
    cancelTimers();
    pointerOnEdge.current = true;
    openTimer.current = window.setTimeout(() => {
      if (pointerOnEdge.current) setFloatingOpen(true);
    }, 300);
  }, [cancelTimers]);

  const edgeLeave = useCallback(() => {
    pointerOnEdge.current = false;
    cancelTimers();
  }, [cancelTimers]);

  // Escape: close an open menu first, then the floating panel, then the mobile drawer.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!pinned && floatingOpen) {
        setFloatingOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinned, floatingOpen]);

  // Close the theme picker on outside click.
  useEffect(() => () => cancelTimers(), [cancelTimers]);

  // De zwevende zijbalk blijft staan tot de muis eruit gaat.
  const closeOverlay = useCallback(() => undefined, []);

  const sidebar = (
    <SidebarContent
      pathname={pathname}
      desktop={desktop}
      accountLabel={accountLabel}
      email={account?.email}
      initial={initial}
      image={account?.image ?? null}
      settingsTheme={settings.theme}
      syncProgress={syncProgress}
      pinned={pinned}
      onTogglePinned={() => {
        const next = pinned ? "floating" : "pinned";
        updateSettings({ sidebarMode: next });
        if (next === "floating") setFloatingOpen(true);
      }}
      onNavigate={closeOverlay}
      onOpenInstellingen={openInstellingen}
    />
  );

  // Zolang we het gekozen uiterlijk nog niet kennen (SSR/eerste frame) tonen we
  // een neutraal vlak. Zo flitst het laadscherm van het andere ontwerp er niet
  // doorheen als je het dashboard-uiterlijk gebruikt.
  if (!settingsReady) {
    return <div id="app-inhoud" className="min-h-dvh w-full bg-[var(--bg)]" aria-busy="true" />;
  }
  // Geen dashboardkop, documentvel of dubbele navigatie op de Mac. Alle
  // account-, Hermes-, Phonic- en routehooks hierboven blijven gemonteerd.
  if (bredeInstellingen && !desktopInstellingen && pathname.startsWith("/instellingen")) {
    return <div id="app-inhoud" className="focus-settings-app">
      {children}
      <NewMailSheet open={nieuweMail} onClose={() => setNieuweMail(false)} />
      <DraftDialog /><LoopPreview /><PaymentModal />
    </div>;
  }
  const atelierTools = (
    <div className="atelier-tools">
      {zonderBovenbalk && pathname !== "/" && <Link href="/" title="Terug naar Focus" aria-label="Terug naar Focus"
        className="atelier-round glas-als-menubalk focus-ring">
        <NavIcon name="home" active size={16} />
      </Link>}
      {documentNaastWeer && pathname === "/" && !agendaKolom && <button type="button" onClick={(gebeurtenis) => {
          if (!openGskinDocumentvel(gebeurtenis, { sleutel: "nieuwe-mail", titel: "Nieuwe mail", metKader: true, inhoud: <NewMailSheet embedded open onClose={() => sluitGskinDocumentvel()} /> })) setNieuweMail(true);
        }}
        data-gskin-document-bron="" title="Nieuwe e-mail" aria-label="Nieuwe e-mail"
        className="atelier-round glas-als-menubalk focus-ring">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
        </svg>
      </button>}
      {documentNaastWeer && !(pathname === "/" && agendaKolom) && <Link href="/scan" onClick={openScanAction} data-gskin-document-bron="" title="Document" aria-label="Document"
        aria-current={pathname === "/scan" ? "page" : undefined}
        className="atelier-round glas-als-menubalk focus-ring aria-[current=page]:border-[var(--atelier-accent)]">
        <NavIcon name="scan" active={pathname === "/scan"} size={16} />
      </Link>}
      <TopBar atelier hideWeather={documentNaastWeer && pathname === "/"} />
      <Link href="/instellingen" aria-label="Account" className="atelier-account"
        data-gskin-document-bron=""
        onClick={(event) => { if (openInstellingen(event)) event.preventDefault(); }}>{account?.image ? <img src={account.image} alt="" /> : initial}</Link>
    </div>
  );
  // Compose + Document staan links in de agendarail (rechterkolom), op de
  // hoogte van de meldingenbel/avatar, links uitgelijnd met "Op de agenda".
  const gskin2RailActions = gskin2RailActionsTarget && documentNaastWeer && pathname === "/" ? createPortal(
    <div className="gskin2-rail-actions-buttons">
      <button type="button" onClick={(gebeurtenis) => {
          if (!openGskinDocumentvel(gebeurtenis, { sleutel: "nieuwe-mail", titel: "Nieuwe mail", metKader: true, inhoud: <NewMailSheet embedded open onClose={() => sluitGskinDocumentvel()} /> })) setNieuweMail(true);
        }} data-gskin-document-bron="" title="Nieuwe e-mail" aria-label="Nieuwe e-mail"
        className="atelier-round glas-als-menubalk focus-ring">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
        </svg>
      </button>
      <Link href="/scan" onClick={openScanAction} data-gskin-document-bron="" title="Document" aria-label="Document"
        className="atelier-round glas-als-menubalk focus-ring">
        <NavIcon name="scan" active={false} size={16} />
      </Link>
    </div>, gskin2RailActionsTarget,
  ) : null;
  const paginaMetInstellingen = (pagina: React.ReactNode) => <>
    {pagina}
    {desktopInstellingen && <div className="focus-settings-app">{desktopInstellingen}</div>}
  </>;
  if (settings.skin !== "cards") return paginaMetInstellingen(
    <div id="app-inhoud" inert={!!desktopInstellingen} style={desktopInstellingen ? { display: "none" } : undefined} className={`atelier${settings.skin === "minimal" ? " gskin-minimal" : ""}${documentNaastWeer && pathname === "/" ? " gskin2-dashboard" : ""}${zonderBovenbalk ? " gskin2-zonder-bovenbalk" : ""}`}>
      {!desktop&&pathname==="/"&&account?.email&&<MobieleKaartRust key={account.email}/>}
      {documentNaastWeer && pathname === "/" && <div className="gskin2-watermerk" aria-hidden="true" />}
      {!zonderBovenbalk && <header className={pathname === "/bewaren" || pathname === "/afgehandeld" || pathname === "/instellingen" || pathname === "/scan" ? "atelier-kop-plak" : undefined}><nav aria-label="Hoofdnavigatie">
        <Link className="atelier-brand" href="/" aria-label="DW Focus">
          <span className="atelier-brand-merk" aria-hidden="true" />
          <span className="atelier-brand-naam">GSKIN</span>
        </Link>
        <div className="atelier-chapters">{NAV.filter(link => !documentNaastWeer || link.href !== "/scan").map(link =>
          <Link key={link.href} aria-current={pathname === link.href ? "page" : undefined} href={link.href}
            onClick={link.href === "/scan" ? openScan : undefined}>{link.label}</Link>)}</div>
        {atelierTools}
      </nav></header>}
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
      <main>{(() => {
        const titels: Record<string, React.ReactNode> = {
          "/": <><em>Focus</em> studio.</>,
          "/scan": <><em>Document</em> verwerken.</>,
          "/bewaren": <><em>Apart</em> gezet</>,
          "/afgehandeld": <>Verwerkte <em>berichten.</em></>,
          // Instellingen heeft geen losse paginakop meer.
        };
        const titel = titels[pathname];
        return titel ? (
          <div
            ref={pathname === "/bewaren" || pathname === "/afgehandeld" || pathname === "/scan" ? heroRef : undefined}
            className={`atelier-hero${pathname === "/bewaren" || pathname === "/afgehandeld" || pathname === "/scan" ? " atelier-hero-plak" : ""}`}
          >{webSamAccount || nativeLijnenInKop ? <div ref={zetBriefingPlek} id="gskin-briefing-lijnen" className="atelier-hero-lijnen">{webSamAccount && <WebSamLijnen key={webSamAccount} account={webSamAccount} stemming="rust" />}</div> : <img className="atelier-hero-lijnen" src="/atelier-lijnen.svg" alt="" aria-hidden="true" />}<div className={documentNaastWeer && pathname === "/" ? "gskin2-hero-heading" : undefined}>{documentNaastWeer && pathname === "/" ? <div className="gskin2-hero-meta"><time suppressHydrationWarning>{new Date().toLocaleDateString("nl-NL",{weekday:"long",day:"numeric",month:"long",timeZone:"Europe/Amsterdam"})}</time><span className="gskin2-hero-weather"><WeatherChip atelier /></span></div> : <time suppressHydrationWarning>{new Date().toLocaleDateString("nl-NL",{weekday:"long",day:"numeric",month:"long",timeZone:"Europe/Amsterdam"})}</time>}<h1>{titel}{documentNaastWeer && pathname === "/" && <span data-gskin2-grondlijn aria-hidden="true" />}</h1></div>
          {zonderBovenbalk && atelierTools}</div>
        ) : zonderBovenbalk ? <div className="gskin2-pagina-tools">{atelierTools}</div> : null;
      })()}<BriefingLijnenPlek.Provider value={desktop ? briefingPlek : null}>{children}</BriefingLijnenPlek.Provider></main>
      {pathname === "/" && <div id="atelier-apart-knop" />}
      {/* Nieuwe mail: dezelfde zwevende glazen knop rechtsonder als in het
          oude ontwerp; alleen op het dashboard. */}
      {pathname === "/" && !documentNaastWeer ? (
        <button
          type="button"
          onClick={() => setNieuweMail(true)}
          aria-label="Nieuwe mail"
          className="glas-als-menubalk focus-ring !fixed z-30 grid h-[60px] w-[60px] place-items-center rounded-full lg:h-[69px] lg:w-[69px] mobiele-sam-compose"
          style={{
            right: "max(1.5rem, env(safe-area-inset-right))",
            bottom: "var(--focus-knop-onder, max(1.5rem, env(safe-area-inset-bottom)))",
          }}
        >
          {/* Nieuwe mail: een pen op een vel, geen plus. */}
          <svg className="atelier-compose-icoon lg:h-[25px] lg:w-[25px]" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
          </svg>
        </button>
      ) : null}
      <NewMailSheet open={nieuweMail} onClose={() => setNieuweMail(false)} />
      {gskin2RailActions}
      {!desktop&&pathname==="/"&&<MobieleSam owner={account?.email??""}/>}
      <DraftDialog /><LoopPreview /><PaymentModal />
    </div>
  );
  return paginaMetInstellingen(
    // Op mobiel is de pagina zelf niet scrollbaar: alleen `main` scrolt, en
    // alleen als de inhoud hoger is dan het scherm. Zo kan de kop niet
    // wegvegen op een scherm waar alles al past.
    <div id="app-inhoud" inert={!!desktopInstellingen} style={desktopInstellingen ? { display: "none" } : undefined} className="h-[100dvh] overflow-hidden md:flex md:h-screen">
      {!desktop&&pathname==="/"&&account?.email&&<MobieleKaartRust cards key={account.email}/>}
      {/* Pinned sidebar (desktop) */}
      {pinned ? (
        <aside
          className="glass-panel sticky top-0 z-30 hidden h-screen w-[224px] shrink-0 flex-col md:flex"
          style={{ borderRadius: 0 }}
        >
          <span className="glass-reflect" aria-hidden="true" />
          {sidebar}
        </aside>
      ) : null}

      {/* Floating sidebar (desktop) */}
      {!pinned ? (
        <>
          <div
            className="fixed top-0 left-0 z-40 hidden h-full w-[50px] md:block"
            aria-hidden="true"
            onMouseEnter={edgeEnter}
            onMouseLeave={edgeLeave}
          />
          <aside
            id="app-sidebar"
            ref={asideRef}
            inert={!floatingOpen}
            onMouseEnter={cancelTimers}
            onMouseLeave={scheduleClose}
            onFocus={cancelTimers}
            className={`glass-float fixed top-4 bottom-4 left-4 z-50 hidden w-[224px] flex-col transition-transform duration-[180ms] md:flex ${
              floatingOpen ? "translate-x-0" : "-translate-x-[120%]"
            }`}
          >
            <span className="glass-reflect" aria-hidden="true" />
            {sidebar}
          </aside>
        </>
      ) : null}

      {/* De band die de strook in de veilige marge schildert; hij hangt buiten
          het app-vlak zodat de dimfilter hem niet tweemaal raakt. */}
      {portalKlaar ? createPortal(<div className="veilige-bovenmarge" aria-hidden="true" />, document.body) : null}

      <main
        // `overscroll-none`: aan de boven- en onderkant stuitert de inhoud niet
        // door (iOS en macOS); voorheen kwam daar een elastische rand.
        className="h-full min-w-0 flex-1 overflow-y-auto overscroll-none md:min-h-0 md:overflow-y-auto"
        // Onderaan ruimte voor de menubalk en de home-indicator, zodat de
        // laatste kaart niet achter de balk verdwijnt.
        style={{ paddingBottom: "calc(var(--nav-ruimte) + env(safe-area-inset-bottom))" }}
      >
        {/* Ruimte die de oude bovenbalk innam, zodat elke pagina op dezelfde
            hoogte begint. De kop zelf zit in PageTitle. */}
        <div className="h-2 md:h-5" aria-hidden="true" />
        {children}
      </main>

      {/* Nieuwe mail: grote glazen knop rechtsonder. Alleen op het dashboard;
          op de andere schermen hoort er geen schrijfknop te staan. */}
      {pathname === "/" ? (
      <button
        type="button"
        onClick={() => setNieuweMail(true)}
        aria-label="Nieuwe mail"
        // btn-primary zet zelf `position: relative`; !fixed houdt de knop rechtsonder.
        // Onder het zijpaneel (z-40) en het lipje (z-50): als het paneel
        // uitgeklapt is, valt dat over deze knop heen.
        // Zelfde glas als de menubalk: tekst die eronderdoor scrolt blijft
        // heel licht zichtbaar.
        className="glas-als-menubalk focus-ring !fixed z-30 grid h-[60px] w-[60px] place-items-center rounded-full max-md:h-[52px] max-md:w-[52px] mobiele-sam-compose"
        // Op iOS valt de knop anders achter de home-indicator; de veilige marge
        // komt er dus bij, met een minimum van de gewone 24 px.
        style={{
          right: "max(1.5rem, env(safe-area-inset-right))",
          bottom: "var(--fab-onder)",
        }}
      >
        {/* Nieuwe mail: een pen op een vel, geen plus. */}
        <svg className="max-md:h-[26px] max-md:w-[26px]" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" />
        </svg>
      </button>
      ) : null}
      <MobieleMenuBar />
      {!desktop&&pathname==="/"&&<MobieleSam cards owner={account?.email??""}/>}
      <NewMailSheet open={nieuweMail} onClose={() => setNieuweMail(false)} />
      <DraftDialog />
      <LoopPreview />
      <PaymentModal />
    </div>
  );
}

function SidebarContent({
  pathname,
  desktop,
  accountLabel,
  email,
  initial,
  image,
  settingsTheme,
  syncProgress,
  pinned,
  onTogglePinned,
  onNavigate,
  onOpenInstellingen,
}: {
  pathname: string;
  desktop: boolean;
  accountLabel: string;
  email: string | undefined;
  initial: string;
  image: string | null;
  settingsTheme: string;
  syncProgress: SyncProgressView | null;
  pinned: boolean;
  onTogglePinned: () => void;
  onNavigate: () => void;
  onOpenInstellingen?: (event: React.MouseEvent<HTMLAnchorElement>) => boolean;
}) {
  // Two phases, two counters: fetching mail, then judging it. Showing the fetch
  // counter during triage made the bar look stuck.
  const triaging = syncProgress?.phase === "triaging" && (syncProgress.pending ?? 0) > 0;
  const syncingNow = syncProgress?.phase === "importing" || triaging;
  // During triage the useful total is what still needs judging plus what is
  // already done; threadsImported is 0 when nothing new arrived.
  const remaining = syncProgress?.pending ?? 0;
  // Tijdens het beoordelen is er geen betrouwbare noemer: het aantal dat al
  // beoordeeld is telt op over alle rondes. We tonen daarom wat er nog ligt.
  const total = triaging ? null : (syncProgress?.total ?? null);
  const shown = triaging ? remaining : (syncProgress?.imported ?? 0);
  const importTotal = syncingNow && total ? total : null;
  const percent = importTotal ? Math.min(100, Math.round(((total ?? 0) - shown) / (total ?? 1) * 100)) : 0;
  const progressLabel = triaging ? "Beoordelen" : "Indexeren";
  const progressUnit = triaging ? "te gaan" : "berichten";

  return (
    <div className="sidebar-enter relative z-10 flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pt-5 pb-5">
        <div className="flex justify-start px-1">
          <button
            type="button"
            onClick={onTogglePinned}
            aria-label={pinned ? "Zijbalk losmaken" : "Zijbalk vastzetten"}
            title={pinned ? "Zijbalk losmaken" : "Zijbalk vastzetten"}
            className="glass-chip focus-ring hidden h-7 w-7 place-items-center rounded-full text-[var(--muted)] md:grid"
          >
            <PanelIcon />
          </button>
        </div>
        <BrandMark className="mt-2 px-1" />
      </div>

      {/* De zijbalk en de mobiele lade delen deze inhoud; onderaan ruimte voor
          de home-indicator zodat "Uitloggen" niet tegen de rand plakt. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
      <nav className="mt-[2.4rem] flex flex-col gap-1" aria-label="Hoofdnavigatie">
        {NAV.map((link) => {
          const active = pathname === link.href;
          return (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => {
                if (link.href === "/scan") startNieuweScan();
                onNavigate();
              }}
              aria-current={active ? "page" : undefined}
              className={`focus-ring relative flex items-center gap-3 py-2.5 pr-3 pl-5 text-[14px] max-md:text-[16px] !font-semibold whitespace-nowrap transition-colors ${
                active
                  // Zelfde glas als de actieknoppen (zoals "Kies bestand").
                  // Actief staat op de volle tekstkleur, de rest is gedempt;
                  // bij hover wisselen ze van rol, net als in de focus-selectie.
                  ? "btn-primary menu-actief !text-[var(--ink)] rounded-full"
                  : "segment-hover rounded-full text-[var(--muted)] hover:text-[var(--ink)]/85"
              }`}
            >
              <NavIcon name={link.icon} active={active} />
              {link.label}
            </Link>
          );
        })}
        {/* Instellingen hoort bij de navigatie, direct onder Scannen. */}
        <Link
          href="/instellingen"
          onClick={(event) => {
            onNavigate();
            if (pathname.startsWith("/instellingen")) {
              event.preventDefault();
              window.dispatchEvent(new Event("dw:instellingen-naar-boven"));
              return;
            }
            if (onOpenInstellingen?.(event)) event.preventDefault();
          }}
          aria-current={pathname.startsWith("/instellingen") ? "page" : undefined}
          className={`focus-ring relative flex items-center gap-3 py-2.5 pr-3 pl-5 text-[14px] max-md:text-[16px] !font-semibold whitespace-nowrap transition-colors ${
            pathname.startsWith("/instellingen")
              ? "btn-primary menu-actief !text-[var(--ink)] rounded-full"
              : "segment-hover rounded-full text-[var(--muted)] hover:text-[var(--ink)]/85"
          }`}
        >
          <GearIcon size={19} />
          Instellingen
        </Link>
      </nav>

      <div className="mt-auto pt-4">
        {importTotal ? (
          <div className="mb-[32px] px-2">
            <p className="text-[11px] leading-4 text-[var(--muted)] max-md:text-[12px]">
              {progressLabel} {shown} van {importTotal} {progressUnit}
            </p>
            <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-[var(--line)]">
              <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${percent}%` }} />
            </div>
          </div>
        ) : null}
        <div className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5${desktop?" relative":""}`}>
          <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--ink)] text-[13px] font-semibold text-[var(--surface)]">
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              initial
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-medium leading-tight max-md:text-[15px] md:text-[16px]">
                {accountLabel || "Account"}
              </span>
              {accountLabel ? <VerifiedBadge size={14} /> : null}
            </span>
            <span className="block truncate text-[12px] text-[var(--muted)] max-md:text-[13px] md:text-[13.5px]">
              {email || "Geen e-mail"}
            </span>
          </span>
          {desktop&&<Link href="/instellingen" aria-label="Accountinstellingen" title="Instellingen" className="absolute inset-0 rounded-xl focus-ring"/>}
        </div>


      </div>
      </div>
    </div>
  );
}
