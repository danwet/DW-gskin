"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { QRCodeSVG } from "qrcode.react";
import { generateEPCQRString, isValidIban } from "@/lib/epc";
import { factuurBetaalgegevens } from "@/lib/agent/factuur-betaalgegevens";
import { invoiceTier } from "@/lib/agent/invoice-tier";
import { startOfLogicalDay } from "@/lib/day-boundary";
import { focusLabelFor } from "@/lib/agent/focus-tab";
import { BetaalVelden } from "./BetaalVelden";
import { orderNewestFirst, urgencyFor, type UrgencyTone } from "@/lib/agent/urgency";
import type { AgentMeta, MailAssessment } from "@/lib/agent/types";
import { maakIncassogegevens, type VerwijderdeMail } from "@/lib/agent/incasso";
import { notificationPermission, showMailNotification, wantedOnThisDevice } from "@/lib/desktop-notify";
import { Avatar, Card, CardHeading } from "./ui";
import { useApp } from "./AppProvider";
import { useInboxRealtime } from "@/lib/use-realtime";
import { enqueueMailAction } from "@/lib/actie-wachtrij";
import { speelNieuweMailMelding } from "@/lib/sam-melding";
import { schoneActie } from "@/lib/actie-tekst";

export type PendingMessage = {
  conversationId: string;
  subject: string;
  from: string;
  fromEmail: string;
  receivedAt: string;
  snippet: string;
  messages: number;
};

export type InboxProgress = {
  phase: "idle" | "importing" | "triaging" | "done" | "error";
  imported: number;
  total: number | null;
  threadsImported: number;
  triaged: number;
  pending: number;
  lastError: string | null;
};

type InboxPayload = {
  items: MailAssessment[];
  pending?: PendingMessage[];
  progress?: InboxProgress | null;
  meta: AgentMeta;
  model: string;
  gmail?: { email: string; status: string } | null;
  undoable?: boolean;
  /** Mails die je zelf verwijderde: alleen een regel, geen inhoud meer. */
  verwijderd?: VerwijderdeMail[];
  error?: string | null;
};

export type InboxFilter = "active" | "info" | "all";

const TONE_DOT: Record<UrgencyTone, string> = {
  red: "var(--dot-red)",
  orange: "var(--dot-orange)",
  yellow: "var(--dot-yellow, var(--yellow))",
  blue: "var(--dot-blue)",
  green: "var(--dot-green)",
  grey: "var(--muted)",
};

const PAYMENT_LABEL: Record<string, string> = {
  unknown: "Onbekend",
  open_per_sender: "Openstaand volgens afzender",
  paid_confirmed: "Betaald bevestigd",
};

export function timeZoneOf(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Amsterdam";
  } catch {
    return "Europe/Amsterdam";
  }
}

