"use client";

import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent, type ReactNode,
} from "react";
import { ImagePlus, Loader2, RefreshCw, Send, X } from "lucide-react";
import type { XDMBericht, XDMGesprek } from "@/lib/x/types";
import { xFoutMelding } from "@/lib/x/client";
import { xDatum } from "@/lib/x/tekst";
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

type DmBerichtAntwoord = {
  bericht?: XDMBericht;
  error?: string;
  code?: string;
  reconnectUrl?: string;
};

type Bijlage = { dataUrl: string; type: string; naam: string };

type XDMContextWaarde = {
  gesprekken: XDMGesprek[];
  selfId: string | null;
  nextCursor: string | null;
  fetchedAt: number | null;
  laden: boolean;
  verversen: boolean;
  fout: FoutInfo | null;
  verversFout: string;
  meerBezig: boolean;
  meerFout: string;
  laad: (force?: boolean) => Promise<void>;
  laadMeer: () => Promise<void>;
  werkGesprekBij: (gesprek: XDMGesprek) => void;
  markeerGelezen: (gesprekId: string) => void;
};

const XDMContext = createContext<XDMContextWaarde | null>(null);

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

const MAX_INVOER = 10_000;
const MAX_DATA_URL = 3_400_000;
const MAX_BESTAND_BYTES = 2_500_000;

export function XDMProvider({ children }: { children: ReactNode }) {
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
  const gelezenOp = useRef(new Map<string, number>());
  useEffect(() => { gesprekkenRef.current = gesprekken; }, [gesprekken]);

  const pasGelezenToe = useCallback((lijst: XDMGesprek[]) => lijst.map(gesprek => {
    const gelezen = gelezenOp.current.get(gesprek.id);
    if (gelezen && (Date.parse(gesprek.updatedAt) || 0) <= gelezen && gesprek.unreadCount > 0) {
      return { ...gesprek, unreadCount: 0 };
    }
    return gesprek;
  }), []);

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
      zetGesprekken(pasGelezenToe(Array.isArray(data.gesprekken) ? data.gesprekken : []));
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
  }, [pasGelezenToe]);

  useEffect(() => {
    if (document.documentElement.hasAttribute("data-gskin-desktop")) void laad(false);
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
      zetGesprekken(pasGelezenToe(nieuw));
      zetNextCursor(!groei && volgende === cursor ? null : volgende);
      if (typeof data.fetchedAt === "number") zetFetchedAt(data.fetchedAt);
      if (data.selfId !== undefined) zetSelfId(data.selfId ?? null);
    } catch {
      zetMeerFout("X is tijdelijk niet beschikbaar.");
    } finally {
      meerBezigRef.current = false;
      zetMeerBezig(false);
    }
  }, [nextCursor, pasGelezenToe]);

  const werkGesprekBij = useCallback((bijgewerkt: XDMGesprek) => {
    zetGesprekken(huidig => {
      const bestaat = huidig.some(gesprek => gesprek.id === bijgewerkt.id);
      const volgende = bestaat
        ? huidig.map(gesprek => gesprek.id === bijgewerkt.id ? {
            ...gesprek,
            ...bijgewerkt,
            participants: bijgewerkt.participants.length ? bijgewerkt.participants : gesprek.participants,
            messages: bijgewerkt.messages.length ? bijgewerkt.messages : gesprek.messages,
          } : gesprek)
        : [bijgewerkt, ...huidig];
      return [...volgende].sort((a, b) =>
        (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || b.id.localeCompare(a.id));
    });
  }, []);

  const markeerGelezen = useCallback((gesprekId: string) => {
    gelezenOp.current.set(gesprekId, Date.now());
    zetGesprekken(huidig => huidig.map(gesprek =>
      gesprek.id === gesprekId && gesprek.unreadCount > 0 ? { ...gesprek, unreadCount: 0 } : gesprek));
  }, []);

  return <XDMContext.Provider value={{
    gesprekken, selfId, nextCursor, fetchedAt, laden, verversen, fout, verversFout, meerBezig, meerFout,
    laad, laadMeer, werkGesprekBij, markeerGelezen,
  }}>
    {children}
  </XDMContext.Provider>;
}

export function useXDM() {
  const context = useContext(XDMContext);
  if (!context) throw new Error("useXDM moet binnen XDMProvider gebruikt worden.");
  return context;
}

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

