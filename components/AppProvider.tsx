"use client";

import {webKaartToegestaan} from "@/lib/gev/kaart-platform";
import {nativeRustGps} from "@/lib/gev/kaart-rust-gps";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {startAchtergrondPoll,BESPAAR_INTERVAL} from "@/lib/achtergrond-poll";
import { briefInFlight, holdBrief } from "@/lib/brief-flight";
import { emptyBrief } from "@/lib/empty-brief";
import { leesSessieAccount, type Account } from "@/lib/sessie-account";
import { synchroniseerWerkafspraken, WERKAFSPRAKEN_LOKAAL_GEWIJZIGD } from "@/lib/werkafspraken-lokaal";
import type { TopBarState } from "@/lib/top-bar";
import { applyThursdayHold, HOLD_LOOP_ID, resolveHoldChecks, saveHoldChoice } from "@/lib/thursday-hold";
import {
  clearLegacyUserState,
  defaultSettings,
  isSnoozeActive,
  loadLegacyUserState,
  loadSettings,
  leesLokaleAfvalInstellingen,
  resolveDark,
  saveSettings,
  verwijderLokaleAfvalInstellingen,
} from "@/lib/settings";
import { leesHvcLokaal,bewaarHvcLokaal } from "@/lib/phonic-afval";
import { afvalInstellingenAangepast, type AfvalInstellingen } from "@/lib/afvalkalender";
import {afvalSessiePatch,type AfvalWebSessie} from "@/lib/afval-web-sessie";
import { toFahrenheit } from "@/lib/weather";
import { haalHandtekening } from "@/lib/handtekening";
import { metSkin } from "@/lib/settings";
import type { Brief, BriefRun, ConnectionStatus, DraftReply, OpenLoop, Settings, UserWorkspace, WeatherNow } from "@/lib/types";

export type SyncProgressView = {
  phase: "idle" | "importing" | "triaging" | "done" | "error";
  imported: number;
  total: number | null;
  threadsImported: number;
  triaged: number;
  pending: number;
  lastError: string | null;
};

type AppContextValue = {
  desktop: boolean;
  skinGewijzigd: boolean;
  ready: boolean;
  /** Weten we al welk uiterlijk (skin) je gekozen hebt? Zo niet, dan tonen we
   * een neutraal startscherm in plaats van de laadkaarten van het andere ontwerp. */
  settingsReady: boolean;
  now: Date;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  afvalSessieActief:boolean;
  zetAfvalWebSessie:(sessie:AfvalWebSessie|null,account:string)=>boolean;
  brief: Brief;
  lastRun: string | null;
  runs: BriefRun[];
  refreshing: boolean;
  /** Increments after a manual sync so the inbox reloads its cards. */
  syncNonce: number;
  /** Live Gmail import progress, shown in the sidebar. */
  syncProgress: SyncProgressView | null;
  setSyncProgress: (value: SyncProgressView | null) => void;
  /** Header cluster published by whichever page owns the inbox. */
  topBar: TopBarState | null;
  setTopBar: (value: TopBarState | null) => void;
  refresh: () => Promise<void>;
  /** Re-reads only the agenda, after an appointment was changed. */
  refreshCalendar: () => Promise<void>;
  weather: WeatherNow | null;
  refreshWeather:()=>Promise<WeatherNow|null>;
  weatherError: string | null;
  connections: ConnectionStatus | null;
  draft: DraftReply | null;
  setDraft: (draft: DraftReply | null) => void;
  checked: Set<string>;
  checkedAt: Record<string, number>;
  toggleLoop: (id: string) => void;
  completeLoop: (id: string) => void;
  markInvoicePaid: (loop: OpenLoop) => void;
  restoreInvoice: (loop: OpenLoop) => void;
  snoozeLoop: (id: string, until: string) => void;
  unsnoozeLoop: (id: string) => void;
  isSnoozed: (id: string) => boolean;
  heldSnoozes: Set<string>;
  snoozedAt: Record<string, number>;
  slideFocusId: string | null;
  openLoop: (loop: OpenLoop) => void;
  preview: OpenLoop | null;
  setPreview: (loop: OpenLoop | null) => void;
  payment: OpenLoop | null;
  setPayment: (loop: OpenLoop | null) => void;
  approved: Set<string>;
  approveDraft: (id: string) => void;
  updateDraftBody: (id: string, text: string) => void;
  account: { name: string | null; email: string; image: string | null } | null;
  calendarError: string | null;
  mailError: string | null;
};

