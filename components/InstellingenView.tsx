"use client";

import { isGskin2, skins } from "@/lib/settings";
import KaartPaletPicker from "./KaartPaletPicker";
import {KAART_ZOOM_SLIDER_MAX,positieVoorKaartZoom,kaartZoomVoorPositie,KAART_ZOOM_EVENT,leesKaartZoom,bewaarKaartZoom,type KaartZoom,type KaartZoomEvent} from "@/lib/gev/kaart-zoom";
import { hueLampen, type HueLamp } from "@/lib/hue";
import { HueCustomLights } from "./HueCustomLights";
import { HUIS_NAMEN } from "@/lib/hue/street";
import {bewaarHvcLokaal,hvcConfig} from "@/lib/phonic-afval";
import {tijdelijkeAfvalKeuze} from "@/lib/afval-web-sessie";
import {WerkritInstellingen} from "./WerkritInstellingen";
import { AFVAL_BAKKEN, AFVAL_STANDAARD_URL, afvalDagLabel, afvalMaandTitel, type AfvalAfspraak, type AfvalBakId, type AfvalInstellingen } from "@/lib/afvalkalender";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DesktopSettingsFrame, DesktopSettingsIconView } from "./DesktopSettingsFrame";
import { desktopSettingsPath, desktopSettingsRoot, type DesktopSettingsRoot } from "@/lib/desktop-settings";
import { useBredeInstellingen } from "@/lib/use-brede-instellingen";
import { HermesOffice,HermesOfficeLog,HermesAssignments } from "@/components/HermesOffice";
import { ChevronRight } from "lucide-react";
import { motion } from "framer-motion";
import { Modal } from "@/components/kit/modal";
import { NavIcon, type NavIconNaam } from "@/components/nav-iconen";
import { PAGINA_VAK } from "@/lib/page-layout";
import { useApp } from "./AppProvider";
import {FocusNotitiesKoppeling} from "./FocusNotities";
import {WindyWebcamsInstellingen} from "./WindyWebcamsInstellingen";
import {TavilyInstellingen} from "./TavilyInstellingen";
import { engines, type Engine } from "@/lib/agent/lokaal-vooruitzicht";
import { YouTubeAccount } from "./YouTube";
import { SonosInstellingen } from "./Sonos";
import { XAccounts } from "./XAccounts";
import { XLogo } from "./XLogo";
import { NOTITIE_FONTS, notitieFontFamilie, notitieFontLabel } from "@/lib/notitie-fonts";
import { PersoonlijkeInstellingen } from "./PersoonlijkeInstellingen";
import { AgentInstellingen, HermesAgentInstellingen, PhonicMenu, SamInstellingen } from "./HermesInstellingen";
import { PhonicInstellingen } from "./PhonicInstellingen";
import { BreinInstellingen } from "./BreinInstellingen";
import { MailVoorkeuren } from "./MailGeheugen";
import { VerwerkteLijst } from "./HandledView";
import { AgentView } from "./AgentView";
import { VerifiedBadge } from "./VerifiedBadge";
import { SchermKop } from "./SchermKop";
import { MobieleLijst } from "./MobieleLijst";
import { timeZoneOf, useInbox } from "./AgentInbox";
import { startOfLogicalDay } from "@/lib/day-boundary";
import { dashboardDate, dashboardDateOf } from "@/lib/tasks/day";
import { signOutOfDashboard } from "@/app/login/actions";
import { opschonenHandtekening } from "@/lib/handtekening";

type ProviderId = "openai" | "anthropic" | "gemini" | "openrouter";

type ProviderConfig = {
  apiKeySet: boolean;
  model: string;
  enabled: boolean;
};

type ServerSettings = {
  providers: Record<string, ProviderConfig>;
  defaultProvider: string;
  gmail: {
    refreshTokenSet: boolean;
    clientConfigured: boolean;
    scope?: string;
    redirectUri?: string;
    connection: {
      email: string;
      status: "connected" | "needs_reconnect";
      scopes: string[];
      connectedAt: string;
      lastCheckedAt: string | null;
    } | null;
  };
  calendar: { configured: boolean };
  supabase: {
    configured: boolean;
    missing: string[];
    agentStateReady: boolean;
    userStateReady: boolean;
    settingsReady: boolean;
    gmailReady: boolean;
    scanBucketReady: boolean;
  };
  auth: { secretSet: boolean; url: string | null };
  cronSecret: boolean;
  agentApiKey: boolean;
  mail: { source: "auto" | "fixtures" | "gmail"; fixtureStage: 1 | 2 };
  email: { signature: string };
  profile: { displayName: string; emailName: string };
};

/** Een scherm dat van rechts inschuift. De root heeft geen id. */
type Pagina =
  | { id: "account" }
  | { id: "koppelingen" }
  | { id: "ai-accounts" }
  | { id: "phonic-account" }
  | { id: "phonic-gesprek" }
  | { id: "socialit" }
  | { id: "gmail" }
  | { id: "gmail-koppeling" }
  | { id: "youtube" }
  | { id: "taken" }
  | { id: "focus-notities" }
  | { id: "windy-webcams" }
  | { id: "tavily" }
  | { id: "handtekening" }
  | { id: "weergave" }
  | { id: "kaart" }
  | { id: "weergave-keuze" }
  | { id: "notitie" }
  | { id: "notitie-font" }
  | { id: "notitie-tekstgrootte" }
  | { id: "lokale-engine" }
  | { id: "skin-keuze" }
  | { id: "weggewerkt-keuze" }
  | { id: "temperatuur-keuze" }
  | { id: "weerlocatie-keuze" }
  | { id: "agents" }
  | { id: "opdrachten"; reference?:string }
  | { id: "logboek" }
  | { id: "hermes" }
  | { id: "phonic" }
  | { id: "phonic-dashboard" }
  | { id: "phonic-instellingen" }
  | { id: "brein" }
  | { id: "assistent" }
  | { id: "provider-keuze" }
  | { id: "status" }
  | { id: "status-metric"; metric: string }
  | { id: "verwerkt" }
  | { id: "persoonlijk" }
  | { id: "mail-geheugen" }
  | { id: "triage" }
  | { id: "thuis" }
  | { id: "hue" }
  | { id: "sonos" }
  | { id: "afvalkalender" }
  | { id: "werkrit" }
  | { id: "zoom" };

const PROVIDER_OPTIONS: { id: string; label: string }[] = [
  { id: "openai", label: "OpenAI (ChatGPT)" },
  { id: "anthropic", label: "Anthropic (Claude)" },
  { id: "gemini", label: "Google Gemini" },
  { id: "openrouter", label: "OpenRouter" },
];

const PROVIDER_DEFAULTS: Record<string, { model: string; placeholder: string }> = {
  openai: { model: "gpt-4o-mini", placeholder: "sk-…" },
  anthropic: { model: "claude-3-5-sonnet-20241022", placeholder: "sk-ant-…" },
  gemini: { model: "gemini-1.5-pro", placeholder: "AIza…" },
  openrouter: { model: "openai/gpt-4o-mini", placeholder: "sk-or-…" },
};

/** Bij een skinwissel wordt het hele scherm opnieuw opgebouwd; onthoud dan dat
 * we in "Weergave" moeten terugkomen in plaats van op het hoogste niveau. */
let hervatNaSkin: Pagina | null = null;

const THEMA_OPTIES: { id: "system" | "light" | "dark"; label: string }[] = [
  { id: "system", label: "Systeem" },
  { id: "light", label: "Licht" },
  { id: "dark", label: "Donker" },
];

/** De laatste antwoorden van /api/settings, zodat het scherm meteen staat. */
let instellingenCache: ServerSettings | null = null;

/** In het dashboard opent Instellingen als popup (documentvel); de kop en
 * sluitknop horen dan bij het OpenUI-venster zelf. */
const InstellingenEmbedContext = createContext(false);
const DesktopInstellingenContext=createContext<false|"root"|"detail">(false);

