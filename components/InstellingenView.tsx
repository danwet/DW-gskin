"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useSearchParams } from "next/navigation";
import { PageTitle } from "@/components/PageTitle";
import { AgentView } from "@/components/AgentView";
import { SelectorPill } from "@/components/kit/selector-pill";
import type { NavIconNaam } from "@/components/nav-iconen";
import { PAGINA_VAK } from "@/lib/page-layout";
import { useApp } from "./AppProvider";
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

type Category = "profiel" | "triage" | "mail" | "ai" | "status";

const CATEGORIES: { id: Category; label: string; icoon: NavIconNaam }[] = [
  { id: "triage", label: "Triage", icoon: "inbox" },
  { id: "profiel", label: "Profiel", icoon: "user" },
  { id: "mail", label: "Mail", icoon: "mail" },
  { id: "ai", label: "Agent", icoon: "agent" },
  { id: "status", label: "Status", icoon: "status" },
];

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

/**
 * De laatste antwoorden van /api/settings. Bij een volgend bezoek staat het
 * scherm er meteen en vernieuwen we op de achtergrond, in plaats van eerst
 * "laden" te tonen.
 */
let instellingenCache: ServerSettings | null = null;

export function InstellingenView() {
  const { settings, updateSettings, account } = useApp();
  // De namen staan in de database (naast de rest van de instellingen). Lokaal
  // houden we ze bij zodat je meteen ziet wat je typt.
  const [profiel, setProfiel] = useState({
    displayName: instellingenCache?.profile?.displayName ?? "",
    emailName: instellingenCache?.profile?.emailName ?? "",
  });
  const profielOpgeslagen = useRef({ displayName: "", emailName: "" });
  // De eerste keuze in het rijtje is ook de standaard als je binnenkomt.
  const [category, setCategory] = useState<Category>(CATEGORIES[0].id);
  const [server, setServer] = useState<ServerSettings | null>(instellingenCache);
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
  const [gmailToken, setGmailToken] = useState("");
  const [signature, setSignature] = useState(instellingenCache?.email.signature ?? "");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Vegen over de inhoud wisselt van onderdeel, net als onder de focus-
  // selector: op een telefoon sneller dan mikken op de pill.
  const [veegRichting, setVeegRichting] = useState<1 | -1>(1);
  // Alleen een veeg laat de inhoud meeschuiven; bij openen of tikken op de pill
  // verschijnt het blok gewoon, zonder beweging van rechts.
  const [animeer, setAnimeer] = useState(false);
  const veegStart = useRef<{ x: number; y: number } | null>(null);
  const veegDx = useRef(0);
  const wisselRef = useRef<(richting: 1 | -1) => void>(() => undefined);

  // De URL bepaalt welk blok open is: /instellingen?categorie=triage opent
  // Triage, en een link zonder parameter valt terug op Profiel. Zo blijft er
  // geen oude keuze hangen als je via het tandwiel binnenkomt.
  const zoek = useSearchParams();
  useEffect(() => {
    const gekozen = zoek.get("categorie");
    setCategory(
      gekozen && CATEGORIES.some((item) => item.id === gekozen) ? (gekozen as Category) : CATEGORIES[0].id,
    );
  }, [zoek]);

  // De instellingen zijn een pagina: bij het openen één keer laden.
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function disconnectGmail() {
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

  async function load() {
    try {
      const response = await fetch("/api/settings");
      if (response.status === 401) return;
      if (response.ok) {
        const data = (await response.json()) as ServerSettings;
        instellingenCache = data;
        setServer(data);
        const preferred =
          data.defaultProvider && data.providers[data.defaultProvider]
            ? data.defaultProvider
            : Object.keys(data.providers)[0] || "openai";
        setSelectedProvider(preferred);
        applyProviderToForm(preferred, data.providers[preferred]);
        setSignature(data.email.signature);
        const naam = (data.profile?.emailName ?? "").trim() || (account?.name ?? "").trim();
        const roep = (data.profile?.displayName ?? "").trim() || (account?.name ?? "").trim().split(/\s+/)[0] || "";
        setProfiel({ displayName: roep, emailName: naam });
        profielOpgeslagen.current = { displayName: roep, emailName: naam };
      }
    } catch {
      setNotice("Instellingen konden niet worden geladen.");
    }
  }

  function applyProviderToForm(providerId: string, provider?: ProviderConfig) {
    const defaults = PROVIDER_DEFAULTS[providerId];
    setModel(provider?.model || defaults?.model || "");
    setProviderEnabled(provider?.enabled ?? false);
    setApiKey("");
  }

  function handleSelectProvider(providerId: string) {
    setSelectedProvider(providerId);
    applyProviderToForm(providerId, server?.providers?.[providerId]);
  }

  async function save(patch: Record<string, unknown>, okMessage: string) {
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("opslaan mislukt");
      const data = (await response.json()) as ServerSettings & { ok: boolean };
      setServer(data);
      const provider = data.providers[selectedProvider] || { model: "", apiKeySet: false, enabled: false };
      setModel(provider.model);
      setApiKey("");
      setProviderEnabled(provider.enabled);
      if (data.email) setSignature(data.email.signature);
      setNotice(okMessage);
      setApiKey("");
      setGmailToken("");
    } catch {
      setNotice("Opslaan is niet gelukt.");
    } finally {
      setSaving(false);
    }
  }

  // Na het typen opslaan: dezelfde waarden, maar dan in de database.
  useEffect(() => {
    if (profiel.displayName === profielOpgeslagen.current.displayName && profiel.emailName === profielOpgeslagen.current.emailName) {
      return;
    }
    const timer = window.setTimeout(() => {
      profielOpgeslagen.current = profiel;
      void fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: profiel.displayName, emailName: profiel.emailName }),
      });
      // De rest van de app leest de naam uit de gedeelde instellingen.
      updateSettings({ displayName: profiel.displayName, emailName: profiel.emailName });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [profiel, updateSettings]);

  const wissel = (richting: 1 | -1) => {
    const nu = CATEGORIES.findIndex((item) => item.id === category);
    const volgende = CATEGORIES[Math.min(CATEGORIES.length - 1, Math.max(0, nu + richting))];
    if (!volgende || volgende.id === category) return;
    setVeegRichting(richting);
    setAnimeer(true);
    setCategory(volgende.id);
    setNotice(null);
  };
  wisselRef.current = wissel;

  useEffect(() => {
    const vlak = document.querySelector("main");
    if (!vlak) return;
    if (!window.matchMedia("(max-width: 767px)").matches) return;

    const start = (event: TouchEvent) => {
      const doel = event.target as Element | null;
      // In een veld of een sheet niet meedoen: daar wil je typen of scrollen.
      if (doel?.closest?.('[role="dialog"], input, textarea, select, [data-geen-veeg]')) {
        veegStart.current = null;
        return;
      }
      const raak = event.touches[0];
      if (raak.clientX <= 18 || raak.clientX >= window.innerWidth - 18) {
        veegStart.current = null;
        return;
      }
      veegStart.current = { x: raak.clientX, y: raak.clientY };
      veegDx.current = 0;
    };
    const schuif = (event: TouchEvent) => {
      const begin = veegStart.current;
      if (!begin) return;
      const raak = event.touches[0];
      const dx = raak.clientX - begin.x;
      const dy = raak.clientY - begin.y;
      if (Math.abs(dy) > Math.abs(dx)) {
        veegStart.current = null;
        veegDx.current = 0;
        return;
      }
      veegDx.current = dx;
    };
    const eindig = () => {
      const dx = veegDx.current;
      veegStart.current = null;
      veegDx.current = 0;
      if (Math.abs(dx) < 56) return;
      wisselRef.current(dx < 0 ? 1 : -1);
    };

    vlak.addEventListener("touchstart", start, { passive: true });
    vlak.addEventListener("touchmove", schuif, { passive: true });
    vlak.addEventListener("touchend", eindig, { passive: true });
    vlak.addEventListener("touchcancel", eindig, { passive: true });
    return () => {
      vlak.removeEventListener("touchstart", start);
      vlak.removeEventListener("touchmove", schuif);
      vlak.removeEventListener("touchend", eindig);
      vlak.removeEventListener("touchcancel", eindig);
    };
  }, []);

  return (
    <div className={PAGINA_VAK}>
      <PageTitle eyebrow="Dashboard" title="Instellingen" />
      <div className="mb-6 flex justify-center">
        <SelectorPill
          label="Instellingen"
          className="max-w-[26rem]"
          opties={CATEGORIES.map((item) => ({ waarde: item.id, label: item.label, icoon: item.icoon }))}
          waarde={category}
          onChange={(gekozen) => {
            setAnimeer(false);
            setCategory(gekozen);
            setNotice(null);
          }}
        />
      </div>

      <div>
        <motion.div
          key={category}
          initial={animeer ? { opacity: 0.4, x: 14 * veegRichting } : false}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
        >
          {category === "profiel" ? (
            <ProfileSection
              settings={settings}
              updateSettings={updateSettings}
              profiel={profiel}
              setProfiel={(patch) => setProfiel((huidig) => ({ ...huidig, ...patch }))}
            />
          ) : null}
          {category === "triage" ? <AgentView ingebed /> : null}
          {category === "mail" ? (
            <ServerSection
              server={server}
              koppelingen={
                <ConnectionsSection
                  server={server}
                  gmailToken={gmailToken}
                  setGmailToken={setGmailToken}
                  signature={signature}
                  setSignature={setSignature}
                  saving={saving}
                  zonderTitel
                  onDisconnect={() => void disconnectGmail()}
                  onSaveGmail={() => void save({ gmailRefreshToken: gmailToken }, "Gmail-token opgeslagen (server-side).")}
                  onSaveSignature={() => void save({ emailSignature: signature }, "E-mailhandtekening opgeslagen.")}
                />
              }
            />
          ) : null}
          {category === "ai" ? (
            <AgentsSection
              server={server}
              selectedProvider={selectedProvider}
              onSelectProvider={handleSelectProvider}
              apiKey={apiKey}
              setApiKey={setApiKey}
              model={model}
              setModel={setModel}
              providerEnabled={providerEnabled}
              setProviderEnabled={setProviderEnabled}
              saving={saving}
              onSaveProvider={() =>
                void save(
                  {
                    defaultProvider: selectedProvider,
                    providers: {
                      [selectedProvider]: {
                        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
                        model: model.trim(),
                        enabled: providerEnabled,
                      },
                    },
                  },
                  "Provider-instellingen opgeslagen.",
                )
              }
            />
          ) : null}
          {category === "status" ? <OpslagSection server={server} /> : null}
          {notice ? (
            <p className="mt-4 rounded-xl bg-[var(--blue-soft)] px-3 py-2 text-[13px] text-[var(--blue)]">{notice}</p>
          ) : null}
        </motion.div>
      </div>
    </div>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-5">
      <h3 className="text-[17px] font-semibold tracking-[-0.02em] max-md:text-[18px]">{title}</h3>
      {hint ? <p className="mt-1 text-[13px] leading-5 text-[var(--muted)] max-md:text-[14px]">{hint}</p> : null}
    </div>
  );
}