export function formatRunAt(iso: string | null | undefined): string {
  if (!iso) return "Nog niet gedraaid";
  return new Date(iso).toLocaleString("nl-NL", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMoney(amount: number | undefined, currency: string | undefined): string {
  if (amount == null) return "Onbekend";
  const symbol = currency?.toUpperCase() === "USD" ? "$" : currency?.toUpperCase() === "GBP" ? "£" : "€";
  // Dutch notation: a space after the symbol and a comma as decimal separator.
  const formatted = amount.toFixed(2).replace(".", ",");
  return symbol === "€" ? `€ ${formatted}` : `${symbol}${formatted}`;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return "Onbekend";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * De staat van de inbox. Wordt één keer opgezet door `InboxProvider`, zodat
 * wisselen tussen schermen geen nieuwe laadronde kost: de gegevens staan er al.
 */
/**
 * De laatste inbox zoals de server hem gaf. Staat in het geheugen, buiten React:
 * komt dit onderdeel opnieuw in beeld (bijvoorbeeld na een uitstapje naar
 * scannen), dan staat de lijst er meteen en flitst er geen plaatshouder meer.
 */
type InboxCache = {
  items: MailAssessment[];
  pending: PendingMessage[];
  progress: InboxProgress | null;
  gmail: { email: string; status: string } | null;
  undoable: boolean;
  meta: AgentMeta | null;
  model: string;
  verwijderd: VerwijderdeMail[];
};
let inboxCache: InboxCache | null = null;



/** Verwijderde mails van de lopende dag, zodat het notificatievenster ze kan tonen. */
const VERWIJDERD_KEY = "dw-verwijderd";

/**
 * Het notificatiecentrum gaat over de kalenderdag: wat er vandaag binnenkwam.
 * De focus-tabs en de snooze gebruiken de logische dag (05:00); dit overzicht
 * laat gewoon alles van vandaag zien, ook wat na middernacht binnenkwam.
 */
function startVanVandaag(): number {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}
type Verwijderd = { conversationId: string; from: string; subject: string; at: string };

function leesVerwijderd(): Verwijderd[] {
  if (typeof window === "undefined") return [];
  try {
    const ruw = JSON.parse(window.localStorage.getItem(VERWIJDERD_KEY) ?? "[]") as Verwijderd[];
    const grens = startOfLogicalDay().getTime();
    return Array.isArray(ruw) ? ruw.filter((regel) => Date.parse(regel.at) >= grens) : [];
  } catch {
    return [];
  }
}

function bewaarVerwijderd(regels: Verwijderd[]) {
  try {
    window.localStorage.setItem(VERWIJDERD_KEY, JSON.stringify(regels.slice(-30)));
  } catch {
    // Opslag kan geweigerd zijn; dan alleen deze sessie.
  }
}

/** Gelezen-stand van de bel: de server is leidend, dit is de spiegel. */
type NotifStand = { since: string | null; read: string[] };
const NOTIF_KEY = "dw-notifications-v1";

function leesLokaleNotif(): NotifStand {
  if (typeof window === "undefined") return { since: null, read: [] };
  try {
    const raw = window.localStorage.getItem(NOTIF_KEY);
    if (!raw) return { since: null, read: [] };
    const data = JSON.parse(raw) as { since?: string | null; read?: string[] };
    return { since: data.since ?? null, read: Array.isArray(data.read) ? data.read : [] };
  } catch {
    return { since: null, read: [] };
  }
}

function schrijfLokaleNotif(stand: NotifStand) {
  try {
    window.localStorage.setItem(NOTIF_KEY, JSON.stringify(stand));
  } catch {
    // Zonder opslag werkt de server nog.
  }
}

function useInboxState() {
  const { syncNonce, setSyncProgress, setTopBar } = useApp();
  const [items, setItems] = useState<MailAssessment[]>(inboxCache?.items ?? []);
  const [pending, setPending] = useState<PendingMessage[]>(inboxCache?.pending ?? []);
  const [progress, setProgress] = useState<InboxProgress | null>(inboxCache?.progress ?? null);
  const [gmail, setGmail] = useState<{ email: string; status: string } | null>(inboxCache?.gmail ?? null);
  const [undoable, setUndoable] = useState(inboxCache?.undoable ?? false);
  const [notice, setNotice] = useState<string | null>(null);
  const [meta, setMeta] = useState<AgentMeta | null>(inboxCache?.meta ?? null);
  const [model, setModel] = useState(inboxCache?.model ?? "rule");
  // Verwijderde mails volgens de server (administratie voor Verwerkt); los van
  // de lokale lijst die het notificatievenster gebruikt.
  const [verwijderdeMails, setVerwijderdeMails] = useState<VerwijderdeMail[]>(
    inboxCache?.verwijderd ?? [],
  );
  const [loading, setLoading] = useState(!inboxCache);
  const [error, setError] = useState<string | null>(null);
  // Elke optimistische wijziging krijgt een volgnummer. Een traag serverantwoord
  // van een oudere actie mag een nieuwere keuze (bijv. declareren na betalen)
  // niet meer overschrijven.
  const mutatieVersie = useRef(new Map<string, number>());
  const volgendeVersie = useCallback((conversationId: string) => {
    const volgende = (mutatieVersie.current.get(conversationId) ?? 0) + 1;
    mutatieVersie.current.set(conversationId, volgende);
    return volgende;
  }, []);
  const pasServerItemToe = useCallback((serverItem: MailAssessment, versie: number) => {
    if (mutatieVersie.current.get(serverItem.conversationId) !== versie) return;
    setItems((current) =>
      current.map((entry) => (entry.conversationId === serverItem.conversationId ? serverItem : entry)),
    );
  }, []);

  /**
   * Bouwt de zichtbare lijst: de serverbasis, zonder wat je net weghaalde, plus
   * wat je terugzette maar de server nog niet kent. Zo blijft het scherm kloppen
   * terwijl de achtergrondtaak nog loopt.
   */
  const pasToe = useCallback((basis: MailAssessment[]) => {
    const nu = Date.now();
    const huidig = new Map(itemsRef.current.map((entry) => [entry.conversationId, entry]));
    const zichtbaar = basis.filter((item) => {
      const weg = onderdrukt.current.get(item.conversationId);
      if (!weg) return true;
      if (nu - weg.at > ONDERDRUK_MS) {
        onderdrukt.current.delete(item.conversationId);
        return true;
      }
      return false;
    });
    // Een kaart die je net archiveerde houden we lokaal in de lijst (met
    // archivedAt). De grid verbergt hem daarop, maar het notificatiecentrum
    // leest uit dezelfde lijst en moet de mail van vandaag blijven tonen. Zonder
    // dit verdween hij uit "Eerder" zodra een herlaadactie langskwam. Alleen
    // echt verwijderde (trash) kaarten laten we weg.
    const gearchiveerdLokaal = [...onderdrukt.current.entries()]
      .filter(([, weg]) => weg.actie === "archive" && nu - weg.at <= ONDERDRUK_MS)
      .map(([id]) => huidig.get(id))
      .filter((item): item is MailAssessment => Boolean(item))
      .filter((item) => !zichtbaar.some((entry) => entry.conversationId === item.conversationId));
    // Wat de server nu kent hoeft niet meer optimistisch te blijven.
    for (const id of [...teruggezet.current.keys()]) {
      if (basis.some((item) => item.conversationId === id)) teruggezet.current.delete(id);
    }
    const extra = [...teruggezet.current.values()].filter(
      (item) => !zichtbaar.some((entry) => entry.conversationId === item.conversationId),
    );
    setItems([...zichtbaar, ...extra, ...gearchiveerdLokaal]);
  }, []);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/inbox");
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Inbox could not be loaded.");
      }
      const data = (await response.json()) as InboxPayload;
      // Net weggehaalde kaarten niet meteen terugzetten: de server weet het pas
      // als de achtergrondtaak klaar is.
      const nu = Date.now();
      pasToe(data.items);
      setPending(data.pending ?? []);
      setVerwijderdeMails(huidig => {
        const regels = data.verwijderd ?? [];
        const bekend = new Set(regels.map(regel => regel.conversationId));
        return [...regels, ...huidig.filter(regel => {
          const weg = onderdrukt.current.get(regel.conversationId);
          return weg?.actie === "trash" && nu - weg.at <= ONDERDRUK_MS && !bekend.has(regel.conversationId);
        })];
      });
      setProgress(data.progress ?? null);
      setGmail(data.gmail ?? null);
      setUndoable(Boolean(data.undoable));
      setSyncProgress(data.progress ?? null);
      setMeta(data.meta);
      setModel(data.model);
      // Bewaar wat de server gaf, zodat een volgend bezoek direct beeld heeft.
      inboxCache = {
        items: data.items,
        pending: data.pending ?? [],
        progress: data.progress ?? null,
        gmail: data.gmail ?? null,
        undoable: Boolean(data.undoable),
        meta: data.meta,
        model: data.model,
        verwijderd: data.verwijderd ?? [],
      };
      if (data.error) setError(data.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inbox could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, syncNonce]);

  // Bij het openen van de app een triage triggeren (de cron draait elke 15 min;
  // dit vult de gaten). De server slaat een run over als er net al een was.
  useEffect(() => {
    if (triageAangevraagd) return;
    triageAangevraagd = true;
    void (async () => {
      try {
        const response = await fetch("/api/inbox/triage", { method: "POST" });
        if (!response.ok) return;
        const data = (await response.json()) as { ok?: boolean; skipped?: boolean; processed?: number };
        if (data.ok && !data.skipped && (data.processed ?? 0) > 0) await reload();
      } catch {
        // Stille trigger: een mislukte triage mag de app niet storen.
      }
    })();
  }, [reload]);

  const toggleHandled = useCallback(async (item: MailAssessment) => {
    const handled = !(item.handledByUser === true);
    // Instant feedback: the tally moves with the click, the database follows.
    if (item.invoice) {
      setMeta((current) => {
        if (!current) return current;
        const today = new Date().toLocaleDateString("sv-SE");
        const daily = current.dailyPaid?.date === today ? current.dailyPaid : { date: today, count: 0 };
        const next = Math.max(0, daily.count + (handled ? 1 : -1));
        return { ...current, dailyPaid: { date: today, count: next } };
      });
    }
    setItems((current) =>
      current.map((entry) =>
        entry.conversationId === item.conversationId
          ? {
              ...entry,
              handledByUser: handled,
              // The stamp makes the counter move right away; without it the
              // task only appears after the next full load.
              handledAt: handled ? new Date().toISOString() : undefined,
              needsAttention: handled ? false : entry.needsAttention,
            }
          : entry,
      ),
    );
    try {
      const response = await fetch("/api/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.conversationId, handled }),
      });
      if (response.ok) {
        const data = (await response.json()) as { item?: MailAssessment; meta?: AgentMeta };
        if (data.item) {
          setItems((current) =>
            current.map((entry) => (entry.conversationId === item.conversationId ? data.item! : entry)),
          );
        }
        if (data.meta) setMeta(data.meta);
      }
    } catch {
      // Keep the optimistic state; a reload re-syncs with the server.
    }
  }, []);

  const declareInvoice = useCallback(
    async (item: MailAssessment, declaration: "none" | "pending" | "declared") => {
      const versie = volgendeVersie(item.conversationId);
      setItems((current) =>
        current.map((entry) => (entry.conversationId === item.conversationId ? { ...entry, declaration } : entry)),
      );
      try {
        const response = await fetch("/api/inbox", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: item.conversationId, declaration }),
        });
        if (response.ok) {
          const data = (await response.json()) as { item?: MailAssessment };
          if (data.item) pasServerItemToe(data.item, versie);
        }
      } catch {
        // Keep the optimistic state; a reload re-syncs with the server.
      }
    },
    [volgendeVersie, pasServerItemToe],
  );

  /** Factuur echt als betaald markeren (dit telt voor de dagteller). */
  const markPaid = useCallback(async (item: MailAssessment, paid: boolean) => {
    const versie = volgendeVersie(item.conversationId);
    setItems((current) =>
      current.map((entry) =>
        entry.conversationId === item.conversationId
          ? {
              ...entry,
              paidAt: paid ? new Date().toISOString() : undefined,
              handledByUser: paid ? true : entry.handledByUser,
              invoice: entry.invoice
                ? { ...entry.invoice, paymentStatus: paid ? ("paid_confirmed" as const) : ("unknown" as const) }
                : entry.invoice,
            }
          : entry,
      ),
    );
    try {
      const response = await fetch("/api/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.conversationId, paid }),
      });
      if (response.ok) {
        const data = (await response.json()) as { item?: MailAssessment };
        if (data.item) pasServerItemToe(data.item, versie);
      }
    } catch {
      // Optimistische stand blijft; een herlaad zet het recht.
    }
  }, [volgendeVersie, pasServerItemToe]);

  const saveItem = useCallback(async (item: MailAssessment, saved: boolean) => {
    setItems((current) =>
      current.map((entry) => (entry.conversationId === item.conversationId ? { ...entry, savedAt: saved ? new Date().toISOString() : undefined } : entry)),
    );
    try {
      const response = await fetch("/api/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.conversationId, saved }),
      });
      if (response.ok) {
        const data = (await response.json()) as { item?: MailAssessment };
        if (data.item) {
          setItems((current) =>
            current.map((entry) => (entry.conversationId === item.conversationId ? data.item! : entry)),
          );
        }
      }
    } catch {
      // Keep the optimistic state; a reload re-syncs with the server.
    }
  }, []);

  const snoozeItem = useCallback(async (item: MailAssessment, until: string, tier?: "later" | "info") => {
    setItems((current) =>
      current.map((entry) =>
        entry.conversationId === item.conversationId
          ? { ...entry, snoozedUntil: until, snoozedTier: tier }
          : entry,
      ),
    );
    try {
      const response = await fetch("/api/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.conversationId, snoozedUntil: until, snoozedTier: tier }),
      });
      if (response.ok) {
        const data = (await response.json()) as { item?: MailAssessment };
        if (data.item) {
          setItems((current) =>
            current.map((entry) => (entry.conversationId === item.conversationId ? data.item! : entry)),
          );
        }
      }
    } catch {
      // Keep the optimistic state; a reload re-syncs with the server.
    }
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  /** De laatst weggehaalde kaart, zodat terugzetten meteen zichtbaar is. */
  const [laatsteWeg, setLaatsteWeg] = useState<{ item: MailAssessment; index: number } | null>(null);
  /**
   * Kaarten die jij net weghaalde. Een herlaadactie van de server mag ze niet
   * terugzetten voordat de achtergrondtaak klaar is; na een minuut geven we het
   * weer aan de server over, zodat een mislukte actie niet voor altijd verbergt.
   */
  const onderdrukt = useRef<Map<string, { at: number; actie: "archive" | "trash" }>>(new Map());
  const ONDERDRUK_MS = 60_000;
  /**
   * Kaarten die je terugzette maar die de server nog niet kent. Ze blijven in
   * het overzicht staan tot een herlaadactie ze bevestigt.
   */
  const teruggezet = useRef<Map<string, MailAssessment>>(new Map());
  /** De huidige lijst, zodat we buiten een state-updater kunnen lezen. */
  const itemsRef = useRef<MailAssessment[]>([]);
  itemsRef.current = items;

  const undo = useCallback(async () => {
    const vorige = laatsteWeg;
    setLaatsteWeg(null);
    // Eerst visueel terugzetten: de kaart staat er weer voordat de server
    // antwoordt. Het echte werk (Gmail, administratie) loopt daarna.
    if (vorige) {
      onderdrukt.current.delete(vorige.item.conversationId);
      teruggezet.current.set(vorige.item.conversationId, vorige.item);
      // Meteen tonen, zonder op de server te wachten.
      pasToe(itemsRef.current);
    }
    const terugdraaien = () => {
      if (!vorige) return;
      teruggezet.current.delete(vorige.item.conversationId);
      pasToe(itemsRef.current.filter((entry) => entry.conversationId !== vorige.item.conversationId));
    };
    try {
      // Achteraan in dezelfde wachtrij als de acties: anders kan het
      // terugzetten aankomen voordat de verwijdering is verwerkt.
      const response = await enqueueMailAction(() => fetch("/api/gmail/undo", { method: "POST" }));
      if (response.ok) {
        await reload();
        return;
      }
      terugdraaien();
      setNotice("Terugzetten mislukt.");
    } catch {
      terugdraaien();
      setNotice("Terugzetten mislukt: geen verbinding.");
    }
  }, [pasToe, reload, laatsteWeg]);

  const updateItem = useCallback((next: MailAssessment) => {
    volgendeVersie(next.conversationId);
    setItems((current) => current.map((entry) => (entry.conversationId === next.conversationId ? next : entry)));
  }, [volgendeVersie]);

  const [verwijderd, setVerwijderd] = useState<Verwijderd[]>(() => leesVerwijderd());

  const removeItem = useCallback((conversationId: string, actie: "archive" | "trash" = "archive") => {
    volgendeVersie(conversationId);
    const index = itemsRef.current.findIndex((entry) => entry.conversationId === conversationId);
    // Onthoud wat er weg ging: terugzetten kan de kaart dan direct tonen.
    if (index >= 0) setLaatsteWeg({ item: itemsRef.current[index], index });
    const weg = itemsRef.current[index];
    // Alleen echt verwijderen komt in de verwijderlijst; archiveren is
    // afhandelen en hoort onder Verwerkt, niet als "verwijderd".
    if (weg && actie === "trash") {
      const at = new Date().toISOString();
      const incasso = maakIncassogegevens(weg, at);
      if (incasso) setVerwijderdeMails(huidig => [
        { conversationId, from: weg.from, subject: weg.subject, shortSubject: weg.shortSubject, at, incasso },
        ...huidig.filter(regel => regel.conversationId !== conversationId),
      ]);
      setVerwijderd((huidig) => {
        const volgende = [
          ...huidig.filter((regel) => regel.conversationId !== conversationId),
          { conversationId, from: weg.from, subject: weg.shortSubject || weg.subject, at: new Date().toISOString() },
        ];
        bewaarVerwijderd(volgende);
        return volgende;
      });
      setItems((current) => current.filter((entry) => entry.conversationId !== conversationId));
    } else {
      // Archiveren: de kaart blijft bestaan, maar valt uit Focus.
      setItems((current) =>
        current.map((entry) =>
          entry.conversationId === conversationId
            ? { ...entry, archivedAt: new Date().toISOString(), handledByUser: true, handledAt: new Date().toISOString() }
            : entry,
        ),
      );
    }
    onderdrukt.current.set(conversationId, { at: Date.now(), actie });
    // De terugzetknop meteen aanzetten; de server bevestigt het even later.
    setUndoable(true);
  }, [volgendeVersie]);

  /** Terugzetten als een actie op de server mislukt: kaart weer in de lijst. */
  const herstelItem = useCallback((item: MailAssessment) => {
    onderdrukt.current.delete(item.conversationId);
    setVerwijderdeMails(huidig => huidig.filter(regel => regel.conversationId !== item.conversationId));
    setItems((current) =>
      current.some((entry) => entry.conversationId === item.conversationId)
        ? current.map(entry => entry.conversationId === item.conversationId ? item : entry)
        : [item, ...current],
    );
  }, []);

  // New mail since you last looked. Kept on the server so the badge is the same
  // on every device; the browser only mirrors it.
  const [notif, setNotif] = useState<{ since: string | null; read: string[] }>(() => ({
    since: null,
    read: [],
  }));
  const [notifLoaded, setNotifLoaded] = useState(false);
  const notifMutatie = useRef(0);

  // De stand staat op de server, maar de browser houdt een spiegel bij. Zo blijft
  // het bolletje kloppen ook als het ophalen een keer misgaat.
  const saveNotif = useCallback((next: { since?: string | null; read?: string[]; markAllRead?: boolean }) => {
    notifMutatie.current += 1;
    if (!next.markAllRead) {
      const current = leesLokaleNotif();
      schrijfLokaleNotif({
        since: next.since !== undefined ? next.since : current.since,
        read: next.read !== undefined ? next.read : current.read,
      });
    }
    void fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    }).catch(() => undefined);
  }, []);

  /**
   * Haalt de gedeelde gelezen-stand op. De server is leidend, zodat een nieuw
   * antwoord een gesprek weer ongelezen kan maken. Een lopende response die
   * van vóór een eigen lees-actie stamt, negeren we zodat die het niet direct
   * terugdraait.
   */
  const refreshNotif = useCallback(async () => {
    const lokaal = leesLokaleNotif();
    const startMutatie = notifMutatie.current;
    let server: NotifStand | null = null;
    try {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      if (response.ok) {
        const data = (await response.json()) as { since?: string | null; read?: string[] };
        server = { since: data.since ?? null, read: Array.isArray(data.read) ? data.read : [] };
      }
    } catch {
      // Server onbereikbaar: de spiegel hieronder vult het gat.
    }
    if (notifMutatie.current !== startMutatie) {
      // Intussen is er lokaal iets gelezen; deze oude response mag dat niet
      // terugdraaien. Bij de volgende verversing is de server weer leidend.
      setNotifLoaded(true);
      return;
    }
    const serverIsLeeg = Boolean(
      server && !server.since && server.read.length === 0 && (lokaal.since || lokaal.read.length > 0),
    );
    setNotif((current) => {
      // De server is leidend: als daar een gelezen-gesprek uit verdwijnt
      // omdat er een nieuw antwoord in kwam, moet dat hier ook gebeuren.
      const read = server && !serverIsLeeg
        ? server.read
        : Array.from(new Set([...current.read, ...lokaal.read]));
      const since =
        [current.since, lokaal.since, server?.since ?? null]
          .filter((waarde): waarde is string => Boolean(waarde))
          .sort((a, b) => (Date.parse(b) || 0) - (Date.parse(a) || 0))[0] ?? null;
      const next: NotifStand = { since, read };
      schrijfLokaleNotif(next);
      return next;
    });
    setNotifLoaded(true);
    // Eerste keer: stond er nog niets op de server, neem dan deze stand over.
    if (serverIsLeeg) {
      saveNotif(lokaal);
    }
  }, [saveNotif]);

  useEffect(() => {
    void refreshNotif();
  }, [refreshNotif]);

  useEffect(() => {
    if (!notifLoaded || notif.since !== null || items.length === 0) return;
    const newest = items.reduce((latest, item) => (item.receivedAt > latest ? item.receivedAt : latest), "");
    const next = { since: newest || new Date().toISOString(), read: notif.read };
    setNotif(next);
    saveNotif(next);
  }, [items, notif, notifLoaded, saveNotif]);

  // Live-sync: een wijziging op een ander apparaat ververst zowel de inbox als
  // de gelezen-stand, zodat de rode stippen en de teller meteen kloppen.
  const realtimeVerbonden = useInboxRealtime(() => {
    void reload();
    void refreshNotif();
  });
  // Vangnet: alleen als de listener wegvalt, af en toe zelf kijken.
  useEffect(() => {
    if (realtimeVerbonden) return;
    const timer = window.setInterval(() => {
      void reload();
      void refreshNotif();
    }, 180_000);
    return () => window.clearInterval(timer);
  }, [realtimeVerbonden, reload, refreshNotif]);

  // Terug naar dit tabblad (of wakker uit slaapstand): haal de gedeelde stand op.
  useEffect(() => {
    const bijZicht = () => {
      if (document.visibilityState !== "visible") return;
      void reload();
      void refreshNotif();
    };
    document.addEventListener("visibilitychange", bijZicht);
    window.addEventListener("focus", bijZicht);
    return () => {
      document.removeEventListener("visibilitychange", bijZicht);
      window.removeEventListener("focus", bijZicht);
    };
  }, [reload, refreshNotif]);

  const newItems = useMemo(() => {
    if (!notif.since) return [];
    return items
      // Bestellingen horen niet in het notificatievenster: die worden op de
      // achtergrond verwerkt en hebben hun eigen status.
      .filter((item) => !item.shipment && !item.purchase && !item.payment)
      .filter((item) => !item.archivedAt && !item.savedAt)
      // Een nieuw antwoord in een oud gesprek is ook nieuw, ook als het na
      // één dag niet meer in het gewone dagvenster valt.
      .filter((item) => item.needsAttention === true || Date.parse(item.receivedAt) >= startVanVandaag())
      .filter((item) => item.receivedAt > notif.since!)
      .filter((item) => !notif.read.includes(item.conversationId))
      .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
  }, [items, notif]);

  // Voor de enveloppen in de lijst en de notificaties telt elke ongelezen mail
  // mee, ook een bestelling (die zit niet in de notificatielijst).
  const ongelezenIds = useMemo(() => {
    if (!notif.since) return [];
    return items
      .filter((item) => !item.archivedAt && !item.savedAt)
      .filter((item) => item.receivedAt > notif.since!)
      .filter((item) => !notif.read.includes(item.conversationId))
      .map((item) => item.conversationId);
  }, [items, notif]);

  // Wat er met eerder binnengekomen mail is gebeurd, voor het grijze deel van
  // het notificatievenster. Bestellingen slaan we over: die worden op de
  // achtergrond afgehandeld en hebben al hun eigen status.
  const dagStart = startVanVandaag();
  const recent = items
    .map((item) => {
      const at = item.paidAt ?? item.handledAt ?? item.archivedAt ?? item.updatedAt ?? item.receivedAt;
      // Zo concreet mogelijk: wat er met de mail is gebeurd, niet "afgehandeld".
      // Eerst de declaratie: een betaalde factuur die nog gedeclareerd moet
      // worden is niet "gearchiveerd" — hij staat onder Declareren.
      const uitkomst =
        item.declaration === "pending"
          ? "Declareren"
          : item.declaration === "declared"
            ? "Gedeclareerd"
            : item.paidAt || item.invoice?.paymentStatus === "paid_confirmed"
              ? "Betaald"
              : item.sentAt
                ? "Beantwoord"
                : item.savedAt
                  ? "Apartgezet"
                  : item.archivedAt
                    ? "Gearchiveerd"
                    : item.handledByUser
                      ? "Afgevinkt"
                      : // Nog niets mee gebeurd: laat zien in welke tab hij staat.
                        focusLabelFor(item);
      return { item, uitkomst, at };
    })
    .filter(
      (regel) =>
        Date.parse(regel.item.receivedAt) >= dagStart &&
        !newItems.some((nieuw) => nieuw.conversationId === regel.item.conversationId),
    )
    .sort((a, b) => Date.parse(b.item.receivedAt) - Date.parse(a.item.receivedAt));

  // Verwijderde mails van vandaag horen er ook bij, als "Verwijderd".
  // Alleen mails die echt weg zijn: een regel waarvan de kaart nog bestaat is
  // geen verwijdering (dat was een oude fout die archiveren als verwijderen
  // opschreef). Die regels vallen hier vanzelf weg.
  const bestaandeIds = new Set(items.map((item) => item.conversationId));
  // De server weet wat er op elk apparaat verwijderd is; de browserlijst is de
  // spiegel van dit apparaat. Samen geven ze het volledige beeld, zodat een mail
  // die je op je telefoon weggooide hier ook als "Verwijderd" staat.
  const verwijderdAlles = [
    ...verwijderdeMails.map((regel) => ({
      conversationId: regel.conversationId,
      from: regel.from,
      subject: regel.subject ?? "",
      at: regel.at,
    })),
    ...verwijderd,
  ];
  const gezienVerwijderd = new Set<string>();
  const verwijderdVandaag: { item: MailAssessment; uitkomst: string; at: string }[] = verwijderdAlles
    .filter((regel) => Date.parse(regel.at) >= dagStart && !bestaandeIds.has(regel.conversationId))
    .filter((regel) => {
      if (gezienVerwijderd.has(regel.conversationId)) return false;
      gezienVerwijderd.add(regel.conversationId);
      return true;
    })
    .map((regel) => ({
      item: { conversationId: regel.conversationId, from: regel.from, subject: regel.subject } as MailAssessment,
      uitkomst: "Verwijderd",
      at: regel.at,
    }));

  const nieuwIds = new Set(newItems.map((item) => item.conversationId));
  const recentZonderNieuw = recent.filter(
    (regel) =>
      !(nieuwIds.has(regel.item.conversationId) && ["Moet", "Mag", "Hoeft niet"].includes(regel.uitkomst)),
  );

  // Geen kleine limiet meer: het paneel toont er tien en scrolt daarboven.
  const recentAlles = [...verwijderdVandaag, ...recentZonderNieuw]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 60);

  // Met desktopnotificaties aan blijft de inbox ook vernieuwen als het venster
  // geminimaliseerd is; met Realtime actief is die poll niet nodig.
  useEffect(() => {
    if (realtimeVerbonden) return;
    const timer = window.setInterval(() => {
      if (notificationPermission() !== "granted" || !wantedOnThisDevice()) return;
      void reload();
    }, 180_000);
    return () => window.clearInterval(timer);
  }, [realtimeVerbonden, reload]);

  // Announce genuinely new conversations on the desktop, once each.
  const announced = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (loading) return;
    if (announced.current === null) {
      // First pass: what is already there when the app opens is not news.
      announced.current = new Set(newItems.map((item) => item.conversationId));
      return;
    }
    const fresh = newItems.filter((item) => !announced.current?.has(item.conversationId));
    if (fresh.length === 0) return;
    for (const item of fresh) announced.current.add(item.conversationId);
    // Eén keer per nieuwe melding: op de Mac spreekt Sam, anders het belletje.
    speelNieuweMailMelding(fresh);
    showMailNotification({
      from: fresh[0].from,
      subject: fresh[0].subject,
      count: fresh.length,
    });
  }, [newItems, loading]);

  const markNewRead = useCallback(
    (conversationId: string) => {
      setNotif((current) => {
        if (current.read.includes(conversationId)) return current;
        const next = { ...current, read: [...current.read, conversationId] };
        saveNotif({ read: next.read });
        return next;
      });
    },
    [saveNotif],
  );

  const markAllNewRead = useCallback(() => {
    setNotif({ since: new Date().toISOString(), read: [] });
    saveNotif({ markAllRead: true });
  }, [saveNotif]);

  const openNewItem = useCallback(
    (item: MailAssessment) => {
      markNewRead(item.conversationId);
    },
    [markNewRead],
  );

  // Publish the header data once, with stable callbacks: the shell renders it
  // so the cluster sits in the same place on every page.
  const handlersRef = useRef({ undo, toggleHandled, declareInvoice, openNewItem, markAllNewRead, markNewRead, removeItem, reload, setNotice, herstelItem });
  handlersRef.current = { undo, toggleHandled, declareInvoice, openNewItem, markAllNewRead, markNewRead, removeItem, reload, setNotice, herstelItem };

  useEffect(() => {
    setTopBar({
      missedItems: items
        .filter(
          (item) =>
            item.classification === "unclassified" &&
            !item.shipment &&
            !item.purchase &&
            !item.payment &&
            Date.parse(item.receivedAt) >= startVanVandaag(),
        )
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)),
      newItems,
      recent: recentAlles,
      undoable: undoable || Boolean(laatsteWeg),
      lastSyncAt: meta?.lastRunAt ?? null,
      undo: () => handlersRef.current.undo(),
      onToggleHandled: (item) => handlersRef.current.toggleHandled(item),
      onDeclare: (item, declaration) => handlersRef.current.declareInvoice(item, declaration),
      onOpenNewItem: (item) => handlersRef.current.openNewItem(item),
      onMarkAllNewRead: () => handlersRef.current.markAllNewRead(),
      ongelezenIds,
      onRemoveItem: (conversationId) => handlersRef.current.removeItem(conversationId),
      onReloadInbox: () => void handlersRef.current.reload(),
      onError: (message) => handlersRef.current.setNotice(message),
    });
  }, [items, newItems, ongelezenIds, undoable, laatsteWeg, meta?.lastRunAt, setTopBar]);

  useEffect(() => () => setTopBar(null), [setTopBar]);

  // Welke gesprekken zijn ongelezen sinds de laatste keer kijken? De pill in het
  // overzicht gebruikt dat om een categorie rood te markeren.
  const unreadIds = newItems.map((item) => item.conversationId);

  return {
    items,
    pending,
    progress,
    meta,
    model,
    gmail,
    undoable,
    undo,
    notice,
    setNotice,
    loading,
    error,
    verwijderdeMails,
    reload,
    removeItem,
    herstelItem,
    updateItem,
    toggleHandled,
    snoozeItem,
    declareInvoice,
    markPaid,
    saveItem,
    openNewItem,
    unreadIds,
    ongelezenIds,
  };
}

