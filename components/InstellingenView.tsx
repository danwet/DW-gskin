"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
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
};

type Category = "profiel" | "agents" | "verbindingen" | "server";

const CATEGORIES: { id: Category; label: string }[] = [
  { id: "profiel", label: "Profiel" },
  { id: "agents", label: "Agents" },
  { id: "verbindingen", label: "Verbindingen" },
  { id: "server", label: "Server & agent" },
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

export function InstellingenView() {
  const { settings, updateSettings } = useApp();
  const [category, setCategory] = useState<Category>("profiel");
  // Op mobiel staan de categorieën op één doorveegbare regel; het gekozen item
  // moet daar ook in beeld komen als je er via een andere weg komt.
  const actieveCategorie = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    actieveCategorie.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [category]);
  const [server, setServer] = useState<ServerSettings | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<string>("openai");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [providerEnabled, setProviderEnabled] = useState(false);
  const [gmailToken, setGmailToken] = useState("");
  const [signature, setSignature] = useState("");
  const [mailSource, setMailSource] = useState<ServerSettings["mail"]["source"]>("auto");
  const [fixtureStage, setFixtureStage] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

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
        setServer(data);
        const preferred =
          data.defaultProvider && data.providers[data.defaultProvider]
            ? data.defaultProvider
            : Object.keys(data.providers)[0] || "openai";
        setSelectedProvider(preferred);
        applyProviderToForm(preferred, data.providers[preferred]);
        setMailSource(data.mail.source);
        setFixtureStage(data.mail.fixtureStage);
        setSignature(data.email.signature);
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
      setMailSource(data.mail.source);
      setFixtureStage(data.mail.fixtureStage);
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

  return (
    <div className={PAGINA_VAK}>
      <PageTitle eyebrow="Dashboard" title="Instellingen" />
      <div className="flex flex-col gap-6 md:flex-row md:gap-8">
        <div className="flex flex-col border-b border-hairline pb-4 md:w-[220px] md:shrink-0 md:border-r md:border-b-0 md:p-6 md:pb-6">
          <nav
            // Op mobiel staan de keuzes op één regel en veeg je horizontaal
            // door de lijst; op desktop worden het gewone rijen.
            className="flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-smooth px-5 pt-1 pb-2 [scrollbar-width:none] md:mx-0 md:flex-col md:overflow-visible md:px-0 md:pt-2 md:pl-0 [&::-webkit-scrollbar]:hidden"
            aria-label="Instellingencategorieën"
          >
            {CATEGORIES.map((item) => (
              <button
                key={item.id}
                ref={category === item.id ? actieveCategorie : undefined}
                type="button"
                onClick={() => {
                  setCategory(item.id);
                  setNotice(null);
                }}
                aria-current={category === item.id ? "page" : undefined}
                className={`focus-ring shrink-0 snap-start py-2.5 pr-3 pl-5 text-left text-[14px] max-md:text-[16px] !font-semibold whitespace-nowrap ${
                  category === item.id
                    // Zelfde glas én dezelfde gedempte tint als het actieve
                    // menu-item en het actieve label in de focus-selectie.
                    ? "btn-primary menu-actief !text-[var(--ink)] rounded-full"
                    : "segment-hover rounded-full text-[var(--muted-app)] hover:text-[var(--ink)]/85"
                }`}
              >
                {item.label}
              </button>
            ))}
            {/* De triage heeft een eigen scherm; het menu-item daarvoor staat
                hier, niet meer in de navigatie. */}
            <Link
              href="/agent"
              className="focus-ring shrink-0 snap-start rounded-full py-2.5 pr-3 pl-5 text-left text-[14px] max-md:text-[16px] !font-semibold whitespace-nowrap text-[var(--muted-app)] segment-hover hover:text-[var(--ink)]/85"
            >
              Triage
            </Link>
          </nav>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 md:p-6">
          {category === "profiel" ? <ProfileSection settings={settings} updateSettings={updateSettings} /> : null}
          {category === "agents" ? (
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
          {category === "verbindingen" ? (
            <ConnectionsSection
              server={server}
              gmailToken={gmailToken}
              setGmailToken={setGmailToken}
              signature={signature}
              setSignature={setSignature}
              saving={saving}
              onDisconnect={() => void disconnectGmail()}
              onSaveGmail={() => void save({ gmailRefreshToken: gmailToken }, "Gmail-token opgeslagen (server-side).")}
              onSaveSignature={() => void save({ emailSignature: signature }, "E-mailhandtekening opgeslagen.")}
            />
          ) : null}
          {category === "server" ? (
            <ServerSection
              server={server}
              mailSource={mailSource}
              setMailSource={setMailSource}
              fixtureStage={fixtureStage}
              setFixtureStage={setFixtureStage}
              saving={saving}
              onSave={() => void save({ mailAgentSource: mailSource, fixtureStage }, "Agent-instellingen opgeslagen.")}
            />
          ) : null}
          {notice ? (
            <p className="mt-4 rounded-xl bg-[var(--blue-soft)] px-3 py-2 text-[13px] text-[var(--blue)]">{notice}</p>
          ) : null}
        </div>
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
}: {
  settings: ReturnType<typeof useApp>["settings"];
  updateSettings: ReturnType<typeof useApp>["updateSettings"];
}) {
  return (
    <section>
      <SectionTitle title="Profiel" hint="Hoe Dashboard jou aanspreekt en hoe het eruitziet." />
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Volledige naam (voor e-mail)">
            <input
              value={settings.emailName}
              onChange={(event) => updateSettings({ emailName: event.target.value })}
              placeholder="John Doe"
              className={inputClass}
            />
          </Field>
          <Field label="Roepnaam">
            <input
              value={settings.displayName}
              onChange={(event) => updateSettings({ displayName: event.target.value })}
              placeholder="John"
              className={inputClass}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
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
        title="Agents"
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
  onDisconnect: () => void;
  onSaveGmail: () => void;
  onSaveSignature: () => void;
}) {
  const connection = server?.gmail.connection ?? null;
  return (
    <section>
      <SectionTitle title="Verbindingen" hint="Google Agenda loopt via je Google-login. Gmail op de achtergrond heeft een apart server-token nodig." />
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
            <textarea
              value={signature}
              onChange={(event) => setSignature(event.target.value)}
              rows={5}
              aria-label="Handtekening (HTML)"
              placeholder={'<p>Met vriendelijke groet,<br/>Je naam</p>'}
              className={`w-full ${areaClass}`}
            />
            {/* Zoals hij onder een mail komt te staan, zodat je meteen ziet wat
                er verstuurd wordt. */}
            {signature.trim() ? (
              <div className="mt-3 rounded-xl border border-[var(--line)] px-3 py-2">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[var(--muted)] uppercase">Voorbeeld</p>
                <div
                  className="handtekening mt-1 text-[14px] leading-6 text-[var(--ink)] [&_img]:max-w-[190px]"
                  dangerouslySetInnerHTML={{ __html: opschonenHandtekening(signature) }}
                />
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
  mailSource,
  setMailSource,
  fixtureStage,
  setFixtureStage,
  saving,
  onSave,
}: {
  server: ServerSettings | null;
  mailSource: ServerSettings["mail"]["source"];
  setMailSource: (v: ServerSettings["mail"]["source"]) => void;
  fixtureStage: 1 | 2;
  setFixtureStage: (v: 1 | 2) => void;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <section>
      <SectionTitle title="Server & agent" hint="Status en bron van de achtergrondverwerking." />
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Mailbron">
            <select
              value={mailSource}
              onChange={(event) => setMailSource(event.target.value as ServerSettings["mail"]["source"])}
              className={inputClass}
            >
              <option value="auto">Automatisch</option>
              <option value="fixtures">Testdata</option>
              <option value="gmail">Gmail</option>
            </select>
          </Field>
          <Field label="Testdata-fase">
            <select value={fixtureStage} onChange={(event) => setFixtureStage(Number(event.target.value) as 1 | 2)} className={inputClass}>
              <option value={1}>1 · factuur zonder herinnering</option>
              <option value={2}>2 · met herinnering</option>
            </select>
          </Field>
        </div>
        <button type="button" onClick={onSave} disabled={saving} className={primaryClass}>
          Agent-instellingen opslaan
        </button>

        <div className="space-y-2 rounded-2xl border border-[var(--line)] px-4 py-3 text-[13px]">
          <p className="text-[11px] font-semibold tracking-[0.12em] text-[var(--muted)]">OPSLAG (SUPABASE)</p>
          <Status
            dot={server?.supabase.configured === true}
            label={server?.supabase.configured ? "Supabase geconfigureerd" : "Niet geconfigureerd — lokale bestanden"}
          />
          {server && !server.supabase.configured && server.supabase.missing.length > 0 ? (
            <p className="text-[12px] leading-5 text-[var(--muted)]">
              Ontbreekt: <span className="font-mono">{server.supabase.missing.join(", ")}</span>
            </p>
          ) : null}
          <Status dot={server?.supabase.settingsReady === true} label="Tabel dw_agent_settings" />
          <Status dot={server?.supabase.agentStateReady === true} label="Tabel dw_agent_state" />
          <Status
            dot={server?.supabase.gmailReady === true}
            label={server?.supabase.gmailReady ? "Gmail-tabellen (migrate-gmail.sql)" : "Gmail-tabellen ontbreken (migrate-gmail.sql)"}
          />
          <Status dot={server?.supabase.userStateReady === true} label="Tabel dw_user_state" />
          <Status dot={server?.supabase.scanBucketReady === true} label="Bucket voor scans" />
          {server && server.supabase.configured && !server.supabase.agentStateReady ? (
            <p className="pt-1 text-[12px] leading-5 text-[var(--muted)]">
              De tabellen ontbreken. Draai <span className="font-mono">supabase/migrate-nextauth.sql</span> in de
              Supabase SQL Editor; zonder die tabellen worden de demo-kaarten niet bewaard.
            </p>
          ) : null}
        </div>

        <div className="space-y-2 rounded-2xl border border-[var(--line)] px-4 py-3 text-[13px]">
          <Status dot={server?.cronSecret === true} label="CRON_SECRET op de server" />
          <Status dot={server?.agentApiKey === true} label="AGENT_API_KEY op de server" />
          <Status dot={server?.auth.secretSet === true} label="AUTH_SECRET op de server" />
        </div>
      </div>
    </section>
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

// Zelfde knop als in de andere sheets en op de kaarten.
const primaryClass =
  "btn-primary focus-ring shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold disabled:opacity-60";