function ProfileSection({
  settings,
  updateSettings,
  profiel,
  setProfiel,
}: {
  settings: ReturnType<typeof useApp>["settings"];
  updateSettings: ReturnType<typeof useApp>["updateSettings"];
  profiel: { displayName: string; emailName: string };
  setProfiel: (patch: Partial<{ displayName: string; emailName: string }>) => void;
}) {
  return (
    <section>
      <SectionTitle title="Profiel" />
      <div className="space-y-8">
        <div>
          <Gruppekop>Over jou</Gruppekop>
          {/* Roepnaam staat naast de volledige naam, ook op mobiel. */}
          <div className="mt-4 grid grid-cols-2 gap-4">
            <Field label="Volledige naam">
              <input
                value={profiel.emailName}
                onChange={(event) => setProfiel({ emailName: event.target.value })}
                placeholder="John Doe"
                className={inputClass}
              />
            </Field>
            <Field label="Roepnaam">
              <input
                value={profiel.displayName}
                onChange={(event) => setProfiel({ displayName: event.target.value })}
                placeholder="John"
                className={inputClass}
              />
            </Field>
          </div>
        </div>

        {/* Geen lijn, maar wel dezelfde ruimte: 24 px plus de pixel die de
            rand innam, zodat Algemeen op dezelfde plek blijft staan. */}
        <div className="pt-[25px]">
          <Gruppekop>Algemeen</Gruppekop>
          {/* Weergave en temperatuur staan ook op mobiel naast elkaar. */}
          <div className="mt-4 grid grid-cols-2 gap-4">
            <Field label="Weergave">
              <select
                value={settings.theme}
                onChange={(event) => updateSettings({ theme: event.target.value as typeof settings.theme })}
                className={inputClass}
              >
                <option value="system">Systeem</option>
                <option value="light">Licht</option>
                <option value="dark">Donker</option>
              </select>
            </Field>
            <Field label="Temperatuur">
              <select
                value={settings.units}
                onChange={(event) => updateSettings({ units: event.target.value as typeof settings.units })}
                className={inputClass}
              >
                <option value="c">Celsius</option>
                <option value="f">Fahrenheit</option>
              </select>
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Weerlocatie">
              <select
                value={settings.locationMode}
                onChange={(event) =>
                  updateSettings({ locationMode: event.target.value as typeof settings.locationMode })
                }
                className={inputClass}
              >
                <option value="auto">Detecteer waar ik ben</option>
                <option value="city">Gebruik een stad</option>
              </select>
              {settings.locationMode === "city" ? (
                <input
                  value={settings.city}
                  placeholder="Stadsnaam"
                  onChange={(event) => updateSettings({ city: event.target.value })}
                  className={`${inputClass} mt-2`}
                />
              ) : null}
            </Field>
          </div>
        </div>
      </div>
    </section>
  );
}

