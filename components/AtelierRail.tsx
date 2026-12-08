"use client";

import { useState } from "react";
import { useApp } from "./AppProvider";
import { AppointmentDialog } from "./AppointmentDialog";
import { ShipmentsPanel } from "./ShipmentsPanel";
import { locatieLabel } from "@/lib/adres";
import { formatHourMinute } from "@/lib/greeting";
import { startOfLogicalDay } from "@/lib/day-boundary";
import type { CalendarEvent } from "@/lib/types";
import type { MailAssessment } from "@/lib/agent/types";

/**
 * De rechterkolom van het nieuwe desktop-ontwerp: agenda en "Weggewerkt" in
 * dezelfde vorm als de mockup (serif-kop, daglabels met een stip, tijd+afspraak,
 * en daaronder de tellers).
 */
export function AtelierRail({
  items,
  verwijderd = [],
  dailyChanges,
  dailyAnswered,
}: {
  items: MailAssessment[];
  verwijderd?: { at: string }[];
  dailyChanges?: { date: string; orderStatus: number; paymentStatus: number };
  dailyAnswered?: { date: string; count: number };
}) {
  const { brief, ready, calendarError, refreshCalendar } = useApp();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);

  const vandaag = [...brief.events].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  const morgen = [...(brief.tomorrowEvents ?? [])].sort(
    (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute),
  );

  const startOfToday = startOfLogicalDay();
  const isToday = (iso?: string) => Boolean(iso) && new Date(iso!).getTime() >= startOfToday.getTime();
  const today = startOfToday.toLocaleDateString("sv-SE");
  // Zelfde venster als de Bestellingen-lijst: betalingen kijken een dag extra terug.
  const startOfPaymentWindow = startOfToday.getTime() - 24 * 60 * 60 * 1000;
  const orderChanges = dailyChanges?.date === today ? dailyChanges.orderStatus : 0;
  const paymentChanges = dailyChanges?.date === today ? dailyChanges.paymentStatus : 0;

  // Dezelfde tellers als de dag-samenvatting van het oude ontwerp.
  let beantwoord = 0;
  let bestellingen = 0;
  let betaald = 0;
  let afgehandeld = 0;
  let gescand = 0;
  for (const item of items) {
    if (item.source === "scan" && isToday(item.receivedAt)) gescand += 1;
    if (item.sentAt && isToday(item.sentAt)) beantwoord += 1;
    if (item.purchase || item.payment) {
      const grens = item.payment ? startOfPaymentWindow : startOfToday.getTime();
      if (Date.parse(item.receivedAt) >= grens) bestellingen += 1;
    }
    if (item.handledByUser && isToday(item.handledAt ?? item.paidAt)) {
      const echtBetaald =
        Boolean(item.paidAt && isToday(item.paidAt)) || item.invoice?.paymentStatus === "paid_confirmed";
      if (item.invoice && echtBetaald) betaald += 1;
      else afgehandeld += 1;
    }
  }
  if (dailyAnswered?.date === today) beantwoord = Math.max(beantwoord, dailyAnswered.count);
  const verwijderdVandaag = verwijderd.filter((regel) => isToday(regel.at)).length;

  const dag = (label: string, events: CalendarEvent[]) =>
    events.length > 0 ? (
      <section className="atelier-day" key={label}>
        <h3>{label}</h3>
        {events.map((event) => (
          <button key={event.id} type="button" className="atelier-event" onClick={() => setEditing(event)}>
            <time>{event.allDay ? "Hele dag" : formatHourMinute(event.hour, event.minute)}</time>
            <span className="atelier-event-tekst">
              <b>{event.title}</b>
              {locatieLabel(event.location) ? (
                <small>{locatieLabel(event.location)}</small>
              ) : null}
            </span>
          </button>
        ))}
      </section>
    ) : null;

  return (
    <section className="atelier-rail" aria-label="Agenda en weggewerkt">
      <div className="atelier-between">
        <h2>Op de <span className="atelier-agenda-woord">agenda</span></h2>
        <button
          type="button"
          className="atelier-round"
          onClick={() => setCreating(true)}
          aria-label="Afspraak toevoegen"
          title="Afspraak toevoegen"
        >
          +
        </button>
      </div>
      {!ready ? (
        <p className="atelier-rail-leeg">Agenda wordt geladen…</p>
      ) : calendarError ? (
        <p className="atelier-rail-leeg">{calendarError}</p>
      ) : vandaag.length === 0 && morgen.length === 0 ? (
        <p className="atelier-rail-leeg">Lekker niks</p>
      ) : (
        <div className="atelier-events">
          {dag("Vandaag", vandaag)}
          {dag("Morgen", morgen)}
        </div>
      )}
      {/* Bestellingen: stond in het oude ontwerp in de zijbalk; hier dezelfde
          sectie tussen agenda en "Weggewerkt". */}
      <ShipmentsPanel items={items} leegVerbergen />
      <h2>Weg<span className="atelier-gewerkt-woord">gewerkt</span></h2>
      {/* Dezelfde tellers als de dag-samenvatting van het oude ontwerp; elke
          regel alleen bij > 0. */}
      {beantwoord > 0 ? (
        <p>
          <b>{beantwoord}</b> {beantwoord === 1 ? "bericht beantwoord" : "berichten beantwoord"}
        </p>
      ) : null}
      {bestellingen > 0 ? (
        <p>
          <b>{bestellingen}</b> {bestellingen === 1 ? "bestelling verwerkt" : "bestellingen verwerkt"}
        </p>
      ) : null}
      {betaald > 0 ? (
        <p>
          <b>{betaald}</b> {betaald === 1 ? "factuur betaald" : "facturen betaald"}
        </p>
      ) : null}
      {afgehandeld > 0 ? (
        <p>
          <b>{afgehandeld}</b> {afgehandeld === 1 ? "bericht afgehandeld" : "berichten afgehandeld"}
        </p>
      ) : null}
      {verwijderdVandaag > 0 ? (
        <p>
          <b>{verwijderdVandaag}</b> {verwijderdVandaag === 1 ? "bericht verwijderd" : "berichten verwijderd"}
        </p>
      ) : null}
      {orderChanges > 0 ? (
        <p>
          <b>{orderChanges}</b> orderstatus bijgewerkt
        </p>
      ) : null}
      {paymentChanges > 0 ? (
        <p>
          <b>{paymentChanges}</b> betaalstatus bijgewerkt
        </p>
      ) : null}
      {gescand > 0 ? (
        <p>
          <b>{gescand}</b> {gescand === 1 ? "factuur gescand" : "facturen gescand"}
        </p>
      ) : null}
      {/* Niets verwerkt vandaag: één rustige regel in plaats van een lege lijst. */}
      {beantwoord +
        bestellingen +
        betaald +
        afgehandeld +
        verwijderdVandaag +
        orderChanges +
        paymentChanges +
        gescand ===
      0 ? (
        <p>Nog niks gedaan vandaag</p>
      ) : null}

      {creating ? (
        <AppointmentDialog onClose={() => setCreating(false)} onSaved={() => void refreshCalendar()} />
      ) : null}
      {editing ? (
        <AppointmentDialog
          event={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void refreshCalendar()}
        />
      ) : null}
    </section>
  );
}