type InboxState = ReturnType<typeof useInboxState>;

const InboxContext = createContext<InboxState | null>(null);

// Eén triage per paginalaad, ook onder StrictMode-dubbele effecten.
let triageAangevraagd = false;

/** Houdt de inbox in leven boven de routes, zodat elk scherm dezelfde staat ziet. */

export function InboxProvider({ children }: { children: ReactNode }) {
  const waarde = useInboxState();
  return <InboxContext.Provider value={waarde}>{children}</InboxContext.Provider>;
}

export function useInbox(): InboxState {
  const waarde = useContext(InboxContext);
  if (!waarde) throw new Error("useInbox moet binnen <InboxProvider> staan");
  return waarde;
}

export function InboxListCard({
  items,
  loading,
  error,
  meta,
  showFilters = false,
  onToggleHandled,
  footer,
  title = "Aandacht nodig",
}: {
  items: MailAssessment[];
  loading: boolean;
  error: string | null;
  meta: AgentMeta | null;
  showFilters?: boolean;
  onToggleHandled: (item: MailAssessment) => void;
  footer?: ReactNode;
  title?: string;
}) {
  const [filter, setFilter] = useState<InboxFilter>("active");
  const now = new Date();
  const timeZone = timeZoneOf();

  const ordered = orderNewestFirst(items);
  const infoCount = items.filter((item) => item.classification === "info").length;
  const activeCount = items.length - infoCount;
  const visible = ordered.filter((item) =>
    filter === "active"
      ? item.classification !== "info"
      : filter === "info"
        ? item.classification === "info"
        : true,
  );
  const emptyCopy =
    items.length === 0
      ? "Nog geen gesprekken beoordeeld."
      : filter === "info"
        ? "Geen berichten ter informatie."
        : filter === "all"
          ? "Geen gesprekken gevonden."
          : "Geen gesprekken die aandacht nodig hebben.";

  return (
    <Card>
      <CardHeading
        eyebrow={filter === "active" ? "FOCUS" : filter === "info" ? "TER INFORMATIE" : "ALLES"}
        title={filter === "active" ? title : filter === "info" ? "Ter informatie" : "Alle gesprekken"}
        meta={`${visible.length} emails`}
      />
      {showFilters ? (
        <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter gesprekken">
          <FilterButton active={filter === "active"} onClick={() => setFilter("active")}>
            Aandacht ({activeCount})
          </FilterButton>
          <FilterButton active={filter === "info"} onClick={() => setFilter("info")}>
            Ter informatie ({infoCount})
          </FilterButton>
          <FilterButton active={filter === "all"} onClick={() => setFilter("all")}>
            Alles ({items.length})
          </FilterButton>
        </div>
      ) : null}

      {loading ? (
        <p className="text-[14px] leading-6 text-[var(--muted)]">Inbox wordt geladen…</p>
      ) : error ? (
        <p className="text-[14px] leading-6 text-[var(--muted)]">{error}</p>
      ) : visible.length === 0 ? (
        <p className="text-[14px] leading-6 text-[var(--muted)]">{emptyCopy}</p>
      ) : (
        <ul className="space-y-5">
          {visible.map((item) => (
            <InboxItem
              key={item.conversationId}
              item={item}
              now={now}
              timeZone={timeZone}
              onToggle={() => onToggleHandled(item)}
            />
          ))}
        </ul>
      )}

      {footer ? <div className="mt-4 pt-3">{footer}</div> : null}
    </Card>
  );
}

