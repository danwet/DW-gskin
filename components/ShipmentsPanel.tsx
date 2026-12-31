"use client";

import { useState, type MouseEvent } from "react";
import { startOfLogicalDay } from "@/lib/day-boundary";
import type { MailAssessment, ShipmentInfo } from "@/lib/agent/types";
import { BestellingDialog, type TrailStep } from "./BestellingDialog";
import { zonderBedrijfsvorm } from "@/lib/adres";
import { normaliseerStatus } from "@/lib/zendingsstatus";
import { geplandeIncassodatum, recenteIncassos, type VerwijderdeMail } from "@/lib/agent/incasso";
import { GskinMailDocument, useGskinDocumentvel } from "./GskinDocumentvel";

/**
 * "Bestellingen": pakketten, aankopen en betaalbevestigingen. Stond in het
 * oude ontwerp in de zijbalk; nu een eigen module zodat ook de Atelier-rail
 * hem kan gebruiken.
 */
/** "PURE: Open-Minded Dating App – Compliment bundle (15 items)" → "Compliment bundle (15 items)". */
function kortProduct(tekst: string): string {
  const metStreep = /^(.*?)\s*(?:–|—| - )\s*(.+)$/.exec(tekst);
  if (metStreep && metStreep[2].trim().length >= 3) return metStreep[2].trim();
  const metDubbelePunt = /^[^:]{2,40}:\s*(.+)$/.exec(tekst);
  if (metDubbelePunt) return metDubbelePunt[1].trim();
  return tekst;
}

function handmatigeFactuurBetaling(item: MailAssessment): boolean {
  return Boolean(item.invoice && (item.paidAt || item.handledByUser));
}

function item_archivedToday(supplier: string, items: MailAssessment[], startOfToday: Date): boolean {
  return items.some(
    (item) =>
      item.archivedAt &&
      Date.parse(item.archivedAt) >= startOfToday.getTime() &&
      (item.shipment?.supplier ?? item.from ?? "").toLowerCase().includes(supplier.toLowerCase()),
  );
}