export function InstellingenView({ embedded = false }: { embedded?: boolean } = {}) {
  const { settings, updateSettings, account, desktop } = useApp();
  const breedPlatform=useBredeInstellingen(desktop);
  const breed=breedPlatform&&!embedded;
  const inbox = useInbox();
  const [server, setServer] = useState<ServerSettings | null>(instellingenCache);
  const [profiel, setProfiel] = useState({
    displayName: instellingenCache?.profile?.displayName ?? "",
    emailName: instellingenCache?.profile?.emailName ?? "",
  });
  const [signature, setSignature] = useState(instellingenCache?.email.signature ?? "");
  const [hueKoppelt, zetHueKoppelt] = useState(false);
  const [hueMelding, zetHueMelding] = useState("");
  const [lampen, zetLampen] = useState<HueLamp[]>([]);

  async function laadHueLampen() {
    try {
      zetLampen(await hueLampen(settings.hueBrug.trim(), settings.hueSleutel.trim()));
      zetHueMelding("");
    } catch (fout) {
      zetHueMelding(fout instanceof Error ? fout.message : "De lampen konden niet worden opgehaald.");
    }
  }

  async function koppelHue() {
    const ip = settings.hueBrug.trim();
    zetHueKoppelt(true);
    zetHueMelding("Druk nu op de grote knop van de Hue Bridge.");
    try {
      const antwoord = await fetch("/native/hue/koppelen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip }),
      });
      const data = await antwoord.json() as { sleutel?: string; error?: string };
      if (!antwoord.ok || !data.sleutel) {
        zetHueMelding(data.error ?? "De Hue-koppeling is mislukt.");
        return;
      }
      updateSettings({ hueBrug: ip, hueSleutel: data.sleutel, hueLampIds: [] });
      zetHueMelding("Hue Bridge gekoppeld.");
    } catch {
      zetHueMelding("De Hue-koppeling is mislukt.");
    } finally {
      zetHueKoppelt(false);
    }
  }


  const eersteProvider =
    instellingenCache?.defaultProvider && instellingenCache.providers[instellingenCache.defaultProvider]
      ? instellingenCache.defaultProvider
      : "openai";
  const [selectedProvider, setSelectedProvider] = useState<string>(eersteProvider);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(instellingenCache?.providers[eersteProvider]?.model ?? "");
  const [providerEnabled, setProviderEnabled] = useState(
    instellingenCache?.providers[eersteProvider]?.enabled ?? false,
  );

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fotoKapot, setFotoKapot] = useState(false);
  const schermRef = useRef<HTMLDivElement | null>(null);
  // Bij de eerste render (net geopend) hoort geen beweging; bij elke wissel
  // daarna wel, ook als je teruggaat naar de root.
  const eersteRender = useRef(true);
  useEffect(() => {
    eersteRender.current = false;
  }, []);

  // De stapel schermen: leeg = de root met het profiel en de vier keuzes.
  const [stapel, setStapel] = useState<Pagina[]>(() => {
    const hervat = hervatNaSkin;
    hervatNaSkin = null;
    if(breed)return [{id:"account"}];
    return hervat ? [{ id: "weergave" }, hervat] : [];
  });
  const [richting, setRichting] = useState<"vooruit" | "terug">("vooruit");
  const huidig:Pagina|null = stapel.length > 0 ? stapel[stapel.length - 1] : breed?{id:"account"}:null;
  const vorigeBreed=useRef(breed);
  useEffect(() => {
    const veranderd=vorigeBreed.current!==breed;vorigeBreed.current=breed;
    const params = new URLSearchParams(window.location.search);
    if(breed){
      if(params.has("sonos"))setStapel(desktopSettingsPath({id:"sonos"}) as Pagina[]);
      else if(params.has("socialit"))setStapel(desktopSettingsPath({id:"socialit"}) as Pagina[]);
      else if(params.has("accounts"))setStapel([{id:"koppelingen"}]);
      else setStapel([{id:"account"}]);
      return;
    }
    if (desktop && params.has("sonos")) setStapel([{ id: "sonos" }]);
    else if (params.has("socialit")) setStapel([{ id: "socialit" }]);
    else if (params.has("accounts")) setStapel([{ id: "account" }]);
    else if(veranderd)setStapel([]);
  }, [breed,desktop]);

  useEffect(() => {
    if (!desktop || huidig?.id !== "hue" || !settings.hueBrug.trim() || !settings.hueSleutel.trim()) return;
    const controller = new AbortController();
    void hueLampen(settings.hueBrug.trim(), settings.hueSleutel.trim(), undefined, controller.signal)
      .then(resultaat => { if (!controller.signal.aborted) zetLampen(resultaat); })
      .catch(fout => {
        if (!controller.signal.aborted) zetHueMelding(fout instanceof Error ? fout.message : "De lampen konden niet worden opgehaald.");
      });
    return () => controller.abort();
  }, [desktop, huidig?.id, settings.hueBrug, settings.hueSleutel]);


  // Invulvenster voor de namen.
  const [modal, setModal] = useState<"naam" | "roepnaam" | null>(null);
  const [concept, setConcept] = useState("");
  const profielOpgeslagen = useRef({ displayName: "", emailName: "" });

  // Handtekening: eerst klikken voordat het veld scroll of typt.
  const [vakActief, setVakActief] = useState(false);
  const vak = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tik je in de balk of de zijbalk opnieuw op Instellingen, dan ga je terug
  // naar het hoogste niveau in plaats van dat er niets gebeurt.
  useEffect(() => {
    const naarBoven = () => {
      const diepte = stapelRef.current.length;
      setStapel(breed?[{id:"account"}]:[]);
      setRichting("terug");
      setModal(null);
      setNotice(null);
      // De geschiedenisstappen van de open niveaus meetellen terug.
      if (!breed&&diepte > 0) {
        negeerPops.current += diepte;
        window.history.go(-diepte);
      }
    };
    window.addEventListener("dw:instellingen-naar-boven", naarBoven);
    return () => window.removeEventListener("dw:instellingen-naar-boven", naarBoven);
  }, [breed]);

  async function load() {
    try {
      const response = await fetch("/api/settings");
      if (response.status === 401) return;
      if (!response.ok) return;
      const data = (await response.json()) as ServerSettings;
      instellingenCache = data;
      setServer(data);
      const preferred =
        data.defaultProvider && data.providers[data.defaultProvider]
          ? data.defaultProvider
          : Object.keys(data.providers)[0] || "openai";
      setSelectedProvider(preferred);
      pasProviderToe(preferred, data.providers[preferred]);
      setSignature(data.email.signature);
      const naam = (data.profile?.emailName ?? "").trim() || (account?.name ?? "").trim();
      const roep = (data.profile?.displayName ?? "").trim() || (account?.name ?? "").trim().split(/\s+/)[0] || "";
      setProfiel({ displayName: roep, emailName: naam });
      profielOpgeslagen.current = { displayName: roep, emailName: naam };
    } catch {
      setNotice("Instellingen konden niet worden geladen.");
    }
  }

  function pasProviderToe(providerId: string, provider?: ProviderConfig) {
    const defaults = PROVIDER_DEFAULTS[providerId];
    setModel(provider?.model || defaults?.model || "");
    setProviderEnabled(provider?.enabled ?? false);
    setApiKey("");
  }

  async function put(patch: Record<string, unknown>): Promise<boolean> {
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("opslaan mislukt");
      const data = (await response.json()) as ServerSettings & { ok: boolean };
      instellingenCache = data;
      setServer(data);
      return true;
    } catch {
      setNotice("Opslaan is niet gelukt.");
      return false;
    }
  }

  async function slaProfielOp() {
    const soort = modal;
    if (!soort) return;
    const patch = soort === "naam" ? { emailName: concept } : { displayName: concept };
    if (patch.emailName === profielOpgeslagen.current.emailName && patch.displayName === profielOpgeslagen.current.displayName) {
      return;
    }
    const volgende = { ...profiel, ...patch };
    setProfiel(volgende);
    profielOpgeslagen.current = volgende;
    // De rest van de app leest de naam uit de gedeelde instellingen.
    updateSettings(volgende);
    if (await put(patch)) setNotice("Opgeslagen.");
  }

  async function slaHandtekeningOp() {
    if (signature === (server?.email.signature ?? "")) return;
    if (await put({ emailSignature: signature })) setNotice("Handtekening opgeslagen.");
  }

  async function slaProviderOp() {
    const gelukt = await put({
      defaultProvider: selectedProvider,
      providers: {
        [selectedProvider]: {
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          model: model.trim(),
          enabled: providerEnabled,
        },
      },
    });
    if (gelukt) {
      setApiKey("");
      setNotice("Provider opgeslagen.");
    }
  }

  async function ontkoppelGmail() {
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/gmail/disconnect", { method: "POST" });
      if (!response.ok) throw new Error("ontkoppelen mislukt");
      await load();
      setNotice("Gmail is ontkoppeld.");
    } catch {
      setNotice("Ontkoppelen mislukt.");
    } finally {
      setSaving(false);
    }
  }

  // De geschiedenisstap hoort bij een niveau: iOS' veeg-terug en de terugknop
  // van de browser landen daardoor weer op deze pagina in plaats van het scherm
  // te verlaten. Zo sluit een veeg één niveau, net als de terugknop.
  const stapelRef = useRef(stapel);
  stapelRef.current = stapel;
  const negeerPops = useRef(0);

  const kiesDesktopRoot=(id:DesktopSettingsRoot)=>{setStapel([{id}]);setNotice(null);setModal(null);};
  const duw = (pagina: Pagina) => {
    setRichting("vooruit");
    setNotice(null);
    if(breed){
      setStapel(huidig=>{
        const wortel=desktopSettingsRoot(pagina.id),vorige=huidig[huidig.length-1];
        if(wortel===pagina.id)return [pagina];
        if(!vorige||desktopSettingsRoot(vorige.id)!==wortel)return desktopSettingsPath(pagina) as Pagina[];
        if(vorige.id===pagina.id&&("metric" in vorige?vorige.metric:undefined)===("metric" in pagina?pagina.metric:undefined))return huidig;
        return [...huidig,pagina];
      });
      return;
    }
    setStapel((huidig) => [...huidig, pagina]);
    // Next bewaart zijn eigen gegevens in history.state; die laten we staan.
    window.history.pushState({ ...(window.history.state ?? {}), dwInstellingen: true }, "");
  };
  const terug = () => {
    if (stapelRef.current.length <= (breed?1:0)) return;
    setRichting("terug");setStapel((huidig) => huidig.slice(0, -1));setNotice(null);
    // Desktop heeft een interne breadcrumb; alleen de bestaande mobiele swipe
    // moet een eigen browserhistorieniveau bijhouden.
    if (!breed&&window.history.state?.dwInstellingen) {
      negeerPops.current += 1;
      window.setTimeout(() => window.history.back(), 320);
    }
  };

  useEffect(() => {
    if(breed)return;
    const bijPop = () => {
      if (negeerPops.current > 0) {negeerPops.current -= 1;return;}
      if (stapelRef.current.length === 0) return;
      setRichting("terug");setStapel((huidig) => huidig.slice(0, -1));setNotice(null);
    };
    window.addEventListener("popstate", bijPop);
    return () => window.removeEventListener("popstate", bijPop);
  }, [breed]);

  const verbinding = server?.gmail.connection ?? null;

  // Status van de Google Tasks-koppeling voor de rij in het accountscherm.
  const [taakStatus, setTaakStatus] = useState<{ status: string; email: string | null }>({
    status: "disconnected",
    email: null,
  });
  useEffect(() => {
    let alive = true;
    void fetch("/api/tasks/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { settings?: { status?: string; providerEmail?: string | null } } | null) => {
        if (!alive || !data?.settings) return;
        setTaakStatus({
          status: data.settings.status ?? "disconnected",
          email: data.settings.providerEmail ?? null,
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const providerLabel =
    PROVIDER_OPTIONS.find((optie) => optie.id === selectedProvider)?.label ?? selectedProvider;
  // De kop toont de volledige naam zoals die uit het Google-account kwam; de
  // roepnaam is alleen voor de begroeting.
  const naam = (profiel.emailName || account?.name || "Profiel").trim();
  const volledigeNaam = (profiel.emailName || account?.name || "").trim();
  const initialen = (volledigeNaam || naam)
    .split(/\s+/)
    .slice(0, 2)
    .map((deel) => deel.slice(0, 1).toUpperCase())
    .join("");

  /** De metrics onder Status: stand, waarde en uitleg voor het detailscherm. */
  const supabase = server?.supabase;
  const tabellenKlaar = Boolean(
    supabase?.configured && supabase.agentStateReady && supabase.settingsReady && supabase.userStateReady,
  );
  // Het lampje bij Mail Triage: groen als de laatste run goed ging.
  const laatsteRun = inbox.meta?.runs?.[0] ?? null;
  const triageOk = Boolean(laatsteRun && laatsteRun.ok && !laatsteRun.error);
  const triageStand = !laatsteRun ? "Nog geen run" : triageOk ? "Geen fouten" : "Met fouten";

  const metrics: {
    id: string;
    label: string;
    ok: boolean;
    waarde: string;
    detail: string;
    uitleg: string;
  }[] = [
    {
      id: "supabase",
      label: "Supabase",
      ok: supabase?.configured === true,
      waarde: supabase?.configured ? "Verbonden" : "Niet geconfigureerd",
      detail: supabase?.configured
        ? "De gegevens blijven bewaard tussen runs."
        : supabase?.missing.join(", ") || "De sleutels ontbreken.",
      uitleg:
        "Supabase bewaart je berichten, instellingen en de status van de agent. Zonder verbinding werkt de app met lokale bestanden en raak je die kwijt bij een herstart. Zet NEXT_PUBLIC_SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY in .env.local.",
    },
    {
      id: "tabellen",
      label: "Tabellen",
      ok: tabellenKlaar,
      waarde: tabellenKlaar ? "Aanwezig" : "Ontbreken",
      detail: tabellenKlaar
        ? "dw_agent_state · dw_agent_settings · dw_user_state"
        : "Draai de migraties uit supabase/ in de SQL Editor.",
      uitleg:
        "Deze drie tabellen onthouden de status van de agent, je instellingen en je gebruikersgegevens. Ontbreken ze, draai dan schema.sql, migrate-nextauth.sql en migrate-gmail.sql in de Supabase SQL Editor.",
    },
    {
      id: "gmail",
      label: "Gmail-tabellen",
      ok: supabase?.gmailReady === true,
      waarde: supabase?.gmailReady ? "Aanwezig" : "Ontbreken",
      detail: supabase?.gmailReady ? "Berichten, imports en voorstellen" : "Draai supabase/migrate-gmail.sql.",
      uitleg:
        "Hierin bewaart de app de binnengehaalde berichten, de voortgang van de import en de actievoorstellen van de agent. Ontbreken ze, draai dan supabase/migrate-gmail.sql.",
    },
    {
      id: "scans",
      label: "Scans",
      ok: supabase?.scanBucketReady === true,
      waarde: supabase?.scanBucketReady ? "Bucket aanwezig" : "Geen bucket",
      detail: "Voor geüploade factuurfoto's.",
      uitleg:
        "De opslagbucket bewaart de scans die je met de camera maakt. Zonder bucket wordt een scan niet bewaard en kun je hem later niet meer openen.",
    },
    {
      id: "cron",
      label: "Cron",
      ok: server?.cronSecret === true,
      waarde: server?.cronSecret ? "Beveiligd" : "Open in ontwikkeling",
      detail: server?.cronSecret ? "Alleen met het juiste token." : "Zet CRON_SECRET in .env.local.",
      uitleg:
        "Met CRON_SECRET beveilig je het agentschema. Alleen een aanroep met het juiste token mag de agent starten (POST /api/cron/triage met Authorization: Bearer <CRON_SECRET>).",
    },
    {
      id: "sessie",
      label: "Sessie",
      ok: server?.auth.secretSet === true,
      waarde: server?.auth.secretSet ? "Ondertekend" : "Geen AUTH_SECRET",
      detail: server?.auth.url ?? "AUTH_URL is niet gezet.",
      uitleg:
        "AUTH_SECRET ondertekent je sessie; zonder geheim kan niemand veilig inloggen. AUTH_URL bepaalt naar welk adres de app terugverwijst na het inloggen.",
    },
  ];

  const paginaTitel: Record<Exclude<Pagina["id"], "status-metric">, string> = {
    account: "Accounts",
    koppelingen:"Koppelingen",
    "ai-accounts":"AI & accounts",
    "phonic-account":"Phonic · Account en budget",
    "phonic-gesprek":"Stem en gesprekken",
    socialit: "Socialit",
    gmail: "Gmail",
    "gmail-koppeling": "Gmail",
    youtube: "YouTube",
    taken: "Google Tasks",
    "focus-notities":"Google Docs",
    "windy-webcams":"Windy Webcams",
    tavily:"Tavily · Scout",
    handtekening: "Handtekening",
    hue: "Hue",
    sonos: "Sonos",
    weergave: "Weergave",
    "weergave-keuze": "Kleurmodus",
    notitie: "Notitie",
    "notitie-font": "Font",
    "notitie-tekstgrootte": "Tekstgrootte",
    kaart: "Kaart",
    "skin-keuze": "Skin",
    "lokale-engine": "Lokale AI",
    "weggewerkt-keuze": "Weggewerkt",
    "temperatuur-keuze": "Temperatuur",
    "weerlocatie-keuze": "Weerlocatie",
    agents: "Agents",
    opdrachten: "Opdrachten",
    logboek: "Logboek",
    hermes: "Hermes",
    phonic: "Phonic",
    "phonic-dashboard": "Dashboard",
    "phonic-instellingen": "Instellingen",
    brein: "Het Brein",
    assistent: "Assistent",
    "provider-keuze": "Provider",
    status: "Status",
    verwerkt: "Verwerkt",
    persoonlijk: "Persoonlijke voorkeuren",
    "mail-geheugen": "Mailgeheugen",
    triage: "Mail Triage",
    thuis: "Thuis",
    afvalkalender: "Afvalkalender",
    werkrit: "Werkrit",
    zoom: "Tekst zoom",
  };

  function inhoud(pagina: Pagina | null) {
    if (!pagina) return rootInhoud();
    // Een brede browser gebruikt hetzelfde ontwerp, maar wordt daardoor geen
    // native runtime. Laat lokale instellingen niet als werkende webknoppen zien.
    if(breed&&!desktop&&["hermes","lokale-engine","phonic","phonic-account","phonic-dashboard","phonic-gesprek","phonic-instellingen","brein","hue"].includes(pagina.id)){
      return <DesktopGroep titel="Mac-app"><div className="focus-settings-cardpad"><p className="text-[14px] leading-6 text-[var(--muted)]">Deze instelling wordt op je Mac beheerd. Vanuit deze browser kun je de lokale configuratie niet bekijken of wijzigen.</p></div></DesktopGroep>;
    }
    switch (pagina.id) {
      case "account":
        if(breed)return <div className="focus-settings-stack">
          <DesktopGroep titel="Profiel">
            <div className="focus-settings-profile-main"><span className="focus-settings-avatar">{account?.image&&!fotoKapot?<img src={account.image} alt="" referrerPolicy="no-referrer" onError={()=>setFotoKapot(true)}/>:initialen||"?"}</span><div className="min-w-0"><h2>{naam}{account?.email&&<VerifiedBadge/>}</h2><p>{account?.email||"Geen bevestigd account"}</p></div></div>
            <DesktopRij icon="person" label="Naam" sub="Naam voor je e-mail" value={profiel.emailName||"Niet geladen"} onClick={()=>openModal("naam")}/>
            <DesktopRij icon="person" label="Roepnaam" sub="Zo spreekt Focus je aan" value={profiel.displayName||"Niet geladen"} onClick={()=>openModal("roepnaam")}/>
          </DesktopGroep>
          <DesktopGroep titel="Toegang"><DesktopRij icon="shield" label="Google-account" sub="De aangemelde Focus-sessie" value={account?.email?"Aangemeld":"Niet bevestigd"}/><div className="focus-settings-cardpad"><form action={signOutOfDashboard}><button type="submit" className="glass-chip focus-ring rounded-full px-3.5 py-2 text-[13px] font-medium text-[var(--ink)]">Uitloggen</button></form></div></DesktopGroep>
        </div>;
        return (
          <Scherm titel="Accounts" onTerug={terug}>
            <Kaart>
              <Rij label="Naam" waarde={profiel.emailName} onClick={() => openModal("naam")} waardePast />
              <Rij label="Roepnaam" waarde={profiel.displayName} onClick={() => openModal("roepnaam")} />
            </Kaart>
            {/* De koppelingen staan in hun eigen kaart, los van je naam. */}
            <div className="mt-4">
              <Kaart>
                <Rij label="Google Agenda" waarde={account?.name ?? "Niet gekoppeld"} pijl={false} waardePast />
                <Rij
                  label="Google Mail"
                  waarde={account?.name ?? "Niet gekoppeld"}
                  onClick={() => duw({ id: "gmail" })}
                  waardePast
                />
                <Rij
                  label="Google Tasks"
                  waarde={taakStatus.status === "connected" ? (account?.name ?? taakStatus.email ?? "Gekoppeld") : "Niet gekoppeld"}
                  onClick={() => duw({ id: "taken" })}
                  waardePast
                />
                <Rij label="YouTube" waarde="Abonnementen" onClick={()=>duw({id:"youtube"})}/>
                <Rij label="Socialit" onClick={() => duw({ id: "socialit" })} />
              </Kaart>
            </div>
          </Scherm>
        );
      case "koppelingen":
        return <div className="focus-settings-tilegrid">
          <DesktopGroep titel="Google"><DesktopRij icon="mail" label="Gmail" sub="Mail ophalen en afhandelen" value={verbinding?verbinding.status==="connected"?"Gekoppeld":"Opnieuw koppelen":server?"Niet gekoppeld":"Niet bevestigd"} onClick={()=>duw({id:"gmail-koppeling"})}/><DesktopRij icon="calendar" label="Agenda" sub="Afspraken via je Google-account" value={account?.name??"Niet bevestigd"}/><DesktopRij icon="calendar" label="Google Tasks" sub="Taken synchroniseren" value={taakStatus.status==="connected"?"Gekoppeld":"Beheren"} onClick={()=>duw({id:"taken"})}/>{desktop&&<DesktopRij icon="link" label="Google Docs" sub="Memo’s en opslagmap" value="Beheren" onClick={()=>duw({id:"focus-notities"})}/>}</DesktopGroep>
          {desktop&&<DesktopGroep titel="Kaartbronnen"><DesktopRij icon="link" label="Windy Webcams" sub="Lokale API-sleutel" value="Beheren" onClick={()=>duw({id:"windy-webcams"})}/></DesktopGroep>}
          {desktop&&<DesktopGroep titel="Zoekbronnen"><DesktopRij icon="link" label="Tavily · Scout" sub="Lokale API-sleutel en zoekquotum" value="Beheren" onClick={()=>duw({id:"tavily"})}/></DesktopGroep>}
          <DesktopGroep titel="Media en thuis"><DesktopRij icon="display" label="YouTube" sub="Abonnementen" onClick={()=>duw({id:"youtube"})}/><DesktopRij icon="link" label="Socialit / X" sub="Sociale accounts" onClick={()=>duw({id:"socialit"})}/><DesktopRij icon="home" label="Hue en Sonos" sub="Apparaten verbinden via Thuis" onClick={()=>duw({id:"thuis"})}/></DesktopGroep>
        </div>;
      case "tavily":
        return desktop?<Scherm titel="Tavily · Scout" onTerug={terug}><TavilyInstellingen/></Scherm>:null;
      case "windy-webcams":
        return desktop?<Scherm titel="Windy Webcams" onTerug={terug}><WindyWebcamsInstellingen/></Scherm>:null;
      case "focus-notities":
        return desktop?<Scherm titel="Google Docs" onTerug={terug}><FocusNotitiesKoppeling/></Scherm>:null;
      case "ai-accounts":
        return <div className="focus-settings-stack">
          <div className="focus-settings-tilegrid">
            <DesktopGroep titel="Lokaal"><DesktopRij icon="cpu" label="Hermes" sub="Lokale intelligentie en gedeeld geheugen" value={desktop?(settings.hermesAan?"Ingeschakeld":"Uit"):"Mac-app"} onClick={()=>duw({id:"hermes"})}/><DesktopRij icon="cpu" label="Lokale AI-engine" sub="Bestaande lokale route" value={desktop?engines[settings.lokaleEngine]:"Mac-app"} onClick={()=>duw({id:"lokale-engine"})}/></DesktopGroep>
            <DesktopGroep titel="Spraakdienst"><DesktopRij icon="wallet" label="Phonic" sub="Account, sleutel en maandbudget" value={desktop?"Beheren":"Mac-app"} onClick={()=>duw({id:"phonic-account"})}/></DesktopGroep>
          </div>
          <DesktopGroep titel="Overige aanbieders"><DesktopRij icon="cpu" label="Mailtriage-provider" sub="OpenAI, Anthropic, Gemini of OpenRouter · model en API-sleutel" value={providerLabel} onClick={()=>duw({id:"provider-keuze"})}/></DesktopGroep>
        </div>;
      case "phonic-account":
        return <Scherm titel="Phonic · Account en budget" onTerug={terug}><PhonicInstellingen view="account"/></Scherm>;
      case "phonic-gesprek":
        return <Scherm titel="Stem en gesprekken" onTerug={terug}><PhonicInstellingen view="conversation"/></Scherm>;
      case "socialit":
        return <Scherm titel="Socialit" onTerug={terug}><XAccounts/></Scherm>;
      case "youtube":
        return <Scherm titel="YouTube" onTerug={terug}><YouTubeAccount/></Scherm>;
      case "taken":
        return (
          <Scherm titel="Google Tasks" onTerug={terug}>
            <TakenKoppeling />
          </Scherm>
        );
      case "gmail":
        return (
          <Scherm titel="Gmail" onTerug={terug}>
            <Kaart>
              <Rij
                label="Koppelen / ontkoppelen"
                waarde={verbinding ? "Gekoppeld" : "Niet gekoppeld"}
                onClick={() => duw({ id: "gmail-koppeling" })}
              />
              <Rij label="Handtekening" onClick={() => duw({ id: "handtekening" })} />
            </Kaart>
          </Scherm>
        );
      case "gmail-koppeling":
        return (
          <Scherm titel="Gmail" onTerug={terug}>
            <Kaart>
              <Rij label="Account" waarde={verbinding?.email ?? "Nog geen koppeling"} pijl={false} />
              <Rij
                label="Status"
                waarde={
                  verbinding
                    ? verbinding.status === "connected"
                      ? "Gekoppeld"
                      : "Opnieuw koppelen"
                    : "Niet gekoppeld"
                }
                pijl={false}
              />
              <Rij label="Scope" waarde="gmail.modify" pijl={false} />
            </Kaart>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {verbinding ? (
                <button type="button" onClick={() => void ontkoppelGmail()} disabled={saving} className={primaryClass}>
                  Ontkoppelen
                </button>
              ) : (
                <a href="/api/gmail/connect" className={`${primaryClass} inline-block text-center no-underline`}>
                  Koppelen
                </a>
              )}
              {saving ? <span className="text-[13px] text-[var(--muted)]">Bezig…</span> : null}
            </div>
            <p className="mt-3 text-[13px] leading-5 text-[var(--muted)]">
              Lezen, archiveren en verwijderen. Het token wordt versleuteld op de server bewaard en nooit naar de
              browser gestuurd.
            </p>
            {verbinding?.status === "needs_reconnect" ? (
              <p className="mt-2 text-[13px] leading-5 text-[var(--danger)]">
                De toestemming is ingetrokken of de verbinding werkt niet meer. Koppel opnieuw om verder te gaan.
              </p>
            ) : null}
            {server?.gmail.redirectUri ? (
              <p className="mt-2 break-all text-[11px] leading-5 text-[var(--muted)]">
                Redirect URI: <span className="font-mono">{server.gmail.redirectUri}</span>
              </p>
            ) : null}
          </Scherm>
        );
      case "handtekening":
        return (
          <Scherm titel="Handtekening" onTerug={terug}>
            <div className="relative">
              <textarea
                ref={vak}
                value={signature}
                onChange={(event) => setSignature(event.target.value)}
                onFocus={() => setVakActief(true)}
                onBlur={() => {
                  setVakActief(false);
                  void slaHandtekeningOp();
                }}
                rows={5}
                aria-label="Handtekening (HTML)"
                placeholder={'<p>Met vriendelijke groet,<br/>Je naam</p>'}
                className={`w-full ${htmlAreaClass}`}
                style={{ pointerEvents: vakActief ? "auto" : "none" }}
              />
              {vakActief ? null : (
                <button
                  type="button"
                  onClick={() => {
                    setVakActief(true);
                    vak.current?.focus();
                  }}
                  className="focus-ring absolute inset-0 z-10 grid place-items-center rounded-lg bg-[var(--card)]/45 backdrop-blur-[1px]"
                >
                  <span className="rounded-full bg-[var(--card)] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)] shadow-[var(--shadow)]">
                    Klik eerst om de inhoud te bewerken
                  </span>
                </button>
              )}
            </div>
            {signature.trim() ? (
              <div className="mt-3 rounded-xl border border-[var(--line)] px-3 py-2">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[var(--muted)] uppercase">Voorbeeld</p>
                <div className="mt-1 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div
                    className="handtekening w-max text-[14px] leading-6 text-[var(--ink)] [&_img]:max-w-[190px]"
                    dangerouslySetInnerHTML={{ __html: opschonenHandtekening(signature) }}
                  />
                </div>
              </div>
            ) : null}
            <p className="mt-3 text-[12px] text-[var(--muted)]">
              {signature === (server?.email.signature ?? "") ? "Opgeslagen." : "Wordt opgeslagen als je het veld verlaat."}
            </p>
          </Scherm>
        );
      case "thuis":
        if(breed)return <DesktopGroep titel="Thuis"><DesktopRij icon="home" label="Werkrit" sub="Werkdagen, adres en aankomsttijd" onClick={()=>duw({id:"werkrit"})}/><DesktopRij icon="home" label="Hue" sub="Verlichting en lampen" value={desktop?undefined:"Mac-app"} onClick={()=>duw({id:"hue"})}/><DesktopRij icon="audio" label="Sonos" sub="Zones en geluid" onClick={()=>duw({id:"sonos"})}/><DesktopRij icon="trash" label="Afvalkalender" sub="HVC, adres en bakken" onClick={()=>duw({id:"afvalkalender"})}/></DesktopGroep>;
        return (
          <Scherm titel="Thuis" onTerug={terug}>
            <Kaart>
              <MenuRij icoon="display" label="Hue" onClick={() => duw({ id: "hue" })} />
              {desktop && <MenuRij icoon="display" label="Sonos" onClick={() => duw({ id: "sonos" })} />}
              {desktop&&<MenuRij icoon="display" label="Werkrit" onClick={()=>duw({id:"werkrit"})}/> }
              <MenuRij icoon="trash" label="Afvalkalender" onClick={() => duw({ id: "afvalkalender" })} />
            </Kaart>
          </Scherm>
        );
      case "werkrit":
        return <Scherm titel="Werkrit" onTerug={terug}><Kaart>{(desktop||breed)&&account?.email&&<WerkritInstellingen key={account.email} account={account.email} native={desktop}/>}</Kaart></Scherm>;
      case "afvalkalender":
        return (
          <Scherm titel="Afvalkalender" onTerug={terug}>
            <AfvalkalenderSectie />
          </Scherm>
        );
      case "hue":
        return (
          <Scherm titel="Hue" onTerug={terug}>
            <Kaart>
              <div className="space-y-4 px-4 py-4">
                <Field label="Hue-brug (IP)">
                  <input value={settings.hueBrug} onChange={(event) => { zetLampen([]); updateSettings({ hueBrug: event.target.value, hueSleutel: "", hueLampIds: [] }); }}
                    placeholder="192.168.1.20" disabled={hueKoppelt} autoComplete="off" inputMode="decimal" className={inputClass}/>
                </Field>
                <Field label="Hue application key">
                  <input type="password" value={settings.hueSleutel} onChange={(event) => { zetLampen([]); updateSettings({ hueSleutel: event.target.value, hueLampIds: [] }); }}
                    placeholder="Wordt ingevuld bij het koppelen" disabled={hueKoppelt} autoComplete="off" className={inputClass}/>
                </Field>
                {desktop ? <>
                  <button type="button" className="btn-secondary focus-ring rounded-full px-4 py-2 text-[13px]"
                    disabled={hueKoppelt || !settings.hueBrug.trim()} onClick={() => void koppelHue()}>
                    {hueKoppelt ? "Wacht op de Hue Bridge…" : "Hue Bridge koppelen"}
                  </button>
                  {settings.hueSleutel && <button type="button" className="btn-secondary focus-ring rounded-full px-4 py-2 text-[13px]"
                    disabled={hueKoppelt} onClick={() => void laadHueLampen()}>Lampen ophalen</button>}
                  {lampen.length > 0 && <fieldset className="space-y-2">
                    <legend className="text-[13px]">Kies twee lampen voor de dimmer op Thuis</legend>
                    {lampen.map(lamp => {
                      const gekozen = settings.hueLampIds.includes(lamp.id);
                      return <label key={lamp.id} className="flex items-center gap-2 text-[13px]">
                        <input type="checkbox" checked={gekozen} disabled={!gekozen && settings.hueLampIds.length >= 2}
                          onChange={() => updateSettings({ hueLampIds: gekozen
                            ? settings.hueLampIds.filter(id=>id!==lamp.id) : [...settings.hueLampIds,lamp.id] })} />
                        {lamp.naam}
                      </label>;
                    })}
                  </fieldset>}
                  <Field label="Eigen woning op de Hue-straat">
                    <select value={settings.hueEigenHuis ?? 0}
                      onChange={(event) => updateSettings({ hueEigenHuis: Number(event.target.value) })}
                      className="veld-underline h-9 w-full px-0 py-0 text-[15px] text-ink">
                      <option value={0}>Nog niet gekozen — alle woningen volgen Hue</option>
                      {HUIS_NAMEN.map((naam, index) => (
                        <option key={naam} value={index + 1}>Woning {index + 1} — {naam}</option>
                      ))}
                    </select>
                    <span className="mt-1.5 block text-[12px] leading-5 text-[var(--muted)]">
                      Alleen deze woning volgt je Hue-lampen (kleur en helderheid). De andere woningen krijgen subtiel eigen omgevingslicht.
                    </span>
                  </Field>
                  <HueCustomLights aan={settings.hueCustomLightsAan} lichten={settings.hueCustomLights} kies={aan => updateSettings({ hueCustomLightsAan: aan })}
                    wissel={id => updateSettings({ hueCustomLights: settings.hueCustomLights.includes(id) ? settings.hueCustomLights.filter(licht => licht !== id) : [...settings.hueCustomLights, id] })} />
                  {hueMelding && <p role="status" className="text-[12px] text-[var(--muted)]">{hueMelding}</p>}
                </> : <p className="text-[12px] text-[var(--muted)]">Gebruik de Mac-app om je Hue Bridge op het lokale netwerk te koppelen.</p>}
              </div>
            </Kaart>
          </Scherm>
        );
      case "sonos":
        return (
          <Scherm titel="Sonos" onTerug={terug}>
            <Kaart>
              <div className="px-4 py-4">
                <SonosInstellingen />
              </div>
            </Kaart>
          </Scherm>
        );
      case "weergave":
        if(breed)return <div className="focus-settings-tilegrid">
          <DesktopGroep titel="Weergave"><DesktopRij icon="layers" label="Skin" value={skins[settings.skin]} onClick={()=>duw({id:"skin-keuze"})}/><DesktopRij icon="display" label="Kleurmodus" sub="Licht, donker of systeem" value={THEMA_OPTIES.find(o=>o.id===settings.theme)?.label??"Systeem"} onClick={()=>duw({id:"weergave-keuze"})}/><DesktopRij icon="layers" label="Kaart" sub="Zoomniveau en kaartkleuren" onClick={()=>duw({id:"kaart"})}/><DesktopRij icon="type" label="Notitie" sub="Font en tekstgrootte" value={notitieFontLabel(settings.notitieFont)} onClick={()=>duw({id:"notitie"})}/><DesktopRij icon="type" label="Tekst zoom" value={`${settings.zoom}%`} onClick={()=>duw({id:"zoom"})}/><DesktopRij icon="display" label="Weggewerkt" sub="Afgehandelde items tonen of verbergen" value={settings.toonWeggewerkt?"Toon":"Verberg"} onClick={()=>duw({id:"weggewerkt-keuze"})}/></DesktopGroep>
          <DesktopGroep titel="Inhoud"><DesktopRij icon="mail" label="Handtekening" sub="E-mailhandtekening" onClick={()=>duw({id:"handtekening"})}/><DesktopRij icon="mail" label="Mailgeheugen" sub="Voorkeuren bij de mailbeoordeling" onClick={()=>duw({id:"mail-geheugen"})}/><DesktopRij icon="weather" label="Temperatuur" value={settings.units==="c"?"Celsius":"Fahrenheit"} onClick={()=>duw({id:"temperatuur-keuze"})}/><DesktopRij icon="weather" label="Weerlocatie" sub="Gebruik je actuele locatie of een stad" value={settings.locationMode==="auto"?"Detecteer":settings.city||"Gebruik een stad"} onClick={()=>duw({id:"weerlocatie-keuze"})}/></DesktopGroep>
        </div>;
        return (
          <Scherm titel="Weergave" onTerug={terug}>
            <Kaart>
              <Rij
                label="Skin"
                waarde={skins[settings.skin]}
                onClick={() => duw({ id: "skin-keuze" })}
              />
              <Rij label="Kleurmodus" waarde={THEMA_OPTIES.find(optie => optie.id === settings.theme)?.label ?? "Systeem"}
                onClick={() => duw({ id: "weergave-keuze" })} />
              <Rij label="Notitie" waarde={notitieFontLabel(settings.notitieFont)}
                onClick={() => duw({ id: "notitie" })} />
              {isGskin2(settings.skin) && (
                <Rij label="Vooruitblik op dit apparaat" waarde={desktop && settings.hermesAan ? "Hermes" : engines[settings.lokaleEngine]}
                  onClick={() => duw({ id: desktop && settings.hermesAan ? "agents" : "lokale-engine" })} />
              )}
              <Rij
                label="Weggewerkt"
                waarde={settings.toonWeggewerkt ? "Toon" : "Verberg"}
                onClick={() => duw({ id: "weggewerkt-keuze" })}
              />
              <Rij label="Temperatuur" waarde={settings.units === "c" ? "Celsius" : "Fahrenheit"} onClick={() => duw({ id: "temperatuur-keuze" })} />
              <Rij label="Tekst zoom" waarde={`${settings.zoom}%`} onClick={() => duw({ id: "zoom" })} />
              <Rij
                label="Weerlocatie"
                waarde={settings.locationMode === "auto" ? "Detecteer" : settings.city || "Gebruik een stad"}
                onClick={() => duw({ id: "weerlocatie-keuze" })}
              />
            </Kaart>
          </Scherm>
        );
      case "kaart":
        return <Scherm titel="Kaart" onTerug={terug}>
          <KaartZoomInstellingen key={account?.email??""} account={account?.email??""}/>
          <KaartPaletPicker account={account?.email??""} theme={settings.theme}/>
        </Scherm>;
      case "notitie":
        return (
          <Scherm titel="Notitie" onTerug={terug}>
            <Kaart>
              <Rij label="Font" waarde={notitieFontLabel(settings.notitieFont)}
                onClick={() => duw({ id: "notitie-font" })} />
              <Rij label="Tekstgrootte" waarde={`${settings.notitieTekstgrootte}%`}
                onClick={() => duw({ id: "notitie-tekstgrootte" })} />
            </Kaart>
            <p className="mt-3 px-1 text-[12px] leading-5 text-[var(--muted)]">
              Kies het lettertype en de tekstgrootte voor de tekst op je post-it-notities.
            </p>
          </Scherm>
        );
      case "notitie-font":
        return (
          <Scherm titel="Font" onTerug={terug}>
            <Kaart>
              {NOTITIE_FONTS.map((font) => (
                <KeuzeRij key={font.id} label={font.label} gekozen={settings.notitieFont === font.id}
                  stijl={{ fontFamily: notitieFontFamilie(font.id), fontSize: "20px", lineHeight: 1.2 }}
                  onClick={() => updateSettings({ notitieFont: font.id })} />
              ))}
            </Kaart>
            <p className="mt-3 px-1 text-[12px] leading-5 text-[var(--muted)]">
              Het gekozen font wordt gebruikt voor alle post-it-notities.
            </p>
          </Scherm>
        );
      case "notitie-tekstgrootte":
        return (
          <Scherm titel="Tekstgrootte" onTerug={terug}>
            <Kaart>
              <div className="px-4 py-4">
                <input
                  type="range"
                  min={80}
                  max={150}
                  step={5}
                  value={settings.notitieTekstgrootte}
                  onChange={(event) => updateSettings({ notitieTekstgrootte: Number(event.target.value) })}
                  aria-label="Tekstgrootte post-it-notities"
                  className="w-full accent-[var(--blue)]"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[var(--muted)] tabular-nums">
                  {[80, 100, 120, 150].map((procent) => (
                    <span key={procent}>{procent}%</span>
                  ))}
                </div>
                <p className="mt-3 text-center text-[15px] font-semibold text-[var(--ink)] tabular-nums">
                  {settings.notitieTekstgrootte}%
                </p>
              </div>
            </Kaart>
            <p className="mt-3 px-1 text-[12px] leading-5 text-[var(--muted)]">
              Hiermee pas je de tekstgrootte op alle post-it-notities aan; handgeschreven fonts verschillen namelijk in grootte.
            </p>
          </Scherm>
        );
      case "weergave-keuze":
        return (
          <Scherm titel="Kleurmodus" onTerug={terug}>
            <Kaart>
              {THEMA_OPTIES.map((optie) => (
                <KeuzeRij
                  key={optie.id}
                  label={optie.label}
                  gekozen={settings.theme === optie.id}
                  onClick={() => updateSettings({ theme: optie.id })}
                />
              ))}
            </Kaart>
          </Scherm>
        );
      case "lokale-engine":
        return (
          <Scherm titel="Lokale AI" onTerug={terug}>
            <Kaart>
              {(Object.keys(engines) as Engine[]).map(engine => (
                <KeuzeRij key={engine} label={engines[engine]} gekozen={settings.lokaleEngine === engine}
                  onClick={() => updateSettings({ lokaleEngine: engine })} />
              ))}
            </Kaart>
            <p className="mt-3 text-[12px] text-[var(--muted)]">
              Start de gekozen server op deze Mac. Als die niet bereikbaar is, gebruikt Vooruitblik de bestaande regels.
            </p>
          </Scherm>
        );
      case "skin-keuze":
        return (
          <Scherm titel="Skin" onTerug={terug}>
            <Kaart>
              {(breedPlatform||isGskin2(settings.skin) ? ["gskin2", "minimal"] as const : ["cards", "dashboard"] as const).map(skin => (
                <KeuzeRij key={skin} label={skins[skin]} gekozen={settings.skin === skin}
                  onClick={() => {
                    if (settings.skin === skin) return;
                    if (!breed&&(skin === "cards") !== (settings.skin === "cards")) hervatNaSkin = { id: "skin-keuze" };
                    updateSettings({ skin });
                  }} />
              ))}
            </Kaart>
          </Scherm>
        );
      case "weggewerkt-keuze":
        return (
          <Scherm titel="Weggewerkt" onTerug={terug}>
            <div className="weggewerkt-kader">
              <div className="atelier-rail weggewerkt-preview">
                <WeggewerktKaart />
              </div>
            </div>
            <div style={{ marginTop: 50 }}>
              <Kaart>
                <KeuzeRij label="Toon" gekozen={settings.toonWeggewerkt} onClick={() => updateSettings({ toonWeggewerkt: true })} />
                <KeuzeRij label="Verberg" gekozen={!settings.toonWeggewerkt} onClick={() => updateSettings({ toonWeggewerkt: false })} />
              </Kaart>
            </div>
          </Scherm>
        );
      case "temperatuur-keuze":
        return (
          <Scherm titel="Temperatuur" onTerug={terug}>
            <Kaart>
              <KeuzeRij
                label="Celsius"
                gekozen={settings.units === "c"}
                onClick={() => updateSettings({ units: "c" })}
              />
              <KeuzeRij
                label="Fahrenheit"
                gekozen={settings.units === "f"}
                onClick={() => updateSettings({ units: "f" })}
              />
            </Kaart>
          </Scherm>
        );
      case "weerlocatie-keuze":
        return (
          <Scherm titel="Weerlocatie" onTerug={terug}>
            <Kaart>
              <KeuzeRij
                label="Detecteer"
                gekozen={settings.locationMode === "auto"}
                onClick={() => updateSettings({ locationMode: "auto" })}
              />
              <KeuzeRij
                label="Gebruik een stad"
                gekozen={settings.locationMode === "city"}
                onClick={() => updateSettings({ locationMode: "city" })}
              />
            </Kaart>
            {settings.locationMode === "city" ? (
              <div className="mt-5">
                <Field label="Stad">
                  <input
                    value={settings.city}
                    placeholder="Stadsnaam"
                    onChange={(event) => updateSettings({ city: event.target.value })}
                    className={inputClass}
                  />
                </Field>
              </div>
            ) : null}
          </Scherm>
        );
      case "assistent":
        if(breed&&!desktop)return <div className="focus-settings-stack"><DesktopGroep titel="Assistent"><DesktopRij icon="spark" label="Karakter en gesprekken" sub="Lokale configuratie van Sam" value="Mac-app"/><DesktopRij icon="audio" label="Stem en gesprekken" value="Mac-app"/></DesktopGroep><DesktopGroep titel="Gedrag"><DesktopRij icon="spark" label="Persoonlijke voorkeuren" sub="Bestaande accountinstellingen" onClick={()=>duw({id:"persoonlijk"})}/></DesktopGroep></div>;
        if(breed)return <div className="focus-settings-tilegrid"><div className="focus-settings-stack"><SamInstellingen openKarakter showLinks={false} onAgent={()=>duw({id:"hermes"})} onStem={()=>duw({id:"phonic-gesprek"})}/><DesktopGroep titel="Gedrag"><DesktopRij icon="spark" label="Werkafspraken" sub="Hoe Sam handelt en prioriteert · ook nieuwe lokale afspraken" onClick={()=>duw({id:"persoonlijk"})}/></DesktopGroep></div><div className="focus-settings-stack"><PhonicInstellingen view="conversation"/></div></div>;
        return <Scherm titel="Assistent" onTerug={terug}><SamInstellingen onAgent={()=>duw({id:"agents"})} onStem={()=>duw({id:"phonic"})}/></Scherm>;
      case "brein":
        return <Scherm titel="Het Brein" onTerug={terug}><BreinInstellingen/></Scherm>;
      case "agents":
        if(breed&&!desktop)return <div className="focus-settings-stack"><DesktopGroep titel="Agentkantoor"><div className="focus-settings-cardpad"><p className="text-[14px] leading-6 text-[var(--muted)]">Het live agentkantoor en de specialist-instructies worden beheerd in de Mac-app.</p></div></DesktopGroep><DesktopGroep titel="Mailtriage"><DesktopRij icon="cpu" label="Provider" value={providerLabel} onClick={()=>duw({id:"provider-keuze"})}/><DesktopRij icon="mail" label="Mailgeheugen" onClick={()=>duw({id:"mail-geheugen"})}/></DesktopGroep></div>;
        if(breed)return <HermesOffice onSam={()=>duw({id:"assistent"})}/>;
        return <Scherm titel="Agents" onTerug={terug}><AgentInstellingen provider={providerLabel} onProvider={()=>duw({id:"provider-keuze"})} onVoorkeuren={()=>duw({id:"persoonlijk"})} onAssistent={()=>duw({id:"assistent"})} onHermes={()=>duw({id:"hermes"})} onPhonic={()=>duw({id:"phonic"})}/></Scherm>;
      case "opdrachten":
        return breed&&desktop?<HermesAssignments reference={pagina.reference}/>:<Scherm titel="Opdrachten" onTerug={terug}><p>Het lokale opdrachtenregister is beschikbaar in Focus voor Mac.</p></Scherm>;
      case "logboek":
        return breed&&desktop?<HermesOfficeLog onOpenAssignment={reference=>duw({id:"opdrachten",reference})}/>:<Scherm titel="Logboek" onTerug={terug}><p>Het lokale logboek is beschikbaar in Focus voor Mac.</p></Scherm>;
      case "hermes":
        return <Scherm titel="Hermes" onTerug={terug}><HermesAgentInstellingen onBrein={()=>duw({id:"brein"})}/></Scherm>;
      case "phonic":
        if(breed)return <Scherm titel="Phonic · Account en budget" onTerug={terug}><PhonicInstellingen view="account"/></Scherm>;
        return <Scherm titel="Phonic" onTerug={terug}><PhonicMenu onDashboard={()=>duw({id:"phonic-dashboard"})} onInstellingen={()=>duw({id:"phonic-instellingen"})}/></Scherm>;
      case "phonic-dashboard":
        if(breed)return <Scherm titel="Phonic · Account en budget" onTerug={terug}><PhonicInstellingen view="account"/></Scherm>;
        return <Scherm titel="Dashboard" onTerug={terug}><PhonicInstellingen view="dashboard"/></Scherm>;
      case "phonic-instellingen":
        if(breed)return <Scherm titel="Stem en gesprekken" onTerug={terug}><PhonicInstellingen view="conversation"/></Scherm>;
        return <Scherm titel="Instellingen" onTerug={terug}><PhonicInstellingen view="settings"/></Scherm>;
      case "provider-keuze": {
        const provider = server?.providers?.[selectedProvider];
        const defaults = PROVIDER_DEFAULTS[selectedProvider];
        return (
          <Scherm titel="Provider" onTerug={terug}>
            <Kaart>
              {PROVIDER_OPTIONS.map((optie) => (
                <KeuzeRij
                  key={optie.id}
                  label={optie.label}
                  gekozen={selectedProvider === optie.id}
                  onClick={() => {
                    setSelectedProvider(optie.id);
                    pasProviderToe(optie.id, server?.providers?.[optie.id]);
                  }}
                />
              ))}
            </Kaart>

            {/* Zelfde inspringing als de rijen in de kaart erboven, met wat
                ruimte ertussen zodat het een eigen blok lijkt. */}
            <div className="mt-6 space-y-6 px-4">
              <Field label="API-sleutel">
                <div className="flex items-end gap-2">
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder={provider?.apiKeySet ? "••••••••••••" : defaults?.placeholder ?? ""}
                    autoComplete="off"
                    className={`${inputClass} flex-1`}
                  />
                </div>
                <p className="mt-1.5 text-[12px] text-[var(--muted)]">
                  {provider?.apiKeySet ? "Sleutel aanwezig" : "Nog geen sleutel"}
                </p>
              </Field>
              <Field label="Model">
                <input
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  className={`${inputClass} ${monoClass}`}
                  placeholder={defaults?.model ?? ""}
                />
              </Field>
              <button type="button" onClick={() => void slaProviderOp()} disabled={saving} className={primaryClass}>
                Opslaan
              </button>
            </div>
          </Scherm>
        );
      }
      case "status":
        return (
          <Scherm titel="Status" onTerug={terug}>
            {/* De box met de onderdelen die we monitoren; bovenaan de triage,
                met een groen lampje zolang de laatste run goed liep. */}
            <div className="mt-4">
              <Kaart>
                <button
                  type="button"
                  onClick={() => duw({ id: "triage" })}
                  className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left"
                >
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: triageOk ? "var(--dot-green)" : "var(--dot-orange)" }}
                  />
                  <span className="min-w-0 flex-1 text-[15.5px] text-[var(--ink)] max-md:text-[16px]">Mail Triage</span>
                  <span className="max-w-[46%] shrink-0 truncate text-[14px] text-[var(--muted)]">{triageStand}</span>
                  <Chevron />
                </button>
                {metrics.map((metriek) => (
                  <button
                    key={metriek.id}
                    type="button"
                    onClick={() => duw({ id: "status-metric", metric: metriek.id })}
                    className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left"
                  >
                    <span
                      aria-hidden
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: metriek.ok ? "var(--dot-green)" : "var(--dot-orange)" }}
                    />
                    <span className="min-w-0 flex-1 text-[15.5px] text-[var(--ink)] max-md:text-[16px]">{metriek.label}</span>
                    <span className="max-w-[46%] shrink-0 truncate text-[14px] text-[var(--muted)]">{metriek.waarde}</span>
                    <Chevron />
                  </button>
                ))}
              </Kaart>
            </div>

            {/* Verwerkt onder de box met de onderdelen. */}
            <div className="mt-4">
              <Kaart>
                <MenuRij icoon="done" label="Verwerkt" onClick={() => duw({ id: "verwerkt" })} />
                {!breed&&<MenuRij icoon="done" label="Mailgeheugen" onClick={() => duw({ id: "mail-geheugen" })} />}
              </Kaart>
            </div>
          </Scherm>
        );
      case "triage":
        return (
          <Scherm titel="Mail Triage" onTerug={terug}>
            <AgentView ingebed />
          </Scherm>
        );
      case "zoom": {
        // Een echte regel uit Focus als voorbeeld, zodat je ziet wat de zoom doet.
        const voorbeeld = inbox.items.find((item) => !item.archivedAt && !item.savedAt) ?? inbox.items[0] ?? null;
        return (
          <Scherm titel="Tekst zoom" onTerug={terug}>
            <div className="px-1">
              <input
                type="range"
                min={80}
                max={120}
                step={10}
                value={settings.zoom}
                onChange={(event) => updateSettings({ zoom: Number(event.target.value) })}
                aria-label="Tekstzoom"
                className="w-full accent-[var(--blue)]"
              />
              <div className="mt-1 flex justify-between text-[11px] text-[var(--muted)] tabular-nums">
                {[80, 90, 100, 110, 120].map((procent) => (
                  <span key={procent}>{procent}%</span>
                ))}
              </div>
            </div>

            <p className="mt-6 mb-2 px-1 text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
              Voorbeeld
            </p>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4">
              {voorbeeld ? (
                <MobieleLijst items={[voorbeeld]} now={new Date()} timeZone={timeZoneOf()} onOpen={() => undefined} />
              ) : (
                <p className="py-6 text-center text-[14px] text-[var(--muted)]">Geen bericht om te tonen.</p>
              )}
            </div>
            <p className="mt-3 px-1 text-[12px] leading-5 text-[var(--muted)]">
              De zoom geldt voor tekst op de pagina's, in de instellingen, de notificaties en de panelen — niet voor
              de menubalk of de knoppen.
            </p>
          </Scherm>
        );
      }
      case "persoonlijk":
        return <Scherm titel="Persoonlijke voorkeuren" onTerug={terug}><PersoonlijkeInstellingen /></Scherm>;
      case "mail-geheugen":
        return <Scherm titel="Mailgeheugen" onTerug={terug}><MailVoorkeuren /></Scherm>;
      case "verwerkt":
        return (
          <Scherm titel="Verwerkt" onTerug={terug} zonderKopMarge>
            <VerwerkteLijst plakkerig plakTop="calc(var(--bovenmarge, 0px) + var(--atelier-topbalk, 0px) + 14px + var(--scherm-kop-hoogte, 64px))" />
          </Scherm>
        );
      case "status-metric": {
        const metriek = metrics.find((item) => item.id === pagina.metric);
        return (
          <Scherm titel={metriek?.label ?? "Status"} onTerug={terug}>
            {metriek ? (
              <Kaart>
                <div className="flex items-center gap-2 px-4 py-3.5">
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: metriek.ok ? "var(--dot-green)" : "var(--dot-orange)" }}
                  />
                  <p className="text-[15px] font-semibold text-[var(--ink)]">{metriek.waarde}</p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-[14px] leading-6 text-[var(--muted)]">{metriek.detail}</p>
                  <p className="mt-2 text-[14px] leading-6 text-[var(--ink)]">{metriek.uitleg}</p>
                </div>
              </Kaart>
            ) : null}
          </Scherm>
        );
      }
    }
  }

  function rootInhoud() {
    return (
      <>
        {/* 20 px lucht boven de foto en 50 px extra tussen het e-mailadres en
            de kaart eronder. */}
        <div className={`flex flex-col items-center ${embedded ? "pt-4 pb-8" : "pt-[52px] pb-[58px]"}`}>
          <div className="h-[88px] w-[88px] overflow-hidden rounded-full bg-[var(--glass-bg-soft)]">
            {account?.image && !fotoKapot ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={account.image}
                alt=""
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
                onError={() => setFotoKapot(true)}
              />
            ) : (
              <div className="grid h-full w-full place-items-center text-[28px] font-semibold text-[var(--muted)]">
                {initialen || "?"}
              </div>
            )}
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[20px] font-semibold text-[var(--ink)]">
            {naam}
            {/* Blauw vinkje: dit account is via Google gekoppeld en geverifieerd. */}
            {account?.email ? <VerifiedBadge /> : null}
          </p>
          {account?.email ? <p className="mt-0.5 text-[13px] text-[var(--muted)]">{account.email}</p> : null}
          <form action={signOutOfDashboard} className="mt-2">
            <button
              type="submit"
              className="glass-chip focus-ring rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[var(--ink)]"
            >
              Uitloggen
            </button>
          </form>
        </div>

        <Kaart>
          <MenuRij icoon="user" label="Accounts" onClick={() => duw({ id: "account" })} />
          <MenuRij icoon="display" label="Weergave" onClick={() => duw({ id: "weergave" })} />
          <MenuRij icoon="display" label="Thuis" onClick={() => duw({ id: "thuis" })} />
          <MenuRij icoon="agent" label="Agents" onClick={() => duw({ id: "agents" })} />
          {desktop && <><MenuRij icoon="agent" label="Assistent" onClick={() => duw({ id: "assistent" })} /><MenuRij icoon="agent" label="Het Brein" onClick={() => duw({ id: "brein" })} /></>}
          <MenuRij icoon="status" label="Status" onClick={() => duw({ id: "status" })} />
        </Kaart>
      </>
    );
  }

  function openModal(soort: "naam" | "roepnaam") {
    setConcept(soort === "naam" ? profiel.emailName : profiel.displayName);
    setModal(soort);
  }

  const naamModal=(
      <Modal
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
        title={modal === "naam" ? "Naam" : "Roepnaam"}
        beschrijving={
          modal === "naam" ? "Zo onderteken je je mails." : "Zo spreekt de app je aan."
        }
      >
        <div className="pt-2">
          <Field label={modal === "naam" ? "Naam (voor e-mail)" : "Roepnaam"}>
            <input
              autoFocus
              value={concept}
              onChange={(event) => setConcept(event.target.value)}
              onBlur={() => void slaProfielOp()}
              placeholder={modal === "naam" ? "John Doe" : "John"}
              aria-label={modal === "naam" ? "Naam" : "Roepnaam"}
              className={inputClass}
            />
          </Field>
        </div>
      </Modal>
  );
  if(breed&&huidig){
    const root=desktopSettingsRoot(huidig.id),subpagina=huidig.id!==root;
    const titel=huidig.id==="status-metric"?metrics.find(m=>m.id===huidig.metric)?.label??"Systeem":paginaTitel[huidig.id];
    return <DesktopInstellingenContext.Provider value={subpagina?"detail":"root"}><DesktopSettingsFrame root={root} titel={titel} subpagina={subpagina} naam={profiel.displayName||(account?.name??"").trim().split(/\s+/)[0]||naam} initialen={initialen} foto={account?.image??null} geverifieerd={!!account?.email} thema={settings.theme} native={desktop} onRoot={kiesDesktopRoot} onTerug={terug} onKleurmodus={()=>duw({id:"weergave-keuze"})}>
      {inhoud(huidig)}{notice&&<p role="status" className="rounded-xl bg-[var(--blue-soft)] px-3 py-2 text-[13px] text-[var(--blue)]">{notice}</p>}
    </DesktopSettingsFrame>{naamModal}</DesktopInstellingenContext.Provider>;
  }
  return (
    <InstellingenEmbedContext.Provider value={embedded}>
    {/* Op desktop een ruime marge links en rechts (200 px) in plaats van de
        standaard paginamarge. In het documentvel bestaat die marge al uit de
        vel-padding. */}
    <div ref={schermRef} className={`${embedded ? "instellingen-embedded" : `${PAGINA_VAK} md:px-[200px]`} instellingen-pagina overflow-x-clip`}>
      {/* Eén beweging, zonder kopie van de oude pagina: de nieuwe schuift van
          rechts naar binnen (openen) of van links terug (terug). */}
      <motion.div
        key={huidig ? `${huidig.id}-${"metric" in huidig ? huidig.metric : ""}` : "root"}
        initial={eersteRender.current ? false : { x: richting === "vooruit" ? "100%" : "-30%" }}
        animate={{ x: 0 }}
        transition={{ duration: 0.26, ease: [0.32, 0.72, 0, 1] }}
      >
        {inhoud(huidig)}
        {notice ? (
          <p className="mt-4 rounded-xl bg-[var(--blue-soft)] px-3 py-2 text-[13px] text-[var(--blue)]">{notice}</p>
        ) : null}
      </motion.div>

      {naamModal}
    </div>
    </InstellingenEmbedContext.Provider>
  );
}