function AgentsSection({
  server,
  selectedProvider,
  onSelectProvider,
  apiKey,
  setApiKey,
  model,
  setModel,
  providerEnabled,
  setProviderEnabled,
  saving,
  onSaveProvider,
}: {
  server: ServerSettings | null;
  selectedProvider: string;
  onSelectProvider: (v: string) => void;
  apiKey: string;
  setApiKey: (v: string) => void;
  model: string;
  setModel: (v: string) => void;
  providerEnabled: boolean;
  setProviderEnabled: (v: boolean) => void;
  saving: boolean;
  onSaveProvider: () => void;
}) {
  const provider = server?.providers?.[selectedProvider] || { apiKeySet: false, model: "", enabled: false };
  const defaults = PROVIDER_DEFAULTS[selectedProvider] || { model: "", placeholder: "sk-…" };

  return (
    <section>
      <SectionTitle
        title="Agent"
        hint="Kies een AI-provider en configureer de API-sleutel en model. De sleutels worden alleen op de server opgeslagen."
      />
      <div className="space-y-5">
        <Field label="Provider">
          <select
            value={selectedProvider}
            onChange={(event) => onSelectProvider(event.target.value)}
            className={inputClass}
          >
            {PROVIDER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </Field>

        <Field label="API-sleutel">
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={provider.apiKeySet ? "••••••••••••" : defaults.placeholder}
              autoComplete="off"
              className={inputClass}
            />
            <button type="button" onClick={onSaveProvider} disabled={saving} className={primaryClass}>
              Opslaan
            </button>
          </div>
          <Status dot={provider.apiKeySet === true} label={provider.apiKeySet ? "Sleutel aanwezig" : "Nog geen sleutel"} />
        </Field>

        <Field label="Model">
          <div className="flex gap-2">
            <input value={model} onChange={(event) => setModel(event.target.value)} className={inputClass} />
            <button type="button" onClick={onSaveProvider} disabled={saving} className={primaryClass}>
              Opslaan
            </button>
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--faint)]">Bijv. {defaults.model} of een eigen model-ID.</p>
        </Field>

        <Field label="Actief">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={providerEnabled}
              onChange={(event) => setProviderEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-[var(--line)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]"
            />
            <span className="text-[14px] text-[var(--ink)]">{providerEnabled ? "Actief" : "Inactief"}</span>
          </div>
        </Field>
      </div>
    </section>
  );
}