function InboxItem({
  item,
  now,
  timeZone,
  onToggle,
}: {
  item: MailAssessment;
  now: Date;
  timeZone: string;
  onToggle: () => void;
}) {
  const urgency = urgencyFor(item, now, timeZone);
  const handled = item.handledByUser === true;

  return (
    <li className="pb-5 last:pb-0">
      <div className="flex items-start gap-3">
        <Avatar name={item.from} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {item.link ? (
                <a href={item.link} target="_blank" rel="noreferrer" className="text-[15px] font-medium text-[var(--blue)] hover:underline">
                  {item.subject}
                </a>
              ) : (
                <p className="text-[15px] font-medium">{item.subject}</p>
              )}
              <p className="mt-0.5 truncate text-[13px] text-[var(--muted)]">
                {item.from}
                {item.fromEmail ? ` · ${item.fromEmail}` : ""}
              </p>
            </div>
            <UrgencyPill tone={urgency.tone} label={urgency.label} />
          </div>

          {item.needsAttention ? (
            <p className="mt-2 inline-block rounded-full bg-[var(--orange-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--orange)]">
              Opnieuw aandacht · {item.attentionReason ?? "Nieuw bericht"}
            </p>
          ) : null}

          <p className="mt-2 text-[14px] font-medium">{schoneActie(item.nextAction)}</p>
          <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted)]">{item.priorityReason}</p>

          <dl className="mt-3 space-y-1 text-[13px] leading-5">
            <div className="flex gap-2 pr-3">
              <dt className="shrink-0 text-[var(--faint)]">Deadline</dt>
              <dd className={urgency.tone === "red" ? "font-medium text-[var(--danger)]" : "text-[var(--ink)]"}>
                {urgency.deadlineText}
              </dd>
            </div>
            {item.consequence?.senderSays ? (
              <div className="flex gap-2">
                <dt className="shrink-0 text-[var(--faint)]">Afzender meldt</dt>
                <dd>{item.consequence.senderSays}</dd>
              </div>
            ) : null}
            {item.consequence?.possible ? (
              <div className="flex gap-2">
                <dt className="shrink-0 text-[var(--faint)]">Mogelijk gevolg</dt>
                <dd>{item.consequence.possible}</dd>
              </div>
            ) : null}
          </dl>

          {item.invoice ? <InvoiceBlock item={item} /> : null}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onToggle}
              className={`rounded-full border px-3 py-1.5 text-[13px] font-medium ${
                handled
                  ? "border-[var(--line)] text-[var(--muted)]"
                  : "border-[var(--blue)] text-[var(--blue)]"
              }`}
            >
              {handled ? "Ongedaan maken" : "Afhandelen"}
            </button>
            {handled ? <span className="text-[12px] text-[var(--muted)]">Afgehandeld</span> : null}
          </div>
        </div>
      </div>
    </li>
  );
}