function KaartZoomInstellingen({account}:{account:string}){
 const [zoom,zetZoom]=useState<KaartZoom>(()=>leesKaartZoom(account));
 useEffect(()=>{zetZoom(leesKaartZoom(account));const wijzig=(e:Event)=>{const v=(e as CustomEvent<KaartZoomEvent>).detail;if(v?.account?.trim().toLowerCase()===account.trim().toLowerCase())zetZoom(v.zoom);};window.addEventListener(KAART_ZOOM_EVENT,wijzig);return()=>window.removeEventListener(KAART_ZOOM_EVENT,wijzig);},[account]);
 return <DesktopGroep titel="Zoomniveau"><div className="space-y-5 px-4 py-4">{([['rust','Rustweergave'],['straat','Stratenweergave']] as const).map(([veld,label])=>{return <div key={veld}><label htmlFor={`kaart-zoom-${veld}`} className="block text-[14px] font-medium text-[var(--ink)]">{label}</label><input id={`kaart-zoom-${veld}`} type="range" min={0} max={KAART_ZOOM_SLIDER_MAX} step={1} value={positieVoorKaartZoom(veld,zoom[veld])} aria-valuetext={`${zoom[veld].toLocaleString('nl-NL')} kilometer hoogte`} disabled={!account} onChange={event=>{const volgende={...zoom,[veld]:kaartZoomVoorPositie(veld,Number(event.target.value))};zetZoom(volgende);bewaarKaartZoom(account,volgende);}} className="mt-3 w-full accent-[var(--atelier-accent,var(--blue))]"/><div className="mt-1 flex justify-between text-[11px] text-[var(--muted)]"><span>Uitgezoomd</span><span>Ingezoomd</span></div></div>})}</div></DesktopGroep>;
}

