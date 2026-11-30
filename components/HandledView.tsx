"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { PageTitle } from "@/components/PageTitle";
import { useInbox } from "@/components/AgentInbox";
import type { MailAssessment } from "@/lib/agent/types";
import { PAGINA_VAK } from "@/lib/page-layout";

/** Wat er staat als de inhoud van een oud bericht niet bewaard is. */
const GEEN_INHOUD = "De inhoud van dit bericht is niet bewaard gebleven.";

type GesprekBericht = {
  id: string;
  from: string;
  fromMe: boolean;
  receivedAt: string;
  text: string;
};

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

/** Kort voor in de tabel: "27/11" — met een schuine streep, niet met een koppelteken. */
function datumKort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dag = String(d.getDate()).padStart(2, "0");
  const maand = String(d.getMonth() + 1).padStart(2, "0");
  return `${dag}/${maand}`;
}

function tijd(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
}

export function HandledView() {
  return (
    <div className={PAGINA_VAK}>
      <PageTitle eyebrow="Verwerkt" title="Verwerkte berichten" />
      <VerwerkteLijst />
    </div>
  );
}

/** De lijst zelf, zodat de instellingen hem ook kunnen tonen. */
export function VerwerkteLijst() {
  const inbox = useInbox();
  const [gekozen, setGekozen] = useState<MailAssessment | null>(null);
  const [gesprek, setGesprek] = useState<GesprekBericht[] | null>(null);
  const [mailTekst, setMailTekst] = useState("");
  const [pagina, setPagina] = useState(0);

  // Alles wat de app als afgehandeld beschouwt: zelf afgevinkt, gearchiveerd of
  // bewaard na het lezen.
  const rijen = inbox.items
    .filter((item) => item.handledByUser === true || Boolean(item.archivedAt) || Boolean(item.savedAt))
    .sort((a, b) => Date.parse(afgehandeldOp(b)) - Date.parse(afgehandeldOp(a)));

  useEffect(() => {
    if (!gekozen) return;
    let alive = true;
    setGesprek(null);
    // De kaart bewaart de mailtekst niet meer; die halen we hier op.
    const tekstVoor = gekozen.counterpartyMessageId ?? gekozen.sourceMessageId;
    setMailTekst("");
    if (tekstVoor) {
      void fetch(`/api/inbox/preview?tekst=1&id=${encodeURIComponent(tekstVoor)}`)
        .then((r) => (r.ok ? r.text() : ""))
        .then((tekst) => {
          if (alive) setMailTekst(tekst);
        })
        .catch(() => undefined);
    }
    void (async () => {
      try {
        const response = await fetch(
          `/api/inbox/thread?conversationId=${encodeURIComponent(gekozen.conversationId)}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as { messages?: GesprekBericht[] };
        if (alive) setGesprek(Array.isArray(data.messages) ? data.messages : []);
      } catch {
        if (alive) setGesprek([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [gekozen]);

  // Verwijderde mails horen hier ook bij: alleen een regel, zodat je terugziet
  // wat er met een mail gebeurde. De inhoud is bewust weg.
  const verwijderdeRijen = (inbox.verwijderdeMails ?? []).map((mail) => ({
    soort: "verwijderd" as const,
    id: mail.conversationId,
    titel: mail.shortSubject || mail.subject || mail.from,
    afzender: mail.from,
    at: mail.at,
    mail,
  }));
  const gecombineerd = [
    ...rijen.map((item) => ({
      soort: "kaart" as const,
      id: item.conversationId,
      titel: item.shortSubject || item.subject,
      afzender: item.from,
      at: afgehandeldOp(item),
      item,
    })),
    ...verwijderdeRijen,
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  // Vijftig per pagina; de rest gaat via de paginering onderaan.
  const PER_PAGINA = 50;
  const paginaGrootte = Math.max(1, Math.ceil(gecombineerd.length / PER_PAGINA));
  const huidige = Math.min(pagina, paginaGrootte - 1);
  const zichtbaar = gecombineerd.slice(huidige * PER_PAGINA, huidige * PER_PAGINA + PER_PAGINA);

  const antwoorden = (gesprek ?? []).filter((m) => m.fromMe);

  return (
    <>
      {inbox.loading ? (
        <p className="text-[14px] text-[var(--muted)]">Laden…</p>
      ) : gecombineerd.length === 0 ? (
        <p className="text-[14px] text-[var(--muted)]">Nog niets afgehandeld.</p>
      ) : (
        <div className="mb-5">
          {/* Twee regels per bericht: het onderwerp, en daaronder de afzender
              met de datum waarop het is afgehandeld. De lijst ligt in een kaart,
              net als de keuzes in de instellingen. */}
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)]">
          <ul className="divide-y divide-[var(--line)]">
            {zichtbaar.map((rij) =>
              rij.soort === "verwijderd" ? (
                // Verwijderd: geen knop, de mail is er niet meer. Alleen de
                // administratie blijft zichtbaar.
                <li key={rij.id}>
                  <div className="flex w-full flex-col gap-1 px-4 py-3.5 opacity-60">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[var(--muted)] max-md:text-[16px]">
                        {rij.titel}
                      </span>
                      <span className="shrink-0 text-[10.5px] font-semibold tracking-[0.1em] text-[var(--faint)] uppercase">
                        Verwijderd
                      </span>
                    </span>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[12.5px] text-[var(--muted)] max-md:text-[13.5px]">{rij.afzender}</span>
                      <span className="shrink-0 text-[12px] text-[var(--muted)] tabular-nums max-md:text-[13px]">
                        {datum(rij.at)}
                      </span>
                    </span>
                  </div>
                </li>
              ) : (
                <li key={rij.id}>
                  <button
                    type="button"
                    onClick={() => setGekozen(rij.item)}
                    className="focus-ring group flex w-full flex-col gap-1 px-4 py-3.5 text-left transition-colors hover:bg-[var(--glass-bg-soft)]"
                  >
                    {/* Onderwerp en het label staan op één regel; past het
                        onderwerp niet, dan vervaagt het naar rechts. */}
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[var(--ink)] max-md:text-[16px]">
                        {rij.item.shortSubject || rij.item.subject}
                      </span>
                      <span className="shrink-0 text-[10.5px] font-semibold tracking-[0.1em] text-[var(--muted)] uppercase">
                        {soortLabel(rij.item)}
                        {soortLabel(rij.item) === "Betaald" && bedragLabel(rij.item)
                          ? ` · ${bedragLabel(rij.item)}`
                          : ""}
                      </span>
                    </span>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[12.5px] text-[var(--muted)] max-md:text-[13.5px]">
                        {rij.item.from}
                        {rij.item.invoice?.invoiceNumber ? ` · ${rij.item.invoice.invoiceNumber}` : ""}
                      </span>
                      <span className="shrink-0 text-[12px] text-[var(--muted)] tabular-nums max-md:text-[13px]">
                        {datum(afgehandeldOp(rij.item))}
                      </span>
                    </span>
                  </button>
                </li>
              ),
            )}
          </ul>
          </div>

          {/* De paginering staat er altijd, ook bij één pagina: dan zie je ten
              minste hoeveel items er zijn en dat de pijlen niets meer doen. */}
          {rijen.length > 0 ? (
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
          ) : null}
        </div>
      )}

      {gekozen ? (
        <Modal
          open
          onOpenChange={(open) => !open && setGekozen(null)}
          title={gekozen.subject}
          beschrijving={`${gekozen.from} · afgehandeld ${datum(afgehandeldOp(gekozen))}`}
          // Onder de titel uitgelijnd op het midden, net als de titel zelf.
          beschrijvingKlasse="t-meta text-center"
          className="max-w-3xl"
        >
          <div className="space-y-4">
            {antwoorden.length > 0 ? (
              <section>
                <p className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
                  Jouw antwoord{antwoorden.length > 1 ? `en (${antwoorden.length})` : ""}
                </p>
                <ul className="mt-2 space-y-2">
                  {antwoorden.map((bericht) => (
                    <li key={bericht.id} className="rounded-2xl bg-[var(--blue-soft)] px-3.5 py-2.5">
                      <p className="text-[11px] text-[var(--muted)]">
                        Verstuurd {datum(bericht.receivedAt)} om {tijd(bericht.receivedAt)}
                      </p>
                      <p className="mt-1 line-clamp-6 text-[13px] leading-5 whitespace-pre-line text-[var(--ink)]">
                        {bericht.text || GEEN_INHOUD}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section>
              <p className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">De mail</p>
              <p className="mt-2 line-clamp-6 text-[13px] leading-5 whitespace-pre-line text-[var(--ink)]">
                {mailTekst || GEEN_INHOUD}
              </p>
            </section>

            {gesprek && gesprek.length > 1 ? (
              <section>
                <p className="text-[11px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase">
                  Gesprek ({gesprek.length})
                </p>
                <ul className="mt-2 space-y-2">
                  {gesprek
                    .filter((bericht, index, lijst) => lijst.findIndex((ander) => ander.text === bericht.text) === index)
                    .map((bericht) => (
                      <li
                        key={bericht.id}
                        className={`rounded-2xl border border-[var(--line)] px-3.5 py-2.5 ${
                          bericht.fromMe ? "bg-[var(--bg)]" : ""
                        }`}
                      >
                        <p className="text-[11px] text-[var(--muted)]">
                          {bericht.fromMe ? "Jij" : bericht.from} · {datum(bericht.receivedAt)}{" "}
                          {tijd(bericht.receivedAt)}
                        </p>
                        <p className="mt-1 line-clamp-4 text-[13px] leading-5 whitespace-pre-line text-[var(--ink)]">
                          {bericht.text || GEEN_INHOUD}
                        </p>
                      </li>
                    ))}
                </ul>
              </section>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
