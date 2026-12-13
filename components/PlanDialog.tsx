"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit/modal";
import { AppointmentDialog } from "./AppointmentDialog";
import { TaskDialog } from "./TaskDialog";
import type { CalendarEvent } from "@/lib/types";
import type { Task } from "@/lib/tasks/types";

type Tab = "afspraak" | "todo";
const VOLGORDE: Tab[] = ["afspraak", "todo"];

/**
 * Eén pop-up met twee formulieren (Afspraak / Te doen). Alleen het actieve
 * paneel is zichtbaar (via visibility/hidden), dus je krijgt gegarandeerd de
 * juiste velden — geen scroll- of transform-trucs meer. Het afspraakpaneel
 * bepaalt de hoogte (vast, met gereserveerde kaartruimte), het taakpaneel ligt
 * eroverheen. Beide blijven gemonteerd, dus concepten per tab blijven bewaard.
 */
export function PlanDialog({
  beginTab,
  event,
  task,
  onClose,
  onSavedAppointment,
  onSavedTask,
  onDeleteTask,
  onTaskError,
  embedded = false,
}: {
  beginTab: Tab;
  event: CalendarEvent | null;
  task: Task | null;
  embedded?: boolean;
  onClose: () => void;
  onSavedAppointment: () => void;
  onSavedTask: (task: Task) => void;
  onDeleteTask?: (id: string) => void;
  onTaskError?: (message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(beginTab);
  const [pickerOpen, setPickerOpen] = useState(false);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const matenRef = useRef<{ links: number; breedte: number }[]>([]);
  const tabRef = useRef<Tab>(beginTab);
  tabRef.current = tab;
  const laatsteWiel = useRef(0);
  const wielBezig = useRef(false);
  const start = useRef({ x: 0, y: 0 });

  const meet = useCallback(() => {
    const rij = tabsRef.current;
    if (!rij) return;
    const knoppen = Array.from(rij.querySelectorAll<HTMLButtonElement>("button.plan-tab"));
    matenRef.current = knoppen.map((knop) => ({ links: knop.offsetLeft, breedte: knop.offsetWidth }));
  }, []);

  const teken = useCallback((index: number) => {
    const maten = matenRef.current;
    const lijn = lineRef.current;
    if (!lijn || maten.length < 2) return;
    const i = Math.max(0, Math.min(maten.length - 1, index));
    lijn.style.left = `${maten[i].links}px`;
    lijn.style.width = `${maten[i].breedte}px`;
  }, []);

  useEffect(() => {
    meet();
    teken(VOLGORDE.indexOf(tabRef.current));
    const kijker = new ResizeObserver(() => {
      meet();
      teken(VOLGORDE.indexOf(tabRef.current));
    });
    if (tabsRef.current) {
      Array.from(tabsRef.current.querySelectorAll("button")).forEach((knop) => kijker.observe(knop));
      kijker.observe(tabsRef.current);
    }
    return () => kijker.disconnect();
  }, [meet, teken]);

  const wissel = (naar: Tab) => {
    if (!VOLGORDE.includes(naar)) return;
    setTab(naar);
    teken(VOLGORDE.indexOf(naar));
  };

  // Magic Mouse / trackpad: één tab per veeg (niet doorschieten door momentum).
  const bijWheel = (event: React.WheelEvent) => {
    if (pickerOpen) return;
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    const nu = performance.now();
    if (nu - laatsteWiel.current > 30) wielBezig.current = false;
    laatsteWiel.current = nu;
    if (wielBezig.current) return;
    if (Math.abs(event.deltaX) < 6) return;
    wielBezig.current = true;
    const index = VOLGORDE.indexOf(tabRef.current) + (event.deltaX > 0 ? 1 : -1);
    if (index >= 0 && index < VOLGORDE.length) wissel(VOLGORDE[index]);
  };

  const bijPointerDown = (event: React.PointerEvent) => {
    if (pickerOpen || event.pointerType === "mouse") return;
    start.current = { x: event.clientX, y: event.clientY };
  };
  const bijPointerUp = (event: React.PointerEvent) => {
    if (pickerOpen || event.pointerType === "mouse") return;
    const dx = event.clientX - start.current.x;
    const dy = event.clientY - start.current.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    const index = VOLGORDE.indexOf(tabRef.current) + (dx < 0 ? 1 : -1);
    if (index >= 0 && index < VOLGORDE.length) wissel(VOLGORDE[index]);
  };

  const inhoud = (
    <>
      <div ref={tabsRef} className="atelier-tabs plan-tabs" role="tablist" aria-label="Afspraak of to-do">
        {VOLGORDE.map((waarde) => (
          <button
            key={waarde}
            type="button"
            className="plan-tab"
            role="tab"
            aria-selected={tab === waarde}
            aria-pressed={tab === waarde}
            onClick={() => wissel(waarde)}
          >
            {waarde === "afspraak" ? "Afspraak" : "Te doen"}
          </button>
        ))}
        <span ref={lineRef} className="plan-line" aria-hidden />
      </div>

      <div
        className="plan-slide"
        onWheel={bijWheel}
        onPointerDown={bijPointerDown}
        onPointerUp={bijPointerUp}
        onPointerCancel={() => undefined}
      >
        <div
          className="plan-track"
          style={{ transform: `translateX(-${VOLGORDE.indexOf(tab) * 100}%)` }}
        >
          <div className="plan-pane" aria-hidden={tab !== "afspraak"} inert={tab !== "afspraak"}>
            <AppointmentDialog embedded actief={tab === "afspraak"} event={event} onClose={onClose} onSaved={onSavedAppointment} onPickerOpenChange={setPickerOpen} />
          </div>
          <div className="plan-pane" aria-hidden={tab !== "todo"} inert={tab !== "todo"}>
            <TaskDialog embedded actief={tab === "todo"} task={task} onClose={onClose} onSaved={onSavedTask} onDeleteTask={onDeleteTask} onTaskError={onTaskError} onPickerOpenChange={setPickerOpen} />
          </div>
        </div>
      </div>
    </>
  );
  if (embedded) return <div className="plan-form">{inhoud}</div>;
  return (
    <Modal open onOpenChange={(value) => !value && onClose()} title="" opInhoud>{inhoud}</Modal>
  );
}