function DesktopGroep({titel,children}:{titel:string;children:React.ReactNode}){
  return <section><h2 className="focus-settings-section-title">{titel}</h2><div className="focus-settings-card">{children}</div></section>;
}
function DesktopRij({icon,label,sub,value,onClick}:{icon:Parameters<typeof DesktopSettingsIconView>[0]["icon"];label:string;sub?:string;value?:string;onClick?:()=>void}){
  const delen=<><span className="focus-settings-iconbox"><DesktopSettingsIconView icon={icon} size={18}/></span><span className="focus-settings-rowcopy"><strong>{label}</strong>{sub&&<small>{sub}</small>}</span>{value&&<span className="focus-settings-rowvalue">{value}</span>}{onClick&&<ChevronRight size={15} strokeWidth={1.6} aria-hidden/>}</>;
  return onClick?<button type="button" className="focus-settings-row focus-ring" onClick={onClick}>{delen}</button>:<div className="focus-settings-row">{delen}</div>;
}
/** Kop van een ingeschoven scherm: glazen terugknop links, titel ernaast. */
function Scherm({ titel, onTerug, children, zonderKopMarge = false }: { titel: string; onTerug: () => void; children: React.ReactNode; zonderKopMarge?: boolean }) {
  const ingebed = useContext(InstellingenEmbedContext);
  const desktop=useContext(DesktopInstellingenContext);
  if(desktop)return <div className={desktop==="detail"?"focus-settings-detail":"focus-settings-stack"}>{children}</div>;
  return (
    <>
      <SchermKop
        titel={titel}
        onTerug={onTerug}
        plakkerig={!ingebed}
        plakMarge={ingebed ? 0 : 14}
        plakTop={ingebed ? undefined : "calc(var(--bovenmarge, 0px) + var(--atelier-topbalk, 0px) + 14px)"}
      />
      {/* Zelfde ruimte onder de kop als de losse rechterpagina's, zodat de
          eerste regel niet in de fade hangt. Op Verwerkt staat de tabselector
          direct onder de kop. */}
      <div className={zonderKopMarge ? "" : "mt-[19px] md:mt-[34px]"}>{children}</div>
    </>
  );
}

