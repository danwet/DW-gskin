"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { displayToIso } from "./AppointmentDialog";
import { dagLabel } from "@/lib/tasks/day";
import { DatumKalender } from "./DatumKalender";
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
}: {
  task?: Task | null;
  onClose: () => void;
  onSaved: (task: Task) => void;
  defaultListName?: string;
  embedded?: boolean;
  actief?: boolean;
  onPickerOpenChange?: (open: boolean) => void;
}) {
  const editing = Boolean(task);
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [dateText, setDateText] = useState(() => (task?.dueDate ? isoToDisplay(task.dueDate) : ""));
  const [timeText, setTimeText] = useState(task?.dueTime ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titelRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (actief) titelRef.current?.focus();
  }, [actief]);

  const datum = dateText.trim() ? displayToIso(dateText) : null;
  const tijd = timeText.trim() ? normalizeTime(timeText) : null;

  const hint = datum && tijd ? `${dagLabel(datum)} om ${tijd} in je dagplanning` : "";

  const save = async () => {
    if (busy) return;
    if (!title.trim()) return setError("Geef de taak een titel.");
    if (dateText.trim() && !datum) return setError("Vul de datum in als dd / mm / jjjj.");
    if (timeText.trim() && !tijd) return setError("Vul een tijd in als 14:00.");
    if (tijd && !datum) return setError("Kies eerst een datum voor het tijdstip.");
    setBusy(true);
    setError(null);
    const payload = {
      title: title.trim(),
      notes,
      dueDate: datum,
      dueTime: tijd,
    };
    try {
      const response = await fetch("/api/tasks", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { ...payload, id: task?.id } : { ...payload, listName: defaultListName }),
      });
      const data = (await response.json().catch(() => null)) as { task?: Task; error?: string } | null;
      if (!response.ok || !data?.task) return setError(data?.error ?? "Opslaan mislukt.");
      onSaved(data.task);
      onClose();
    } catch {
      setError("Opslaan mislukt: geen verbinding.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!task || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/tasks?id=${encodeURIComponent(task.id)}`, { method: "DELETE" });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        return setError(data?.error ?? "Verwijderen mislukt.");
      }
      onClose();
    } catch {
      setError("Verwijderen mislukt: geen verbinding.");
    } finally {
      setBusy(false);
    }
  };

  const voet = (
        <div className="flex w-full flex-col items-center gap-2">
          {error ? <p className="t-meta text-center text-[var(--danger)]">{error}</p> : null}
          <div className="mx-auto flex w-full max-w-[340px] items-stretch justify-center gap-2">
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
              {busy ? "Bezig…" : "To-do opslaan"}
            </button>
          </div>
        </div>
  );
  const velden = (
      <div className="flex flex-col gap-3">
        <div>
          <label className={labelClass} htmlFor="taak-titel">Titel</label>
          <input
            id="taak-titel"
            ref={titelRef}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Mam bellen"
            className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="taak-notities">Notities</label>
          <textarea
            id="taak-notities"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            className="veld-underline mt-1 px-0 py-2 text-[15px] text-ink"
          />
        </div>

        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <label className={labelClass}>Gepland op</label>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <DatumKalender
                  waarde={datum ?? ""}
                  onChange={(iso) => setDateText(isoToDisplay(iso))}
                  label="Gepland op"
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
            <label className={labelClass} htmlFor="taak-tijd">Tijdstip</label>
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
                setTimeText(addMinutes(current, event.key === "ArrowUp" ? -15 : 15));
              }}
              onBlur={() => {
                const normalized = normalizeTime(timeText);
                if (normalized) setTimeText(normalized);
              }}
              className="veld-underline mt-1 h-9 px-0 py-0 text-[15px] text-ink"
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
