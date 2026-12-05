"use client";

import { useEffect, useRef, useState } from "react";
import { Component, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { openuiLibrary } from "./library";
import type { MailAssessment } from "@/lib/agent/types";

class ValErrorBoundary extends Component<{ onVal: () => void; children: ReactNode }, { kapot: boolean }> {
  state = { kapot: false };
  static getDerivedStateFromError() {
    return { kapot: true };
  }
  componentDidCatch() {
    this.props.onVal();
  }
  render() {
    return this.state.kapot ? null : this.props.children;
  }
}

type CacheEntry = { fp: string; lang: string };

// Geheugencache: overleeft het sluiten/heropenen van de popup binnen dezelfde
// sessie, ook als localStorage (bijv. privémodus) niet beschikbaar is.
const geheugenCache = new Map<string, CacheEntry>();

function cacheSleutel(id: string) {
  return `dw-openui:${id}`;
}

function leesCache(id: string): CacheEntry | null {
  const uitGeheugen = geheugenCache.get(id);
  if (uitGeheugen) return uitGeheugen;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheSleutel(id));
    const entry = raw ? (JSON.parse(raw) as CacheEntry) : null;
    if (entry) geheugenCache.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

function schrijfCache(id: string, fp: string, lang: string) {
  const entry = { fp, lang };
  geheugenCache.set(id, entry);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(cacheSleutel(id), JSON.stringify(entry));
  } catch {
    // Geen ruimte o.i.d.: de geheugencache blijft wel werken.
  }
}

/**
 * Vingerafdruk van de velden die de gegenereerde inhoud bepalen. Bewust zonder
 * `updatedAt`: die kan door achtergrondprocessen worden opgehoogd terwijl de
 * zichtbare status ongewijzigd is, waardoor de cache telkens ongeldig zou raken.
 */
function vingerafdruk(item: MailAssessment): string {
  return JSON.stringify([
    item.conversationId,
    item.receivedAt,
    item.sourceMessageId,
    item.counterpartyMessageId,
    item.subject,
    item.from,
    item.classification,
    item.nextAction,
    item.deadline,
    item.impact,
    item.consequence?.senderSays,
    item.consequence?.possible,
    item.invoice?.supplier,
    item.invoice?.amount,
    item.invoice?.currency,
    item.invoice?.dueDate,
    item.invoice?.invoiceNumber,
    item.invoice?.paymentStatus,
    item.source,
    item.scanFileName,
    item.handledByUser,
    item.declaration,
    item.savedAt,
    item.paidAt,
    item.sentAt,
    item.snoozedUntil,
    item.draftReply,
    item.userReplied,
    item.unsubscribe?.status,
    item.savedVerdict?.stopped,
  ]);
}

/**
 * Genereerde OpenUI-inhoud voor één mail. Render null (terugval naar de
 * bestaande detailweergave) bij: geen factuur/herinnering, fout, time-out,
 * ongeldige output of een crash in de renderer. Geeft eerder gegenereerde
 * inhoud terug zolang de mail ongewijzigd is, zodat heropenen geen modelcall
 * en geen spinner kost.
 */
export function OpenuiFocus({
  item,
  onActie,
}: {
  item: MailAssessment;
  /** Ontvangt actiesoorten uit de gegenereerde knoppen (betaal, snooze, …). */
  onActie?: (soort: string) => void;
}) {
  // Vanaf fase 2 genereren we voor elke mail (niet alleen facturen); de
  // bestaande detailweergave blijft de terugval bij fout/time-out/ongeldige output.
  const qualificeert = true;
  const fp = vingerafdruk(item);

  const [result, setResult] = useState<CacheEntry | null>(() => {
    if (!qualificeert) return null;
    const cached = leesCache(item.conversationId);
    return cached && cached.fp === fp ? cached : null;
  });
  const [fout, setFout] = useState(false);
  const [laden, setLaden] = useState(false);
  const requestRef = useRef(0);

  useEffect(() => {
    if (!qualificeert) return;
    // Nog geldig voor deze vingerafdruk: niets opnieuw opvragen.
    if (result && result.fp === fp) return;

    const token = ++requestRef.current;
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    setLaden(true);
    setFout(false);
    void (async () => {
      try {
        const response = await fetch(
          `/api/openui?conversationId=${encodeURIComponent(item.conversationId)}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!response.ok) throw new Error("http");
        const data = (await response.json()) as { lang?: string };
        if (!alive || token !== requestRef.current) return;
        if (data.lang && data.lang.trim()) {
          setResult({ fp, lang: data.lang });
          schrijfCache(item.conversationId, fp, data.lang);
        } else {
          setFout(true);
        }
      } catch {
        if (alive && token === requestRef.current) setFout(true);
      } finally {
        window.clearTimeout(timer);
        if (alive && token === requestRef.current) setLaden(false);
      }
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [qualificeert, fp, item.conversationId, result]);

  if (!qualificeert || fout) return null;

  const openFactuur = () => {
    const url =
      item.source === "scan"
        ? `/api/scan/${encodeURIComponent(item.conversationId)}/file`
        : `/api/gmail/bijlage?conversationId=${encodeURIComponent(item.conversationId)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  if (!result) {
    return (
      <div className="flex items-center justify-center gap-2 py-6" role="status" aria-label="Inhoud wordt opgebouwd">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="dw-dot h-2.5 w-2.5 rounded-full bg-[var(--muted)]" style={{ animationDelay: `${dot * 0.16}s` }} />
        ))}
      </div>
    );
  }

  return (
    <ValErrorBoundary onVal={() => setFout(true)}>
      <Renderer
        library={openuiLibrary}
        response={result.lang}
        isStreaming={false}
        onAction={(event) => {
          const type = (event as { type?: string }).type;
          if (type === "bekijk_factuur" || type === "bekijk_bijlage") openFactuur();
          else if (type) onActie?.(type);
        }}
        onError={(errors) => {
          if (errors.some((error) => error.severity !== "warning")) setFout(true);
        }}
      />
    </ValErrorBoundary>
  );
}