/** De kaart met rijen waar een haarlijn tussen staat. */
function Kaart({ children }: { children: React.ReactNode }) {
  return (
    <div className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
      {children}
    </div>
  );
}

/** Rij met icoon, label en pijl (voor het hoofdmenu). */
function MenuRij({ icoon, label, onClick }: { icoon: NavIconNaam | "socialit"; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left">
      <span className="grid w-6 shrink-0 place-items-center text-[var(--muted)]">
        {icoon === "socialit" ? <XLogo size={17} /> : <NavIcon name={icoon} active size={19} stroke={1.8} />}
      </span>
      <span className="min-w-0 flex-1 truncate text-[15.5px] text-[var(--ink)] max-md:text-[16px]">{label}</span>
      <Chevron />
    </button>
  );
}

/** Rij met een waarde rechts en een pijl; zonder onClick is hij stil. */
function Rij({
  label,
  waarde,
  onClick,
  pijl = true,
  waardePast = false,
  schakelaar,
}: {
  label: string;
  waarde?: string;
  onClick?: () => void;
  pijl?: boolean;
  /** Laat de waarde afbreken over twee regels in plaats van afkappen met "...". */
  waardePast?: boolean;
  schakelaar?: boolean;
}) {
  const inhoud = (
    <>
      <span className="min-w-0 flex-1 truncate text-[15.5px] text-[var(--ink)] max-md:text-[16px]">{label}</span>
      {waarde ? (
        <span
          className={
            waardePast
              ? "max-w-[60%] min-w-0 shrink-0 text-right text-[14px] leading-snug text-[var(--muted)] max-md:text-[15px]"
              : "max-w-[46%] shrink-0 truncate text-[14px] text-[var(--muted)] max-md:text-[15px]"
          }
        >
          {waarde}
        </span>
      ) : null}
      {pijl ? <Chevron /> : null}
    </>
  );
  if (!onClick) {
    return <div className="flex w-full items-center gap-3 px-4 py-3.5 text-left">{inhoud}</div>;
  }
  return (
    <button type="button" onClick={onClick} role={schakelaar === undefined ? undefined : "switch"} aria-label={schakelaar === undefined ? undefined : label} aria-checked={schakelaar} className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left">
      {inhoud}
    </button>
  );
}

