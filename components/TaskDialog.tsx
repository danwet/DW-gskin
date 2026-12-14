"use client";

import { GroeiendTekstveld } from "@/components/kit/groeiend-tekstveld";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { displayToIso } from "./AppointmentDialog";
import { dagLabel, dashboardDate } from "@/lib/tasks/day";
import { DatumKalender } from "./DatumKalender";
import { useModalSluitAnimatie } from "./kit/modal";
import type { Task } from "@/lib/tasks/types";

const labelClass = "text-[11px] font-medium tracking-[0.12em] text-[var(--muted)] uppercase";

function isoToDisplay(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]} / ${match[2]} / ${match[1]}` : "";
}

/** "14", "14:00", "1400" → "14:00"; anders null. Leeg blijft leeg. */
function normalizeTime(text: string): string | null {
  const match = /^(\d{1,2})[:.\s]?(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const uren = Number(match[1]);
  const minuten = Number(match[2]);
  if (uren > 23 || minuten > 59) return null;
  return `${String(uren).padStart(2, "0")}:${String(minuten).padStart(2, "0")}`;
}

/**
 * Taakformulier voor een nieuwe of bestaande to-do. Alleen een titel is
 * verplicht; datum en tijd zijn optioneel en los te wissen.
 */
export function TaskDialog({
  task,
  onClose,
  onSaved,
  defaultListName = "Mijn taken",
  embedded = false,
  actief = true,
  onPickerOpenChange,
  onDeleteTask,
  onTaskError,
}: {
  task?: Task | null;
  onClose: () => void;
  onSaved: (task: Task) => void;
  defaultListName?: string;
  embedded?: boolean;
  actief?: boolean;
  onPickerOpenChange?: (open: boolean) => void;
  onDeleteTask?: (id: string) => void;
  onTaskError?: (message: string) => void;
}) {
  const editing = Boolean(task);
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [dateText, setDateText] = useState(() => (task?.dueDate ? isoToDisplay(task.dueDate) : ""));
  const [timeText, setTimeText] = useState(task?.dueTime ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titelRef = useRef<HTMLInputElement | null>(null);
  // Sluit via de sheet-animatie als we binnen een modal zitten.
  const sluitAnimatie = useModalSluitAnimatie();
  const afsluiten = () => (sluitAnimatie ? sluitAnimatie() : onClose());

  useEffect(() => {
    if (actief) titelRef.current?.focus({ preventScroll: true });
  }, [actief]);

  const datum = dateText.trim() ? displayToIso(dateText) : null;
  const tijd = timeText.trim() ? normalizeTime(timeText) : null;

  const hint = datum && tijd ? `${dagLabel(datum)} om ${tijd} in je dagplanning` : "";

  const save = () => {
    if (!title.trim()) return setError("Geef de taak een titel.");
    if (dateText.trim() && !datum) return setError("Vul de datum in als dd / mm / jjjj.");
    if (datum && datum < dashboardDate()) return setError("Kies een datum van vandaag of later.");
    if (timeText.trim() && !tijd) return setError("Vul een tijd in als 14:00.");
    if (tijd && !datum) return setError("Kies eerst een datum voor het tijdstip.");
    setError(null);

    const nu = new Date().toISOString();
    const schoon = { title: title.trim(), notes, dueDate: datum, dueTime: tijd };

    if (editing && task) {
      // Optimistisch bijwerken; de server (en Google) volgt op de achtergrond.
      const optimistisch: Task = { ...task, ...schoon, updatedAt: nu };
      onSaved(optimistisch);
      afsluiten();
      void (async () => {
        try {
          const response = await fetch("/api/tasks", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...schoon, id: task.id }),
          });
          const data = (await response.json().catch(() => null)) as { task?: Task; error?: string } | null;
          if (!response.ok || !data?.task) throw new Error(data?.error ?? "Opslaan mislukt.");
          onSaved(data.task);
        } catch {
          onSaved(task);
          onTaskError?.("Wijzigen mislukte; de taak is teruggezet.");
        }
      })();
      return;
    }

    const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`;
    const optimistisch: Task = {
      id,
      title: schoon.title,
      notes,
      listId: "",
      listName: defaultListName,
      dueDate: datum,
      dueTime: tijd,
      timeZone: "Europe/Amsterdam",
      completed: false,
      completedAt: null,
      provider: "local",
      externalId: null,
      externalListId: null,
      createdAt: nu,
      updatedAt: nu,
      sortOrder: null,
    };
    onSaved(optimistisch);
    afsluiten();
    void (async () => {
      try {
        const response = await fetch("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...schoon, id, listName: defaultListName }),
        });
        const data = (await response.json().catch(() => null)) as { task?: Task; error?: string } | null;
        if (!response.ok || !data?.task) throw new Error(data?.error ?? "Opslaan mislukt.");
        if (data.task.id !== id) onDeleteTask?.(id);
        onSaved(data.task);
      } catch {
        onDeleteTask?.(id);
        onTaskError?.("Taak opslaan mislukte; probeer het opnieuw.");
      }
    })();
  };

  const remove = () => {
    if (!task) return;
    const origineel = task;
    onDeleteTask?.(origineel.id);
    afsluiten();
    void (async () => {
      try {
        const response = await fetch(`/api/tasks?id=${encodeURIComponent(origineel.id)}`, { method: "DELETE" });
        if (!response.ok) {
          const data = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error ?? "Verwijderen mislukt.");
        }
      } catch {
        onSaved(origineel);
        onTaskError?.("Verwijderen mislukte; de taak is teruggezet.");
      }
    })();
  };

  const voet = (
        <div className="flex w-full flex-col items-center gap-2">
          {error ? <p className="t-meta text-center text-[var(--danger)]">{error}</p> : null}
          <div className="mx-auto mt-5 flex w-full max-w-[340px] items-stretch justify-center gap-2">
            {editing ? (
              <button
                type="button"
                onClick={() => void remove()}
                disabled={busy}
                className="btn-secondary focus-ring shrink-0 rounded-full px-4 py-3 text-[13px] leading-none whitespace-nowrap text-[var(--danger)] disabled:opacity-60"
              >
                Verwijderen
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className="btn-primary focus-ring shrink-0 rounded-full px-8 py-3 text-[14px] leading-none disabled:opacity-60"
            >
              {busy ? "Bezig…" : "Opslaan"}
            </button>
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
        <div>
          <label className={labelClass} htmlFor="taak-titel">Titel</label>
          <input
            id="taak-titel"
            ref={titelRef}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Wat moet je doen?"
            className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="taak-notities">Notities</label>
          <GroeiendTekstveld
            id="taak-notities"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            className="veld-underline mt-1 px-0 py-2 text-[15px] text-ink"
          />
        </div>

        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <label className={labelClass + " flex h-[18px] items-center"}>Datum</label>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <DatumKalender
                  waarde={datum ?? ""}
                  onChange={(iso) => setDateText(isoToDisplay(iso))}
                  label="Datum"
                  nietInHetVerleden
                  onOpenChange={onPickerOpenChange}
                />
              </div>
              {datum ? (
                <button type="button" onClick={() => setDateText("")} className="shrink-0 rounded-full px-2 py-1 text-[12px] text-ink-muted">
                  Wissen
                </button>
              ) : null}
            </div>
          </div>
          <div className="w-24 shrink-0">
            <label className={labelClass + " flex h-[18px] items-center justify-center"} htmlFor="taak-tijd">Tijd</label>
            <span aria-hidden className="relative block">
              <Chevron className="absolute top-[5px] left-1/2 -translate-x-1/2 text-ink-faint" />
            </span>
            <input
              id="taak-tijd"
              type="text"
              inputMode="numeric"
              placeholder="14:00"
              value={timeText}
              onChange={(event) => setTimeText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const current = normalizeTime(timeText) ?? "12:00";
                setTimeText(addMinutes(current, event.key === "ArrowUp" ? 15 : -15));
              }}
              onBlur={() => {
                const normalized = normalizeTime(timeText);
                if (normalized) setTimeText(normalized);
              }}
              className="veld-underline mt-1 h-9 px-0 py-0 text-center text-[15px] text-ink"
            />
            <span aria-hidden className="relative block">
              <Chevron className="absolute -bottom-[7px] left-1/2 -translate-x-1/2 rotate-180 text-ink-faint" />
            </span>
          </div>
        </div>

        {hint ? <p className="t-meta text-center text-ink-muted">{hint}</p> : null}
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
      title={editing ? "To-do" : "Nieuwe to-do"}
      opInhoud
      voet={voet}
    >
      {velden}
    </Modal>
  );
}

/** Telt minuten bij een HH:MM-tijd op, met wraparound over middernacht. */
function addMinutes(time: string, minutes: number): string {
  const [uren, mins] = time.split(":").map(Number);
  const totaal = (uren * 60 + mins + minutes + 24 * 60) % (24 * 60);
  return `${String(Math.floor(totaal / 60)).padStart(2, "0")}:${String(totaal % 60).padStart(2, "0")}`;
}

/** Piepklein pijltje boven en onder het tijdveld. */
function Chevron({ className }: { className?: string }) {
  return (
    <svg width="9" height="4" viewBox="0 0 9 4" fill="none" aria-hidden className={`pointer-events-none ${className ?? ""}`}>
      <path d="M0.5 3.5L4.5 0.5L8.5 3.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
