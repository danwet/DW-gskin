"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import type { XDMGesprek } from "@/lib/x/types";
import { xFoutMelding } from "@/lib/x/client";
import { xDatum } from "@/lib/x/tekst";
import { netteTweet } from "@/lib/schrijfregel";
import { XLogo } from "./XLogo";
import { XTweetTekst } from "./XTweet";
import { useGskinDocumentvel } from "./GskinDocumentvel";

type FoutInfo = { melding: string; code?: string; reconnectUrl?: string };

type DmLijstAntwoord = {
  gesprekken?: XDMGesprek[];
  selfId?: string | null;
  nextCursor?: string | null;
  fetchedAt?: number;
  stale?: boolean;
  warning?: unknown;
  error?: string;
  code?: string;
  reconnectUrl?: string;
};

type DmDetailAntwoord = {
  gesprek?: XDMGesprek;
  selfId?: string | null;
  fetchedAt?: number;
  stale?: boolean;
  warning?: unknown;
};

function foutInfo(data: unknown, terugval: string): FoutInfo {
  const raw = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  return {
    melding: xFoutMelding(data, terugval),
    code: typeof raw.code === "string" ? raw.code : undefined,
    reconnectUrl: typeof raw.reconnectUrl === "string" ? raw.reconnectUrl : undefined,
  };
}

const koppelKnop = "focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--blue)] px-4 py-2 text-[13px] font-semibold text-white no-underline";
const zachtKnop = "glass-chip focus-ring inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium text-[var(--ink)]";

function deelnemersZonderJij(gesprek: XDMGesprek, selfId: string | null) {
  if (!selfId || gesprek.participants.length <= 1) return gesprek.participants;
  const anderen = gesprek.participants.filter(deelnemer => deelnemer.id !== selfId);
  return anderen.length ? anderen : gesprek.participants;
}

function deelnemerNaam(deelnemer: XDMGesprek["participants"][number]): string {
  return deelnemer.name || (deelnemer.username ? `@${deelnemer.username}` : "Onbekende gebruiker");
}

function gesprekNaam(gesprek: XDMGesprek, selfId: string | null): string {
  const deelnemers = deelnemersZonderJij(gesprek, selfId);
  if (!deelnemers.length) return "DM";
  const namen = deelnemers.map(deelnemerNaam);
  if (namen.length <= 2) return namen.join(", ");
  return `${namen[0]} +${namen.length - 1}`;
}

function gesprekAvatar(gesprek: XDMGesprek, selfId: string | null): string | null {
  const deelnemers = deelnemersZonderJij(gesprek, selfId);
  return deelnemers.find(deelnemer => deelnemer.avatarUrl)?.avatarUrl
    ?? gesprek.participants.find(deelnemer => deelnemer.avatarUrl)?.avatarUrl
    ?? null;
}

function gesprekSubtekst(gesprek: XDMGesprek, selfId: string | null): string {
  const deelnemers = deelnemersZonderJij(gesprek, selfId);
  const gebruikersnamen = deelnemers.map(deelnemer => deelnemer.username ? `@${deelnemer.username}` : "").filter(Boolean);
  if (gebruikersnamen.length) return gebruikersnamen.join(", ");
  return gesprek.type === "group" ? `Groep · ${deelnemers.length} deelnemers` : "Direct bericht";
}

function DMAvatar({ url }: { url: string | null }) {
  const [kapot, zetKapot] = useState(false);
  return <span className="gskin-x-avatar" style={{ width: 36, height: 36 }} aria-hidden="true">
    {url && !kapot
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={url} alt="" width={36} height={36} referrerPolicy="no-referrer" loading="lazy" onError={() => zetKapot(true)} />
      : <XLogo size={16} />}
  </span>;
}

