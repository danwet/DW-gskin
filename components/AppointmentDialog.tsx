"use client";

import { GroeiendTekstveld } from "@/components/kit/groeiend-tekstveld";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { PlaceField } from "@/components/PlaceField";
import { zonderLand } from "@/lib/adres";
import { DatumKalender } from "./DatumKalender";
import { useModalSluitAnimatie } from "./kit/modal";
import type { CalendarEvent } from "@/lib/types";

type CalendarChoice = { id: string; name: string; primary: boolean };

// Alleen een lijn onder het veld; de cursor maakt zichtbaar waar je typt.
const fieldClass =
  "mt-1 w-full rounded-none border-0 border-b border-hairline bg-transparent px-0 py-2 text-[15px] text-ink caret-[var(--blue)] outline-none transition-colors focus:border-[var(--blue)]!";
const labelClass = "text-[11px] font-medium tracking-[0.12em] text-[var(--muted)] uppercase";

function timeOf(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function dateOf(iso?: string): string {
  if (!iso) return new Date().toLocaleDateString("sv-SE");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return new Date().toLocaleDateString("sv-SE");
  return date.toLocaleDateString("sv-SE");
}

/** ISO (YYYY-MM-DD) naar wat de gebruiker ziet: dd / mm / yyyy. */
function isoToDisplay(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return "";
  return `${match[3]} / ${match[2]} / ${match[1]}`;
}

/**
 * Wat de gebruiker typt terug naar ISO, of null als het geen datum is.
 * Zowel "06/12/2026" als "6-12-2026", "6 12 26" en "6/12/2026" worden geaccepteerd:
 * een voorloopnul hoeft niet, en een jaartal van twee cijfers telt als 20xx.
 */
export function displayToIso(text: string): string | null {
  const metScheiding = /^(\d{1,2})\s*[-/.\s]\s*(\d{1,2})\s*[-/.\s]\s*(\d{2,4})$/.exec(text.trim());
  let day: number;
  let month: number;
  let year: number;
  if (metScheiding) {
    day = Number(metScheiding[1]);
    month = Number(metScheiding[2]);
    year = Number(metScheiding[3]);
  } else {
    // Zonder scheidingstekens blijft de oude vorm werken: 06122026.
    const digits = text.replace(/\D/g, "");
    if (digits.length !== 8) return null;
    day = Number(digits.slice(0, 2));
    month = Number(digits.slice(2, 4));
    year = Number(digits.slice(4));
  }
  if (year < 100) year += 2000;
  if (year < 1900 || year > 2200) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day, 12);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
  const iso = (value: number, length = 2) => String(value).padStart(length, "0");
  return `${iso(year, 4)}-${iso(month)}-${iso(day)}`;
}

/** Schuift een ISO-datum een aantal dagen op of terug. */
function shiftIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day + days, 12).toLocaleDateString("sv-SE");
}

