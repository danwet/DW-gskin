"use client";

import { useState } from "react";
import { useInbox } from "@/components/AgentInbox";
import { AtelierList } from "@/components/AtelierList";
import type { MailAssessment } from "@/lib/agent/types";
import { PAGINA_VAK } from "@/lib/page-layout";

/** Wanneer is deze mail afgehandeld? De eerste datum die de app vastlegde. */
function afgehandeldOp(item: MailAssessment): string {
  return item.handledAt ?? item.paidAt ?? item.sentAt ?? item.archivedAt ?? item.receivedAt;
}

/** Het bedrag van een betaling of factuur, als de mail dat bevat. */
function bedragLabel(item: MailAssessment): string {
  const bedrag = item.payment?.amount ?? item.purchase?.amount ?? item.invoice?.amount;
  const munt = item.payment?.currency ?? item.purchase?.currency ?? item.invoice?.currency ?? "EUR";
  if (typeof bedrag !== "number" || !Number.isFinite(bedrag)) return "";
  try {
    return new Intl.NumberFormat("nl-NL", { style: "currency", currency: munt }).format(bedrag);
  } catch {
    return "";
  }
}

function soortLabel(item: MailAssessment): string {
  // Een declaratie is een eigen status, vóór "Betaald".
  if (item.declaration === "pending") return "Declareren";
  if (item.declaration === "declared") return "Gedeclareerd";
  // Betaald is een eigen feit (de Betaald-knop). Een factuur die alleen is
  // gearchiveerd is niet betaald. Een betaalbevestiging is wél "Betaald", ook
  // zonder factuur: bij een abonnement of API-verbruik krijg je alleen die.
  const echtBetaald =
    Boolean(item.paidAt) ||
    item.invoice?.paymentStatus === "paid_confirmed" ||
    Boolean(item.payment) ||
    item.purchase?.status === "paid";
  if (echtBetaald) return "Betaald";
  if (item.sentAt) return "Beantwoord";
  if (item.savedAt) return "Apartgezet";
  if (item.archivedAt) return "Gearchiveerd";
  return "Afgehandeld";
}

function datum(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
}

export function HandledView({ openId = null }: { openId?: string | null }) {
  // Zelfde breedte als Instellingen > Status > Verwerkt, zodat de kaarten er
  // vanaf het notificatiecentrum precies zo breed uitzien.
  return (
    <div className={`${PAGINA_VAK} md:px-[200px]`} style={{ paddingTop: 0 }}>
      <VerwerkteLijst
        openId={openId}
        plakkerig
        plakTop="calc(var(--bovenmarge, 0px) + var(--atelier-topbalk, 0px) + var(--kop-hoogte, 0px))"
      />
    </div>
  );
}