function nieuweIdempotentie(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `x-dm-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function leesDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const lezer = new FileReader();
    lezer.onload = () => resolve(String(lezer.result ?? ""));
    lezer.onerror = () => reject(new Error("Bijlage kon niet worden gelezen."));
    lezer.readAsDataURL(file);
  });
}

async function verkleinAfbeelding(dataUrl: string): Promise<string> {
  const afbeelding = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Afbeelding kon niet worden gelezen."));
    el.src = dataUrl;
  });
  const basis = Math.min(1, 1600 / Math.max(afbeelding.naturalWidth, afbeelding.naturalHeight));
  for (const factor of [1, 0.75, 0.55, 0.4]) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(afbeelding.naturalWidth * basis * factor));
    canvas.height = Math.max(1, Math.round(afbeelding.naturalHeight * basis * factor));
    const context = canvas.getContext("2d");
    if (!context) break;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(afbeelding, 0, 0, canvas.width, canvas.height);
    for (const kwaliteit of [0.85, 0.72, 0.6]) {
      const uit = canvas.toDataURL("image/jpeg", kwaliteit);
      if (uit.length <= MAX_DATA_URL) return uit;
    }
  }
  return dataUrl;
}

function XDMGesprekPreview({ gesprek, selfId, werkGesprekBij }: {
  gesprek: XDMGesprek; selfId: string | null; werkGesprekBij: (gesprek: XDMGesprek) => void;
}) {
  const [detail, zetDetail] = useState<XDMGesprek | null>(null);
  const [eigenId, zetEigenId] = useState<string | null>(selfId);
  const [laden, zetLaden] = useState(true);
  const [fout, zetFout] = useState<FoutInfo | null>(null);
  const [tekst, zetTekst] = useState("");
  const [bijlage, zetBijlage] = useState<Bijlage | null>(null);
  const [bezig, zetBezig] = useState(false);
  const [verzendFout, zetVerzendFout] = useState<FoutInfo | null>(null);
  const idempotentie = useRef<string | null>(null);
  const bestandInvoer = useRef<HTMLInputElement | null>(null);

  const laad = useCallback(async (force = false) => {
    zetLaden(true);
    zetFout(null);
    try {
      const r = await fetch(`/api/x/dm/${encodeURIComponent(gesprek.id)}${force ? "?force=1" : ""}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({})) as DmDetailAntwoord;
      if (!r.ok || !data.gesprek) {
        zetFout(foutInfo(data, "DM-gesprek kon niet worden geladen."));
        return;
      }
      zetDetail(data.gesprek);
      if (data.selfId !== undefined) zetEigenId(data.selfId ?? null);
      werkGesprekBij({ ...data.gesprek, unreadCount: 0 });
    } catch {
      zetFout({ melding: "DM-gesprek kon niet worden geladen." });
    } finally {
      zetLaden(false);
    }
  }, [gesprek.id, werkGesprekBij]);

  useEffect(() => {
    if (document.documentElement.hasAttribute("data-gskin-desktop")) void laad(false);
  }, [laad]);

  const volledig = detail ?? gesprek;
  const naam = gesprekNaam(volledig, eigenId);
  const berichten = (volledig.messages ?? []).filter(bericht => bericht.text.trim() || bericht.attachments.length);
  const laatste = volledig.lastMessage && !berichten.length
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
      } as XDMBericht]
    : [];
  const toon = berichten.length ? berichten : laatste;
  const teLang = tekst.length > MAX_INVOER;
  const leeg = !tekst.trim() && !bijlage;
  const kanVersturen = !bezig && !leeg && !teLang && !(laden && !detail);

  async function kiesBijlage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file) return;
    zetVerzendFout(null);
    const type = file.type || "";
    if (!type.startsWith("image/") && !type.startsWith("video/")) {
      zetVerzendFout({ melding: "Kies een afbeelding, GIF of video." });
      return;
    }
    if (file.size > 25_000_000) {
      zetVerzendFout({ melding: "Dit bestand is te groot." });
      return;
    }
    try {
      let dataUrl = await leesDataUrl(file);
      if (dataUrl.length > MAX_DATA_URL && type.startsWith("image/") && type !== "image/gif") {
        dataUrl = await verkleinAfbeelding(dataUrl);
      }
      if (dataUrl.length > MAX_DATA_URL) {
        zetVerzendFout({ melding: file.size > MAX_BESTAND_BYTES ? "Deze bijlage is te groot (max. ±2,5 MB)." : "Bijlage is te groot." });
        return;
      }
      zetBijlage({ dataUrl, type, naam: file.name });
      idempotentie.current = null;
    } catch (error) {
      zetVerzendFout({ melding: error instanceof Error ? error.message : "Bijlage kon niet worden gelezen." });
    }
  }

  async function verstuur(event?: FormEvent) {
    event?.preventDefault();
    const schoon = tekst.trim();
    if (bezig || (!schoon && !bijlage) || tekst.length > MAX_INVOER) return;
    if (!idempotentie.current) idempotentie.current = nieuweIdempotentie();
    zetBezig(true);
    zetVerzendFout(null);
    try {
      const r = await fetch(`/api/x/dm/${encodeURIComponent(gesprek.id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: schoon,
          ...(bijlage ? { media: bijlage.dataUrl } : {}),
          idempotencyKey: idempotentie.current,
        }),
      });
      const data = await r.json().catch(() => ({})) as DmBerichtAntwoord;
      if (!r.ok || !data.bericht) {
        zetVerzendFout(foutInfo(data, "Bericht versturen mislukt."));
        return;
      }
      const bericht = data.bericht;
      const nu = new Date().toISOString();
      const basis = detail ?? volledig;
      const bestaat = basis.messages.some(item => item.id === bericht.id);
      const messages = bestaat ? basis.messages : [...basis.messages, bericht];
      const bijgewerkt: XDMGesprek = {
        ...basis,
        messages,
        lastMessage: bericht.text || (bericht.attachments.length ? "Bijlage" : basis.lastMessage),
        lastSenderId: bericht.senderId || eigenId,
        updatedAt: bericht.sentAt || nu,
        messageCount: Math.max(messages.length, basis.messageCount + (bestaat ? 0 : 1)),
        unreadCount: 0,
      };
      zetDetail(bijgewerkt);
      werkGesprekBij(bijgewerkt);
      zetTekst("");
      zetBijlage(null);
      idempotentie.current = null;
    } catch {
      zetVerzendFout({ melding: "Bericht versturen mislukt." });
    } finally {
      zetBezig(false);
    }
  }

  function toetsInvoer(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (kanVersturen) void verstuur();
    }
  }

  return <div className="gskin-x gskin-x-dm-preview">
    <div className="gskin-x-balk">
      <span className="gskin-x-merk">DM</span>
      <span className="gskin-x-bijgewerkt">{naam}</span>
      <button type="button" className={zachtKnop} disabled={laden} onClick={() => void laad(true)}>
        <RefreshCw size={14} className={laden ? "animate-spin" : undefined} aria-hidden />
        Vernieuwen
      </button>
    </div>
    {fout && <p role="alert" className="gskin-x-melding">{fout.melding}</p>}
    {laden && !detail && <p role="status" className="gskin-x-status"><Loader2 size={15} className="animate-spin" aria-hidden /> Gesprek laden…</p>}
    {!laden && !toon.length && !fout && <p className="gskin-x-status">
      {volledig.isChat
        ? "De berichten van dit X Chat-gesprek zijn end-to-end versleuteld en niet leesbaar via de API. Alleen de gespreksgegevens worden getoond."
        : "Geen berichten in dit gesprek."}
    </p>}
    {toon.length > 0 && <div className="gskin-x-dm-berichten">
      {toon.map(bericht => {
        const uitgaand = bericht.direction === "out" || Boolean(eigenId && bericht.senderId === eigenId);
        const deelnemer = volledig.participants.find(item => item.id === bericht.senderId);
        const afzender = bericht.senderName || deelnemerNaam(deelnemer ?? { id: "", name: null, username: bericht.senderUsername, avatarUrl: null });
        const tekstInhoud = bericht.text || (bericht.attachments.length ? "Bijlage" : "");
        const bijlagen = [...new Set(bericht.attachments.map(item => item.url).filter((url): url is string => Boolean(url)))];
        const auteur = uitgaand ? undefined : (bericht.senderName || deelnemer?.name || undefined);
        return <article key={bericht.id} className="gskin-x-dm-bericht" data-richting={uitgaand ? "out" : "in"}>
          <header className="gskin-x-dm-bericht-kop">
            <strong>{uitgaand ? "Jij" : afzender}</strong>
            {bericht.sentAt && <span>{xDatum(bericht.sentAt)}</span>}
          </header>
          {tekstInhoud && <XTweetTekst tekst={tekstInhoud} auteur={auteur} />}
          {bijlagen.length > 0 && <p className="gskin-x-dm-bijlage">
            {bijlagen.map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">Bijlage {index + 1}</a>)}
          </p>}
        </article>;
      })}
    </div>}

    <form className="gskin-x-dm-composer" onSubmit={verstuur}>
      {bijlage && <div className="gskin-x-dm-bijlage-preview">
        {bijlage.type.startsWith("video/")
          ? <video src={bijlage.dataUrl} muted playsInline controls aria-label={bijlage.naam} />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={bijlage.dataUrl} alt={bijlage.naam} />}
        <button type="button" className="gskin-x-dm-bijlage-weg focus-ring" aria-label="Bijlage verwijderen" title="Bijlage verwijderen"
          disabled={bezig} onClick={() => { zetBijlage(null); idempotentie.current = null; }}>
          <X size={13} aria-hidden />
        </button>
      </div>}
      <div className="gskin-x-dm-composer-rij">
        <button type="button" className="gskin-x-dm-bijlage-knop focus-ring" title="Afbeelding, GIF of video toevoegen"
          aria-label="Afbeelding, GIF of video toevoegen" disabled={bezig} onClick={() => bestandInvoer.current?.click()}>
          <ImagePlus size={18} aria-hidden />
        </button>
        <input ref={bestandInvoer} type="file" accept="image/*,video/*" hidden disabled={bezig} onChange={event => void kiesBijlage(event)} />
        <textarea
          className="gskin-x-dm-invoer"
          value={tekst}
          onChange={event => { zetTekst(event.target.value); idempotentie.current = null; zetVerzendFout(null); }}
          onKeyDown={toetsInvoer}
          placeholder="Schrijf een bericht…"
          rows={1}
          aria-label="Bericht schrijven"
          disabled={bezig}
        />
        <button type="submit" className="gskin-x-dm-stuur focus-ring" disabled={!kanVersturen}
          aria-label={bezig ? "Versturen…" : "Versturen"} title={bezig ? "Versturen…" : "Versturen"}>
          {bezig ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Send size={16} aria-hidden />}
        </button>
      </div>
      <div className="gskin-x-dm-composer-voet">
        <span className={teLang ? "is-fout" : undefined}>{tekst.length}/{MAX_INVOER}</span>
        {verzendFout && <span role="alert" className="gskin-x-dm-verzendfout">
          {verzendFout.melding}
          {(verzendFout.code === "missing_scopes" || verzendFout.code === "needs_reconnect") && (
            <a href={verzendFout.reconnectUrl || "/api/x/connect"}> Opnieuw verbinden</a>
          )}
        </span>}
      </div>
    </form>
  </div>;
}

export function XDM() {
  const {
    gesprekken, selfId, nextCursor, fetchedAt, laden, verversen, fout, verversFout,
    meerBezig, meerFout, laad, laadMeer, werkGesprekBij, markeerGelezen,
  } = useXDM();
  const documentvel = useGskinDocumentvel();

  const reconnect = fout?.reconnectUrl || "/api/x/connect";

  function openGesprek(gesprek: XDMGesprek, event: ReactMouseEvent<HTMLElement>) {
    if (!documentvel) return;
    markeerGelezen(gesprek.id);
    documentvel.open(event, {
      sleutel: `x-dm:${gesprek.id}`,
      titel: `DM · ${gesprekNaam(gesprek, selfId)}`,
      inhoud: <XDMGesprekPreview gesprek={gesprek} selfId={selfId} werkGesprekBij={werkGesprekBij} />,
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
            <a href="/instellingen?socialit=x" className={koppelKnop}>Naar Instellingen → Accounts</a>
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
        const ongelezen = gesprek.unreadCount > 0;
        return <li key={gesprek.id}>
          <article className="gskin-x-kaart gskin-x-dm-kaart">
            <button type="button" className="gskin-x-dm-open focus-ring" aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined}
              onClick={event => openGesprek(gesprek, event)}
              aria-label={`DM-gesprek met ${naam} openen${ongelezen ? `, ${gesprek.unreadCount} ongelezen` : ""}`}>
              <DMAvatar url={gesprekAvatar(gesprek, selfId)} />
              <span className="gskin-x-dm-inhoud">
                <span className="gskin-x-dm-kop">
                  <strong className="gskin-x-dm-naam">{naam}</strong>
                  {ongelezen && <span className="gskin-x-stip" role="status" aria-label="Ongelezen DM's" title="Ongelezen DM's" />}
                  {gesprek.updatedAt && <span className="gskin-x-dm-tijd">{xDatum(gesprek.updatedAt)}</span>}
                </span>
                <span className="gskin-x-dm-sub">{gesprekSubtekst(gesprek, selfId)}</span>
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