function ConnectionsSection({
  server,
  gmailToken,
  setGmailToken,
  signature,
  setSignature,
  saving,
  zonderTitel = false,
  onDisconnect,
  onSaveGmail,
  onSaveSignature,
}: {
  server: ServerSettings | null;
  gmailToken: string;
  setGmailToken: (v: string) => void;
  signature: string;
  setSignature: (v: string) => void;
  saving: boolean;
  /** In "Mail & AI" staat de kop al boven dit blok. */
  zonderTitel?: boolean;
  onDisconnect: () => void;
  onSaveGmail: () => void;
  onSaveSignature: () => void;
}) {
  const connection = server?.gmail.connection ?? null;
  // Zoals bij een binnenkomende HTML-mail: eerst klikken, anders scrolt de
  // pagina niet meer zodra je met je vinger over het veld gaat.
  const [vakActief, setVakActief] = useState(false);
  const vak = useRef<HTMLTextAreaElement | null>(null);
  return (
    <section>
      {zonderTitel ? null : (
        <SectionTitle title="Verbindingen" hint="Google Agenda loopt via je Google-login. Gmail op de achtergrond heeft een apart server-token nodig." />
      )}
      <div className="space-y-4">
        <div className="rounded-2xl border border-[var(--line)] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[14px] font-semibold max-md:text-[15px]">Google Agenda</p>
              <p className="mt-0.5 text-[13px] text-[var(--muted)] max-md:text-[14px]">Agenda lezen via je Google-account.</p>
            </div>
            <Status dot={server?.calendar.configured === true} label={server?.calendar.configured ? "Gekoppeld" : "Niet geconfigureerd"} />
          </div>
          {!server?.calendar.configured ? (
            <p className="mt-2 text-[12px] leading-5 text-[var(--muted)]">
              Zet AUTH_GOOGLE_ID en AUTH_GOOGLE_SECRET in .env.local, log daarna opnieuw in met Google.
            </p>
          ) : null}
        </div>

        <div className="rounded-2xl border border-[var(--line)] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[14px] font-semibold max-md:text-[15px]">Gmail</p>
              <p className="mt-0.5 truncate text-[13px] text-[var(--muted)]">
                {connection ? connection.email : "Alleen-lezen koppeling met je Gmail-inbox."}
              </p>
            </div>
            <Status
              dot={connection?.status === "connected"}
              label={connection ? "Gekoppeld" : "Niet gekoppeld"}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {connection ? (
              <button type="button" onClick={onDisconnect} disabled={saving} className={primaryClass}>
                Ontkoppelen
              </button>
            ) : (
              <a href="/api/gmail/connect" className={`${primaryClass} inline-block text-center no-underline`}>
                Gmail koppelen
              </a>
            )}
            <span className="text-[12px] text-[var(--muted)]">scope: gmail.modify</span>
          </div>

          <p className="mt-2 text-[12px] leading-5 text-[var(--muted)]">
            Lezen, archiveren en verwijderen. De refresh token wordt versleuteld op de server bewaard en nooit naar de browser gestuurd.
          </p>
          {server?.gmail.redirectUri ? (
            <p className="mt-1 break-all text-[11px] leading-5 text-[var(--muted)]">
              Redirect URI: <span className="font-mono">{server.gmail.redirectUri}</span>
            </p>
          ) : null}
          {connection?.status === "needs_reconnect" ? (
            <p className="mt-2 text-[12px] leading-5 text-[var(--danger)]">
              De toestemming is ingetrokken of de verbinding werkt niet meer. Koppel opnieuw om verder te gaan.
            </p>
          ) : null}
        </div>

        <div className="rounded-2xl border border-[var(--line)] px-4 py-3">
          <p className="text-[14px] font-semibold">E-mailhandtekening</p>
          <div className="mt-3">
            <div className="relative">
              <textarea
                ref={vak}
                value={signature}
                onChange={(event) => setSignature(event.target.value)}
                onFocus={() => setVakActief(true)}
                onBlur={() => setVakActief(false)}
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
            {/* Zoals hij onder een mail komt te staan, zodat je meteen ziet wat
                er verstuurd wordt. */}
            {signature.trim() ? (
              <div className="mt-3 rounded-xl border border-[var(--line)] px-3 py-2">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[var(--muted)] uppercase">Voorbeeld</p>
                {/* De handtekening is vaak breder dan de kaart: hij houdt zijn
                    eigen breedte en je veegt er horizontaal doorheen. */}
                <div className="mt-1 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div
                    className="handtekening w-max text-[14px] leading-6 text-[var(--ink)] [&_img]:max-w-[190px]"
                    dangerouslySetInnerHTML={{ __html: opschonenHandtekening(signature) }}
                  />
                </div>
              </div>
            ) : null}
            <button type="button" onClick={onSaveSignature} disabled={saving} className={`${primaryClass} mt-3`}>
              Handtekening opslaan
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function ServerSection({
  server,
  koppelingen,
}: {
  server: ServerSettings | null;
  /** De koppelingen staan in hetzelfde blok, onder de kop. */
  koppelingen?: React.ReactNode;
}) {
  return (
    <section>
      <SectionTitle title="Mail" hint="De koppeling met Gmail, je agenda en de handtekening onder je mails." />
      <div className="space-y-5">
        {koppelingen}
      </div>
    </section>
  );
}

/**
 * Waar de gegevens staan en wie de agent mag starten. Los van de mail zelf: dit
 * gaat over de server, niet over de inhoud.
 */
function OpslagSection({ server }: { server: ServerSettings | null }) {
  const supabase = server?.supabase;
  const klaar = supabase?.configured === true;
  const tabellen = [supabase?.agentStateReady, supabase?.settingsReady, supabase?.userStateReady];
  const tabellenKlaar = tabellen.every(Boolean);
  const gmailKlaar = supabase?.gmailReady === true;
  const bucketKlaar = supabase?.scanBucketReady === true;

  return (
    <section>
      <SectionTitle title="Opslag & cron" hint="Waar de gegevens staan en wie de agent mag starten." />
      <div className="grid gap-3 sm:grid-cols-2">
        <Tegel
          label="SUPABASE"
          waarde={klaar ? "Verbonden" : "Niet geconfigureerd"}
          detail={klaar ? "Gegevens blijven bewaard tussen runs" : supabase?.missing.join(", ") || "Sleutels ontbreken"}
          ok={klaar}
        />
        <Tegel
          label="TABELLEN"
          waarde={tabellenKlaar ? "Aanwezig" : "Ontbreken"}
          detail={tabellenKlaar ? "dw_agent_state · dw_agent_settings · dw_user_state" : "Draai de migraties uit supabase/"}
          ok={tabellenKlaar}
        />
        <Tegel
          label="GMAIL"
          waarde={gmailKlaar ? "Tabellen aanwezig" : "Tabellen ontbreken"}
          detail={gmailKlaar ? "Berichten, imports en voorstellen" : "Draai supabase/migrate-gmail.sql"}
          ok={gmailKlaar}
        />
        <Tegel
          label="SCANS"
          waarde={bucketKlaar ? "Bucket aanwezig" : "Geen bucket"}
          detail="Voor geüploade factuurfoto's"
          ok={bucketKlaar}
        />
        <Tegel
          label="CRON"
          waarde={server?.cronSecret ? "Beveiligd" : "Open in ontwikkeling"}
          detail={server?.cronSecret ? "Alleen met het juiste token" : "Zet CRON_SECRET in .env.local"}
          ok={server?.cronSecret === true}
        />
        <Tegel
          label="SESSIE"
          waarde={server?.auth.secretSet ? "Ondertekend" : "Geen AUTH_SECRET"}
          detail={server?.auth.url ?? "AUTH_URL niet gezet"}
          ok={server?.auth.secretSet === true}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-[var(--line)] px-4 py-3 text-[12px] text-[var(--muted)]">
        <span className="font-semibold text-[var(--ink)]">Agentschema</span>
        <span className="font-mono text-[11px]">POST /api/cron/triage</span>
        <span>·</span>
        <span className="font-mono text-[11px]">Authorization: Bearer &lt;CRON_SECRET&gt;</span>
      </div>
    </section>
  );
}

/** Eén statuskaartje: label, stand en een regel uitleg. */
function Tegel({ label, waarde, detail, ok }: { label: string; waarde: string; detail: string; ok: boolean }) {
  return (
    <div
      className="rounded-2xl border px-4 py-3"
      // Een lichte tint van dezelfde kleur als het lampje: zo lees je in één
      // oogopslag wat er wel en niet staat, zonder extra iconen.
      style={{
        borderColor: ok ? "color-mix(in srgb, var(--dot-green) 26%, var(--line))" : "color-mix(in srgb, var(--dot-orange) 34%, var(--line))",
        background: ok ? "color-mix(in srgb, var(--dot-green) 6%, transparent)" : "color-mix(in srgb, var(--dot-orange) 7%, transparent)",
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10.5px] font-semibold tracking-[0.14em] text-[var(--muted)]">{label}</p>
        <span
          aria-hidden
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ background: ok ? "var(--dot-green)" : "var(--dot-orange)" }}
        />
      </div>
      <p className="mt-1 text-[14px] font-semibold text-[var(--ink)]">{waarde}</p>
      <p className="mt-0.5 text-[12px] leading-5 text-[var(--muted)]">{detail}</p>
    </div>
  );
}

/** Klein kopje boven een groep velden, zoals in de statuskaartjes. */
function Gruppekop({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10.5px] font-semibold tracking-[0.14em] text-[var(--muted)] uppercase">{children}</p>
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

function Status({ dot, label }: { dot: boolean; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold">
      <span className={`h-1.5 w-1.5 rounded-full ${dot ? "bg-[var(--dot-green)]" : "bg-[var(--faint)]"}`} />
      {label}
    </span>
  );
}

// Zelfde veldstijl als de agenda-sheet: alleen een lijn onder het veld.
const inputClass = "veld-underline h-9 px-0 py-0 text-[15px] text-ink";
const areaClass = "veld-underline px-0 py-2 text-[15px] text-ink";
/** HTML lees je het beste in een vaste breedte, twee maten kleiner dan de rest. */
const htmlAreaClass =
  // `!` omdat de mobiele regel alle invulvelden op 16 px zet (tegen inzoomen);
  // dit veld moet juist klein blijven.
  "veld-underline px-0 py-2 font-[Courier_New,Courier,monospace] !text-[13px] leading-[1.55] text-ink";

// Zelfde knop als in de andere sheets en op de kaarten.
const primaryClass =
  "btn-primary focus-ring shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold disabled:opacity-60";