/** De lijst zelf, zodat de instellingen hem ook kunnen tonen. */
export function VerwerkteLijst({
  openId = null,
  plakkerig = false,
  plakTop,
}: {
  openId?: string | null;
  /** In een scherm met een plakkende kop: de tabs blijven daaronder staan. */
  plakkerig?: boolean;
  /** Waar de tabs dan precies onder plakken. */
  plakTop?: string;
}) {
  const inbox = useInbox();
  const [pagina, setPagina] = useState(0);
  // Twee tabbladen: de afgehandelde berichten en de prullenmand.
  const [tab, setTab] = useState<"afgehandeld" | "verwijderd">("afgehandeld");

  // Alles wat de app als afgehandeld beschouwt: zelf afgevinkt, gearchiveerd of
  // bewaard na het lezen.
  const rijen = inbox.items
    .filter((item) => item.handledByUser === true || Boolean(item.archivedAt) || Boolean(item.savedAt))
    .sort((a, b) => Date.parse(afgehandeldOp(b)) - Date.parse(afgehandeldOp(a)));

  // Verwijderde mails horen in de prullenmand: alleen een regel, zodat je
  // terugziet wat er met een mail gebeurde. De inhoud is bewust weg.
  const verwijderdeRijen = (inbox.verwijderdeMails ?? []).map((mail) => ({
    id: mail.conversationId,
    titel: mail.shortSubject || mail.subject || mail.from,
    afzender: mail.from,
    at: mail.at,
  }));

  // Vijftig per pagina; de rest gaat via de paginering onderaan.
  const PER_PAGINA = 50;
  const paginaGrootte = Math.max(1, Math.ceil(rijen.length / PER_PAGINA));
  const huidige = Math.min(pagina, paginaGrootte - 1);
  const zichtbaar = rijen.slice(huidige * PER_PAGINA, huidige * PER_PAGINA + PER_PAGINA);

  const statusVoor = (item: MailAssessment): string => {
    const label = soortLabel(item);
    return label === "Betaald" && bedragLabel(item) ? `${label} · ${bedragLabel(item)}` : label;
  };

  return (
    <>
      {/* Tabselector onder de kop, in dezelfde stijl als de focus-selector. */}
      <div
        className={plakkerig ? "sticky z-30 bg-[var(--page)] pb-[13px]" : ""}
        style={plakkerig ? { top: plakTop ?? "var(--scherm-kop-hoogte, 64px)" } : undefined}
      >
      <div className="atelier-tabs" role="tablist" aria-label="Verwerkte berichten"
        style={plakkerig ? { marginBottom: 0 } : undefined}>
        <button type="button" role="tab" aria-selected={tab === "afgehandeld"}
          aria-pressed={tab === "afgehandeld"} onClick={() => setTab("afgehandeld")}>
          Afgehandeld <small>{rijen.length}</small>
        </button>
        <button type="button" role="tab" aria-selected={tab === "verwijderd"}
          aria-pressed={tab === "verwijderd"} onClick={() => setTab("verwijderd")}>
          Verwijderd <small>{verwijderdeRijen.length}</small>
        </button>
      </div>
      </div>

      {tab === "afgehandeld" ? (
        inbox.loading ? (
          <p className="atelier-laden"><span>Laden…</span></p>
        ) : rijen.length === 0 ? (
          <p className="atelier-laden"><span>Nog niets afgehandeld.</span></p>
        ) : (
          <>
            <div className="atelier-paneel-lijst">
              {/* Zelfde OpenUI-kaarten als in Moet/Mag/Apart gezet: onder elk
                  line item klapt dezelfde detailweergave open. */}
              <AtelierList
                items={zichtbaar}
                empty=""
                toonDeadline={false}
                openId={openId}
                statusFor={statusVoor}
                afzenderKop
                onDraft={() => {}}
                onUpdate={inbox.updateItem}
                onRemove={inbox.removeItem}
                onTerug={inbox.herstelItem}
              />
            </div>

            {/* De paginering staat er altijd, ook bij één pagina: dan zie je ten
                minste hoeveel items er zijn en dat de pijlen niets meer doen. */}
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-[12px] text-[var(--muted)]">
                {huidige * PER_PAGINA + 1}–{Math.min(rijen.length, (huidige + 1) * PER_PAGINA)} van {rijen.length}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPagina((p) => Math.max(0, p - 1))}
                  disabled={huidige === 0}
                  aria-label="Vorige pagina"
                  className="glass-chip focus-ring grid h-7 w-7 place-items-center rounded-full text-[var(--ink)] disabled:opacity-40"
                >
                  ‹
                </button>
                <span className="text-[12px] text-[var(--muted)]">
                  {huidige + 1} / {paginaGrootte}
                </span>
                <button
                  type="button"
                  onClick={() => setPagina((p) => Math.min(paginaGrootte - 1, p + 1))}
                  disabled={huidige >= paginaGrootte - 1}
                  aria-label="Volgende pagina"
                  className="glass-chip focus-ring grid h-7 w-7 place-items-center rounded-full text-[var(--ink)] disabled:opacity-40"
                >
                  ›
                </button>
              </div>
            </div>
          </>
        )
      ) : verwijderdeRijen.length === 0 ? (
        <p className="atelier-laden"><span>Nog niets verwijderd.</span></p>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] divide-y divide-[var(--line)]">
          {verwijderdeRijen.map((rij) => (
            <li key={rij.id}>
              <div className="flex w-full flex-col gap-1 px-4 py-3.5 opacity-60">
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[var(--muted)] max-md:text-[16px]">
                  {rij.titel}
                </span>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[12.5px] text-[var(--muted)] max-md:text-[13.5px]">{rij.afzender}</span>
                  <span className="shrink-0 text-[12px] text-[var(--muted)] tabular-nums max-md:text-[13px]">
                    {datum(rij.at)}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