/** Keuzerij: rechts een vinkje als deze optie gekozen is. */
function KeuzeRij({ label, gekozen, onClick, stijl }: { label: string; gekozen: boolean; onClick: () => void; stijl?: React.CSSProperties }) {
  return (
    <button type="button" onClick={onClick} className="focus-ring flex w-full items-center gap-3 px-4 py-3.5 text-left">
      <span className="min-w-0 flex-1 truncate text-[15.5px] text-[var(--ink)] max-md:text-[16px]" style={stijl}>{label}</span>
      {gekozen ? <Vinkje /> : null}
    </button>
  );
}

function Chevron() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-[var(--faint)]"
    >
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}

function PijlKant() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m15 5-7 7 7 7" />
    </svg>
  );
}

function Vinkje() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-[var(--ink)]"
    >
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-semibold text-[var(--muted)] max-md:text-[13px]">{label}</span>
      {children}
    </label>
  );
}

// Zelfde veldstijl als de agenda-sheet: alleen een lijn onder het veld.
const inputClass = "veld-underline h-9 px-0 py-0 text-[15px] text-ink";

function GroenVinkje({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--dot-green)] text-white ring-1 ring-black/10"
    >
      <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.6 6.2 5 8.6l4.4-5" />
      </svg>
    </span>
  );
}