const AppContext = createContext<AppContextValue | null>(null);


type BriefPayload = {
  brief: Brief;
  calendarError: string | null;
  mailError: string | null;
  account: Account;
  state: UserWorkspace;
};

type StatePatch = Partial<
  Pick<
    UserWorkspace,
    "checked" | "checkedAt" | "snoozes" | "snoozedAt" | "approved" | "draftEdits"
  >
>;

const emptyConnections: ConnectionStatus = {
  cronSecret: false,
  agentApiKey: false,
};

export function AppProvider({ children, desktop = false }: { children: React.ReactNode; desktop?: boolean }) {
  const [ready, setReady] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [runs, setRuns] = useState<BriefRun[]>([]);
  const [refreshing, setRefreshing] = useState(() => briefInFlight());
  const [syncNonce, setSyncNonce] = useState(0);
  const [skinGewijzigd, zetSkinGewijzigd] = useState(false);
  useEffect(() => zetSkinGewijzigd(false), [syncNonce]);
  const [syncProgress, setSyncProgress] = useState<SyncProgressView | null>(null);
  const [topBar, setTopBar] = useState<TopBarState | null>(null);
  const [sourceBrief, setSourceBrief] = useState<Brief>(emptyBrief());
  const [account, setAccount] = useState<Account | null>(null);
  // The account-scoped, rounded native map fix survives a dashboard/settings
  // route change in RAM only; logout, provider teardown or screen lock clears it.
  useLayoutEffect(()=>{
    nativeRustGps.eigenaarWijzigen(desktop?account?.email??"":"");
    if(!desktop||!account?.email)return;
    const lock=(e:Event)=>{if((e as CustomEvent).detail?.locked===true)nativeRustGps.wis();};
    window.addEventListener("gskin:screen-lock",lock);
    return()=>{window.removeEventListener("gskin:screen-lock",lock);nativeRustGps.eigenaarWijzigen("");};
  },[desktop,account?.email]);

  const [afvalWebSessie,setAfvalWebSessie]=useState<AfvalWebSessie|null>(null);
  const afvalAccount=useRef(account?.email??"");
  afvalAccount.current=account?.email??"";
  const zetAfvalWebSessie=useCallback((sessie:AfvalWebSessie|null,owner:string)=>{
    if(desktop||!owner||owner!==afvalAccount.current||sessie&&!afvalSessiePatch(sessie,owner))return false;
    setAfvalWebSessie(sessie);return true;
  },[desktop]);
  useEffect(()=>{setAfvalWebSessie(null);},[desktop,account?.email]);
  const tijdelijkeAfvalPatch=desktop?null:afvalSessiePatch(afvalWebSessie,account?.email??"");
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [mailError, setMailError] = useState<string | null>(null);
  const [weather, setWeather] = useState<WeatherNow | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const weerLocatieSleutel=useRef<string>("");
  const weatherRef=useRef<()=>Promise<WeatherNow|null>>(async()=>null);
  const refreshWeather=useCallback(()=>weatherRef.current(),[]);
  const [connections, setConnections] = useState<ConnectionStatus | null>(null);
  const [draft, setDraft] = useState<DraftReply | null>(null);
  const [preview, setPreview] = useState<OpenLoop | null>(null);
  const [payment, setPayment] = useState<OpenLoop | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [checkedAt, setCheckedAt] = useState<Record<string, number>>({});
  const [snoozes, setSnoozes] = useState<Record<string, string>>({});
  const [heldSnoozes, setHeldSnoozes] = useState<Set<string>>(new Set());
  const [snoozedAt, setSnoozedAt] = useState<Record<string, number>>({});
  const [slideFocusId, setSlideFocusId] = useState<string | null>(null);
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});

  const brief = useMemo(() => {
    const withEdits: Brief = {
      ...sourceBrief,
      drafts: sourceBrief.drafts.map((item) =>
        draftEdits[item.id] == null ? item : { ...item, draft: draftEdits[item.id] },
      ),
    };
    return applyThursdayHold(withEdits, checked.has(HOLD_LOOP_ID));
  }, [checked, draftEdits, sourceBrief]);

  const pendingState = useRef<StatePatch>({});
  const saveTimer = useRef<number | null>(null);
  const weggewerktGewijzigd = useRef(false);
  const bewaarMacWeergave = useRef(Promise.resolve());
  const lokaleAfvalInstellingen = useRef<AfvalInstellingen | null>(null);

  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const body = pendingState.current;
    pendingState.current = {};
    if (Object.keys(body).length === 0) return;
    await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }, []);

  const queueSave = useCallback((patch: StatePatch) => {
    pendingState.current = { ...pendingState.current, ...patch };
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void flushSave();
    }, 200);
  }, [flushSave]);

  const applyWorkspace = useCallback((state: UserWorkspace) => {
    const resolved = resolveHoldChecks(state.checked);
    setChecked(new Set(resolved.ids));
    if (resolved.changed) queueSave({ checked: resolved.ids });
    setCheckedAt(state.checkedAt);
    setApproved(new Set(state.approved));
    setDraftEdits(state.draftEdits);
    setSnoozes(state.snoozes);
    setSnoozedAt(state.snoozedAt);
    setLastRun(state.lastRun);
    setRuns(state.runs ?? []);
  }, [queueSave]);

  useLayoutEffect(() => {
    lokaleAfvalInstellingen.current = leesLokaleAfvalInstellingen();
    // A new wide browser gets Focus Studio; existing explicit skin settings
    // are honoured by loadSettings. Mobile/PWA defaults and native flag stay separate.
    const breedWeb = !desktop && webKaartToegestaan();
    const opgeslagen = loadSettings(desktop || breedWeb ? "gskin2" : "cards");
    setSettings(desktop ? { ...opgeslagen, lokaleEngine: "ollama", toonWeggewerkt: false } : opgeslagen);
    setSettingsReady(true);
  }, [desktop]);

  // Accountgebonden HVC-cache op de Mac als de accountopslag tijdelijk onbereikbaar is.
  useEffect(() => {
    let ignore = false;
    void (async () => {
      const email=account?.email??"";
      if(!email)return;
      const cache=desktop?leesHvcLokaal(email):null;
      setSettings(current=>({...current,afvalUrl:cache?.url??defaultSettings.afvalUrl,afvalPostcode:cache?.postcode??"",afvalHuisnummer:cache?.huisnummer??"",afvalBakken:cache?.bakken??defaultSettings.afvalBakken}));
      try {
        let response = await fetch("/api/afvalkalender/instellingen", { cache: "no-store" });
        if (!response.ok) return;
        let data = (await response.json()) as AfvalInstellingen & { bijgewerkt: string | null };
        if (ignore) return;
        if (
          !data.bijgewerkt &&
          lokaleAfvalInstellingen.current &&
          afvalInstellingenAangepast(lokaleAfvalInstellingen.current)
        ) {
          // Eenmalig: de lokaal bewaarde keuze van vóór de accountopslag naar het account tillen.
          response = await fetch("/api/afvalkalender/instellingen", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(lokaleAfvalInstellingen.current),
          });
          if (!response.ok) return;
          data = (await response.json()) as AfvalInstellingen & { bijgewerkt: string | null };
          if (ignore) return;
        }
        if(!data.bijgewerkt&&cache?.postcode&&cache?.huisnummer)return;
        if(desktop)bewaarHvcLokaal(email,data);
        setSettings((current) => ({
          ...current,
          afvalUrl: data.url,
          afvalPostcode: data.postcode,
          afvalHuisnummer: data.huisnummer,
          afvalBakken: data.bakken,
        }));
        if (lokaleAfvalInstellingen.current) {
          verwijderLokaleAfvalInstellingen();
          lokaleAfvalInstellingen.current = null;
        }
      } catch {
        // Het dashboard blijft werken; bij een volgende start wordt het opnieuw geprobeerd.
      }
    })();
    return () => {
      ignore = true;
    };
  }, [account?.email,desktop]);

  useEffect(() => {
    if (!desktop) return;
    const controller = new AbortController();
    void fetch("/native/weergave", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (controller.signal.aborted || weggewerktGewijzigd.current || typeof data?.toonWeggewerkt !== "boolean") return;
        setSettings(current => ({ ...current, toonWeggewerkt: data.toonWeggewerkt }));
      }).catch(() => undefined);
    return () => controller.abort();
  }, [desktop]);

  // De handtekening alvast ophalen, zodat de mail-popup meteen op de juiste
  // hoogte staat zodra je hem opent.
  useEffect(() => {
    void haalHandtekening();
  }, []);

  useEffect(() => {
    let ignore = false;

    // Alleen bij een mislukte brief: de al geauthenticeerde sessie is
    // onafhankelijk van Supabase. Geen extra verzoek op de normale route.
    async function herstelAccount() {
      const identiteit = await leesSessieAccount();
      if (!ignore) setAccount(identiteit);
    }

    async function boot() {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const held = holdBrief({ timeZone, refresh: false });
      held.start();
      setRefreshing(true);
      try {
        const result = await held.promise;
        if (ignore) return;
        if (result.status === 401) {
          window.location.assign("/login");
          return;
        }
        if (!result.ok || !result.data) {
          const message =
            (result.data as { error?: string } | null)?.error ?? "Dashboard could not be loaded.";
          setSourceBrief(emptyBrief(message));
          setCalendarError(message);
          setMailError(message);
          setReady(true);
          await herstelAccount();
          return;
        }
        const data = result.data as BriefPayload;
        let state = data.state;
        if (!state.migrated) {
          const legacy = loadLegacyUserState();
          const saved = await fetch("/api/state", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(legacy ? { migrate: true, ...legacy } : { migrate: true }),
          });
          clearLegacyUserState();
          if (saved.ok) {
            const body = (await saved.json()) as { state: UserWorkspace };
            state = body.state;
          }
        } else {
          clearLegacyUserState();
        }
        if (ignore) return;
        applyWorkspace(state);
        setSourceBrief(data.brief);
        setCalendarError(data.calendarError);
        setMailError(data.mailError);
        setAccount(data.account);
        setReady(true);
      } catch {
        if (ignore) return;
        setSourceBrief(emptyBrief("Dashboard could not be loaded."));
        setCalendarError("Dashboard could not be loaded.");
        setMailError("Dashboard could not be loaded.");
        setReady(true);
        await herstelAccount();
      } finally {
        if (!ignore) setRefreshing(false);
      }
    }

    void boot();
    return () => {
      ignore = true;
    };
  }, [applyWorkspace]);

  // De Mac-wachtrij leeft lokaal. Alleen synchroniseren bij echte gebeurtenissen,
  // nooit via een timer of in de agenda-/Gmail-pollinglus.
  useEffect(() => {
    if (!desktop || !ready || !account?.email) return;
    const eigenaar=account.email,controller=new AbortController();
    const volledig=()=>void synchroniseerWerkafspraken(eigenaar,{signaal:controller.signal});
    const nieuw=()=>void synchroniseerWerkafspraken(eigenaar,{signaal:controller.signal,alleenPending:true});
    volledig();window.addEventListener("online",volledig);window.addEventListener(WERKAFSPRAKEN_LOKAAL_GEWIJZIGD,nieuw);
    return()=>{controller.abort();window.removeEventListener("online",volledig);window.removeEventListener(WERKAFSPRAKEN_LOKAAL_GEWIJZIGD,nieuw);};
  },[desktop,ready,account?.email]);
  const werkafsprakenHerstel=useRef<{account:string;fout:boolean}|null>(null);
  useEffect(()=>{
    const eigenaar=account?.email;
    if(!desktop||!ready||!eigenaar){werkafsprakenHerstel.current=null;return;}
    const fout=!!calendarError||!!mailError,vorig=werkafsprakenHerstel.current;
    werkafsprakenHerstel.current={account:eigenaar,fout};
    if(vorig?.account===eigenaar&&vorig.fout&&!fout){const controller=new AbortController();void synchroniseerWerkafspraken(eigenaar,{signaal:controller.signal});return()=>controller.abort();}
  },[desktop,ready,account?.email,calendarError,mailError]);

  // De gekozen skin ook als class op <html>: zo kunnen ook panelen die in een
  // portal aan body hangen (sheets, notificaties, zwevende knoppen) zich
  // naar de nieuwe stijl voegen.
  useEffect(() => {
    document.documentElement.classList.toggle("skin-atelier", settings.skin !== "cards");
  }, [settings.skin]);

  useEffect(() => {
    const apply = () => {
      document.documentElement.classList.toggle("dark", resolveDark(settings.theme));
    };
    apply();
    if (!ready) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    // Na terugkeer uit een andere app/browser (of uit de bfcache) opnieuw
    // toepassen: het systeemthema kan dan anders zijn dan bij het laden.
    const hervat = () => {
      if (document.visibilityState === "visible") apply();
    };
    window.addEventListener("pageshow", apply);
    window.addEventListener("focus", apply);
    document.addEventListener("visibilitychange", hervat);
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("pageshow", apply);
      window.removeEventListener("focus", apply);
      document.removeEventListener("visibilitychange", hervat);
    };
  }, [settings.theme, ready]);

  useEffect(() => {
    // Tekstzoom: de hele pagina schaalt mee, behalve de menubalk en de knoppen
    // (die corrigeren in de CSS met 1 / zoom).
    document.documentElement.style.setProperty("--tekst-zoom", String(settings.zoom / 100));
  }, [settings.zoom]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let ignore = false;
    const sleutel=`${desktop}:${settings.locationMode}:${settings.city.trim()}:${settings.units}`;
    if(weerLocatieSleutel.current!==sleutel){weerLocatieSleutel.current=sleutel;setWeather(null);}

    async function loadWeather() {
      setWeatherError(null);
      const params = new URLSearchParams();

      if (settings.locationMode === "city" && settings.city.trim()) {
        params.set("city", settings.city.trim());
      } else {
        let coords:{lat:number;lon:number}|null=null;
        if(desktop)try{const r=await fetch('/native/route-location',{cache:'no-store',signal:AbortSignal.timeout(19000)});if(r.ok){const d=await r.json();if(Number.isFinite(d.lat)&&Number.isFinite(d.lon)&&Math.abs(d.lat)<=90&&Math.abs(d.lon)<=180)coords={lat:d.lat,lon:d.lon};}}catch{/* No location guess. */}
        if(!coords)coords = await new Promise<{ lat: number; lon: number } | null>((resolve) => {
          if (!("geolocation" in navigator)) {
            resolve(null);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (position) =>
              resolve({
                lat: position.coords.latitude,
                lon: position.coords.longitude,
              }),
            () => resolve(null),
            { enableHighAccuracy: false, timeout: 6000, maximumAge: 15 * 60 * 1000 },
          );
        });
        if (coords) {
          params.set("lat", String(coords.lat));
          params.set("lon", String(coords.lon));
        }
      }

      try {
        const response = await fetch(`${desktop ? "/native/weer" : "/api/weather"}?${params.toString()}`, {cache:"no-store"});
        if (!response.ok) throw new Error("unavailable");
        const data = (await response.json()) as {
          celsius: number;
          condition: string;
          city: string | null;
          source: WeatherNow["source"];
          forecast?: WeatherNow["forecast"];
          morgen?: WeatherNow["morgen"];
        };
        if (ignore) return null;
        const unit = settings.units === "f" ? "F" : "C";
        const result:WeatherNow={
          temperature:
            unit === "F" ? toFahrenheit(data.celsius) : Math.round(data.celsius),
          unit,
          condition: data.condition,
          city: data.city,
          source: data.source,
          forecast: data.forecast,
          morgen: data.morgen,
          opgehaald: Date.now(),
        };setWeather(result);return result;
      } catch {
        if (!ignore) {
          // A transient weather/geolocation failure does not erase the last confirmed location.
          // The original timestamp remains; stale data cannot become fresh for Sam.
          setWeatherError("Weer tijdelijk niet beschikbaar");
        }return null;
      }
    }

    if (!ready) return;
    let pending:Promise<WeatherNow|null>|null=null;
    const run=()=>pending??(pending=loadWeather().finally(()=>{pending=null;}));weatherRef.current=run;
    const stop=startAchtergrondPoll({desktop,normaal:15*60_000,vergrendeld:BESPAAR_INTERVAL.weer,run});
    return () => {ignore=true;stop();if(weatherRef.current===run)weatherRef.current=async()=>null;};
  }, [ready, desktop, settings.locationMode, settings.city, settings.units]);

  useEffect(() => {
    if (!ready) return;
    void fetch("/api/connections")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("unauthorized"))))
      .then((data: ConnectionStatus) => setConnections(data))
      .catch(() => setConnections(emptyConnections));
  }, [ready]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    if (patch.skin !== undefined) zetSkinGewijzigd(true);
    if (desktop && typeof patch.toonWeggewerkt === "boolean") {
      weggewerktGewijzigd.current = true;
      const body = JSON.stringify({ toonWeggewerkt: patch.toonWeggewerkt });
      bewaarMacWeergave.current = bewaarMacWeergave.current.then(async () => {
        await fetch("/native/weergave", {
          method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true,
        });
      }).catch(() => undefined);
    }
    setSettings((current) => {
      const next = patch.skin ? metSkin({ ...current, ...patch }, patch.skin) : { ...current, ...patch };
      saveSettings(next);
      return next;
    });
  }, [desktop]);

  const refresh = useCallback(async () => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const held = holdBrief({ timeZone, refresh: true });
    if (!held.owned) return;
    setRefreshing(true);
    // The spinner is a short acknowledgement: it stops after a few seconds while
    // the actual sync keeps running in the background.
    const spinnerTimer = setTimeout(() => setRefreshing(false), 3000);
    // Follow the run while it happens: the cheap progress endpoint feeds the
    // sidebar bar, which otherwise only updates after everything is done.
    const progressPoll = setInterval(async () => {
      try {
        const response = await fetch("/api/gmail/import", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { progress?: SyncProgressView | null };
        if (data.progress) setSyncProgress(data.progress);
      } catch {
        // Polling is best effort.
      }
    }, 1200);
    try {
      await flushSave();
      // Run the mail agent too, so the button is a real sync (incremental).
      try {
        await fetch("/api/inbox/refresh", { method: "POST" });
      } catch {
        // The inbox surfaces its own error; the brief refresh continues.
      }
      setSyncNonce((value) => value + 1);
      held.start();
      const result = await held.promise;
      if (result.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (!result.ok || !result.data) return;
      const data = result.data as BriefPayload;
      setSourceBrief(data.brief);
      setCalendarError(data.calendarError);
      setMailError(data.mailError);
      setAccount(data.account);
      applyWorkspace(data.state);
    } catch {
      held.cancel();
    } finally {
      clearTimeout(spinnerTimer);
      clearInterval(progressPoll);
      setRefreshing(false);
      setHeldSnoozes(new Set());
    }
  }, [applyWorkspace, flushSave, setSyncProgress]);

  // Opening the dashboard syncs Gmail when the schedule skipped a tick: de
  // cron draait elke 15 minuten, dus pas na 16 minuten halen we de gemiste run in.
  const MISSED_RUN_AFTER_MS = 16 * 60 * 1000;
  const bootSynced = useRef(false);
  useEffect(() => {
    if (!ready || bootSynced.current) return;
    bootSynced.current = true;
    const last = lastRun ? Date.parse(lastRun) : 0;
    if (Date.now() - last > MISSED_RUN_AFTER_MS) void refresh();
  }, [ready, lastRun, refresh]);

  // Een nieuwe serverrun betekent nieuwe mail. Zodra de poll hierboven een
  // nieuwere lastRun ziet, leest de inbox zichzelf opnieuw — anders moest je de
  // pagina verversen voordat kaarten en de notificatieteller bijwerkten.
  const vorigeRun = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !lastRun) return;
    const vorige = vorigeRun.current;
    vorigeRun.current = lastRun;
    if (!vorige) return;
    if (Date.parse(lastRun) <= Date.parse(vorige)) return;
    topBar?.onReloadInbox?.();
  }, [lastRun, ready, topBar]);

  // The sync time should follow the server, also when the sync ran elsewhere
  // (background run, cron or another tab).
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const tick = async () => {
      try {
        const response = await fetch("/api/gmail/import", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { lastRunAt?: string | null };
        if (!alive || !data.lastRunAt) return;
        setLastRun((current) => {
          const next = Date.parse(data.lastRunAt ?? "");
          const now = current ? Date.parse(current) : 0;
          return Number.isFinite(next) && next > now ? (data.lastRunAt as string) : current;
        });
      } catch {
        // Best effort.
      }
    };
    const stop=startAchtergrondPoll({desktop,normaal:180_000,vergrendeld:BESPAAR_INTERVAL.meta,run:tick,zicht:true,alleenZichtbaar:true});
    return()=>{alive=false;stop();};
  }, [ready,desktop]);

  // One agenda read, shared by the minute poll and by the appointment dialog
  // after it saved something.
  const refreshCalendar = useCallback(async () => {
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const response = await fetch(`/api/calendar/status?timeZone=${encodeURIComponent(timeZone)}`, {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as {
        events?: Brief["events"];
        tomorrowEvents?: Brief["events"];
        error?: string | null;
      };
      if (!Array.isArray(data.events)) return;
      setCalendarError(data.error ?? null);
      setSourceBrief((current) => ({
        ...current,
        events: data.events ?? current.events,
        tomorrowEvents: data.tomorrowEvents ?? current.tomorrowEvents,
      }));
    } catch {
      // Best effort: the agenda keeps what it had.
    }
  }, []);

  // Appointments moved, added or deleted elsewhere (phone, web) should show up
  // without a refresh, so the agenda is polled every minute.
  useEffect(() => {
    if (!ready) return;
    return startAchtergrondPoll({desktop,normaal:60_000,vergrendeld:BESPAAR_INTERVAL.agenda,run:refreshCalendar,zicht:true});
  }, [ready,desktop,refreshCalendar]);

  const stampChecked = useCallback((id: string) => {
    setCheckedAt((current) => {
      const next = { ...current, [id]: Date.now() };
      queueSave({ checkedAt: next });
      return next;
    });
  }, [queueSave]);

  const clearCheckedAt = useCallback((id: string) => {
    setCheckedAt((current) => {
      if (current[id] == null) return current;
      const next = { ...current };
      delete next[id];
      queueSave({ checkedAt: next });
      return next;
    });
  }, [queueSave]);

  const completeLoop = useCallback((id: string) => {
    setSlideFocusId(id);
    setChecked((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      if (id === HOLD_LOOP_ID) saveHoldChoice("kept");
      queueSave({ checked: [...next] });
      stampChecked(id);
      return next;
    });
    setSnoozes((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      queueSave({ snoozes: next });
      return next;
    });
    setHeldSnoozes((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, [queueSave, stampChecked]);

  const snoozeLoop = useCallback((id: string, until: string) => {
    setSlideFocusId(id);
    setHeldSnoozes((current) => {
      const next = new Set(current);
      next.add(id);
      return next;
    });
    setSnoozedAt((current) => {
      const next = { ...current, [id]: Date.now() };
      queueSave({ snoozedAt: next });
      return next;
    });
    setSnoozes((current) => {
      const next = { ...current, [id]: until };
      queueSave({ snoozes: next });
      return next;
    });
  }, [queueSave]);

  const unsnoozeLoop = useCallback((id: string) => {
    setSlideFocusId(id);
    setHeldSnoozes((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setSnoozedAt((current) => {
      if (current[id] == null) return current;
      const next = { ...current };
      delete next[id];
      queueSave({ snoozedAt: next });
      return next;
    });
    setSnoozes((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      queueSave({ snoozes: next });
      return next;
    });
  }, [queueSave]);

  const isSnoozed = useCallback(
    (id: string) => isSnoozeActive(snoozes[id], now),
    [now, snoozes],
  );

  const updateDraftBody = useCallback((id: string, text: string) => {
    setDraftEdits((current) => {
      const next = { ...current, [id]: text };
      queueSave({ draftEdits: next });
      return next;
    });
    setDraft((current) => (current?.id === id ? { ...current, draft: text } : current));
  }, [queueSave]);

  const approveDraft = useCallback(
    (id: string) => {
      const removing = approved.has(id);
      setApproved((current) => {
        const next = new Set(current);
        if (removing) next.delete(id);
        else next.add(id);
        queueSave({ approved: [...next] });
        return next;
      });
      if (removing) {
        const loopId = `loop-${id}`;
        setChecked((current) => {
          if (!current.has(loopId)) return current;
          const next = new Set(current);
          next.delete(loopId);
          queueSave({ checked: [...next] });
          return next;
        });
        clearCheckedAt(loopId);
        return;
      }
      completeLoop(`loop-${id}`);
    },
    [approved, clearCheckedAt, completeLoop, queueSave],
  );

  const openLoop = useCallback(
    (loop: OpenLoop) => {
      if (loop.payment) {
        setDraft(null);
        setPreview(null);
        setPayment(loop);
        return;
      }
      setPayment(null);
      if (loop.draftId) {
        const match = brief.drafts.find((item) => item.id === loop.draftId);
        if (match) {
          setPreview(null);
          setDraft(match);
          return;
        }
      }
      setDraft(null);
      setPreview(loop);
    },
    [brief.drafts],
  );

  useEffect(() => {
    if (!ready) return;
    const loopIds = brief.drafts.filter((item) => approved.has(item.id)).map((item) => `loop-${item.id}`);
    if (loopIds.length === 0) return;
    setChecked((current) => {
      const missing = loopIds.filter((id) => !current.has(id));
      if (missing.length === 0) return current;
      const next = new Set(current);
      for (const id of missing) next.add(id);
      queueSave({ checked: [...next] });
      const now = Date.now();
      setCheckedAt((times) => {
        const stamped = { ...times };
        missing.forEach((id, index) => {
          if (stamped[id] == null) stamped[id] = now + index;
        });
        queueSave({ checkedAt: stamped });
        return stamped;
      });
      return next;
    });
  }, [approved, brief.drafts, queueSave, ready]);

  const toggleLoop = useCallback((id: string) => {
    setSlideFocusId(id);
    const removing = checked.has(id);
    if (id === HOLD_LOOP_ID) saveHoldChoice(removing ? "removed" : "kept");
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      queueSave({ checked: [...next] });
      return next;
    });
    if (removing) clearCheckedAt(id);
    else stampChecked(id);
  }, [checked, clearCheckedAt, queueSave, stampChecked]);

  const markInvoicePaid = useCallback(
    (loop: OpenLoop) => {
      completeLoop(loop.id);
    },
    [completeLoop],
  );

  const restoreInvoice = useCallback(
    (loop: OpenLoop) => {
      if (!checked.has(loop.id)) return;
      toggleLoop(loop.id);
    },
    [checked, toggleLoop],
  );

  const value: AppContextValue = {
    desktop,
    ready,
    settingsReady,
    now,
    settings:tijdelijkeAfvalPatch?{...settings,...tijdelijkeAfvalPatch}:settings,
    afvalSessieActief:!!tijdelijkeAfvalPatch,
    zetAfvalWebSessie,
    skinGewijzigd,
    updateSettings,
    brief,
    lastRun,
    runs,
    refreshing,
    syncNonce,
    syncProgress,
    setSyncProgress,
    topBar,
    setTopBar,
    refresh,
    refreshCalendar,
    weather,
    refreshWeather,
    weatherError,
    connections,
    draft,
    setDraft,
    checked,
    checkedAt,
    toggleLoop,
    completeLoop,
    markInvoicePaid,
    restoreInvoice,
    snoozeLoop,
    unsnoozeLoop,
    isSnoozed,
    heldSnoozes,
    snoozedAt,
    slideFocusId,
    openLoop,
    preview,
    setPreview,
    payment,
    setPayment,
    approved,
    approveDraft,
    updateDraftBody,
    account,
    calendarError,
    mailError,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}