export function InvoiceBlock({ item }: { item: MailAssessment }) {
  const invoice = item.invoice!;
  const [veldenOpen, setVeldenOpen] = useState(false);
  const currency = invoice.currency?.trim().toUpperCase() || "";
  const ibanValid = Boolean(invoice.iban) && isValidIban(invoice.iban!);
  // Een automatische incasso wordt vanzelf afgeschreven: geen betaal-QR.
  const incasso = item.incasso === true;
  const canQr = !incasso && ibanValid && invoice.amount != null && (currency === "" || currency === "EUR");
  const betaalverzoek = invoice.paymentRequest ? factuurBetaalgegevens(item) : null;
  const epc = invoice.paymentRequest ? betaalverzoek?.payload : canQr
    ? generateEPCQRString({
        id: item.conversationId,
        recipient_name: invoice.supplier || item.from,
        iban: invoice.iban!,
        amount: invoice.amount!,
        reference: invoice.reference || invoice.invoiceNumber || "",
        due_date: invoice.dueDate,
      })
    : null;

  // Korte regels: het vlak waar anders de QR staat is smal.
  const qrLines = ["Gegevens", "missen voor", "maken van", "een QR-code"];

  // Een factuur die al betaald of gedeclareerd is, krijgt geen betaallink: er
  // valt niets meer over te maken.
  const alBetaald =
    invoice.paymentStatus === "paid_confirmed" ||
    item.declaration === "pending" ||
    item.declaration === "declared" ||
    item.handledByUser === true;

  const qrNote = betaalverzoek?.reason || (!invoice.iban
    ? "IBAN ontbreekt in deze mail."
    : !ibanValid
      ? "IBAN is ongeldig."
      : invoice.amount == null
        ? "Bedrag ontbreekt in deze mail."
        : "Geen eurofactuur.");

  return (
    <div className="relative mt-[2px] rounded-2xl bg-[var(--bg)] px-4 pt-3 pb-3 md:pb-[31px]">
      {/* De QR ligt als losse laag boven het vlak, rechts uitgelijnd op de rand. */}
      <div className="min-w-0">
        <p className="relative -top-[2px] text-[11px] font-medium tracking-[0.14em] text-[var(--muted)]">
          {invoice.overtreding || invoice.kenteken ? "BEKEURING" : invoice.paymentRequest ? "BETAALVERZOEK" : "FACTUURINFORMATIE"}
        </p>
        <div className="mt-2">
          <dl className="grid gap-x-0 gap-y-1 text-[13px] leading-5 sm:grid-cols-2">
            <Row label="Leverancier" value={invoice.supplier || item.from || "Onbekend"} />
            {invoice.paymentRequest
              ? <Row label="Betaalomschrijving" value={invoice.paymentRequest.reference || "Onbekend"} />
              : <Row label="Factuurnummer" value={invoice.invoiceNumber || "Onbekend"} />}
            {invoice.overtreding ? <Row label="Overtreding" value={invoice.overtreding} /> : null}
            {invoice.kenteken ? <Row label="Kenteken" value={invoice.kenteken} /> : null}
            <Row label="Bedrag" value={formatMoney(invoice.amount, invoice.currency)} />
            <Row label="Vervaldatum" value={formatDate(invoice.dueDate)} />
            <Row label="IBAN" value={(invoice.paymentRequest?.iban ?? invoice.iban) || "Onbekend"} />
            <Row label="Betaalstatus" value={PAYMENT_LABEL[invoice.paymentStatus] ?? "Onbekend"} />
            <Row label="Advies" value={invoice.paymentAdvice || "Controleer of factuur al betaald is"} />
          </dl>
          {invoice.unreadAttachment ? (
            <p className="mt-2 text-[12px] text-[var(--orange)]">Bijlage niet gelezen: {invoice.unreadAttachment}</p>
          ) : null}
        </div>
        {/* Op mobiel is de QR nutteloos: daar open je de velden om ze één voor
            één in je bank-app te plakken. */}
        {canQr && !alBetaald ? (
          <div className="mt-[22px] md:hidden">
            <button
              type="button"
              onClick={() => setVeldenOpen(true)}
              className="btn-primary focus-ring w-full rounded-full px-4 py-2.5 text-[14px] font-semibold"
            >
              Nu betalen
            </button>
            <p className="mt-1.5 text-center text-[12px] leading-5 text-[var(--muted)]">
              Kopieer de velden naar je bank-app.
            </p>
          </div>
        ) : null}
      </div>

      <div className="hidden md:block">
        {incasso ? null : epc ? (
          // Alleen om de QR een wit vlak: de scanner heeft contrast nodig.
          <div className="absolute top-[4px] right-[4px] z-10 rounded-2xl bg-white p-3">
            <QRCodeSVG value={epc} size={128} level="M" aria-label="SEPA-betaling QR-code" />
          </div>
        ) : (
          // Zonder QR staat de uitleg in hetzelfde vlak, in korte regels.
          <div
            className="absolute top-[4px] right-[4px] z-10 flex h-[152px] w-[152px] flex-col items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--card)] p-3 text-center shadow-[0_6px_18px_-8px_rgba(16,24,40,0.35)]"
            title={qrNote}
          >
            {qrLines.map((line) => (
              <span key={line} className="block text-[12px] leading-4 text-[var(--muted)]">
                {line}
              </span>
            ))}
          </div>
        )}
      </div>

      <BetaalVelden
        open={veldenOpen}
        onOpenChange={setVeldenOpen}
        naam={invoice.supplier || item.from}
        iban={invoice.iban}
        bedrag={formatMoney(invoice.amount, invoice.currency)}
        kenmerk={invoice.invoiceNumber}
        betaalkenmerk={invoice.reference}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-[var(--faint)]">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}

export function UrgencyPill({ tone, label }: { tone: UrgencyTone; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] px-2.5 py-1 text-[12px] font-medium">
      <span className="h-2 w-2 rounded-full" style={{ background: TONE_DOT[tone] }} />
      {label}
    </span>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-[13px] font-medium ${
        active ? "bg-[var(--blue-soft)] text-[var(--blue)]" : "text-[var(--muted)] hover:bg-[var(--bg)]"
      }`}
    >
      {children}
    </button>
  );
}