function AfvalkalenderSectie() {
  const { settings, updateSettings,account,desktop,afvalSessieActief,zetAfvalWebSessie } = useApp();
  const [url, zetUrl] = useState(settings.afvalUrl ?? "");
  const [postcode, zetPostcode] = useState(settings.afvalPostcode ?? "");
  const [huisnummer, zetHuisnummer] = useState(settings.afvalHuisnummer ?? "");
  const [bakken, zetBakken] = useState<AfvalBakId[]>(() => [...(settings.afvalBakken ?? [])]);
  const [controle, zetControle] = useState<{ urlOk: boolean; adres: string | null; sleutel: string }>({
    urlOk: false,
    adres: null,
    sleutel: "",
  });
  const [afspraken, zetAfspraken] = useState<AfvalAfspraak[]>([]);
  const [agendaBezig, zetAgendaBezig] = useState(false);
  const [agendaFout, zetAgendaFout] = useState(false);
  const [agendaPoging, zetAgendaPoging] = useState(0);
  const [bezig, zetBezig] = useState(false);
  const [melding, zetMelding] = useState("");
  const gewijzigd = useRef(false);
  const invoerSleutel = `${url.trim()}|${postcode.trim()}|${huisnummer.trim()}`;
  const actueleInvoer=useRef("");actueleInvoer.current=invoerSleutel+"|"+bakken.join(",");

  // De accountinstellingen kunnen na het openen van dit scherm binnenkomen.
  // Zolang de gebruiker hier nog niets heeft getypt, nemen we ze over.
  useEffect(() => {
    if (gewijzigd.current) return;
    zetUrl(settings.afvalUrl ?? "");
    zetPostcode(settings.afvalPostcode ?? "");
    zetHuisnummer(settings.afvalHuisnummer ?? "");
    zetBakken([...(settings.afvalBakken ?? [])]);
  }, [settings.afvalUrl, settings.afvalPostcode, settings.afvalHuisnummer, settings.afvalBakken]);

  const controleer = useCallback(async (
    waarden: { url: string; postcode: string; huisnummer: string },
    signaal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ url: waarden.url.trim() || AFVAL_STANDAARD_URL });
    if (waarden.postcode.trim()) params.set("postcode", waarden.postcode.trim());
    if (waarden.huisnummer.trim()) params.set("huisnummer", waarden.huisnummer.trim());
    const response = await fetch("/api/afvalkalender/controle?" + params, { signal: signaal, cache: "no-store" });
    if (!response.ok) throw new Error("Controle mislukt.");
    const data = await response.json().catch(() => null) as { urlOk?: boolean; adres?: string | null } | null;
    return {
      urlOk: Boolean(data?.urlOk),
      adres: typeof data?.adres === "string" ? data.adres : null,
    };
  }, []);

  useEffect(() => {
    const sleutel = invoerSleutel;
    zetControle({ urlOk: false, adres: null, sleutel });
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void controleer({ url, postcode, huisnummer }, controller.signal)
        .then((resultaat) => {
          if (!controller.signal.aborted) zetControle({ ...resultaat, sleutel });
        })
        .catch(() => {
          if (!controller.signal.aborted) zetControle({ urlOk: false, adres: null, sleutel });
        });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, postcode, huisnummer, controleer, invoerSleutel]);

  const bakkenSleutel = bakken.join(",");
  useEffect(() => {
    const veldenCompleet = Boolean(postcode.trim() && huisnummer.trim() && bakkenSleutel);
    if (!veldenCompleet || controle.sleutel !== invoerSleutel || !controle.urlOk || !controle.adres) {
      zetAfspraken([]);
      zetAgendaBezig(false);
      zetAgendaFout(false);
      return;
    }
    const controller = new AbortController();
    let timer = 0;
    let pogingen = 0;
    zetAgendaBezig(true);
    zetAgendaFout(false);
    const laad = () => {
      const params = new URLSearchParams({
        url: url.trim() || AFVAL_STANDAARD_URL,
        postcode: postcode.trim(),
        huisnummer: huisnummer.trim(),
        bakken: bakkenSleutel,
      });
      fetch("/api/afvalkalender/agenda?" + params, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("Agenda mislukt.");
          return response.json();
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          zetAfspraken(Array.isArray(data?.afspraken) ? data.afspraken : []);
          zetAgendaFout(false);
          zetAgendaBezig(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          if (pogingen++ < 1) {
            timer = window.setTimeout(laad, 800);
            return;
          }
          zetAfspraken([]);
          zetAgendaFout(true);
          zetAgendaBezig(false);
        });
    };
    timer = window.setTimeout(laad, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, postcode, huisnummer, bakkenSleutel, invoerSleutel, controle.sleutel, controle.urlOk, controle.adres, agendaPoging]);

  async function opslaan() {
    if (bezig) return;
    zetBezig(true);
    zetMelding("");
    const waarden = { url: url.trim(), postcode: postcode.trim(), huisnummer: huisnummer.trim(), bakken: [...bakken] };
    const lokaleKeuze=()=>{
      if(!desktop||!account?.email||!hvcConfig(waarden))return false;
      if(!bewaarHvcLokaal(account.email,waarden))return false;
      updateSettings({afvalUrl:waarden.url,afvalPostcode:waarden.postcode,afvalHuisnummer:waarden.huisnummer,afvalBakken:waarden.bakken});
      gewijzigd.current=false;zetMelding("Op deze Mac bewaard voor HVC; accountopslag tijdelijk niet bereikbaar.");return true;
    };
    try {
      const zend = () => fetch("/api/afvalkalender/instellingen", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(waarden),
      });
      let response = await zend();
      // Eén herkansing bij een tijdelijke opslagfout op de server.
      if (desktop && response.status === 503) response = await zend();
      const data = (await response.json().catch(() => null)) as (AfvalInstellingen & { error?: string }) | null;
      if (!response.ok || !data) {
        if(response.status>=500&&lokaleKeuze())return;
        if(!desktop&&response.status===503){
          // Reuse the official validation for precisely this explicitly saved
          // input. Do not retain an unconfirmed address, or a stale edit.
          if(actueleInvoer.current!==invoerSleutel+"|"+waarden.bakken.join(","))return;
          const tijdelijk=tijdelijkeAfvalKeuze(account?.email??"",waarden,controle,response.status);
          if(tijdelijk&&zetAfvalWebSessie(tijdelijk,account?.email??"")){
            gewijzigd.current=false;
            zetMelding("Actief op de tijdlijn zolang deze pagina open is. Niet opgeslagen in je account.");return;
          }
          zetMelding("Accountopslag tijdelijk niet bereikbaar. Controleer of het adres gevonden is en klik opnieuw op Opslaan.");return;
        }
        zetMelding(typeof data?.error === "string" ? data.error : "Opslaan van de afvalkalender-instellingen is mislukt.");
        return;
      }
      if(desktop&&account?.email)bewaarHvcLokaal(account.email,data);
      if(!desktop&&!zetAfvalWebSessie(null,account?.email??""))return;
      updateSettings({
        afvalUrl: data.url,
        afvalPostcode: data.postcode,
        afvalHuisnummer: data.huisnummer,
        afvalBakken: data.bakken,
      });
      zetUrl(data.url);
      zetPostcode(data.postcode);
      zetHuisnummer(data.huisnummer);
      zetBakken([...data.bakken]);
      gewijzigd.current = false;
      const resultaat = await controleer({ url: data.url, postcode: data.postcode, huisnummer: data.huisnummer });
      zetControle({ ...resultaat, sleutel: `${data.url}|${data.postcode}|${data.huisnummer}` });
      if (!resultaat.urlOk) zetMelding("De URL van de afvalkalender kon niet worden gelezen.");
      else if (data.postcode && data.huisnummer && !resultaat.adres) {
        zetMelding("Geen adres gevonden voor deze postcode en dit huisnummer.");
      } else zetMelding("Opgeslagen.");
    } catch (error) {
      if(!lokaleKeuze())zetMelding(error instanceof Error ? error.message : "De afvalkalender kon niet worden gecontroleerd.");
    } finally {
      zetBezig(false);
    }
  }

  const maanden: { sleutel: string; titel: string; items: AfvalAfspraak[] }[] = [];
  for (const afspraak of afspraken) {
    const sleutel = afspraak.datum.slice(0, 7);
    const laatste = maanden[maanden.length - 1];
    if (laatste?.sleutel === sleutel) laatste.items.push(afspraak);
    else maanden.push({ sleutel, titel: afvalMaandTitel(afspraak.datum), items: [afspraak] });
  }

  return (
    <>
    <Kaart>
      <div className="space-y-4 px-4 py-4">
        <div>
          <h2 className="text-[15.5px] font-semibold text-[var(--ink)]">Afvalkalender</h2>
          <p className="mt-1 text-[12.5px] leading-5 text-[var(--muted)]">
            Vul je postcode en huisnummer in. Gskin zet alleen het eerstvolgende ophaalmoment van de gekozen bakken op de tijdlijn.
          </p>
        </div>
        <div>
          <div className="flex items-end gap-2.5">
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
              <Field label="Postcode">
                <input
                  value={postcode}
                  onChange={(event) => { gewijzigd.current = true; zetPostcode(event.target.value.toUpperCase()); zetMelding(""); }}
                  placeholder="1234 AB"
                  autoComplete="postal-code"
                  className={`${inputClass} w-full`}
                />
              </Field>
              <Field label="Huisnummer">
                <input
                  value={huisnummer}
                  onChange={(event) => { gewijzigd.current = true; zetHuisnummer(event.target.value); zetMelding(""); }}
                  placeholder="34"
                  inputMode="numeric"
                  className={`${inputClass} w-full`}
                />
              </Field>
            </div>
            {controle.adres && (
              <span className="mb-[9px] flex">
                <GroenVinkje label="Adres gevonden" />
              </span>
            )}
          </div>
          {controle.adres && (
            <p role="status" className="mt-1.5 text-[12px] leading-5 text-[var(--muted)]">
              {controle.adres}
            </p>
          )}
        </div>
        <Field label="URL van de afvalkalender">
          <div className="flex items-center gap-2">
            <input
              type="url"
              value={url}
              onChange={(event) => { gewijzigd.current = true; zetUrl(event.target.value); zetMelding(""); }}
              placeholder={AFVAL_STANDAARD_URL}
              className={`${inputClass} min-w-0 flex-1`}
            />
            {controle.urlOk && <GroenVinkje label="URL van de afvalkalender gelezen" />}
          </div>
        </Field>
        <fieldset>
          <legend className="text-[13px] text-[var(--ink)]">Welke bakken wil je op de tijdlijn?</legend>
          <div className="mt-2 grid gap-2">
            {AFVAL_BAKKEN.map((bak) => {
              const aan = bakken.includes(bak.id);
              return (
                <label key={bak.id} className="flex items-center gap-2 text-[13.5px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={aan}
                    onChange={() => {
                      gewijzigd.current = true;
                      zetBakken(huidig => aan ? huidig.filter((id) => id !== bak.id) : [...huidig, bak.id]);
                      zetMelding("");
                    }}
                  />
                  <span>{bak.label} ({bak.bak})</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="flex items-center justify-between gap-3 pt-1">
          <span role="status" className="text-[12.5px] text-[var(--muted)]">{melding||(afvalSessieActief?"Alleen actief zolang deze pagina open is; niet opgeslagen in je account.":"")}</span>
          <button type="button" className={primaryClass} onClick={() => void opslaan()} disabled={bezig}>
            {bezig ? "Opslaan…" : "Opslaan"}
          </button>
        </div>
      </div>
    </Kaart>
    <div className="mt-4">
      <Kaart>
        <div className="px-4 py-4">
          <h2 className="text-[15.5px] font-semibold text-[var(--ink)]">12 maanden</h2>
          <p className="mt-1 text-[12.5px] leading-5 text-[var(--muted)]">
            De ophaalmomenten van de gekozen bakken, per maand.
          </p>
          {afspraken.length === 0 ? (
            <p className="mt-3 text-[13px] leading-5 text-[var(--muted)]">
              {agendaFout
                ? <>
                    Ophaalmomenten konden niet worden opgehaald.{" "}
                    <button type="button" className="underline" onClick={() => zetAgendaPoging((huidig) => huidig + 1)}>
                      Opnieuw proberen
                    </button>
                  </>
                : agendaBezig
                  ? "Ophaalmomenten ophalen…"
                  : postcode.trim() && huisnummer.trim() && bakken.length > 0
                    ? "Geen ophaalmomenten gevonden voor de gekozen bakken."
                    : "Vul je postcode en huisnummer in en kies minimaal één bak."}
            </p>
          ) : (
            <div className="mt-4 space-y-5">
              {maanden.map((maand) => (
                <section key={maand.sleutel}>
                  <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--muted)]">{maand.titel}</h3>
                  <ul className="mt-1.5 divide-y divide-[var(--line)]">
                    {maand.items.map((afspraak, index) => (
                      <li key={`${afspraak.datum}-${afspraak.bakId}-${index}`} className="flex items-center gap-2.5 py-2 text-[13.5px]">
                        <span className="w-[92px] shrink-0 text-[12px] tabular-nums text-[var(--muted)]">{afvalDagLabel(afspraak.datum)}</span>
                        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: afspraak.kleur }} />
                        <span className="min-w-0 truncate text-[var(--ink)]">{afspraak.bak}</span>
                        <span className="ml-auto shrink-0 text-[12px] text-[var(--muted)]">{afspraak.label}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </Kaart>
    </div>
    </>
  );
}
/** Modelnamen lees je het beste in een vaste breedte, net als de HTML. */
const monoClass = "font-[Courier_New,Courier,monospace]";
/** HTML lees je het beste in een vaste breedte, twee maten kleiner dan de rest. */
const htmlAreaClass =
  // Geen `!` voor de maat: op mobiel moet de iOS-regel (16 px) hem kunnen
  // overrulen, anders zoomt Safari in zodra je het vak aanraakt.
  "veld-underline px-0 py-2 font-[Courier_New,Courier,monospace] text-[13px] leading-[1.55] text-ink";
const primaryClass =
  "btn-primary focus-ring shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold disabled:opacity-60";

/** Google Tasks koppelen, status tonen en een standaardlijst kiezen. */
function TakenKoppeling() {
  const [settings, setSettings] = useState<{
    status: string;
    providerEmail: string | null;
    defaultListId: string | null;
  } | null>(null);
  const [lists, setLists] = useState<{ id: string; title: string }[]>([]);
  const [listsError, setListsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch("/api/tasks/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { settings?: typeof settings; lists?: { id: string; title: string }[]; listsError?: string | null } | null) => {
        if (!alive || !data) return;
        setSettings(data.settings ?? null);
        setLists(data.lists ?? []);
        setListsError(data.listsError ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const verbonden = settings?.status === "connected";

  const ontkoppel = async () => {
    setBusy(true);
    try {
      await fetch("/api/tasks/google/disconnect", { method: "POST" });
      setSettings((huidig) => (huidig ? { ...huidig, status: "disconnected", providerEmail: null } : huidig));
    } finally {
      setBusy(false);
    }
  };

  const kiesLijst = async (listId: string) => {
    const lijst = lists.find((entry) => entry.id === listId);
    if (!lijst) return;
    setBusy(true);
    try {
      await fetch("/api/tasks/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listId: lijst.id, listName: lijst.title }),
      });
      setSettings((huidig) => (huidig ? { ...huidig, defaultListId: lijst.id } : huidig));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Kaart>
        <Rij label="Account" waarde={settings?.providerEmail ?? "Nog geen koppeling"} pijl={false} />
        <Rij
          label="Status"
          waarde={verbonden ? "Gekoppeld" : settings?.status === "needs_reconnect" ? "Opnieuw koppelen" : "Niet gekoppeld"}
          pijl={false}
        />
      </Kaart>

      {verbonden && listsError ? (
        <p className="mt-3 text-[13px] leading-5 text-[var(--danger)]">{listsError}</p>
      ) : null}

      {verbonden && lists.length > 0 ? (
        <div className="mt-4">
          <Kaart>
            <label className="block px-4 pt-3 text-[11px] font-medium tracking-[0.12em] text-[var(--muted)] uppercase">
              Standaard takenlijst
            </label>
            <select
              value={settings?.defaultListId ?? ""}
              onChange={(event) => void kiesLijst(event.target.value)}
              className="veld-underline mx-4 mb-3 mt-1 h-9 px-0 py-0 text-[15px] text-ink"
            >
              <option value="" disabled>Kies een lijst</option>
              {lists.map((lijst) => (
                <option key={lijst.id} value={lijst.id}>{lijst.title}</option>
              ))}
            </select>
          </Kaart>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {verbonden ? (
          <button type="button" onClick={() => void ontkoppel()} disabled={busy} className={primaryClass}>
            Ontkoppelen
          </button>
        ) : (
          <a href="/api/tasks/google/connect" className={`${primaryClass} inline-block text-center no-underline`}>
            Koppelen
          </a>
        )}
        {busy ? <span className="text-[13px] text-[var(--muted)]">Bezig…</span> : null}
      </div>

      <p className="mt-3 text-[13px] leading-5 text-[var(--muted)]">
        Titel, notities, lijst en datum worden met Google Tasks gesynchroniseerd. Het tijdstip bewaart Gskin zelf en is
        alleen in Gskin zichtbaar.
      </p>
    </>
  );
}

/** Fancy samenvatting van wat vandaag is weggewerkt (altijd bekijkbaar, ook
 * als de sectie in de rechterkolom verborgen staat). */
function WeggewerktKaart() {
  const { items, meta, verwijderdeMails } = useInbox();
  const [takenAfgerond, setTakenAfgerond] = useState(0);

  useEffect(() => {
    let alive = true;
    void fetch("/api/tasks", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tasks?: { completed?: boolean; completedAt?: string | null }[] } | null) => {
        if (!alive || !data?.tasks) return;
        const vandaag = dashboardDate();
        setTakenAfgerond(
          data.tasks.filter((t) => t.completed && t.completedAt && dashboardDateOf(t.completedAt) === vandaag).length,
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const startOfToday = startOfLogicalDay();
  const isToday = (iso?: string) => Boolean(iso) && new Date(iso as string).getTime() >= startOfToday.getTime();
  const today = startOfToday.toLocaleDateString("sv-SE");
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  const orderChanges = meta?.dailyChanges?.date === today ? (meta.dailyChanges.orderStatus ?? 0) : 0;
  const paymentChanges = meta?.dailyChanges?.date === today ? (meta.dailyChanges.paymentStatus ?? 0) : 0;

  let beantwoord = 0;
  let bestellingen = 0;
  let betaald = 0;
  let afgehandeld = 0;
  let gescand = 0;
  for (const item of items) {
    if (item.source === "scan" && isToday(item.receivedAt)) gescand += 1;
    if (item.sentAt && isToday(item.sentAt)) beantwoord += 1;
    if (item.purchase || item.payment) {
      const grens = item.payment ? startOfPaymentWindow : startOfToday.getTime();
      if (Date.parse(item.receivedAt) >= grens) bestellingen += 1;
    }
    if (item.handledByUser && isToday(item.handledAt ?? item.paidAt)) {
      const echtBetaald =
        Boolean(item.paidAt && isToday(item.paidAt)) || item.invoice?.paymentStatus === "paid_confirmed";
      if (item.invoice && echtBetaald) betaald += 1;
      else afgehandeld += 1;
    }
  }
  if (meta?.dailyAnswered?.date === today) beantwoord = Math.max(beantwoord, meta.dailyAnswered.count ?? 0);
  const verwijderdVandaag = (verwijderdeMails ?? []).filter((regel) => isToday(regel.at)).length;

  const alle: [number, string][] = [
    [beantwoord, beantwoord === 1 ? "bericht beantwoord" : "berichten beantwoord"],
    [bestellingen, bestellingen === 1 ? "bestelling verwerkt" : "bestellingen verwerkt"],
    [betaald, betaald === 1 ? "factuur betaald" : "facturen betaald"],
    [afgehandeld, afgehandeld === 1 ? "bericht afgehandeld" : "berichten afgehandeld"],
    [takenAfgerond, takenAfgerond === 1 ? "taak afgerond" : "taken afgerond"],
    [verwijderdVandaag, verwijderdVandaag === 1 ? "bericht verwijderd" : "berichten verwijderd"],
    [orderChanges, "orderstatus bijgewerkt"],
    [paymentChanges, "betaalstatus bijgewerkt"],
    [gescand, gescand === 1 ? "factuur gescand" : "facturen gescand"],
  ];
  const regels = alle.filter(([n]) => n > 0);

  return (
    <>
      <h2>Weg<span className="atelier-gewerkt-woord">gewerkt</span></h2>
      {regels.length === 0 ? (
        <p>Nog niks gedaan vandaag</p>
      ) : (
        regels.map(([n, tekst]) => (
          <p key={tekst}><b>{n}</b> {tekst}</p>
        ))
      )}
    </>
  );
}