function XDMGesprekPreview({ gesprek, selfId }: { gesprek: XDMGesprek; selfId: string | null }) {
  const [detail, zetDetail] = useState<XDMGesprek | null>(null);
  const [eigenId, zetEigenId] = useState<string | null>(selfId);
  const [laden, zetLaden] = useState(true);
  const [fout, zetFout] = useState("");

  const laad = useCallback(async (force = false) => {
    zetLaden(true);
    zetFout("");
    try {
      const r = await fetch(`/api/x/dm/${encodeURIComponent(gesprek.id)}${force ? "?force=1" : ""}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as DmDetailAntwoord;
      if (!r.ok || !data.gesprek) throw new Error(xFoutMelding(data, "DM-gesprek kon niet worden geladen."));
      zetDetail(data.gesprek);
      if (data.selfId !== undefined) zetEigenId(data.selfId ?? null);
    } catch (error) {
      zetFout(error instanceof Error ? error.message : "DM-gesprek kon niet worden geladen.");
    } finally {
      zetLaden(false);
    }
  }, [gesprek.id]);

  useEffect(() => { void laad(false); }, [laad]);

  const volledig = detail ?? gesprek;
  const naam = gesprekNaam(volledig, eigenId);
  const berichten = (volledig.messages ?? []).filter(bericht => bericht.text.trim() || bericht.attachments.length);
  const laatste = volledig.lastMessage
    ? [{
        id: `laatste-${volledig.id}`,
        text: volledig.lastMessage,
        direction: eigenId && volledig.lastSenderId === eigenId ? "out" : "in",
        sentAt: volledig.updatedAt,
        senderId: volledig.lastSenderId ?? "",
        senderUsername: null,
        senderName: null,
        conversationId: volledig.id,
        eventType: "MessageCreate",
        attachments: [],
      }]
    : [];
  const toon = berichten.length ? berichten : laatste;

  return <div className="gskin-x gskin-x-dm-preview">
    <div className="gskin-x-balk">
      <span className="gskin-x-merk">DM</span>
      <span className="gskin-x-bijgewerkt">{naam}</span>
      <button type="button" className={zachtKnop} disabled={laden} onClick={() => void laad(true)}>
        <RefreshCw size={14} className={laden ? "animate-spin" : undefined} aria-hidden />
        Vernieuwen
      </button>
    </div>
    {fout && <p role="alert" className="gskin-x-melding">{fout}</p>}
    {laden && !detail && <p role="status" className="gskin-x-status"><Loader2 size={15} className="animate-spin" aria-hidden /> Gesprek laden…</p>}
    {!laden && !toon.length && !fout && <p className="gskin-x-status">Geen berichten in dit gesprek.</p>}
    {toon.length > 0 && <div className="gskin-x-dm-berichten">
      {toon.map(bericht => {
        const uitgaand = bericht.direction === "out" || Boolean(eigenId && bericht.senderId === eigenId);
        const deelnemer = volledig.participants.find(item => item.id === bericht.senderId);
        const afzender = bericht.senderName || deelnemerNaam(deelnemer ?? { id: "", name: null, username: bericht.senderUsername, avatarUrl: null });
        const tekst = bericht.text || (bericht.attachments.length ? "Bijlage" : "");
        const bijlagen = [...new Set(bericht.attachments.map(item => item.url).filter((url): url is string => Boolean(url)))];
        const auteur = uitgaand ? undefined : (bericht.senderName || deelnemer?.name || undefined);
        return <article key={bericht.id} className="gskin-x-dm-bericht" data-richting={uitgaand ? "out" : "in"}>
          <header className="gskin-x-dm-bericht-kop">
            <strong>{uitgaand ? "Jij" : afzender}</strong>
            {bericht.sentAt && <span>{xDatum(bericht.sentAt)}</span>}
          </header>
          {tekst && <XTweetTekst tekst={tekst} auteur={auteur} />}
          {bijlagen.length > 0 && <p className="gskin-x-dm-bijlage">
            {bijlagen.map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">Bijlage {index + 1}</a>)}
          </p>}
        </article>;
      })}
    </div>}
  </div>;
}

export function XDM() {
  const [gesprekken, zetGesprekken] = useState<XDMGesprek[]>([]);
  const [nextCursor, zetNextCursor] = useState<string | null>(null);
  const [selfId, zetSelfId] = useState<string | null>(null);
  const [fetchedAt, zetFetchedAt] = useState<number | null>(null);
  const [laden, zetLaden] = useState(true);
  const [verversen, zetVerversen] = useState(false);
  const [fout, zetFout] = useState<FoutInfo | null>(null);
  const [verversFout, zetVerversFout] = useState("");
  const [meerBezig, zetMeerBezig] = useState(false);
  const [meerFout, zetMeerFout] = useState("");
  const eersteKeer = useRef(true);
  const bezig = useRef(false);
  const meerBezigRef = useRef(false);
  const gesprekkenRef = useRef<XDMGesprek[]>([]);
  const documentvel = useGskinDocumentvel();
  useEffect(() => { gesprekkenRef.current = gesprekken; }, [gesprekken]);

  const laad = useCallback(async (force = false) => {
    if (bezig.current) return;
    bezig.current = true;
    const eerste = eersteKeer.current;
    if (eerste) zetLaden(true); else zetVerversen(true);
    if (!force) zetVerversFout("");
    try {
      const r = await fetch(`/api/x/dm${force ? "?force=1" : ""}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as DmLijstAntwoord;
      if (!r.ok) {
        const info = foutInfo(data, "DM-gesprekken konden niet worden geladen.");
        if (eerste) zetFout(info);
        else zetVerversFout(info.melding);
        return;
      }
      zetFout(null);
      zetGesprekken(Array.isArray(data.gesprekken) ? data.gesprekken : []);
      zetNextCursor(typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null);
      zetFetchedAt(typeof data.fetchedAt === "number" ? data.fetchedAt : null);
      if (data.selfId !== undefined) zetSelfId(data.selfId ?? null);
      if (data.stale && data.warning) zetVerversFout(foutInfo(data.warning, "X is tijdelijk niet beschikbaar.").melding);
      else zetVerversFout("");
    } catch {
      const melding = "X is tijdelijk niet beschikbaar. Probeer het later opnieuw.";
      if (eerste) zetFout({ melding, code: "unavailable" });
      else zetVerversFout(melding);
    } finally {
      eersteKeer.current = false;
      bezig.current = false;
      zetLaden(false);
      zetVerversen(false);
    }
  }, []);

  useEffect(() => {
    void laad(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void laad(false);
    }, 15 * 60_000);
    return () => window.clearInterval(timer);
  }, [laad]);

  const laadMeer = useCallback(async () => {
    if (!nextCursor || meerBezigRef.current) return;
    meerBezigRef.current = true;
    zetMeerBezig(true);
    zetMeerFout("");
    const cursor = nextCursor;
    try {
      const r = await fetch(`/api/x/dm?cursor=${encodeURIComponent(cursor)}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as DmLijstAntwoord;
      if (!r.ok) {
        zetMeerFout(foutInfo(data, "Oudere gesprekken laden mislukt.").melding);
        return;
      }
      const nieuw = Array.isArray(data.gesprekken) ? data.gesprekken : [];
      const volgende = typeof data.nextCursor === "string" && data.nextCursor ? data.nextCursor : null;
      const bekend = new Set(gesprekkenRef.current.map(gesprek => gesprek.id));
      const groei = nieuw.length > bekend.size || nieuw.some(gesprek => !bekend.has(gesprek.id));
      zetGesprekken(nieuw);
      zetNextCursor(!groei && volgende === cursor ? null : volgende);
      if (typeof data.fetchedAt === "number") zetFetchedAt(data.fetchedAt);
      if (data.selfId !== undefined) zetSelfId(data.selfId ?? null);
    } catch {
      zetMeerFout("X is tijdelijk niet beschikbaar.");
    } finally {
      meerBezigRef.current = false;
      zetMeerBezig(false);
    }
  }, [nextCursor]);

  const reconnect = fout?.reconnectUrl || "/api/x/connect";

  function openGesprek(gesprek: XDMGesprek, event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) {
    if (!documentvel) return;
    documentvel.open(event as React.MouseEvent<HTMLElement>, {
      sleutel: `x-dm:${gesprek.id}`,
      titel: `DM · ${gesprekNaam(gesprek, selfId)}`,
      inhoud: <XDMGesprekPreview gesprek={gesprek} selfId={selfId} />,
    });
  }

  return <div className="gskin-x">
    <div className="gskin-x-balk">
      <span className="gskin-x-merk">DM</span>
      {fetchedAt && <span className="gskin-x-bijgewerkt">Bijgewerkt {xDatum(new Date(fetchedAt).toISOString())}</span>}
      <button type="button" className={zachtKnop} disabled={laden || verversen} onClick={() => void laad(true)}>
        <RefreshCw size={14} className={verversen ? "animate-spin" : undefined} aria-hidden />
        {verversen ? "Vernieuwen…" : "Vernieuwen"}
      </button>
    </div>

    {verversFout && <p role="status" className="gskin-x-melding">{verversFout}</p>}

    {laden && !gesprekken.length && !fout && (
      <p role="status" className="gskin-x-status"><Loader2 size={15} className="animate-spin" aria-hidden /> DM-gesprekken laden…</p>
    )}

    {fout && !gesprekken.length && (
      <div className="gskin-x-leeg" role="status">
        <p>{fout.melding}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {fout.code === "not_connected" || fout.code === "not_configured" ? (
            <a href="/instellingen?socialit=x" className={koppelKnop}>Naar Instellingen → Socialit</a>
          ) : null}
          {fout.code === "needs_reconnect" || fout.code === "missing_scopes" ? (
            <a href={reconnect} className={koppelKnop}>Opnieuw verbinden</a>
          ) : null}
          {fout.code !== "not_configured" && (
            <button type="button" className={zachtKnop} onClick={() => void laad(true)}>Opnieuw proberen</button>
          )}
        </div>
      </div>
    )}

    {!laden && !fout && gesprekken.length === 0 && (
      <div className="gskin-x-leeg">
        <p>Nog geen DM-gesprekken.</p>
      </div>
    )}

    {gesprekken.length > 0 && <ul className="gskin-x-lijst">
      {gesprekken.map(gesprek => {
        const naam = gesprekNaam(gesprek, selfId);
        const laatste = netteTweet(gesprek.lastMessage, { van: naam });
        const uitgaand = Boolean(selfId && gesprek.lastSenderId === selfId);
        const preview = laatste ? `${uitgaand ? "Jij: " : ""}${laatste}` : "Geen berichten";
        return <li key={gesprek.id}>
          <article className="gskin-x-kaart gskin-x-dm-kaart">
            <button type="button" className="gskin-x-dm-open focus-ring"
              onClick={event => openGesprek(gesprek, event)}
              aria-label={`DM-gesprek met ${naam} openen`}>
              <DMAvatar url={gesprekAvatar(gesprek, selfId)} />
              <span className="gskin-x-dm-inhoud">
                <span className="gskin-x-dm-kop">
                  <strong className="gskin-x-dm-naam">{naam}</strong>
                  {gesprek.unreadCount > 0 && <span className="gskin-x-dm-ongelezen" aria-label={`${gesprek.unreadCount} ongelezen`}>{gesprek.unreadCount}</span>}
                  {gesprek.updatedAt && <span className="gskin-x-dm-tijd">{xDatum(gesprek.updatedAt)}</span>}
                </span>
                <span className="gskin-x-dm-sub">{gesprekSubtekst(gesprek, selfId)}</span>
                <span className="gskin-x-dm-laatste">{preview}</span>
              </span>
            </button>
          </article>
        </li>;
      })}
    </ul>}

    {meerFout && <p role="alert" className="gskin-x-actie-fout">{meerFout}</p>}
    {nextCursor && gesprekken.length > 0 && (
      <div className="gskin-x-meer">
        <button type="button" className={zachtKnop} disabled={meerBezig} onClick={() => void laadMeer()}>
          {meerBezig ? "Oudere gesprekken laden…" : "Meer gesprekken laden"}
        </button>
      </div>
    )}
  </div>;
}
