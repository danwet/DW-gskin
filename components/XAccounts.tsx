"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { XAccount } from "@/lib/x/types";
import { XLogo } from "./XLogo";

type Antwoord = {
  configured?: boolean;
  accounts?: XAccount[];
  missing?: string[];
  error?: string;
  code?: string;
  reconnectUrl?: string;
};

const knop = "glass-chip focus-ring inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[var(--ink)]";
const primair = "focus-ring inline-flex items-center justify-center gap-2 rounded-full bg-[var(--blue)] px-4 py-2 text-sm font-semibold text-white no-underline disabled:opacity-50";

export function XAccounts() {
  const [laden, zetLaden] = useState(true);
  const [accounts, zetAccounts] = useState<XAccount[]>([]);
  const [geconfigureerd, zetGeconfigureerd] = useState(true);
  const [fout, zetFout] = useState("");
  const [melding, zetMelding] = useState("");
  const [bezig, zetBezig] = useState<string | null>(null);
  const [bevestig, zetBevestig] = useState<string | null>(null);

  const laad = useCallback(async (force = false) => {
    zetFout("");
    try {
      const r = await fetch("/api/x/accounts" + (force ? "?force=1" : ""), { cache: "no-store" });
      const data = (await r.json().catch(() => ({}))) as Antwoord;
      if (!r.ok) throw new Error(data.error || "X-accounts konden niet worden geladen.");
      zetGeconfigureerd(data.configured !== false);
      zetAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch (error) {
      zetFout(error instanceof Error ? error.message : "X-accounts konden niet worden geladen.");
    } finally {
      zetLaden(false);
    }
  }, []);

  useEffect(() => { void laad(); }, [laad]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("x");
    const reden = params.get("reason");
    if (status === "connected") zetMelding("X-account gekoppeld.");
    else if (status === "not_configured") zetMelding("Socialit is nog niet geconfigureerd.");
    else if (status === "error") zetFout("Koppelen mislukt" + (reden ? `: ${reden}` : "."));
    if (params.get("socialit") === "x" || params.get("accounts") === "x") {
      window.setTimeout(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("socialit");
        url.searchParams.delete("accounts");
        url.searchParams.delete("x");
        url.searchParams.delete("reason");
        window.history.replaceState(window.history.state, "", url.pathname + url.search);
      }, 0);
    }
  }, []);

  async function verbreek(account: XAccount) {
    if (bezig) return;
    zetBezig(account.id);
    zetBevestig(null);
    zetFout("");
    zetMelding("");
    try {
      const r = await fetch("/api/x/accounts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: account.id }),
      });
      const data = (await r.json().catch(() => ({}))) as Antwoord;
      if (!r.ok) throw new Error(data.error || "Verbinding verbreken is mislukt.");
      zetMelding("X-verbinding verbroken.");
      await laad(true);
    } catch (error) {
      zetFout(error instanceof Error ? error.message : "Verbinding verbreken is mislukt.");
    } finally {
      zetBezig(null);
    }
  }

  return <div className="space-y-4">
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[var(--card)]">
          <XLogo size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-[15px] text-[var(--ink)]">X (Twitter)</strong>
          <span className="block text-[13px] text-[var(--muted)]">
            {!geconfigureerd ? "Niet geconfigureerd" : accounts.length ? "Gekoppeld via Socialit" : "Niet gekoppeld"}
          </span>
        </span>
        {geconfigureerd && <a href="/api/x/connect" className={primair}>Verbinden met X</a>}
      </div>

      {melding && <p role="status" className="mt-3 text-[13px] text-[var(--muted)]">{melding}</p>}
      {fout && <p role="alert" className="mt-3 text-[13px] text-[var(--danger)]">{fout}</p>}

      {!geconfigureerd && (
        <div className="mt-4 rounded-xl bg-[var(--blue-soft)] px-3 py-3 text-[13px] leading-5 text-[var(--ink)]">
          Zet <code className="font-mono">SOCIALIT_API_KEY</code> op de server (Vercel of <code className="font-mono">.env.local</code>).
          Maak de sleutel in Socialit onder <em>Manage → API keys</em> met schrijfrechten voor reageren en reposten.
          Optioneel: <code className="font-mono">SOCIALIT_PROFILE_ID</code> en <code className="font-mono">SOCIALIT_X_ACCOUNT_ID</code>.
        </div>
      )}
    </section>

    {laden && <p className="text-sm text-[var(--muted)]">X-account laden…</p>}

    {!laden && geconfigureerd && accounts.map(account => {
      const naam = account.displayName || account.name || account.username || account.id;
      const status = account.needsReconnect || account.status === "needs_reconnect" ? "Opnieuw verbinden" : "Gekoppeld";
      return <section key={account.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4">
        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--glass-bg-soft)]">
          {account.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <span className="grid h-full w-full place-items-center text-[var(--muted)]"><XLogo size={16} /></span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[14px] text-[var(--ink)]">{naam}</strong>
          <span className="block truncate text-[12px] text-[var(--muted)]">
            {account.username ? `@${account.username}` : account.id} · {status}
          </span>
        </span>
        <div className="flex flex-wrap gap-2">
          {account.needsReconnect && (
            <a href={`/api/x/connect?reconnect=${encodeURIComponent(account.id)}`} className={knop}>
              <RefreshCw size={14} aria-hidden /> Opnieuw verbinden
            </a>
          )}
          {bevestig === account.id ? (
            <>
              <span className="self-center text-[12px] text-[var(--muted)]">Verbinding verbreken?</span>
              <button type="button" className={knop} disabled={bezig === account.id} onClick={() => void verbreek(account)}>
                {bezig === account.id ? "Bezig…" : "Ja, verbreken"}
              </button>
              <button type="button" className={knop} disabled={bezig === account.id} onClick={() => zetBevestig(null)}>
                Annuleren
              </button>
            </>
          ) : (
            <button type="button" className={knop} disabled={bezig === account.id} onClick={() => zetBevestig(account.id)}>
              Verbinding verbreken
            </button>
          )}
        </div>
      </section>;
    })}

    {!laden && geconfigureerd && accounts.length === 0 && (
      <p className="text-[13px] leading-5 text-[var(--muted)]">
        Er is nog geen X-account gekoppeld. Klik op <strong>Verbinden met X</strong>; Socialit regelt de X-login en bewaart de
        OAuth-tokens server-side. Deze app bewaart alleen de Socialit API-key in environment variables.
      </p>
    )}

    <p className="text-[12px] leading-5 text-[var(--muted)]">
      Socialit vraagt bij het koppelen de focus-scopes aan (lezen van je Following Timeline, reacties, likes, reposten en
      schrijven). X rekent voor API-aanroepen prepaid credits; zie Socialit → Billing. Likes en unlikes zijn op X alleen
      beschikbaar met X API Enterprise-toegang.
    </p>
  </div>;
}
