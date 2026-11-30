"use client";

import type { MailAssessment } from "@/lib/agent/types";
import { urgencyFor, type UrgencyTone } from "@/lib/agent/urgency";
import { bedragTekst, declareLabel } from "@/lib/declare-label";
import { actieTekst } from "@/lib/actie-tekst";
import { NavIcon } from "./nav-iconen";

/** Kleur per urgentie, dezelfde als de pil op de kaarten. */
const TOON: Record<UrgencyTone, string> = {
  red: "var(--danger)",
  orange: "var(--orange)",
  yellow: "var(--yellow)",
  blue: "var(--blue)",
  green: "var(--green)",
  grey: "var(--muted)",
};


/**
 * De mobiele weergave per focus: geen grote kaarten maar regels die je snel
 * scant. Tikken opent dezelfde sheet als op de desktop, dus alle acties blijven
 * waar ze waren.
 */
export function MobieleLijst({
  items,
  now,
  timeZone,
  onOpen,
  ongelezenIds,
}: {
  items: MailAssessment[];
  now: Date;
  timeZone: string;
  onOpen: (item: MailAssessment) => void;
  /** Gesprekken die je nog niet gelezen hebt (open/gesloten enveloppe). */
  ongelezenIds?: string[];
}) {
  const ongelezen = new Set(ongelezenIds ?? []);
  return (
    <ul className="divide-y divide-[var(--line)]">
      {items.map((item) => {
        const urgentie = urgencyFor(item, now, timeZone);
        const toon = urgentie.tone;
        const declaratie = item.declaration === "pending";
        // Een nieuwsbrief of informatieve mail heeft geen actie; al het andere
        // laat zijn actie ook in "Hoeft niet" zien, want daar staat soms gewoon
        // iets warms als "Activeer je incasso" tussen.
        const isNieuwsbrief =
          Boolean(item.unsubscribe) || item.classification === "info" || item.classification === "unclassified";
        const actie = isNieuwsbrief ? "" : declaratie ? declareLabel(item) : actieTekst(item);
        return (
          <li key={item.conversationId}>
            <button
              type="button"
              onClick={() => onOpen(item)}
              // Rechts ruimte houden: op het midden van het scherm hangt het
              // lipje, en daar mogen de regels niet onder schuiven.
              // Geen `active:`-kleur: tijdens het scrollen rust je vinger even op
              // een regel en dan lichtte die op. Ook de grijze tap-flits van
              // iOS staat uit.
              style={{ WebkitTapHighlightColor: "transparent" }}
              className="focus-ring flex w-full items-start gap-3 py-4 pr-2.5 text-left"
            >
              {/* Gelezen = open enveloppe, ongelezen = gesloten; gescande
                  papieren documenten krijgen het scan-icoon (de inhoud kennen
                  we daarvan al). Ongelezen in de tekstkleur, gelezen gedempt. */}
              <span aria-hidden className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                {item.source === "scan" ? (
                  <NavIcon name="scan" active={false} size={16} stroke={1.7} />
                ) : ongelezen.has(item.conversationId) ? (
                  <NavIcon name="mail" active size={16} stroke={1.7} className="translate-y-px" />
                ) : (
                  <NavIcon name="mail-open" active={false} size={16} stroke={1.7} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                {/* De afzender krijgt de volle breedte: bij een lange naam paste
                    het urgentielabel er niet meer naast. */}
                <span className="block truncate text-[16px] font-semibold text-[var(--ink)]">{item.from}</span>
                <span className="mt-1 line-clamp-2 block text-[15px] leading-[1.35] text-[var(--muted)]">
                  {item.shortSubject || item.subject}
                </span>
                {actie || item.invoice?.dueDate ? (
                  <span className="mt-1 flex items-baseline justify-between gap-3">
                    {/* Een pijltje voor de actie: het is iets wat je kunt
                        doen, geen omschrijving. */}
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      {actie ? (
                        <span aria-hidden className="shrink-0 text-[14px] text-[var(--ink)]/50">
                          →
                        </span>
                      ) : null}
                      <span className="truncate text-[14px] text-[var(--ink)]/80">{actie}</span>
                    </span>
                    {/* Het urgentielabel staat hier als pil, op de actieregel. */}
                    <span
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] px-2 py-0.5 text-[12px] font-medium whitespace-nowrap"
                      style={{ color: TOON[toon] }}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: TOON[toon] }} />
                      {urgentie.label}
                    </span>
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Plaatshouder in de vorm van de lijst, zodat er geen grote vlakken flitsen. */
export function LijstPlaceholder({ rijen = 5 }: { rijen?: number }) {
  return (
    <div aria-hidden className="space-y-1">
      {Array.from({ length: rijen }, (_, index) => (
        <div key={index} className="flex items-start gap-3 py-3.5">
          <span className="mt-1.5 h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--line)]" />
          <span className="min-w-0 flex-1 space-y-2">
            <span className="block h-3 w-1/3 animate-pulse rounded bg-[var(--line)]" />
            <span className="block h-2.5 w-2/3 animate-pulse rounded bg-[var(--line)] opacity-70" />
            <span className="block h-2.5 w-1/2 animate-pulse rounded bg-[var(--line)] opacity-60" />
          </span>
        </div>
      ))}
    </div>
  );
}