export function ShipmentsPanel({
  items,
  verwijderd = [],
  leegVerbergen = false,
  openVanuitZijbalk,
}: {
  items: MailAssessment[];
  verwijderd?: VerwijderdeMail[];
  leegVerbergen?: boolean;
  /** De zijbalk intrekken voordat de sheet opengaat (zoals bij afspraken). */
  openVanuitZijbalk?: (actie: () => void) => void;
}) {
  const open = openVanuitZijbalk ?? ((actie: () => void) => actie());
  const documentvel = useGskinDocumentvel();
  const openIncasso = (event: MouseEvent<HTMLButtonElement>, rij: MailAssessment) => {
    if (!documentvel) return;
    const mail = items.find(item => item.conversationId === rij.conversationId) ?? rij;
    documentvel.open(event, {
      sleutel: `incasso:${rij.conversationId}`,
      titel: mail.invoice?.supplier || mail.from || "Incasso",
      inhoud: <GskinMailDocument item={mail} />,
    });
  };
  const openBetaling = (event: MouseEvent<HTMLButtonElement>, item: MailAssessment, titel: string) => {
    if (!documentvel) return;
    documentvel.open(event, {
      sleutel: `betaling:${item.conversationId}`,
      titel: titel || item.from || "Betaling",
      inhoud: <GskinMailDocument item={item} />,
    });
  };
  const byKey = new Map<string, { shipment: ShipmentInfo; receivedAt: string; key: string }>();
  // Every order update carries one status; together they form the trail.
  const trails = new Map<string, TrailStep[]>();
  for (const item of items) {
    if (!item.shipment) continue;
    // One trail per order: the agent's order key already spans carrier mails.
    const key =
      item.shipment.orderKey ||
      `${item.shipment.supplier.toLowerCase()}::${item.shipment.orderNumber.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing || Date.parse(item.receivedAt) > Date.parse(existing.receivedAt)) {
      byKey.set(key, { shipment: item.shipment, receivedAt: item.receivedAt, key });
    }
    const steps = trails.get(key) ?? [];
    steps.push({
      at: item.receivedAt,
      status: normaliseerStatus(item.shipment.status),
      detail: item.shipment.location ?? item.shipment.carrier ?? undefined,
    });
    trails.set(key, steps);
  }
  for (const steps of trails.values()) {
    steps.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }
  // A delivered order is relevant until 05:00 the next morning; then the
  // dashboard day rolls over and it drops out of the panel.
  const startOfToday = startOfLogicalDay();

  // Payment confirmations sit in the same panel, grouped per supplier so a
  // second receipt shows as "Leverancier (2)".
  const payments = new Map<
    string,
    {
      supplier: string;
      count: number;
      receivedAt: string;
      amount?: number;
      reference?: string;
      product?: string;
      orderNumber?: string;
      item: MailAssessment;
    }
  >();
  // Betaalbevestigingen blijven een dag extra staan: een betaling die 's nachts
  // vóór 05:00 binnenkomt hoort bij de dag ervoor en zou anders meteen uit het
  // paneel vallen.
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  for (const item of items) {
    if (!item.payment) continue;
    if (handmatigeFactuurBetaling(item)) continue;
    if (Date.parse(item.receivedAt) < startOfPaymentWindow) continue;
    const key = item.payment.supplier.toLowerCase();
    const existing = payments.get(key);
    if (existing) {
      // Het bedrag telt op: meerdere betalingen aan dezelfde leverancier.
      existing.count += 1;
      existing.amount = Number(existing.amount ?? 0) + Number(item.payment.amount ?? 0);
      if (Date.parse(item.receivedAt) > Date.parse(existing.receivedAt)) {
        existing.receivedAt = item.receivedAt;
        existing.reference = item.payment.reference ?? existing.reference;
        existing.product = item.purchase?.product ?? existing.product;
        existing.orderNumber = item.purchase?.orderNumber ?? existing.orderNumber;
        existing.item = item;
      }
    } else {
      payments.set(key, {
        supplier: item.payment.supplier,
        count: 1,
        receivedAt: item.receivedAt,
        amount: Number(item.payment.amount ?? 0),
        reference: item.payment.reference,
        product: item.purchase?.product,
        orderNumber: item.purchase?.orderNumber,
        item,
      });
    }
  }
  // Iets dat gekocht is (licentie, abonnement, trial) hoort bij Bestellingen,
  // ook als er geen pakket bij komt kijken.
  // Eén regel per aankoop, niet per bevestiging: een payment provider stuurt
  // vaak meerdere ontvangstbewijzen voor hetzelfde bedrag. Dezelfde
  // transactiereferentie, of hetzelfde bedrag bij dezelfde winkel, is dezelfde
  // aankoop; het aantal komt achter de regel te staan.
  const purchaseGroups = new Map<
    string,
    { item: (typeof items)[number]; count: number; amount: number; receivedAt: string }
  >();
  for (const item of items) {
    // Een betaalbevestiging staat al bij "Betaald"; hier zou hij dubbel tellen.
    if (item.payment) continue;
    if (handmatigeFactuurBetaling(item)) continue;
    // Bestellingen horen bij de dag: ze verdwijnen pas bij de wissel om 05:00,
    // niet zodra de mail gearchiveerd wordt.
    if (Date.parse(item.receivedAt) < startOfToday.getTime()) continue;
    const p = item.purchase;
    if (!p) continue;
    const bedrag = Number(p.amount ?? 0);
    // Een gratis trial kost niets; dat mag hem niet uit de lijst halen.
    // Dezelfde aankoop herken je aan de transactiereferentie, anders aan
    // hetzelfde bedrag (of dezelfde einddatum) bij dezelfde winkel.
    const shop = (p.shop ?? item.from ?? "").toLowerCase().trim();
    const key = p.orderNumber
      ? `ref:${shop}:${p.orderNumber.toLowerCase()}`
      : `amt:${shop}:${bedrag > 0 ? bedrag : (p.endsAt ?? "geen")}`;
    const group = purchaseGroups.get(key);
    if (!group) {
      purchaseGroups.set(key, { item, count: 1, amount: bedrag, receivedAt: item.receivedAt });
    } else {
      group.count += 1;
      group.amount += bedrag;
      if (Date.parse(item.receivedAt) > Date.parse(group.receivedAt)) {
        group.item = item;
        group.receivedAt = item.receivedAt;
      }
    }
  }
  const purchaseEntries = [...purchaseGroups.values()]
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .slice(0, 6);

  const paymentEntries = [...payments.values()].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));

  // Automatische incasso's: gepland, niet te betalen, maar wel zichtbaar.
  const incassoRijen = recenteIncassos(items, verwijderd, new Date());

  // Alles wat nog niet bezorgd is blijft staan tot de bezorging binnenkomt:
  // een orderbevestiging mag niet na één dag verdwijnen omdat de volgende
  // statusmail nog moet komen. Alleen "Geleverd" valt terug op de dag zelf.
  const AFGELEVERD = new Set(["Afgeleverd"]);
  const shipments = [...byKey.values()]
    .filter((entry) => {
      const vandaag = Date.parse(entry.receivedAt) >= startOfToday.getTime();
      if (vandaag) return true;
      const archivedToday = item_archivedToday(entry.shipment.supplier, items, startOfToday);
      if (archivedToday) return true;
      // Nog niet bezorgd: blijft zichtbaar, ook zonder nieuwe statusmail.
      return !AFGELEVERD.has(normaliseerStatus(entry.shipment.status));
    })
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));

  const [openBestelling, setOpenBestelling] = useState<{
    titel: string;
    ondertitel?: string;
    stappen: TrailStep[];
  } | null>(null);

  // Dezelfde stipkleuren als op de kaarten, zodat de zijbalk één taal spreekt.
  const statusColor = (status: string) => {
    const s = normaliseerStatus(status);
    return s === "Afgeleverd"
      ? "var(--dot-green)"
      : s === "Onderweg"
        ? "var(--dot-blue)"
        : s === "Verzonden" || s === "Opgehaald"
          ? "var(--dot-orange)"
          : "var(--muted)";
  };

  const formatDate = (iso: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return iso;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString("nl-NL", {
      day: "numeric",
      month: "short",
    });
  };

  // Alle "Betaald"-regels (aankopen én betaalbevestigingen) onder één kop.
  type BetaaldRij = {
    key: string;
    naam: string;
    bedrag: number;
    product?: string;
    ref?: string;
    item: MailAssessment;
  };
  const aankoopLabel = (p: NonNullable<(typeof purchaseEntries)[number]["item"]["purchase"]>) =>
    p.status === "trial"
      ? `Proefperiode${p.endsAt ? ` t/m ${formatDate(p.endsAt)}` : ""}`
      : p.status === "paid" || p.status === "unknown"
        ? "Betaald"
        : p.status === "renewed"
          ? "Verlengd"
          : p.status === "refunded"
            ? "Terugbetaald"
            : p.status === "cancelled"
              ? "Opgezegd"
              : "Betaald";
  const betaaldRijen: BetaaldRij[] = [];
  for (const entry of purchaseEntries) {
    const item = entry.item;
    const p = item.purchase ?? { status: "unknown" as const };
    const label = aankoopLabel(p);
    if (label !== "Betaald") continue;
    betaaldRijen.push({
      key: `aankoop-${item.conversationId}`,
      naam: zonderBedrijfsvorm(p.shop || item.from || ""),
      bedrag: entry.amount,
      product: p.product,
      item,
    });
  }
  for (const entry of paymentEntries) {
    betaaldRijen.push({
      key: `betaald-${entry.supplier}-${entry.receivedAt}`,
      naam: zonderBedrijfsvorm(entry.supplier),
      bedrag: Number(entry.amount ?? 0),
      product: entry.product,
      ref: entry.reference
        ? `Factuurref. ${entry.reference}`
        : entry.orderNumber
          ? `Transactieref. ${entry.orderNumber}`
          : undefined,
      item: entry.item,
    });
  }

  const leeg = shipments.length === 0 && paymentEntries.length === 0 && purchaseEntries.length === 0 && incassoRijen.length === 0;
  if (leegVerbergen && leeg) return null;

  return (
    <section className="mt-6">
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">Up to <span className="atelier-update-woord">date.</span></h2>
      {shipments.length === 0 && paymentEntries.length === 0 && purchaseEntries.length === 0 && incassoRijen.length === 0 ? (
        <p className="mt-4 text-[14px] text-[var(--muted)]">Bestel maar</p>
      ) : (
      <ul className="bestellingen-lijst mt-4 space-y-4">
        {betaaldRijen.map((rij) => (
          <li key={rij.key} className="bestellingen-betaald-rij">
            <button
              type="button"
              onClick={(event) => openBetaling(event, rij.item, rij.naam)} aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined}
              className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
            >
              <span className="bestelling-dot shrink-0 rounded-full">
                <svg className="bestelling-dot-vink" viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d="M2.6 6.2 5 8.6l4.4-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <div className="atelier-betaald-inhoud min-w-0 flex-1">
                {/* Zelfde opbouw als een bestelling: status naast het
                    bolletje, de leverancier eronder. */}
                <p className="bestelling-status text-[13px] font-semibold text-[var(--ink)]">Betaald</p>
                <div className="bestelling-supplier-rij mt-1 flex items-baseline justify-between gap-3">
                  <p className="bestelling-supplier truncate text-[13px] text-[var(--ink)]">{rij.naam}</p>
                </div>
                {/* Bedrag hoort op de subjectregel. */}
                <div className="mt-0 flex items-baseline justify-between gap-3">
                  <p className="atelier-bestelling-omschrijving truncate">
                    {rij.product ? kortProduct(rij.product) : rij.ref ?? ""}
                  </p>
                  {rij.bedrag > 0 ? (
                    <p className="atelier-bestelling-bedrag shrink-0 text-[12px] text-[var(--muted)]">
                      € {rij.bedrag.toFixed(2).replace(".", ",")}
                    </p>
                  ) : null}
                </div>
              </div>
            </button>
          </li>
        ))}
        {incassoRijen.map((item) => {
          const supplier = zonderBedrijfsvorm(item.invoice?.supplier || item.from || "") || "Leverancier";
          const nummer = item.invoice?.invoiceNumber;
          const datum = geplandeIncassodatum(item);
          return (
            <li key={`incasso-${item.conversationId}`} className="bestellingen-incasso-rij">
              <button
                type="button"
                onClick={(event) => openIncasso(event, item)} aria-haspopup={documentvel?"dialog":undefined} data-gskin-document-list-bron={documentvel?"":undefined}
                className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
              >
                <span className="bestelling-dot shrink-0 rounded-full" />
                <div className="atelier-betaald-inhoud min-w-0 flex-1">
                  <p className="bestelling-status text-[13px] font-semibold text-[var(--ink)]">Incasso gepland</p>
                  <div className="bestelling-supplier-rij mt-1 flex items-baseline justify-between gap-3">
                    <p className="bestelling-supplier truncate text-[13px] text-[var(--ink)]">{supplier}</p>
                    {datum && <p className="atelier-bestelling-bedrag shrink-0 text-[12px] text-[var(--muted)]">{formatDate(datum)}</p>}
                  </div>
                  {nummer && <p className="bestelling-order min-w-0 truncate text-[12px] text-[var(--muted)]">Factuur {nummer}</p>}
                </div>
              </button>
            </li>
          );
        })}
        {shipments.map((entry, index) => {
          const s = entry.shipment;
          const afgeleverd = normaliseerStatus(s.status) === "Afgeleverd";
          return (
            <li key={`${s.supplier}-${s.orderNumber}-${index}`}>
              <button
                type="button"
                onClick={() =>
                  open(() =>
                    setOpenBestelling({
                      titel: zonderBedrijfsvorm(s.supplier),
                      ondertitel: s.orderNumber ? `Order ${s.orderNumber}` : undefined,
                      stappen: trails.get(entry.key) ?? [],
                    }),
                  )
                }
                className="focus-ring flex w-full items-start gap-3 rounded-xl text-left"
              >
              <span className="bestelling-dot shrink-0 rounded-full">
                {afgeleverd ? (
                  <svg className="bestelling-dot-vink" viewBox="0 0 12 12" aria-hidden="true">
                    <path
                      d="M2.6 6.2 5 8.6l4.4-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : null}
              </span>
              <div className="min-w-0 flex-1">
                <p className="bestelling-status text-[13px] font-semibold text-[var(--ink)]">
                  {normaliseerStatus(s.status)}
                </p>
                {s.location ? <p className="mt-0.5 text-[12px] text-[var(--blue)]">{s.location}</p> : null}
                <div className="bestelling-supplier-rij mt-1 flex items-baseline justify-between gap-3">
                  <p className="bestelling-supplier truncate text-[13px] text-[var(--ink)]">{zonderBedrijfsvorm(s.supplier)}</p>
                </div>
                {s.orderNumber ? <p className="bestelling-order truncate text-[12px] text-[var(--muted)]">Order {s.orderNumber}</p> : null}
              </div>
              </button>
            </li>
          );
        })}
        {purchaseEntries
          .filter((entry) => aankoopLabel(entry.item.purchase ?? { status: "unknown" as const }) !== "Betaald")
          .map((entry) => {
          const item = entry.item;
          const p = item.purchase ?? { status: "unknown" as const };
          const label =
            p.status === "trial"
              ? `Proefperiode${p.endsAt ? ` t/m ${formatDate(p.endsAt)}` : ""}`
              : p.status === "paid" || p.status === "unknown"
                ? "Betaald"
                : p.status === "renewed"
                  ? "Verlengd"
                  : p.status === "refunded"
                    ? "Terugbetaald"
                    : p.status === "cancelled"
                      ? "Opgezegd"
                      : "Betaald";
          return (
            <li key={`aankoop-${item.conversationId}`}>
              <button
                type="button"
                onClick={() =>
                  open(() =>
                    setOpenBestelling({
                      titel: p.shop ?? item.from,
                      ondertitel: p.product && p.product !== p.shop ? p.product : undefined,
                      stappen: [{ at: item.receivedAt, status: label, detail: entry.amount > 0 ? `€ ${entry.amount.toFixed(2).replace(".", ",")}` : undefined }],
                    }),
                  )
                }
                className="focus-ring flex w-full items-start rounded-xl text-left"
              >
              <div className="atelier-betaald-inhoud min-w-0 flex-1">
                {/* Zelfde opbouw als een betaalbevestiging: status, leverancier
                    en het bedrag op één regel. */}
                <p className="atelier-betaald-titel text-[13px] font-semibold text-[var(--ink)]">
                  {label}
                  {entry.count > 1 ? <span className="font-normal text-[var(--muted)]"> · {entry.count}×</span> : null}
                </p>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="atelier-bestelling-verkoper truncate">{zonderBedrijfsvorm(p.shop || item.from || "")}</p>
                  {entry.amount > 0 ? (
                    <p className="atelier-bestelling-bedrag shrink-0 text-[12px] text-[var(--muted)]">
                      € {entry.amount.toFixed(2).replace(".", ",")}
                    </p>
                  ) : null}
                </div>
                {p.product ? (
                  <p className="atelier-bestelling-omschrijving truncate">{kortProduct(p.product)}</p>
                ) : null}
              </div>
              </button>
            </li>
          );
        })}
      </ul>
      )}
      {openBestelling ? (
        <BestellingDialog
          titel={openBestelling.titel}
          ondertitel={openBestelling.ondertitel}
          stappen={openBestelling.stappen}
          onClose={() => setOpenBestelling(null)}
        />
      ) : null}
    </section>
  );
}