/** "14", "14:00", "1400" en "14.00" worden allemaal 14:00; anders null. */
function normalizeTime(text: string): string | null {
  const match = /^(\d{1,2})[:.\s]?(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Telt minuten bij een HH:MM-tijd op, met wraparound over middernacht. */
function addMinutes(time: string, minutes: number): string {
  const [hours, mins] = time.split(":").map(Number);
  const total = (hours * 60 + mins + minutes + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Create or change one appointment. The same dialog serves "new" and "edit", so
 * the fields never drift apart.
 */
export function AppointmentDialog({
  event,
  onClose,
  onSaved,
  embedded = false,
  onPickerOpenChange,
  actief = true,
}: {
  event?: CalendarEvent | null;
  onClose: () => void;
  onSaved: () => void;
  embedded?: boolean;
  onPickerOpenChange?: (open: boolean) => void;
  actief?: boolean;
}) {
  const editing = Boolean(event);
  const [calendars, setCalendars] = useState<CalendarChoice[]>([]);
  const [calendarId, setCalendarId] = useState(event?.calendarId ?? "");
  const [title, setTitle] = useState(event?.title ?? "");
  const [date, setDate] = useState(dateOf(event?.start));
  // Het datumveld toont dd / mm / yyyy, los van de landinstelling van de browser.
  const [dateText, setDateText] = useState(() => isoToDisplay(dateOf(event?.start)));
  const [allDay, setAllDay] = useState(Boolean(event?.allDay));
  const [startTime, setStartTime] = useState(timeOf(event?.start) || "09:00");
  const [endTime, setEndTime] = useState(timeOf(event?.end) || "09:30");
  // Bestaande afspraken kunnen nog ", Nederland" in de locatie hebben staan.
  const [location, setLocation] = useState(zonderLand(event?.location ?? ""));
  const [coords, setCoords] = useState<{ lat: number; lon: number; label: string } | null>(null);
  const [description, setDescription] = useState(event?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [askScope, setAskScope] = useState(false);
  const titelRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (actief) titelRef.current?.focus({ preventScroll: true });
  }, [actief]);

  // Zoek bij de (getypte of bestaande) locatie coördinaten, zodat er een
  // kaartje verschijnt — ook als je zelf een adres intypt zonder suggestie te
  // kiezen.
  useEffect(() => {
    const adres = location.trim();
    if (adres.length < 3) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(`/api/calendar/place?q=${encodeURIComponent(adres)}`, { cache: "no-store" });
          const data = (await response.json()) as { places?: { label: string; lat: number | null; lon: number | null }[] };
          const first = data.places?.[0];
          if (alive && first && typeof first.lat === "number" && typeof first.lon === "number") {
            setCoords({ lat: first.lat, lon: first.lon, label: first.label });
          }
        } catch {
          // Zonder coördinaten blijft het gewoon een tekstveld.
        }
      })();
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [location]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch("/api/calendar/calendars", { cache: "no-store" });
        const data = (await response.json()) as { calendars?: CalendarChoice[]; error?: string };
        if (!alive) return;
        if (data.error) {
          setError(data.error);
          return;
        }
        const list = data.calendars ?? [];
        setCalendars(list);
        // The primary calendar is the sensible default for a new appointment.
        setCalendarId((current) => current || list.find((entry) => entry.primary)?.id || list[0]?.id || "");
      } catch {
        if (alive) setError("Agenda's konden niet worden opgehaald.");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const payload = () => ({
    calendarId,
    title,
    date: displayToIso(dateText) ?? date,
    startTime,
    endTime,
    allDay,
    location,
    description,
  });

  const save = async () => {
    if (busy) return;
    if (!title.trim()) return setError("Geef de afspraak een titel.");
    if (!calendarId) return setError("Kies een agenda.");
    if (!displayToIso(dateText)) return setError("Vul de datum in als dd / mm / jjjj.");
    if (!allDay && !normalizeTime(startTime)) return setError("Vul een begintijd in als 14:00.");
    if (!allDay && !normalizeTime(endTime)) return setError("Vul een eindtijd in als 14:30.");
    if (!allDay && endTime <= startTime) return setError("De eindtijd moet na de begintijd liggen.");
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/calendar/events", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { ...payload(), eventId: event?.id } : payload()),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error ?? "Opslaan mislukt.");
        return;
      }
      onSaved();
      afsluiten();
    } catch {
      setError("Opslaan mislukt: geen verbinding.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (scope: "one" | "following") => {
    if (!event?.calendarId || !event.id) return;
    setBusy(true);
    setError(null);
    try {
      const query = new URLSearchParams({
        calendarId: event.calendarId,
        eventId: event.id,
        scope,
        occurrenceStart: event.start ?? "",
      });
      const response = await fetch(`/api/calendar/events?${query.toString()}`, { method: "DELETE" });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        setError(data?.error ?? "Verwijderen mislukt.");
        return;
      }
      onSaved();
      afsluiten();
    } catch {
      setError("Verwijderen mislukt: geen verbinding.");
    } finally {
      setBusy(false);
      setAskScope(false);
    }
  };

  const readOnly = editing && event?.editable === false;
  // Sluit via de sheet-animatie als we binnen een modal zitten.
  const sluitAnimatie = useModalSluitAnimatie();
  const afsluiten = () => (sluitAnimatie ? sluitAnimatie() : onClose());

  const voet = (
        <div className="flex w-full flex-col items-center gap-2">
          {readOnly ? <p className="t-meta text-center text-ink-muted">Deze agenda is alleen-lezen.</p> : null}
          {error ? <p className="t-meta text-center text-[var(--danger)]">{error}</p> : null}
          <div className="mx-auto mt-5 flex w-full max-w-[340px] items-stretch justify-center gap-2">
            {editing && !readOnly ? (
              <button
                type="button"
                onClick={() => (event?.recurring ? setAskScope(true) : void remove("one"))}
                disabled={busy}
                className="btn-secondary focus-ring shrink-0 rounded-full px-4 py-3 text-[13px] leading-none whitespace-nowrap text-[var(--danger)] disabled:opacity-60"
              >
                Verwijderen
              </button>
            ) : null}
            {!readOnly ? (
              <button
                type="button"
                onClick={() => void save()}
                disabled={busy}
                className="btn-primary focus-ring shrink-0 rounded-full px-8 py-3 text-[14px] leading-none disabled:opacity-60"
              >
                {busy ? "Bezig…" : "Opslaan"}
              </button>
            ) : null}
          </div>
        </div>
  );
  const velden = (
      <div
        className="flex flex-col gap-3"
        // Enter in een invoerveld slaat de afspraak/taak direct op.
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          if (!(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          if (!busy) save();
        }}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <label className="text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-name">Titel</label>
            <input
              id="appointment-name"
              ref={titelRef}
              value={title}
              onChange={(entry) => setTitle(entry.target.value)}
              disabled={readOnly}
              placeholder="Wat ga je doen?"
              className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
            />
          </div>
          <div className="w-40 shrink-0">
            <label className="text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-calendar">Agenda</label>
            <select
              id="appointment-calendar"
              value={calendarId}
              onChange={(entry) => setCalendarId(entry.target.value)}
              disabled={readOnly || calendars.length === 0}
              className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
            >
              {calendars.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex h-[18px] items-center justify-between gap-3">
              <label className="text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase">Datum</label>
              <button
                type="button"
                role="checkbox"
                aria-checked={allDay}
                disabled={readOnly}
                onClick={() => setAllDay(!allDay)}
                className="focus-ring flex items-center gap-1 text-[13px] text-ink disabled:opacity-60"
              >
                <span className={"atelier-vink" + (allDay ? " is-aan" : "")} aria-hidden>
                  <span className="atelier-vink-bol">
                    {allDay ? (
                      <svg viewBox="0 0 16 16" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                      </svg>
                    ) : null}
                  </span>
                </span>
                Hele dag
              </button>
            </div>
            {readOnly ? (
              <p className="mt-1 h-9 border-b border-[var(--line)] text-[15px] leading-9 text-ink">{isoToDisplay(date)}</p>
            ) : (
              <DatumKalender
                waarde={date}
                onChange={(iso) => {
                  setDate(iso);
                  setDateText(isoToDisplay(iso));
                }}
                label="Datum"
                onOpenChange={onPickerOpenChange}
              />
            )}
          </div>
          {!allDay ? (
            <>
              <div className="w-24 shrink-0">
                <label className="flex h-[18px] items-center justify-center text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-start">Begintijd</label>
              <span aria-hidden className="relative block">
                <Chevron className="absolute top-[5px] left-1/2 -translate-x-1/2 text-ink-faint" />
              </span>
              <input
                id="appointment-start"
                type="text"
                inputMode="numeric"
                placeholder="14:00"
                onKeyDown={(event) => {
                  if (readOnly) return;
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  const current = normalizeTime(startTime);
                  if (!current) return;
                  const next = addMinutes(current, event.key === "ArrowUp" ? 15 : -15);
                  setStartTime(next);
                  const end = normalizeTime(endTime);
                  if (!end || end <= next) setEndTime(addMinutes(next, 30));
                }}
                value={startTime}
                onChange={(entry) => setStartTime(entry.target.value)}
                onBlur={() => {
                  const normalized = normalizeTime(startTime);
                  if (!normalized) return;
                  setStartTime(normalized);
                  // De eindtijd stelt de eerstvolgende dertig minuten voor.
                  const current = normalizeTime(endTime);
                  if (!current || current <= normalized) setEndTime(addMinutes(normalized, 30));
                }}
                disabled={readOnly}
                className="veld-underline mt-1 h-9 px-0 py-0 text-center text-[15px] text-ink"
              />
              <span aria-hidden className="relative block">
                <Chevron className="absolute -bottom-[7px] left-1/2 -translate-x-1/2 rotate-180 text-ink-faint" />
              </span>
            </div>
            <div className="w-24 shrink-0">
              <label className="flex h-[18px] items-center justify-center text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-end">Eindtijd</label>
              <span aria-hidden className="relative block">
                <Chevron className="absolute top-[5px] left-1/2 -translate-x-1/2 text-ink-faint" />
              </span>
              <input
                id="appointment-end"
                type="text"
                inputMode="numeric"
                placeholder="14:30"
                onKeyDown={(event) => {
                  if (readOnly) return;
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  const current = normalizeTime(endTime);
                  if (!current) return;
                  setEndTime(addMinutes(current, event.key === "ArrowUp" ? 15 : -15));
                }}
                value={endTime}
                onChange={(entry) => setEndTime(entry.target.value)}
                onBlur={() => {
                  const normalized = normalizeTime(endTime);
                  if (normalized) setEndTime(normalized);
                }}
                disabled={readOnly}
                className="veld-underline mt-1 h-9 px-0 py-0 text-center text-[15px] text-ink"
              />
              <span aria-hidden className="relative block">
                <Chevron className="absolute -bottom-[7px] left-1/2 -translate-x-1/2 rotate-180 text-ink-faint" />
              </span>
            </div>
            </>
          ) : null}
        </div>

        <div>
          <label className="text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-location">Locatie</label>
          <PlaceField
            id="appointment-location"
            value={location}
            onChange={(next) => {
              setLocation(next);
              if (!next.trim()) setCoords(null);
            }}
            onPick={(place) => {
              if (typeof place.lat === "number" && typeof place.lon === "number") {
                setCoords({ lat: place.lat, lon: place.lon, label: place.label });
              }
            }}
            disabled={readOnly}
            className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
          />
          {coords ? (
            <MapPreview lat={coords.lat} lon={coords.lon} label={coords.label} />
          ) : embedded ? (
            <div className="atelier-map-placeholder" aria-hidden />
          ) : null}
        </div>

        <div>
          <label className="text-[11px] font-medium tracking-[0.12em] text-ink-faint uppercase" htmlFor="appointment-note">Notitie</label>
          <GroeiendTekstveld id="appointment-note" value={description} onChange={(entry) => setDescription(entry.target.value)} disabled={readOnly} rows={2} className="veld-underline mt-1 px-0 py-2 text-[15px] text-ink" />
        </div>

        {askScope ? (
          <div className="rounded-2xl bg-bg p-3">
            <p className="text-[13px] font-medium text-ink">Deze afspraak herhaalt zich. Wat wil je verwijderen?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => void remove("one")} disabled={busy} className="rounded-full bg-[var(--line)] px-3 py-1.5 text-[13px] font-medium text-ink">Alleen deze</button>
              <button type="button" onClick={() => void remove("following")} disabled={busy} className="rounded-full bg-[var(--line)] px-3 py-1.5 text-[13px] font-medium text-ink">Deze en volgende</button>
              <button type="button" onClick={() => setAskScope(false)} className="rounded-full px-3 py-1.5 text-[13px] text-ink-muted">Annuleren</button>
            </div>
          </div>
        ) : null}
      </div>
  );
  if (embedded) {
    return (
      <div className="plan-form">
        <div className="plan-form-velden">{velden}</div>
        {voet}
      </div>
    );
  }
  return (
    <Modal
      open
      onOpenChange={(value) => !value && onClose()}
      title={editing ? "Afspraak" : "Nieuwe afspraak"}
      opInhoud
      voet={voet}
    >
      {velden}
    </Modal>
  );
}

/** Piepklein pijltje boven en onder het datumveld. */
function Chevron({ className }: { className?: string }) {
  return (
    <svg
      width="9"
      height="4"
      viewBox="0 0 9 4"
      fill="none"
      aria-hidden
      className={`pointer-events-none ${className ?? ""}`}
    >
      <path d="M0.5 3.5L4.5 0.5L8.5 3.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Kaartje bij het gekozen adres. Een klik opent de kaarten-app van het systeem
 * met de coördinaten erbij, zodat je kunt inzoomen en street view kunt bekijken.
 */
function MapPreview({ lat, lon, label }: { lat: number; lon: number; label: string }) {
  const span = 0.004;
  const bbox = [lon - span, lat - span / 2, lon + span, lat + span / 2].join(",");
  const source = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${lat},${lon}`;
  // Apple Kaarten opent op een Mac de app; op iOS hetzelfde, op de rest de website.
  const target = `https://maps.apple.com/?ll=${lat},${lon}&q=${encodeURIComponent(label)}`;

  return (
    <a
      href={target}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${label} in Kaarten`}
      className="focus-ring mt-2 block h-[140px] overflow-hidden rounded-2xl border border-hairline"
    >
      <iframe
        title={`Kaart van ${label}`}
        src={source}
        loading="lazy"
        className="pointer-events-none h-[140px] w-full border-0"
      />
    </a>
  );
}
